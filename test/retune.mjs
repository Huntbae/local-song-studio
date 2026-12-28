// 시제품: 노래(보컬)의 음높이를 악보의 음에 맞춰 보정한다 (TD-PSOLA). 앱에는 연결하지 않은 시험용.
// node test/retune.mjs <곡 id> [clamp=0.45]
import fs from 'node:fs/promises';
import { readWav, writeWav, resample, toMono } from '../server/dsp/wav.mjs';
import { trackPitchRMVPE } from '../server/dsp/rmvpe.mjs';
import { loadTrack } from '../server/verify.mjs';
import { tuningOf } from '../server/dsp/gridnotes.mjs';
import { tickToTime } from '../web/score-core.js';

export function retune(x, sr, track, score, { clamp = 0.45, maxShift = 7 } = {}) {
  const tuning = tuningOf(track), N = x.length, hop = track.hopSec;
  // 프레임별 목표 음높이
  const nF = track.midi.length, tgt = new Float32Array(nF).fill(NaN);
  const sp = new Float32Array(nF).fill(NaN);
  for (const n of score.notes) { const a = Math.round(tickToTime(score, n.t) / hop), b = Math.round(tickToTime(score, n.t + n.d) / hop); for (let f = Math.max(0, a); f < Math.min(nF, b); f++) sp[f] = n.p + tuning; }
  let shifted = 0, kept = 0, voiced = 0;
  for (let f = 0; f < nF; f++) {
    const s = track.midi[f]; if (s !== s) continue; voiced++;
    const p = sp[f];
    if (p !== p || Math.abs(s - p) > maxShift) { tgt[f] = s; kept++; continue; }
    tgt[f] = p + Math.max(-clamp, Math.min(clamp, s - p)); // 음표의 음에서 ±clamp 반음 안으로 (떨림은 그만큼 남긴다)
    if (Math.abs(tgt[f] - s) > 0.01) shifted++;
  }
  // 샘플별 원래 주기와 비율
  const hzOf = (m) => 440 * 2 ** ((m - 69) / 12);
  const f0At = (i) => { const q = (i / sr) / hop, a = Math.floor(q), b = Math.min(nF - 1, a + 1); const ma = track.midi[a], mb = track.midi[b]; if (ma !== ma) return mb === mb && q - a > 0.5 ? hzOf(mb) : 0; if (mb !== mb) return q - a <= 0.5 ? hzOf(ma) : 0; return hzOf(ma + (mb - ma) * (q - a)); };
  const tgtHz = (i) => { const q = (i / sr) / hop, a = Math.max(0, Math.min(nF - 1, Math.floor(q))), b = Math.min(nF - 1, a + 1); const ta = tgt[a], tb = tgt[b]; if (ta !== ta && tb !== tb) return 0; if (ta !== ta) return hzOf(tb); if (tb !== tb) return hzOf(ta); return hzOf(q - a < 0.5 ? ta : tb); };
  const ratAt = (i) => { const q = (i / sr) / hop, a = Math.max(0, Math.min(nF - 1, Math.round(q))); const s = track.midi[a], t = tgt[a]; return s === s && t === t ? 2 ** ((t - s) / 12) : 1; };
  const out = new Float32Array(N), wet = new Float32Array(N);
  let i = 0, ratio = 1;
  while (i < N) {
    if (!f0At(i)) { i++; continue; }
    // 유성 구간 [a, b)
    const a = i; let b = i; while (b < N && f0At(b)) b += 16; b = Math.min(N, b);
    // 분석 표시(주기마다, 가까운 봉우리로 다듬기)
    const marks = [];
    let m = a;
    { const T = Math.round(sr / f0At(a)); let best = a, bv = -Infinity; for (let k = a; k < Math.min(b, a + T); k++) if (x[k] > bv) { bv = x[k]; best = k; } m = best; }
    while (m < b) {
      marks.push(m);
      const f = f0At(m) || f0At(Math.max(a, m - 32)); if (!f) break;
      const T = sr / f, guess = Math.round(m + T), w = Math.max(1, Math.round(T * 0.2));
      let best = guess, bv = -Infinity;
      for (let k = Math.max(m + 1, guess - w); k <= Math.min(N - 1, guess + w); k++) if (x[k] > bv) { bv = x[k]; best = k; }
      m = best;
    }
    if (marks.length >= 3) {
      // 합성: 목표 주기 간격으로 원래 표시에서 가장 가까운 두 주기 조각을 겹쳐 더한다
      let tS = marks[0], mi = 0;
      while (tS < marks[marks.length - 1]) {
        while (mi + 1 < marks.length && Math.abs(marks[mi + 1] - tS) <= Math.abs(marks[mi] - tS)) mi++;
        const c = marks[mi];
        const T = Math.round(mi + 1 < marks.length ? marks[mi + 1] - c : c - marks[mi - 1]);
        const ft = tgtHz(Math.round(tS)) || sr / T;
        const Ts = sr / ft; // 합성 간격 = 목표 음의 주기
        const pos = Math.round(tS), g = Math.min(2, Ts / T);
        for (let k = -T; k <= T; k++) { const src = c + k, dst = pos + k; if (src < 0 || src >= N || dst < 0 || dst >= N) continue; out[dst] += g * x[src] * (0.5 + 0.5 * Math.cos((Math.PI * k) / T)); }
        tS += Ts;
      }
      const fade = Math.round(0.004 * sr);
      for (let k = marks[0]; k < marks[marks.length - 1]; k++) wet[k] = Math.min(1, (k - marks[0]) / fade, (marks[marks.length - 1] - k) / fade);
    }
    i = b;
  }
  for (let k = 0; k < N; k++) out[k] = wet[k] * out[k] + (1 - wet[k]) * x[k];
  return { out, stats: { voiced, shifted, kept } };
}

