// 음표와 실제 노래 음높이가 다른 경우를 종류별로 센다
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, CACHE, EVAL } from './songs.mjs';
const tag = process.argv[2] || 'a2', only = process.argv.slice(3).filter((a) => !a.startsWith('--'));
const med = (a) => { const s = Float32Array.from(a).sort(); return s.length ? s[s.length >> 1] : NaN; };
const T = { n: 0, ok: 0, semi: 0, two: 0, oct: 0, other: 0, short: 0, shortBad: 0, mixed: 0, inKeyFix: 0 };
for (const s of loadSongs()) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  let d; try { d = JSON.parse(await fs.readFile(path.join(EVAL, 'out', tag, s.id + '.dbg.json'), 'utf8')); } catch { continue; }
  const dir = path.join(CACHE, s.id), meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
  const b = await fs.readFile(path.join(dir, 'f0.bin')); const midi = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), hop = meta.hopSec;
  const sc = d.score, beats = sc.sync.beats, tpb = sc.tpb;
  const { tickToTime } = await import('../../web/score-core.js');
  // 조율
  let sx = 0, sy = 0; for (const v of midi) if (v === v) { const a = 2 * Math.PI * (v - Math.round(v)); sx += Math.cos(a); sy += Math.sin(a); } const tune = Math.atan2(sy, sx) / (2 * Math.PI);
  const c = { n: 0, ok: 0, semi: 0, two: 0, oct: 0, other: 0, short: 0, shortBad: 0, mixed: 0 }; const ex = [];
  for (const n of sc.notes) {
    const a = Math.round(tickToTime(sc, n.t) / hop), z = Math.round(tickToTime(sc, n.t + n.d) / hop);
    const v = []; for (let i = a; i < z && i < midi.length; i++) if (midi[i] === midi[i]) v.push(midi[i] - tune);
    if (v.length < Math.max(2, 0.25 * (z - a))) continue;
    const m = med(v), dd = m - n.p, ad = Math.abs(dd); c.n++;
    const isShort = n.d <= (sc.grid || 1);
    if (isShort) c.short++;
    if (ad <= 0.5) { c.ok++; continue; }
    if (isShort) c.shortBad++;
    // 음표 안에서 음이 두 가지로 갈리는가(앞 절반과 뒤 절반의 중앙값이 0.7 넘게 다름)
    const h1 = med(v.slice(0, v.length >> 1)), h2 = med(v.slice(v.length >> 1));
    if (Math.abs(h1 - h2) > 0.7) c.mixed++;
    if (ad <= 1.5) c.semi++; else if (ad <= 2.5) c.two++; else if (Math.abs(ad - 12) <= 0.7) c.oct++; else c.other++;
    if (ex.length < 6) ex.push(`t${n.t} d${n.d} p${n.p} 노래 ${m.toFixed(1)} (앞 ${h1.toFixed(1)} 뒤 ${h2.toFixed(1)}) ${n.l || ''}`);
  }
  for (const k in c) T[k] += c[k];
  console.log(`${s.id} ${sc.key.name} 격자 ${sc.grid} | 음표 ${c.n} 맞음 ${(100 * c.ok / c.n).toFixed(1)}% | 반음 차 ${c.semi} · 온음 차 ${c.two} · 옥타브 ${c.oct} · 그 밖 ${c.other} | 그 가운데 두 음이 섞인 음표 ${c.mixed} | 가장 짧은 음표 ${c.short} 중 틀림 ${c.shortBad}`);
  if (process.argv.includes('--ex')) for (const e of ex) console.log('    ' + e);
}
console.log(`합계 음표 ${T.n} 맞음 ${(100 * T.ok / T.n).toFixed(2)}% | 반음 ${T.semi} 온음 ${T.two} 옥타브 ${T.oct} 그 밖 ${T.other} | 섞임 ${T.mixed} | 짧은 음표 ${T.short} 중 틀림 ${T.shortBad}`);
