// 가사 분해와, 받아쓰기(시간 정보)와의 정렬

const isHangul = (ch) => ch >= '\uAC00' && ch <= '\uD7A3';
const isCJK = (ch) => /[\u3040-\u30ff\u3400-\u9fff]/.test(ch);

function splitLatin(word) {
  const w = word;
  if (w.length <= 3) return [w];
  const parts = w.match(/[^aeiouyAEIOUY]*[aeiouyAEIOUY]+(?:[^aeiouyAEIOUY]*$|[^aeiouyAEIOUY](?=[^aeiouyAEIOUY]))?/g);
  if (!parts || !parts.length) return [w];
  let res = parts.slice();
  const joined = res.join('');
  if (joined.length < w.length) res[res.length - 1] += w.slice(joined.length);
  // 끝의 묵음 e 처리 (love → 한 음절)
  if (res.length > 1) {
    const last = res[res.length - 1];
    if (/^[^aeiouy]*e$/i.test(last) && !/[^aeiouy]le$/i.test(w)) { res[res.length - 2] += last; res.pop(); }
    else if (/^[^aeiouy]*e[sd]$/i.test(last) && !/[td]ed$/i.test(w) && !/(ss|sh|ch|x|z)es$/i.test(w)) { res[res.length - 2] += last; res.pop(); }
  }
  return res;
}

/** 한 단어를 노래 음절 단위로 나눈다 */
export function splitWord(word) {
  const units = [];
  let latin = '';
  const flush = () => { if (latin) { for (const p of splitLatin(latin)) units.push(p); latin = ''; } };
  for (const ch of word) {
    if (isHangul(ch) || isCJK(ch)) { flush(); units.push(ch); }
    else if (/[\p{L}\p{N}']/u.test(ch)) latin += ch;
    else flush();
  }
  flush();
  return units;
}

/**
 * 가사 글 → 음절 단위 목록
 * @returns {{s:string, w:number, line:number, last:boolean, sec?:string}[]}
 */
export function parseLyrics(text) {
  const units = [];
  let w = 0, pendingSec = null, lineNo = 0;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    const tag = /^\[(.+?)\]\s*$/.exec(line);
    if (tag) { pendingSec = tag[1].trim(); continue; }
    line = line.replace(/\[[^\]]*\]/g, ' ');
    for (const word of line.split(/\s+/)) {
      const parts = splitWord(word);
      if (!parts.length) continue;
      parts.forEach((s, i) => {
        const u = { s, w, line: lineNo, last: i === parts.length - 1 };
        if (pendingSec) { u.sec = pendingSec; pendingSec = null; }
        units.push(u);
      });
      w++;
    }
    lineNo++;
  }
  return units;
}

export function detectLanguage(text) {
  let ko = 0, la = 0, ja = 0, zh = 0;
  for (const ch of String(text || '').replace(/\[[^\]]*\]/g, '')) {
    if (isHangul(ch)) ko++;
    else if (/[\u3040-\u30ff]/.test(ch)) ja++;
    else if (/[\u3400-\u9fff]/.test(ch)) zh++;
    else if (/[a-zA-Z]/.test(ch)) la++;
  }
  const total = ko + ja + zh + la / 3;
  if (!total) return null;
  if (ko / total > 0.75) return 'ko';
  if (ja > 0 && (ja + zh) / total > 0.75) return 'ja';
  if (zh / total > 0.75) return 'zh';
  if (la / 3 / total > 0.85) return 'en';
  return null; // 섞여 있으면 자동 감지
}

export function sim(a, b) {
  if (a === b) return 2;
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x === y) return 2;
  if (isHangul(a) && isHangul(b)) {
    const ca = a.charCodeAt(0) - 0xac00, cb = b.charCodeAt(0) - 0xac00;
    const ia = Math.floor(ca / 588), ib = Math.floor(cb / 588);
    const ma = Math.floor((ca % 588) / 28), mb = Math.floor((cb % 588) / 28);
    const fa = ca % 28, fb = cb % 28;
    if (ia === ib && ma === mb) return 1.3;
    if (ma === mb && fa === fb) return 1.0;
    if (ma === mb) return 0.5;
    if (ia === ib) return 0.1;
    return -0.9;
  }
  if (x.length >= 2 && y.length >= 2 && x.slice(0, 2) === y.slice(0, 2)) return 0.9;
  if (x[0] === y[0]) return 0.1;
  return -0.9;
}

