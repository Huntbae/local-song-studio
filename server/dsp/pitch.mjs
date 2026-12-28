// 음높이 추적: 단선율(보컬)용 YIN + 비터비, 합주용 배음 합산 방식
import { stftMag } from './fft.mjs';

const hzToMidi = (f) => 69 + 12 * Math.log2(f / 440);

/**
 * 분리된 보컬(단선율)의 음높이를 10ms 간격으로 추적한다.
 * @returns {{hopSec:number, midi:Float32Array(NaN=무성), rms:Float32Array}}
 */
export function trackPitchMono(x, sr, opts = {}) {
  const hop = opts.hop ?? Math.round(sr * 0.01);
  const fmin = opts.fmin ?? 62, fmax = opts.fmax ?? 1100;
  const W = opts.window ?? Math.round(sr * 0.032);
  const tauMin = Math.max(2, Math.floor(sr / fmax)), tauMax = Math.ceil(sr / fmin);
  const span = W + tauMax;
  const nFrames = Math.floor(x.length / hop);
  const K = 5;
  const rms = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    const s = f * hop - (span >> 1);
    let e = 0, c = 0;
    for (let i = 0; i < span; i += 2) { const j = s + i; if (j >= 0 && j < x.length) { e += x[j] * x[j]; c++; } }
    rms[f] = Math.sqrt(e / Math.max(1, c));
  }
  const sorted = Float32Array.from(rms).sort();
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  const gate = Math.max(8e-4, p95 * (opts.gateRatio ?? 0.045));

  const candTau = new Float32Array(nFrames * K);
  const candCost = new Float32Array(nFrames * K);
  const candN = new Uint8Array(nFrames);
  const d = new Float64Array(tauMax + 2);
  const frame = new Float64Array(span);
  for (let f = 0; f < nFrames; f++) {
    if (rms[f] < gate) continue;
    const s = f * hop - (span >> 1);
    for (let i = 0; i < span; i++) { const j = s + i; frame[i] = j >= 0 && j < x.length ? x[j] : 0; }
    let e0 = 0;
    for (let j = 0; j < W; j++) e0 += frame[j] * frame[j];
    let et = e0;
    d[0] = 0;
    let run = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      et += frame[tau + W - 1] * frame[tau + W - 1] - frame[tau - 1] * frame[tau - 1];
      let ac = 0;
      for (let j = 0; j < W; j++) ac += frame[j] * frame[j + tau];
      const dv = Math.max(0, e0 + et - 2 * ac);
      run += dv;
      d[tau] = run > 0 ? (dv * tau) / run : 1;
    }
    // 국소 최소점 후보
    let n = 0;
    const base = f * K;
    for (let tau = Math.max(tauMin, 2); tau < tauMax; tau++) {
      const v = d[tau];
      if (v < 0.55 && v <= d[tau - 1] && v < d[tau + 1]) {
        const a = d[tau - 1], b = v, c = d[tau + 1];
        const den = a - 2 * b + c;
        const off = den > 1e-12 ? (0.5 * (a - c)) / den : 0;
        const tt = tau + Math.max(-0.5, Math.min(0.5, off));
        const cost = v + 0.035 * Math.log2(tt / tauMin);
        if (n < K) { candTau[base + n] = tt; candCost[base + n] = cost; n++; }
        else {
          let worst = 0;
          for (let k = 1; k < K; k++) if (candCost[base + k] > candCost[base + worst]) worst = k;
          if (cost < candCost[base + worst]) { candTau[base + worst] = tt; candCost[base + worst] = cost; }
        }
      }
    }
    candN[f] = n;
  }

  // 비터비: 상태 0..K-1 = 후보, K = 무성
  const S = K + 1;
  const UNV = opts.unvoicedCost ?? 0.3, SWITCH = 0.14;
  const acc = new Float32Array(nFrames * S).fill(Infinity);
  const back = new Int8Array(nFrames * S).fill(-1);
  const candMidi = new Float32Array(nFrames * K);
  for (let i = 0; i < nFrames * K; i++) candMidi[i] = candTau[i] > 0 ? hzToMidi(sr / candTau[i]) : 0;
  for (let f = 0; f < nFrames; f++) {
    const n = candN[f];
    for (let s = 0; s < S; s++) {
      let emit;
      if (s === K) emit = n ? UNV : 0.02;
      else if (s < n) emit = candCost[f * K + s];
      else continue;
      if (f === 0) { acc[s] = emit; continue; }
      let best = Infinity, bi = -1;
      const pn = candN[f - 1];
      for (let p = 0; p < S; p++) {
        if (p !== K && p >= pn) continue;
        const a = acc[(f - 1) * S + p];
        if (a === Infinity) continue;
        let tr;
        if (s === K && p === K) tr = 0;
        else if (s === K || p === K) tr = SWITCH;
        else tr = Math.min(0.5, 0.06 * Math.abs(candMidi[f * K + s] - candMidi[(f - 1) * K + p]));
        if (a + tr < best) { best = a + tr; bi = p; }
      }
      acc[f * S + s] = best + emit; back[f * S + s] = bi;
    }
  }
  const midi = new Float32Array(nFrames).fill(NaN);
  let st = K, bestEnd = Infinity;
  for (let s = 0; s < S; s++) if (acc[(nFrames - 1) * S + s] < bestEnd) { bestEnd = acc[(nFrames - 1) * S + s]; st = s; }
  for (let f = nFrames - 1; f >= 0; f--) {
    if (st !== K && st >= 0) midi[f] = candMidi[f * K + st];
    st = back[f * S + st];
    if (st < 0) st = K;
  }
  return { hopSec: hop / sr, midi, rms };
}

