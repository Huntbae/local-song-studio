// 평가 지표. 무엇을 재는지 분명히 하려고, 지표마다 "분자 / 분모"를 그대로 돌려준다.
import { layout, barTicks, toAbc, toMusicXML, toMidi, sanitize, tickToTime } from '../../web/score-core.js';
import { parseLyrics, splitWord } from '../../server/dsp/lyrics.mjs';

const median = (a) => { const s = Float32Array.from(a).sort(); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

/** 1) 악보가 악보로서 온전한가 (확인 항목 수 / 통과 수) */
export function structure(score) {
  const checks = [];
  const ok = (name, cond, detail = '') => checks.push({ name, ok: !!cond, detail: cond ? '' : String(detail).slice(0, 200) });
  const ns = score.notes || [], BT = barTicks(score);
  ok('음표가 있음', ns.length > 0);
  ok('음표 값이 정수이고 길이가 0보다 큼', ns.every((n) => Number.isInteger(n.t) && Number.isInteger(n.d) && Number.isInteger(n.p) && n.d > 0 && n.t >= 0), JSON.stringify(ns.find((n) => !(Number.isInteger(n.t) && Number.isInteger(n.d) && n.d > 0 && n.t >= 0))));
  let ov = 0; for (let i = 1; i < ns.length; i++) if (ns[i].t < ns[i - 1].t + ns[i - 1].d) ov++;
  ok('음표가 시간순이고 겹치지 않음', ov === 0, ov + '곳');
  ok('음높이가 사람 목소리 범위(36~96)', ns.every((n) => n.p >= 36 && n.p <= 96), JSON.stringify(ns.filter((n) => n.p < 36 || n.p > 96).slice(0, 3)));
  const end = ns.length ? ns[ns.length - 1].t + ns[ns.length - 1].d : 0;
  ok('모든 음표가 마디 안에 있음', end <= score.bars * BT, `${end} > ${score.bars * BT}`);
  const cs = score.chords || [];
  ok('코드가 시간순이고 마디 안에 있음', cs.every((c, i) => c.t >= 0 && c.t < score.bars * BT && (!i || c.t > cs[i - 1].t) && typeof c.s === 'string' && c.s));
  ok('조·빠르기·박자 값이 바름', score.key && score.key.tonic >= 0 && score.key.tonic < 12 && ['major', 'minor'].includes(score.key.mode) && score.bpm >= 30 && score.bpm <= 260 && Array.isArray(score.timeSig));
  let wrong = 0, tok = 0;
  try {
    for (const b of layout(score)) { let sum = 0, pos = b.start; for (const t of b.tokens) { if (t.t !== pos) wrong++; sum += t.d; pos += t.d; tok++; } if (sum !== BT) wrong++; }
    ok('모든 마디의 길이 합이 박자와 같음', wrong === 0, wrong + '곳');
  } catch (e) { ok('모든 마디의 길이 합이 박자와 같음', false, e.message); }
  for (const [name, fn] of [['ABC 악보로 그릴 수 있음', () => toAbc(score).abc.length > 50], ['MusicXML로 내보낼 수 있음', () => /<score-partwise/.test(toMusicXML(score))], ['MIDI로 내보낼 수 있음', () => toMidi(score).length > 30]]) {
    try { ok(name, fn()); } catch (e) { ok(name, false, e.message); }
  }
  try { const s2 = sanitize(JSON.parse(JSON.stringify(score))); ok('저장 검사(sanitize)를 거쳐도 음표가 그대로', s2.notes.length === ns.length && s2.notes.every((n, i) => n.t === ns[i].t && n.d === ns[i].d && n.p === ns[i].p && (n.l || '') === (ns[i].l || '')), `${s2.notes.length} vs ${ns.length}`); } catch (e) { ok('저장 검사(sanitize)를 거쳐도 음표가 그대로', false, e.message); }
  const uis = ns.filter((n) => n.ui !== undefined).map((n) => n.ui);
  ok('가사가 원래 순서대로 붙음', uis.every((u, i) => !i || u > uis[i - 1]), '순서 뒤집힘');
  return { checks, pass: checks.filter((c) => c.ok).length, total: checks.length };
}

/** 2) 음표가 노래와 같은 음인가. track: 음높이 추적 결과, secOf(tick) */
export function pitch(score, track, tuning, secOf) {
  const { midi, hopSec } = track;
  const ns = score.notes || [];
  let nOk = 0, nAll = 0, dOk = 0, dAll = 0, ghost = 0, off1 = 0, octave = 0;
  const covered = new Uint8Array(midi.length), noteOf = new Float32Array(midi.length).fill(NaN);
  const bad = [];
  for (const n of ns) {
    const a = Math.max(0, Math.round(secOf(n.t) / hopSec)), b = Math.min(midi.length, Math.round(secOf(n.t + n.d) / hopSec));
    const v = [];
    for (let i = a; i < b; i++) { covered[i] = 1; noteOf[i] = n.p; if (midi[i] === midi[i]) v.push(midi[i] - tuning); }
    if (v.length < Math.max(2, 0.25 * (b - a))) { ghost++; continue; } // 노래가 거의 없는 자리의 음표
    const med = median(v), d = Math.abs(med - n.p);
    nAll++; dAll += n.d;
    if (d <= 0.5) { nOk++; dOk += n.d; } else { if (d <= 1.5) off1++; if (Math.abs(d - 12) <= 0.6) octave++; if (bad.length < 12) bad.push({ t: n.t, p: n.p, sung: +med.toFixed(2), l: n.l }); }
  }
  // 노래가 있는 시간(0.1초 넘게 이어진 소리) 가운데 음표가 덮은 비율, 그 가운데 같은 음(±0.6)인 비율
  let voiced = 0, cov = 0, same = 0;
  const minRun = Math.round(0.1 / hopSec);
  for (let i = 0; i < midi.length;) {
    if (midi[i] !== midi[i]) { i++; continue; }
    let j = i; while (j < midi.length && midi[j] === midi[j]) j++;
    if (j - i >= minRun) for (let k = i; k < j; k++) { voiced++; if (covered[k]) cov++; if (Math.abs(midi[k] - tuning - noteOf[k]) <= 0.6) same++; }
    i = j;
  }
  return { notes: ns.length, noteOk: nOk, noteAll: nAll, durOk: dOk, durAll: dAll, ghost, off1, octave, voiced, covered: cov, same, bad };
}

/** Suno가 준 단어 시각 → 가사 단위 번호. 반환: [{ui, start, end, word}] (단어의 첫 음절 기준) */
export function mapRefWords(lyrics, words) {
  const units = parseLyrics(lyrics);
  const out = []; let u = 0, miss = 0;
  for (const w of words) {
    const parts = splitWord(String(w.word || '').replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*$/, ' '));
    if (!parts.length) continue;
    // 같은 음절이 나올 때까지 조금 앞을 본다(괄호·태그 차이)
    let at = -1;
    for (let k = u; k < Math.min(units.length, u + 6); k++) if (units[k].s === parts[0]) { at = k; break; }
    if (at < 0) { miss++; continue; }
    if (w.success !== false && w.start_s != null) out.push({ ui: at, start: w.start_s, end: w.end_s, word: parts.join(''), n: parts.length });
    u = at + parts.length;
  }
  return { refs: out, units, miss };
}

