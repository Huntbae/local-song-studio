// 편곡: 간단한 악보(가락 + 코드)에 필요한 악기를 더해 여러 악기 연주로 만든다.
// 규칙으로 만든다(모델을 쓰지 않는다). 같은 악보와 같은 설정이면 언제나 같은 편곡이 나온다.
// 결과는 한 가지 자료(트랙별 음표 목록)이고, 이것 하나로 안내 음원·MIDI·미리 듣기를 모두 만든다.
import { barTicks, parseChord, normalize, swingOf, swingWarp } from './score-core.js';

export const ARR_STYLES = [
  { id: 'auto', name: '자동 (박자·빠르기에 맞춤)' },
  { id: 'ballad', name: '발라드' },
  { id: 'pop', name: '팝' },
  { id: 'acoustic', name: '어쿠스틱(통기타)' },
  { id: 'rock', name: '록' },
  { id: 'dance', name: '댄스' },
  { id: 'rnb', name: 'R&B' },
  { id: 'trot', name: '트로트' },
  { id: 'swing', name: '스윙·셔플' },
  { id: 'bossa', name: '보사노바' },
  { id: 'waltz', name: '왈츠 (3박)' },
  { id: 'six8', name: '6/8 발라드' },
];
// gm: 일반 MIDI 악기 번호(0부터), tag: 곡 생성 모델에 알려 주는 악기 이름
export const ARR_INSTRUMENTS = [
  { id: 'piano', name: '피아노', gm: 0, tag: 'piano' },
  { id: 'guitar', name: '기타', gm: 25, tag: 'acoustic guitar' },
  { id: 'bass', name: '베이스', gm: 33, tag: 'bass' },
  { id: 'drums', name: '드럼', gm: -1, tag: 'drums' },
  { id: 'strings', name: '현악', gm: 48, tag: 'strings' },
  { id: 'pad', name: '패드', gm: 89, tag: 'warm synth pad' },
  { id: 'counter', name: '대선율(플루트)', gm: 73, tag: 'flute countermelody' },
];
const STYLE_DEFAULT = {
  ballad: ['piano', 'bass', 'drums', 'strings'], pop: ['piano', 'guitar', 'bass', 'drums', 'pad'], acoustic: ['guitar', 'bass', 'drums'],
  rock: ['guitar', 'bass', 'drums', 'piano'], dance: ['piano', 'bass', 'drums', 'pad'], rnb: ['piano', 'bass', 'drums', 'pad'],
  trot: ['piano', 'guitar', 'bass', 'drums', 'strings'], swing: ['piano', 'bass', 'drums', 'guitar'], bossa: ['guitar', 'bass', 'drums', 'piano'],
  waltz: ['piano', 'bass', 'drums', 'strings'], six8: ['piano', 'guitar', 'bass', 'drums', 'strings'],
};
const STYLE_TAG = {
  ballad: 'ballad', pop: 'pop', acoustic: 'acoustic', rock: 'rock', dance: 'dance pop', rnb: 'R&B', trot: 'trot', swing: 'swing shuffle', bossa: 'bossa nova', waltz: 'waltz', six8: '6/8 ballad',
};
export const defaultInstruments = (style) => (STYLE_DEFAULT[style] || STYLE_DEFAULT.pop).slice();

const mod = (a, n) => ((a % n) + n) % n;
/** 씨앗이 같으면 같은 수열 */
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** 박자·빠르기·사용자가 적은 스타일 글에서 편곡 스타일을 고른다 */
export function pickStyle(score, text = '') {
  const t = String(text).toLowerCase();
  const has = (re) => re.test(t);
  const [num, den] = score.timeSig || [4, 4];
  if (score.tpb === 6 || (den === 8 && num % 3 === 0)) return 'six8';
  if (num === 3) return 'waltz';
  if (has(/swing|shuffle|jazz|blues|rockabilly|스윙|셔플|재즈|블루스/)) return 'swing';
  if (has(/bossa|보사/)) return 'bossa';
  if (has(/trot|트로트|뽕짝/)) return 'trot';
  if (has(/rock|punk|metal|록|락\b|밴드/)) return 'rock';
  if (has(/r&b|rnb|soul|알앤비|소울|hip.?hop|힙합/)) return 'rnb';
  if (has(/dance|edm|house|disco|synth.?pop|댄스|디스코|신스/)) return 'dance';
  if (has(/acoustic|folk|통기타|어쿠스틱|포크/)) return 'acoustic';
  if (has(/ballad|발라드/)) return 'ballad';
  if (has(/pop|팝/)) return 'pop';
  const bpm = score.bpm || 100;
  return bpm < 84 ? 'ballad' : bpm > 124 ? 'dance' : 'pop';
}

