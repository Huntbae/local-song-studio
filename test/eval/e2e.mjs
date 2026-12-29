// 실제 앱 흐름 시험: 내려받은 곡을 앱에 올려(오디오 → 악보) 받아 적기가 끝까지 되는지, 결과 악보가 온전한지 본다.
//   BASE=http://localhost:4203 node test/eval/e2e.mjs [S01 S02 …]
// 사용자 보관함을 건드리지 않도록 반드시 따로 띄운 시험 서버에 대고 돌린다.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, EVAL } from './songs.mjs';
import { structure } from './metrics.mjs';
import * as C from '../../web/score-core.js';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
const BASE = process.env.BASE;
if (!BASE || /:4170\b/.test(BASE)) { console.error('BASE에 시험 서버 주소를 주세요(4170은 쓰지 않습니다).'); process.exit(2); }
const only = process.argv.slice(2);
const j = async (p, o = {}) => { const r = await fetch(BASE + p, o); const t = await r.text(); let json = null; try { json = JSON.parse(t); } catch {} return { status: r.status, json, text: t, headers: r.headers }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = []; let pass = 0, fail = 0; const fails = [];
const ok = (id, name, cond, detail = '') => { if (cond) pass++; else { fail++; fails.push(`${id} ${name} ${String(detail).slice(0, 200)}`); } return !!cond; };
for (const s of loadSongs().filter((x) => x.id.startsWith('S'))) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  const t0 = Date.now();
  // 같은 제목으로 이미 올려 둔 곡이 있으면 그것을 이어서 본다(시험을 다시 돌릴 때 또 올리지 않도록)
  let id = ((await j('/api/songs')).json?.songs || []).find((x) => x.title === s.title && x.type === 'upload' && !x.trashed)?.id;
  if (!id) {
    const buf = await fs.readFile(s.src);
    const q = new URLSearchParams({ name: path.basename(s.src), title: s.title, lyrics: s.lyrics, timeSig: 'auto' });
    const up = await j('/api/upload?' + q, { method: 'POST', body: buf });
    id = up.json?.song?.id || up.json?.songs?.find((x) => x.title === s.title)?.id;
    if (!ok(s.id, '올리기', up.status === 200 && id, up.status + ' ' + up.text.slice(0, 120))) { rows.push({ id: s.id, error: '올리기 실패' }); continue; }
  } else {
    ok(s.id, '올리기', true);
    // 서버가 꺼졌다 켜져 받아 적기가 멈춘 곡은 다시 시킨다
    const cur = (await j('/api/songs/' + id)).json?.song;
    if (cur && !['ready', 'queued', 'running', 'transcribing'].includes(cur.scoreStatus)) await j(`/api/songs/${id}/transcribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timeSig: 'auto' }) });
  }
  let song = null, last = '';
  for (;;) {
    const r = await j('/api/songs/' + id); song = r.json?.song;
    if (!song || ['ready', 'error'].includes(song.scoreStatus)) break;
    const st = song.scoreProgress?.stage || song.scoreStatus; if (st !== last) { last = st; }
    if (Date.now() - t0 > 60 * 60000) break;
    await sleep(2000);
  }
  const sec = Math.round((Date.now() - t0) / 1000);
  if (!ok(s.id, '받아 적기 완료', song?.scoreStatus === 'ready', `${song?.scoreStatus} ${song?.scoreError || ''}`)) { rows.push({ id: s.id, error: song?.scoreError || song?.scoreStatus, sec }); console.log(s.id, '실패', song?.scoreStatus, song?.scoreError); continue; }
  const sc = (await j('/api/songs/' + id)).json.score, info = song.scoreInfo || {};
  const st = structure(sc).checks;
  for (const c of st) ok(s.id, '구조: ' + c.name, c.ok, c.detail);
  // 가사: 부른 음절이 모두 음표에 붙었는가
  const units = parseLyrics(s.lyrics).length, ls = info.lyricSync || {};
  const onNotes = sc.notes.filter((n) => n.l).length;
  ok(s.id, '가사가 음표에 붙음', ls.method === 'align' && ls.placed > 0 && ls.dropped === 0, JSON.stringify(ls));
  ok(s.id, '부른 음절이 모두 놓임', ls.placed + (ls.skipped || 0) === ls.total && ls.total === units, JSON.stringify(ls) + ' units ' + units);
  ok(s.id, '박자·빠르기가 곡 정보에 적힘', /^\d+\/\d+$/.test(song.params?.timeSig || '') && song.params?.bpm > 0, JSON.stringify(song.params));
  ok(s.id, '음높이 일치 0.6 이상', info.pitchMatch >= 0.6, info.pitchMatch);
  // 내보내기
  let xml = '', abc = '', mid = null, err = '';
  try { xml = C.toMusicXML(sc); abc = C.toAbc(sc).abc; mid = C.toMidi(sc); } catch (e) { err = e.message; }
  ok(s.id, 'MusicXML', /<score-partwise/.test(xml) && (xml.match(/<note[ >]/g) || []).length >= sc.notes.length, err);
  ok(s.id, 'ABC', /^X:1/m.test(abc) && /^K:/m.test(abc), err);
  ok(s.id, 'MIDI', mid && mid[0] === 0x4d && mid.length > 100, err);
  // 받아 적은 악보로 편곡 미리 듣기·MIDI
  const a1 = await fetch(`${BASE}/api/songs/${id}/arrange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seconds: 20 }) });
  const ab = Buffer.from(await a1.arrayBuffer());
  ok(s.id, '편곡 미리 듣기', a1.status === 200 && ab.slice(0, 4).toString('latin1') === 'RIFF' && ab.length > 500000, a1.status);
  const a2 = await fetch(`${BASE}/api/songs/${id}/arrange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'mid' }) });
  const mb = Buffer.from(await a2.arrayBuffer());
  ok(s.id, '편곡 MIDI', a2.status === 200 && mb.slice(0, 4).toString('latin1') === 'MThd', a2.status);
  const row = { id: s.id, title: s.title, sec, timeSig: sc.timeSig.join('/'), ref: s.ref.timeSig, bpm: sc.bpm, refBpm: s.ref.bpm, swing: sc.swing || null, feel: info.feel, notes: sc.notes.length, withLyric: onNotes, lyric: ls, pitchMatch: info.pitchMatch, structure: `${st.filter((c) => c.ok).length}/${st.length}`, verify: song.scoreInfo?.verify?.melody?.same ?? null };
  rows.push(row);
  console.log(`${s.id} ${s.title.slice(0, 12)} | ${sec}초 | ${row.timeSig} ${row.bpm}bpm ${row.feel}${row.swing ? ' ' + row.swing.ratio : ''} | 음표 ${row.notes} 가사 ${ls.placed}/${ls.total}${ls.skipped ? ` (안 부름 ${ls.skipped})` : ''}${ls.shared ? ` (함께 ${ls.shared})` : ''} | 음높이 일치 ${info.pitchMatch} | 구조 ${row.structure}`);
}
console.log(`\n실제 앱 흐름: 곡 ${rows.filter((r) => !r.error).length}/${rows.length} 변환 성공 | 확인 항목 ${pass}/${pass + fail} 통과 (${((100 * pass) / (pass + fail || 1)).toFixed(3)}%)`);
for (const f of fails) console.log('  ✗', f);
await fs.mkdir(path.join(EVAL, 'out'), { recursive: true });
await fs.writeFile(path.join(EVAL, 'out/e2e.json'), JSON.stringify({ when: new Date().toISOString(), base: BASE, pass, fail, fails, rows }, null, 1));
process.exit(fail ? 1 : 0);
