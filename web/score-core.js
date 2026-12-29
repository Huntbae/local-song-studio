// 악보 데이터 ↔ 표기(ABC) · MusicXML · MIDI 변환 (브라우저/Node 공용, 의존성 없음)
//
// 악보 데이터 형식
// { title, key:{tonic,mode}, timeSig:[분자,분모], bpm, tpb(한 박의 칸 수), beatsPerBar, grid, clef, bars,
//   notes:[{t:시작칸, d:길이칸, p:MIDI 음높이, l:가사, h:다음 음절과 이어짐}], chords:[{t,s}], sections:[{t,name}], sync:{beats:[초]} }
// 한 칸 = 16분음표

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const FIFTHS = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const mod = (a, n) => ((a % n) + n) % n;
const accText = (a) => (a === 1 ? '#' : a === -1 ? 'b' : a === 2 ? '##' : a === -2 ? 'bb' : '');

export const KEY_OPTIONS = [];
for (const mode of ['major', 'minor']) {
  for (const tonic of mode === 'major' ? [0, 7, 2, 9, 4, 11, 6, 5, 10, 3, 8, 1] : [9, 4, 11, 6, 1, 8, 2, 7, 0, 5, 10, 3]) KEY_OPTIONS.push({ tonic, mode });
}

export function keyInfo(key) {
  const k = key || { tonic: 0, mode: 'major' };
  const majTonic = k.mode === 'minor' ? mod(k.tonic + 3, 12) : mod(k.tonic, 12);
  const fifths = FIFTHS[majTonic];
  const alter = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (fifths > 0) for (let i = 0; i < fifths; i++) alter[SHARP_ORDER[i]] = 1;
  else for (let i = 0; i < -fifths; i++) alter[FLAT_ORDER[i]] = -1;
  const tonicLetter = LETTERS.find((L) => mod(NAT[L] + alter[L], 12) === mod(k.tonic, 12)) || 'C';
  const name = tonicLetter + accText(alter[tonicLetter]);
  return { fifths, alter, tonicLetter, name: name + (k.mode === 'minor' ? 'm' : ''), abc: name + (k.mode === 'minor' ? 'm' : ''), label: `${name} ${k.mode === 'minor' ? '단조' : '장조'}` };
}

/** MIDI 음높이를 조에 맞는 음이름으로 적는다 */
export function spell(midi, ki, key) {
  const pc = mod(midi, 12);
  let letter = null, alter = 0;
  for (const L of LETTERS) if (mod(NAT[L] + ki.alter[L], 12) === pc) { letter = L; alter = ki.alter[L]; break; }
  if (!letter && key && key.mode === 'minor') {
    const ti = LETTERS.indexOf(ki.tonicLetter);
    for (const [deg, semis] of [[6, 11], [5, 9]]) {
      if (mod(key.tonic + semis, 12) === pc) {
        const L = LETTERS[(ti + deg) % 7];
        let a = mod(pc - NAT[L], 12); if (a > 6) a -= 12;
        if (Math.abs(a) <= 2) { letter = L; alter = a; }
        break;
      }
    }
  }
  if (!letter) for (const L of LETTERS) if (NAT[L] === pc) { letter = L; alter = 0; break; }
  if (!letter) {
    if (ki.fifths >= 0) { letter = LETTERS.find((L) => NAT[L] === mod(pc - 1, 12)); alter = 1; }
    else { letter = LETTERS.find((L) => NAT[L] === mod(pc + 1, 12)); alter = -1; }
  }
  const octave = Math.floor((midi - alter) / 12) - 1;
  return { letter, alter, octave };
}

export function noteName(midi, key) {
  const s = spell(midi, keyInfo(key), key);
  return s.letter + accText(s.alter) + s.octave;
}

export const barTicks = (s) => s.beatsPerBar * s.tpb;
export const isCompound = (s) => s.tpb === 6;

/** 박자표 문자열에서 박 구조 계산 */
export function meterOf(num, den) {
  const compound = den === 8 && num % 3 === 0 && num >= 6;
  return { beatsPerBar: compound ? num / 3 : num, tpb: compound ? 6 : Math.max(1, 16 / den) };
}

/** 데이터 정리: 정렬, 겹침 제거, 마디 수 보정 (음표 객체는 그대로 유지) */
export function normalize(score) {
  const notes = (score.notes || []).filter((n) => n && n.d > 0 && Number.isFinite(n.t) && Number.isFinite(n.p));
  for (const n of notes) { n.t = Math.max(0, Math.round(n.t)); n.d = Math.max(1, Math.round(n.d)); n.p = Math.max(12, Math.min(120, Math.round(n.p))); }
  notes.sort((a, b) => a.t - b.t);
  const out = [];
  for (const n of notes) {
    const prev = out[out.length - 1];
    if (prev) {
      if (n.t <= prev.t) continue;
      if (prev.t + prev.d > n.t) prev.d = n.t - prev.t;
    }
    out.push(n);
  }
  score.notes = out;
  score.chords = (score.chords || []).filter((c) => c && c.s && c.t >= 0).sort((a, b) => a.t - b.t);
  score.sections = (score.sections || []).filter((c) => c && c.name && c.t >= 0).sort((a, b) => a.t - b.t);
  const BT = barTicks(score);
  const last = out.length ? out[out.length - 1].t + out[out.length - 1].d : 0;
  const lastChord = score.chords.length ? score.chords[score.chords.length - 1].t + 1 : 0;
  score.bars = Math.max(1, score.minBars || 1, Math.ceil(Math.max(last, lastChord) / BT));
  return score;
}