// ───────── 코드 ─────────
const MAJ = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** 코드가 없는 악보에 코드를 붙인다: 마디(4박자는 반 마디)마다 가락과 가장 잘 어울리는 조 안의 코드를 고른다 */
export function harmonize(score) {
  const BT = barTicks(score), key = score.key || { tonic: 0, mode: 'major' };
  const scale = (key.mode === 'minor' ? MINOR : MAJ).map((x) => mod(key.tonic + x, 12));
  // 후보: 장조 I ii iii IV V vi / 단조 i iv V VI VII III
  const deg = key.mode === 'minor'
    ? [[0, 'm', 1.0], [3, 'm', 0.7], [4, '', 0.8], [5, '', 0.6], [6, '', 0.5], [2, '', 0.5]]
    : [[0, '', 1.0], [3, '', 0.8], [4, '', 0.85], [5, 'm', 0.7], [1, 'm', 0.5], [2, 'm', 0.3]];
  const cands = deg.map(([d, q, w], i) => {
    const root = scale[d], third = q === 'm' ? 3 : 4;
    return { i, d, root, tones: [root, mod(root + third, 12), mod(root + 7, 12)], sym: NAMES[root] + q, w };
  });
  const span = BT === 16 ? 8 : BT; // 4/4는 반 마디마다
  const nSeg = Math.ceil((score.bars * BT) / span);
  const fit = [];
  for (let s = 0; s < nSeg; s++) {
    const a = s * span, b = a + span, row = new Float32Array(cands.length);
    for (const n of score.notes) {
      const x = Math.max(a, n.t), y = Math.min(b, n.t + n.d);
      if (y <= x) continue;
      const strong = (n.t - a) % score.tpb === 0 ? 1.5 : 1, pc = mod(n.p, 12);
      cands.forEach((c, k) => { row[k] += (y - x) * strong * (c.tones.includes(pc) ? 1 : c.tones.some((t) => mod(pc - t, 12) === 1 || mod(t - pc, 12) === 1) ? -0.9 : -0.15); });
    }
    cands.forEach((c, k) => { row[k] += 0.6 * c.w + (s % (BT / span) === 0 ? 0 : 0); });
    fit.push(row);
  }
  // 이어지는 코드끼리의 어울림 (딸림→으뜸, 버금딸림→딸림을 우대)
  const trans = (p, q) => (p.i === q.i ? 0.9 : (p.d === 4 && q.d === 0) ? 1.2 : (p.d === 3 && q.d === 4) || (p.d === 1 && q.d === 4) || (p.d === 5 && q.d === 3) || (p.d === 0 && (q.d === 3 || q.d === 5 || q.d === 4)) ? 0.6 : (p.d === 4 && q.d === 3) ? -0.4 : 0);
  const K = cands.length, acc = new Float32Array(K), back = [];
  for (let k = 0; k < K; k++) acc[k] = fit[0][k] + (cands[k].d === 0 ? 2 : 0);
  for (let s = 1; s < nSeg; s++) {
    const nx = new Float32Array(K), bk = new Int8Array(K);
    for (let k = 0; k < K; k++) {
      let best = -Infinity, bi = 0;
      for (let j = 0; j < K; j++) { const v = acc[j] + trans(cands[j], cands[k]); if (v > best) { best = v; bi = j; } }
      nx[k] = best + fit[s][k] + (s === nSeg - 1 && cands[k].d === 0 ? 3 : 0); bk[k] = bi;
    }
    acc.set(nx); back.push(bk);
  }
  let st = 0; for (let k = 1; k < K; k++) if (acc[k] > acc[st]) st = k;
  const path = new Array(nSeg);
  for (let s = nSeg - 1; s >= 0; s--) { path[s] = st; if (s > 0) st = back[s - 1][st]; }
  const out = [];
  path.forEach((k, s) => { if (!s || path[s - 1] !== k) out.push({ t: s * span, s: cands[k].sym }); });
  return out;
}

/** 구간 이름 → 세기(1 잔잔 ~ 4 가득) */
function energyOf(name) {
  const n = String(name || '').toLowerCase();
  if (/intro|전주|outro|후주|ending/.test(n)) return 1;
  if (/pre|프리/.test(n)) return 3;
  if (/chorus|hook|refrain|후렴|drop/.test(n)) return 4;
  if (/bridge|브리지|break|interlude|간주/.test(n)) return 2;
  if (/verse|절|벌스/.test(n)) return 2;
  return 3;
}

/**
 * 전주·후주를 붙인 새 악보를 돌려준다(원래 악보는 그대로). 전주에는 가락이 없고 편곡 악기가 곡의 첫 가락을 미리 들려준다.
 * @param {number} intro 전주 마디 수, @param {number} outro 후주 마디 수
 */
