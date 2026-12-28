// 싱크율 검토 2: 악보 쪽을 고치는 방법들의 효과를 모의로 잰다 (저장된 악보는 건드리지 않는다)
import fs from 'node:fs/promises';
import { loadTrack } from '../server/verify.mjs';
import { tuningOf } from '../server/dsp/gridnotes.mjs';
import { tickToTime, barTicks } from '../web/score-core.js';
const ids = process.argv.slice(2);
const HOP = 0.01, pc = (x) => (100 * x).toFixed(1);
const rows = {};
for (const id of ids) {
  const dir = `data/songs/${id}`;
  const score0 = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8'));
  const track = await loadTrack(dir);
  const tuning = tuningOf(track);
  const F = Math.floor((track.midi.length * track.hopSec) / HOP);
  const sung = new Float32Array(F);
  for (let f = 0; f < F; f++) { const i = Math.round((f * HOP) / track.hopSec); sung[f] = i < track.midi.length ? track.midi[i] - tuning : NaN; }
  const fr = (score, t) => Math.round(tickToTime(score, t) / HOP);
  const span = (score, n) => [Math.max(0, fr(score, n.t)), Math.min(F, fr(score, n.t + n.d))];
  const medOf = (a, b) => { const v = []; for (let f = a; f < b; f++) if (sung[f] === sung[f]) v.push(sung[f]); if (v.length < 3) return null; const tr = v.length >= 8 ? Math.floor(v.length * 0.2) : 0; const m = v.slice(tr, v.length - tr).sort((x, y) => x - y); return { med: m[m.length >> 1], n: v.length }; };
  const metrics = (score) => {
    const sp = new Float32Array(F).fill(NaN), nearB = new Uint8Array(F);
    for (const n of score.notes) { const [a, b] = span(score, n); for (let f = a; f < b; f++) sp[f] = n.p; for (const e of [a, b]) for (let f = Math.max(0, e - 6); f < Math.min(F, e + 6); f++) nearB[f] = 1; }
    let voiced = 0, ok = 0, miss = 0, sounding = 0, extra = 0, v2 = 0, ok2 = 0;
    for (let f = 0; f < F; f++) { const s = sung[f], p = sp[f]; if (p === p) { sounding++; if (s !== s) extra++; } if (s !== s) continue; voiced++; if (p !== p) { miss++; continue; } if (Math.abs(s - p) <= 0.6) ok++; }
    for (let f = 0; f < F; f++) { if (sung[f] !== sung[f] || nearB[f] || sp[f] !== sp[f]) continue; const w = []; for (let k = -8; k <= 8; k++) { const v = sung[f + k]; if (v === v) w.push(v); } w.sort((x, y) => x - y); v2++; if (Math.abs(w[w.length >> 1] - sp[f]) <= 0.6) ok2++; }
    let nN = 0, nOk = 0;
    for (const n of score.notes) { const [a, b] = span(score, n); const m = medOf(a, b); if (!m) continue; nN++; if (Math.abs(m.med - n.p) <= 0.5) nOk++; }
    return { 프레임: ok / voiced, 음표단위: nOk / nN, 안정구간: ok2 / v2, 빠짐: miss / voiced, 남는음: extra / sounding, 음표수: score.notes.length };
  };
  const cp = (s) => JSON.parse(JSON.stringify(s));
  // 방법 1: 음표마다 노래 음높이의 중앙값으로 음을 다시 정한다
  const repitch = (score) => { for (const n of score.notes) { const [a, b] = span(score, n); const m = medOf(a, b); if (m && Math.abs(m.med - n.p) > 0.5) n.p = Math.round(m.med); } return score; };
  // 방법 2: 음표의 시작·끝을 실제로 음이 바뀌는 순간에 맞춘다 (g칸 단위로 옮김, g=0.5 → 32분음표)
  const refine = (score, g) => {
    const ns = score.notes;
    for (let i = 0; i + 1 < ns.length; i++) {
      const x = ns[i], y = ns[i + 1];
      if (x.t + x.d !== y.t || x.p === y.p) continue; // 이어진 두 음 사이의 경계만
      let best = y.t, bs = -1;
      for (let t = Math.max(x.t + g, y.t - 1); t <= Math.min(y.t + y.d - g, y.t + 1); t += g) {
        let sc = 0; const a = fr(score, x.t), m = fr(score, t), b = fr(score, y.t + y.d);
        for (let f = Math.max(0, a); f < Math.min(F, b); f++) { const s = sung[f]; if (s !== s) continue; if (Math.abs(s - (f < m ? x.p : y.p)) <= 0.6) sc++; }
        if (sc > bs + (t === y.t ? 0 : 1)) { bs = sc; best = t; }
      }
      if (best !== y.t) { const end = y.t + y.d; x.d = best - x.t; y.t = best; y.d = end - best; }
    }
    return score;
  };
  // 방법 3: 노래는 나오는데 음표가 없는 곳(0.1초 이상)에 음표를 채운다
  const fill = (score, g) => {
    const end = score.bars * barTicks(score), occ = new Set();
    const add = [];
    const covered = (t) => score.notes.some((n) => n.t <= t && t < n.t + n.d);
    for (let t = 0; t < end; t += g) {
      if (covered(t)) continue;
      const m = medOf(Math.max(0, fr(score, t)), Math.min(F, fr(score, t + g)));
      const cells = fr(score, t + g) - fr(score, t);
      if (m && m.n >= cells * 0.6) { const p = Math.round(m.med); const last = add[add.length - 1]; if (last && last.t + last.d === t && last.p === p) last.d += g; else add.push({ t, d: g, p }); }
    }
    score.notes = [...score.notes, ...add].sort((a, b) => a.t - b.t);
    return score;
  };
  const steps = {
    '0 지금 악보': score0,
    '1 음 다시 정하기': repitch(cp(score0)),
    '2 +빠진 곳 채우기': fill(repitch(cp(score0)), 1),
    '3 +경계 맞춤(32분)': repitch(refine(fill(repitch(cp(score0)), 1), 0.5)),
    '4 +경계 맞춤(64분)': repitch(refine(fill(repitch(cp(score0)), 1), 0.25)),
  };
  for (const [k, s] of Object.entries(steps)) { const r = metrics(s); (rows[k] ||= []).push(r); }
}
const keys = ['프레임', '음표단위', '안정구간', '빠짐', '남는음'];
for (const [k, arr] of Object.entries(rows)) {
  const avg = (q) => arr.reduce((a, r) => a + r[q], 0) / arr.length;
  console.log(k.padEnd(18), keys.map((q) => `${q} ${pc(avg(q))}%`).join(' · '), '· 음표수', arr.map((r) => r.음표수).join('/'), '| 곡별 음표단위', arr.map((r) => pc(r.음표단위)).join(' '), '| 곡별 안정구간', arr.map((r) => pc(r.안정구간)).join(' '));
}
