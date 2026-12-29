// 리듬 느낌 판별: 박 안에서 소리가 시작하는 자리를 모아 보면 곡의 느낌이 드러난다.
//   고른 8분·16분 → 박의 1/2 (그리고 1/4, 3/4) 자리
//   스윙·셔플     → 엇박이 박의 2/3쯤으로 늦는다 (1/2 자리는 비어 있다)
//   16분 스윙     → 1/2 자리는 그대로이고, 16분 엇박이 0.31·0.81쯤으로 늦는다
//   3분할(왈츠·6/8) → 박의 1/3, 2/3 자리에 모두 소리가 있다

/** 박 안 위치별 소리 시작 세기 (NB칸, 합 = 1) */
export function beatPhaseHist(env, fps, beats, NB = 24) {
  const hist = new Float64Array(NB);
  for (let b = 0; b + 1 < beats.length; b++) {
    const a = beats[b], d = beats[b + 1] - a;
    // 칸 가운데 한 점만 보면 짧은 소리를 놓친다: 박 안의 모든 프레임을 제 칸에 더한다(칸마다 프레임 수가 달라 평균을 쓴다)
    const f0 = Math.round(a * fps), f1 = Math.round((a + d) * fps);
    if (f1 <= f0) continue;
    const acc = new Float64Array(NB), cnt = new Uint16Array(NB);
    for (let f = Math.max(0, f0); f < f1 && f < env.length; f++) { const k = Math.min(NB - 1, Math.floor(((f - f0 + 0.5) / (f1 - f0)) * NB)); acc[k] += env[f]; cnt[k]++; }
    for (let k = 0; k < NB; k++) if (cnt[k]) hist[k] += acc[k] / cnt[k];
  }
  let tot = 0; for (const v of hist) tot += v;
  if (tot > 0) for (let k = 0; k < NB; k++) hist[k] /= tot;
  return hist;
}

/**
 * @returns {{feel:'straight'|'swing8'|'swing16'|'triple', ratio:number, f:object}}
 *   ratio: 스윙일 때 한 쌍 가운데 앞 음이 차지하는 비율(0.5~0.75)
 */
export function classifyFeel(H) {
  // 24칸 기준의 칸 번호 (칸 k = 박의 k/24 ~ (k+1)/24)
  const NB = H.length, q = NB / 24;
  const sum = (a, b) => { let s = 0; for (let k = Math.round(a * q); k < Math.round((b + 1) * q); k++) s += H[k]; return s; };
  const centroid = (a, b) => { let s = 0, w = 0; for (let k = Math.round(a * q); k < Math.round((b + 1) * q); k++) { s += H[k] * ((k + 0.5) / NB); w += H[k]; } return w ? s / w : (a + b + 1) / 48; };
  const f = {
    half: sum(11, 12),            // 1/2
    third: sum(7, 8),             // 1/3
    third2: sum(14, 16),          // 2/3 (스윙 엇박)
    q1: sum(5, 6), q3: sum(17, 18),   // 고른 16분
    s1: sum(7, 8), s3: sum(19, 20),   // 늦은 16분
  };
  for (const k in f) f[k] = +f[k].toFixed(3);
  if (f.third >= 0.09 && f.third2 >= 0.12 && f.half < 0.6 * Math.min(f.third, f.third2)) return { feel: 'triple', ratio: 2 / 3, f };
  if (f.third2 >= 0.18 && f.half < 0.5 * f.third2) return { feel: 'swing8', ratio: Math.max(0.56, Math.min(0.72, centroid(13, 17))), f };
  if (f.half >= 0.12 && f.s1 + f.s3 >= 0.1 && f.s1 > 2 * f.q1 && f.s3 > 2 * f.q3) {
    const r = (centroid(6, 9) * 2 + (centroid(18, 21) - 0.5) * 2) / 2;
    return { feel: 'swing16', ratio: Math.max(0.56, Math.min(0.72, r)), f };
  }
  return { feel: 'straight', ratio: 0.5, f };
}

/** 박마다의 저음(킥·베이스) 세기가 한 박 걸러 되풀이되는가. 6/8(강–약 두 박)과 한 마디가 한 박으로 들리는 빠른 3/4을 가르는 데 쓴다 */
export function beatAlternation(low, fps, beats) {
  const st = beats.map((t) => { const f = Math.round(t * fps); let m = 0; for (let q = f - 3; q <= f + 3; q++) if (q >= 0 && q < low.length && low[q] > m) m = low[q]; return m; });
  let mean = 0; for (const v of st) mean += v; mean /= st.length || 1;
  let vr = 0; for (const v of st) vr += (v - mean) ** 2; vr = vr / (st.length || 1) || 1;
  const ac = (lag) => { let s = 0, n = 0; for (let i = 0; i + lag < st.length; i++) { s += (st[i] - mean) * (st[i + lag] - mean); n++; } return n ? s / n / vr : 0; };
  return { ac1: +ac(1).toFixed(3), ac2: +ac(2).toFixed(3), ac3: +ac(3).toFixed(3) };
}

/** 박 사이를 n등분해 박을 늘린다 */
export function subdivideBeats(beats, n) {
  const out = [];
  for (let i = 0; i + 1 < beats.length; i++) for (let k = 0; k < n; k++) out.push(beats[i] + ((beats[i + 1] - beats[i]) * k) / n);
  out.push(beats[beats.length - 1]);
  return out;
}