export function withIntroOutro(score, intro = 0, outro = 0) {
  const s = JSON.parse(JSON.stringify(score));
  const BT = barTicks(s);
  intro = Math.max(0, Math.min(8, intro | 0)); outro = Math.max(0, Math.min(8, outro | 0));
  if (!intro && !outro) return s;
  const chords = (s.chords && s.chords.length ? s.chords : harmonize(s)).map((c) => ({ ...c }));
  const tonic = NAMES[s.key?.tonic ?? 0] + (s.key?.mode === 'minor' ? 'm' : '');
  const shift = intro * BT;
  for (const n of s.notes) n.t += shift;
  for (const c of chords) c.t += shift;
  for (const c of s.sections || []) c.t += shift;
  const oldBars = s.bars;
  if (intro) {
    // 전주의 코드: 곡 첫머리 진행을 그대로 쓴다(마디 수만큼)
    const head = chords.filter((c) => c.t - shift < intro * BT).map((c) => ({ t: c.t - shift, s: c.s }));
    if (!head.length || head[0].t > 0) head.unshift({ t: 0, s: chords[0]?.s || tonic });
    chords.unshift(...head.filter((c, i) => !i || c.t > head[i - 1].t));
    s.sections = [{ t: 0, name: 'Intro' }, ...(s.sections || [])];
    if (!(s.sections[1] && s.sections[1].t === shift)) s.sections.splice(1, 0, { t: shift, name: 'Verse' });
  }
  s.bars = oldBars + intro + outro; s.minBars = s.bars;
  if (outro) {
    const t0 = (oldBars + intro) * BT;
    chords.push({ t: t0, s: tonic });
    (s.sections ||= []).push({ t: t0, name: 'Outro' });
  }
  chords.sort((a, b) => a.t - b.t);
  s.chords = chords.filter((c, i) => !i || c.t > chords[i - 1].t);
  if (s.sync) delete s.sync; // 전주가 붙으면 원곡 시간과 더는 맞지 않는다
  return normalize(s);
}

// ───────── 보이싱 ─────────
/** 코드의 구성음을 [lo, hi] 안에서, 앞 보이싱(prev)과 가장 가깝게 배치한다. top: 가장 높은 음의 한계(가락 아래) */
function voice(ch, lo, hi, prev, n = 3, top = 127) {
  const ivs = ch.intervals.slice(0, 4);
  let pcs = ivs.map((iv) => mod(ch.root + iv, 12));
  if (pcs.length > n) pcs = pcs.length === 4 ? [pcs[0], pcs[1], pcs[3]].slice(0, n) : pcs.slice(0, n); // 7화음은 5음을 뺀다
  hi = Math.min(hi, top);
  if (hi - lo < 12) lo = hi - 12;
  const center = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : (lo + hi) / 2;
  let best = null, bs = Infinity;
  for (let base = lo; base <= hi - 4; base++) {
    // base 이상에서 각 구성음을 가장 낮게 쌓는다
    const v = pcs.map((pc) => base + mod(pc - base, 12)).sort((a, b) => a - b);
    if (v[v.length - 1] > hi) continue;
    let cost = Math.abs(v.reduce((a, b) => a + b, 0) / v.length - center);
    if (prev && prev.length === v.length) { let mv = 0; for (let i = 0; i < v.length; i++) mv += Math.abs(v[i] - prev[i]); cost = mv + 0.2 * cost; }
    if (cost < bs) { bs = cost; best = v; }
  }
  return best || pcs.map((pc) => lo + mod(pc - lo, 12)).sort((a, b) => a - b);
}
const bassNote = (ch, lo = 28) => { const pc = ch.bass !== undefined ? ch.bass : ch.root; return lo + mod(pc - lo, 12); };

/**
 * @param score 악보 (notes, chords, sections, key, bpm, timeSig, tpb, beatsPerBar, bars)
 * @param {object} [o]
 * @param {string} [o.style]  ARR_STYLES의 id ('auto'면 박자·빠르기·o.styleText로 고른다)
 * @param {string[]} [o.instruments]  ARR_INSTRUMENTS의 id 목록 (없으면 스타일 기본)
 * @param {number} [o.fullness]  1 간결 · 2 보통 · 3 풍성
 * @param {number} [o.seed]
 * @returns {{style:string, instruments:string[], tracks:{id,name,gm,ch,notes:{t,d,p,v}[]}[], chords:{t,s}[], energy:number[], tags:string[], swing:boolean}}
 *   음표의 t, d는 악보 칸(16분음표) 단위이고 소수일 수 있다(스윙).
 */
