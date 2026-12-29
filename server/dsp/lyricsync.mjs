// 가사 기준 맞춤
// 입력한 가사의 음절을 순서대로 모두 음표에 배치한다. 받아쓰기(단어별 시간)는 "이 음절이 대략 언제 불렸는가"의 기준점으로만 쓴다.
// 음절 수보다 음표가 모자라면 긴 음표를 격자에 맞춰 나누고, 음표가 남으면 한 음절을 여러 음으로 부른 것(멜리스마)으로 본다.
import { splitWord, sim } from './lyrics.mjs';

/**
 * 가사 음절마다 불린 시간을 추정한다.
 * @returns {{t:number|null, conf:number}[]}  t=null 이면 받아쓰기에서 찾지 못한 음절
 */
export function unitTimes(units, words) {
  const B = [];
  words.forEach((wd, wi) => {
    const parts = splitWord(wd.word || '');
    parts.forEach((s, k) => B.push({ s, wi, k, n: parts.length }));
  });
  const n = units.length, m = B.length;
  const out = units.map(() => ({ t: null, conf: 0 }));
  if (!n || !m) return { times: out, matched: 0 };
  const GAP = -0.6, W = m + 1;
  const H = new Float32Array((n + 1) * W);
  const T = new Uint8Array((n + 1) * W);
  for (let i = 1; i <= n; i++) { H[i * W] = i * GAP; T[i * W] = 1; }
  for (let j = 1; j <= m; j++) { H[j] = j * GAP; T[j] = 2; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = H[(i - 1) * W + j - 1] + sim(units[i - 1].s, B[j - 1].s);
      const u = H[(i - 1) * W + j] + GAP;
      const l = H[i * W + j - 1] + GAP;
      if (d >= u && d >= l) { H[i * W + j] = d; T[i * W + j] = 0; }
      else if (u >= l) { H[i * W + j] = u; T[i * W + j] = 1; }
      else { H[i * W + j] = l; T[i * W + j] = 2; }
    }
  }
  let i = n, j = m, good = 0;
  while (i > 0 || j > 0) {
    const t = i > 0 && j > 0 ? T[i * W + j] : i > 0 ? 1 : 2;
    if (t === 0) {
      const b = B[j - 1], wd = words[b.wi];
      const sc = sim(units[i - 1].s, b.s);
      const dur = Math.max(0.08, wd.end - wd.start);
      out[i - 1] = { t: wd.start + (dur * b.k) / b.n, conf: sc > 0.4 ? 1 : sc > 0 ? 0.6 : 0.3 };
      if (sc > 0) good++;
      i--; j--;
    } else if (t === 1) i--;
    else j--;
  }
  // 앞뒤가 서로 맞는 기준점만 남긴다: 이웃과 순서가 뒤집히거나 홀로 떨어진 약한 기준점은 버린다
  let last = -Infinity;
  for (let k = 0; k < n; k++) {
    if (out[k].t === null) continue;
    if (out[k].t < last - 0.05) { out[k] = { t: null, conf: 0 }; continue; }
    last = Math.max(last, out[k].t);
  }
  return { times: out, matched: good / Math.max(1, n) };
}

/**
 * @param {{t:number,d:number,p:number}[]} gridNotes  격자 칸 단위 음표
 * @param units parseLyrics 결과
 * @param words 받아쓰기 단어 [{word,start,end}]
 * @param {(tick:number)=>number} o.secOfTick
 * @param {number} o.grid  나눌 수 있는 최소 칸 수
 */
