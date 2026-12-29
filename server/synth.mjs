// 편곡 트랙을 소리로 만든다(악기 합성). 녹음한 소리 파일 없이 계산만으로 낸다.
// 곡 생성 모델에 넘기는 안내 음원과 악보 화면의 「편곡 미리 듣기」에 쓴다.
import { tickToTime } from '../web/score-core.js';

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const TAU = 2 * Math.PI;
/** 씨앗 고정 잡음(같은 편곡이면 같은 소리) */
function noiseGen(seed = 12345) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2147483648 - 1; }; }

function piano(buf, sr, a, n, f, g) {
  const H = [1, 0.52, 0.3, 0.17, 0.09, 0.05], decay = 1.1 + f / 600, att = Math.round(0.004 * sr), rel = Math.min(Math.round(0.05 * sr), n >> 1);
  const ext = Math.min(Math.round(0.25 * sr), buf.length - a - n); // 건반에서 손을 뗀 뒤의 여운
  const N = n + Math.max(0, ext);
  for (let k = 0; k < N; k++) {
    const t = k / sr;
    let env = Math.exp(-t * decay);
    if (k < att) env *= k / att;
    if (k >= n) env *= Math.exp(-(k - n) / (0.06 * sr));
    else if (n - k < rel && ext <= 0) env *= (n - k) / rel;
    let v = 0;
    for (let h = 0; h < 6; h++) { const fh = f * (h + 1) * (1 + 0.0004 * h * h); if (fh < sr * 0.45) v += H[h] * Math.exp(-t * h * 0.9) * Math.sin(TAU * fh * t); }
    buf[a + k] += g * env * v;
  }
}
function guitar(buf, sr, a, n, f, g, rnd) {
  // 줄을 뜯는 소리(Karplus-Strong): 잡음을 줄 길이만큼 되돌리며 부드럽게 깎는다
  const Lf = sr / f, L = Math.max(2, Math.floor(Lf)), frac = Lf - L;
  const line = new Float32Array(L + 1);
  let lp = 0; for (let i = 0; i <= L; i++) { lp = 0.55 * lp + 0.45 * rnd(); line[i] = lp; }
  const fb = 0.9965 - Math.min(0.004, f / 400000), N = Math.min(buf.length - a, n + Math.round(0.12 * sr));
  let idx = 0, prev = 0;
  for (let k = 0; k < N; k++) {
    const i2 = (idx + 1) % (L + 1);
    const cur = line[idx] * (1 - frac) + line[i2] * frac;
    const y = 0.5 * (cur + prev); prev = cur;
    line[idx] = y * fb; idx = i2;
    let env = 1; if (k > n) env = Math.exp(-(k - n) / (0.03 * sr));
    buf[a + k] += g * env * y;
  }
}
function bass(buf, sr, a, n, f, g) {
  const att = Math.round(0.006 * sr), rel = Math.min(Math.round(0.04 * sr), n >> 1);
  for (let k = 0; k < n; k++) {
    const t = k / sr; let env = Math.exp(-t * 1.6); if (k < att) env *= k / att; if (n - k < rel) env *= (n - k) / rel;
    buf[a + k] += g * env * (Math.sin(TAU * f * t) + 0.45 * Math.exp(-t * 4) * Math.sin(TAU * 2 * f * t) + 0.2 * Math.exp(-t * 7) * Math.sin(TAU * 3 * f * t));
  }
}
function strings(bufL, bufR, sr, a, n, f, g) {
  const att = Math.round(0.09 * sr), rel = Math.round(0.14 * sr), N = Math.min(bufL.length - a, n + rel);
  const H = 7, d = 0.0035;
  for (let k = 0; k < N; k++) {
    const t = k / sr; let env = k < att ? k / att : 1; if (k > n) env *= Math.max(0, 1 - (k - n) / rel);
    const vib = 1 + 0.004 * Math.sin(TAU * 5.3 * t) * Math.min(1, t / 0.3);
    let l = 0, r = 0;
    for (let h = 1; h <= H; h++) { const fh = f * h * vib; if (fh > sr * 0.4) break; const amp = 1 / (h * (1 + h * 0.18)); l += amp * Math.sin(TAU * fh * (1 - d) * t + h); r += amp * Math.sin(TAU * fh * (1 + d) * t + 2 * h); }
    bufL[a + k] += g * env * l; bufR[a + k] += g * env * r;
  }
}
function pad(bufL, bufR, sr, a, n, f, g) {
  const att = Math.round(0.22 * sr), rel = Math.round(0.25 * sr), N = Math.min(bufL.length - a, n + rel);
  for (let k = 0; k < N; k++) {
    const t = k / sr; let env = k < att ? k / att : 1; if (k > n) env *= Math.max(0, 1 - (k - n) / rel);
    const v1 = Math.sin(TAU * f * 0.998 * t) + 0.3 * Math.sin(TAU * 2 * f * t) + 0.12 * Math.sin(TAU * 3 * f * 1.002 * t), v2 = Math.sin(TAU * f * 1.002 * t + 1) + 0.3 * Math.sin(TAU * 2 * f * t + 2) + 0.12 * Math.sin(TAU * 3 * f * 0.998 * t);
    bufL[a + k] += g * env * v1; bufR[a + k] += g * env * v2;
  }
}
function flute(buf, sr, a, n, f, g, rnd) {
  const att = Math.round(0.05 * sr), rel = Math.min(Math.round(0.06 * sr), n >> 1);
  let lp = 0;
  for (let k = 0; k < n; k++) {
    const t = k / sr; let env = k < att ? k / att : 1; if (n - k < rel) env *= (n - k) / rel;
    const vib = 1 + 0.006 * Math.sin(TAU * 5 * t) * Math.min(1, t / 0.25);
    lp = 0.9 * lp + 0.1 * rnd();
    buf[a + k] += g * env * (Math.sin(TAU * f * vib * t) + 0.22 * Math.sin(TAU * 2 * f * vib * t) + 0.06 * Math.sin(TAU * 3 * f * t) + 0.25 * lp);
  }
}
function drum(buf, sr, a, p, g, rnd) {
  const put = (len, fn) => { const N = Math.min(buf.length - a, Math.round(len * sr)); for (let k = 0; k < N; k++) buf[a + k] += g * fn(k / sr, k); };
  let hp = 0, last = 0, ph = 0;
  const hiss = (c = 0.85) => { const x = rnd(); hp = c * (hp + x - last); last = x; return hp; }; // 높은 소리만 남긴 잡음
  if (p === 35 || p === 36) put(0.28, (t) => { ph += (48 + 110 * Math.exp(-t * 38)) / sr; return 1.5 * Math.exp(-t * 13) * Math.sin(TAU * ph) + 0.4 * Math.exp(-t * 200) * rnd(); });
  else if (p === 38 || p === 40) put(0.2, (t) => 0.75 * Math.exp(-t * 26) * Math.sin(TAU * 185 * t) * Math.exp(-t * 10) + 0.9 * Math.exp(-t * 22) * hiss(0.6));
  else if (p === 37) put(0.06, (t) => 0.9 * Math.exp(-t * 90) * (Math.sin(TAU * 1750 * t) + 0.5 * Math.sin(TAU * 820 * t)) + 0.3 * Math.exp(-t * 200) * rnd());
  else if (p === 39) put(0.14, (t) => 0.9 * (Math.exp(-t * 35) + 0.6 * Math.exp(-Math.abs(t - 0.012) * 400)) * hiss(0.5));
  else if (p === 42 || p === 44) put(0.05, (t) => 0.55 * Math.exp(-t * 85) * hiss(0.92));
  else if (p === 46) put(0.3, (t) => 0.5 * Math.exp(-t * 12) * hiss(0.92));
  else if (p === 51 || p === 59) put(0.45, (t) => 0.32 * Math.exp(-t * 7) * (hiss(0.95) + 0.5 * Math.sign(Math.sin(TAU * 5210 * t)) * Math.sign(Math.sin(TAU * 3470 * t))) + 0.25 * Math.exp(-t * 50) * Math.sin(TAU * 4100 * t));
  else if (p === 49 || p === 57) put(1.4, (t) => 0.55 * Math.exp(-t * 3.2) * hiss(0.9));
  else if (p >= 41 && p <= 50) { const f0 = { 41: 80, 43: 95, 45: 115, 47: 140, 48: 165, 50: 190 }[p] || 120; put(0.3, (t) => { ph += (f0 * (1 + 0.6 * Math.exp(-t * 25))) / sr; return 1.1 * Math.exp(-t * 11) * Math.sin(TAU * ph); }); }
  else if (p === 70 || p === 69 || p === 82) put(0.07, (t) => 0.35 * Math.sin(Math.PI * Math.min(1, t / 0.07)) * hiss(0.95));
  else put(0.05, (t) => 0.4 * Math.exp(-t * 80) * hiss(0.8));
}

