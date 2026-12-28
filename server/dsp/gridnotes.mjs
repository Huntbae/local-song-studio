// 격자 기반 음표 결정
// 박자 격자(16분음표 칸)마다 "어느 음을 적어야 실제 노래와 가장 많이 겹치는가"를 전체 곡에 대해 한꺼번에 푼다(비터비).
// 음을 먼저 자르고 나중에 격자에 맞추는 방식보다 노래와 악보가 어긋나는 구간이 훨씬 적다.

/** 정박 우선을 끄고 들리는 그대로 적는 설정 */
export const FINE = { odd: 0.1, off: 0, push: 1, restIn: 0.5, oddSplit: 0 };

/** 조율 편차(반음의 소수 부분, -0.5~0.5) */
export function tuningOf(track) {
  let sx = 0, sy = 0;
  const m = track.midi;
  for (let i = 0; i < m.length; i++) if (m[i] === m[i]) { const a = 2 * Math.PI * (m[i] - Math.round(m[i])); sx += Math.cos(a); sy += Math.sin(a); }
  return sx || sy ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
}

/**
 * @param {{hopSec:number, midi:Float32Array}} track
 * @param {object} o
 * @param {(tick:number)=>number} o.secOfTick  격자 칸 경계의 시간(초)
 * @param {number} o.nTicks
 * @param {number} [o.tuning]
 * @param {number[]} [o.scale]     조에 속한 음(0~11). 있으면 조 안의 음을 살짝 우대
 * @param {number} [o.grid]        1 = 16분 단위, 2 = 8분 단위로만 음이 바뀜
 * @param {number} [o.tpb]         한 박의 칸 수(정박 자리를 알기 위해)
 * @param {number} [o.odd] [o.off] [o.push] [o.restIn]  정박 우선 정도. FINE(들리는 그대로)을 넘기면 예전처럼 16분 자리도 자유롭게 쓴다
 * @returns {{t:number,d:number,p:number}[]}  칸 단위 음표
 */
