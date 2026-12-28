// 박자(비트) 추적과 화음(코드)·조성 분석
import { stftMag } from './fft.mjs';

/** 온셋(소리 시작) 세기 곡선 */
export function onsetEnvelope(x, sr) {
  const nfft = 1024, hop = 256;
  const mags = stftMag(x, nfft, hop);
  const fps = sr / hop;
  const nb = 36;
  const edges = [];
  const fLo = 40, fHi = Math.min(10000, sr / 2);
  for (let b = 0; b <= nb; b++) edges.push(Math.round(((fLo * Math.pow(fHi / fLo, b / nb)) / sr) * nfft));
  const n = mags.length;
  const env = new Float32Array(n), low = new Float32Array(n);
  let prev = new Float32Array(nb);
  for (let f = 0; f < n; f++) {
    const cur = new Float32Array(nb);
    const m = mags[f];
    let e = 0, l = 0;
    for (let b = 0; b < nb; b++) {
      let s = 0;
      const k0 = edges[b], k1 = Math.max(edges[b + 1], k0 + 1);
      for (let k = k0; k < k1 && k < m.length; k++) s += m[k];
      cur[b] = Math.log1p(40 * s);
      const dlt = cur[b] - prev[b];
      if (f > 0 && dlt > 0) { e += dlt; if (edges[b] * sr / nfft < 160) l += dlt; }
    }
    env[f] = e; low[f] = l;
    prev = cur;
  }
  return { env: normalizeEnv(env, fps), low: normalizeEnv(low, fps), fps };
}

function normalizeEnv(env, fps) {
  const n = env.length, out = new Float32Array(n);
  const w = Math.round(fps * 0.6);
  let sum = 0;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + env[i];
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    const mean = (pre[b] - pre[a]) / (b - a);
    const v = Math.max(0, env[i] - mean);
    out[i] = v; sq += v * v; sum += v;
  }
  const std = Math.sqrt(sq / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] /= std;
  return out;
}

/** 템포 추정. bpmHint가 있으면 그 근처를 우선한다 */
export function estimateTempo(env, fps, bpmHint) {
  const n = env.length;
  const lagMin = Math.floor((fps * 60) / 240), lagMax = Math.min(n - 1, Math.ceil((fps * 60) / 38));
  const ac = new Float64Array(lagMax * 2 + 4);
  for (let lag = lagMin; lag < ac.length; lag++) {
    let s = 0;
    const lim = n - lag;
    if (lim <= 0) break;
    for (let i = 0; i < lim; i++) s += env[i] * env[i + lag];
    ac[lag] = s / lim;
  }
  const target = bpmHint || 108, sigma = bpmHint ? 0.11 : 0.9;
  let best = -Infinity, bestLag = lagMin;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = (60 * fps) / lag;
    const z = Math.log2(bpm / target) / sigma;
    const w = Math.exp(-0.5 * z * z);
    const score = (ac[lag] + 0.5 * (ac[lag * 2] || 0)) * w;
    if (score > best) { best = score; bestLag = lag; }
  }
  // 포물선 보간으로 정밀화 (2배 지연에서 더 정밀하게)
  const refine = (lag) => {
    const a = ac[lag - 1], b = ac[lag], c = ac[lag + 1];
    const den = a - 2 * b + c;
    return lag + (Math.abs(den) > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0);
  };
  let period = refine(bestLag);
  // 4배 지연 근처의 봉우리로 더 정밀하게
  for (const mult of [2, 4]) {
    const center = Math.round(period * mult);
    if (center + 3 >= ac.length) break;
    let bl = center, bv = -Infinity;
    for (let l = center - 2; l <= center + 2; l++) if (ac[l] > bv) { bv = ac[l]; bl = l; }
    if (bv > 0) period = refine(bl) / mult;
  }
  return { bpm: (60 * fps) / period, period };
}

