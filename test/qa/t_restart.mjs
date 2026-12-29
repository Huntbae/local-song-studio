// 껐다 켜기 시험: 서버를 직접 띄우고 끄면서 곡 목록·악보가 그대로 남는지, 깨진 파일이 있어도 켜지는지 본다
//   node test/qa/t_restart.mjs   (모델 서버 없이 돈다. 자기 전용 포트와 자료 폴더를 쓴다)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ok, section, report, api, raw, alive, sleep, encodeWavFmt, melody } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = +(process.env.PORT || 4186), BASE = `http://localhost:${PORT}`;
const DATA = process.env.DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'songjakga-qa-'));
const OUT = process.env.OUT || '';
let child = null, log = '';
async function start(env = {}) {
  child = spawn(process.execPath, ['server/server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), STUDIO_DATA: DATA, MLX_BASE: 'http://127.0.0.1:9', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const me = child;
  me.exited = new Promise((r) => me.on('exit', (code, sig) => r({ code, sig })));
  for (let i = 0; i < 100; i++) { if (await alive(BASE)) return true; if (me.exitCode !== null) return false; await sleep(100); }
  return false;
}
async function stop(signal = 'SIGTERM') { const c = child; if (!c) return null; c.kill(signal); const r = await Promise.race([c.exited, sleep(8000).then(() => null)]); if (!r) c.kill('SIGKILL'); child = null; return r; }
const songs = async () => (await raw(BASE, 'GET', '/api/songs')).json?.songs || [];
const songsDir = path.join(DATA, 'songs');

try {
  section('껐다 켜기: 기본');
  ok('처음 켜기', await start());
  ok('빈 보관함', (await songs()).length === 0);
  const wav = encodeWavFmt([melody([60, 62, 64, 65, 67, 69, 71, 72])], 44100);
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const r = await api(BASE, 'POST', '/api/compose', { lyrics: `[Verse]\n시험 가사 ${i} 입니다\n둘째 줄도 있어요`, title: `재시작 시험 ${i}`, key: 'G major', bpm: 90 + i });
    if (ok(`곡 ${i} 만들기`, r.status === 200 && r.json?.song?.id, r.text.slice(0, 200))) ids.push(r.json.song.id);
  }
  const up = await raw(BASE, 'POST', '/api/upload?name=' + encodeURIComponent('올린 소리.wav') + '&title=' + encodeURIComponent('올린 곡'), { headers: { 'content-length': wav.length }, body: wav });
  ok('소리 올리기', up.status === 200 && up.json?.songs?.[0]?.hasAudio, up.text.slice(0, 200));
  const upId = up.json?.songs?.[0]?.id;
  await api(BASE, 'PATCH', '/api/songs/' + ids[0], { liked: true, title: '이름 바꾼 곡' });
  await api(BASE, 'PATCH', '/api/songs/' + ids[1], { trashed: true });
  await api(BASE, 'PATCH', '/api/songs/' + ids[2], { trashed: true }); await api(BASE, 'DELETE', '/api/songs/' + ids[2]);
  const sc = (await raw(BASE, 'GET', '/api/songs/' + ids[3])).json.score;
  sc.notes[0].l = '고침'; sc.chords.push({ t: 4, s: 'Dm7' });
  ok('악보 고쳐 저장', (await api(BASE, 'PUT', `/api/songs/${ids[3]}/score`, sc)).status === 200);
  await api(BASE, 'PUT', '/api/settings', { workspaces: ['내 작업공간', '둘째 방'], translateStyle: false });
  // 겹치는 저장: 같은 곡에 여러 변경을 한꺼번에
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => api(BASE, 'PATCH', '/api/songs/' + ids[4], i % 2 ? { liked: i % 4 === 1 } : { title: '겹친 저장 ' + i })));
  ok('겹치는 저장 40번 모두 성공', burst.every((r) => r.status === 200), burst.map((r) => r.status).join(','));
  const burst2 = await Promise.all(Array.from({ length: 20 }, (_, i) => { const s2 = JSON.parse(JSON.stringify(sc)); s2.notes[0].l = '겹' + i; return api(BASE, 'PUT', `/api/songs/${ids[5]}/score`, s2); }));
  ok('겹치는 악보 저장 20번 모두 성공', burst2.every((r) => r.status === 200));
  const before = await songs();
  const beforeScore = (await raw(BASE, 'GET', '/api/songs/' + ids[3])).json.score;
  let bad = '';
  for (const id of fs.readdirSync(songsDir)) { for (const f of fs.readdirSync(path.join(songsDir, id))) { if (/\.tmp$/.test(f)) bad += ` 임시 파일 남음 ${id}/${f}`; if (/\.json$/.test(f)) { try { JSON.parse(fs.readFileSync(path.join(songsDir, id, f), 'utf8')); } catch { bad += ` 깨진 파일 ${id}/${f}`; } } } }
  ok('저장 파일이 모두 온전함(임시 파일 없음)', !bad, bad);

  section('껐다 켜기: 정상 종료 뒤');
  const ex = await stop('SIGTERM');
  ok('종료 신호에 꺼짐', !!ex, JSON.stringify(ex));
  ok('꺼진 뒤 응답 없음', !(await alive(BASE)));
  ok('다시 켜기', await start());
  const after = await songs();
  ok('곡 수 그대로', after.length === before.length && after.length === 6, `${before.length}→${after.length}`);
  const strip = (s) => { const { progress, scoreProgress, scoreStatus, status, error, ...r } = s; return JSON.stringify(r); };
  for (const b of before) { const a = after.find((x) => x.id === b.id); ok(`곡 "${b.title}" 정보 그대로`, a && strip(a) === strip(b), a ? `${strip(b).slice(0, 150)} → ${strip(a).slice(0, 150)}` : '사라짐'); }
  ok('이름·좋아요 유지', after.find((s) => s.id === ids[0])?.title === '이름 바꾼 곡' && after.find((s) => s.id === ids[0])?.liked === true);
  ok('휴지통 유지', after.find((s) => s.id === ids[1])?.trashed === true);
  ok('완전히 지운 곡은 없음', !after.find((s) => s.id === ids[2]) && !fs.existsSync(path.join(songsDir, ids[2])));
  ok('고친 악보 유지', JSON.stringify((await raw(BASE, 'GET', '/api/songs/' + ids[3])).json.score) === JSON.stringify(beforeScore));
  ok('올린 소리 유지', (await raw(BASE, 'GET', `/media/${upId}/audio.wav`)).buf.length === wav.length);
  const st = (await raw(BASE, 'GET', '/api/status')).json;
  ok('설정 유지', JSON.stringify(st.settings.workspaces) === JSON.stringify(['내 작업공간', '둘째 방']) && st.settings.translateStyle === false, JSON.stringify(st.settings));
  ok('"하는 중"으로 멈춘 곡 없음', after.every((s) => !['queued', 'generating'].includes(s.status) && !['queued', 'working'].includes(s.scoreStatus) && !s.coverStatus), JSON.stringify(after.map((s) => [s.status, s.scoreStatus, s.coverStatus])));

  section('껐다 켜기: 갑자기 꺼진 뒤');
  // 만드는 중 표시를 남긴 채 강제 종료
  const g = await api(BASE, 'POST', '/api/songs/' + ids[3] + '/cover', {});
  await api(BASE, 'PATCH', '/api/songs/' + ids[3], { liked: true }); // "하는 중" 표시가 파일에 적히게 한다
  const hard = await stop('SIGKILL');
  ok('강제 종료', !!hard);
  // 꺼진 사이 생긴 문제들: 깨진 정보 파일, 빈 폴더, 엉뚱한 파일, 만드는 중으로 적힌 곡, 깨진 설정
  fs.mkdirSync(path.join(songsDir, 'broken1')); fs.writeFileSync(path.join(songsDir, 'broken1', 'meta.json'), '{"id":"broken1","title":"반쯤 쓰인');
  fs.mkdirSync(path.join(songsDir, 'empty1'));
  fs.mkdirSync(path.join(songsDir, 'weird1')); fs.writeFileSync(path.join(songsDir, 'weird1', 'meta.json'), '[1,2,3]');
  fs.mkdirSync(path.join(songsDir, 'weird2')); fs.writeFileSync(path.join(songsDir, 'weird2', 'meta.json'), 'null');
  fs.writeFileSync(path.join(songsDir, '.DS_Store'), 'x'); fs.writeFileSync(path.join(songsDir, 'notes.txt'), '메모');
  const stuck = { id: 'stuck1', createdAt: Date.now(), status: 'generating', scoreStatus: 'working', coverStatus: 'working', type: 'song', title: '멈춘 곡', lyrics: '가사', style: '', params: {}, liked: false, trashed: false, hasAudio: false, hasScore: false };
  fs.mkdirSync(path.join(songsDir, 'stuck1')); fs.writeFileSync(path.join(songsDir, 'stuck1', 'meta.json'), JSON.stringify(stuck));
  fs.mkdirSync(path.join(songsDir, 'moved1')); fs.writeFileSync(path.join(songsDir, 'moved1', 'meta.json'), JSON.stringify({ ...stuck, id: 'other-id', status: 'ready', scoreStatus: 'none', coverStatus: undefined, title: '옮긴 폴더' }));
  fs.writeFileSync(path.join(songsDir, ids[4], 'score.json'), '{"notes":[{"t":0'); // 깨진 악보
  fs.writeFileSync(path.join(songsDir, ids[5], 'meta.json.999.1.tmp'), '{"반쯤');   // 쓰다 만 임시 파일
  const setFile = path.join(DATA, 'settings.json');
  const hadSettings = fs.existsSync(setFile);
  if (hadSettings) fs.writeFileSync(setFile, '{"workspaces": ["내 작');
  ok('깨진 파일이 있어도 켜짐', await start(), log.slice(-600));
  const l3 = await songs();
  ok('멀쩡한 곡은 모두 보임', ids.filter((x, i) => i !== 2).every((id) => l3.find((s) => s.id === id)), JSON.stringify(l3.map((s) => s.id)));
  ok('깨진 곡은 목록에 없음', !l3.find((s) => ['broken1', 'empty1', 'weird1', 'weird2'].includes(s.id)));
  const s1 = l3.find((s) => s.id === 'stuck1');
  ok('만드는 중이던 곡은 "끊김"으로 표시', s1 && s1.status === 'error' && /종료/.test(s1.error || '') && s1.scoreStatus === 'none' && !s1.coverStatus, JSON.stringify(s1));
  ok('커버 만드는 중 표시가 풀림', !l3.find((s) => s.id === ids[3])?.coverStatus, JSON.stringify(l3.find((s) => s.id === ids[3])));
  const mv = l3.find((s) => s.title === '옮긴 폴더');
  ok('폴더 이름과 번호가 다른 곡도 제 폴더로 열림', mv && mv.id === 'moved1' && (await raw(BASE, 'GET', '/api/songs/moved1')).status === 200, JSON.stringify(mv));
  const brokenScore = await raw(BASE, 'GET', '/api/songs/' + ids[4]);
  ok('악보가 깨진 곡도 열림(악보 없음으로)', brokenScore.status === 200 && brokenScore.json.score === null, brokenScore.text.slice(0, 200));
  ok('악보가 깨진 곡에 새 악보 저장', (await api(BASE, 'PUT', `/api/songs/${ids[4]}/score`, sc)).status === 200 && (await raw(BASE, 'GET', '/api/songs/' + ids[4])).json.score?.notes?.length === sc.notes.length);
  const st3 = (await raw(BASE, 'GET', '/api/status')).json;
  ok('설정이 깨져도 기본값으로 켜짐', Array.isArray(st3?.settings?.workspaces) && st3.settings.workspaces.length >= 1, JSON.stringify(st3?.settings));
  ok('설정 다시 저장', (await api(BASE, 'PUT', '/api/settings', { workspaces: ['새 방'] })).status === 200 && (await raw(BASE, 'GET', '/api/status')).json.settings.workspaces[0] === '새 방');
  for (const p of ['/', '/api/songs', '/api/setup', '/api/voices']) ok(`켠 뒤 ${p} 응답`, (await raw(BASE, 'GET', p)).status === 200);

  section('껐다 켜기: 두 번 켜기');
  const second = spawn(process.execPath, ['server/server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), STUDIO_DATA: DATA, MLX_BASE: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out2 = ''; second.stdout.on('data', (d) => { out2 += d; }); second.stderr.on('data', (d) => { out2 += d; });
  const code2 = await Promise.race([new Promise((r) => second.on('exit', (c) => r(c))), sleep(8000).then(() => 'timeout')]);
  if (code2 === 'timeout') second.kill('SIGKILL');
  ok('이미 켜져 있으면 둘째는 조용히 끝남', code2 === 0 && /이미 실행 중/.test(out2), `code=${code2} ${out2.slice(0, 200)}`);
  ok('첫째는 계속 동작', await alive(BASE));
  ok('오류 기록 없음', !/놓친 오류|요청 오류/.test(log), log.match(/(놓친 오류|요청 오류)[^\n]*\n[^\n]*/)?.[0]);
} catch (e) { ok('시험 도중 오류 없음', false, e.stack); }
finally { await stop('SIGKILL'); }
report(OUT);