export function arrange(score, o = {}) {
  const BT = barTicks(score), tpb = score.tpb, B = score.beatsPerBar, bars = score.bars;
  const style = !o.style || o.style === 'auto' ? pickStyle(score, o.styleText) : o.style;
  const fullness = Math.max(1, Math.min(3, o.fullness || 2));
  const want = (o.instruments && o.instruments.length ? o.instruments : defaultInstruments(style)).filter((id) => ARR_INSTRUMENTS.some((x) => x.id === id));
  const rand = rng((o.seed || 1) * 2654435761);
  const compound = tpb === 6;
  const swing = style === 'swing';
  const chordList = (score.chords && score.chords.length ? score.chords : harmonize(score)).map((c) => ({ t: c.t, s: c.s, c: parseChord(c.s) })).filter((c) => c.c);
  const tonicCh = parseChord(NAMES[score.key?.tonic ?? 0] + (score.key?.mode === 'minor' ? 'm' : ''));
  const chordAt = (t) => { let cur = chordList[0] || { c: tonicCh }; for (const c of chordList) { if (c.t <= t) cur = c; else break; } return cur.c; };
  // 마디별 세기
  const secs = (score.sections || []).slice().sort((a, b) => a.t - b.t);
  const firstNote = score.notes.length ? score.notes[0].t : 0;
  const lastEnd = score.notes.length ? score.notes[score.notes.length - 1].t + score.notes[score.notes.length - 1].d : bars * BT;
  const energy = [];
  for (let b = 0; b < bars; b++) {
    const t = b * BT;
    let e = 3, named = false;
    for (const s of secs) if (s.t <= t + BT / 2) { e = energyOf(s.name); named = true; }
    if (!named) e = t + BT <= firstNote ? 1 : t >= lastEnd ? 1 : b < bars * 0.3 ? 2 : 3;
    if (t + BT <= firstNote || t >= lastEnd + BT) e = Math.min(e, 1);
    e += fullness - 2;
    energy.push(Math.max(1, Math.min(4, e)));
  }
  const newSection = (b) => b === 0 || secs.some((s) => Math.floor(s.t / BT) === b) || energy[b] !== energy[b - 1];
  // 가락의 높이(반주가 가락을 가리지 않게)
  const melLow = (a, b) => { let m = 127; for (const n of score.notes) if (n.t < b && n.t + n.d > a && n.p < m) m = n.p; return m; };

  const tracks = new Map();
  const T = (id) => { if (!tracks.has(id)) tracks.set(id, []); return tracks.get(id); };
  const hum = (v, spread = 6) => Math.max(1, Math.min(127, Math.round(v + (rand() - 0.5) * 2 * spread)));
  const add = (id, t, d, p, v) => { if (d > 0.01 && t >= 0 && t < bars * BT && p >= 0 && p <= 127) T(id).push({ t: +t.toFixed(3), d: +Math.min(d, bars * BT - t).toFixed(3), p, v: hum(v) }); };
  // 박 안의 위치(박 단위 소수) → 칸. 스윙은 여기서 밀지 않는다: 악보의 스윙 표시(score.swing)가 가락과 반주를 함께 늦춘다
  const pos = (bar, beat) => bar * BT + beat * tpb;
  const use = (id) => want.includes(id);
  const lastV = {};
  for (let b = 0; b < bars; b++) {
    const e = energy[b], bs = b * BT;
    // 이 마디의 코드 구간 (박 단위로 자른다)
    const segs = [];
    for (let k = 0; k < B; k++) {
      const c = chordAt(bs + k * tpb);
      const last = segs[segs.length - 1];
      if (last && last.c === c) last.len++; else segs.push({ beat: k, len: 1, c });
    }
    const top = melLow(bs, bs + BT) - 3;
    const nextC = chordAt(bs + BT), endBar = b === bars - 1, fillBar = !endBar && newSection(b + 1) && e >= 2 && b > 0;

    // ── 베이스
    if (use('bass') && (e >= 2 || fullness >= 2)) {
      for (const sg of segs) {
        const r = bassNote(sg.c), fifth = r + (sg.c.intervals.includes(7) ? 7 : sg.c.intervals.includes(6) ? 6 : 7), third = r + (sg.c.intervals[1] || 4);
        const a = sg.beat, n = sg.len;
        const vel = 78 + 6 * e;
        if (e <= 1) { add('bass', pos(b, a), n * tpb, r, vel - 14); continue; }
        if (compound) { for (let k = 0; k < n; k++) add('bass', pos(b, a + k), tpb * (e >= 3 ? 0.66 : 0.95), k % 2 ? fifth - (fifth > 43 ? 12 : 0) : r, vel - (k % 2 ? 8 : 0)); if (e >= 3) for (let k = 0; k < n; k++) add('bass', pos(b, a + k + 2 / 3), tpb / 3, r, vel - 16); continue; }
        if (style === 'swing') { // 워킹: 근음 → 구성음 → 다음 근음으로 다가가는 음
          const nr = bassNote(a + n >= B ? nextC : sg.c), line = [r, third, fifth, nr + (nr > r ? -1 : 1)];
          for (let k = 0; k < n; k++) add('bass', pos(b, a + k), tpb * 0.92, k === n - 1 && n > 1 ? line[3] : line[k % 3], vel - (k ? 6 : 0));
        } else if (style === 'waltz' || B === 3) { add('bass', pos(b, a), tpb * Math.min(n, e >= 3 ? 1 : n), r, vel); if (e >= 4 && n >= 3) add('bass', pos(b, a + 2), tpb * 0.9, fifth - 12 < 28 ? fifth : fifth - 12, vel - 12); }
        else if (style === 'rock') { for (let k = 0; k < n * 2; k++) add('bass', pos(b, a + k / 2), tpb * 0.46, r, vel - (k % 2 ? 10 : 0)); }
        else if (style === 'dance') { for (let k = 0; k < n * 2; k++) add('bass', pos(b, a + k / 2), tpb * 0.42, k % 2 ? r + 12 : r, vel - (k % 2 ? 8 : 0)); }
        else if (style === 'trot') { for (let k = 0; k < n; k++) add('bass', pos(b, a + k), tpb * 0.85, k % 2 ? (fifth > 43 ? fifth - 12 : fifth) : r, vel - (k % 2 ? 6 : 0)); }
        else if (style === 'bossa') { for (let k = 0; k + 1 < n + 0.01; k += 2) { add('bass', pos(b, a + k), tpb * 1.45, r, vel); if (k + 1.5 < n) add('bass', pos(b, a + k + 1.5), tpb * 0.5, fifth > 43 ? fifth - 12 : fifth, vel - 10); } if (n % 2) add('bass', pos(b, a + n - 1), tpb * 0.9, r, vel - 6); }
        else if (style === 'rnb') { add('bass', pos(b, a), tpb * 0.7, r, vel); if (n >= 2) { add('bass', pos(b, a + 0.75), tpb * 0.24, r + 12, vel - 18); add('bass', pos(b, a + 1.5), tpb * 0.45, r, vel - 8); } if (n >= 4) { add('bass', pos(b, a + 2), tpb * 0.7, r, vel - 2); add('bass', pos(b, a + 2.75), tpb * 0.24, fifth, vel - 16); add('bass', pos(b, a + 3.5), tpb * 0.45, nextC ? bassNote(nextC) + (rand() < 0.5 ? -2 : 2) : r, vel - 12); } }
        else { // 발라드·팝·어쿠스틱
          add('bass', pos(b, a), tpb * (e >= 3 ? Math.min(n, 1.45) : n), r, vel);
          if (e >= 3 && n >= 2) add('bass', pos(b, a + 1.5), tpb * 0.5, r, vel - 12);
          if (e >= 3 && n >= 4) { add('bass', pos(b, a + 2), tpb * 1.45, style === 'ballad' ? fifth - (fifth > 43 ? 12 : 0) : r, vel - 4); add('bass', pos(b, a + 3.5), tpb * 0.5, bassNote(nextC) === r ? fifth - (fifth > 43 ? 12 : 0) : bassNote(nextC) + (bassNote(nextC) > r ? -2 : 2), vel - 14); }
        }
      }
    }

    // ── 드럼 (일반 MIDI 타악기 번호: 킥 36, 림 37, 스네어 38, 닫힌 하이햇 42, 열린 하이햇 46, 라이드 51, 크래시 49, 탐 45·47·50, 셰이커 70)
    if (use('drums') && e >= 2) {
      const D = (beat, p, v, len = 0.25) => add('drums', pos(b, beat), tpb * len, p, v);
      const light = e === 2, sn = light && style !== 'rock' && style !== 'dance' ? 37 : 38;
      if (newSection(b) && e >= 3 && b > 0) D(0, 49, 100, 1);
      const fillFrom = fillBar && e >= 3 ? B - 1 : 99; // 다음 구간 직전 한 박은 필인
      if (compound) {
        for (let k = 0; k < B; k++) { if (k >= fillFrom) break; for (let q = 0; q < 3; q++) D(k + q / 3, 42, q === 0 ? 70 : 52); if (k % 2 === 0) D(k, 36, 96); else D(k, sn, 92); if (!light && k % 2 === 1) D(k + 2 / 3, 36, 70); }
      } else if (style === 'waltz' || B === 3) {
        D(0, 36, 92); if (0 < fillFrom) { D(1, light ? 42 : sn, light ? 56 : 66); D(2, light ? 42 : sn, light ? 56 : 66); D(0, 51, 60, 0.5); }
      } else if (style === 'swing') {
        for (let k = 0; k < B; k++) { if (k >= fillFrom) break; D(k, 51, k % 2 ? 78 : 66); if (k % 2) { D(k + 0.5, 51, 56); D(k, 44, 70); if (!light) D(k, 38, 54); } }
        D(0, 36, 70); if (B >= 4) D(2, 36, 62);
      } else {
        const K = { ballad: [0, 2, 2.5], pop: [0, 1.5, 2], acoustic: [0, 2], rock: [0, 1.5, 2, 2.5], dance: [0, 1, 2, 3], rnb: [0, 0.75, 2, 2.5], trot: [0, 2], bossa: [0, 1.5, 2, 3.5] }[style] || [0, 2];
        for (const k of K) if (k < B && k < fillFrom) D(k, 36, k === 0 ? 100 : 86);
        for (let k = 1; k < B; k += 2) if (k < fillFrom) D(k, style === 'bossa' ? 37 : sn, light ? 72 : 98);
        if (style === 'bossa') { for (const k of b % 2 ? [1, 2.5] : [0, 1.5, 3]) if (k < fillFrom && k < B) D(k, 37, 64); }
        const step = style === 'rnb' && !light ? 0.25 : 0.5;
        for (let k = 0; k < B; k += step) {
          if (k >= fillFrom) break;
          const offbeat = Math.abs(k % 1 - 0.5) < 0.01;
          if (style === 'dance') { if (offbeat) D(k, 46, 74, 0.4); else D(k, 42, 50); }
          else if (style === 'trot') { if (offbeat) D(k, 42, 76); }
          else if (style === 'acoustic') D(k, 70, offbeat ? 44 : 56);
          else D(k, 42, k % 1 === 0 ? 72 : offbeat ? 54 : 40);
        }
      }
      if (fillFrom < 99) { // 필인: 스네어에서 탐으로 내려간다
        const steps = compound ? 3 : swing ? 3 : 4;
        for (let q = 0; q < steps; q++) D(fillFrom + q / steps, [38, 38, 47, 45][Math.min(3, Math.floor((q * 4) / steps))], 78 + q * 7);
      }
    }

    // ── 건반·기타·현악·패드 (코드 구간마다)
    for (const sg of segs) {
      const a = sg.beat, n = sg.len, ch = sg.c;
      const segTop = Math.min(top, 84);
      if (use('piano')) {
        const v = voice(ch, 52, 76, lastV.piano, ch.intervals.length >= 4 && (style === 'rnb' || style === 'swing' || style === 'bossa') ? 4 : 3, segTop); lastV.piano = v;
        const lh = bassNote(ch, 36), P = (beat, len, vel, notes = v) => { for (const p of notes) add('piano', pos(b, beat), tpb * len, p, vel); };
        const noBass = !use('bass');
        if (noBass || e <= 2) add('piano', pos(b, a), tpb * n, lh, 62 + 4 * e);
        if (e <= 1) P(a, n, 58);
        else if (compound) { // 6/8: 분산화음
          const arp = [lh + 12, v[0], v[1], v[2] ?? v[1], v[1], v[0]];
          for (let k = 0; k < n; k++) for (let q = 0; q < 3; q++) { if (e >= 3 || q !== 1 || true) add('piano', pos(b, a + k + q / 3), tpb / 3 * 1.6, arp[(k * 3 + q) % 6], q === 0 ? 70 : 56); }
        } else if (style === 'waltz' || B === 3) { for (let k = 0; k < n; k++) { if ((a + k) % 3 === 0) { if (noBass) add('piano', pos(b, a + k), tpb, lh, 74); } else P(a + k, 0.8, 58 + 3 * e); } if (n === 3 && a === 0 && e <= 2) P(0, 1, 50); }
        else if (style === 'ballad') {
          if (e === 2) { P(a, Math.min(n, 2), 60); if (n >= 4) P(a + 2, 2, 56); }
          else { const arp = [v[0], v[1], v[2] ?? v[0] + 12, v[1]]; for (let k = 0; k < n * 2; k++) add('piano', pos(b, a + k / 2), tpb * 0.9, k === 0 ? v[0] : arp[k % 4], k % 2 ? 54 : 66); P(a, Math.min(n, 2), 50, [v[v.length - 1]]); }
        } else if (style === 'swing') { P(a, 1.3, 64); if (n >= 2) P(a + 1.5, 0.4, 58); if (n >= 4) { P(a + 2, 0.4, 52); P(a + 3.5, 0.4, 60); } }
        else if (style === 'bossa') { for (const k of (b % 2 ? [0.5, 2, 3.5] : [0, 1.5, 3])) if (k >= a && k < a + n) P(k, 0.7, 60); }
        else if (style === 'trot') { for (let k = 0; k < n; k++) P(a + k + 0.5, 0.3, 66); }
        else if (style === 'dance') { for (let k = 0; k < n; k++) P(a + k + 0.5, 0.4, 68); if (e >= 4) P(a, 0.4, 60); }
        else if (style === 'rnb') { P(a, 1.2, 62); if (n >= 2) P(a + 1.5, 0.45, 56); if (n >= 4) { P(a + 2.75, 0.2, 50); P(a + 3, 0.9, 60); } }
        else if (style === 'rock') { for (let k = 0; k < n; k++) P(a + k, 0.9, 70 - (k % 2 ? 8 : 0)); }
        else { P(a, 1.4, 66); if (n >= 2) P(a + 1.5, e >= 3 ? 0.45 : 0.5, 58); if (n >= 3 && e >= 3) P(a + 2.5, 0.45, 56); if (n >= 4) P(a + 3, 0.9, 60); }
      }
      if (use('guitar') && (e >= 2 || !use('piano'))) {
        const rockish = style === 'rock';
        const v = rockish ? [bassNote(ch, 40), bassNote(ch, 40) + 7, bassNote(ch, 40) + 12] : voice(ch, 50, 69, lastV.guitar, 4, Math.min(segTop, 72)); lastV.guitar = rockish ? null : v;
        const strum = (beat, len, vel, up = false) => { const ns = up ? v.slice().reverse().slice(0, 3) : v; ns.forEach((p, i) => add('guitar', pos(b, beat) + i * 0.06, tpb * len, p, vel - i * 2)); };
        if (compound) { for (let k = 0; k < n; k++) { if (e >= 3) { strum(a + k, 0.6, 72); strum(a + k + 1 / 3, 0.3, 50, true); strum(a + k + 2 / 3, 0.3, 58); } else { const arp = [v[0], v[2] ?? v[1], v[1]]; for (let q = 0; q < 3; q++) add('guitar', pos(b, a + k + q / 3), tpb * 0.6, arp[q], q ? 54 : 66); } } }
        else if (style === 'waltz' || B === 3) { for (let k = 0; k < n; k++) { if ((a + k) % 3 === 0) add('guitar', pos(b, a + k), tpb, v[0], 70); else strum(a + k, 0.6, 58); } }
        else if (rockish) { for (let k = 0; k < n * 2; k++) strum(a + k / 2, 0.42, 84 - (k % 2 ? 10 : 0)); }
        else if (style === 'swing') { for (let k = 0; k < n; k++) strum(a + k, 0.5, k % 2 ? 68 : 56); }
        else if (style === 'trot' || style === 'dance') { for (let k = 0; k < n; k++) strum(a + k + 0.5, 0.25, 64, true); }
        else if (style === 'bossa') { for (const k of (b % 2 ? [0.5, 2, 3.5] : [0, 1.5, 3])) if (k >= a && k < a + n) strum(k, 0.8, 62); add('guitar', pos(b, a), tpb, v[0] - (v[0] > 52 ? 12 : 0), 60); }
        else if (style === 'ballad' && e <= 3) { const arp = [v[0], v[2], v[1], v[3] ?? v[2], v[1], v[2], v[1], v[2]]; for (let k = 0; k < n * 2; k++) add('guitar', pos(b, a + k / 2), tpb * 1.2, arp[k % 8], k % 2 ? 52 : 64); }
        else { // 통기타 스트럼: 내려–·–내려 올려–·올려 내려 올려
          for (const [k, up, vel] of [[0, 0, 76], [1, 0, 66], [1.5, 1, 54], [2.5, 1, 58], [3, 0, 66], [3.5, 1, 54]]) if (k >= 0 && k < n && (e >= 3 || !up)) strum(a + k, 0.5, vel + (e - 3) * 4, !!up);
        }
      }
      if (use('strings') && (e >= 3 || (e >= 2 && fullness >= 3) || (!use('piano') && !use('guitar') && !use('pad')))) {
        const v = voice(ch, 55, 79, lastV.strings, 3, Math.min(segTop + 3, 84)); lastV.strings = v;
        for (const p of v) add('strings', pos(b, a), tpb * n * 0.98, p, 52 + 5 * e);
        if (e >= 4 && v[v.length - 1] + 12 <= 88) add('strings', pos(b, a), tpb * n * 0.98, v[0] + 12 > segTop ? v[0] - 12 : v[0] + 12, 50);
      } else lastV.strings = null;
      if (use('pad')) {
        const v = voice(ch, 48, 67, lastV.pad, 3, 70); lastV.pad = v;
        for (const p of v) add('pad', pos(b, a), tpb * n * 0.99, p, 40 + 5 * e);
      }
    }
  }

  // ── 대선율: 가락이 길게 끌거나 쉴 때만 움직인다(가락이 바쁠 때는 쉰다)
  if (use('counter')) {
    const scale = (score.key?.mode === 'minor' ? MINOR : MAJ).map((x) => mod((score.key?.tonic ?? 0) + x, 12));
    const med = (() => { const ps = score.notes.map((n) => n.p).sort((x, y) => x - y); return ps.length ? ps[ps.length >> 1] : 67; })();
    const center = med + (med < 64 ? 12 : 7);
    const near = (pcs, target) => { let best = target, bd = 99; for (let p = target - 7; p <= target + 7; p++) if (pcs.includes(mod(p, 12)) && Math.abs(p - target) < bd) { bd = Math.abs(p - target); best = p; } return best; };
    const gaps = [];
    const ns = score.notes;
    for (let i = 0; i < ns.length; i++) {
      const n = ns[i], end = n.t + n.d, nextT = i + 1 < ns.length ? ns[i + 1].t : bars * BT;
      if (n.d >= 2 * tpb) gaps.push([n.t + tpb, end, n.p]);              // 긴 음: 한 박 뒤부터
      if (nextT - end >= 2 * tpb) gaps.push([end, Math.min(nextT, end + BT), n.p]); // 쉼표
    }
    let last = center;
    for (const [a, z, mp] of gaps) {
      const bar = Math.floor(a / BT);
      if ((energy[bar] || 1) < 3) continue;
      const stepLen = compound ? tpb / 3 * 1 : tpb / 2;
      let t = Math.ceil(a / stepLen) * stepLen, k = 0;
      const dir = last > center ? -1 : 1;
      while (t + stepLen <= z + 0.01 && k < 6) {
        const pcs = chordAt(t).intervals.map((iv) => mod(chordAt(t).root + iv, 12));
        let p = k % 2 === 0 ? near(pcs, last + dir * (k ? 2 : 0)) : near(scale, last + dir * 2);
        if (Math.abs(p - mp) % 12 === 1 || Math.abs(p - mp) % 12 === 11) p = near(pcs, p + dir * 2); // 가락과 반음으로 부딪치지 않게
        const lastOne = t + 2 * stepLen > z + 0.01 || k === 5;
        add('counter', t, lastOne ? Math.min(z - t, 2 * tpb) : stepLen * 0.95, Math.max(55, Math.min(96, p)), 62);
        last = p; t += stepLen; k++;
      }
    }
  }

  // ── 전주: 편곡 악기가 곡의 첫 가락을 미리 들려준다
  const introBars = o.introBars ?? score.arr?.intro ?? 0;
  if (introBars && score.notes.length) {
    const shift = introBars * BT, lead = use('piano') ? 'piano' : use('guitar') ? 'guitar' : use('strings') ? 'strings' : null;
    if (lead) for (const n of score.notes) { if (n.t >= shift + introBars * BT) break; add(lead, n.t - shift, n.d * 0.95, n.p + (lead === 'guitar' && n.p > 76 ? -12 : 0), 84); }
  }

  const out = [];
  let chn = 1;
  for (const inst of ARR_INSTRUMENTS) {
    const notes = tracks.get(inst.id);
    if (!notes || !notes.length) continue;
    notes.sort((x, y) => x.t - y.t || x.p - y.p);
    out.push({ id: inst.id, name: inst.name, gm: inst.gm, ch: inst.id === 'drums' ? 9 : chn++, notes });
    if (chn === 9) chn++;
  }
  const tags = [STYLE_TAG[style], ...out.map((t) => ARR_INSTRUMENTS.find((x) => x.id === t.id).tag)];
  if (style === 'rock') { const g = tags.indexOf('acoustic guitar'); if (g >= 0) tags[g] = 'electric guitar'; }
  // swing: 이 편곡은 스윙으로 연주해야 한다(악보에 스윙 표시가 없으면 부르는 쪽에서 score.swing을 붙인다)
  return { style, instruments: out.map((t) => t.id), tracks: out, chords: chordList.map((c) => ({ t: c.t, s: c.s })), energy, tags, swing: swing && !compound && tpb === 4 };
}