/** 동적 계획법 비트 추적 (Ellis 2007) */
export function trackBeats(env, fps, period, tightness = 300) {
  const n = env.length;
  // 가우시안으로 살짝 부드럽게
  const sig = Math.max(1, period / 32);
  const half = Math.ceil(sig * 3);
  const g = [];
  for (let i = -half; i <= half; i++) g.push(Math.exp(-0.5 * (i / sig) ** 2));
  const local = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -half; k <= half; k++) { const j = i + k; if (j >= 0 && j < n) s += env[j] * g[k + half]; }
    local[i] = s;
  }
  const cum = new Float32Array(n), back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2), hi = Math.round(period * 2);
  const tx = new Float32Array(hi + 1);
  for (let d = lo; d <= hi; d++) tx[d] = -tightness * Math.log(d / period) ** 2;
  let mx = 0;
  for (let i = 0; i < n; i++) if (local[i] > mx) mx = local[i];
  const thresh = 0.01 * mx;
  let first = true;
  for (let i = 0; i < n; i++) {
    let best = -Infinity, bi = -1;
    for (let d = lo; d <= hi; d++) {
      const p = i - d;
      if (p < 0) break;
      const v = cum[p] + tx[d];
      if (v > best) { best = v; bi = p; }
    }
    if (bi < 0) best = 0;
    cum[i] = local[i] + best;
    if (first && local[i] < thresh) back[i] = -1;
    else { back[i] = bi; first = false; }
  }
  // 마지막 비트: 끝 쪽에서 가장 높은 점수
  let end = n - 1, bv = -Infinity;
  for (let i = Math.max(0, n - Math.round(period * 1.5)); i < n; i++) if (cum[i] > bv) { bv = cum[i]; end = i; }
  const beats = [];
  for (let i = end; i >= 0; i = back[i]) { beats.push(i); if (back[i] < 0) break; }
  beats.reverse();
  return beats.map((b) => b / fps);
}

/** 비트 시간을 곡 전체(앞뒤 여유 포함)로 늘린다 */
export function extendBeats(beats, duration, periodSec) {
  const out = beats.slice();
  if (!out.length) { for (let t = 0; t <= duration + periodSec; t += periodSec) out.push(t); }
  const med = (arr) => { const s = arr.slice().sort((a, b) => a - b); return s[s.length >> 1]; };
  const ivs = [];
  for (let i = 1; i < out.length; i++) ivs.push(out[i] - out[i - 1]);
  const p = out.length >= 3 ? (out[out.length - 1] - out[0]) / (out.length - 1) : periodSec;
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const headP = ivs.length >= 8 ? avg(ivs.slice(0, 8)) : p;
  const tailP = ivs.length >= 8 ? avg(ivs.slice(-8)) : p;
  let lead = 0;
  while (out[0] > -headP * 8) { out.unshift(out[0] - headP); lead++; }
  while (out[out.length - 1] < duration + tailP * 8) out.push(out[out.length - 1] + tailP);
  return { beats: out, lead, period: p };
}

/** 시간(초) → 비트 위치(소수) */
export function makeBeatMapper(beats) {
  return (t) => {
    let lo = 0, hi = beats.length - 1;
    if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
    if (t >= beats[hi]) return hi + (t - beats[hi]) / (beats[hi] - beats[hi - 1]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
    return lo + (t - beats[lo]) / (beats[hi] - beats[lo]);
  };
}

// ───────── 화음 분석 ─────────
const NOTE_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** 비트 단위 크로마(12음 세기). mid: 중음역, bass: 저음역 */
export function beatChroma(x, sr, beats) {
  const nfft = 8192, hop = 2048;
  const mags = stftMag(x, nfft, hop);
  const half = nfft / 2;
  const pcOf = new Int8Array(half + 1).fill(-1), wOf = new Float32Array(half + 1), isBass = new Uint8Array(half + 1);
  for (let k = 1; k <= half; k++) {
    const f = (k * sr) / nfft;
    if (f < 55 || f > 2100) continue;
    const m = 69 + 12 * Math.log2(f / 440);
    const r = Math.round(m);
    const dev = m - r;
    pcOf[k] = ((r % 12) + 12) % 12;
    wOf[k] = Math.exp(-0.5 * (dev / 0.22) ** 2);
    isBass[k] = f < 210 ? 1 : 0;
  }
  const frameT = (f) => (f * hop) / sr;
  const nBeats = beats.length - 1;
  const mid = [], bass = [], energy = new Float32Array(nBeats);
  for (let b = 0; b < nBeats; b++) { mid.push(new Float32Array(12)); bass.push(new Float32Array(12)); }
  let bi = 0;
  for (let f = 0; f < mags.length; f++) {
    const t = frameT(f);
    while (bi < nBeats - 1 && t >= beats[bi + 1]) bi++;
    if (t < beats[0] || t >= beats[nBeats]) continue;
    const m = mags[f];
    for (let k = 1; k <= half; k++) {
      const pc = pcOf[k];
      if (pc < 0) continue;
      const v = Math.log1p(8 * m[k]) * wOf[k];
      if (isBass[k]) bass[bi][pc] += v; else mid[bi][pc] += v;
      energy[bi] += m[k];
    }
  }
  return { mid, bass, energy };
}

const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a, b, shift) {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return num / (Math.sqrt(da * db) || 1);
}