export function syncLyrics(gridNotes, units, words, o) {
  const { secOfTick, grid = 1 } = o;
  let times, matched;
  if (o.times) {
    // 강제 정렬로 구한 음절 시각을 쓴다. 부르지 않은 것으로 판정된 줄(skipped)은 악보에 넣지 않는다.
    const keep = [];
    o.times.forEach((tm, i) => { if (!tm.skipped) keep.push(i); });
    const skippedN = units.length - keep.length;
    units = keep.map((i) => units[i]);
    times = keep.map((i) => o.times[i]);
    matched = o.matched ?? 1;
    o = { ...o, _skipped: skippedN, _orig: keep };
  } else ({ times, matched } = unitTimes(units, words));
  const N = units.length;
  // 후보 자리: 실제 음표 시작(S: 또렷한 시작, L: 이어 부르며 음만 바뀜)과 긴 음표 안의 격자 자리(V: 음표를 나눠야 함)
  const cands = [];
  // (선택) 쉼표 자리도 후보로: 음표가 없는 곳에서 불린 음절은 그 자리에 음표를 새로 만든다
  if (o.restCands) {
    const filled = [];
    gridNotes.forEach((nt, ni) => {
      const prevEnd = ni ? gridNotes[ni - 1].t + gridNotes[ni - 1].d : nt.t - 8 * grid;
      for (let k = Math.max(0, Math.max(prevEnd, nt.t - 8 * grid)); k < nt.t; k += grid) {
        // 가사가 이 근처(0.2초 안)에서 불렸을 때만 후보로 둔다
        const sec = secOfTick(k);
        if (times.some((tm) => tm.t !== null && Math.abs(tm.t - sec) < 0.2)) filled.push({ t: k, d: grid, p: nt.p, made: true });
      }
      filled.push(nt);
    });
    gridNotes = filled;
  }
  gridNotes.forEach((nt, ni) => {
    const prev = gridNotes[ni - 1];
    const strong = !prev || prev.t + prev.d < nt.t || prev.p === nt.p;
    cands.push({ tick: nt.t, ni, kind: nt.made ? 'R' : strong ? 'S' : 'L', sec: secOfTick(nt.t) });
    for (let k = nt.t + grid; k < nt.t + nt.d; k += grid) cands.push({ tick: k, ni, kind: 'V', sec: secOfTick(k) });
  });
  const M = cands.length;
  const res = { notes: gridNotes.map((x) => ({ ...x })), matched, placed: 0, dropped: 0, skipped: o._skipped || 0, anchored: 0, meanAbsDt: 0, within: 0 };
  if (!N || !M) return res;
  // 기준점이 없는 음절이 놓일 수 있는 시간 범위(앞뒤 기준점 사이)
  const lo = new Float64Array(N), hi = new Float64Array(N);
  let lastT = -Infinity;
  for (let i = 0; i < N; i++) { if (times[i].t !== null) lastT = times[i].t; lo[i] = lastT; }
  let nextT = Infinity;
  for (let i = N - 1; i >= 0; i--) { if (times[i].t !== null) nextT = times[i].t; hi[i] = nextT; }
  const USE = { S: 0, L: 0.03, V: 0.22, R: 0.35, ...(o.use || {}) }, SKIP = { S: 0.1, L: 0.02, V: 0, R: 0 }, DROP = 0.8, TOL = o.tol ?? 0.07;
  const TW = o.timeWeight ?? 1; // 부른 시각에서 벗어나는 값의 무게 (클수록 시각을 우선하고, 필요하면 음표를 나눈다)
  const assign = (i, j) => {
    const c = cands[j];
    let cost = USE[c.kind] + (c.kind === 'V' && (c.tick / grid) % 2 === 1 ? (o.oddSplit ?? 0.1) : 0);
    const tm = times[i];
    if (tm.t !== null) {
      const dt = Math.abs(c.sec - tm.t);
      cost += TW * tm.conf * Math.max(0, dt - TOL) + (dt > 1.5 ? (dt - 1.5) * 3 : 0);
    } else {
      if (c.sec < lo[i] - 0.3) cost += (lo[i] - 0.3 - c.sec) * 2;
      if (c.sec > hi[i] + 0.3) cost += (c.sec - hi[i] - 0.3) * 2;
    }
    return cost;
  };
  const W = M + 1;
  const F = new Float32Array((N + 1) * W);
  const TB = new Uint8Array((N + 1) * W); // 0: 배치, 1: 후보 건너뜀, 2: 음절 버림
  for (let j = 1; j <= M; j++) { F[j] = 0; TB[j] = 1; } // 가사 시작 전의 음표는 벌점 없이 건너뛴다
  for (let i = 1; i <= N; i++) { F[i * W] = F[(i - 1) * W] + DROP; TB[i * W] = 2; }
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const a = F[(i - 1) * W + j - 1] + assign(i - 1, j - 1);
      const s = F[i * W + j - 1] + (i === N ? 0 : SKIP[cands[j - 1].kind]);
      const d = F[(i - 1) * W + j] + DROP;
      if (a <= s && a <= d) { F[i * W + j] = a; TB[i * W + j] = 0; }
      else if (s <= d) { F[i * W + j] = s; TB[i * W + j] = 1; }
      else { F[i * W + j] = d; TB[i * W + j] = 2; }
    }
  }
  const unitAt = new Int32Array(M).fill(-1);
  const droppedUnits = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const t = i > 0 && j > 0 ? TB[i * W + j] : i > 0 ? 2 : 1;
    if (t === 0) { unitAt[j - 1] = i - 1; i--; j--; }
    else if (t === 1) j--;
    else { res.dropped++; droppedUnits.push(i - 1); i--; }
  }
  // 자리를 얻지 못한 음절(너무 빨리 불러 칸이 모자란 경우): 버리지 않고 바로 앞 음절의 음표에 함께 적는다(없으면 바로 뒤 음절)
  const extra = new Map(); // 음절 번호 → { before:[], after:[] }
  if (o.mergeDropped && droppedUnits.length) {
    const placedSorted = []; for (let q = 0; q < M; q++) if (unitAt[q] >= 0) placedSorted.push(unitAt[q]);
    placedSorted.sort((a, b) => a - b);
    for (const u of droppedUnits.sort((a, b) => a - b)) {
      let prev = -1, next = -1;
      for (const p of placedSorted) { if (p < u) prev = p; else if (p > u) { next = p; break; } }
      const sameLine = (p) => p >= 0 && units[p].line === units[u].line;
      const host = sameLine(prev) ? prev : sameLine(next) ? next : prev >= 0 ? prev : next;
      if (host < 0) continue;
      if (!extra.has(host)) extra.set(host, { before: [], after: [] });
      (host < u ? extra.get(host).after : extra.get(host).before).push(u);
      res.merged = (res.merged || 0) + 1;
    }
  }
  // 음표에 반영 (V 자리에 배치된 음절은 음표를 나눈다)
  const out = [];
  let pendingSec = null;
  const secOfUnit = new Map();
  const placedSet = new Set(); for (let q = 0; q < M; q++) if (unitAt[q] >= 0) placedSet.add(unitAt[q]);
  for (let q = 0; q < N; q++) { if (units[q].sec) pendingSec = units[q].sec; if (pendingSec && placedSet.has(q)) { secOfUnit.set(q, pendingSec); pendingSec = null; } }
  let sumDt = 0, nDt = 0, within = 0;
  let cj = 0;
  gridNotes.forEach((nt, ni) => {
    const pieces = [];
    while (cj < M && cands[cj].ni === ni) {
      const c = cands[cj], u = unitAt[cj];
      if (c.kind !== 'V' || u >= 0) pieces.push({ tick: c.tick, u });
      cj++;
    }
    if (nt.made && !pieces.some((pc) => pc.u >= 0)) return;
    pieces.forEach((pc, k) => {
      const end = k + 1 < pieces.length ? pieces[k + 1].tick : nt.t + nt.d;
      const o2 = { t: pc.tick, d: end - pc.tick, p: nt.p };
      if (pc.u >= 0) {
        const unit = units[pc.u];
        o2.l = unit.s;
        o2.ui = o._orig ? o._orig[pc.u] : pc.u;
        const ex = extra.get(pc.u);
        if (ex) { o2.l = ex.before.map((q) => units[q].s).join('') + unit.s + ex.after.map((q) => units[q].s).join(''); o2.um = [...ex.before, ...ex.after].map((q) => (o._orig ? o._orig[q] : q)); }
        if (!unit.last && /^[A-Za-z\u00C0-\u024F']/.test(unit.s)) o2.h = true;
        if (secOfUnit.has(pc.u)) o2.sec = secOfUnit.get(pc.u);
        res.placed++;
        const tm = times[pc.u];
        if (tm.t !== null) { const dt = Math.abs(secOfTick(pc.tick) - tm.t); sumDt += dt; nDt++; if (dt <= 0.15) within++; }
      }
      out.push(o2);
    });
  });
  res.notes = out;
  res.anchored = nDt;
  res.meanAbsDt = nDt ? sumDt / nDt : 0;
  res.within = nDt ? within / nDt : 0;
  return res;
}