/** 한 악보가 가질 수 있는 가장 긴 길이(마디)와 음표 수. 이보다 큰 값은 잘못 들어온 것으로 본다 */
export const MAX_BARS = 2000;
export const MAX_NOTES = 20000;
const CLEFS = ['treble', 'treble-8', 'treble+8', 'bass'];
/** 깨진 글자(짝을 잃은 대리 문자, 쓸 수 없는 부호)를 뺀다. MusicXML 같은 파일이 깨지지 않도록 */
function wellFormed(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { out += s[i] + s[i + 1]; i++; } continue; }
    if ((c >= 0xdc00 && c <= 0xdfff) || c === 0xfffe || c === 0xffff) continue;
    out += s[i];
  }
  return out;
}
const cleanText = (v, max) => (typeof v === 'string' || typeof v === 'number' ? wellFormed(String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)).trim() : '');

/**
 * 밖에서 들어온 악보(저장된 파일, 화면에서 보낸 것)를 믿을 수 있는 모양으로 고친다.
 * 빠지거나 잘못된 값은 base(지금 저장된 악보)의 값, 그것도 없으면 기본값으로 채운다. 새 객체를 돌려준다.
 */
export function sanitize(input, base = null) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const b = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  const first = (test, ...vals) => vals.find((v) => { try { return test(v); } catch { return false; } });
  const out = { v: 1 };
  const okKey = (k) => k && typeof k === 'object' && Number.isFinite(k.tonic);
  const k = first(okKey, src.key, b.key) || { tonic: 0, mode: 'major' };
  out.key = { tonic: mod(Math.round(k.tonic), 12), mode: k.mode === 'minor' ? 'minor' : 'major' };
  out.key.name = keyInfo(out.key).name;
  const okTs = (t) => Array.isArray(t) && t.length === 2 && Number.isInteger(t[0]) && t[0] >= 1 && t[0] <= 16 && [1, 2, 4, 8, 16].includes(t[1]);
  const ts = first(okTs, src.timeSig, b.timeSig) || [4, 4];
  out.timeSig = [ts[0], ts[1]];
  const meter = meterOf(ts[0], ts[1]);
  out.tpb = meter.tpb; out.beatsPerBar = meter.beatsPerBar;
  const okBpm = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 20 && v <= 300;
  out.bpm = Math.round((first(okBpm, src.bpm, b.bpm) ?? 100) * 10) / 10;
  out.grid = first((v) => Number.isInteger(v) && v >= 1 && v <= 8, src.grid, b.grid) ?? 1;
  out.clef = first((v) => CLEFS.includes(v), src.clef, b.clef) || 'treble';
  out.layout = first((v) => v === 'piano' || v === 'lead', src.layout, b.layout) || 'piano';
  const title = cleanText(src.title ?? b.title, 200);
  if (title) out.title = title;
  if (src.showLyrics === false) out.showLyrics = false; // 편집기의 "가사 표시" 끔 상태
  const BT = out.beatsPerBar * out.tpb, MAXT = MAX_BARS * BT;
  const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
  const notes = [];
  for (const n of Array.isArray(src.notes) ? src.notes : []) {
    if (!n || typeof n !== 'object' || notes.length >= MAX_NOTES) continue;
    const t = int(n.t), d = int(n.d), p = int(n.p);
    if (t === null || d === null || p === null || t < 0 || t >= MAXT || d < 1) continue;
    const o = { t, d: Math.min(d, MAXT - t), p: Math.max(12, Math.min(120, p)) };
    const l = typeof n.l === 'string' ? cleanText(n.l, 40) : '';
    if (l) { o.l = l; if (n.h === true) o.h = true; }
    notes.push(o);
  }
  out.notes = notes;
  out.chords = [];
  for (const c of Array.isArray(src.chords) ? src.chords : []) {
    if (!c || typeof c !== 'object' || out.chords.length >= MAX_NOTES) continue;
    const t = int(c.t), s = typeof c.s === 'string' ? cleanText(c.s, 24) : '';
    if (t === null || t < 0 || t >= MAXT || !s) continue;
    out.chords.push({ t, s });
  }
  out.sections = [];
  for (const c of Array.isArray(src.sections) ? src.sections : []) {
    if (!c || typeof c !== 'object' || out.sections.length >= 500) continue;
    const t = int(c.t), name = typeof c.name === 'string' ? cleanText(c.name, 40) : '';
    if (t === null || t < 0 || t >= MAXT || !name) continue;
    out.sections.push({ t, name });
  }
  const mb = first((v) => Number.isInteger(v) && v >= 1, src.minBars, b.minBars);
  if (mb) out.minBars = Math.min(mb, MAX_BARS);
  const sync = src.sync && typeof src.sync === 'object' && Array.isArray(src.sync.beats) ? src.sync : null;
  // 박 지도(원곡의 박 시각)는 둘 이상이고 시간이 앞으로만 가야 쓸 수 있다
  if (sync && sync.beats.length >= 2 && sync.beats.length <= 100000 && sync.beats.every((x, i, a) => typeof x === 'number' && Number.isFinite(x) && (i === 0 || x > a[i - 1]))) out.sync = { beats: sync.beats.slice() };
  // 스윙 표시(4분음표 박자에서만 뜻이 있다)
  const sw = first((v) => v && typeof v === 'object' && (v.unit === 8 || v.unit === 16) && typeof v.ratio === 'number' && v.ratio > 0.5 && v.ratio <= 0.8, src.swing, src.swing === null ? null : b.swing);
  if (sw && out.tpb === 4) out.swing = { unit: sw.unit, ratio: Math.round(sw.ratio * 1000) / 1000 };
  normalize(out);
  out.bars = Math.min(out.bars, MAX_BARS);
  out.sections = out.sections.filter((c) => c.t < out.bars * BT); // 악보 끝을 넘는 구간 표시는 보이지 않으므로 뺀다
  return out;
}