/**
 * 가사 단위와 받아쓰기 단어를 맞춘다.
 * @param units parseLyrics 결과 (비어 있으면 받아쓰기 글자를 그대로 가사로 쓴다)
 * @param words [{word,start,end}]
 * @returns {{start:number,end:number,units:{s:string,last:boolean,sec?:string}[]}[]} 받아쓰기 단어별 묶음
 */
export function alignLyrics(units, words) {
  const B = [];
  words.forEach((wd, wi) => {
    const parts = splitWord(wd.word || '');
    parts.forEach((s, k) => B.push({ s, wi, last: k === parts.length - 1 }));
  });
  const groups = words.map((wd) => ({ start: wd.start, end: wd.end, units: [] }));
  if (!units.length) {
    for (const b of B) groups[b.wi].units.push({ s: b.s, last: b.last });
    return { groups, matched: 1 };
  }
  const n = units.length, m = B.length;
  if (!m) return { groups, matched: 0 };
  const GAP = -0.6;
  const H = new Float32Array((n + 1) * (m + 1));
  const T = new Uint8Array((n + 1) * (m + 1));
  const W = m + 1;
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
  const pair = new Int32Array(n).fill(-1);
  let i = n, j = m, good = 0;
  while (i > 0 || j > 0) {
    const t = i > 0 && j > 0 ? T[i * W + j] : i > 0 ? 1 : 2;
    if (t === 0) { pair[i - 1] = j - 1; if (sim(units[i - 1].s, B[j - 1].s) > 0) good++; i--; j--; }
    else if (t === 1) i--;
    else j--;
  }
  // 짝 없는 가사 단위: 짧은 구간이면 이웃 단어에 붙인다
  const wordOf = new Int32Array(n).fill(-1);
  for (let k = 0; k < n; k++) if (pair[k] >= 0) wordOf[k] = B[pair[k]].wi;
  let k = 0;
  while (k < n) {
    if (wordOf[k] >= 0) { k++; continue; }
    let e = k;
    while (e < n && wordOf[e] < 0) e++;
    const len = e - k;
    const prevW = k > 0 ? wordOf[k - 1] : -1, nextW = e < n ? wordOf[e] : -1;
    if (len <= 5 && (prevW >= 0 || nextW >= 0)) {
      for (let q = k; q < e; q++) {
        const samePrev = prevW >= 0 && units[q].line === units[k - 1].line;
        const sameNext = nextW >= 0 && units[q].line === units[e].line;
        if (samePrev && (!sameNext || units[q].w === units[k - 1].w)) wordOf[q] = prevW;
        else if (sameNext) wordOf[q] = nextW;
        else if (prevW >= 0 && len <= 2) wordOf[q] = prevW;
      }
    }
    k = e;
  }
  // 순서가 뒤집히지 않도록 보정
  let lastW = -1;
  for (let q = 0; q < n; q++) {
    if (wordOf[q] < 0) continue;
    if (wordOf[q] < lastW) wordOf[q] = lastW;
    lastW = wordOf[q];
  }
  let pendingSec = null;
  for (let q = 0; q < n; q++) {
    if (units[q].sec) pendingSec = units[q].sec;
    if (wordOf[q] < 0) continue;
    const u = { s: units[q].s, last: units[q].last };
    if (pendingSec) { u.sec = pendingSec; pendingSec = null; }
    groups[wordOf[q]].units.push(u);
  }
  // 입력한 가사 가운데 노래에서 실제로 확인된 비율
  return { groups, matched: good / Math.max(1, n) };
}