/** 조성 추정. hint 예: {tonic: 0, mode: 'major'} */
export function estimateKey(hist, hint) {
  let best = -Infinity, res = { tonic: 0, mode: 'major' };
  for (let t = 0; t < 12; t++) {
    for (const mode of ['major', 'minor']) {
      let s = corr(hist, mode === 'major' ? KS_MAJOR : KS_MINOR, t);
      if (hint && hint.tonic === t && hint.mode === mode) s += 0.12;
      if (s > best) { best = s; res = { tonic: t, mode, score: s }; }
    }
  }
  return res;
}

export function parseKeyName(str) {
  if (!str) return null;
  const m = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(major|minor|maj|min|m)?/i.exec(str);
  if (!m) return null;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  const md = (m[3] || 'major').toLowerCase();
  return { tonic: (base + acc + 12) % 12, mode: md === 'minor' || md === 'min' || md === 'm' ? 'minor' : 'major' };
}

/** 조표에 플랫을 쓰는 조인지 */
export function keyUsesFlats(tonic, mode) {
  const majTonic = mode === 'minor' ? (tonic + 3) % 12 : tonic;
  return [5, 10, 3, 8, 1].includes(majTonic); // F, Bb, Eb, Ab, Db
}

export function keyName(tonic, mode) {
  const majTonic = mode === 'minor' ? (tonic + 3) % 12 : tonic;
  const useFlat = [5, 10, 3, 8, 1].includes(majTonic);
  return (useFlat ? NOTE_FLAT : NOTE_SHARP)[tonic] + (mode === 'minor' ? 'm' : '');
}

/**
 * 비트별 화음 추정 (비터비). 반환: 비트마다 화음 이름(null = 없음)
 */
