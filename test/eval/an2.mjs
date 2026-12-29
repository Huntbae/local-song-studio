// 줄별로: 정렬기가 찾은 시각 / Suno 시각 / 건너뜀 여부
import fs from 'node:fs';
import { loadSongs } from './songs.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
const tag = process.argv[2] || 'base', id = process.argv[3];
const s = loadSongs().find((x) => x.id === id);
const d = JSON.parse(fs.readFileSync(`test/eval/out/${tag}/${id}.dbg.json`, 'utf8'));
const units = parseLyrics(s.lyrics);
const refBy = new Map(); for (const r of d.refs) refBy.set(r.ui, r);
const byUi = new Map(); for (const n of d.score.notes) if (n.ui !== undefined) byUi.set(n.ui, n);
let line = -1, buf = null; const rows = [];
units.forEach((u, i) => { if (u.line !== line) { line = u.line; buf = { line, text: '', a: i, b: i }; rows.push(buf); } buf.text += u.s + (u.last ? ' ' : ''); buf.b = i + 1; });
for (const r of rows) {
  const tm = d.times.slice(r.a, r.b), sk = tm.filter((x) => x.skipped).length, ts = tm.filter((x) => x.t != null).map((x) => x.t);
  const rf = []; for (let i = r.a; i < r.b; i++) if (refBy.has(i)) rf.push(refBy.get(i).start);
  const pl = []; for (let i = r.a; i < r.b; i++) if (byUi.has(i)) pl.push(i);
  const sc = tm.filter((x) => x.score != null).map((x) => x.score);
  console.log(`${String(r.line).padStart(3)} ${sk ? 'SKIP' : '    '} 정렬 ${ts.length ? ts[0].toFixed(1) + '~' + ts[ts.length - 1].toFixed(1) : '   -    '} | Suno ${rf.length ? rf[0].toFixed(1) + '~' + rf[rf.length - 1].toFixed(1) : '   -   '} | 배치 ${pl.length}/${r.b - r.a} | 점수 ${sc.length ? (sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1) : '-'} | ${r.text.slice(0, 50)}`);
}
