// 노래 음높이 추적 (RMVPE 신경망 모델, CPU에서 실행)
// 분리된 보컬에 화음 코러스나 잔향이 섞여 있어도 주선율의 음높이를 안정적으로 잡는다.
import { FFT } from './fft.mjs';

const SR = 16000, N_FFT = 1024, HOP = 160, N_MELS = 128, FMIN = 30, FMAX = 8000;
const N_BINS = 360, CENTS0 = 1997.3794084376191;

let melBasis = null;
function getMelBasis() {
  if (melBasis) return melBasis;
  const nF = N_FFT / 2 + 1;
  const hz2mel = (f) => 2595 * Math.log10(1 + f / 700);
  const mel2hz = (m) => 700 * (10 ** (m / 2595) - 1);
  const m0 = hz2mel(FMIN), m1 = hz2mel(FMAX);
  const pts = new Float64Array(N_MELS + 2);
  for (let i = 0; i < N_MELS + 2; i++) pts[i] = mel2hz(m0 + ((m1 - m0) * i) / (N_MELS + 1));
  const rows = [];
  for (let i = 0; i < N_MELS; i++) {
    const idx = [], w = [];
    const enorm = 2 / (pts[i + 2] - pts[i]);
    for (let k = 0; k < nF; k++) {
      const f = (k * SR) / N_FFT;
      const lower = (f - pts[i]) / (pts[i + 1] - pts[i]);
      const upper = (pts[i + 2] - f) / (pts[i + 2] - pts[i + 1]);
      const v = Math.min(lower, upper);
      if (v > 0) { idx.push(k); w.push(v * enorm); }
    }
    rows.push({ idx: Int32Array.from(idx), w: Float32Array.from(w) });
  }
  melBasis = rows;
  return rows;
}

/** 로그 멜 스펙트로그램. 반환: Float32Array(N_MELS * T), 행 우선(멜 → 시간) */
function logMel(x) {
  const T = 1 + Math.floor(x.length / HOP);
  const fft = new FFT(N_FFT);
  const win = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  const basis = getMelBasis();
  const out = new Float32Array(N_MELS * T);
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const half = N_FFT / 2, nF = half + 1, L = x.length;
  const mag = new Float32Array(nF);
  for (let t = 0; t < T; t++) {
    const start = t * HOP - half;
    for (let i = 0; i < N_FFT; i++) {
      let j = start + i;
      if (j < 0) j = -j; else if (j >= L) j = 2 * L - 2 - j; // 반사 채움
      re[i] = j >= 0 && j < L ? x[j] * win[i] : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    for (let k = 0; k < nF; k++) mag[k] = Math.hypot(re[k], im[k]);
    for (let m = 0; m < N_MELS; m++) {
      const { idx, w } = basis[m];
      let s = 0;
      for (let q = 0; q < idx.length; q++) s += mag[idx[q]] * w[q];
      out[m * T + t] = Math.log(Math.max(1e-5, s));
    }
  }
  return { mel: out, T };
}

let sessionPromise = null;
async function getSession(modelPath) {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import('onnxruntime-node');
      const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' });
      return { ort, session };
    })();
  }
  return sessionPromise;
}

/**
 * @param {Float32Array} x16  16kHz 모노
 * @returns {Promise<{hopSec:number, midi:Float32Array(NaN=무성), conf:Float32Array, rms:Float32Array}>}
 */
export async function trackPitchRMVPE(x16, modelPath, { threshold = 0.03, onProgress = () => {} } = {}) {
  const { ort, session } = await getSession(modelPath);
  const inName = session.inputNames[0], outName = session.outputNames[0];
  const { mel, T } = logMel(x16);
  const midi = new Float32Array(T).fill(NaN);
  const conf = new Float32Array(T);
  const CH = 2048, MARGIN = 128; // 약 20초씩, 앞뒤 1.3초 겹침
  for (let s = 0; s < T; s += CH) {
    const a = Math.max(0, s - MARGIN), b = Math.min(T, s + CH + MARGIN);
    const n = b - a;
    const padded = 32 * (Math.floor((n - 1) / 32) + 1);
    const buf = new Float32Array(N_MELS * padded);
    for (let m = 0; m < N_MELS; m++) buf.set(mel.subarray(m * T + a, m * T + b), m * padded);
    const res = await session.run({ [inName]: new ort.Tensor('float32', buf, [1, N_MELS, padded]) });
    const hid = res[outName].data; // [1, padded, 360]
    for (let t = Math.max(s, a); t < Math.min(T, s + CH); t++) {
      const off = (t - a) * N_BINS;
      let best = 0, bi = 0;
      for (let k = 0; k < N_BINS; k++) { const v = hid[off + k]; if (v > best) { best = v; bi = k; } }
      conf[t] = best;
      if (best <= threshold) continue;
      let num = 0, den = 0;
      for (let k = Math.max(0, bi - 4); k <= Math.min(N_BINS - 1, bi + 4); k++) { const v = hid[off + k]; num += v * (20 * k + CENTS0); den += v; }
      const cents = num / den;
      const f0 = 10 * 2 ** (cents / 1200);
      midi[t] = 69 + 12 * Math.log2(f0 / 440);
    }
    onProgress(Math.min(1, (s + CH) / T));
  }
  // 프레임 에너지
  const rms = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    let e = 0, c = 0;
    for (let i = t * HOP - 256; i < t * HOP + 256; i += 2) if (i >= 0 && i < x16.length) { e += x16[i] * x16[i]; c++; }
    rms[t] = Math.sqrt(e / Math.max(1, c));
  }
  return { hopSec: HOP / SR, midi, conf, rms };
}