// ───────── 가사 음절 나누기 ─────────
const isHangul = (ch) => ch >= '\uAC00' && ch <= '\uD7A3';
const isCJK = (ch) => /[\u3040-\u30ff\u3400-\u9fff]/.test(ch);
function splitLatin(w) {
  if (w.length <= 3) return [w];
  const parts = w.match(/[^aeiouyAEIOUY]*[aeiouyAEIOUY]+(?:[^aeiouyAEIOUY]*$|[^aeiouyAEIOUY](?=[^aeiouyAEIOUY]))?/g);
  if (!parts || !parts.length) return [w];
  const res = parts.slice();
  const joined = res.join('');
  if (joined.length < w.length) res[res.length - 1] += w.slice(joined.length);
  if (res.length > 1) {
    const last = res[res.length - 1];
    if (/^[^aeiouy]*e$/i.test(last) && !/[^aeiouy]le$/i.test(w)) { res[res.length - 2] += last; res.pop(); }
    else if (/^[^aeiouy]*e[sd]$/i.test(last) && !/[td]ed$/i.test(w) && !/(ss|sh|ch|x|z)es$/i.test(w)) { res[res.length - 2] += last; res.pop(); }
  }
  return res;
}
/** 가사 글 → 노래 음절 목록 [{s, h(다음 음절과 한 단어)}]. 대괄호 구성 표시는 건너뛴다 */
export function syllabify(text) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\[[^\]]*\]/g, ' ').trim();
    if (!line) continue;
    for (const word of line.split(/\s+/)) {
      const units = [];
      let latin = '';
      const flush = () => { if (latin) { units.push(...splitLatin(latin)); latin = ''; } };
      for (const ch of word) {
        if (isHangul(ch) || isCJK(ch)) { flush(); units.push(ch); }
        else if (/[\p{L}\p{N}']/u.test(ch)) latin += ch;
        else flush();
      }
      flush();
      units.forEach((s, i) => out.push({ s, h: i < units.length - 1 && /^[A-Za-z\u00C0-\u024F']/.test(s) }));
    }
  }
  return out;
}

function okStart(pos, v, rest, compound, BT) {
  if (v === 1) return true;
  if (compound) {
    const pb = pos % 6;
    if (v === 2) return pb % 2 === 0;
    if (v === 3) return !rest && (pb === 0 || pb === 3);
    if (v === 4) return pb === 0 || (!rest && pb === 2);
    if (v === 6) return pb === 0;
    if (v === 12 || v === 24) return pos % v === 0;
    return false;
  }
  // 4/4처럼 마디가 둘로 나뉘는 박자에서는 마디 한가운데(3박 머리)가 보이도록, 그 자리를 넘는 음은 붙임줄로 나눠 적는다.
  // (4분-2분-4분처럼 정박에서 시작하는 당김음은 그대로 둔다)
  const half = BT % 16 === 0 ? 8 : 0, ph = half ? pos % half : 0;
  if (v === 2) return rest ? pos % 2 === 0 : pos % 2 === 0 || pos % 4 === 1;
  if (v === 3) return !rest && (pos % 4 === 0 || pos % 4 === 1);
  if (v === 4) return rest ? pos % 4 === 0 : pos % 4 === 0 || (pos % 4 === 2 && !(half && ph === 6));
  if (v === 6) return !rest && (pos % 4 === 0 || pos % 4 === 2) && !(half && ph >= 4);
  if (v === 8) return rest ? pos % 8 === 0 : pos % 4 === 0;
  if (v === 12) return rest ? pos === 0 && BT === 12 : pos % 4 === 0;
  if (v === 16) return rest ? pos % 16 === 0 : pos % 4 === 0;
  if (v === 24) return !rest && pos % 8 === 0;
  if (v === 32) return pos % 32 === 0;
  return false;
}
const VALUES = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];

function decompose(s, e, barStart, rest, compound, BT) {
  const out = [];
  while (s < e) {
    let best = 1;
    for (const v of VALUES) {
      if (v <= e - s && okStart(s - barStart, v, rest, compound, BT)) { best = v; break; }
    }
    out.push([s, best]);
    s += best;
  }
  return out;
}

/**
 * 마디별 표기 단위(음표·쉼표 조각)를 계산한다.
 * @returns {{index:number,start:number,tokens:object[]}[]}
 */
export function layout(score) {
  const BT = barTicks(score);
  const compound = isCompound(score);
  const notes = score.notes;
  const chordAt = new Map(), sectionAt = new Map();
  for (const c of score.chords || []) chordAt.set(c.t, c.s);
  for (const c of score.sections || []) sectionAt.set(c.t, c.name);
  const cutList = [...new Set([...chordAt.keys(), ...sectionAt.keys()])].sort((a, b) => a - b);
  const cutsBetween = (s, e) => cutList.filter((c) => c > s && c < e);
  const bars = [];
  let ni = 0;
  for (let b = 0; b < score.bars; b++) {
    const bs = b * BT, be = bs + BT;
    const tokens = [];
    const deco = (tok) => {
      if (chordAt.has(tok.t)) tok.chord = chordAt.get(tok.t);
      if (sectionAt.has(tok.t)) tok.section = sectionAt.get(tok.t);
      tokens.push(tok);
    };
    const pushRest = (s, e) => {
      if (s === bs && e === be && !cutsBetween(s, e).length) { deco({ t: s, d: BT, rest: true, full: true }); return; }
      const pts = [s, ...cutsBetween(s, e), e];
      for (let i = 0; i < pts.length - 1; i++) for (const [t, d] of decompose(pts[i], pts[i + 1], bs, true, compound, BT)) deco({ t, d, rest: true });
    };
    const pushNote = (n, idx, s, e) => {
      const pts = [s, ...cutsBetween(s, e), e];
      for (let i = 0; i < pts.length - 1; i++) {
        for (const [t, d] of decompose(pts[i], pts[i + 1], bs, false, compound, BT)) {
          deco({ t, d, ni: idx, p: n.p, first: t === n.t, tieOut: t + d < n.t + n.d });
        }
      }
    };
    let cur = bs;
    while (ni < notes.length && notes[ni].t < be) {
      const n = notes[ni];
      const s = Math.max(n.t, bs), e = Math.min(n.t + n.d, be);
      if (s > cur) pushRest(cur, s);
      pushNote(n, ni, s, e);
      cur = e;
      if (n.t + n.d > be) break;
      ni++;
    }
    if (cur < be) pushRest(cur, be);
    bars.push({ index: b, start: bs, tokens });
  }
  return bars;
}

/** 악보 형식: 'piano' = 큰보표(오른손 멜로디 + 왼손 코드), 'lead' = 멜로디 한 줄 */
export const layoutOf = (score, opts = {}) => ((opts.layout || score.layout || 'piano') === 'piano' && score.clef !== 'bass' ? 'piano' : 'lead');

/** 왼손이 누를 음: 근음과 5음(쉬운 피아노 악보 방식). 분수 코드는 베이스음과 근음 */
export function lhPitches(sym) {
  const c = parseChord(sym);
  if (!c) return [];
  const place = (pc) => 41 + ((((pc - 5) % 12) + 12) % 12); // F2 ~ E3
  if (c.bass !== undefined && c.bass !== c.root) { const b = place(c.bass); return [b, b + ((((c.root - c.bass) % 12) + 12) % 12)]; }
  const fifth = c.intervals.includes(7) ? 7 : c.intervals.includes(6) ? 6 : c.intervals.includes(8) ? 8 : 7;
  const root = place(c.root);
  return [root, root + fifth];
}

/** 왼손 보표의 마디별 조각. 코드가 유지되는 동안 길게 누르고, 마디가 바뀌면 다시 친다 */
export function leftHand(score) {
  const BT = barTicks(score), compound = isCompound(score);
  const chords = score.chords || [];
  const bars = [];
  let ci = 0, cur = null;
  for (let b = 0; b < score.bars; b++) {
    const bs = b * BT, be = bs + BT;
    while (ci < chords.length && chords[ci].t <= bs) { cur = chords[ci].s; ci++; }
    const segs = [];
    let segStart = bs, segChord = cur;
    while (ci < chords.length && chords[ci].t < be) {
      if (chords[ci].t > segStart) segs.push([segStart, chords[ci].t, segChord]);
      segStart = chords[ci].t; segChord = chords[ci].s; ci++;
    }
    segs.push([segStart, be, segChord]);
    cur = segChord;
    const toks = [];
    for (const [a, e, sym] of segs) {
      const ps = sym ? lhPitches(sym) : [];
      const rest = !ps.length;
      if (rest && a === bs && e === be) { toks.push({ t: a, d: BT, rest: true, full: true }); continue; }
      const parts = decompose(a, e, bs, rest, compound, BT);
      parts.forEach(([t, d], i) => toks.push({ t, d, rest, ps, first: i === 0, tieOut: !rest && i < parts.length - 1 }));
    }
    bars.push(toks);
  }
  return bars;
}

const clefShift = (clef) => (clef === 'treble-8' ? 12 : clef === 'treble+8' ? -12 : 0);

function abcPitch(letter, octave) {
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
  return letter + ','.repeat(4 - octave);
}
const abcAcc = (a) => (a === 1 ? '^' : a === 2 ? '^^' : a === -1 ? '_' : a === -2 ? '__' : '=');
function abcText(s) { return String(s).replace(/"/g, "'").replace(/[\n\r]/g, ' '); }
function abcLyric(s) { return String(s).trim().replace(/\s+/g, '~').replace(/-/g, '\\-').replace(/[*_|]/g, ''); }

/** ABC 화음 이름(플랫 b, 샵 #) */
function abcChord(s) { return abcText(s).replace(/♭/g, 'b').replace(/♯/g, '#'); }

/**
 * ABC 표기 만들기
 * @returns {{abc:string, tokens:object[], lines:number}} tokens에는 각 조각의 글자 위치(start,end)가 들어간다
 */
export function toAbc(score, opts = {}) {
  const ki = keyInfo(score.key);
  const bars = layout(score);
  const shift = clefShift(score.clef);
  const showChords = opts.showChords !== false;
  const showLyrics = opts.showLyrics !== undefined ? opts.showLyrics !== false : score.showLyrics !== false;
  const piano = layoutOf(score, opts) === 'piano';
  const lh = piano ? leftHand(score) : null;
  const maxBars = opts.barsPerLine || 4;
  const budget = opts.lineBudget || 34;
  const tpb = score.tpb;
  const beatUnit = isCompound(score) ? '3/8' : `1/${score.timeSig[1]}`;
  const clefName = score.clef === 'bass' ? 'bass' : score.clef === 'treble-8' ? 'treble-8' : 'treble';
  let abc = '';
  abc += 'X:1\n';
  if (score.title && opts.showTitle !== false) abc += `T:${abcText(score.title)}\n`;
  if (opts.subtitle) abc += `T:${abcText(opts.subtitle)}\n`;
  abc += `M:${score.timeSig[0]}/${score.timeSig[1]}\n`;
  abc += 'L:1/16\n';
  if (opts.showTempo !== false) abc += `Q:${swingOf(score) ? (swingOf(score).unit === 16 ? '"Swing 16" ' : '"Swing" ') : ''}${beatUnit}=${score.bpm}\n`;
  // 마디 번호는 줄 첫머리에만 (표준 악보 방식)
  if (opts.barNumbers !== false) abc += '%%measurenb 0\n';
  if (piano) {
    abc += '%%score {RH | LH}\n';
    abc += `V:RH clef=${clefName}\nV:LH clef=bass\n`;
    abc += `K:${ki.abc}\n`;
  } else abc += `K:${ki.abc} clef=${clefName}\n`;
  const tokens = [];
  // 줄 나누기
  const lines = [];
  let cur = [], w = 0;
  for (const bar of bars) {
    const bw = Math.max(5, bar.tokens.length + 1);
    if (cur.length && (cur.length >= maxBars || w + bw > budget)) { lines.push(cur); cur = []; w = 0; }
    cur.push(bar); w += bw;
  }
  if (cur.length) lines.push(cur);
  const notes = score.notes;
  for (let li = 0; li < lines.length; li++) {
    let music = '', lyr = '', hasLyr = false;
    if (piano) abc += 'V:RH\n';
    const lineStart = abc.length;
    for (let bi = 0; bi < lines[li].length; bi++) {
      const bar = lines[li][bi];
      const acc = {};
      for (let k = 0; k < bar.tokens.length; k++) {
        const tok = bar.tokens[k];
        const start = lineStart + music.length;
        let s = '';
        if (tok.section) s += `"^${abcText(tok.section)}"`;
        if (tok.chord && showChords) s += `"${abcChord(tok.chord)}"`;
        if (tok.rest) s += 'z' + (tok.d === 1 ? '' : tok.d);
        else {
          const sp = spell(tok.p + shift, ki, score.key);
          const id = sp.letter + sp.octave;
          const current = id in acc ? acc[id] : ki.alter[sp.letter];
          if (sp.alter !== current) { s += abcAcc(sp.alter); acc[id] = sp.alter; }
          s += abcPitch(sp.letter, sp.octave) + (tok.d === 1 ? '' : tok.d) + (tok.tieOut ? '-' : '');
          const n = notes[tok.ni];
          if (tok.first && n.l) { lyr += abcLyric(n.l) + (n.h ? '-' : ' '); hasLyr = true; }
          else lyr += '* ';
        }
        music += s;
        tokens.push({ ...tok, bar: bar.index, start, end: lineStart + music.length });
        const next = bar.tokens[k + 1];
        if (next && (next.t - bar.start) % tpb === 0) music += ' ';
      }
      const lastBar = li === lines.length - 1 && bi === lines[li].length - 1;
      music += lastBar ? ' |]' : ' | ';
      lyr += '| ';
    }
    abc += music + '\n';
    if (showLyrics && hasLyr) abc += 'w: ' + lyr.trim() + '\n';
    if (piano) {
      // 왼손: 코드의 근음과 5음
      let left = '';
      for (let bi = 0; bi < lines[li].length; bi++) {
        const bar = lines[li][bi];
        const acc = {};
        const toks = lh[bar.index] || [];
        for (let k = 0; k < toks.length; k++) {
          const tok = toks[k];
          if (tok.rest) left += 'z' + (tok.d === 1 ? '' : tok.d);
          else {
            let ch = '';
            for (const p of tok.ps) {
              const sp = spell(p, ki, score.key);
              const id = sp.letter + sp.octave;
              const current = id in acc ? acc[id] : ki.alter[sp.letter];
              if (sp.alter !== current) { ch += abcAcc(sp.alter); acc[id] = sp.alter; }
              ch += abcPitch(sp.letter, sp.octave);
            }
            left += `[${ch}]` + (tok.d === 1 ? '' : tok.d) + (tok.tieOut ? '-' : '');
          }
          const next = toks[k + 1];
          if (next && (next.t - bar.start) % tpb === 0) left += ' ';
        }
        const lastBar = li === lines.length - 1 && bi === lines[li].length - 1;
        left += lastBar ? ' |]' : ' | ';
      }
      abc += 'V:LH\n' + left + '\n';
    }
  }
  return { abc, tokens, lines: lines.length, layout: piano ? 'piano' : 'lead' };
}

// ───────── 화음 해석 ─────────
const CHORD_KINDS = [
  [/^(maj7|M7|Δ7?)/, 'major-seventh', [0, 4, 7, 11]], [/^(m7b5|ø)/, 'half-diminished', [0, 3, 6, 10]], [/^(mMaj7|mM7)/, 'major-minor', [0, 3, 7, 11]],
  [/^(m9)/, 'minor-ninth', [0, 3, 7, 10, 14]], [/^(m7|min7|-7)/, 'minor-seventh', [0, 3, 7, 10]], [/^(m6)/, 'minor-sixth', [0, 3, 7, 9]],
  [/^(dim7|°7)/, 'diminished-seventh', [0, 3, 6, 9]], [/^(dim|°)/, 'diminished', [0, 3, 6]], [/^(aug|\+)/, 'augmented', [0, 4, 8]],
  [/^(sus2)/, 'suspended-second', [0, 2, 7]], [/^(sus4|sus)/, 'suspended-fourth', [0, 5, 7]], [/^(maj9|M9)/, 'major-ninth', [0, 4, 7, 11, 14]],
  [/^(add9)/, 'major', [0, 4, 7, 14]], [/^(9)/, 'dominant-ninth', [0, 4, 7, 10, 14]], [/^(7)/, 'dominant', [0, 4, 7, 10]], [/^(6)/, 'major-sixth', [0, 4, 7, 9]],
  [/^(min|m(?!aj)|-)/, 'minor', [0, 3, 7]], [/^(maj|M)?/, 'major', [0, 4, 7]],
];
export function parseChord(sym) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)(.*?)(?:\/([A-Ga-g])([#b♯♭]?))?\s*$/.exec(sym || '');
  if (!m) return null;
  const acc = (c) => (c === '#' || c === '♯' ? 1 : c === 'b' || c === '♭' ? -1 : 0);
  const rootStep = m[1].toUpperCase(), rootAlter = acc(m[2]);
  const rest = m[3] || '';
  let kind = 'major', ivs = [0, 4, 7];
  for (const [re, k, iv] of CHORD_KINDS) if (re.test(rest)) { kind = k; ivs = iv; break; }
  const out = { rootStep, rootAlter, root: mod(NAT[rootStep] + rootAlter, 12), kind, intervals: ivs, text: rest };
  if (m[4]) { out.bassStep = m[4].toUpperCase(); out.bassAlter = acc(m[5]); out.bass = mod(NAT[out.bassStep] + out.bassAlter, 12); }
  return out;
}
export function transposeChord(sym, semis, key) {
  const c = parseChord(sym);
  if (!c) return sym;
  const ki = keyInfo(key);
  const nm = (pc) => { const s = spell(60 + pc, ki); return s.letter + accText(s.alter); }; // 조 정보(key)를 넘기지 않아 겹올림표(F## 등)가 나오지 않는다
  return nm(mod(c.root + semis, 12)) + c.text + (c.bass !== undefined ? '/' + nm(mod(c.bass + semis, 12)) : '');
}

// ───────── MusicXML ─────────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE = { 1: ['16th', 0], 2: ['eighth', 0], 3: ['eighth', 1], 4: ['quarter', 0], 6: ['quarter', 1], 8: ['half', 0], 12: ['half', 1], 16: ['whole', 0], 24: ['whole', 1], 32: ['breve', 0] };

export function toMusicXML(score, opts = {}) {
  const ki = keyInfo(score.key);
  const bars = layout(score);
  const piano = layoutOf(score, opts) === 'piano';
  const lh = piano ? leftHand(score) : null;
  const BT = barTicks(score);
  const notes = score.notes;
  const beatQ = score.tpb / 4; // 한 박 = 4분음표 몇 개
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  x += '<score-partwise version="3.1">\n';
  x += `  <work><work-title>${esc(score.title || '제목 없음')}</work-title></work>\n`;
  x += '  <identification><encoding><software>송작가</software></encoding></identification>\n';
  x += `  <part-list><score-part id="P1"><part-name>${piano ? 'Piano' : 'Melody'}</part-name></score-part></part-list>\n  <part id="P1">\n`;
  let prevHyphen = false;
  for (const bar of bars) {
    x += `    <measure number="${bar.index + 1}">\n`;
    if (bar.index === 0) {
      x += '      <attributes><divisions>4</divisions>';
      x += `<key><fifths>${ki.fifths}</fifths><mode>${score.key.mode === 'minor' ? 'minor' : 'major'}</mode></key>`;
      x += `<time><beats>${score.timeSig[0]}</beats><beat-type>${score.timeSig[1]}</beat-type></time>`;
      const cn = piano ? ' number="1"' : '';
      if (piano) x += '<staves>2</staves>';
      if (score.clef === 'bass') x += '<clef><sign>F</sign><line>4</line></clef>';
      else if (score.clef === 'treble-8') x += `<clef${cn}><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>`;
      else x += `<clef${cn}><sign>G</sign><line>2</line></clef>`;
      if (piano) x += '<clef number="2"><sign>F</sign><line>4</line></clef>';
      x += '</attributes>\n';
      x += `      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>${isCompound(score) ? '<beat-unit-dot/>' : ''}<per-minute>${score.bpm}</per-minute></metronome></direction-type><sound tempo="${Math.round(score.bpm * beatQ)}"/></direction>\n`;
      if (swingOf(score)) x += `      <direction placement="above"><direction-type><words font-style="italic">${swingOf(score).unit === 16 ? 'Swing 16' : 'Swing'}</words></direction-type></direction>\n`;
    }
    for (const tok of bar.tokens) {
      if (tok.section) x += `      <direction placement="above"><direction-type><rehearsal>${esc(tok.section)}</rehearsal></direction-type></direction>\n`;
      if (tok.chord) {
        const c = parseChord(tok.chord);
        if (c) {
          x += `      <harmony><root><root-step>${c.rootStep}</root-step>${c.rootAlter ? `<root-alter>${c.rootAlter}</root-alter>` : ''}</root><kind text="${esc(c.text)}">${c.kind}</kind>`;
          if (c.bassStep) x += `<bass><bass-step>${c.bassStep}</bass-step>${c.bassAlter ? `<bass-alter>${c.bassAlter}</bass-alter>` : ''}</bass>`;
          x += '</harmony>\n';
        }
      }
      const [type, dot] = TYPE[tok.d] || [null, 0];
      x += '      <note>';
      if (tok.rest) x += tok.full ? '<rest measure="yes"/>' : '<rest/>';
      else {
        const sp = spell(tok.p, ki, score.key);
        x += `<pitch><step>${sp.letter}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`;
      }
      x += `<duration>${tok.d}</duration>`;
      const tieIn = !tok.rest && !tok.first;
      if (tieIn) x += '<tie type="stop"/>';
      if (tok.tieOut) x += '<tie type="start"/>';
      x += '<voice>1</voice>';
      if (type && !tok.full) x += `<type>${type}</type>${dot ? '<dot/>' : ''}`;
      if (piano) x += '<staff>1</staff>';
      if (tieIn || tok.tieOut) x += `<notations>${tieIn ? '<tied type="stop"/>' : ''}${tok.tieOut ? '<tied type="start"/>' : ''}</notations>`;
      if (!tok.rest && tok.first) {
        const n = notes[tok.ni];
        if (n.l) {
          const syl = prevHyphen ? (n.h ? 'middle' : 'end') : n.h ? 'begin' : 'single';
          x += `<lyric number="1"><syllabic>${syl}</syllabic><text>${esc(n.l)}</text></lyric>`;
          prevHyphen = !!n.h;
        }
      }
      x += '</note>\n';
    }
    if (piano) {
      // 왼손 보표 (둘째 성부)
      x += `      <backup><duration>${BT}</duration></backup>\n`;
      for (const tok of lh[bar.index] || []) {
        const [type, dot] = TYPE[tok.d] || [null, 0];
        const tail = (tieIn) => {
          let y = `<duration>${tok.d}</duration>`;
          if (tieIn) y += '<tie type="stop"/>';
          if (tok.tieOut) y += '<tie type="start"/>';
          y += '<voice>2</voice>';
          if (type && !tok.full) y += `<type>${type}</type>${dot ? '<dot/>' : ''}`;
          y += '<staff>2</staff>';
          if (tieIn || tok.tieOut) y += `<notations>${tieIn ? '<tied type="stop"/>' : ''}${tok.tieOut ? '<tied type="start"/>' : ''}</notations>`;
          return y;
        };
        if (tok.rest) { x += `      <note>${tok.full ? '<rest measure="yes"/>' : '<rest/>'}${tail(false)}</note>\n`; continue; }
        tok.ps.forEach((p, i) => {
          const sp = spell(p, ki, score.key);
          x += `      <note>${i ? '<chord/>' : ''}<pitch><step>${sp.letter}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>${tail(!tok.first)}</note>\n`;
        });
      }
    }
    x += '    </measure>\n';
  }
  x += '  </part>\n</score-partwise>\n';
  return x;
}

// ───────── MIDI ─────────
function vlq(n) {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
function track(events) {
  events.sort((a, b) => a.t - b.t || a.o - b.o);
  const bytes = [];
  let last = 0;
  for (const e of events) { bytes.push(...vlq(e.t - last), ...e.b); last = e.t; }
  bytes.push(0, 0xff, 0x2f, 0);
  return [0x4d, 0x54, 0x72, 0x6b, (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];
}
export function chordPitches(sym, base = 48) {
  const c = parseChord(sym);
  if (!c) return [];
  const root = base + c.root;
  const out = c.intervals.map((iv) => root + iv);
  if (c.bass !== undefined) out.unshift(base - 12 + c.bass);
  return out;
}
/** 표준 MIDI 파일(형식 1) 만들기. 멜로디 + 코드 반주 트랙 */
export function toMidi(score, { withChords = true } = {}) {
  const PPQ = 480, T = 120; // 16분음표 = 120
  const quarterBpm = (score.bpm * score.tpb) / 4;
  const us = Math.round(60000000 / quarterBpm);
  const meta = [
    { t: 0, o: 0, b: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] },
    { t: 0, o: 0, b: [0xff, 0x58, 4, score.timeSig[0], Math.round(Math.log2(score.timeSig[1])), 24, 8] },
  ];
  const mel = [{ t: 0, o: 0, b: [0xc0, 0] }];
  const at = swingOf(score) ? (k) => Math.round(swingWarp(score, k / score.tpb) * score.tpb * T) : (k) => k * T; // 스윙이면 엇박을 늦춘다
  for (const n of score.notes) {
    mel.push({ t: at(n.t), o: 2, b: [0x90, n.p, 96] });
    mel.push({ t: at(n.t + n.d), o: 1, b: [0x80, n.p, 0] });
  }
  const tracks = [track(meta), track(mel)];
  if (withChords && score.chords && score.chords.length) {
    const ch = [{ t: 0, o: 0, b: [0xc1, 4] }];
    const end = score.bars * barTicks(score);
    score.chords.forEach((c, i) => {
      const stop = i + 1 < score.chords.length ? score.chords[i + 1].t : end;
      for (const p of chordPitches(c.s)) {
        ch.push({ t: at(c.t), o: 2, b: [0x91, p, 64] });
        ch.push({ t: at(stop), o: 1, b: [0x81, p, 0] });
      }
    });
    tracks.push(track(ch));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255];
  return new Uint8Array([...head, ...tracks.flat()]);
}

// ───────── 시간 동기화 ─────────
/** 칸 위치 → 원곡 시간(초). sync가 없으면 일정한 빠르기로 계산 */
/**
 * 스윙: 악보에는 고른 8분(또는 16분)음표로 적고, 연주할 때 엇박을 늦게 친다.
 * score.swing = { unit: 8 | 16, ratio }  ratio = 한 쌍 가운데 앞 음이 차지하는 비율(0.5 = 고르게, 0.667 = 셋잇단 느낌)
 * 박 위치(박 단위 소수)를 실제 연주 위치로 바꾼다.
 */
export function swingOf(score) {
  const sw = score && score.swing;
  if (!sw || score.tpb !== 4 || !(sw.ratio > 0.5) || !(sw.ratio <= 0.8)) return null;
  return { unit: sw.unit === 16 ? 16 : 8, ratio: sw.ratio };
}
export function swingWarp(score, pos) {
  const sw = swingOf(score);
  if (!sw) return pos;
  const u = sw.unit === 16 ? 0.5 : 1, q = pos / u, i = Math.floor(q), f = q - i, r = sw.ratio;
  return (i + (f < 0.5 ? f * 2 * r : r + (f - 0.5) * 2 * (1 - r))) * u;
}
export function swingUnwarp(score, pos) {
  const sw = swingOf(score);
  if (!sw) return pos;
  const u = sw.unit === 16 ? 0.5 : 1, q = pos / u, i = Math.floor(q), g = q - i, r = sw.ratio;
  return (i + (g < r ? g / (2 * r) : 0.5 + (g - r) / (2 * (1 - r)))) * u;
}
export function tickToTime(score, tick) {
  const beats = score.sync && score.sync.beats;
  const pos = swingWarp(score, tick / score.tpb);
  if (!beats || beats.length < 2) return (pos * 60) / score.bpm;
  const i = Math.floor(pos);
  if (i < 0) return beats[0] + pos * (beats[1] - beats[0]);
  if (i >= beats.length - 1) { const k = beats.length - 1; return beats[k] + (pos - k) * (beats[k] - beats[k - 1]); }
  return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
}
export function timeToTick(score, time) {
  const beats = score.sync && score.sync.beats;
  const un = (pos) => swingUnwarp(score, pos) * score.tpb;
  if (!beats || beats.length < 2) return un((time * score.bpm) / 60);
  let lo = 0, hi = beats.length - 1;
  if (time <= beats[0]) return un((time - beats[0]) / (beats[1] - beats[0]));
  if (time >= beats[hi]) return un(hi + (time - beats[hi]) / (beats[hi] - beats[hi - 1]));
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= time) lo = m; else hi = m; }
  return un(lo + (time - beats[lo]) / (beats[hi] - beats[lo]));
}

/** 조옮김 (음표와 코드 모두) */
export function transpose(score, semis, newKey) {
  for (const n of score.notes) n.p += semis;
  if (newKey) score.key = newKey;
  for (const c of score.chords || []) c.s = transposeChord(c.s, semis, score.key);
  return score;
}