/**
 * 합주(연주곡)에서 가장 두드러진 선율을 추적한다. 배음 합산 방식이라 정확도는 보컬 추적보다 낮다.
 */
export function trackPitchSalience(x, sr, opts = {}) {
  const nfft = 4096, hop = Math.round(sr * 0.01);
  const mags = stftMag(x, nfft, hop);
  const nFrames = mags.length;
  const lo = opts.midiLow ?? 52, hi = opts.midiHigh ?? 93, res = 3; // 1/3 반음
  const nb = (hi - lo) * res + 1;
  const binHz = sr / nfft;
  const H = 6;
  const harmBin = new Float32Array(nb * H);
  for (let b = 0; b < nb; b++) {
    const f0 = 440 * Math.pow(2, (lo + b / res - 69) / 12);
    for (let h = 0; h < H; h++) harmBin[b * H + h] = (f0 * (h + 1)) / binHz;
  }
  const sal = new Float32Array(nFrames * nb);
  const frameMax = new Float32Array(nFrames);
  const comp = new Float32Array(nfft / 2 + 1);
  for (let f = 0; f < nFrames; f++) {
    const m = mags[f];
    for (let k = 0; k < comp.length; k++) comp[k] = Math.sqrt(m[k]);
    let mx = 0;
    for (let b = 0; b < nb; b++) {
      let s = 0, w = 1;
      for (let h = 0; h < H; h++) {
        const kb = harmBin[b * H + h];
        const k0 = Math.round(kb);
        if (k0 + 1 >= comp.length) break;
        const v = Math.max(comp[k0 - 1], comp[k0], comp[k0 + 1]);
        s += w * v; w *= 0.78;
      }
      sal[f * nb + b] = s;
      if (s > mx) mx = s;
    }
    frameMax[f] = mx;
  }
  const sortedMax = Float32Array.from(frameMax).sort();
  const ref = sortedMax[Math.floor(sortedMax.length * 0.9)] || 1;
  // 비터비 (이동 범위 ±1옥타브)
  const acc = new Float32Array(nFrames * nb);
  const back = new Int16Array(nFrames * nb);
  const R = 12 * res;
  for (let b = 0; b < nb; b++) acc[b] = sal[b] / ref;
  for (let f = 1; f < nFrames; f++) {
    for (let b = 0; b < nb; b++) {
      let best = -Infinity, bi = b;
      const p0 = Math.max(0, b - R), p1 = Math.min(nb - 1, b + R);
      for (let p = p0; p <= p1; p++) {
        const v = acc[(f - 1) * nb + p] - 0.035 * Math.abs(p - b);
        if (v > best) { best = v; bi = p; }
      }
      acc[f * nb + b] = best + sal[f * nb + b] / ref;
      back[f * nb + b] = bi;
    }
  }
  const midi = new Float32Array(nFrames).fill(NaN);
  const rms = new Float32Array(nFrames);
  let st = 0, bv = -Infinity;
  for (let b = 0; b < nb; b++) if (acc[(nFrames - 1) * nb + b] > bv) { bv = acc[(nFrames - 1) * nb + b]; st = b; }
  for (let f = nFrames - 1; f >= 0; f--) {
    const s = sal[f * nb + st];
    rms[f] = s / ref;
    if (s > ref * (opts.voicing ?? 0.42)) midi[f] = lo + st / res;
    st = back[f * nb + st];
  }
  return { hopSec: hop / sr, midi, rms };
}