if (process.argv[1].endsWith('retune.mjs')) {
  const id = process.argv[2], clamp = +(process.argv[3] || 0.45);
  const dir = `data/songs/${id}`;
  const score = JSON.parse(await fs.readFile(process.env.SCORE || `${dir}/score.json`, 'utf8'));
  const mixW = await readWav(`${dir}/audio.wav`), vocW = await readWav(`${dir}/vocals.wav`);
  const SR = 44100;
  const mL = resample(mixW.channels[0], mixW.sampleRate, SR), mR = resample(mixW.channels[1] || mixW.channels[0], mixW.sampleRate, SR);
  const vL = resample(vocW.channels[0], vocW.sampleRate, SR), vR = resample(vocW.channels[1] || vocW.channels[0], vocW.sampleRate, SR);
  const mono = toMono([vL, vR]);
  const track = await loadTrack(dir);
  const t0 = Date.now();
  const { out, stats } = retune(mono, SR, track, score, { clamp });
  console.log(`${id} 보정 ${Date.now() - t0}ms, 유성 ${stats.voiced}프레임 중 옮김 ${stats.shifted}, 그대로 둠 ${stats.kept}`);
  // 다시 재기
  const tr2 = await trackPitchRMVPE(resample(out, SR, 16000), 'models/rmvpe.onnx');
  const tuning = tuningOf(track), hop = tr2.hopSec;
  const measure = (tr) => { let v = 0, ok = 0, miss = 0, vs = 0, oks = 0, far = 0; for (let f = 0; f < tr.midi.length; f++) { const s = tr.midi[f]; if (s !== s) continue; v++; const t = f * hop; let p = NaN, edge = false; for (const n of score.notes) { const a = tickToTime(score, n.t), b = tickToTime(score, n.t + n.d); if (a <= t && t < b) { p = n.p; edge = t - a < 0.035 || b - t < 0.035; break; } } if (p !== p) { miss++; continue; } const d = Math.abs(s - tuning - p); if (d <= 0.6) ok++; if (d > 4) far++; if (!edge) { vs++; if (d <= 0.6) oks++; } } return { match: ok / v, matchInNotes: ok / (v - miss), missing: miss / v, voicedSec: v * hop, stable: oks / vs, far: far / v }; };
  const b = measure(track), a = measure(tr2);
  const pc = (q) => (100 * q).toFixed(1) + '%';
  console.log(`  보정 전: 같은 음 ${pc(b.match)} (음표가 있는 곳만 ${pc(b.matchInNotes)}), 음표 없음 ${pc(b.missing)}, 노래 ${b.voicedSec.toFixed(0)}초`);
  console.log(`  보정 후: 같은 음 ${pc(a.match)} (음표가 있는 곳만 ${pc(a.matchInNotes)}), 음표 없음 ${pc(a.missing)}, 음이 바뀌는 앞뒤 0.035초를 뺀 곳 ${pc(a.stable)} (보정 전 ${pc(b.stable)}), 4반음 넘게 다른 곳 ${pc(a.far)}, 노래 ${a.voicedSec.toFixed(0)}초`);
  // 소리 크기 변화(이상 징후 확인)
  let e0 = 0, e1 = 0, pk = 0; for (let k = 0; k < mono.length; k++) { e0 += mono[k] * mono[k]; e1 += out[k] * out[k]; pk = Math.max(pk, Math.abs(out[k])); }
  console.log(`  보컬 에너지 비 ${(e1 / e0).toFixed(3)}, 최댓값 ${pk.toFixed(2)}`);
  const oL = new Float32Array(mL.length), oR = new Float32Array(mL.length);
  for (let k = 0; k < mL.length; k++) { const o = k < out.length ? out[k] : 0; oL[k] = Math.max(-1, Math.min(1, mL[k] - (vL[k] || 0) + o)); oR[k] = Math.max(-1, Math.min(1, mR[k] - (vR[k] || 0) + o)); }
  await fs.mkdir('test/retune', { recursive: true });
  await writeWav(`test/retune/${id}_보정.wav`, [oL, oR], SR);
  await writeWav(`test/retune/${id}_보컬만_보정.wav`, [out, out], SR);
  console.log(`  저장: test/retune/${id}_보정.wav`);
}