/** 3) 가사가 음표에 제대로 붙었는가 */
export function lyric(score, units, secOf, refs = [], times = null) {
  const byUi = new Map();
  let shared = 0;
  for (const n of score.notes || []) if (n.ui !== undefined) { byUi.set(n.ui, n); for (const u of n.um || []) { if (!byUi.has(u)) { byUi.set(u, n); shared++; } } }
  const placed = byUi.size, total = units.length;
  // 노랫말이 붙은 음표에 실제로 소리가 있는가는 pitch() 쪽에서 본다
  let inRef = 0, r15 = 0, r30 = 0, r50 = 0, refMiss = 0; const dts = [], far = [];
  for (const r of refs) {
    const n = byUi.get(r.ui);
    inRef++;
    if (!n) { refMiss++; if (far.length < 12) far.push({ word: r.word, ref: +r.start.toFixed(2), score: null }); continue; }
    const dt = secOf(n.t) - r.start; dts.push(dt);
    const ad = Math.abs(dt);
    if (ad <= 0.15) r15++; if (ad <= 0.3) r30++; if (ad <= 0.5) r50++; else if (far.length < 12) far.push({ word: r.word, ref: +r.start.toFixed(2), score: +secOf(n.t).toFixed(2) });
  }
  let a15 = 0, aAll = 0;
  if (times) for (const [ui, n] of byUi) { const tm = times[ui]; if (tm && tm.t != null) { aAll++; if (Math.abs(secOf(n.t) - tm.t) <= 0.15) a15++; } }
  const med = dts.length ? median(dts) : 0;
  return { total, placed, shared, refWords: inRef, refMiss, ref15: r15, ref30: r30, ref50: r50, refMedianMs: Math.round(med * 1000), refMeanAbsMs: dts.length ? Math.round(1000 * dts.reduce((x, y) => x + Math.abs(y), 0) / dts.length) : 0, alignAll: aAll, align15: a15, far };
}

