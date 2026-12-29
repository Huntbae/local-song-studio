// 노래 음높이와 악보가 "같은 음"인 시간 비율의 한계: 격자 칸마다 가장 잘 맞는 음을 따로 골랐을 때(=가장 잘게 적었을 때)의 값
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, CACHE, EVAL } from './songs.mjs';
import { tickToTime } from '../../web/score-core.js';
const tag = process.argv[2] || 'a2';
const med = (a) => { const s = Float32Array.from(a).sort(); return s.length ? s[s.length >> 1] : NaN; };
let A = [0, 0, 0, 0, 0];
for (const s of loadSongs()) {
  let d; try { d = JSON.parse(await fs.readFile(path.join(EVAL, 'out', tag, s.id + '.dbg.json'), 'utf8')); } catch { continue; }
  const dir = path.join(CACHE, s.id), meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
  const b = await fs.readFile(path.join(dir, 'f0.bin')); const midi = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), hop = meta.hopSec;
  const sc = d.score;
  let sx = 0, sy = 0; for (const v of midi) if (v === v) { const a = 2 * Math.PI * (v - Math.round(v)); sx += Math.cos(a); sy += Math.sin(a); } const tune = Math.atan2(sy, sx) / (2 * Math.PI);
  const run = new Uint8Array(midi.length), minRun = Math.round(0.1 / hop);
  for (let i = 0; i < midi.length;) { if (midi[i] !== midi[i]) { i++; continue; } let j = i; while (j < midi.length && midi[j] === midi[j]) j++; if (j - i >= minRun) run.fill(1, i, j); i = j; }
  let voiced = 0, cur = 0, relabel = 0, orc1 = 0, orc2 = 0;
  for (let i = 0; i < midi.length; i++) if (run[i]) voiced++;
  // 지금 악보, 음표마다 중앙값으로 다시 붙였을 때
  for (const n of sc.notes) {
    const a = Math.round(tickToTime(sc, n.t) / hop), z = Math.min(midi.length, Math.round(tickToTime(sc, n.t + n.d) / hop));
    const v = []; for (let i = a; i < z; i++) if (midi[i] === midi[i]) v.push(midi[i] - tune);
    const m = Math.round(med(v));
    for (let i = a; i < z; i++) if (run[i]) { if (Math.abs(midi[i] - tune - n.p) <= 0.6) cur++; if (Math.abs(midi[i] - tune - m) <= 0.6) relabel++; }
  }
  // 한계: 칸(16분)마다, 8분마다 따로 고름
  const total = sc.bars * sc.beatsPerBar * sc.tpb;
  for (const [step, key] of [[1, 'o1'], [2, 'o2']]) {
    let ok = 0;
    for (let k = 0; k < total; k += step) {
      const a = Math.round(tickToTime(sc, k) / hop), z = Math.min(midi.length, Math.round(tickToTime(sc, k + step) / hop));
      const v = []; for (let i = a; i < z; i++) if (run[i]) v.push(midi[i] - tune);
      if (!v.length) continue; const m = Math.round(med(v));
      for (const x of v) if (Math.abs(x - m) <= 0.6) ok++;
    }
    if (step === 1) orc1 = ok; else orc2 = ok;
  }
  A[0] += voiced; A[1] += cur; A[2] += relabel; A[3] += orc1; A[4] += orc2;
  const p = (x) => (100 * x / voiced).toFixed(1);
  console.log(`${s.id} 지금 ${p(cur)}% | 음표마다 중앙값으로 고치면 ${p(relabel)}% | 한계(8분마다 따로) ${p(orc2)}% | 한계(16분마다 따로) ${p(orc1)}%`);
}
const p = (x) => (100 * x / A[0]).toFixed(2);
console.log(`합계 지금 ${p(A[1])}% | 중앙값으로 고치면 ${p(A[2])}% | 한계(8분) ${p(A[4])}% | 한계(16분) ${p(A[3])}%`);