const PAN = { piano: -0.2, guitar: 0.3, bass: 0, drums: 0, strings: 0, pad: 0, counter: 0.15 };
const LEVEL = { piano: 0.9, guitar: 0.8, bass: 1.0, drums: 0.9, strings: 0.5, pad: 0.42, counter: 0.6 };

/**
 * 편곡 트랙 → 스테레오 소리. 가락은 넣지 않는다(가락은 따로 만들어 섞는다).
 * @returns {{L:Float32Array, R:Float32Array}}
 */
export function renderArrangement(score, arr, sr, duration) {
  const N = Math.ceil(duration * sr);
  const L = new Float32Array(N), R = new Float32Array(N);
  const rnd = noiseGen(20241229);
  for (const tr of arr.tracks) {
    const stereo = tr.id === 'strings' || tr.id === 'pad';
    const m = stereo ? null : new Float32Array(N), sL = stereo ? new Float32Array(N) : null, sR = stereo ? new Float32Array(N) : null;
    for (const n of tr.notes) {
      const a = Math.max(0, Math.round(tickToTime(score, n.t) * sr)), b = Math.min(N, Math.round(tickToTime(score, n.t + n.d) * sr));
      if (a >= N) continue;
      const len = Math.max(16, b - a), g = (n.v / 127) ** 1.4;
      if (tr.id === 'drums') drum(m, sr, a, n.p, g, rnd);
      else if (a + len > N) continue;
      else if (tr.id === 'piano') piano(m, sr, a, len, hz(n.p), 0.2 * g);
      else if (tr.id === 'guitar') guitar(m, sr, a, len, hz(n.p), 0.55 * g, rnd);
      else if (tr.id === 'bass') bass(m, sr, a, len, hz(n.p), 0.5 * g);
      else if (tr.id === 'strings') strings(sL, sR, sr, a, len, hz(n.p), 0.14 * g);
      else if (tr.id === 'pad') pad(sL, sR, sr, a, len, hz(n.p), 0.14 * g);
      else flute(m, sr, a, len, hz(n.p), 0.3 * g, rnd);
    }
    const lv = LEVEL[tr.id] ?? 0.7, pan = PAN[tr.id] ?? 0, gl = lv * Math.cos(((pan + 1) * Math.PI) / 4) * 1.414, gr = lv * Math.sin(((pan + 1) * Math.PI) / 4) * 1.414;
    if (stereo) for (let i = 0; i < N; i++) { L[i] += lv * sL[i]; R[i] += lv * sR[i]; }
    else for (let i = 0; i < N; i++) { L[i] += gl * m[i]; R[i] += gr * m[i]; }
  }
  return { L, R };
}

/** 가락(lead, 모노)과 반주(스테레오)를 섞는다. accDb: 반주를 가락보다 얼마나 작게 할지(dB, 음수) */
export function mixGuide(lead, acc, accDb = -8) {
  const N = lead.length, rms = (x) => { let s = 0, c = 0; for (let i = 0; i < x.length; i += 7) { s += x[i] * x[i]; c++; } return Math.sqrt(s / Math.max(1, c)); };
  const rl = rms(lead) || 1e-6, ra = Math.max(rms(acc.L), rms(acc.R)) || 1e-6;
  const ga = (rl / ra) * 10 ** (accDb / 20);
  const L = new Float32Array(N), R = new Float32Array(N);
  let peak = 1e-6;
  for (let i = 0; i < N; i++) { L[i] = lead[i] + ga * acc.L[i]; R[i] = lead[i] + ga * acc.R[i]; const m = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (m > peak) peak = m; }
  const k = 0.89 / peak;
  for (let i = 0; i < N; i++) { L[i] *= k; R[i] *= k; }
  return { L, R };
}