/**
 * 기준 시각 만들기: Suno가 준 글자 조각별 시각(aligned_lyrics)을 가사 음절 번호에 맞춘다.
 * Suno의 시각도 자동으로 맞춘 것이라 틀린 곳이 있다. 그래서 받아쓰기(asr)가 들은 시각과 0.5초 안에서 서로 맞는 곳만 '믿을 만한 기준'(trust)으로 표시한다.
 * @returns {{refs:{ui,start,trust,lineFirst}[], bias:number}}  bias = 받아쓰기 − Suno 의 중앙값(초)
 */
export function buildRefs(lyrics, sunoLines, asrTimes = null) {
  const units = parseLyrics(lyrics);
  const norm = (x) => String(x).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  // 가사 음절을 글자 줄로 펴고, 글자마다 음절 번호를 적어 둔다
  let flat = ''; const owner = [], firstCh = [];
  units.forEach((u, i) => { const t = norm(u.s); firstCh[i] = flat.length; for (const ch of t) { flat += ch; owner.push(i); } });
  const refs = []; let pos = 0; const seen = new Set();
  for (const ln of sunoLines || []) {
    for (const w of ln.words || []) {
      const t = norm(w.text);
      if (!t) continue;
      // 이 조각이 가사의 어디인지: 지금 자리에서 조금 앞까지만 찾는다(같은 구절이 되풀이되므로 멀리 찾지 않는다)
      let at = -1;
      for (let k = pos; k <= Math.min(flat.length - t.length, pos + 12); k++) if (flat.startsWith(t, k)) { at = k; break; }
      if (at < 0) continue;
      const ui = owner[at];
      if (firstCh[ui] === at && !seen.has(ui) && w.start_s != null) { seen.add(ui); refs.push({ ui, start: w.start_s, end: w.end_s, line: units[ui].line }); }
      pos = at + t.length;
    }
  }
  refs.forEach((r, i) => { r.lineFirst = !i || refs[i - 1].line !== r.line; });
  let bias = 0;
  if (asrTimes) {
    const d = []; for (const r of refs) { const tm = asrTimes[r.ui]; if (tm && tm.t != null && tm.conf >= 0.6) d.push(tm.t - r.start); }
    bias = d.length ? median(d) : 0;
    for (const r of refs) { const tm = asrTimes[r.ui]; r.trust = !!(tm && tm.t != null && tm.conf >= 0.6 && Math.abs(tm.t - r.start - bias) <= 0.5); r.asr = tm && tm.t != null ? tm.t : null; }
  }
  return { refs, units, bias };
}

/** 3-2) 가사가 붙은 음표의 시작이 기준 시각과 맞는가. refs: buildRefs 결과. 전체적인 치우침(중앙값)은 빼고 잰다(기준과 우리의 '음절 시작' 정의가 조금 달라서) */
export function lyricRef(score, secOf, refs) {
  const byUi = new Map(); for (const n of score.notes || []) if (n.ui !== undefined) { byUi.set(n.ui, n); for (const u of n.um || []) if (!byUi.has(u)) byUi.set(u, n); }
  const d = []; for (const r of refs) { const n = byUi.get(r.ui); if (n) d.push(secOf(n.t) - r.start); }
  const bias = d.length ? median(d) : 0;
  const c = { n: 0, miss: 0, w30: 0, w50: 0, tn: 0, tmiss: 0, t15: 0, t30: 0, t50: 0, biasMs: Math.round(bias * 1000), bad: [] };
  for (const r of refs) {
    const n = byUi.get(r.ui), dt = n ? Math.abs(secOf(n.t) - r.start - bias) : null;
    c.n++; if (dt == null) c.miss++; else { if (dt <= 0.3) c.w30++; if (dt <= 0.5) c.w50++; }
    if (!r.trust) continue;
    c.tn++; if (dt == null) c.tmiss++; else { if (dt <= 0.15) c.t15++; if (dt <= 0.3) c.t30++; if (dt <= 0.5) c.t50++; }
    if ((dt == null || dt > 0.5) && c.bad.length < 30) c.bad.push({ ui: r.ui, line: r.line, ref: +r.start.toFixed(2), ours: n ? +secOf(n.t).toFixed(2) : null });
  }
  return c;
}