/**
 * 묶음(단어)별 가사를 음표에 배정한다. 필요하면 음표를 나눈다.
 * notes: [{on, off, p, l?, h?, sec?}] (시간순). 제자리에서 고친 새 배열을 돌려준다.
 */
export function assignLyrics(notes, groups, opts = {}) {
  // snap: 시간을 악보 격자에 맞추는 함수, cell: 격자 한 칸의 길이(초)
  const snap = opts.snap || ((t) => t);
  const cell = opts.cell || 0.09;
  notes = notes.map((x) => ({ ...x }));
  const splitAt = (idx, t) => {
    const nt = notes[idx];
    if (!(t > nt.on + cell * 0.6 && t < nt.off - cell * 0.6)) return false;
    const second = { ...nt, on: t, l: undefined, h: undefined, sec: undefined };
    nt.off = t;
    notes.splice(idx + 1, 0, second);
    return true;
  };
  let cursor = 0; // 다음에 쓸 수 있는 음표 색인
  const act = groups.filter((g) => g.units.length);
  for (let gi = 0; gi < act.length; gi++) {
    const g = act[gi];
    const k = g.units.length;
    const nextStart = gi + 1 < act.length ? act[gi + 1].start : Infinity;
    const limit = Math.min(nextStart - 0.06, g.end + 0.6);
    const lead = Math.max(0.15, cell * 0.9);
    // 단어 시작 시점을 걸치고 있는 음표는 나눈다
    for (let q = cursor; q < notes.length; q++) {
      const nt = notes[q];
      if (nt.on >= g.start - lead) break;
      if (nt.off > g.start + 0.12 && nt.on < g.start - lead) { splitAt(q, snap(g.start)); break; }
    }
    while (cursor < notes.length && notes[cursor].on < g.start - lead) cursor++;
    const collect = () => { const c = []; for (let q = cursor; q < notes.length && notes[q].on < limit; q++) c.push(q); return c; };
    let cand = collect();
    if (!cand.length) continue;
    // 음표가 모자라면 가장 긴 음표부터 격자에 맞춰 반으로 나눈다 (같은 음으로 여러 음절을 부른 경우)
    let guard = 0;
    while (cand.length < k && guard++ < 24) {
      let bi = -1, bl = cell * 1.9;
      for (const q of cand) { const len = notes[q].off - notes[q].on; if (len > bl) { bl = len; bi = q; } }
      if (bi < 0) break;
      const nt = notes[bi];
      if (!splitAt(bi, snap((nt.on + nt.off) / 2))) break;
      cand = collect();
    }
    // 음절을 시간 순서대로, 단어가 불린 구간에 고르게 배치한다
    const span = Math.max(0.05, Math.min(g.end, limit) - g.start);
    let prev = -1;
    const used = [];
    for (let u = 0; u < k; u++) {
      const unit = g.units[u];
      const hy = !unit.last && /^[A-Za-z\u00C0-\u024F']/.test(unit.s);
      if (prev >= cand.length - 1) {
        // 남은 음표가 없으면 마지막 음표에 이어 붙인다
        const nt = notes[cand[cand.length - 1]];
        nt.l = (nt.l || '') + unit.s; nt.h = hy;
        continue;
      }
      const target = g.start + (span * u) / k;
      const maxJ = cand.length - (k - u); // 뒤 음절 몫을 남긴다
      let bj = prev + 1, bd = Infinity;
      for (let j = prev + 1; j <= Math.max(prev + 1, maxJ); j++) {
        const d = Math.abs(notes[cand[j]].on - target);
        if (d < bd) { bd = d; bj = j; }
      }
      if (u === 0) bj = 0; // 단어의 첫 음절은 첫 음표에
      const nt = notes[cand[bj]];
      nt.l = unit.s; nt.h = hy;
      if (unit.sec && !nt.sec) nt.sec = unit.sec;
      prev = bj; used.push(bj);
    }
    cursor = cand[Math.max(prev, 0)] + 1;
  }
  return notes;
}
