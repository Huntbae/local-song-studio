// 보컬 분리 (MDX-Net ONNX 모델, CPU에서 실행)
import { MixedFFT } from './fft.mjs';

const N_FFT = 7680, HOP = 1024, DIM_F = 3072, DIM_T = 256;
const CHUNK = HOP * (DIM_T - 1); // 261120
const TRIM = N_FFT / 2;
const GEN = CHUNK - 2 * TRIM;
const COMPENSATE = 1.009;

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
 * 44.1kHz 스테레오 입력에서 보컬만 추출한다.
 * @param {Float32Array} left
 * @param {Float32Array} right
 * @param {string} modelPath
 * @param {(ratio:number)=>void} onProgress
 * @returns {Promise<[Float32Array, Float32Array]>}
 */
export async function separateVocals(left, right, modelPath, onProgress = () => {}) {
  const { ort, session } = await getSession(modelPath);
  const n = left.length;
  const pad = GEN - (n % GEN);
  const total = TRIM + n + pad + TRIM;
  const mix = [new Float32Array(total), new Float32Array(total)];
  mix[0].set(left, TRIM); mix[1].set(right, TRIM);
  const outL = new Float32Array(n + pad), outR = new Float32Array(n + pad);

  const fft = new MixedFFT(N_FFT);
  const win = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  const padded = new Float64Array(CHUNK + N_FFT);
  const frame = new Float64Array(N_FFT);
  const sRe = new Float64Array(DIM_F), sIm = new Float64Array(DIM_F);
  const fullRe = new Float64Array(N_FFT), fullIm = new Float64Array(N_FFT);
  const timeBuf = new Float64Array(N_FFT);
  const ola = new Float64Array(CHUNK + N_FFT);
  // 창 제곱 합(역변환 정규화)
  const wsum = new Float64Array(CHUNK + N_FFT);
  for (let t = 0; t < DIM_T; t++) for (let i = 0; i < N_FFT; i++) wsum[t * HOP + i] += win[i] * win[i];

  const plane = DIM_F * DIM_T;
  const input = new Float32Array(4 * plane);
  const nChunks = Math.ceil((n + pad) / GEN);

  for (let ci = 0; ci < nChunks; ci++) {
    const start = ci * GEN;
    // 무음 구간은 건너뛴다
    let energy = 0;
    for (let c = 0; c < 2; c++) for (let i = 0; i < CHUNK; i += 16) { const v = mix[c][start + i]; energy += v * v; }
    if (energy < 1e-7) { onProgress((ci + 1) / nChunks); continue; }

    for (let c = 0; c < 2; c++) {
      const src = mix[c];
      // 가운데 맞춤 + 반사 채움
      for (let i = 0; i < CHUNK; i++) padded[TRIM + i] = src[start + i];
      for (let i = 0; i < TRIM; i++) {
        padded[TRIM - 1 - i] = src[start + 1 + i];
        padded[TRIM + CHUNK + i] = src[start + CHUNK - 2 - i];
      }
      const reOff = c * 2 * plane, imOff = reOff + plane;
      for (let t = 0; t < DIM_T; t++) {
        const o = t * HOP;
        for (let i = 0; i < N_FFT; i++) frame[i] = padded[o + i] * win[i];
        fft.forwardReal(frame, sRe, sIm, DIM_F);
        for (let f = 3; f < DIM_F; f++) {
          input[reOff + f * DIM_T + t] = sRe[f];
          input[imOff + f * DIM_T + t] = sIm[f];
        }
        for (let f = 0; f < 3; f++) { input[reOff + f * DIM_T + t] = 0; input[imOff + f * DIM_T + t] = 0; }
      }
    }
    const tensor = new ort.Tensor('float32', input, [1, 4, DIM_F, DIM_T]);
    const res = await session.run({ [session.inputNames[0]]: tensor });
    const spec = res[session.outputNames[0]].data;

    for (let c = 0; c < 2; c++) {
      const reOff = c * 2 * plane, imOff = reOff + plane;
      ola.fill(0);
      for (let t = 0; t < DIM_T; t++) {
        for (let f = 0; f < DIM_F; f++) {
          sRe[f] = spec[reOff + f * DIM_T + t];
          sIm[f] = spec[imOff + f * DIM_T + t];
        }
        fft.inverseReal(sRe, sIm, DIM_F, timeBuf, fullRe, fullIm);
        const o = t * HOP;
        for (let i = 0; i < N_FFT; i++) ola[o + i] += timeBuf[i] * win[i];
      }
      const dst = c === 0 ? outL : outR;
      // 가운데 맞춤 보정(TRIM) + 조각 가장자리(TRIM) 제거
      for (let i = 0; i < GEN; i++) {
        const j = TRIM + TRIM + i;
        const w = wsum[j];
        dst[start + i] = w > 1e-8 ? (ola[j] / w) * COMPENSATE : 0;
      }
    }
    onProgress((ci + 1) / nChunks);
  }
  return [outL.subarray(0, n), outR.subarray(0, n)];
}
