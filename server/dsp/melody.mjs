// 음높이 곡선 → 음표(시작·끝·음높이) 분할

function median(arr) {
  if (!arr.length) return NaN;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * @param {{hopSec:number, midi:Float32Array, rms:Float32Array}} track
 * @returns {{notes: {on:number, off:number, p:number}[], tuning:number}}
 */
export function segmentNotes(track, opts = {}) {
  const { hopSec, rms } = track;
  const n = track.midi.length;
  const minDur = opts.minDur ?? 0.07;
  // 1) 중앙값 필터
  const m = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(track.midi[i])) continue;
    const w = [];
    for (let k = -2; k <= 2; k++) { const v = track.midi[i + k]; if (v === v) w.push(v); }
    m[i] = median(w);
  }
  // 2) 조율 편차(반음의 소수 부분)를 원형 평균으로 추정
  let sx = 0, sy = 0, cnt = 0;
  for (let i = 0; i < n; i++) if (m[i] === m[i]) { const a = 2 * Math.PI * (m[i] - Math.round(m[i])); sx += Math.cos(a); sy += Math.sin(a); cnt++; }
  const tuning = cnt ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;
  for (let i = 0; i < n; i++) if (m[i] === m[i]) m[i] -= tuning;
  // 3) 짧은 무성 구간 메우기
  for (let i = 1; i < n - 1; i++) {
    if (m[i] === m[i]) continue;
    let j = i;
    while (j < n && m[j] !== m[j]) j++;
    if (j < n && m[i - 1] === m[i - 1] && j - i <= 3 && Math.abs(m[j] - m[i - 1]) < 0.8) {
      for (let k = i; k < j; k++) m[k] = m[i - 1] + ((m[j] - m[i - 1]) * (k - i + 1)) / (j - i + 1);
    }
    i = j;
  }
  // 4) 안정 구간 단위로 분할
  let segs = [];
  let i = 0;
  while (i < n) {
    if (m[i] !== m[i]) { i++; continue; }
    let j = i;
    while (j < n && m[j] === m[j]) j++;
    // 구간 [i, j)
    // 같은 방향으로 60ms 넘게 벗어나야 새 음으로 본다 (비브라토는 위아래로 오가므로 걸러진다)
    let start = i, dev = 0, devSign = 0;
    let hist = [m[i]];
    let center = m[i];
    const NEED = opts.devFrames ?? 6;
    for (let k = i + 1; k < j; k++) {
      const diff = m[k] - center;
      if (Math.abs(diff) > 0.62) {
        const sg = diff > 0 ? 1 : -1;
        if (sg === devSign) dev++; else { dev = 1; devSign = sg; }
        if (dev >= NEED) {
          const cut = k - NEED + 1;
          const lvl = [];
          for (let q = cut; q <= k; q++) lvl.push(m[q]);
          if (Math.abs(median(lvl) - center) > 0.75) {
            if (cut > start) segs.push([start, cut]);
            start = cut; hist = lvl.slice(); center = median(hist);
          }
          dev = 0; devSign = 0;
        }
      } else {
        dev = 0; devSign = 0; hist.push(m[k]);
        if (hist.length > 40) hist.shift();
        center = median(hist);
      }
    }
    if (j > start) segs.push([start, j]);
    i = j;
  }
  const pitchOf = (a, b) => {
    const len = b - a, cut = len >= 8 ? Math.floor(len * 0.2) : 0;
    const vals = [];
    for (let k = a + cut; k < b - cut; k++) vals.push(m[k]);
    return median(vals);
  };
  let notes = segs.map(([a, b]) => ({ a, b, p: pitchOf(a, b) }));
  // 5) 너무 짧은 음(꾸밈·미끄러짐)을 이웃에 합친다
  const minFrames = Math.max(2, Math.round(minDur / hopSec));
  let changed = true;
  while (changed) {
    changed = false;
    for (let k = 0; k < notes.length; k++) {
      const nt = notes[k];
      if (nt.b - nt.a >= minFrames) continue;
      const next = notes[k + 1], prev = notes[k - 1];
      if (next && next.a - nt.b <= 2) { next.a = nt.a; notes.splice(k, 1); changed = true; break; }
      if (prev && nt.a - prev.b <= 2) { prev.b = nt.b; notes.splice(k, 1); changed = true; break; }
      if (nt.b - nt.a < Math.max(2, Math.round(0.05 / hopSec))) { notes.splice(k, 1); changed = true; break; }
    }
  }
  for (const nt of notes) nt.p = pitchOf(nt.a, nt.b);
  // 6) 같은 음높이로 붙어 있는 조각 합치기 (비브라토로 잘린 경우)
  const dB = new Float32Array(n);
  for (let k = 0; k < n; k++) dB[k] = 20 * Math.log10(Math.max(1e-6, rms[k] || 0));
  const merged = [];
  for (const nt of notes) {
    const prev = merged[merged.length - 1];
    if (prev && nt.a - prev.b <= 1 && Math.round(prev.p) === Math.round(nt.p)) {
      prev.b = nt.b; prev.p = pitchOf(prev.a, prev.b);
    } else merged.push({ ...nt });
  }
  notes = merged;
  // 7) 긴 음 안의 세기 골짜기에서 나누기 (같은 음 반복)
  const out = [];
  const edge = Math.round(0.08 / hopSec);
  for (const nt of notes) {
    const cuts = [];
    if (nt.b - nt.a >= Math.round(0.26 / hopSec)) {
      let lastCut = nt.a;
      for (let k = nt.a + edge; k < nt.b - edge; k++) {
        if (dB[k] > dB[k - 1] || dB[k] > dB[k + 1]) continue;
        let lmax = -200, rmax = -200;
        for (let q = Math.max(lastCut, k - 30); q < k; q++) if (dB[q] > lmax) lmax = dB[q];
        for (let q = k + 1; q < Math.min(nt.b, k + 30); q++) if (dB[q] > rmax) rmax = dB[q];
        if (lmax - dB[k] >= (opts.dipDb ?? 7) && rmax - dB[k] >= (opts.dipDb ?? 7) && k - lastCut >= edge) { cuts.push(k); lastCut = k; k += edge; }
      }
    }
    let a = nt.a;
    for (const c of cuts) { out.push({ a, b: c, p: nt.p }); a = c; }
    out.push({ a, b: nt.b, p: nt.p });
  }
  return {
    tuning,
    notes: out.map((nt) => ({ on: nt.a * hopSec, off: nt.b * hopSec, p: nt.p })),
  };
}