export function estimateChords(chroma, beatsPerBar, downbeat, key) {
  const { mid, bass, energy } = chroma;
  const n = mid.length;
  const useFlat = keyUsesFlats(key.tonic, key.mode);
  // 조에 없는 근음은 흔히 쓰는 이름으로 적는다 (C·G·D·A장조에서 A#보다 Bb, D#보다 Eb)
  const majT = key.mode === 'minor' ? (key.tonic + 3) % 12 : key.tonic;
  const names = useFlat ? NOTE_FLAT : NOTE_SHARP.slice();
  if (!useFlat) {
    if ([0, 7, 2, 9].includes(majT)) names[10] = 'Bb';
    if ([0, 7, 2].includes(majT)) names[3] = 'Eb';
    if ([0, 7].includes(majT)) names[8] = 'Ab';
  }
  const majScale = [0, 2, 4, 5, 7, 9, 11];
  const majTonic = key.mode === 'minor' ? (key.tonic + 3) % 12 : key.tonic;
  // 온음계 화음 가산점
  const diatonic = new Set();
  [[0, 'M'], [2, 'm'], [4, 'm'], [5, 'M'], [7, 'M'], [9, 'm']].forEach(([d, q]) => diatonic.add(((majTonic + d) % 12) + q));
  if (key.mode === 'minor') diatonic.add(((key.tonic + 7) % 12) + 'M'); // 딸림화음(화성단음계)
  const S = 24;
  const emit = new Float32Array(n * S);
  const sortedE = Float32Array.from(energy).sort();
  const eRef = sortedE[Math.floor(sortedE.length * 0.8)] || 1;
  const silent = new Uint8Array(n);
  for (let b = 0; b < n; b++) {
    if (energy[b] < eRef * 0.03) { silent[b] = 1; continue; }
    const c = mid[b], bs = bass[b];
    let cn = 0, bn = 0;
    for (let i = 0; i < 12; i++) { cn += c[i] * c[i]; bn += bs[i]; }
    cn = Math.sqrt(cn) || 1; bn = bn || 1;
    for (let r = 0; r < 12; r++) {
      for (let q = 0; q < 2; q++) {
        const third = (r + (q === 0 ? 4 : 3)) % 12, fifth = (r + 7) % 12;
        const dot = c[r] * 1.0 + c[third] * 0.9 + c[fifth] * 0.8;
        let s = dot / (cn * Math.sqrt(1 + 0.81 + 0.64));
        s += 0.35 * (bs[r] / bn) + 0.1 * (bs[fifth] / bn);
        if (diatonic.has(r + (q === 0 ? 'M' : 'm'))) s += 0.04;
        emit[b * S + r * 2 + q] = s;
      }
    }
  }
  const acc = new Float32Array(n * S), back = new Int8Array(n * S);
  for (let b = 1; b < n; b++) {
    const pos = (((b - downbeat) % beatsPerBar) + beatsPerBar) % beatsPerBar;
    const change = pos === 0 ? 0.035 : beatsPerBar === 4 && pos === 2 ? 0.09 : 0.2;
    let bestPrev = -Infinity, bestPrevS = 0;
    for (let p = 0; p < S; p++) if (acc[(b - 1) * S + p] > bestPrev) { bestPrev = acc[(b - 1) * S + p]; bestPrevS = p; }
    for (let s = 0; s < S; s++) {
      const stay = acc[(b - 1) * S + s];
      const sw = bestPrev - change;
      if (stay >= sw) { acc[b * S + s] = stay + emit[b * S + s]; back[b * S + s] = s; }
      else { acc[b * S + s] = sw + emit[b * S + s]; back[b * S + s] = bestPrevS; }
    }
  }
  const path = new Int8Array(n);
  let st = 0, bv = -Infinity;
  for (let s = 0; s < S; s++) if (acc[(n - 1) * S + s] > bv) { bv = acc[(n - 1) * S + s]; st = s; }
  for (let b = n - 1; b >= 0; b--) { path[b] = st; st = back[b * S + st]; }
  // 구간별 7화음 판정
  const out = new Array(n).fill(null);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && path[j + 1] === path[i]) j++;
    const r = path[i] >> 1, q = path[i] & 1;
    const sum = new Float32Array(12);
    let cnt = 0;
    for (let b = i; b <= j; b++) if (!silent[b]) { for (let k = 0; k < 12; k++) sum[k] += mid[b][k]; cnt++; }
    let label = null;
    if (cnt) {
      const third = (r + (q === 0 ? 4 : 3)) % 12, fifth = (r + 7) % 12;
      const triad = (sum[r] + sum[third] + sum[fifth]) / 3;
      const b7 = sum[(r + 10) % 12], M7 = sum[(r + 11) % 12];
      let ext = '';
      if (q === 0) { if (b7 > triad * 0.85 && b7 > M7 * 1.2) ext = '7'; else if (M7 > triad * 0.85 && M7 > b7 * 1.2) ext = 'maj7'; }
      else if (b7 > triad * 0.85) ext = '7';
      label = names[r] + (q === 1 ? 'm' : '') + ext;
    }
    for (let b = i; b <= j; b++) out[b] = silent[b] ? null : label;
    i = j + 1;
  }
  return out;
}
