// 악보가 노래(보컬 음높이)와 얼마나 맞는지 숫자로 잰다
import fs from 'node:fs/promises';
import { readWav, resample, toMono } from '../server/dsp/wav.mjs';
import { trackPitchMono } from '../server/dsp/pitch.mjs';

export function tickToTime(score, tick) {
  const beats = score.sync && score.sync.beats;
  const pos = tick / score.tpb;
  if (!beats || beats.length < 2) return (pos * 60) / score.bpm;
  const i = Math.floor(pos);
  if (i < 0) return beats[0] + pos * (beats[1] - beats[0]);
  if (i >= beats.length - 1) { const k = beats.length - 1; return beats[k] + (pos - k) * (beats[k] - beats[k - 1]); }
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
}

/** f0: {hopSec, midi(NaN=무성)} 와 악보 비교 */
export function compare(score, f0, label = '') {
  const n = f0.midi.length, hop = f0.hopSec;
  const sp = new Float32Array(n).fill(NaN);
  for (const nt of score.notes) {
    const a = Math.round(tickToTime(score, nt.t) / hop), b = Math.round(tickToTime(score, nt.t + nt.d) / hop);
    for (let i = Math.max(0, a); i < Math.min(n, b); i++) sp[i] = nt.p;
  }
  // 조율 편차 보정
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) if (f0.midi[i] === f0.midi[i]) { const a = 2 * Math.PI * (f0.midi[i] - Math.round(f0.midi[i])); sx += Math.cos(a); sy += Math.sin(a); }
  const tune = Math.atan2(sy, sx) / (2 * Math.PI);
  let voiced = 0, covered = 0, ok = 0, okOct = 0, near = 0, noteFrames = 0, noteVoiced = 0;
  for (let i = 0; i < n; i++) {
    const v = f0.midi[i] === f0.midi[i], s = sp[i] === sp[i];
    if (s) { noteFrames++; if (v) noteVoiced++; }
    if (!v) continue;
    voiced++;
    if (!s) continue;
    covered++;
    const d = f0.midi[i] - tune - sp[i];
    if (Math.abs(d) <= 0.6) ok++;
    else if (Math.abs(d) <= 1.6) near++;
    const dm = ((d % 12) + 18) % 12 - 6;
    if (Math.abs(dm) <= 0.6) okOct++;
  }
  // 시간 어긋남: 악보를 앞뒤로 밀어 보며 일치율이 가장 높은 이동량
  let bestShift = 0, bestOk = -1;
  for (let sh = -30; sh <= 30; sh++) {
    let c = 0;
    for (let i = 0; i < n; i++) { const j = i - sh; if (j < 0 || j >= n) continue; if (f0.midi[i] === f0.midi[i] && sp[j] === sp[j] && Math.abs(f0.midi[i] - tune - sp[j]) <= 0.6) c++; }
    if (c > bestOk) { bestOk = c; bestShift = sh; }
  }
  const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '-');
  const r = { voicedSec: +(voiced * hop).toFixed(1), 음이맞음: pct(ok, voiced), 옥타브무시: pct(okOct, voiced), 반음한두개차: pct(near, voiced), 음표없음: pct(voiced - covered, voiced), 음표인데무성: pct(noteFrames - noteVoiced, noteFrames), 최적이동ms: Math.round(bestShift * hop * 1000), 이동후: pct(bestOk, voiced) };
  console.log(label, JSON.stringify(r));
  return { ...r, okRate: ok / Math.max(1, voiced) };
}

if (process.argv[1].endsWith('t_eval.mjs')) {
  const ids = process.argv.slice(2);
  for (const id of ids) {
    const dir = `data/songs/${id}`;
    const score = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8'));
    const v = await readWav(`${dir}/vocals.wav`);
    const voc16 = resample(toMono(v.channels), v.sampleRate, 16000);
    const f0 = trackPitchMono(voc16, 16000);
    compare(score, f0, `${id} ${score.title}`);
  }
}