/** 음높이를 반음 단위로 반올림 */
export function roundPitches(notes) {
  for (const nt of notes) { nt.pf = nt.p; nt.p = Math.round(nt.p); }
  return notes;
}

/**
 * 옥타브 오류 보정: 앞뒤 음들의 중앙값에서 9반음 넘게 떨어진 짧은 음은
 * 한 옥타브 옮겼을 때 흐름에 맞으면 옮긴다. (목소리 갈라짐 때문에 한 옥타브 낮게 잡히는 경우)
 */
export function fixOctaves(notes) {
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < notes.length; k++) {
      const n = notes[k];
      const ctx = [];
      for (let j = k - 4; j <= k + 4; j++) {
        if (j === k || !notes[j]) continue;
        if (Math.abs(notes[j].on - n.on) < 5) ctx.push(notes[j].p);
      }
      if (ctx.length < 3) continue;
      const med = median(ctx);
      const thr = n.off - n.on < 0.35 ? 9 : 14;
      if (Math.abs(n.p - med) >= thr) {
        // 한 옥타브 또는 두 옥타브 옮겨 본다 (낮은 배음을 잘못 잡으면 두 옥타브까지 내려간다)
        const dir = n.p < med ? 1 : -1;
        let cand = n.p + 12 * dir;
        if (Math.abs(n.p + 24 * dir - med) < Math.abs(cand - med)) cand = n.p + 24 * dir;
        if (Math.abs(cand - med) <= 7) { n.p = cand; if (n.pf !== undefined) n.pf += cand - Math.round(n.pf); }
      }
    }
  }
  return notes;
}

/** 붙어 있는 같은 음 합치기 */
export function mergeSame(notes) {
  const out = [];
  for (const n of notes) {
    const prev = out[out.length - 1];
    if (prev && prev.p === n.p && n.on - prev.off < 0.03 && !n.l) prev.off = n.off;
    else out.push(n);
  }
  return out;
}

/**
 * 꾸밈음 정리: 음을 밀어 올리며 시작할 때 생기는 아주 짧은 이웃 음(주로 조에 없는 반음)과
 * 프레이즈 끝에서 흘러내리는 짧은 음을 본음에 합친다.
 * @param {number[]} scale 조에 속한 음(0~11) 목록
 */
export function mergeOrnaments(notes, scale) {
  const inKey = (p) => scale.includes(((p % 12) + 12) % 12);
  const out = [];
  for (let k = 0; k < notes.length; k++) {
    const a = notes[k], b = notes[k + 1];
    const dur = a.off - a.on;
    const prev = out[out.length - 1];
    // 시작부 밀어 올림/내림: 짧은 음 + 바로 이어지는 1~2반음 차이의 음
    if (b && b.on - a.off < 0.03 && Math.abs(a.p - b.p) <= 2 && a.p !== b.p && b.off - b.on > dur) {
      if (dur < 0.1 || (dur < 0.16 && !inKey(a.p)) || (dur < 0.22 && !inKey(a.p) && inKey(b.p) && Math.abs(a.p - b.p) === 1)) { b.on = a.on; continue; }
    }
    // 끝부분 흘러내림: 앞 음에 바로 붙은 짧은 음, 뒤에는 쉼
    if (prev && a.on - prev.off < 0.03 && Math.abs(a.p - prev.p) <= 2 && a.p !== prev.p && (!b || b.on - a.off > 0.12)) {
      if (dur < 0.1 || (dur < 0.16 && !inKey(a.p))) { prev.off = a.off; continue; }
    }
    out.push(a);
  }
  return out;
}

/**
 * 조에 없는 짧은 음은 대개 음정이 살짝 흔들린 것이므로, 실제 측정 음높이에 더 가까운 조 안의 이웃 음으로 옮긴다.
 * 길게 끄는 음(0.3초 이상)은 일부러 낸 반음일 수 있어 그대로 둔다.
 */
export function snapToKey(notes, scale) {
  const inKey = (p) => scale.includes(((p % 12) + 12) % 12);
  for (let k = 0; k < notes.length; k++) {
    const n = notes[k];
    if (inKey(n.p) || n.off - n.on >= 0.3) continue;
    const pf = n.pf ?? n.p;
    const cands = [n.p - 1, n.p + 1].filter(inKey);
    if (!cands.length) continue;
    const prev = notes[k - 1], next = notes[k + 1];
    let best = null, bs = Infinity;
    for (const c of cands) {
      let cost = Math.abs(c - pf);
      if ((prev && prev.p === c) || (next && next.p === c)) cost -= 0.15;
      if (cost < bs) { bs = cost; best = c; }
    }
    if (best !== null && Math.abs(best - pf) <= 1.2) n.p = best;
  }
  return notes;
}
