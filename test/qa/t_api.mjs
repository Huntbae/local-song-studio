// 서버 요청 시험: 정상 입력, 잘못된 입력, 이상한 주소를 넣어도 서버가 죽지 않고 알맞게 답하는지 본다.
//   BASE=http://localhost:4181 node test/qa/t_api.mjs   (모델 서버가 꺼진 시험용 서버에서 돌린다)
import { R, ok, section, raw, api, alive, hasHangul, sleep, waitSong, encodeWavFmt, melody, silence, report } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:4181';
const OUT = process.env.OUT || null;

const clientErr = (name, r) => ok(name, r.status >= 400 && r.status < 500 && r.json && typeof r.json.error === 'string' && hasHangul(r.json.error), `status ${r.status} ${r.text.slice(0, 160)}`);
// 503은 '모델 서버가 꺼져 있음'을 한국어로 알리는 정상 응답이다
const no5xx = (name, r) => ok(name, (r.status > 0 && r.status < 500) || (r.status === 503 && hasHangul(r.json?.error)), `status ${r.status} ${r.error || r.text.slice(0, 160)}`);

// ───────── 1. 화면 파일 ─────────
section('화면 파일');
{
  const r = await raw(BASE, 'GET', '/');
  ok('첫 화면 200', r.status === 200 && /<title>송작가<\/title>/.test(r.text));
  ok('첫 화면 형식', /text\/html/.test(r.headers['content-type'] || ''));
  for (const [f, type] of [['/index.html', 'text/html'], ['/app.js', 'javascript'], ['/score-core.js', 'javascript'], ['/score-editor.js', 'javascript'], ['/setup.js', 'javascript'], ['/style.css', 'text/css'], ['/logo.svg', 'image/svg']]) {
    const x = await raw(BASE, 'GET', f);
    ok(`${f} 200`, x.status === 200 && x.buf.length > 100, `status ${x.status}`);
    ok(`${f} 형식`, (x.headers['content-type'] || '').includes(type), x.headers['content-type']);
    const h = await raw(BASE, 'HEAD', f);
    ok(`${f} HEAD`, h.status === 200 && h.buf.length === 0 && +h.headers['content-length'] === x.buf.length, `status ${h.status} len ${h.buf.length}`);
  }
  const html = r.text;
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) { const x = await raw(BASE, 'GET', '/' + m[1].replace(/^\//, '')); ok(`화면이 쓰는 파일 ${m[1]}`, x.status === 200, `status ${x.status}`); }
  for (const p of ['/없는파일.js', '/nope', '/a/b/c/d.css', '/index.html/extra', '/.env', '/favicon.ico']) clientErr(`없는 파일 ${p}`, await raw(BASE, 'GET', encodeURI(p)));
  for (const p of ['/vendor', '/vendor/', '/.', '/./', '//', '/%2e%2e/server/server.mjs', '/../server/server.mjs', '/..%2f..%2fpackage.json', '/%2e%2e%2f%2e%2e%2fpackage.json', '/../../../../etc/passwd', '/vendor/../../package.json', '/....//....//package.json', '/%00', '/%', '/%E0%A4%A', '/%ff%fe', '/index.html%00.js', '/' + 'a'.repeat(5000)]) {
    const x = await raw(BASE, 'GET', p);
    no5xx(`이상한 주소 ${p.slice(0, 40)}`, x);
    ok(`이상한 주소가 다른 폴더를 내주지 않음 ${p.slice(0, 40)}`, !/"dependencies"|root:|createServer/.test(x.text), x.text.slice(0, 80));
    ok(`이상한 주소 뒤에도 서버 살아 있음 ${p.slice(0, 40)}`, await alive(BASE));
  }
  // 범위 요청
  const full = await raw(BASE, 'GET', '/logo.svg');
  const N = full.buf.length;
  const cases = [['bytes=0-9', 206, 10], ['bytes=10-19', 206, 10], [`bytes=${N - 5}-`, 206, 5], ['bytes=-7', 206, 7], [`bytes=0-${N + 1000}`, 206, N], ['bytes=0-0', 206, 1], [`bytes=${N}-`, 416, 0], [`bytes=${N + 10}-${N + 20}`, 416, 0], ['bytes=9-3', 416, 0], ['bytes=abc', 200, N], ['bytes=', 200, N], ['bytes=-', 200, N], ['items=0-5', 200, N], ['bytes=0-4,10-14', 200, N]];
  for (const [range, st, len] of cases) {
    const x = await raw(BASE, 'GET', '/logo.svg', { headers: { range } });
    ok(`범위 요청 ${range}`, x.status === st && (st === 416 || x.buf.length === len), `status ${x.status} len ${x.buf.length}`);
    if (st === 206) ok(`범위 요청 내용 ${range}`, /^bytes \d+-\d+\/\d+$/.test(x.headers['content-range'] || '') && full.buf.includes(x.buf), x.headers['content-range']);
  }
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) { const x = await raw(BASE, m, '/index.html'); no5xx(`화면 파일에 ${m}`, x); if (m !== 'OPTIONS') ok(`화면 파일에 ${m} → 내용을 내주지 않음`, x.status >= 400, `status ${x.status}`); }
}

// ───────── 2. 기본 정보 ─────────
section('상태·설정');
{
  const st = await raw(BASE, 'GET', '/api/status');
  ok('상태 200', st.status === 200 && st.json);
  for (const k of ['mlx', 'models', 'ffmpeg', 'separator', 'queue', 'settings']) ok(`상태에 ${k}`, st.json && k in st.json);
  ok('대기열 숫자', st.json && Number.isInteger(st.json.queue.generate) && Number.isInteger(st.json.queue.transcribe));
  const su = await raw(BASE, 'GET', '/api/setup');
  ok('처음 준비 200', su.status === 200 && su.json && typeof su.json.ready === 'boolean', su.text.slice(0, 120));
  for (const k of ['mlx', 'local', 'remote']) ok(`처음 준비에 ${k}`, su.json && k in su.json, Object.keys(su.json || {}).join(','));
  for (const what of [undefined, null, '', 'nope', 123, {}, [], '../../', 'rm -rf', true]) { const x = await api(BASE, 'POST', '/api/setup/open', { what }); ok(`열기 ${JSON.stringify(what)} 거절`, x.status === 200 && x.json && x.json.ok === false || (x.status >= 400 && x.status < 500), `status ${x.status} ${x.text.slice(0, 80)}`); }
  for (const b of [{ local: [], remote: [] }, { local: ['없는것'], remote: ['없는것'] }, { local: 'x', remote: 5 }, { local: null, remote: null }, { local: [{}], remote: [[]] }]) { const x = await api(BASE, 'POST', '/api/setup/download', b); ok(`받기 ${JSON.stringify(b)} → 아무것도 시작 안 함`, x.status < 500 && (!x.json?.started || x.json.started.length === 0), `status ${x.status} ${x.text.slice(0, 120)}`); }
  no5xx('받기 취소', await api(BASE, 'POST', '/api/setup/cancel', {}));
  const md = await raw(BASE, 'GET', '/api/models');
  ok('모델 목록: 모델 서버 꺼짐을 알림', (md.status === 200 && Array.isArray(md.json)) || (md.status === 503 && hasHangul(md.json?.error)), `status ${md.status} ${md.text.slice(0, 120)}`);

  // 설정
  const s0 = (await raw(BASE, 'GET', '/api/status')).json.settings;
  const set = async (b) => api(BASE, 'PUT', '/api/settings', b);
  let x = await set({ workspaces: ['가', '나', '다'] });
  ok('작업공간 저장', x.status === 200 && JSON.stringify(x.json.workspaces) === JSON.stringify(['가', '나', '다']), x.text.slice(0, 120));
  ok('작업공간이 상태에도 반영', JSON.stringify((await raw(BASE, 'GET', '/api/status')).json.settings.workspaces) === JSON.stringify(['가', '나', '다']));
  x = await set({ workspaces: ['  앞뒤 공백  ', '', '   ', '가', '가'] });
  ok('작업공간: 빈 이름 빼고 공백 정리', x.json.workspaces.includes('앞뒤 공백') && !x.json.workspaces.includes(''), JSON.stringify(x.json.workspaces));
  ok('작업공간: 같은 이름은 하나만', x.json.workspaces.filter((w) => w === '가').length === 1, JSON.stringify(x.json.workspaces));
  x = await set({ workspaces: [] });
  ok('작업공간을 모두 지워도 하나는 남음', x.status === 200 && x.json.workspaces.length >= 1, JSON.stringify(x.json.workspaces));
  x = await set({ workspaces: Array.from({ length: 200 }, (_, i) => 'w' + i) });
  ok('작업공간 50개 제한', x.json.workspaces.length <= 50);
  x = await set({ workspaces: ['긴'.repeat(500)] });
  ok('작업공간 이름 길이 제한', x.json.workspaces.every((w) => w.length <= 60), String(x.json.workspaces[0]?.length));
  for (const bad of ['문자열', 5, null, {}, [null, 1, {}, ['x']], true]) { x = await set({ workspaces: bad }); ok(`작업공간 잘못된 값 ${JSON.stringify(bad).slice(0, 30)}`, x.status < 500 && Array.isArray(x.json?.workspaces ?? (await raw(BASE, 'GET', '/api/status')).json.settings.workspaces) && (x.json?.workspaces || ['x']).every((w) => typeof w === 'string' && w && !/^\[object|^null$/.test(w)), `status ${x.status} ${x.text.slice(0, 120)}`); }
  for (const bad of ['x', 5, null, 'true', {}, []]) { x = await set({ translateStyle: bad }); ok(`번역 설정 잘못된 값 ${JSON.stringify(bad)}`, x.status < 500 && typeof (await raw(BASE, 'GET', '/api/status')).json.settings.translateStyle === 'boolean'); }
  x = await set({ translateStyle: false }); ok('번역 끄기', x.json.translateStyle === false);
  x = await set({ translateStyle: true }); ok('번역 켜기', x.json.translateStyle === true);
  x = await set({ models: { music: 'abc', chat: 'def' } });
  ok('모델 지정 저장', x.json.models.music === 'abc' && x.json.models.chat === 'def');
  for (const bad of [{ music: 5 }, { music: null }, { music: {} }, { 없는역할: 'x' }, { __proto__: { a: 1 } }, 'x', 7, [], null]) {
    x = await set({ models: bad });
    const cur = (await raw(BASE, 'GET', '/api/status')).json.settings.models;
    ok(`모델 지정 잘못된 값 ${JSON.stringify(bad).slice(0, 30)}`, x.status < 500 && Object.keys(cur).sort().join() === 'asr,chat,image,music,sfx,ttsClone,ttsDesign' && Object.values(cur).every((v) => typeof v === 'string'), JSON.stringify(cur).slice(0, 160));
  }
  await set({ models: { music: '', chat: '', asr: '', ttsDesign: '', ttsClone: '', sfx: '', image: '' }, workspaces: s0.workspaces, translateStyle: s0.translateStyle });
  ok('설정 원래대로', JSON.stringify((await raw(BASE, 'GET', '/api/status')).json.settings) === JSON.stringify(s0));
}

// ───────── 3. 깨진 요청 본문 ─────────
section('깨진 요청');
const mk = await api(BASE, 'POST', '/api/compose', { lyrics: '[Verse]\n시험용 노래를 불러요\n하나 둘 셋 넷', title: '시험곡', bpm: 100, key: 'C major', timeSig: '4/4', seed: 7 });
ok('시험곡 만들기', mk.status === 200 && mk.json?.song?.id, mk.text.slice(0, 200));
const SID = mk.json?.song?.id;
{
  const bodies = ['{', '}', '{"a":', 'null', '[]', '"글"', '123', 'true', '{"a":1}{"b":2}', '\u0000\u0001\u0002', 'undefined', "{'a':1}", '{"lyrics":', ' ', '\n', '{"__proto__":{"x":1}}', '[[[[[[[[[[', 'NaN', '{"a":1,}', Buffer.from([0xff, 0xfe, 0x00]).toString('latin1')];
  const targets = [['PUT', '/api/settings'], ['POST', '/api/compose'], ['POST', '/api/generate'], ['POST', '/api/speech'], ['POST', '/api/sound'], ['POST', '/api/lyrics'], ['POST', '/api/setup/open'], ['PATCH', `/api/songs/${SID}`], ['PUT', `/api/songs/${SID}/score`], ['POST', `/api/songs/${SID}/from-score`], ['POST', `/api/songs/${SID}/verify`], ['POST', `/api/songs/${SID}/transcribe`], ['POST', `/api/songs/${SID}/cover`]];
  for (const [m, p] of targets) for (const b of bodies) {
    const x = await api(BASE, m, p, b);
    no5xx(`${m} ${p.replace(SID, ':id')} ← ${JSON.stringify(b).slice(0, 24)}`, x);
  }
  ok('깨진 요청 뒤 서버 살아 있음', await alive(BASE));
  const x = await api(BASE, 'POST', '/api/compose', '{');
  clientErr('깨진 JSON은 한국어로 알림', x);
  // 만든 것이 있으면 정리
  const list = (await raw(BASE, 'GET', '/api/songs')).json.songs;
  for (const s of list) if (s.id !== SID) { await api(BASE, 'POST', `/api/songs/${s.id}/cancel`, {}); await api(BASE, 'PATCH', `/api/songs/${s.id}`, { trashed: true }); await raw(BASE, 'DELETE', `/api/songs/${s.id}`); }
  ok('정리 후 시험곡만 남음', (await raw(BASE, 'GET', '/api/songs')).json.songs.length === 1);
  const cur = (await raw(BASE, 'GET', `/api/songs/${SID}`)).json;
  ok('깨진 요청이 시험곡을 망가뜨리지 않음', cur.song.title === '시험곡' && typeof cur.song.lyrics === 'string' && Array.isArray(cur.score?.notes) && cur.score.notes.length > 0, JSON.stringify(cur.song).slice(0, 200));
}

// ───────── 4. 없는 주소·없는 곡 ─────────
section('없는 주소');
{
  for (const [m, p] of [['GET', '/api/nope'], ['GET', '/api/'], ['GET', '/api'], ['POST', '/api/status'], ['DELETE', '/api/status'], ['GET', '/api/generate'], ['GET', '/api/compose'], ['PUT', '/api/songs'], ['POST', '/api/songs'], ['GET', '/api/settings'], ['DELETE', '/api/settings'], ['GET', '/api/setup/nope'], ['POST', '/api/setup'], ['GET', '/api/songs/x/y/z/w'], ['GET', '/api/voices/extra'], ['PUT', '/api/upload'], ['GET', '/api/lyrics']]) {
    const x = await api(BASE, m, p, m === 'GET' ? undefined : {});
    ok(`${m} ${p} → 4xx`, x.status >= 400 && x.status < 500, `status ${x.status} ${x.text.slice(0, 80)}`);
  }
  for (const id of ['없는곡', 'x', '0', '..', '%2e%2e', 'constructor', '__proto__', 'toString', 'a'.repeat(300), ' ', '%00', 'my737flx6ufv']) {
    const enc = /%/.test(id) ? id : encodeURIComponent(id);
    for (const [m, p, b] of [['GET', '', undefined], ['PATCH', '', { title: 'x' }], ['DELETE', '', undefined], ['POST', '/cancel', {}], ['PUT', '/score', { notes: [] }], ['POST', '/score/reset', {}], ['POST', '/from-score', {}], ['POST', '/verify', {}], ['POST', '/transcribe', {}], ['POST', '/cover', {}]]) {
      const x = await api(BASE, m, `/api/songs/${enc}${p}`, b);
      ok(`없는 곡 ${id.slice(0, 12)} ${m} ${p || '/'}`, x.status === 404 && hasHangul(x.json?.error), `status ${x.status} ${x.text.slice(0, 80)}`);
    }
    for (const f of ['audio.wav', 'vocals.wav', 'inst.wav', 'audio.mp3', 'cover.png', 'guide.wav', 'verify.wav', 'meta.json']) { const x = await raw(BASE, 'GET', `/media/${enc}/${f}`); ok(`없는 곡 ${id.slice(0, 12)} 파일 ${f}`, x.status === 404, `status ${x.status}`); }
  }
  for (const p of ['/media', '/media/', `/media/${SID}`, `/media/${SID}/`, `/media/${SID}/meta.json`, `/media/${SID}/score.json`, `/media/${SID}/../${SID}/meta.json`, `/media/${SID}/..%2fmeta.json`, `/media/${SID}/audio.wav/extra`, `/media/${SID}/%00`, `/media/${SID}/AUDIO.WAV`]) { const x = await raw(BASE, 'GET', p); ok(`파일 주소 ${p.replace(SID, ':id')}`, x.status >= 400 && x.status < 500 && !/"createdAt"/.test(x.text), `status ${x.status} ${x.text.slice(0, 60)}`); }
  for (const f of ['audio.wav', 'vocals.wav', 'inst.wav', 'audio.mp3', 'cover.png', 'guide.wav', 'verify.wav']) { const x = await raw(BASE, 'GET', `/media/${SID}/${f}`); ok(`소리 없는 곡의 ${f} → 404 한국어`, x.status === 404 && hasHangul(x.json?.error), `status ${x.status} ${x.text.slice(0, 100)}`); }
  ok('없는 주소 뒤 서버 살아 있음', await alive(BASE));
}

// ───────── 5. 곡 정보 고치기 ─────────
section('곡 정보');
{
  const get = async () => (await raw(BASE, 'GET', `/api/songs/${SID}`)).json.song;
  const patch = (b) => api(BASE, 'PATCH', `/api/songs/${SID}`, b);
  let x = await patch({ title: '새 제목' });
  ok('제목 바꾸기', x.status === 200 && x.json.song.title === '새 제목');
  ok('제목이 악보에도 반영', (await raw(BASE, 'GET', `/api/songs/${SID}`)).json.score.title === '새 제목');
  for (const [t, name] of [['', '빈 제목'], ['   ', '공백 제목'], ['가'.repeat(1000), '아주 긴 제목'], ['<script>alert(1)</script>', '태그 제목'], ['a/b\\c:d*e?f"g<h>i|j', '금지 문자 제목'], ['줄\n바꿈\t탭', '줄바꿈 제목'], ['😀🎵 이모지', '이모지 제목'], ['../../etc', '점 제목']]) {
    x = await patch({ title: t });
    const s = await get();
    ok(`${name}: 문자열이고 비지 않음`, x.status === 200 && typeof s.title === 'string' && s.title.trim().length > 0 && s.title.length <= 200 && !/[\n\r\t]/.test(s.title), JSON.stringify(s.title).slice(0, 80));
  }
  for (const bad of [5, null, {}, [], true, 1.5]) { x = await patch({ title: bad }); const s = await get(); ok(`제목 잘못된 값 ${JSON.stringify(bad)} → 문자열 유지`, x.status < 500 && typeof s.title === 'string' && s.title.trim().length > 0 && s.title !== '[object Object]', JSON.stringify(s.title)); }
  await patch({ title: '시험곡' });
  for (const bad of ['yes', 1, null, {}, [], 'false']) { x = await patch({ liked: bad }); ok(`좋아요 잘못된 값 ${JSON.stringify(bad)} → 참/거짓 유지`, x.status < 500 && typeof (await get()).liked === 'boolean', String((await get()).liked)); }
  x = await patch({ liked: true }); ok('좋아요 켜기', (await get()).liked === true);
  x = await patch({ liked: false }); ok('좋아요 끄기', (await get()).liked === false);
  for (const bad of [5, null, {}, [], true]) { x = await patch({ lyrics: bad }); ok(`가사 잘못된 값 ${JSON.stringify(bad)} → 문자열 유지`, x.status < 500 && typeof (await get()).lyrics === 'string'); }
  for (const bad of [5, null, {}, [], true, '']) { x = await patch({ workspace: bad }); const w = (await get()).workspace; ok(`작업공간 잘못된 값 ${JSON.stringify(bad)} → 문자열 유지`, x.status < 500 && typeof w === 'string' && w.length > 0, JSON.stringify(w)); }
  x = await patch({ workspace: '다른 공간' }); ok('작업공간 옮기기', (await get()).workspace === '다른 공간');
  x = await patch({ id: 'hacked', status: 'ready', hasAudio: true, createdAt: 0, params: { bpm: 1 }, type: 'x', error: 'x', scoreStatus: 'x' });
  const s = await get();
  ok('바꾸면 안 되는 값은 그대로', s.id === SID && ['draft', 'error'].includes(s.status) && s.hasAudio === false && s.createdAt > 1e12 && s.params.bpm === 100 && s.type === 'song' && s.scoreStatus === 'ready', JSON.stringify(s).slice(0, 200));
  x = await patch({}); ok('빈 고치기', x.status === 200);
  for (const bad of ['yes', 1, null, {}, []]) { x = await patch({ trashed: bad }); ok(`휴지통 잘못된 값 ${JSON.stringify(bad)} → 참/거짓 유지`, x.status < 500 && typeof (await get()).trashed === 'boolean', String((await get()).trashed)); await patch({ trashed: false }); }
  // 휴지통 → 되살리기 → 지우기
  x = await raw(BASE, 'DELETE', `/api/songs/${SID}`); clientErr('휴지통에 없는 곡은 지울 수 없음', x);
  ok('지우기 거절 뒤 곡 남아 있음', !!(await get()));
  await patch({ trashed: true }); ok('휴지통으로', (await get()).trashed === true);
  await patch({ trashed: false }); ok('되살리기', (await get()).trashed === false);
  // 취소
  x = await api(BASE, 'POST', `/api/songs/${SID}/cancel`, {}); ok('할 일이 없는 곡 취소 → 문제없음', x.status === 200 && ['draft', 'error'].includes((await get()).status), (await get()).status);
  // 동시에 여러 번 고치기
  const many = await Promise.all(Array.from({ length: 40 }, (_, i) => patch({ title: '동시 ' + i, liked: i % 2 === 0 })));
  ok('동시에 40번 고치기 모두 성공', many.every((r) => r.status === 200), many.map((r) => r.status).join(','));
  const after = await get();
  ok('동시 고치기 뒤 값이 온전함', /^동시 \d+$/.test(after.title) && typeof after.liked === 'boolean');
  const many2 = await Promise.all(Array.from({ length: 60 }, () => raw(BASE, 'GET', `/api/songs/${SID}`)));
  ok('동시에 60번 읽기 모두 같음', many2.every((r) => r.status === 200 && r.json.song.title === after.title));
  await patch({ title: '시험곡', liked: false, workspace: '내 작업공간' });
}

// ───────── 6. 악보 저장 ─────────
section('악보 저장');
{
  const cur = async () => (await raw(BASE, 'GET', `/api/songs/${SID}`)).json;
  const orig = (await cur()).score;
  const put = (b) => api(BASE, 'PUT', `/api/songs/${SID}/score`, b);
  const sane = (sc) => sc && Array.isArray(sc.notes) && Number.isFinite(sc.bpm) && sc.bpm >= 20 && sc.bpm <= 300 && Array.isArray(sc.timeSig) && sc.timeSig.length === 2 && sc.key && typeof sc.key.name === 'string' && Number.isInteger(sc.tpb) && Number.isInteger(sc.beatsPerBar) && Number.isInteger(sc.bars) && sc.bars >= 1 && Array.isArray(sc.chords) && Array.isArray(sc.sections) && sc.notes.every((n) => Number.isInteger(n.t) && n.t >= 0 && Number.isInteger(n.d) && n.d >= 1 && Number.isInteger(n.p) && n.p >= 12 && n.p <= 120);
  ok('처음 악보가 온전함', sane(orig), JSON.stringify(orig).slice(0, 200));
  for (const bad of [{}, { notes: 'x' }, { notes: null }, { notes: 5 }, { notes: {} }, 'x', 5, []]) clientErr(`악보 형식 오류 ${JSON.stringify(bad).slice(0, 24)}`, await put(bad));
  ok('형식 오류 뒤 악보 그대로', JSON.stringify((await cur()).score) === JSON.stringify(orig));
  // 일부 값이 빠지거나 이상한 악보: 받아들이면 고쳐서 저장하고, 아니면 거절한다. 어느 쪽이든 저장된 악보는 온전해야 한다
  const variants = [
    ['음표만 있음', { notes: [{ t: 0, d: 4, p: 60 }] }],
    ['빠르기 없음', { ...orig, bpm: undefined }], ['빠르기 0', { ...orig, bpm: 0 }], ['빠르기 음수', { ...orig, bpm: -50 }], ['빠르기 문자', { ...orig, bpm: 'fast' }], ['빠르기 너무 큼', { ...orig, bpm: 99999 }], ['빠르기 무한', { ...orig, bpm: 1e400 }],
    ['박자표 없음', { ...orig, timeSig: undefined }], ['박자표 문자', { ...orig, timeSig: '4/4' }], ['박자표 0/0', { ...orig, timeSig: [0, 0] }], ['박자표 이상', { ...orig, timeSig: [7, 3] }], ['박자표 하나', { ...orig, timeSig: [4] }],
    ['조 없음', { ...orig, key: undefined }], ['조 문자', { ...orig, key: 'C' }], ['조 이상', { ...orig, key: { name: 'H#', mode: 'x' } }], ['조 null', { ...orig, key: null }],
    ['tpb 0', { ...orig, tpb: 0 }], ['tpb 없음', { ...orig, tpb: undefined }], ['한마디 박 0', { ...orig, beatsPerBar: 0 }], ['한마디 박 없음', { ...orig, beatsPerBar: undefined }], ['마디 수 음수', { ...orig, bars: -3 }], ['마디 수 엄청 큼', { ...orig, bars: 1e9 }], ['마디 수 문자', { ...orig, bars: 'many' }],
    ['음표에 이상한 값', { ...orig, notes: [null, 5, 'x', {}, { t: 'a', d: 'b', p: 'c' }, { t: -5, d: 4, p: 60 }, { t: 0, d: 0, p: 60 }, { t: 0, d: -4, p: 60 }, { t: 4, d: 4, p: 999 }, { t: 8, d: 4, p: -20 }, { t: 12, d: 4, p: 60.7 }, { t: 16.4, d: 3.6, p: 62 }, { t: 1e12, d: 4, p: 60 }, { t: 20, d: 1e12, p: 60 }, { t: 24, d: 4, p: 64, l: 5 }, { t: 28, d: 4, p: 65, l: { a: 1 } }, { t: 32, d: 4, p: 67, l: '가' }] }],
    ['겹친 음표', { ...orig, notes: [{ t: 0, d: 16, p: 60 }, { t: 4, d: 16, p: 62 }, { t: 4, d: 4, p: 64 }, { t: 2, d: 100, p: 65 }] }],
    ['뒤섞인 순서', { ...orig, notes: [{ t: 32, d: 4, p: 60 }, { t: 0, d: 4, p: 62 }, { t: 16, d: 4, p: 64 }] }],
    ['코드에 이상한 값', { ...orig, chords: [null, 5, {}, { t: -1, s: 'C' }, { t: 0, s: '' }, { t: 4, s: 5 }, { t: 8, s: 'ZZZ' }, { t: 12, s: 'Cmaj7' }, { t: 'x', s: 'G' }] }],
    ['코드가 배열 아님', { ...orig, chords: 'C G Am F' }], ['구간이 배열 아님', { ...orig, sections: { a: 1 } }], ['구간에 이상한 값', { ...orig, sections: [null, {}, { t: 0 }, { t: 0, name: 5 }, { t: -4, name: 'A' }, { t: 0, name: 'Verse' }] }],
    ['음표 0개', { ...orig, notes: [] }], ['제목 숫자', { ...orig, title: 5 }], ['알 수 없는 값 추가', { ...orig, hack: '<script>', __proto__: { x: 1 } }],
    ['음표 5천 개', { ...orig, notes: Array.from({ length: 5000 }, (_, i) => ({ t: i * 2, d: 2, p: 60 + (i % 12), l: '라' })) }],
  ];
  for (const [name, sc] of variants) {
    const x = await put(sc);
    no5xx(`${name}: 서버 오류 없음`, x);
    const now = (await cur()).score;
    ok(`${name}: 저장된 악보가 온전함`, sane(now), JSON.stringify({ bpm: now?.bpm, ts: now?.timeSig, key: now?.key, tpb: now?.tpb, bpb: now?.beatsPerBar, bars: now?.bars, n: now?.notes?.length, bad: (now?.notes || []).find((n) => !(Number.isInteger(n.t) && Number.isInteger(n.d) && Number.isInteger(n.p))) }).slice(0, 300));
    ok(`${name}: 음표 순서·겹침 없음`, (now.notes || []).every((n, i, a) => i === 0 || (a[i - 1].t < n.t && a[i - 1].t + a[i - 1].d <= n.t)));
    ok(`${name}: 마디 수가 음표를 다 담음`, !now.notes.length || now.bars * now.beatsPerBar * now.tpb >= now.notes[now.notes.length - 1].t + now.notes[now.notes.length - 1].d, `bars ${now.bars}`);
    ok(`${name}: 가사는 문자열`, now.notes.every((n) => n.l === undefined || typeof n.l === 'string') && now.chords.every((c) => typeof c.s === 'string' && c.s && Number.isInteger(c.t) && c.t >= 0) && now.sections.every((c) => typeof c.name === 'string' && c.name && Number.isInteger(c.t) && c.t >= 0));
    ok(`${name}: 길이가 터무니없지 않음`, now.bars <= 2000, `bars ${now.bars}`);
    // 이 악보로 다른 기능이 죽지 않는가
    const fs2 = await api(BASE, 'POST', `/api/songs/${SID}/from-score`, { follow: 'nope', count: 0, style: 5, dry: true });
    no5xx(`${name}: 이 악보로 곡 만들기 요청`, fs2);
    for (const made of fs2.json?.songs || []) { await api(BASE, 'POST', `/api/songs/${made.id}/cancel`, {}); if (made.id !== SID) { await api(BASE, 'PATCH', `/api/songs/${made.id}`, { trashed: true }); await raw(BASE, 'DELETE', `/api/songs/${made.id}`); } }
    await waitSong(BASE, SID, (s) => !['queued', 'generating'].includes(s.status), 20000);
  }
  ok('이상한 악보 뒤 서버 살아 있음', await alive(BASE));
  let x = await put(orig);
  ok('원래 악보 다시 저장', x.status === 200 && JSON.stringify((await cur()).score.notes) === JSON.stringify(orig.notes));
  ok('고친 표시', (await cur()).song.scoreEdited === true);
  x = await api(BASE, 'POST', `/api/songs/${SID}/score/reset`, {});
  ok('자동 악보로 되돌리기', x.status === 200 && Array.isArray(x.json.score.notes) && (await cur()).song.scoreEdited === false, x.text.slice(0, 100));
  x = await api(BASE, 'POST', `/api/songs/${SID}/verify`, {}); clientErr('소리 없는 곡 연주 검증 거절', x);
  x = await api(BASE, 'POST', `/api/songs/${SID}/transcribe`, {}); clientErr('소리 없는 곡 받아쓰기 거절', x);
  const st = (await cur()).song.status;
  ok('시험곡 상태 정상', ['draft', 'error', 'cancelled'].includes(st), st);
}

// ───────── 7. 만들기 요청 검사 ─────────
section('만들기 요청');
{
  const cleanup = async (songs) => { for (const s of songs || []) { await api(BASE, 'POST', `/api/songs/${s.id}/cancel`, {}); await waitSong(BASE, s.id, (v) => !['queued', 'generating'].includes(v.status), 30000); await api(BASE, 'PATCH', `/api/songs/${s.id}`, { trashed: true }); await raw(BASE, 'DELETE', `/api/songs/${s.id}`); } };
  for (const b of [{}, { lyrics: '', style: '' }, { lyrics: '   ', style: '  ' }, { lyrics: '', style: 'pop' }, { lyrics: null, style: null }, { instrumental: true }, { instrumental: true, lyrics: '', style: '' }]) clientErr(`노래: 빈 요청 거절 ${JSON.stringify(b)}`, await api(BASE, 'POST', '/api/generate', b));
  for (const b of [{}, { text: '' }, { text: '   ' }, { text: null }]) clientErr(`음성: 빈 글 거절 ${JSON.stringify(b)}`, await api(BASE, 'POST', '/api/speech', b));
  for (const b of [{}, { prompt: '' }, { prompt: '  ' }, { prompt: null }]) clientErr(`효과음: 빈 설명 거절 ${JSON.stringify(b)}`, await api(BASE, 'POST', '/api/sound', b));
  for (const b of [{}, { lyrics: '' }, { lyrics: '   ' }, { lyrics: null }, { lyrics: '[Verse]\n[Chorus]' }]) clientErr(`악보 먼저: 빈 가사 거절 ${JSON.stringify(b)}`, await api(BASE, 'POST', '/api/compose', b));
  // 값의 범위: 이상한 값은 알아서 정해진 값으로 바뀐다
  const g = async (b) => { const x = await api(BASE, 'POST', '/api/generate', { lyrics: '라라라', style: 'pop', count: 1, ...b }); const s = x.json?.songs?.[0]; await cleanup(x.json?.songs); return { x, s }; };
  for (const [name, b, test] of [
    ['빠르기 문자', { bpm: 'fast' }, (s) => s.params.bpm >= 40 && s.params.bpm <= 220], ['빠르기 0', { bpm: 0 }, (s) => s.params.bpm >= 40], ['빠르기 1000', { bpm: 1000 }, (s) => s.params.bpm <= 220], ['빠르기 소수', { bpm: 97.6 }, (s) => Number.isInteger(s.params.bpm)], ['빠르기 음수', { bpm: -3 }, (s) => s.params.bpm >= 40], ['빠르기 지정', { bpm: 133 }, (s) => s.params.bpm === 133 && s.auto.bpm === false],
    ['박자 이상', { timeSig: '9/9' }, (s) => ['4/4', '3/4', '6/8', '2/4'].includes(s.params.timeSig)], ['박자 숫자', { timeSig: 4 }, (s) => ['4/4', '3/4', '6/8', '2/4'].includes(s.params.timeSig)], ['박자 3/4', { timeSig: '3/4' }, (s) => s.params.timeSig === '3/4'],
    ['조 이상', { key: 'H 장조' }, (s) => /^[A-G][#b]? (major|minor)$/.test(s.params.key)], ['조 숫자', { key: 5 }, (s) => /^[A-G][#b]? (major|minor)$/.test(s.params.key)], ['조 객체', { key: {} }, (s) => /^[A-G][#b]? (major|minor)$/.test(s.params.key)], ['조 auto', { key: 'auto' }, (s) => /^[A-G][#b]? (major|minor)$/.test(s.params.key) && s.auto.key === true], ['조 지정', { key: 'F# minor' }, (s) => s.params.key === 'F# minor'], ['조 소문자', { key: 'bb MAJOR' }, (s) => /^[A-G][#b]? (major|minor)$/.test(s.params.key)],
    ['길이 0', { duration: 0 }, (s) => s.params.duration >= 10 && s.params.duration <= 600], ['길이 9999', { duration: 9999 }, (s) => s.params.duration <= 600], ['길이 문자', { duration: 'long' }, (s) => s.params.duration >= 10], ['길이 소수', { duration: 45.5 }, (s) => Number.isInteger(s.params.duration)], ['길이 지정', { duration: 60 }, (s) => s.params.duration === 60],
    ['씨앗 음수', { seed: -1 }, (s) => Number.isInteger(s.params.seed) && s.params.seed >= 0], ['씨앗 소수', { seed: 1.5 }, (s) => Number.isInteger(s.params.seed)], ['씨앗 문자', { seed: 'abc' }, (s) => Number.isInteger(s.params.seed)], ['씨앗 지정', { seed: 12345 }, (s) => s.params.seed === 12345], ['씨앗 너무 큼', { seed: 1e15 }, (s) => Number.isInteger(s.params.seed) && s.params.seed <= 2 ** 31],
    ['보컬 이상', { vocal: 'robot' }, (s) => ['auto', 'male', 'female'].includes(s.params.vocal)], ['보컬 객체', { vocal: {} }, (s) => ['auto', 'male', 'female'].includes(s.params.vocal)], ['보컬 남성', { vocal: 'male' }, (s) => s.params.vocal === 'male'],
    ['제목 객체', { title: {} }, (s) => typeof s.title === 'string' && s.title !== '[object Object]' && s.title.length > 0], ['제목 숫자', { title: 7 }, (s) => typeof s.title === 'string'], ['제목 아주 김', { title: '가'.repeat(900) }, (s) => s.title.length <= 200], ['제목 줄바꿈', { title: '가\n나' }, (s) => !/\n/.test(s.title)],
    ['작업공간 객체', { workspace: {} }, (s) => typeof s.workspace === 'string' && s.workspace.length > 0], ['작업공간 숫자', { workspace: 5 }, (s) => typeof s.workspace === 'string'], ['작업공간 빈 값', { workspace: '' }, (s) => typeof s.workspace === 'string' && s.workspace.length > 0],
    ['연주곡 값이 문자', { instrumental: 'false', lyrics: '라' }, (s) => typeof s.instrumental === 'boolean'], ['스타일 숫자', { style: 5 }, (s) => typeof s.style === 'string'], ['가사 숫자', { lyrics: 5 }, (s) => typeof s.lyrics === 'string'], ['스타일 아주 김', { style: 'rock, '.repeat(2000) }, (s) => s.style.length <= 1000], ['가사 아주 김', { lyrics: '라라라\n'.repeat(5000) }, (s) => s.lyrics.length <= 20000],
  ]) { const { x, s } = await g(b); ok(`노래 요청 ${name}`, x.status < 500 && (x.status >= 400 ? hasHangul(x.json?.error) : !!s && test(s)), `status ${x.status} ${JSON.stringify(s?.params || x.json).slice(0, 160)} title=${JSON.stringify(s?.title)?.slice(0, 30)} ws=${JSON.stringify(s?.workspace)}`); }
  for (const [c, want] of [[0, 1], [1, 1], [2, 2], [4, 4], [5, 4], [99, 4], [-1, 1], ['x', 2], [null, 2], [2.7, 2], [{}, 2]]) { const x = await api(BASE, 'POST', '/api/generate', { lyrics: '라', style: 'pop', count: c }); ok(`곡 수 ${JSON.stringify(c)} → 1~4곡`, x.status === 200 && x.json.songs.length >= 1 && x.json.songs.length <= 4, `status ${x.status} n=${x.json?.songs?.length}`); await cleanup(x.json?.songs); }
  // 모델 서버가 꺼져 있을 때: 요청은 받아들이고, 곡이 한국어 안내와 함께 오류 상태가 된다
  const st = (await raw(BASE, 'GET', '/api/status')).json;
  if (!st.mlx) {
    for (const [name, b] of [['없는 목소리', { text: '안녕', mode: 'clone', voice: '없는목소리' }], ['이상한 이름', { text: '안녕', mode: 'clone', voice: '../../x' }], ['이름 없음', { text: '안녕', mode: 'clone' }], ['이름이 객체', { text: '안녕', mode: 'clone', voice: {} }]]) clientErr(`목소리 따라 하기 ${name} 거절`, await api(BASE, 'POST', '/api/speech', b));
    for (const [name, p, b] of [['노래', '/api/generate', { lyrics: '라라라', style: 'pop', count: 1 }], ['연주곡', '/api/generate', { style: 'piano', instrumental: true, count: 1 }], ['음성', '/api/speech', { text: '안녕하세요' }], ['효과음', '/api/sound', { prompt: '빗소리' }]]) {
      const x = await api(BASE, 'POST', p, b);
      const s = x.json?.songs?.[0];
      ok(`모델 서버 꺼짐 ${name}: 요청 받음`, x.status === 200 && !!s, `status ${x.status} ${x.text.slice(0, 100)}`);
      if (s) { const end = await waitSong(BASE, s.id, (v) => v.status === 'error' || v.status === 'ready', 40000); ok(`모델 서버 꺼짐 ${name}: 한국어 오류 안내`, end?.status === 'error' && hasHangul(end.error) && !/ECONNREFUSED|ENOENT|undefined|TypeError|fetch failed/.test(end.error), `${end?.status} ${end?.error}`); ok(`모델 서버 꺼짐 ${name}: 진행 표시 지워짐`, !end?.progress); await cleanup([s]); }
    }
    let x = await api(BASE, 'POST', '/api/lyrics', { prompt: '봄' });
    ok('모델 서버 꺼짐 가사 쓰기: 한국어 안내', (x.status === 503 && hasHangul(x.json?.error)) || (x.status === 200 && /\[오류\]/.test(x.text) && hasHangul(x.text)), `status ${x.status} ${x.text.slice(0, 120)}`);
    x = await api(BASE, 'POST', `/api/songs/${SID}/cover`, {});
    no5xx('모델 서버 꺼짐 커버 그림 요청', x);
    const end = await waitSong(BASE, SID, (v) => v.coverStatus !== 'working', 30000);
    ok('모델 서버 꺼짐 커버 그림: 한국어 안내, 진행 표시 지워짐', !end.coverStatus && !end.hasCover && hasHangul(end.coverError), `${end.coverStatus} ${end.coverError}`);
    x = await api(BASE, 'POST', `/api/songs/${SID}/from-score`, { follow: 'balanced' });
    ok('모델 서버 꺼짐 악보로 곡 만들기: 요청 받음', x.status === 200, x.text.slice(0, 100));
    const e2 = await waitSong(BASE, SID, (v) => v.status === 'error', 40000);
    ok('모델 서버 꺼짐 악보로 곡 만들기: 한국어 오류 안내', e2?.status === 'error' && hasHangul(e2.error) && !/ECONNREFUSED|ENOENT|undefined|TypeError/.test(e2.error), `${e2?.status} ${e2?.error}`);
    ok('오류 뒤에도 악보는 그대로', (await raw(BASE, 'GET', `/api/songs/${SID}`)).json.score.notes.length > 0);
  }
  // 대기 중 취소, 휴지통
  {
    const x = await api(BASE, 'POST', '/api/generate', { lyrics: '라', style: 'pop', count: 4 });
    const ids = x.json.songs.map((s) => s.id);
    await Promise.all(ids.map((id) => api(BASE, 'POST', `/api/songs/${id}/cancel`, {})));
    await sleep(1500);
    const sts = []; for (const id of ids) sts.push((await waitSong(BASE, id, (v) => !['queued', 'generating'].includes(v.status), 30000)).status);
    ok('만들자마자 취소: 모두 끝난 상태', sts.every((s) => ['cancelled', 'error'].includes(s)), sts.join(','));
    for (const id of ids) await api(BASE, 'PATCH', `/api/songs/${id}`, { trashed: true });
    const del = await Promise.all(ids.flatMap((id) => [raw(BASE, 'DELETE', `/api/songs/${id}`), raw(BASE, 'DELETE', `/api/songs/${id}`)]));
    ok('같은 곡을 동시에 두 번 지워도 문제없음', del.every((r) => r.status === 200 || r.status === 404), del.map((r) => r.status).join(','));
    ok('지운 곡은 목록에 없음', !(await raw(BASE, 'GET', '/api/songs')).json.songs.some((s) => ids.includes(s.id)));
    const y = await api(BASE, 'POST', '/api/generate', { lyrics: '라', style: 'pop', count: 3 });
    for (const s of y.json.songs) await api(BASE, 'PATCH', `/api/songs/${s.id}`, { trashed: true });
    await sleep(1200);
    const q = (await raw(BASE, 'GET', '/api/status')).json.queue;
    ok('휴지통에 넣으면 대기열에서 빠짐', q.generate === 0, JSON.stringify(q));
    for (const s of y.json.songs) await raw(BASE, 'DELETE', `/api/songs/${s.id}`);
  }
  ok('만들기 요청 뒤 서버 살아 있음', await alive(BASE));
  ok('대기열 비어 있음', (await raw(BASE, 'GET', '/api/status')).json.queue.generate === 0);
}

// ───────── 8. 실시간 알림 ─────────
section('실시간 알림');
{
  const http = await import('node:http');
  const u = new URL(BASE);
  const got = await new Promise((resolve) => {
    let text = '';
    const req = http.request({ hostname: u.hostname, port: u.port, path: '/api/events', method: 'GET' }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      setTimeout(async () => { await api(BASE, 'PATCH', `/api/songs/${SID}`, { liked: true }); await api(BASE, 'PATCH', `/api/songs/${SID}`, { liked: false }); setTimeout(() => { req.destroy(); resolve({ status: res.statusCode, type: res.headers['content-type'], text }); }, 500); }, 300);
    });
    req.on('error', () => {});
    req.end();
  });
  ok('알림 연결', got.status === 200 && /event-stream/.test(got.type || ''));
  ok('알림 연결 확인 줄', got.text.startsWith(': ok'));
  const evs = [...got.text.matchAll(/^data: (.*)$/gm)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } });
  ok('곡이 바뀌면 알림이 옴', evs.filter((e) => e && e.type === 'song' && e.payload.id === SID).length >= 2, got.text.slice(0, 200));
  ok('알림 내용이 올바른 JSON', evs.every(Boolean));
  // 연결을 여러 개 열었다 끊어도 서버가 멀쩡한가
  await Promise.all(Array.from({ length: 30 }, () => new Promise((resolve) => { const req = http.request({ hostname: u.hostname, port: u.port, path: '/api/events', method: 'GET' }, (res) => { res.once('data', () => { req.destroy(); resolve(); }); }); req.on('error', resolve); req.end(); })));
  await api(BASE, 'PATCH', `/api/songs/${SID}`, { liked: true });
  ok('알림 연결 30개를 끊은 뒤에도 서버 살아 있음', await alive(BASE));
  await api(BASE, 'PATCH', `/api/songs/${SID}`, { liked: false });
}

// ───────── 9. 목소리 등록 ─────────
section('목소리 등록');
{
  const up = (name, buf, text = '') => raw(BASE, 'POST', `/api/voices?name=${encodeURIComponent(name)}&text=${encodeURIComponent(text)}`, { headers: { 'content-type': 'application/octet-stream', 'content-length': buf.length }, body: buf });
  const v0 = (await raw(BASE, 'GET', '/api/voices')).json;
  ok('목소리 목록', Array.isArray(v0?.voices));
  const w = encodeWavFmt([melody([60, 62, 64, 65], { sr: 44100 })], 44100);
  let x = await up('시험 목소리', w, '도레미파');
  ok('목소리 등록', x.status === 200 && x.json.ok && x.json.name === '시험 목소리', x.text.slice(0, 100));
  ok('등록한 목소리가 목록에 있음', (await raw(BASE, 'GET', '/api/voices')).json.voices.includes('시험 목소리'));
  for (const [nm, name] of [['a/b\\c', '빗금 이름'], ['../../밖', '상위 폴더 이름'], ['', '빈 이름'], ['   ', '공백 이름'], ['.', '점 이름'], ['..', '점 두 개 이름'], ['.숨김', '숨김 이름'], ['가'.repeat(300), '긴 이름'], ['이름\n줄바꿈', '줄바꿈 이름'], ['con:aux*?', '금지 문자 이름']]) {
    x = await up(nm, w);
    const list = (await raw(BASE, 'GET', '/api/voices')).json.voices;
    ok(`${name}: 안전한 이름으로 저장`, x.status === 200 && typeof x.json.name === 'string' && x.json.name.length > 0 && x.json.name.length <= 80 && !/[\\/:*?"<>|\n]/.test(x.json.name) && !/^\.+$/.test(x.json.name) && !x.json.name.startsWith('.') && list.includes(x.json.name), `status ${x.status} ${x.text.slice(0, 100)}`);
  }
  for (const [buf, name] of [[Buffer.alloc(0), '빈 파일'], [Buffer.from('소리가 아닌 글'), '글 파일'], [Buffer.from('RIFF'), 'RIFF만'], [Buffer.concat([Buffer.from('RIFF\x00\x00\x00\x00WAVE'), Buffer.alloc(40)]), '깨진 WAV'], [w.subarray(0, 60), '잘린 WAV'], [Buffer.alloc(2000, 0x41), '쓰레기 값']]) {
    x = await up('잘못된 ' + name, buf);
    clientErr(`${name} 등록 거절`, x);
    ok(`${name}: 목록에 생기지 않음`, !(await raw(BASE, 'GET', '/api/voices')).json.voices.includes('잘못된 ' + name));
  }
  for (const [fmt, name] of [[{ bits: 8 }, '8비트'], [{ bits: 24 }, '24비트'], [{ bits: 32 }, '32비트 정수'], [{ bits: 32, float: true }, '32비트 실수']]) { x = await up('형식 ' + name, encodeWavFmt([melody([60, 64], { sr: 22050 })], 22050, fmt)); ok(`${name} WAV 등록`, x.status === 200, `status ${x.status} ${x.text.slice(0, 100)}`); }
  x = await up('긴 녹음', encodeWavFmt([silence(40, 16000)], 16000));
  ok('40초 녹음도 등록(앞부분만 씀)', x.status === 200);
  ok('목소리 등록 뒤 서버 살아 있음', await alive(BASE));
  // 같은 이름으로 다시 등록하면 바뀐다 (목록에 두 번 생기지 않는다)
  x = await up('시험 목소리', w, '다시');
  ok('같은 이름 다시 등록', x.status === 200 && (await raw(BASE, 'GET', '/api/voices')).json.voices.filter((v) => v === '시험 목소리').length === 1);
  // 지우기
  const del = (name) => raw(BASE, 'DELETE', '/api/voices?name=' + encodeURIComponent(name));
  for (const [nm, name] of [['없는 목소리', '없는 이름'], ['', '빈 이름'], ['../songs', '상위 폴더'], ['../../settings', '설정 파일'], ['.', '점'], ['시험 목소리.wav', '확장자 붙인 이름']]) clientErr(`목소리 지우기(${name}) 거절`, await del(nm));
  ok('잘못된 지우기 뒤에도 목소리가 남아 있음', (await raw(BASE, 'GET', '/api/voices')).json.voices.includes('시험 목소리'));
  const all = (await raw(BASE, 'GET', '/api/voices')).json.voices;
  for (const v of all) { x = await del(v); ok(`목소리 "${v.slice(0, 20)}" 지우기`, x.status === 200 && x.json?.ok, `status ${x.status} ${x.text.slice(0, 100)}`); }
  ok('모두 지우면 목록이 빔', (await raw(BASE, 'GET', '/api/voices')).json.voices.length === 0, JSON.stringify((await raw(BASE, 'GET', '/api/voices')).json));
  clientErr('이미 지운 목소리 다시 지우기 거절', await del('시험 목소리'));
  clientErr('지운 목소리로 따라 하기 거절', await api(BASE, 'POST', '/api/speech', { text: '안녕', mode: 'clone', voice: '시험 목소리' }));
  for (const m of ['PUT', 'PATCH']) clientErr(`목소리 주소에 ${m} 거절`, await raw(BASE, m, '/api/voices'));
}

// ───────── 편곡(악기 더하기) ─────────
section('편곡');
{
  const c = await api(BASE, 'POST', '/api/compose', { lyrics: '[Verse]\n창밖에 눈이 내려와\n조용히 너를 불러 봐\n[Chorus]\n눈 오는 날엔 만나요\n따뜻한 손을 잡아요', title: '편곡 시험', bpm: 96, key: 'C major', timeSig: '4/4' });
  const aid = c.json.song.id, bars = c.json.score.bars;
  const arr = (body) => api(BASE, 'POST', `/api/songs/${aid}/arrange`, body);
  const getSc = async () => (await raw(BASE, "GET", `/api/songs/${aid}`)).json?.score || {};
  const info = (r) => { try { return JSON.parse(decodeURIComponent(r.headers['x-arrange'])); } catch { return {}; } };
  let r = await arr({});
  ok('편곡 미리 듣기: WAV', r.status === 200 && r.headers['content-type'] === 'audio/wav' && r.buf.slice(0, 4).toString('latin1') === 'RIFF' && r.buf.length > 100000, r.status + ' ' + r.text.slice(0, 80));
  ok('미리 듣기는 저장하지 않음', r.headers['cache-control'] === 'no-store');
  ok('편곡 정보(스타일·악기)를 함께 알려 줌', info(r).instruments?.length >= 2 && info(r).bars === bars, r.headers['x-arrange']);
  ok('미리 듣기는 40초 이내', r.buf.length <= 48000 * 4 * 40 + 100);
  r = await arr({ seconds: 12 });
  ok('길이를 줄여 달라면 줄임', r.status === 200 && r.buf.length <= 48000 * 4 * 12 + 100 && r.buf.length > 48000 * 4 * 9);
  for (const st of ['ballad', 'pop', 'acoustic', 'rock', 'dance', 'rnb', 'trot', 'swing', 'bossa']) { r = await arr({ arrange: { style: st }, seconds: 10 }); ok(`스타일 ${st}`, r.status === 200 && info(r).style === st, r.status + ' ' + r.headers['x-arrange']); }
  r = await arr({ arrange: { style: 'pop', instruments: ['bass', 'drums'] }, seconds: 10 });
  ok('고른 악기만', info(r).instruments?.join() === 'bass,drums', r.headers['x-arrange']);
  r = await arr({ arrange: { intro: 2, outro: 2 }, seconds: 10 });
  ok('전주·후주 마디가 더해짐', info(r).bars === bars + 4, r.headers['x-arrange']);
  r = await arr({ arrange: { style: 'zzz', instruments: 'x', fullness: 'a', intro: 999, outro: -1 }, seconds: 10 });
  ok('이상한 설정은 기본값으로', r.status === 200 && info(r).bars === bars + 8, r.status + ' ' + r.headers['x-arrange']);
  r = await arr({ arrange: { on: false }, seconds: 10 });
  ok('꺼 둔 채로 미리 듣기를 눌러도 됨', r.status === 200);
  r = await arr({ format: 'mid', arrange: { style: 'ballad' } });
  ok('악기별 MIDI', r.status === 200 && r.headers['content-type'] === 'audio/midi' && r.buf.slice(0, 4).toString('latin1') === 'MThd' && ((r.buf[10] << 8) | r.buf[11]) === info(r).instruments.length + 2, r.status);
  ok('미리 듣기 뒤에도 저장된 악보는 그대로', (await getSc()).bars === bars);
  r = await arr({ score: { notes: [] } });
  clientErr('음표 없는 악보로 편곡 거절', r);
  clientErr('깨진 요청 거절', await api(BASE, 'POST', `/api/songs/${aid}/arrange`, '{oops'));
  ok('없는 곡은 404', (await api(BASE, 'POST', '/api/songs/nope/arrange', {})).status === 404);
  for (const m of ['GET', 'PUT', 'DELETE']) { const x = await raw(BASE, m, `/api/songs/${aid}/arrange`); ok(`편곡 주소에 ${m} 거절`, x.status >= 400 && x.status < 500, x.status); }
  // 스윙 표시는 악보 저장·내려받기에 이어진다
  const sc0 = (await getSc());
  let p = await api(BASE, 'PUT', `/api/songs/${aid}/score`, { ...sc0, swing: { unit: 8, ratio: 0.667 } });
  ok('스윙 표시 저장', p.status === 200 && (await getSc()).swing?.unit === 8);
  p = await api(BASE, 'PUT', `/api/songs/${aid}/score`, { ...sc0, swing: null });
  ok('스윙 끄기 저장', p.status === 200 && !(await getSc()).swing);
  p = await api(BASE, 'PUT', `/api/songs/${aid}/score`, { ...sc0, swing: { unit: 7, ratio: 5 } });
  ok('이상한 스윙 값은 버리고 저장', p.status === 200 && !(await getSc()).swing);
  // 악보 → 곡 요청에 편곡 설정이 실린다(모델 서버가 꺼져 있어도 요청은 받아 준다)
  const fsr = await api(BASE, 'POST', `/api/songs/${aid}/from-score`, { style: '발라드', arrange: { style: 'ballad', instruments: ['piano', 'bass'], intro: 2, outro: 2 } });
  ok('악보 → 곡: 편곡 설정을 받음', fsr.status === 200 && fsr.json.songs[0].fromScore?.arrange?.style === 'ballad' && fsr.json.songs[0].fromScore.arrange.instruments.join() === 'piano,bass', fsr.status + ' ' + fsr.text.slice(0, 200));
  ok('악보 → 곡: 전주·후주가 악보에 더해짐', (await getSc()).bars === bars + 4);
  await waitSong(BASE, aid, (x) => !['queued', 'generating'].includes(x.status), 90000);
  const again = await api(BASE, 'POST', `/api/songs/${aid}/from-score`, { style: '발라드', arrange: { style: 'ballad', intro: 2, outro: 2 } });
  ok('다시 만들어도 전주가 두 번 붙지 않음', again.status !== 200 || (await getSc()).bars === bars + 4, again.status + ' ' + (await getSc()).bars);
  await waitSong(BASE, aid, (x) => !['queued', 'generating'].includes(x.status), 90000);
  const off = await api(BASE, 'POST', `/api/songs/${aid}/from-score`, { style: '발라드', arrange: { on: false } });
  ok('악기 더하기를 끄면 편곡 설정이 실리지 않음', off.status !== 200 || !off.json.songs[0].fromScore?.arrange, off.text.slice(0, 200));
  await waitSong(BASE, aid, (x) => !['queued', 'generating'].includes(x.status), 90000);
  await api(BASE, 'PATCH', `/api/songs/${aid}`, { trashed: true }); await raw(BASE, 'DELETE', `/api/songs/${aid}`);
  ok('편곡 시험곡 정리', (await raw(BASE, 'GET', '/api/songs')).json.songs.length === 1);
}

// ───────── 10. 한꺼번에 몰리는 요청 ─────────
section('동시 요청');
{
  const rs = await Promise.all(Array.from({ length: 120 }, (_, i) => raw(BASE, 'GET', ['/api/status', '/api/songs', '/', '/app.js', '/api/setup', '/api/voices'][i % 6])));
  ok('동시에 120개 요청 모두 200', rs.every((r) => r.status === 200), rs.map((r) => r.status).filter((s) => s !== 200).join(','));
  const cs = await Promise.all(Array.from({ length: 12 }, (_, i) => api(BASE, 'POST', '/api/compose', { lyrics: `[Verse]\n동시에 만드는 노래 ${i}\n잘 되는지 보자`, title: '동시 ' + i, seed: i + 1 })));
  ok('동시에 악보 12개 만들기', cs.every((r) => r.status === 200 && r.json.song.id), cs.map((r) => r.status).join(','));
  ok('만든 곡의 번호가 모두 다름', new Set(cs.map((r) => r.json?.song?.id)).size === 12);
  const list = (await raw(BASE, 'GET', '/api/songs')).json.songs;
  ok('목록이 최신순', list.every((s, i) => i === 0 || list[i - 1].createdAt >= s.createdAt));
  for (const r of cs) { await api(BASE, 'PATCH', `/api/songs/${r.json.song.id}`, { trashed: true }); await raw(BASE, 'DELETE', `/api/songs/${r.json.song.id}`); }
  ok('정리', (await raw(BASE, 'GET', '/api/songs')).json.songs.length === 1);
}

// 마무리: 시험곡 지우기
await api(BASE, 'PATCH', `/api/songs/${SID}`, { trashed: true });
const del = await raw(BASE, 'DELETE', `/api/songs/${SID}`);
section('마무리');
ok('시험곡 지우기', del.status === 200);
ok('목록 비어 있음', (await raw(BASE, 'GET', '/api/songs')).json.songs.length === 0);
ok('끝까지 서버 살아 있음', await alive(BASE));

const out = report(OUT);
process.exit(out.fail ? 1 : 0);