export function decodeGrid(track, o) {
  const { hopSec, midi } = track;
  const N = o.nTicks, tune = o.tuning || 0, grid = o.grid || 1;
  const inKey = o.scale ? (p) => o.scale.includes(((p % 12) + 12) % 12) : () => true;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < midi.length; i++) if (midi[i] === midi[i]) { const v = midi[i] - tune; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return [];
  const pMin = Math.max(24, Math.round(lo) - 1), pMax = Math.min(96, Math.round(hi) + 1);
  const P = pMax - pMin + 1, S = P + 1, REST = P;
  // 칸마다 프레임 범위
  const fa = new Int32Array(N + 1);
  for (let k = 0; k <= N; k++) fa[k] = Math.max(0, Math.min(midi.length, Math.round(o.secOfTick(k) / hopSec)));
  let nfSum = 0; for (let k = 0; k < N; k++) nfSum += fa[k + 1] - fa[k];
  const nf = Math.max(1, nfSum / Math.max(1, N)); // 칸당 평균 프레임 수
  const C_UNV = o.unvoicedCost ?? 0.45, C_REST = o.restVoicedCost ?? 1.2, CAP = 2.5, DEAD = 0.25, KEYB = o.keyBias ?? 0.25;
  const L_CHANGE = (o.change ?? 0.28) * nf, L_ODD = (o.odd ?? 0.8) * Math.min(nf, 0.125 / hopSec), L_REST = (o.rest ?? 0.12) * nf, L_LEAP = 0.06 * nf;
  // 정박 우선: 박의 머리(정박)에서 음이 바뀌는 것은 그대로 두고, 8분 엇박과 16분 자리에서 바뀌는 것은 값을 더 치르게 한다.
  // 노래가 분명히 그 자리에서 바뀔 때(엇박·당김음)만 그 자리에 음표가 생긴다.
  // (값은 시간 기준으로 매긴다: 느린 곡은 16분음표 한 칸이 길어서 16분 자리가 실제 리듬인 경우가 많으므로, 칸 길이에 비례해 키우지 않는다)
  const TPB = o.tpb || 4, L_OFF = (o.off ?? 0.1) * Math.min(nf, 0.125 / hopSec);
  // 16분 자리 가운데 박 바로 앞(당김음)은 실제로 자주 쓰이므로 덜 치르게 한다(o.push = 그 비율).
  const PUSH = o.push ?? 0.5, END = o.endOdd ?? 0, RESTIN = o.restIn ?? 1;
  const posCost = (k) => (k % 2 === 1 ? ((k + 1) % TPB === 0 ? PUSH * L_ODD : L_ODD) : k % TPB === 0 ? 0 : L_OFF);
  const E = new Float32Array(N * S);
  for (let k = 0; k < N; k++) {
    const a = fa[k], b = fa[k + 1];
    let voiced = 0;
    for (let i = a; i < b; i++) {
      const v = midi[i];
      if (v !== v) { for (let s = 0; s < P; s++) E[k * S + s] += C_UNV; continue; }
      voiced++;
      const x = v - tune;
      for (let s = 0; s < P; s++) {
        const d = Math.abs(x - (pMin + s));
        E[k * S + s] += Math.min(CAP, Math.max(0, d - DEAD));
      }
    }
    // 소리가 아예 없는 칸(곡 시작 전·끝난 뒤)은 쉼표로 둔다
    if (b <= a) for (let s = 0; s < P; s++) E[k * S + s] = C_UNV * nf;
    for (let s = 0; s < P; s++) if (!inKey(pMin + s)) E[k * S + s] += KEYB * voiced;
    E[k * S + REST] = C_REST * voiced;
  }
  // 비터비
  const acc = new Float32Array(S), nxt = new Float32Array(S);
  const back = new Int16Array(N * S);
  for (let s = 0; s < S; s++) acc[s] = E[s];
  for (let k = 1; k < N; k++) {
    const odd = k % 2 === 1;
    const canChange = grid === 1 || !odd;
    // 가장 싼 이전 상태(음/쉼표) 미리 구하기
    let bestP = Infinity, bestPi = 0;
    for (let s = 0; s < P; s++) if (acc[s] < bestP) { bestP = acc[s]; bestPi = s; }
    for (let s = 0; s < S; s++) {
      let best = acc[s], bi = s; // 그대로 유지
      if (canChange) {
        if (s === REST) {
          const c = bestP + L_REST + (odd ? END * L_ODD : 0);
          if (c < best) { best = c; bi = bestPi; }
        } else {
          const cR = acc[REST] + L_REST + RESTIN * posCost(k);
          if (cR < best) { best = cR; bi = REST; }
          const base = L_CHANGE + posCost(k);
          for (let q = 0; q < P; q++) {
            if (q === s) continue;
            const c = acc[q] + base + (Math.abs(q - s) > 7 ? L_LEAP : 0);
            if (c < best) { best = c; bi = q; }
          }
        }
      }
      nxt[s] = best + E[k * S + s];
      back[k * S + s] = bi;
    }
    acc.set(nxt);
  }
  let st = 0, bestEnd = Infinity;
  for (let s = 0; s < S; s++) if (acc[s] < bestEnd) { bestEnd = acc[s]; st = s; }
  const path = new Int16Array(N);
  for (let k = N - 1; k >= 0; k--) { path[k] = st; st = back[k * S + st]; }
  const notes = [];
  for (let k = 0; k < N; k++) {
    if (path[k] === REST) continue;
    const p = pMin + path[k];
    const prev = notes[notes.length - 1];
    if (prev && prev.p === p && prev.t + prev.d === k) prev.d++;
    else notes.push({ t: k, d: 1, p });
  }
  return splitArticulations(notes, track, fa, grid, o.oddSplit ?? 0.35);
}

/** 같은 음이 이어지는 구간 안에서 소리가 끊겼다 다시 시작하는 곳(새 음절)을 찾아 음표를 나눈다 */
function splitArticulations(notes, track, fa, grid, oddBias = 0) {
  const { midi, hopSec } = track;
  const minGap = Math.max(2, Math.round(0.03 / hopSec)), minAfter = Math.max(3, Math.round(0.06 / hopSec));
  const out = [];
  for (const n of notes) {
    const cuts = [];
    const a = fa[n.t], b = fa[n.t + n.d];
    let i = a;
    // 첫 유성 프레임까지 건너뜀
    while (i < b && midi[i] !== midi[i]) i++;
    while (i < b) {
      while (i < b && midi[i] === midi[i]) i++;
      let g = i;
      while (g < b && midi[g] !== midi[g]) g++;
      if (g >= b) break;
      let v = g;
      while (v < b && midi[v] === midi[v]) v++;
      if (g - i >= minGap && v - g >= minAfter) {
        // 다시 시작하는 시점에 가장 가까운 칸 경계
        let bk = -1, bd = Infinity;
        for (let k = n.t + grid; k < n.t + n.d; k += grid) { if (k % grid) continue; const d = Math.abs(fa[k] - g) + (k % 2 === 1 ? oddBias * (fa[k] - fa[k - 1]) : 0); if (d < bd) { bd = d; bk = k; } }
        if (bk > 0 && bd <= (fa[n.t + 1] - fa[n.t]) * 0.75 * grid && !cuts.includes(bk)) cuts.push(bk);
      }
      i = g;
    }
    cuts.sort((x, y) => x - y);
    let t = n.t;
    for (const c of cuts) { out.push({ t, d: c - t, p: n.p }); t = c; }
    out.push({ t, d: n.t + n.d - t, p: n.p });
  }
  return out;
}
