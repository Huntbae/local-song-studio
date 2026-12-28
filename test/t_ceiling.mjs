// 싱크율 검토: 지금 악보와 노래가 어긋나는 곳을 원인별로 나누고, 방법별 상한을 잰다 (앱 동작은 바꾸지 않는다)
import fs from 'node:fs/promises';
import { loadTrack } from '../server/verify.mjs';
import { tuningOf } from '../server/dsp/gridnotes.mjs';
import { tickToTime, barTicks } from '../web/score-core.js';
const ids = process.argv.slice(2);
const HOP = 0.01, pc = (x) => (100 * x).toFixed(1) + '%';
const sum = {};
for (const id of ids) {
  const dir = `data/songs/${id}`;
  const score = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8'));
  const meta = JSON.parse(await fs.readFile(`${dir}/meta.json`, 'utf8'));
  const track = await loadTrack(dir);
  const tuning = tuningOf(track);
  const dur = track.midi.length * track.hopSec, F = Math.floor(dur / HOP);
  const sung = new Float32Array(F), sp = new Float32Array(F).fill(NaN), nearB = new Uint8Array(F);
  for (let f = 0; f < F; f++) { const i = Math.round((f * HOP) / track.hopSec); sung[f] = i < track.midi.length ? track.midi[i] - tuning : NaN; }
  for (const n of score.notes) {
    const a = Math.round(tickToTime(score, n.t) / HOP), b = Math.round(tickToTime(score, n.t + n.d) / HOP);
    for (let f = Math.max(0, a); f < Math.min(F, b); f++) sp[f] = n.p;
    for (const e of [a, b]) for (let f = Math.max(0, e - 6); f < Math.min(F, e + 6); f++) nearB[f] = 1;
  }
  let voiced = 0, ok = 0, missing = 0, boundary = 0, wobble = 0, wrong = 0;
  for (let f = 0; f < F; f++) {
    const s = sung[f]; if (s !== s) continue; voiced++;
    const p = sp[f];
    if (p !== p) { missing++; continue; }
    const d = Math.abs(s - p);
    if (d <= 0.6) ok++; else if (nearB[f]) boundary++; else if (d <= 1.5) wobble++; else wrong++;
  }
  // 격자별 상한: 칸마다 가장 잘 맞는 음 하나를 고를 때
  const oracle = (g) => {
    let okc = 0; const end = score.bars * barTicks(score);
    for (let t = 0; t < end; t += g) {
      const a = Math.max(0, Math.round(tickToTime(score, t) / HOP)), b = Math.min(F, Math.round(tickToTime(score, t + g) / HOP));
      const cnt = new Map(); let best = 0;
      for (let f = a; f < b; f++) { const s = sung[f]; if (s !== s) continue; for (const q of [Math.floor(s + 0.4), Math.ceil(s - 0.4)]) if (Math.abs(s - q) <= 0.6) { const c = (cnt.get(q) || 0) + 1; cnt.set(q, c); if (c > best) best = c; } }
      okc += best;
    }
    return okc / voiced;
  };
  // 음표 단위: 음표 가운데 부분의 노래 음높이 중앙값이 그 음표의 음인가
  let nN = 0, nOk = 0, dN = 0, dOk = 0, nNear = 0;
  for (const n of score.notes) {
    const a = Math.round(tickToTime(score, n.t) / HOP), b = Math.round(tickToTime(score, n.t + n.d) / HOP);
    const vals = []; for (let f = Math.max(0, a); f < Math.min(F, b); f++) if (sung[f] === sung[f]) vals.push(sung[f]);
    if (vals.length < 3) continue;
    const trim = vals.length >= 8 ? Math.floor(vals.length * 0.2) : 0;
    const mid = vals.slice(trim, vals.length - trim).sort((x, y) => x - y), med = mid[mid.length >> 1];
    nN++; dN += vals.length;
    if (Math.abs(med - n.p) <= 0.5) { nOk++; dOk += vals.length; } else if (Math.abs(med - n.p) <= 1.5) nNear++;
  }
  // 떨림을 고르게 한 뒤(0.17초 중앙값), 음이 바뀌는 순간(앞뒤 0.06초)을 빼고 본 일치
  const sm = new Float32Array(F).fill(NaN);
  for (let f = 0; f < F; f++) { if (sung[f] !== sung[f]) continue; const w = []; for (let k = -8; k <= 8; k++) { const v = sung[f + k]; if (v === v) w.push(v); } w.sort((x, y) => x - y); sm[f] = w[w.length >> 1]; }
  let v2 = 0, ok2 = 0; for (let f = 0; f < F; f++) { if (sm[f] !== sm[f] || nearB[f] || sp[f] !== sp[f]) continue; v2++; if (Math.abs(sm[f] - sp[f]) <= 0.6) ok2++; }
  const r = { 지금: ok / voiced, 음표없음: missing / voiced, 음바뀌는순간: boundary / voiced, 떨림끌어올림: wobble / voiced, 다른음: wrong / voiced, 상한16분: oracle(1), 상한32분: oracle(0.5), 상한64분: oracle(0.25), 음표단위: nOk / nN, 음표단위시간: dOk / dN, 음표단위반음차: nNear / nN, 떨림제외: ok2 / v2 };
  console.log(`${id} ${meta.title} | 노래 ${(voiced * HOP).toFixed(0)}초, 음표 ${score.notes.length}(판정 ${nN})`);
  console.log('  ' + Object.entries(r).map(([k, v]) => `${k} ${pc(v)}`).join(' · '));
  for (const [k, v] of Object.entries(r)) sum[k] = (sum[k] || 0) + v / ids.length;
}
console.log('평균  ' + Object.entries(sum).map(([k, v]) => `${k} ${pc(v)}`).join(' · '));
