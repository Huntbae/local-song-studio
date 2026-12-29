// 실제 사용 흐름 시험 (모델 서버가 켜진 시험용 서버에서 돈다)
//   BASE=http://localhost:4182 STAGE=audio node test/qa/t_flow.mjs   소리 올리기 · 받아 적기 · 내려받기
//   BASE=http://localhost:4182 STAGE=gen   node test/qa/t_flow.mjs   작사 · 곡 만들기 · 음성 · 효과음 · 커버
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ok, section, report, api, raw, alive, sleep, waitSong, encodeWavFmt, melody, noise, silence, hasHangul } from './lib.mjs';
import { decodeWav, encodeWav } from '../../server/dsp/wav.mjs';
import { sanitize } from '../../web/score-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.BASE || 'http://localhost:4182';
const STAGE = (process.env.STAGE || 'audio,gen').split(',');
const OUT = process.env.OUT || '';
const FFMPEG = process.env.FFMPEG || ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', path.join(os.homedir(), '.local/bin/ffmpeg')].find((p) => fs.existsSync(p)) || '';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'songjakga-flow-'));
const T0 = Date.now();
const note = (m) => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}초] ${m}`);

const upload = (buf, q = {}) => raw(BASE, 'POST', '/api/upload?' + new URLSearchParams(q), { headers: { 'content-length': buf.length }, body: buf, timeoutMs: 120000 });
const getSong = async (id) => (await raw(BASE, 'GET', '/api/songs/' + id)).json;
const list = async () => (await raw(BASE, 'GET', '/api/songs')).json?.songs || [];
const purge = async (id) => { await api(BASE, 'PATCH', '/api/songs/' + id, { trashed: true }); return api(BASE, 'DELETE', '/api/songs/' + id); };
const clientErr = (name, r) => ok(name, r.status >= 400 && r.status < 500 && hasHangul(r.json?.error), `status ${r.status} ${r.text.slice(0, 160)}`);
const isWav = (buf) => { try { const w = decodeWav(buf); return w.channels[0].length / w.sampleRate; } catch { return 0; } };
const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, a.length)); };
/** WAV 머리말의 한 값을 바꾼다 */
const patchWav = (buf, off, bytes, val) => { const b = Buffer.from(buf); if (bytes === 2) b.writeUInt16LE(val, off); else b.writeUInt32LE(val, off); return b; };

const tune = [60, 62, 64, 65, 67, 67, 69, 67, 65, 64, 62, 60];
const base16 = encodeWavFmt([melody(tune, { bpm: 120 })], 44100);
const baseSec = isWav(base16);

async function stageAudio() {
  section('소리 파일 읽기');
  const m1 = melody(tune, { sr: 22050 });
  for (const [name, o, tol] of [['8비트', { bits: 8 }, 0.02], ['16비트', { bits: 16 }, 0.001], ['24비트', { bits: 24 }, 0.0001], ['32비트', { bits: 32 }, 0.0001], ['32비트 실수', { bits: 32, float: true }, 0.00001], ['64비트 실수', { bits: 64, float: true }, 0.00001]]) {
    for (const nch of [1, 2]) {
      const r = (() => { try { return decodeWav(encodeWavFmt(Array.from({ length: nch }, () => m1), 22050, o)); } catch (e) { return e; } })();
      let err = 0; if (!(r instanceof Error)) for (let i = 0; i < m1.length; i += 37) err = Math.max(err, Math.abs(r.channels[nch - 1][i] - Math.max(-1, Math.min(1, m1[i]))));
      ok(`WAV ${name} ${nch}채널 읽기`, !(r instanceof Error) && r.sampleRate === 22050 && r.channels.length === nch && r.channels[0].length === m1.length && err <= tol, r instanceof Error ? r.message : `오차 ${err}`);
    }
  }
  // 덩어리 순서가 다른 WAV (앞에 LIST, 홀수 길이 덩어리)
  const withList = Buffer.concat([base16.subarray(0, 12), Buffer.from('LIST'), Buffer.from([5, 0, 0, 0]), Buffer.from('INFOx'), Buffer.from([0]), base16.subarray(12)]);
  withList.writeUInt32LE(withList.length - 8, 4);
  ok('WAV 앞에 다른 덩어리가 있어도 읽기', Math.abs(isWav(withList) - baseSec) < 0.001);
  const broken = [
    ['채널 0개', patchWav(base16, 22, 2, 0)], ['채널 60000개', patchWav(base16, 22, 2, 60000)], ['표본화 주파수 0', patchWav(base16, 24, 4, 0)], ['표본화 주파수 40억', patchWav(base16, 24, 4, 4000000000)],
    ['비트 수 0', patchWav(base16, 34, 2, 0)], ['비트 수 12', patchWav(base16, 34, 2, 12)], ['비트 수 65535', patchWav(base16, 34, 2, 65535)], ['알 수 없는 형식(압축)', patchWav(base16, 20, 2, 85)],
    ['fmt 길이 0', patchWav(base16, 16, 4, 0)], ['fmt 길이 40억', patchWav(base16, 16, 4, 4000000000)], ['머리말만', base16.subarray(0, 44)], ['12바이트', base16.subarray(0, 12)], ['20바이트', base16.subarray(0, 20)], ['빈 파일', Buffer.alloc(0)],
    ['RIFF인데 WAVE 아님', Buffer.concat([Buffer.from('RIFF\u0000\u0000\u0000\u0000AVI '), base16.subarray(12)])], ['data 덩어리 없음', Buffer.concat([base16.subarray(0, 36), Buffer.from('junk'), base16.subarray(40, 400)])],
  ];
  for (const [name, buf] of broken) {
    const t = Date.now();
    const r = (() => { try { const w = decodeWav(buf); return w.channels[0].length / w.sampleRate; } catch (e) { return e; } })();
    ok(`잘못된 WAV(${name}) → 곧바로 거절하거나 빈 소리`, (r instanceof Error ? hasHangul(r.message) : r === 0 || Number.isFinite(r)) && Date.now() - t < 2000, r instanceof Error ? r.message : `길이 ${r}초, ${Date.now() - t}ms`);
  }
  ok('data 길이가 파일보다 길게 적힌 WAV → 있는 만큼 읽기', Math.abs(isWav(patchWav(base16, 40, 4, 4000000000)) - baseSec) < 0.001);
  ok('끝이 잘린 WAV → 있는 만큼 읽기', Math.abs(isWav(base16.subarray(0, base16.length - 20001)) - (baseSec - 20001 / 88200)) < 0.01);

  section('소리 올리기');
  const n0 = (await list()).length;
  const kept = [];
  for (const [name, buf, sec] of [
    ['16비트 모노 44.1k', base16, baseSec], ['8비트 모노', encodeWavFmt([melody(tune)], 44100, { bits: 8 }), baseSec], ['24비트 스테레오 48k', encodeWavFmt([melody(tune, { sr: 48000 }), melody(tune, { sr: 48000 })], 48000, { bits: 24 }), baseSec],
    ['32비트 실수 스테레오', encodeWavFmt([melody(tune), melody(tune)], 44100, { bits: 32, float: true }), baseSec], ['64비트 실수', encodeWavFmt([melody(tune)], 44100, { bits: 64, float: true }), baseSec], ['32비트 정수 96k', encodeWavFmt([melody(tune, { sr: 96000 })], 96000, { bits: 32 }), baseSec],
    ['8k 전화 음질', encodeWavFmt([melody(tune, { sr: 8000 })], 8000), baseSec], ['22.05k', encodeWavFmt([melody(tune, { sr: 22050 })], 22050), baseSec], ['6채널', encodeWavFmt(Array.from({ length: 6 }, () => melody(tune)), 44100), baseSec],
    ['앞에 다른 덩어리', withList, baseSec], ['무음 3초', encodeWavFmt([silence(3)], 44100), 3], ['잡음 2초', encodeWavFmt([noise(2)], 44100), 2], ['딱 1초', encodeWavFmt([melody([60, 64], { bpm: 240, lead: 0, beats: 1 }).subarray(0, 44100)], 44100), 1],
  ]) {
    const r = await upload(buf, { name: name + '.wav', title: '올리기 ' + name });
    const s = r.json?.songs?.[0];
    if (!ok(`WAV(${name}) 올리기`, r.status === 200 && s?.hasAudio && s.status === 'ready' && Math.abs(s.duration - sec) < 0.05 && s.title === '올리기 ' + name, `status ${r.status} ${r.text.slice(0, 200)}`)) continue;
    const a = await raw(BASE, 'GET', `/media/${s.id}/audio.wav`);
    ok(`WAV(${name}) 다시 듣기`, a.status === 200 && Math.abs(isWav(a.buf) - sec) < 0.05 && /audio\/(wav|x-wav|wave)/.test(a.headers['content-type'] || ''), `status ${a.status} ${a.headers['content-type']}`);
    kept.push(s.id);
  }
  if (FFMPEG) {
    fs.writeFileSync(path.join(TMP, 'a.wav'), base16);
    for (const [ext, args, tol] of [['mp3', ['-codec:a', 'libmp3lame', '-b:a', '128k'], 0.15], ['m4a', ['-codec:a', 'aac', '-b:a', '128k'], 0.15], ['flac', ['-codec:a', 'flac'], 0.05], ['ogg', ['-codec:a', 'libvorbis'], 0.15], ['opus', ['-codec:a', 'libopus'], 0.15], ['aiff', [], 0.05], ['mp4', ['-codec:a', 'aac'], 0.15], ['mka', ['-codec:a', 'flac'], 0.05], ['alaw.wav', ['-codec:a', 'pcm_alaw', '-ar', '8000'], 0.05], ['adpcm.wav', ['-codec:a', 'adpcm_ms'], 0.1]]) {
      const f = path.join(TMP, 'a.' + ext);
      try { execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', path.join(TMP, 'a.wav'), ...args, f]); } catch (e) { note(`ffmpeg가 ${ext} 형식을 만들지 못해 건너뜀`); continue; }
      const buf = fs.readFileSync(f);
      const r = await upload(buf, { name: '노래.' + ext });
      const s = r.json?.songs?.[0];
      if (!ok(`${ext} 파일 올리기`, r.status === 200 && s?.hasAudio && Math.abs(s.duration - baseSec) < tol && s.title === '노래' + (ext.includes('.') ? '.' + ext.split('.')[0] : ''), `status ${r.status} ${r.text.slice(0, 240)}`)) continue;
      const a = await raw(BASE, 'GET', `/media/${s.id}/audio.wav`);
      const w = (() => { try { return decodeWav(a.buf); } catch { return null; } })();
      ok(`${ext} 파일이 들을 수 있는 소리로 바뀜`, w && rms(w.channels[0]) > 0.01, w ? `크기 ${rms(w.channels[0])}` : '읽지 못함');
      kept.push(s.id);
      const v = await raw(BASE, 'POST', '/api/voices?name=' + encodeURIComponent('시험목소리-' + ext), { headers: { 'content-length': buf.length }, body: buf });
      ok(`${ext} 파일로 목소리 등록`, v.status === 200 && v.json?.ok, `status ${v.status} ${v.text.slice(0, 160)}`);
      await raw(BASE, 'DELETE', '/api/voices?name=' + encodeURIComponent('시험목소리-' + ext));
    }
  } else note('ffmpeg가 없어 MP3 등 다른 형식 시험은 건너뜀');
  // 가사를 함께 올리기: 가사는 주소에 실려 가므로 아주 긴 가사도 끊기지 않아야 한다(한글 2,300자쯤부터 연결이 끊기던 오류)
  for (const n of [300, 1500, 2500, 6000, 20000]) {
    const lyrics = Array.from({ length: Math.ceil(n / 14) }, () => '바람이 불어와 꽃잎이 날려').join('\n').slice(0, n).trim();
    let r = null, err = '';
    try { r = await upload(base16, { name: `긴가사${n}.wav`, lyrics }); } catch (e) { err = e.message; }
    const s = r?.json?.songs?.[0];
    if (ok(`가사 ${n}자와 함께 올리기`, r?.status === 200 && s?.lyrics === lyrics, `status ${r?.status} ${err} 가사 ${s?.lyrics?.length}자`)) kept.push(s.id);
  }
  {
    const r = await upload(base16, { name: '너무긴가사.wav', lyrics: '가'.repeat(30000) });
    const s = r.json?.songs?.[0];
    if (ok('한도(2만 자)를 넘는 가사는 잘라서 받음', r.status === 200 && s?.lyrics?.length === 20000, `status ${r.status} 가사 ${s?.lyrics?.length}자`)) kept.push(s.id);
    const v = await raw(BASE, 'POST', '/api/voices?name=' + encodeURIComponent('긴대본') + '&text=' + encodeURIComponent('녹음에서 말한 내용입니다. '.repeat(400)), { headers: { 'content-length': base16.length }, body: base16 });
    ok('아주 긴 대본과 함께 목소리 등록', v.status === 200 && v.json?.ok, `status ${v.status} ${v.text.slice(0, 160)}`);
    await raw(BASE, 'DELETE', '/api/voices?name=' + encodeURIComponent(v.json?.name || '긴대본'));
  }
  ok('올린 곡이 모두 목록에 있음', kept.every((id) => true) && (await list()).length === n0 + kept.length, `${(await list()).length} ≠ ${n0}+${kept.length}`);
  // 받아 적기를 기다리는 곡을 바로 지워도 문제없어야 한다
  for (const id of kept.slice(1)) await purge(id);
  ok('기다리던 곡들을 지움', (await list()).length === n0 + 1);

  section('잘못된 파일 올리기');
  const n1 = (await list()).length;
  const bads = [['빈 파일', Buffer.alloc(0)], ['글 파일', Buffer.from('이것은 소리가 아닙니다\n'.repeat(200))], ['무작위 바이트', Buffer.from(Array.from({ length: 30000 }, (_, i) => (i * 7919 + 13) % 256))], ['HTML', Buffer.from('<!doctype html><html><body>hi</body></html>')], ['0.3초', encodeWavFmt([silence(0.3)], 44100)], ['0.99초', encodeWavFmt([silence(0.99)], 44100)], ['PNG 머리말', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2000)])], ...broken.filter(([n]) => n !== '빈 파일' && n !== '비트 수 12')]; // 12비트 WAV는 ffmpeg가 읽을 수 있어 받아도 된다
  for (const [name, buf] of bads) {
    const t = Date.now();
    const r = await upload(buf, { name: name + '.wav' });
    clientErr(`잘못된 파일(${name}) 거절`, r);
    ok(`잘못된 파일(${name}) 뒤 서버 응답(${Date.now() - t}ms)`, Date.now() - t < 20000 && await alive(BASE));
    const v = await raw(BASE, 'POST', '/api/voices?name=' + encodeURIComponent('나쁜목소리'), { headers: { 'content-length': buf.length }, body: buf });
    if (name === '0.99초') ok('0.99초 목소리는 등록됨(0.5초 이상이면 됨)', v.status === 200); else clientErr(`잘못된 파일(${name}) 목소리 등록 거절`, v);
    if (v.status === 200) await raw(BASE, 'DELETE', '/api/voices?name=' + encodeURIComponent('나쁜목소리'));
  }
  ok('잘못된 파일은 보관함에 남지 않음', (await list()).length === n1, `${(await list()).length} ≠ ${n1}`);
  ok('잘못된 목소리는 목록에 남지 않음', !((await raw(BASE, 'GET', '/api/voices')).json?.voices || []).includes('나쁜목소리'));
  for (const [name, q] of [['이름 없음', {}], ['아주 긴 이름', { name: '가'.repeat(500) + '.wav' }], ['경로가 든 이름', { name: '../../../etc/passwd.wav', title: '../../x' }], ['이상한 박자·빠르기', { timeSig: '99/1', bpm: 'abc', instrumental: 'yes', workspace: '' }], ['줄바꿈 든 제목', { title: '첫 줄\n둘째 줄\u0000' }]]) {
    const r = await upload(base16, q);
    const s = r.json?.songs?.[0];
    ok(`올리기 값 정리(${name})`, r.status === 200 && s && s.title.length > 0 && s.title.length <= 80 && !/[\/\\\n\u0000]/.test(s.title) && ['auto', '4/4', '3/4', '6/8', '2/4'].includes(s.params.timeSig) && (s.params.bpm === null || (s.params.bpm >= 40 && s.params.bpm <= 220)) && typeof s.workspace === 'string' && s.workspace, r.text.slice(0, 200));
    if (s) await purge(s.id);
  }

  section('받아 적기(합성음)');
  const first = kept[0];
  let s = await waitSong(BASE, first, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 240000);
  ok('합성음 받아 적기가 끝남(성공이든 실패 안내든)', s && (s.scoreStatus === 'ready' || (s.scoreStatus === 'error' && hasHangul(s.scoreError))), JSON.stringify(s && [s.scoreStatus, s.scoreError]));
  note(`합성음 받아 적기: ${s?.scoreStatus} ${s?.scoreError || ''} 음표 ${(await getSong(first))?.score?.notes?.length}`);
  await purge(first);

  section('받아 적기(실제 노래)');
  const songWav = fs.readFileSync(path.join(ROOT, 'test/song.wav'));
  const songSec = isWav(songWav);
  const up = await upload(songWav, { name: '실제 노래.wav', title: '받아 적기 시험', bpm: '' });
  const id = up.json?.songs?.[0]?.id;
  if (!ok('실제 노래 올리기', up.status === 200 && id, up.text.slice(0, 200))) return;
  ok('올린 직후 악보 대기 표시', ['queued', 'working'].includes(up.json.songs[0].scoreStatus) || ['queued', 'working'].includes((await getSong(id)).song.scoreStatus));
  clientErr('받아 적는 중에 다시 받아 적기 → 거절', await api(BASE, 'POST', `/api/songs/${id}/transcribe`, {}));
  s = await waitSong(BASE, id, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 420000);
  if (!ok('실제 노래 받아 적기 성공', s?.scoreStatus === 'ready' && s.hasScore, JSON.stringify(s && [s.scoreStatus, s.scoreError]))) return;
  note(`실제 노래 받아 적기 완료 (${songSec.toFixed(0)}초 곡)`);
  let d = await getSong(id);
  const sc = d.score;
  ok('악보에 음표가 충분함', sc?.notes?.length >= 20, `음표 ${sc?.notes?.length}`);
  ok('올릴 때 박자를 고르지 않으면 자동으로 정하겠다고 적힘', up.json.songs[0].params.timeSig === 'auto', up.json.songs[0].params.timeSig);
  ok('받아 적은 뒤 정한 박자·빠르기가 곡 정보에 적힘', /^\d+\/\d+$/.test(d.song.params?.timeSig || '') && d.song.params.timeSig === sc.timeSig.join('/') && d.song.params.bpm === sc.bpm, JSON.stringify(d.song.params));
  ok('스윙 표시는 없거나 올바른 값', !sc.swing || ([8, 16].includes(sc.swing.unit) && sc.swing.ratio > 0.5 && sc.swing.ratio <= 0.8), JSON.stringify(sc.swing));
  ok('악보가 규칙에 맞음(정리해도 그대로)', (() => { const c = sanitize(JSON.parse(JSON.stringify(sc))); return c.notes.length === sc.notes.length && c.bars === sc.bars && c.chords.length === sc.chords.length && c.bpm === sc.bpm; })());
  ok('코드가 붙음', sc.chords.length >= 4, `코드 ${sc.chords.length}`);
  ok('박 지도가 곡 길이와 맞음', sc.sync?.beats?.length > 10 && sc.sync.beats.at(-1) <= songSec + 5 && sc.sync.beats[0] >= -1, JSON.stringify([sc.sync?.beats?.length, sc.sync?.beats?.[0], sc.sync?.beats?.at(-1)]));
  ok('받아 적기 정보(검증 점수)', d.song.scoreInfo && (d.song.scoreInfo.verify ? Number.isFinite(d.song.scoreInfo.verify.score ?? d.song.scoreInfo.verify.match ?? d.song.scoreInfo.verify.pitch ?? 0) : !!d.song.scoreInfo.verifyError), JSON.stringify(d.song.scoreInfo).slice(0, 300));
  note('검증 정보: ' + JSON.stringify(d.song.scoreInfo?.verify || d.song.scoreInfo?.verifyError).slice(0, 300));
  // 모델 서버가 꺼져 있어도 영문 오류(fetch failed, ECONNREFUSED …)가 그대로 보이면 안 된다
  ok('안내 글에 영문 연결 오류가 그대로 보이지 않음', !/fetch failed|ECONN|socket hang up|EPIPE/i.test(JSON.stringify([d.song.scoreInfo?.lyricsNote, d.song.scoreInfo?.verifyError, d.song.scoreError, d.song.error])), JSON.stringify([d.song.scoreInfo?.lyricsNote, d.song.scoreInfo?.verifyError]));
  if (d.song.scoreInfo?.lyricsNote) note('가사 참고 글: ' + d.song.scoreInfo.lyricsNote);

  section('내려받기');
  for (const [file, type, dlName] of [['audio.wav', /audio\/(x-)?wav/, '받아 적기 시험.wav'], ['vocals.wav', /audio\/(x-)?wav/, '받아 적기 시험 (보컬).wav'], ['inst.wav', /audio\/(x-)?wav/, '받아 적기 시험 (반주).wav'], ['verify.wav', /audio\/(x-)?wav/, '받아 적기 시험 (원곡-악보 비교).wav'], ['audio.mp3', /audio\/mpeg/, '받아 적기 시험.mp3']]) {
    const a = await raw(BASE, 'GET', `/media/${id}/${file}`, { timeoutMs: 120000 });
    const good = a.status === 200 && type.test(a.headers['content-type'] || '') && a.buf.length > 10000 && +a.headers['content-length'] === a.buf.length;
    ok(`${file} 받기`, good, `status ${a.status} ${a.headers['content-type']} ${a.buf.length}`);
    if (!good) continue;
    if (file.endsWith('.wav')) ok(`${file} 길이가 원곡과 비슷함`, Math.abs(isWav(a.buf) - songSec) < 1.5, `${isWav(a.buf)} vs ${songSec}`);
    else ok(`${file} MP3 형식`, a.buf.subarray(0, 3).toString() === 'ID3' || (a.buf[0] === 0xff && (a.buf[1] & 0xe0) === 0xe0));
    const h = await raw(BASE, 'HEAD', `/media/${id}/${file}`);
    ok(`${file} 머리말만 요청`, h.status === 200 && h.buf.length === 0 && +h.headers['content-length'] === a.buf.length);
    const rg = await raw(BASE, 'GET', `/media/${id}/${file}`, { headers: { range: 'bytes=1000-1999' } });
    ok(`${file} 일부만 요청(이어 듣기)`, rg.status === 206 && rg.buf.length === 1000 && rg.buf.equals(a.buf.subarray(1000, 2000)) && rg.headers['content-range'] === `bytes 1000-1999/${a.buf.length}`, `status ${rg.status} ${rg.headers['content-range']}`);
    const tail = await raw(BASE, 'GET', `/media/${id}/${file}`, { headers: { range: 'bytes=-500' } });
    ok(`${file} 끝부분만 요청`, tail.status === 206 && tail.buf.equals(a.buf.subarray(a.buf.length - 500)), `status ${tail.status} ${tail.buf.length}`);
    const over = await raw(BASE, 'GET', `/media/${id}/${file}`, { headers: { range: `bytes=${a.buf.length + 10}-` } });
    ok(`${file} 범위 밖 요청 → 416`, over.status === 416, `status ${over.status}`);
    const dl = await raw(BASE, 'GET', `/media/${id}/${file}?dl=1`);
    const cd = dl.headers['content-disposition'] || '';
    ok(`${file} 내려받기 이름`, dl.status === 200 && /attachment/.test(cd) && cd.includes(encodeURIComponent(dlName)), cd);
  }
  const instW = decodeWav((await raw(BASE, 'GET', `/media/${id}/inst.wav`)).buf), vocW = decodeWav((await raw(BASE, 'GET', `/media/${id}/vocals.wav`)).buf);
  ok('보컬·반주 모두 소리가 있음', rms(vocW.channels[0]) > 0.003 && rms(instW.channels[0]) > 0.003, `${rms(vocW.channels[0])} ${rms(instW.channels[0])}`);
  for (const f of ['cover.png', 'guide.wav', 'score.json', 'meta.json', 'nope.wav', '../meta.json', 'audio.wav/x']) clientErr(`없는 파일 ${f} → 404`, await raw(BASE, 'GET', `/media/${id}/${encodeURIComponent(f).replace(/%2F/g, '/')}`));

  section('악보 고치기');
  const edited = JSON.parse(JSON.stringify(sc));
  edited.notes[0].l = '첫'; edited.notes[1].p += 2; edited.notes.splice(2, 1); edited.chords[0].s = 'Am7'; edited.sections.push({ t: 0, name: '고친 구간' });
  ok('고친 악보 저장', (await api(BASE, 'PUT', `/api/songs/${id}/score`, edited)).status === 200);
  d = await getSong(id);
  ok('저장한 악보가 그대로 돌아옴', d.score.notes.length === sc.notes.length - 1 && d.score.notes[0].l === '첫' && d.score.notes[1].p === sc.notes[1].p + 2 && d.score.chords[0].s === 'Am7' && d.score.sections.some((x) => x.name === '고친 구간') && d.song.scoreEdited === true);
  ok('박 지도는 고쳐도 유지', JSON.stringify(d.score.sync) === JSON.stringify(sc.sync));
  const vr = await api(BASE, 'POST', `/api/songs/${id}/verify`, { score: d.score }, { timeoutMs: 240000 });
  ok('고친 악보 검증(연주해 원곡과 견주기)', vr.status === 200 && vr.json?.verify && typeof vr.json.verify === 'object', `status ${vr.status} ${vr.text.slice(0, 200)}`);
  const vr2 = await api(BASE, 'POST', `/api/songs/${id}/verify`, {}, { timeoutMs: 240000 });
  ok('저장된 악보로 검증', vr2.status === 200 && vr2.json?.verify, `status ${vr2.status} ${vr2.text.slice(0, 200)}`);
  const rs = await api(BASE, 'POST', `/api/songs/${id}/score/reset`, {});
  ok('처음 악보로 되돌리기', rs.status === 200 && rs.json?.score?.notes?.length === sc.notes.length && (await getSong(id)).score.notes[0].l === sc.notes[0].l && (await getSong(id)).song.scoreEdited === false);
  await api(BASE, 'PATCH', '/api/songs/' + id, { title: '이름 바꾼 곡 / 시험: "따옴표"' });
  d = await getSong(id);
  ok('제목을 바꾸면 악보 제목도 바뀜', d.score.title === d.song.title && d.song.title.includes('이름 바꾼 곡'));
  const dl2 = await raw(BASE, 'GET', `/media/${id}/audio.wav?dl=1`);
  ok('특수 문자가 든 제목으로 내려받기', dl2.status === 200 && /attachment/.test(dl2.headers['content-disposition'] || '') && !/[\r\n]/.test(dl2.headers['content-disposition']), dl2.headers['content-disposition']);

  section('다시 받아 적기');
  const before = (await getSong(id)).song.scoreVer;
  const tr = await api(BASE, 'POST', `/api/songs/${id}/transcribe`, { grid: '8', timeSig: '4/4', bpm: null, lyrics: '', redoVocals: false });
  ok('다시 받아 적기 요청', tr.status === 200 && tr.json?.ok, tr.text.slice(0, 160));
  clientErr('곧바로 한 번 더 → 거절', await api(BASE, 'POST', `/api/songs/${id}/transcribe`, { grid: '16' }));
  ok('받아 적는 중에도 악보 읽기 가능', (await getSong(id)).score?.notes?.length > 0);
  ok('받아 적는 중에도 듣기 가능', (await raw(BASE, 'GET', `/media/${id}/audio.wav`, { headers: { range: 'bytes=0-99' } })).status === 206);
  s = await waitSong(BASE, id, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 420000);
  ok('다시 받아 적기 성공(보컬 다시 쓰기)', s?.scoreStatus === 'ready' && s.scoreVer > before, JSON.stringify(s && [s.scoreStatus, s.scoreError]));
  d = await getSong(id);
  ok('8분음표 단위로 받아 적음', d.score.notes.length >= 10 && d.score.notes.every((n) => n.t % 2 === 0 || d.score.grid === 1), `grid ${d.score.grid}`);
  note(`다시 받아 적기 완료: 음표 ${d.score.notes.length}, grid ${d.score.grid}`);
  // 받아 적는 도중 휴지통·삭제
  await api(BASE, 'POST', `/api/songs/${id}/transcribe`, { grid: '16', redoVocals: true });
  await sleep(1500);
  ok('받아 적는 도중 지우기', (await purge(id)).status === 200 && !(await list()).find((x) => x.id === id));
  await sleep(4000);
  ok('지운 뒤에도 서버 정상', await alive(BASE) && !(await list()).find((x) => x.id === id));
  // 지운 곡의 받아 적기가 끝날 때까지 기다렸다가 다음 작업이 도는지 본다
  const up2 = await upload(base16, { name: '뒤따르는 곡.wav' });
  const id2 = up2.json?.songs?.[0]?.id;
  s = await waitSong(BASE, id2, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 420000);
  ok('지운 곡 다음 차례 작업이 이어서 돎', s && ['ready', 'error'].includes(s.scoreStatus), JSON.stringify(s && [s.scoreStatus, s.scoreError]));
  if (id2) await purge(id2);
  // 긴 곡을 받아 적는 도중에 지우면, 그 작업은 곧 멈추고(끝까지 돌지 않고) 뒤에 선 곡이 바로 시작해야 한다
  const longUp = await upload(songWav, { name: '지울 긴 곡.wav' });
  const idL = longUp.json?.songs?.[0]?.id;
  const shortUp = await upload(base16, { name: '기다리는 곡.wav' });
  const idS = shortUp.json?.songs?.[0]?.id;
  if (ok('긴 곡과 짧은 곡을 잇달아 올림', idL && idS)) {
    await waitSong(BASE, idL, (x) => x.scoreStatus === 'working' && (x.scoreProgress?.ratio || 0) > 0.03, 60000);
    const t1 = Date.now();
    await purge(idL);
    const started = await waitSong(BASE, idS, (x) => x.scoreStatus === 'working' || x.scoreStatus === 'ready' || x.scoreStatus === 'error', 30000);
    ok(`받아 적던 곡을 지우면 그 작업이 곧 멈추고 다음 곡이 시작됨(${((Date.now() - t1) / 1000).toFixed(1)}초)`, started && Date.now() - t1 < 8000, JSON.stringify(started && [started.scoreStatus]));
    s = await waitSong(BASE, idS, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 240000);
    ok('뒤에 선 곡이 끝까지 처리됨', s && ['ready', 'error'].includes(s.scoreStatus));
    await purge(idS);
    ok('지운 곡의 폴더가 다시 생기지 않음', (await raw(BASE, 'GET', '/api/songs/' + idL)).status === 404 && (await raw(BASE, 'GET', `/media/${idL}/vocals.wav`)).status === 404);
  }
}

async function waitDone(id, ms) { return waitSong(BASE, id, (x) => ['ready', 'error', 'cancelled'].includes(x.status), ms); }
async function stageGen() {
  const st = (await raw(BASE, 'GET', '/api/status')).json;
  if (!st?.mlx) { ok('모델 서버가 켜져 있음', false, '모델 서버가 꺼져 있어 만들기 시험을 할 수 없음'); return; }
  const made = [];

  section('작사');
  const ly = await api(BASE, 'POST', '/api/lyrics', { prompt: '봄 소풍 가는 날', language: 'ko', mode: 'new' }, { timeoutMs: 240000 });
  ok('작사 결과가 옴', ly.status === 200 && hasHangul(ly.text) && ly.text.length > 60 && !/\[오류\]/.test(ly.text), `status ${ly.status} ${ly.text.slice(0, 200)}`);
  ok('작사 결과에 가사 구성이 있음', /\[(Verse|Chorus|절|후렴)[^\]]*\]/i.test(ly.text), ly.text.slice(0, 300));
  note('작사 ' + ly.text.length + '자');
  const en = await api(BASE, 'POST', '/api/lyrics', { prompt: 'a short song about rain', language: 'en' }, { timeoutMs: 240000 });
  ok('영어 작사', en.status === 200 && /[a-z]{3,}/i.test(en.text) && en.text.length > 60, en.text.slice(0, 200));
  const rw = await api(BASE, 'POST', '/api/lyrics', { prompt: '더 밝게', mode: 'rewrite', current: '[Verse]\n비가 오네\n마음이 젖네', language: 'ko' }, { timeoutMs: 240000 });
  ok('가사 고쳐 쓰기', rw.status === 200 && hasHangul(rw.text) && rw.text.length > 20, rw.text.slice(0, 200));
  // 쓰는 도중 끊기
  await new Promise((resolve) => {
    const ac = new AbortController();
    fetch(BASE + '/api/lyrics', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: '아주 긴 노래', language: 'ko' }), signal: ac.signal }).then(async (r) => { const rd = r.body.getReader(); await rd.read(); ac.abort(); resolve(); }).catch(() => resolve());
    setTimeout(() => { ac.abort(); resolve(); }, 60000);
  });
  await sleep(1500);
  ok('작사 도중 끊어도 서버 정상', await alive(BASE));

  section('곡 만들기');
  const g = await api(BASE, 'POST', '/api/generate', { lyrics: '[Verse]\n봄바람 불어오면\n너를 만나러 가요', style: '밝은 어쿠스틱 팝, 여성 보컬', title: '흐름 시험곡', duration: 12, count: 2, vocal: 'female', bpm: 100, key: 'G major', timeSig: '4/4' });
  const [a, b] = g.json?.songs || [];
  if (!ok('곡 두 개 만들기 요청', g.status === 200 && a && b && a.params.seed !== b.params.seed && a.params.duration === 12, g.text.slice(0, 200))) return;
  made.push(a.id, b.id);
  ok('둘째 곡 대기 중 취소', (await api(BASE, 'POST', `/api/songs/${b.id}/cancel`)).status === 200 && (await getSong(b.id)).song.status === 'cancelled');
  let sawProgress = false;
  let s = await waitSong(BASE, a.id, (x) => { if (x.status === 'generating' && x.progress?.ratio > 0.05) sawProgress = true; return ['ready', 'error', 'cancelled'].includes(x.status); }, 600000);
  if (!ok('첫째 곡 완성', s?.status === 'ready' && s.hasAudio, JSON.stringify(s && [s.status, s.error]))) return;
  note(`곡 완성: ${s.duration?.toFixed(1)}초`);
  ok('만드는 동안 진행률이 보임', sawProgress);
  ok('곡 길이가 요청과 비슷함', s.duration >= 8 && s.duration <= 20, `${s.duration}`);
  ok('한글 스타일을 영어로 바꿔 씀', s.promptUsed && !hasHangul(s.promptUsed) && /female vocal/.test(s.promptUsed), s.promptUsed);
  ok('취소한 둘째 곡은 만들어지지 않음', (await getSong(b.id)).song.status === 'cancelled' && !(await getSong(b.id)).song.hasAudio);
  const aw = await raw(BASE, 'GET', `/media/${a.id}/audio.wav`);
  const awd = (() => { try { return decodeWav(aw.buf); } catch { return null; } })();
  ok('만든 곡을 들을 수 있음(소리 있음)', awd && rms(awd.channels[0]) > 0.005, awd ? String(rms(awd.channels[0])) : '읽지 못함');
  s = await waitSong(BASE, a.id, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 420000);
  ok('만든 곡의 악보가 자동으로 만들어짐', s?.scoreStatus === 'ready' && s.hasScore, JSON.stringify(s && [s.scoreStatus, s.scoreError]));
  let d = await getSong(a.id);
  ok('악보에 음표와 가사가 있음', d.score?.notes?.length >= 4 && d.score.notes.some((n) => n.l), `음표 ${d.score?.notes?.length}, 가사 ${d.score?.notes?.filter((n) => n.l).length}`);
  ok('악보의 조·박자가 요청대로', d.score && d.score.timeSig.join('/') === '4/4' && d.score.key.tonic === 7 && d.score.key.mode === 'major', JSON.stringify([d.score?.timeSig, d.score?.key]));
  note(`자동 악보: 음표 ${d.score?.notes?.length}, 검증 ${JSON.stringify(d.song.scoreInfo?.verify || d.song.scoreInfo?.verifyError).slice(0, 200)}`);

  section('만드는 도중 취소');
  const g2 = await api(BASE, 'POST', '/api/generate', { style: 'calm piano', instrumental: true, title: '취소할 곡', duration: 30, count: 1 });
  const c = g2.json?.songs?.[0];
  if (ok('연주곡 만들기 요청', g2.status === 200 && c && c.instrumental === true, g2.text.slice(0, 200))) {
    made.push(c.id);
    await waitSong(BASE, c.id, (x) => x.status === 'generating' && (x.progress?.ratio || 0) > 0.05 || ['ready', 'error'].includes(x.status), 240000);
    ok('만드는 도중 취소 요청', (await api(BASE, 'POST', `/api/songs/${c.id}/cancel`)).status === 200);
    s = await waitDone(c.id, 60000);
    ok('취소됨으로 끝남', s?.status === 'cancelled' && !s.hasAudio && hasHangul(s.error), JSON.stringify(s && [s.status, s.error]));
  }
  const g3 = await api(BASE, 'POST', '/api/generate', { style: 'calm piano', instrumental: true, title: '휴지통으로 보낼 곡', duration: 30, count: 1 });
  const t = g3.json?.songs?.[0];
  if (ok('연주곡 만들기 요청(둘째)', g3.status === 200 && t, g3.text.slice(0, 200))) {
    made.push(t.id);
    await waitSong(BASE, t.id, (x) => x.status === 'generating' && (x.progress?.ratio || 0) > 0.05 || ['ready', 'error'].includes(x.status), 240000);
    ok('만드는 도중 휴지통으로', (await api(BASE, 'PATCH', '/api/songs/' + t.id, { trashed: true })).status === 200);
    s = await waitDone(t.id, 60000);
    ok('휴지통에 넣으면 만들기가 멈춤', s?.status === 'cancelled' && s.trashed === true, JSON.stringify(s && [s.status, s.error]));
  }

  // 만들기를 누르자마자(준비 단계) 취소
  const g4 = await api(BASE, 'POST', '/api/generate', { lyrics: '[Verse]\n금방 취소할 노래', style: '잔잔한 피아노 발라드', title: '바로 취소', duration: 20, count: 1 });
  const q4 = g4.json?.songs?.[0];
  if (ok('노래 만들기 요청(바로 취소할 것)', g4.status === 200 && q4, g4.text.slice(0, 200))) {
    made.push(q4.id);
    await waitSong(BASE, q4.id, (x) => x.status === 'generating', 20000);
    const t4 = Date.now();
    ok('준비 단계에서 취소 요청', (await api(BASE, 'POST', `/api/songs/${q4.id}/cancel`)).status === 200);
    s = await waitDone(q4.id, 120000);
    ok(`준비 단계 취소도 곧 멈춤(${((Date.now() - t4) / 1000).toFixed(0)}초)`, s?.status === 'cancelled' && !s.hasAudio && Date.now() - t4 < 100000, JSON.stringify(s && [s.status, s.error]));
  }
  // 기다리던 음성을 취소하면 나중에도 만들어지지 않아야 한다
  const g5 = await api(BASE, 'POST', '/api/generate', { style: 'calm piano', instrumental: true, title: '앞에 선 곡', duration: 30, count: 1 });
  const sp5 = await api(BASE, 'POST', '/api/speech', { text: '기다리다 취소될 음성입니다.', title: '취소할 음성' });
  const sf5 = await api(BASE, 'POST', '/api/sound', { prompt: 'rain', duration: 2, title: '취소할 효과음' });
  const a5 = g5.json?.songs?.[0], b5 = sp5.json?.songs?.[0], c5 = sf5.json?.songs?.[0];
  if (ok('곡·음성·효과음을 연달아 요청', a5 && b5 && c5)) {
    made.push(a5.id, b5.id, c5.id);
    ok('기다리는 음성 취소', (await api(BASE, 'POST', `/api/songs/${b5.id}/cancel`)).status === 200 && (await getSong(b5.id)).song.status === 'cancelled');
    ok('기다리는 효과음을 휴지통으로', (await api(BASE, 'PATCH', '/api/songs/' + c5.id, { trashed: true })).status === 200 && (await getSong(c5.id)).song.status === 'cancelled');
    await api(BASE, 'POST', `/api/songs/${a5.id}/cancel`);
    s = await waitDone(a5.id, 120000);
    ok('앞에 선 곡 취소', s?.status === 'cancelled', JSON.stringify(s && [s.status, s.error]));
    await sleep(8000);
    const sb = (await getSong(b5.id)).song, scx = (await getSong(c5.id)).song;
    ok('취소한 음성은 차례가 와도 만들어지지 않음', sb.status === 'cancelled' && !sb.hasAudio, JSON.stringify([sb.status, sb.hasAudio]));
    ok('휴지통에 넣은 효과음도 만들어지지 않음', scx.status === 'cancelled' && !scx.hasAudio, JSON.stringify([scx.status, scx.hasAudio]));
  }
  // 만드는 중인 효과음 취소 → 결과를 버린다
  const sf6 = await api(BASE, 'POST', '/api/sound', { prompt: 'wind', duration: 4, title: '만들다 취소할 효과음' });
  const c6 = sf6.json?.songs?.[0];
  if (ok('효과음 요청(만들다 취소)', sf6.status === 200 && c6)) {
    made.push(c6.id);
    await waitSong(BASE, c6.id, (x) => x.status === 'generating', 30000);
    await api(BASE, 'POST', `/api/songs/${c6.id}/cancel`);
    s = await waitDone(c6.id, 300000);
    ok('만드는 중인 효과음 취소 → 취소됨으로 끝남(결과 버림)', s?.status === 'cancelled' && !s.hasAudio && (await raw(BASE, 'GET', `/media/${c6.id}/audio.wav`)).status === 404, JSON.stringify(s && [s.status, s.error, s.hasAudio]));
  }

  section('악보 먼저 짓고 곡 만들기');
  const cp = await api(BASE, 'POST', '/api/compose', { lyrics: '[Verse]\n작은 별 하나가\n내 창가에 내려와', style: '잔잔한 포크, 통기타', title: '악보 먼저 시험', key: 'C major', bpm: 96, timeSig: '4/4', seed: 7 });
  const dr = cp.json?.song;
  if (ok('악보 짓기', cp.status === 200 && dr?.status === 'draft' && dr.hasScore, cp.text.slice(0, 200))) {
    made.push(dr.id);
    const sc0 = (await getSong(dr.id)).score;
    const secs = (sc0.bars * sc0.beatsPerBar * 60) / sc0.bpm;
    const fs1 = await api(BASE, 'POST', `/api/songs/${dr.id}/from-score`, { follow: 'balanced', style: '잔잔한 포크, 통기타', count: 1 });
    ok('이 악보로 곡 만들기 요청(같은 항목에서)', fs1.status === 200 && fs1.json?.songs?.[0]?.id === dr.id && fs1.json.songs[0].fromScore?.follow === 'balanced', fs1.text.slice(0, 200));
    s = await waitDone(dr.id, 600000);
    if (ok('악보로 만든 곡 완성', s?.status === 'ready' && s.hasAudio, JSON.stringify(s && [s.status, s.error]))) {
      note(`악보로 만든 곡: ${s.duration?.toFixed(1)}초 (악보 ${secs.toFixed(1)}초)`);
      ok('곡 길이가 악보 길이와 맞음', Math.abs(s.duration - secs) < Math.max(4, secs * 0.2), `${s.duration} vs ${secs}`);
      const gd = await raw(BASE, 'GET', `/media/${dr.id}/guide.wav`);
      ok('안내 음원을 들을 수 있음', gd.status === 200 && isWav(gd.buf) > 3);
      s = await waitSong(BASE, dr.id, (x) => x.scoreStatus === 'ready', 420000);
      ok('악보를 따랐는지 확인이 끝남', s?.scoreStatus === 'ready' && s.scoreInfo && (s.scoreInfo.verify || s.scoreInfo.verifyError), JSON.stringify(s?.scoreInfo).slice(0, 300));
      ok('악보는 그대로 유지', JSON.stringify((await getSong(dr.id)).score.notes) === JSON.stringify(sc0.notes));
      note('악보 대조: ' + JSON.stringify(s?.scoreInfo?.verify || s?.scoreInfo?.verifyError).slice(0, 240));
      // 이미 곡이 있으면 새 항목으로
      const fs2 = await api(BASE, 'POST', `/api/songs/${dr.id}/from-score`, { follow: 'strict', count: 1 });
      const nw = fs2.json?.songs?.[0];
      ok('곡이 있는 항목에서 다시 만들면 새 항목이 생김', fs2.status === 200 && nw && nw.id !== dr.id && nw.fromScore?.follow === 'strict' && nw.title === '악보 먼저 시험', fs2.text.slice(0, 200));
      if (nw) { made.push(nw.id); await api(BASE, 'POST', `/api/songs/${nw.id}/cancel`); s = await waitDone(nw.id, 90000); ok('새 항목 취소', s?.status === 'cancelled', JSON.stringify(s && [s.status, s.error])); }
    }
  }

  section('악기 더하기로 곡 만들기');
  const cp2 = await api(BASE, 'POST', '/api/compose', { lyrics: '[Verse]\n창밖에 눈이 내려와\n조용히 너를 불러 봐\n[Chorus]\n눈 오는 날엔 만나요\n따뜻한 손을 잡아요', style: '잔잔한 발라드, 여성 보컬', title: '편곡 시험', key: 'C major', bpm: 96, timeSig: '4/4', seed: 5 });
  const ar = cp2.json?.song;
  if (ok('악보 짓기', cp2.status === 200 && ar?.hasScore, cp2.text.slice(0, 200))) {
    made.push(ar.id);
    const sc0 = (await getSong(ar.id)).score;
    const pv = await raw(BASE, 'POST', `/api/songs/${ar.id}/arrange`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ arrange: { style: 'ballad', instruments: ['piano', 'bass', 'drums'], intro: 2 }, seconds: 15 }) });
    ok('편곡 미리 듣기', pv.status === 200 && isWav(pv.buf) > 9, pv.status);
    const fa = await api(BASE, 'POST', `/api/songs/${ar.id}/from-score`, { follow: 'balanced', style: '잔잔한 발라드, 여성 보컬', count: 1, arrange: { style: 'ballad', instruments: ['piano', 'bass', 'drums'], fullness: 2, intro: 2, outro: 0 } });
    ok('악기 더하기 요청', fa.status === 200 && fa.json?.songs?.[0]?.fromScore?.arrange?.instruments?.join() === 'piano,bass,drums', fa.text.slice(0, 200));
    const sc1 = (await getSong(ar.id)).score;
    ok('전주 2마디가 악보에 더해짐', sc1.bars === sc0.bars + 2 && sc1.sections[0]?.name === 'Intro' && sc1.notes.length === sc0.notes.length, `${sc0.bars} → ${sc1.bars}`);
    const secs = (sc1.bars * sc1.beatsPerBar * 60) / sc1.bpm;
    s = await waitDone(ar.id, 600000);
    if (ok('악기를 더한 곡 완성', s?.status === 'ready' && s.hasAudio, JSON.stringify(s && [s.status, s.error]))) {
      ok('곡 길이가 전주를 더한 악보 길이와 맞음', Math.abs(s.duration - secs) < Math.max(4, secs * 0.2), `${s.duration} vs ${secs}`);
      ok('쓴 편곡(스타일·악기)이 곡 정보에 남음', s.arrangeUsed?.style === 'ballad' && s.arrangeUsed.instruments?.join() === 'piano,bass,drums', JSON.stringify(s.arrangeUsed));
      ok('더한 악기 이름이 만들기 요청에 들어감', /piano/i.test(s.promptUsed || '') && /bass/i.test(s.promptUsed || '') && /drum/i.test(s.promptUsed || ''), s.promptUsed);
      const gd = await raw(BASE, 'GET', `/media/${ar.id}/guide.wav`);
      ok('안내 음원(가락 + 반주)을 들을 수 있음', gd.status === 200 && Math.abs(isWav(gd.buf) - secs) < 3, isWav(gd.buf) + ' vs ' + secs);
      s = await waitSong(BASE, ar.id, (x) => x.scoreStatus === 'ready', 420000);
      ok('악보를 따랐는지 확인이 끝남', s?.scoreStatus === 'ready' && s.scoreInfo && (s.scoreInfo.verify || s.scoreInfo.verifyError), JSON.stringify(s?.scoreInfo).slice(0, 300));
      ok('악보는 그대로 유지(전주 포함)', JSON.stringify((await getSong(ar.id)).score.notes) === JSON.stringify(sc1.notes));
      note('악기 더한 곡의 악보 대조: ' + JSON.stringify(s?.scoreInfo?.verify || s?.scoreInfo?.verifyError).slice(0, 240));
    }
  }

  section('음성·효과음·커버');
  const sp = await api(BASE, 'POST', '/api/speech', { text: '안녕하세요. 송작가 시험 방송입니다.', title: '음성 시험', mode: 'design', instructions: '차분한 여성 목소리' });
  const spS = sp.json?.songs?.[0] || sp.json?.song;
  let voiceWav = null;
  if (ok('음성 만들기 요청', sp.status === 200 && spS?.type === 'speech', sp.text.slice(0, 200))) {
    made.push(spS.id);
    s = await waitDone(spS.id, 420000);
    ok('음성 완성', s?.status === 'ready' && s.duration > 1 && s.duration < 40, JSON.stringify(s && [s.status, s.error, s.duration]));
    if (s?.status === 'ready') { voiceWav = (await raw(BASE, 'GET', `/media/${spS.id}/audio.wav`)).buf; const w = decodeWav(voiceWav); ok('음성에 소리가 있음', rms(w.channels[0]) > 0.005, String(rms(w.channels[0]))); }
  }
  if (voiceWav) {
    const reg = await raw(BASE, 'POST', '/api/voices?name=' + encodeURIComponent('흐름시험 목소리') + '&text=' + encodeURIComponent('안녕하세요. 송작가 시험 방송입니다.'), { headers: { 'content-length': voiceWav.length }, body: voiceWav });
    ok('만든 음성을 목소리로 등록', reg.status === 200 && ((await raw(BASE, 'GET', '/api/voices')).json?.voices || []).includes('흐름시험 목소리'), reg.text.slice(0, 160));
    const cl = await api(BASE, 'POST', '/api/speech', { text: '등록한 목소리로 읽습니다.', mode: 'clone', voice: '흐름시험 목소리' });
    const clS = cl.json?.songs?.[0] || cl.json?.song;
    if (ok('목소리 따라 하기 요청', cl.status === 200 && clS, cl.text.slice(0, 200))) { made.push(clS.id); s = await waitDone(clS.id, 420000); ok('목소리 따라 하기 완성', s?.status === 'ready' && s.duration > 0.5, JSON.stringify(s && [s.status, s.error, s.duration])); }
    await raw(BASE, 'DELETE', '/api/voices?name=' + encodeURIComponent('흐름시험 목소리'));
  }
  const sf = await api(BASE, 'POST', '/api/sound', { prompt: '빗소리', duration: 3, title: '효과음 시험' });
  const sfS = sf.json?.songs?.[0] || sf.json?.song;
  if (ok('효과음 만들기 요청', sf.status === 200 && sfS?.type === 'sound', sf.text.slice(0, 200))) {
    made.push(sfS.id);
    s = await waitDone(sfS.id, 420000);
    ok('효과음 완성', s?.status === 'ready' && s.duration > 1 && s.duration < 12, JSON.stringify(s && [s.status, s.error, s.duration]));
  }
  if (st.models?.image) {
    const cv = await api(BASE, 'POST', `/api/songs/${a.id}/cover`, {});
    ok('커버 이미지 만들기 요청', cv.status === 200, cv.text.slice(0, 160));
    clientErr('만드는 중에 한 번 더 → 거절', await api(BASE, 'POST', `/api/songs/${a.id}/cover`, {}));
    s = await waitSong(BASE, a.id, (x) => x.hasCover || x.coverError, 600000);
    ok('커버 이미지 완성', s?.hasCover && !s.coverStatus, JSON.stringify(s && [s.hasCover, s.coverStatus, s.coverError]));
    const png = await raw(BASE, 'GET', `/media/${a.id}/cover.png`);
    ok('커버 이미지가 PNG', png.status === 200 && png.buf.subarray(1, 4).toString() === 'PNG' && png.buf.length > 20000, `status ${png.status} ${png.buf.length}`);
  } else note('이미지 모델이 없어 커버 시험은 건너뜀');

  section('만들기 뒤 정리');
  const q = (await raw(BASE, 'GET', '/api/status')).json?.queue;
  ok('기다리는 작업이 남지 않음', q && q.generate === 0, JSON.stringify(q));
  const all = await list();
  ok('"하는 중"으로 멈춘 곡 없음', all.every((x) => !['queued', 'generating'].includes(x.status)), JSON.stringify(all.map((x) => [x.title, x.status])));
  for (const id of made) await purge(id);
  ok('시험 곡 정리', (await list()).every((x) => !made.includes(x.id)));
  ok('서버 정상', await alive(BASE));
}

try {
  if (STAGE.includes('audio')) await stageAudio();
  if (STAGE.includes('gen')) await stageGen();
} catch (e) { ok('시험 도중 오류 없음', false, e.stack); }
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
report(OUT);
