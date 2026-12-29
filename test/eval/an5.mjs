// 리듬 분석: 박 안의 소리 시작 위치 분포(2분할/3분할/스윙), 박 단위 되풀이 주기(3박/4박)
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, CACHE } from './songs.mjs';
import { readWav, resample, toMono } from '../../server/dsp/wav.mjs';
import { onsetEnvelope, estimateTempo, trackBeats, extendBeats } from '../../server/dsp/beat.mjs';
const only = process.argv.slice(2);
for (const s of loadSongs()) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  const dir = path.join(CACHE, s.id);
  let env, low, fps, dur;
  try { const j = JSON.parse(await fs.readFile(path.join(dir, 'env.json'), 'utf8')); env = Float32Array.from(j.env); low = Float32Array.from(j.low); fps = j.fps; dur = j.dur; }
  catch {
    const w = await readWav(path.join(dir, 'audio.wav')); const m = resample(toMono(w.channels), w.sampleRate, 22050);
    ({ env, low, fps } = onsetEnvelope(m, 22050)); dur = m.length / 22050;
    await fs.writeFile(path.join(dir, 'env.json'), JSON.stringify({ env: Array.from(env, (v) => +v.toFixed(3)), low: Array.from(low, (v) => +v.toFixed(3)), fps, dur }));
  }
  const tempo = estimateTempo(env, fps, null);
  const beats = extendBeats(trackBeats(env, fps, tempo.period), dur, tempo.period / fps).beats.filter((b) => b >= 0 && b <= dur);
  // 박 안 위치 분포 (24칸)
  const NB = 24, hist = new Float64Array(NB);
  for (let b = 0; b + 1 < beats.length; b++) for (let k = 0; k < NB; k++) { const t = beats[b] + ((k + 0.5) / NB) * (beats[b + 1] - beats[b]); const f = Math.round(t * fps); if (f >= 0 && f < env.length) hist[k] += env[f]; }
  const tot = hist.reduce((a, b) => a + b, 0) || 1;
  const four = (m) => { let re = 0, im = 0; for (let k = 0; k < NB; k++) { const a = (2 * Math.PI * m * (k + 0.5)) / NB; re += hist[k] * Math.cos(a); im += hist[k] * Math.sin(a); } return Math.hypot(re, im) / tot; };
  // 박 단위 세기 되풀이
  const st = beats.map((t) => { const f = Math.round(t * fps); let m = 0, l = 0; for (let q = f - 3; q <= f + 3; q++) if (q >= 0 && q < env.length) { m = Math.max(m, env[q]); l = Math.max(l, low[q]); } return m + l; });
  const mean = st.reduce((a, b) => a + b, 0) / st.length;
  const ac = (lag) => { let s = 0, n = 0; for (let i = 0; i + lag < st.length; i++) { s += (st[i] - mean) * (st[i + lag] - mean); n++; } let v = 0; for (const x of st) v += (x - mean) ** 2; return (s / n) / (v / st.length); };
  console.log(`${s.id} 정답 ${s.ref.bpm ?? '?'}bpm ${s.ref.timeSig} ${s.ref.feel} | 잡은 빠르기 ${tempo.bpm.toFixed(1)} | 박 안 분할: 2분 ${four(2).toFixed(2)} 3분 ${four(3).toFixed(2)} 4분 ${four(4).toFixed(2)} 6분 ${four(6).toFixed(2)} | 박 되풀이 2:${ac(2).toFixed(2)} 3:${ac(3).toFixed(2)} 4:${ac(4).toFixed(2)} 6:${ac(6).toFixed(2)} 8:${ac(8).toFixed(2)}`);
  console.log('    ' + Array.from(hist, (v) => Math.round((v / tot) * 240)).join(' '));
}