// ───────── MIDI (가락 + 편곡 트랙) ─────────
function vlq(n) { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; }
function midiTrack(evts, name) {
  evts.sort((a, b) => a.t - b.t || a.o - b.o);
  const bytes = [];
  if (name) { const nm = [...new TextEncoder().encode(name)]; bytes.push(0, 0xff, 0x03, ...vlq(nm.length), ...nm); }
  let last = 0;
  for (const e of evts) { bytes.push(...vlq(Math.max(0, e.t - last)), ...e.b); last = Math.max(last, e.t); }
  bytes.push(0, 0xff, 0x2f, 0);
  return [0x4d, 0x54, 0x72, 0x6b, (bytes.length >>> 24) & 255, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255, ...bytes];
}
/** 가락과 편곡 트랙을 한 MIDI 파일(형식 1)로. 음악 프로그램(개러지밴드·로직 등)에서 악기별로 고칠 수 있다 */
export function arrangementMidi(score, arr) {
  const PPQ = 480, TK = 120; // 16분음표 = 120
  const quarterBpm = (score.bpm * score.tpb) / 4, us = Math.round(60000000 / quarterBpm);
  const tracks = [midiTrack([
    { t: 0, o: 0, b: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] },
    { t: 0, o: 0, b: [0xff, 0x58, 4, score.timeSig[0], Math.round(Math.log2(score.timeSig[1])), 24, 8] },
  ])];
  const at = swingOf(score) ? (k) => swingWarp(score, k / score.tpb) * score.tpb * TK : (k) => k * TK; // 스윙이면 엇박을 늦춘다
  const mel = [{ t: 0, o: 0, b: [0xc0, 52] }]; // 가락: 합창 '아' 음색
  for (const n of score.notes) { mel.push({ t: Math.round(at(n.t)), o: 2, b: [0x90, n.p, 100] }); mel.push({ t: Math.round(at(n.t + n.d)), o: 1, b: [0x80, n.p, 0] }); }
  tracks.push(midiTrack(mel, 'Melody'));
  for (const tr of arr.tracks) {
    const ch = tr.ch & 15, ev = [];
    if (ch !== 9) ev.push({ t: 0, o: 0, b: [0xc0 | ch, Math.max(0, tr.gm)] });
    for (const n of tr.notes) { const a = Math.round(at(n.t)), z = Math.max(a + 10, Math.round(at(n.t + n.d))); ev.push({ t: a, o: 2, b: [0x90 | ch, n.p, n.v] }); ev.push({ t: z, o: 1, b: [0x80 | ch, n.p, 0] }); }
    tracks.push(midiTrack(ev, { piano: 'Piano', guitar: 'Guitar', bass: 'Bass', drums: 'Drums', strings: 'Strings', pad: 'Pad', counter: 'Flute' }[tr.id] || tr.id));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255];
  return new Uint8Array([...head, ...tracks.flat()]);
}

/** 화면·요청에서 받은 편곡 설정을 안전한 값으로 다듬는다. 꺼져 있으면 null */
export function cleanArrange(a) {
  if (!a || typeof a !== 'object' || a.on === false) return null;
  const style = ARR_STYLES.some((x) => x.id === a.style) ? a.style : 'auto';
  const ids = ARR_INSTRUMENTS.map((x) => x.id);
  const instruments = Array.isArray(a.instruments) ? [...new Set(a.instruments.filter((x) => ids.includes(x)))] : [];
  const n = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
  return { on: true, style, instruments, fullness: n(a.fullness, 1, 3, 2), intro: n(a.intro, 0, 8, 0), outro: n(a.outro, 0, 8, 0) };
}
