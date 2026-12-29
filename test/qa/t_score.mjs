// 악보 처리 시험: 정리(sanitize) · 마디 나누기 · ABC · MusicXML · MIDI · 조옮김 · 가사 음절 · 악보 짓기
//   node test/qa/t_score.mjs        (서버 없이 돈다)
import { ok, section, report, rng } from './lib.mjs';
import * as C from '../../web/score-core.js';
import { composeScore } from '../../server/compose.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';

const OUT = process.env.OUT || '';
const N = +(process.env.N || 400);
const rand = rng(20261229);
const ri = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const safe = (f) => { try { return { v: f() }; } catch (e) { return { e }; } };

const TS = [[4, 4], [3, 4], [6, 8], [2, 4], [2, 2], [5, 4], [7, 8], [9, 8], [12, 8], [3, 8], [5, 8], [1, 4], [16, 16], [3, 2], [4, 1], [1, 16], [16, 4]];
const CHORDS = ['C', 'Am', 'F', 'G7', 'Dm7', 'Em', 'Bb', 'F#m', 'C#dim', 'Gsus4', 'Cmaj7', 'D/F#', 'Ebmaj9', 'Am7b5', 'Bdim7', 'Caug', 'G/B', 'Asus2', 'Cadd9', 'E7', 'Abm6', 'Fm9', 'C6', 'CmMaj7', 'G9', 'D♭', 'F♯m7'];
const LYR = ['가', '나', '다', '사랑', 'love', 'ing', "don't", '春', 'é', '하늘', 'a-b', '별*', 'x|y', '"q"', '<b>', '&', '100%', 'la la', '~', '\\', '눈_물', '(우)', '🎵'];
const CLEFS = ['treble', 'treble-8', 'treble+8', 'bass'];

/** 무작위 악보(올바른 모양) */
function randomScore(opt = {}) {
  const ts = opt.ts || pick(TS);
  const m = C.meterOf(ts[0], ts[1]);
  const BT = m.beatsPerBar * m.tpb;
  const bars = opt.bars || ri(1, 24);
  const notes = [];
  let t = rand() < 0.3 ? ri(0, BT) : 0;
  const density = rand();
  while (t < bars * BT) {
    if (rand() < 0.25 * (1 - density)) { t += ri(1, BT); continue; }
    const d = rand() < 0.1 ? ri(1, BT * 3) : pick([1, 1, 2, 2, 2, 3, 4, 4, 6, 8, 12, 16, 5, 7]);
    const n = { t, d, p: rand() < 0.05 ? ri(12, 120) : ri(48, 84) };
    if (rand() < 0.7) { n.l = pick(LYR); if (rand() < 0.2) n.h = true; }
    notes.push(n);
    t += d + (rand() < 0.3 ? ri(0, 6) : 0);
  }
  const chords = [], sections = [];
  for (let b = 0; b < bars; b++) {
    if (rand() < 0.6) chords.push({ t: b * BT + (rand() < 0.2 ? ri(0, BT - 1) : 0), s: pick(CHORDS) });
    if (rand() < 0.15) sections.push({ t: b * BT + (rand() < 0.1 ? ri(0, BT - 1) : 0), name: pick(['Verse 1', '후렴', 'Bridge', 'A', '간주 "x"', '<Intro>', '50% & more']) });
  }
  const s = { v: 1, key: { tonic: ri(0, 11), mode: pick(['major', 'minor']) }, timeSig: ts, bpm: ri(20, 300), grid: pick([1, 2, 4]), clef: opt.clef || pick(CLEFS), layout: opt.layout || pick(['piano', 'lead']), title: pick(['시험곡', 'A & B', '<곡>', '"따옴표"', '100% 봄', '']), notes, chords, sections };
  if (rand() < 0.3) { const beats = []; let x = rand() * 2; for (let i = 0; i < bars * m.beatsPerBar + 2; i++) { beats.push(+x.toFixed(4)); x += 0.2 + rand() * 0.8; } s.sync = { beats }; }
  return s;
}

/** 쓰레기 값 */
function junk(depth = 0) {
  const r = rand();
  if (r < 0.08) return null;
  if (r < 0.14) return undefined;
  if (r < 0.26) return pick([0, -1, 1, 1.5, NaN, Infinity, -Infinity, 1e308, -1e308, 2 ** 53, 0.000001, 4, 16, 120, 9999999]);
  if (r < 0.40) return pick(['', 'a', '가나다', '4/4', '\u0000\u0001', ' '.repeat(50), 'x'.repeat(5000), '<script>', '../../etc', '\ud800', '１２３', 'major', 'minor', 'treble', 'bass', '[]', '{}']);
  if (r < 0.46) return rand() < 0.5;
  if (depth > 3) return 1;
  if (r < 0.72) return Array.from({ length: ri(0, 6) }, () => junk(depth + 1));
  const o = {};
  for (const k of ['t', 'd', 'p', 'l', 'h', 's', 'name', 'tonic', 'mode', 'beats', 'notes', 'chords', 'sections', 'key', 'timeSig', 'bpm', 'grid', 'clef', 'layout', 'title', 'minBars', 'sync', 'bars', 'tpb', 'beatsPerBar', '__proto__x', 'constructor']) if (rand() < 0.3) o[k] = junk(depth + 1);
  return o;
}
function junkScore() {
  const base = rand() < 0.5 ? randomScore() : {};
  const s = JSON.parse(JSON.stringify(base));
  for (const k of ['key', 'timeSig', 'bpm', 'grid', 'clef', 'layout', 'title', 'notes', 'chords', 'sections', 'minBars', 'sync', 'bars', 'tpb', 'beatsPerBar']) if (rand() < 0.35) s[k] = junk();
  if (Array.isArray(s.notes) && rand() < 0.6) for (let i = 0; i < ri(1, 8); i++) s.notes.splice(ri(0, s.notes.length), 0, junk(2));
  if (Array.isArray(s.notes) && rand() < 0.3) for (const n of s.notes) if (n && typeof n === 'object' && rand() < 0.3) n[pick(['t', 'd', 'p', 'l', 'h'])] = junk(3);
  return s;
}

/** 정리된 악보가 지켜야 할 것 */
function invariants(s) {
  const BT = s.beatsPerBar * s.tpb;
  const m = C.meterOf(s.timeSig[0], s.timeSig[1]);
  if (s.tpb !== m.tpb || s.beatsPerBar !== m.beatsPerBar) return '박자 구조 불일치';
  if (!(Number.isInteger(s.bars) && s.bars >= 1 && s.bars <= C.MAX_BARS)) return '마디 수 ' + s.bars;
  if (!(s.bpm >= 20 && s.bpm <= 300)) return 'bpm ' + s.bpm;
  if (!(Number.isInteger(s.key.tonic) && s.key.tonic >= 0 && s.key.tonic < 12 && ['major', 'minor'].includes(s.key.mode))) return '조';
  if (!CLEFS.includes(s.clef) || !['piano', 'lead'].includes(s.layout)) return '음자리표/형식';
  let prevEnd = 0, prevT = -1;
  for (const n of s.notes) {
    if (![n.t, n.d, n.p].every(Number.isInteger)) return '정수 아님 ' + JSON.stringify(n);
    if (n.t <= prevT) return '순서 ' + JSON.stringify(n);
    if (n.t < prevEnd) return '겹침 ' + JSON.stringify(n);
    if (n.d < 1 || n.p < 12 || n.p > 120) return '범위 ' + JSON.stringify(n);
    if (n.t + n.d > s.bars * BT) return '마디 밖 ' + JSON.stringify(n);
    if ('l' in n && (typeof n.l !== 'string' || !n.l || n.l.length > 40 || /[\u0000-\u001f]/.test(n.l))) return '가사 ' + JSON.stringify(n);
    if ('h' in n && n.h !== true) return 'h';
    prevT = n.t; prevEnd = n.t + n.d;
  }
  let pt = -1;
  for (const c of s.chords) { if (!Number.isInteger(c.t) || c.t < pt || c.t >= s.bars * BT || typeof c.s !== 'string' || !c.s) return '코드 ' + JSON.stringify(c); pt = c.t; }
  pt = -1;
  for (const c of s.sections) { if (!Number.isInteger(c.t) || c.t < pt || c.t >= s.bars * BT || typeof c.name !== 'string' || !c.name) return '구간 ' + JSON.stringify(c); pt = c.t; }
  if (s.sync) { const b = s.sync.beats; if (!Array.isArray(b) || b.length < 2) return 'sync 길이'; for (let i = 0; i < b.length; i++) if (!Number.isFinite(b[i]) || (i && b[i] <= b[i - 1])) return 'sync 순서'; }
  if ('showLyrics' in s && s.showLyrics !== false) return 'showLyrics';
  if (JSON.stringify(JSON.parse(JSON.stringify(s))) !== JSON.stringify(s)) return 'JSON으로 옮기면 달라짐';
  return '';
}

const OKV = new Set([32, 24, 16, 12, 8, 6, 4, 3, 2, 1]);
function checkLayout(s) {
  const BT = s.beatsPerBar * s.tpb;
  const bars = C.layout(s);
  if (bars.length !== s.bars) return `마디 수 ${bars.length}≠${s.bars}`;
  const got = new Map(), firsts = new Map();
  for (const b of bars) {
    let cur = b.start;
    for (const k of b.tokens) {
      if (k.t !== cur) return `마디 ${b.index}: 빈틈/겹침 t=${k.t} cur=${cur}`;
      if (!(k.full ? k.d === BT : OKV.has(k.d))) return `마디 ${b.index}: 적을 수 없는 길이 ${k.d}`;
      if (!k.rest) { got.set(k.ni, (got.get(k.ni) || 0) + k.d); if (k.first) firsts.set(k.ni, (firsts.get(k.ni) || 0) + 1); if (k.p !== s.notes[k.ni].p) return '음높이 다름'; }
      cur += k.d;
    }
    if (cur !== b.start + BT) return `마디 ${b.index}: 길이 합 ${cur - b.start}≠${BT}`;
  }
  for (let i = 0; i < s.notes.length; i++) { if (got.get(i) !== s.notes[i].d) return `음표 ${i}: 길이 ${got.get(i)}≠${s.notes[i].d}`; if (firsts.get(i) !== 1) return `음표 ${i}: 첫 조각 ${firsts.get(i)}개`; }
  const lh = C.leftHand(s);
  if (lh.length !== s.bars) return '왼손 마디 수';
  for (let b = 0; b < lh.length; b++) { let cur = b * BT; for (const k of lh[b]) { if (k.t !== cur) return `왼손 마디 ${b}: 빈틈`; cur += k.d; } if (cur !== (b + 1) * BT) return `왼손 마디 ${b}: 길이 합`; }
  return '';
}

/** ABC 한 줄(성부)의 마디별 길이 합 */
function abcBars(line) {
  const out = [];
  let i = 0, sum = 0;
  const numAt = () => { let j = i; while (j < line.length && /[0-9]/.test(line[j])) j++; const n = j > i ? +line.slice(i, j) : 1; i = j; return n; };
  while (i < line.length) {
    const ch = line[i];
    if (ch === '"') { const j = line.indexOf('"', i + 1); if (j < 0) throw new Error('따옴표가 닫히지 않음'); i = j + 1; continue; }
    if (ch === '|') { out.push(sum); sum = 0; i++; if (line[i] === ']') i++; continue; }
    if (ch === ' ' || ch === '-') { i++; continue; }
    if (ch === '[') { const j = line.indexOf(']', i); if (j < 0) throw new Error('화음이 닫히지 않음'); if (!/^(\^{1,2}|_{1,2}|=)?[A-Ga-g][,']*((\^{1,2}|_{1,2}|=)?[A-Ga-g][,']*)*$/.test(line.slice(i + 1, j))) throw new Error('화음 내용: ' + line.slice(i, j + 1)); i = j + 1; sum += numAt(); continue; }
    if (ch === 'z') { i++; sum += numAt(); continue; }
    const m = /^(\^{1,2}|_{1,2}|=)?[A-Ga-g][,']*/.exec(line.slice(i));
    if (!m) throw new Error(`알 수 없는 글자 "${line.slice(i, i + 12)}"`);
    i += m[0].length; sum += numAt();
  }
  if (sum) throw new Error('마디줄 없이 끝남');
  return out;
}
function checkAbc(s) {
  const BT = s.beatsPerBar * s.tpb;
  for (const opts of [{}, { layout: 'lead' }, { layout: 'piano' }, { showChords: false, showLyrics: false, showTitle: false, showTempo: false, barNumbers: false }, { barsPerLine: 2, lineBudget: 20, subtitle: '악보 "부제"' }]) {
    const r = C.toAbc(s, opts);
    if (typeof r.abc !== 'string' || !r.abc.startsWith('X:1\n')) return '머리말';
    const lines = r.abc.split('\n');
    if (lines.filter((l) => /^M:/.test(l)).length !== 1 || lines.filter((l) => /^K:/.test(l)).length !== 1 || !lines.includes('L:1/16')) return '머리말 줄';
    let voice = 'RH', inBody = false;
    const sums = { RH: [], LH: [] };
    for (const l of lines) {
      if (/^K:/.test(l)) { inBody = true; continue; }
      if (!inBody || !l) continue;
      if (l === 'V:RH' || l === 'V:LH') { voice = l.slice(2); continue; }
      if (l.startsWith('w: ')) { if (/[\n\r]/.test(l)) return '가사 줄'; continue; }
      let bars; try { bars = abcBars(l); } catch (e) { return e.message; }
      sums[voice].push(...bars);
    }
    if (sums.RH.length !== s.bars) return `마디 수 ${sums.RH.length}≠${s.bars}`;
    if (sums.RH.some((x) => x !== BT)) return '마디 길이 합(오른손) ' + sums.RH.join(',');
    if (r.layout === 'piano') { if (sums.LH.length !== s.bars || sums.LH.some((x) => x !== BT)) return '마디 길이 합(왼손) ' + sums.LH.join(','); } else if (sums.LH.length) return '왼손이 있으면 안 됨';
    for (const k of r.tokens) { const piece = r.abc.slice(k.start, k.end); if (!piece || (k.rest ? !/z\d*$/.test(piece) : !/[A-Ga-g][,']*\d*-?$/.test(piece))) return `조각 위치 "${piece}"`; }
    if (r.tokens.filter((k) => !k.rest && k.first).length !== s.notes.length) return '음표 수';
  }
  return '';
}

/** 아주 간단한 XML 읽기(꼬리표 짝 확인) */
function parseXml(x) {
  const root = { name: '#root', kids: [], text: '' };
  const stack = [root];
  const re = /<\?[^?]*\?>|<!DOCTYPE[^>]*>|<\/([A-Za-z][\w-]*)\s*>|<([A-Za-z][\w-]*)((?:\s+[\w-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/g;
  let m, pos = 0;
  while ((m = re.exec(x))) {
    if (m.index !== pos) throw new Error('읽을 수 없는 자리 ' + x.slice(pos, pos + 40));
    pos = re.lastIndex;
    if (m[1]) { const top = stack.pop(); if (top.name !== m[1]) throw new Error(`짝이 안 맞음 </${m[1]}> (열린 것 <${top.name}>)`); }
    else if (m[2]) { const attrs = {}; for (const a of m[3].matchAll(/([\w-]+)="([^"]*)"/g)) attrs[a[1]] = a[2]; const el = { name: m[2], attrs, kids: [], text: '' }; stack[stack.length - 1].kids.push(el); if (!m[4]) stack.push(el); }
    else if (m[5]) { if (/&(?!(amp|lt|gt|quot|apos);)/.test(m[5])) throw new Error('& 가 그대로 들어감'); if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(m[5]) || /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(m[5])) throw new Error('XML에 쓸 수 없는 글자'); stack[stack.length - 1].text += m[5]; }
  }
  if (pos !== x.length) throw new Error('끝까지 읽지 못함');
  if (stack.length !== 1) throw new Error('닫히지 않은 꼬리표 ' + stack[stack.length - 1].name);
  return root;
}
const kid = (el, n) => el.kids.find((k) => k.name === n);
const kids = (el, n) => el.kids.filter((k) => k.name === n);
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function checkXml(s) {
  const BT = s.beatsPerBar * s.tpb;
  for (const opts of [{}, { layout: 'lead' }, { layout: 'piano' }]) {
    const x = C.toMusicXML(s, opts);
    let doc; try { doc = parseXml(x); } catch (e) { return e.message; }
    const part = kid(kid(doc, 'score-partwise'), 'part');
    const ms = kids(part, 'measure');
    if (ms.length !== s.bars) return `마디 수 ${ms.length}≠${s.bars}`;
    let ni = 0, tick = 0;
    for (let b = 0; b < ms.length; b++) {
      if (+ms[b].attrs.number !== b + 1) return '마디 번호';
      const sum = { 1: 0, 2: 0 };
      for (const n of kids(ms[b], 'note')) {
        const v = +kid(n, 'voice').text, d = +kid(n, 'duration').text;
        if (!(d >= 1)) return '길이 없음';
        if (kid(n, 'chord')) continue;
        if (v === 1) {
          const p = kid(n, 'pitch');
          if (p) {
            const midi = (+kid(p, 'octave').text + 1) * 12 + STEP[kid(p, 'step').text] + (kid(p, 'alter') ? +kid(p, 'alter').text : 0);
            const isFirst = !kids(n, 'tie').some((t) => t.attrs.type === 'stop');
            if (isFirst) {
              const src = s.notes[ni];
              if (!src || src.t !== tick + sum[1] || src.p !== midi) return `음표 ${ni}: 자리/음높이 다름 (${tick + sum[1]}, ${midi}) ≠ ${JSON.stringify(src)}`;
              const ly = kid(n, 'lyric');
              if ((src.l || '') !== (ly ? unesc(kid(ly, 'text').text) : '')) return `음표 ${ni}: 가사 다름`;
              ni++;
            } else if (s.notes[ni - 1].p !== midi) return '붙임줄 음높이 다름';
          }
        }
        sum[v] += d;
      }
      if (sum[1] !== BT) return `마디 ${b}: 길이 합 ${sum[1]}≠${BT}`;
      const piano = C.layoutOf(s, opts) === 'piano';
      if (piano && (sum[2] !== BT || +kid(kid(ms[b], 'backup'), 'duration').text !== BT)) return `마디 ${b}: 왼손 길이 합 ${sum[2]}`;
      if (!piano && sum[2]) return '왼손이 있으면 안 됨';
      tick += BT;
    }
    if (ni !== s.notes.length) return `음표 수 ${ni}≠${s.notes.length}`;
    const a = kid(ms[0], 'attributes');
    if (+kid(kid(a, 'time'), 'beats').text !== s.timeSig[0] || +kid(kid(a, 'time'), 'beat-type').text !== s.timeSig[1]) return '박자표';
    if (+kid(kid(a, 'key'), 'fifths').text !== C.keyInfo(s.key).fifths) return '조표';
    if (unesc(kid(kid(kid(doc, 'score-partwise'), 'work'), 'work-title').text) !== (s.title || '제목 없음')) return '제목';
  }
  return '';
}

function parseMidi(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (String.fromCharCode(...u8.subarray(0, 4)) !== 'MThd' || dv.getUint32(4) !== 6) throw new Error('머리말');
  const fmt = dv.getUint16(8), ntr = dv.getUint16(10), ppq = dv.getUint16(12);
  let o = 14;
  const tracks = [];
  for (let k = 0; k < ntr; k++) {
    if (String.fromCharCode(...u8.subarray(o, o + 4)) !== 'MTrk') throw new Error('트랙 머리말');
    const len = dv.getUint32(o + 4); o += 8;
    const end = o + len;
    if (end > u8.length) throw new Error('트랙 길이가 파일보다 김');
    const ev = [];
    let t = 0, sawEnd = false;
    while (o < end) {
      let d = 0, b;
      do { b = u8[o++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80);
      t += d;
      const st = u8[o++];
      if (st === 0xff) { const type = u8[o++], l = u8[o++]; ev.push({ t, meta: type, data: u8.subarray(o, o + l) }); o += l; if (type === 0x2f) sawEnd = true; }
      else if ((st & 0xf0) === 0xc0) ev.push({ t, prog: u8[o++], ch: st & 15 });
      else if ((st & 0xf0) === 0x90 || (st & 0xf0) === 0x80) { const p = u8[o++], v = u8[o++]; if (p > 127 || v > 127) throw new Error('값 범위'); ev.push({ t, on: (st & 0xf0) === 0x90, p, ch: st & 15 }); }
      else throw new Error('알 수 없는 상태 ' + st.toString(16));
    }
    if (o !== end || !sawEnd) throw new Error('트랙 끝');
    tracks.push(ev);
  }
  if (o !== u8.length) throw new Error('남는 바이트');
  return { fmt, ppq, tracks };
}
function checkMidi(s) {
  for (const withChords of [true, false]) {
    let m; try { m = parseMidi(C.toMidi(s, { withChords })); } catch (e) { return e.message; }
    if (m.fmt !== 1 || m.ppq !== 480) return '형식';
    const tempo = m.tracks[0].find((e) => e.meta === 0x51), tsig = m.tracks[0].find((e) => e.meta === 0x58);
    if (!tempo || !tsig) return '빠르기/박자 없음';
    const us = (tempo.data[0] << 16) | (tempo.data[1] << 8) | tempo.data[2];
    const want = 60000000 / ((s.bpm * s.tpb) / 4);
    if (Math.abs(us - want) > 1 || us > 0xffffff) return `빠르기 ${us}≠${want}`;
    if (tsig.data[0] !== s.timeSig[0] || 2 ** tsig.data[1] !== s.timeSig[1]) return '박자표';
    const mel = m.tracks[1].filter((e) => 'on' in e);
    if (mel.length !== s.notes.length * 2) return '음표 수';
    const ons = mel.filter((e) => e.on), offs = mel.filter((e) => !e.on);
    for (let i = 0; i < s.notes.length; i++) { const n = s.notes[i]; if (ons[i].t !== n.t * 120 || ons[i].p !== n.p || offs[i].t !== (n.t + n.d) * 120 || offs[i].p !== n.p) return `음표 ${i} 다름`; }
    // 같은 음이 이어질 때 끄기가 켜기보다 먼저 와야 한다
    const open = new Set();
    for (const e of mel) { if (e.on) { if (open.has(e.p)) return '끄기 전에 다시 켬'; open.add(e.p); } else { if (!open.has(e.p)) return '켜지 않은 음을 끔'; open.delete(e.p); } }
    if (open.size) return '안 꺼진 음';
    const hasCh = withChords && s.chords.some((c) => C.parseChord(c.s));
    if (m.tracks.length !== (withChords && s.chords.length ? 3 : 2)) return '트랙 수';
    if (hasCh) { const ch = m.tracks[2].filter((e) => 'on' in e); const bal = new Map(); for (const e of ch) { bal.set(e.p, (bal.get(e.p) || 0) + (e.on ? 1 : -1)); if (bal.get(e.p) < 0) return '반주: 켜지 않은 음을 끔'; } if ([...bal.values()].some((v) => v)) return '반주: 안 꺼진 음'; }
  }
  return '';
}
function checkTime(s) {
  const end = s.bars * s.beatsPerBar * s.tpb;
  let prev = -Infinity;
  for (let i = 0; i <= 40; i++) {
    const tick = (end * i) / 40;
    const t = C.tickToTime(s, tick);
    if (!Number.isFinite(t) || t <= prev) return `시간이 뒤로 감 tick=${tick} t=${t}`;
    prev = t;
    const back = C.timeToTick(s, t);
    if (Math.abs(back - tick) > 1e-6 * Math.max(1, tick)) return `왕복 ${tick}→${t}→${back}`;
  }
  for (const t of [-5, -0.001, 0, 1e-9, 9999]) if (!Number.isFinite(C.timeToTick(s, t))) return '범위 밖 시간';
  return '';
}
function checkTranspose(s) {
  for (const semis of [1, -1, 5, -7, 12]) {
    const a = JSON.parse(JSON.stringify(s));
    const nk = { tonic: ((a.key.tonic + semis) % 12 + 12) % 12, mode: a.key.mode };
    C.transpose(a, semis, nk);
    C.transpose(a, -semis, s.key);
    for (let i = 0; i < s.notes.length; i++) if (a.notes[i].p !== s.notes[i].p) return '음높이 왕복';
    for (let i = 0; i < s.chords.length; i++) {
      const p = C.parseChord(s.chords[i].s), q = C.parseChord(a.chords[i].s);
      if (!!p !== !!q) return '코드 해석';
      if (p && (p.root !== q.root || p.kind !== q.kind || p.bass !== q.bass || p.text !== q.text)) return `코드 왕복 ${s.chords[i].s}→${a.chords[i].s}`;
    }
  }
  return '';
}

// ───────── 1. 올바른 악보 ─────────
section('악보: 무작위 악보 정리');
const good = [];
for (let i = 0; i < N; i++) {
  const src = randomScore();
  const r = safe(() => C.sanitize(src));
  if (!ok(`무작위 악보 ${i} 정리`, !r.e, r.e?.stack)) continue;
  const inv = invariants(r.v);
  ok(`무작위 악보 ${i} 규칙 지킴`, !inv, inv);
  const again = safe(() => C.sanitize(JSON.parse(JSON.stringify(r.v))));
  ok(`무작위 악보 ${i} 다시 정리해도 같음`, !again.e && JSON.stringify(again.v) === JSON.stringify(r.v), again.e?.message || '달라짐');
  if (!inv) good.push(r.v);
}
// 손으로 고른 경계
const edge = [
  { notes: [] }, { notes: [{ t: 0, d: 1, p: 60 }] }, { timeSig: [6, 8], notes: [{ t: 0, d: 400, p: 60, l: '가' }] }, { timeSig: [3, 4], notes: [{ t: 11, d: 2, p: 60 }], chords: [{ t: 12, s: 'G' }] },
  { notes: Array.from({ length: 64 }, (_, i) => ({ t: i, d: 1, p: 60 + (i % 12), l: '라' })) }, { clef: 'bass', layout: 'piano', notes: [{ t: 0, d: 16, p: 36 }], chords: [{ t: 0, s: 'C' }] },
  { notes: [{ t: 0, d: 1, p: 60 }], minBars: 2000 }, { notes: [{ t: 0, d: 4, p: 60 }], chords: [{ t: 0, s: '???' }, { t: 4, s: 'H7' }, { t: 8, s: 'C/X' }] },
  { timeSig: [4, 4], notes: [{ t: 6, d: 4, p: 60 }, { t: 14, d: 4, p: 62 }, { t: 30, d: 20, p: 64 }], chords: [{ t: 8, s: 'F' }, { t: 31, s: 'G' }], sections: [{ t: 7, name: 'A' }] },
  { key: { tonic: 6, mode: 'major' }, notes: [{ t: 0, d: 4, p: 66 }, { t: 4, d: 4, p: 65 }, { t: 8, d: 4, p: 61 }] }, { key: { tonic: 3, mode: 'minor' }, notes: [{ t: 0, d: 4, p: 63 }, { t: 4, d: 4, p: 62 }, { t: 8, d: 4, p: 59 }] },
  { timeSig: [4, 4], notes: [{ t: 0, d: 4, p: 12 }, { t: 4, d: 4, p: 120 }] }, { title: '&<>"\'%\\', notes: [{ t: 0, d: 4, p: 60, l: '&<>"\'%\\' }], chords: [{ t: 0, s: 'C"x' }], sections: [{ t: 0, name: '%A "b" <c>' }] },
];
for (const [i, e] of edge.entries()) { const r = safe(() => C.sanitize(e)); if (ok(`경계 악보 ${i} 정리`, !r.e && !invariants(r.v), r.e?.stack || invariants(r.v))) good.push(r.v); }

section('악보: 마디 나누기');
for (const [i, s] of good.entries()) { const r = safe(() => checkLayout(s)); ok(`악보 ${i} 마디 나누기 (${s.timeSig.join('/')})`, !r.e && !r.v, r.e?.stack || r.v); }
section('악보: ABC 표기');
for (const [i, s] of good.entries()) { const r = safe(() => checkAbc(s)); ok(`악보 ${i} ABC (${s.timeSig.join('/')} ${s.layout} ${s.clef})`, !r.e && !r.v, r.e?.stack || r.v); }
section('악보: MusicXML');
for (const [i, s] of good.entries()) { const r = safe(() => checkXml(s)); ok(`악보 ${i} MusicXML (${s.timeSig.join('/')} ${s.layout})`, !r.e && !r.v, r.e?.stack || r.v); }
section('악보: MIDI');
for (const [i, s] of good.entries()) { const r = safe(() => checkMidi(s)); ok(`악보 ${i} MIDI (${s.timeSig.join('/')} ${s.bpm})`, !r.e && !r.v, r.e?.stack || r.v); }
section('악보: 시간 맞춤');
for (const [i, s] of good.entries()) { const r = safe(() => checkTime(s)); ok(`악보 ${i} 칸↔시간${s.sync ? ' (박 지도)' : ''}`, !r.e && !r.v, r.e?.stack || r.v); }
section('악보: 조옮김');
for (const [i, s] of good.entries()) { const r = safe(() => checkTranspose(s)); ok(`악보 ${i} 조옮김 왕복`, !r.e && !r.v, r.e?.stack || r.v); }

// ───────── 2. 쓰레기 값 ─────────
section('악보: 잘못된 값 정리');
for (let i = 0; i < N * 2; i++) {
  const src = junkScore();
  const base = rand() < 0.3 ? C.sanitize(randomScore()) : rand() < 0.1 ? junk() : null;
  const r = safe(() => C.sanitize(src, base));
  if (!ok(`잘못된 악보 ${i} 정리(오류 없이)`, !r.e, r.e?.stack + ' ← ' + JSON.stringify(src)?.slice(0, 200))) continue;
  const inv = invariants(r.v);
  ok(`잘못된 악보 ${i} 정리 뒤 규칙 지킴`, !inv, inv + ' ← ' + JSON.stringify(src)?.slice(0, 200));
  if (inv) continue;
  const all = safe(() => checkLayout(r.v) || checkAbc(r.v) || checkXml(r.v) || checkMidi(r.v) || checkTime(r.v));
  ok(`잘못된 악보 ${i} 정리 뒤 내보내기`, !all.e && !all.v, all.e?.stack || all.v);
}
for (const [i, v] of [null, undefined, 0, 'x', [], [1, 2], true, { notes: 'x' }, { notes: [null, 1, 'a', [], {}] }, { notes: [{ t: '0', d: '4', p: '60' }] }, { notes: [{ t: 0, d: 4, p: 60 }], key: 'C', timeSig: '4/4', bpm: '120' }, { notes: [{ t: 1e15, d: 1, p: 60 }, { t: 0, d: 1e15, p: 60 }] }, { timeSig: [0, 4] }, { timeSig: [4, 3] }, { timeSig: [17, 4] }, { timeSig: [4, 4, 4] }, { bpm: 0 }, { bpm: 1e9 }, { sync: { beats: [0, 0, 0] } }, { sync: { beats: [3, 2, 1] } }, { sync: { beats: [1] } }, { sync: { beats: [0, 1, NaN] } }, { sync: { beats: 'x' } }].entries()) {
  const r = safe(() => C.sanitize(v));
  ok(`이상한 입력 ${i} 정리`, !r.e && !invariants(r.v), r.e?.stack || invariants(r.v));
  if (!r.e) { const t = safe(() => checkTime(r.v)); ok(`이상한 입력 ${i} 시간 맞춤`, !t.e && !t.v, t.e?.stack || t.v); }
}

// ───────── 3. 코드 이름 ─────────
section('악보: 코드 이름');
for (const root of ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B', 'c', 'C♯', 'D♭']) {
  for (const [q, kind, n] of [['', 'major', 3], ['m', 'minor', 3], ['7', 'dominant', 4], ['m7', 'minor-seventh', 4], ['maj7', 'major-seventh', 4], ['M7', 'major-seventh', 4], ['dim', 'diminished', 3], ['dim7', 'diminished-seventh', 4], ['aug', 'augmented', 3], ['+', 'augmented', 3], ['sus4', 'suspended-fourth', 3], ['sus2', 'suspended-second', 3], ['sus', 'suspended-fourth', 3], ['6', 'major-sixth', 4], ['m6', 'minor-sixth', 4], ['9', 'dominant-ninth', 5], ['m9', 'minor-ninth', 5], ['maj9', 'major-ninth', 5], ['m7b5', 'half-diminished', 4], ['add9', 'major', 4], ['mMaj7', 'major-minor', 4], ['min', 'minor', 3], ['min7', 'minor-seventh', 4]]) {
    const c = C.parseChord(root + q);
    ok(`코드 ${root + q} 해석`, c && c.kind === kind && c.intervals.length === n, JSON.stringify(c));
    const ps = C.chordPitches(root + q), lh = C.lhPitches(root + q);
    ok(`코드 ${root + q} 소리 낼 음`, ps.length === n && ps.every((p) => p >= 36 && p <= 84) && lh.length === 2 && lh[0] >= 41 && lh[0] <= 52 && lh[1] > lh[0], JSON.stringify([ps, lh]));
  }
  const sl = C.parseChord(root + '/G');
  ok(`코드 ${root}/G 베이스`, sl && sl.bass === 7, JSON.stringify(sl));
}
for (const bad of ['', ' ', 'H', 'X7', '7', '#', null, undefined, 0, '/C', '♯']) { const r = safe(() => [C.parseChord(bad), C.chordPitches(bad), C.lhPitches(bad), C.transposeChord(bad, 2, { tonic: 0, mode: 'major' })]); ok(`코드 아닌 글 ${JSON.stringify(bad)} 안전`, !r.e && r.v[0] === null && r.v[1].length === 0 && r.v[2].length === 0, r.e?.stack || JSON.stringify(r.v)); }

section('악보: 음이름');
for (const k of C.KEY_OPTIONS) {
  const ki = C.keyInfo(k);
  ok(`${ki.label} 조표`, Number.isInteger(ki.fifths) && Math.abs(ki.fifths) <= 6 && /^[A-G][#b]?m?$/.test(ki.name), JSON.stringify(ki));
  let bad = '';
  for (let p = 12; p <= 120; p++) { const sp = C.spell(p, ki, k); const midi = (sp.octave + 1) * 12 + STEP[sp.letter] + sp.alter; if (midi !== p || Math.abs(sp.alter) > 2) { bad = `${p}→${JSON.stringify(sp)}`; break; } }
  ok(`${ki.label} 모든 음 적기`, !bad, bad);
  // 음계 안의 음은 임시표 없이 적힌다
  const scale = k.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const inKey = scale.every((d) => { const sp = C.spell(60 + k.tonic + d, ki, k); return sp.alter === ki.alter[sp.letter]; });
  ok(`${ki.label} 음계 음은 조표대로`, inKey);
}

// ───────── 4. 가사 음절 ─────────
section('가사: 음절 나누기');
for (const [text, n] of [['', 0], ['[Verse]', 0], ['[Verse]\n[Chorus]', 0], ['사랑해', 3], ['[Verse 1]\n봄이 와요', 4], ['hello world', 3], ['love', 1], ["don't stop", 2], ['beautiful day', 4], ['가 나 다', 3], ['  \n\n  ', 0], ['春が来た', 4], ['사랑 love 사랑', 5], ['123', 1], ['!!! ???', 0], ['안녕, 세상아!', 5], ['a', 1], ['(우) [x] 아', 2]]) {
  const r = safe(() => C.syllabify(text));
  ok(`음절 "${text.replace(/\n/g, '⏎')}" → ${n}개`, !r.e && r.v.length === n && r.v.every((u) => typeof u.s === 'string' && u.s.length > 0), r.e?.stack || JSON.stringify(r.v));
}
for (let i = 0; i < 200; i++) {
  const text = Array.from({ length: ri(0, 30) }, () => pick(['사', '랑', ' ', '\n', 'lo', 've', '[', ']', '!', '🎵', 'é', '\t', '-', "'", '１', '春', '\u0000', '\ud83c', ' [Chorus] ', 'ing', '  '])).join('');
  const r = safe(() => [C.syllabify(text), parseLyrics(text)]);
  ok(`무작위 가사 ${i} 음절 나누기`, !r.e && r.v[0].every((u) => u.s) && Array.isArray(r.v[1]), r.e?.stack);
}

// ───────── 5. 악보 짓기 ─────────
section('악보 짓기');
const LINES = ['봄이 오는 길목에서 너를 기다려', '하얀 꽃잎 흩날리면', '우리 다시 만나자', 'walking down the street', 'I love you so', '라', '아주 아주 아주 아주 아주 아주 아주 아주 아주 아주 긴 줄이 여기에 있어요 정말 길어요', 'la la la', '春が来た', '안녕 hello 안녕'];
const KEYSN = ['C major', 'G major', 'D major', 'A major', 'E major', 'B major', 'F major', 'Bb major', 'Eb major', 'Ab major', 'A minor', 'E minor', 'B minor', 'F# minor', 'C# minor', 'D minor', 'G minor', 'C minor', 'F minor'];
for (let i = 0; i < Math.round(N * 0.75); i++) {
  const inst = rand() < 0.15;
  const secs = ['[Verse 1]', '[Chorus]', '[Verse 2]', '[Bridge]', '[후렴]', '[Outro]', ''];
  let lyrics = '';
  if (!inst) for (let k = 0; k < ri(1, 5); k++) { const h = pick(secs); if (h) lyrics += h + '\n'; for (let j = 0; j < ri(1, 6); j++) lyrics += pick(LINES) + '\n'; lyrics += rand() < 0.5 ? '\n' : ''; }
  const o = { lyrics, key: pick(KEYSN), bpm: ri(40, 220), timeSig: pick(['4/4', '3/4', '6/8', '2/4']), seed: ri(1, 2 ** 31 - 1), title: '시험' };
  const r = safe(() => composeScore(o));
  if (!ok(`짓기 ${i} (${o.timeSig} ${o.key}${inst ? ' 연주곡' : ''})`, !r.e, r.e?.stack)) continue;
  const raw0 = r.v, s = C.sanitize(JSON.parse(JSON.stringify(raw0)));
  const want = inst ? 0 : parseLyrics(lyrics).length;
  ok(`짓기 ${i} 음절마다 음표 하나`, inst ? s.notes.length === 50 && s.notes.every((n) => !n.l) : s.notes.length === want && s.notes.every((n) => n.l), `${s.notes.length}≠${want}`);
  ok(`짓기 ${i} 정리해도 그대로`, s.notes.length === raw0.notes.length && s.bars === raw0.bars && s.chords.length === raw0.chords.length && !invariants(s), invariants(s) || `음표 ${raw0.notes.length}→${s.notes.length}, 마디 ${raw0.bars}→${s.bars}`);
  const lo = Math.min(...s.notes.map((n) => n.p)), hi = Math.max(...s.notes.map((n) => n.p));
  ok(`짓기 ${i} 부를 수 있는 음역`, lo >= 52 && hi <= 84, `${lo}~${hi}`);
  const all = safe(() => checkLayout(s) || checkAbc(s) || checkXml(s) || checkMidi(s));
  ok(`짓기 ${i} 내보내기`, !all.e && !all.v, all.e?.stack || all.v);
  const same = safe(() => composeScore(o));
  ok(`짓기 ${i} 같은 씨앗이면 같은 악보`, !same.e && JSON.stringify(same.v) === JSON.stringify(raw0));
}
for (const [i, o] of [{}, { lyrics: null }, { lyrics: 123 }, { lyrics: '[Verse]' }, { lyrics: '가', key: 'H major' }, { lyrics: '가', timeSig: '9/9' }, { lyrics: '가', bpm: NaN, seed: -1 }, { lyrics: '가\n'.repeat(400) }, { lyrics: '가'.repeat(3000) }, { lyrics: '!!!\n???\n...' }].entries()) {
  const r = safe(() => C.sanitize(composeScore(o)));
  ok(`짓기 이상한 입력 ${i}`, !r.e && !invariants(r.v), r.e?.stack || invariants(r.v));
}

section('악보: 편집기 상태 유지');
{
  const s0 = C.sanitize({ notes: [{ t: 0, d: 4, p: 60, l: '가' }], showLyrics: false });
  ok('가사 표시 끔 상태가 정리 뒤에도 남음', s0.showLyrics === false && !/\nw: /.test(C.toAbc(s0).abc));
  ok('가사 표시 켬은 기본값(값을 남기지 않음)', !('showLyrics' in C.sanitize({ notes: [{ t: 0, d: 4, p: 60, l: '가' }], showLyrics: true })) && /\nw: 가/.test(C.toAbc(C.sanitize({ notes: [{ t: 0, d: 4, p: 60, l: '가' }], showLyrics: true })).abc));
  ok('다시 켜면 예전 끔 상태를 따르지 않음', !('showLyrics' in C.sanitize({ notes: [{ t: 0, d: 4, p: 60 }], showLyrics: true }, s0)));
  for (const v of [0, null, 'false', {}, []]) ok(`가사 표시 값이 이상하면(${JSON.stringify(v)}) 기본값`, !('showLyrics' in C.sanitize({ notes: [], showLyrics: v })));
  for (const sym of ['Cmaj', 'CM', 'Cmaj13', 'CM7', 'Cmaj7#11']) ok(`코드 ${sym}는 장조 계열`, !/minor/.test(C.parseChord(sym).kind) || C.parseChord(sym).kind === 'major-minor' ? C.parseChord(sym).intervals[1] === 4 : false, JSON.stringify(C.parseChord(sym)));
  for (const [sym, k] of [['Cm', 'minor'], ['Cmin', 'minor'], ['C-', 'minor'], ['Cm7', 'minor-seventh'], ['Cm11', 'minor'], ['Csus2', 'suspended-second'], ['Csus', 'suspended-fourth'], ['Csus4', 'suspended-fourth']]) ok(`코드 ${sym} → ${k}`, C.parseChord(sym).kind === k, JSON.stringify(C.parseChord(sym)));
  // 조옮김한 코드 이름에는 겹올림·겹내림표가 없다
  let bad = '';
  for (const k of C.KEY_OPTIONS) for (const sym of CHORDS) for (let semis = -11; semis <= 11; semis++) { const out = C.transposeChord(sym, semis, k); if (/##|bb|[A-G]b#|[A-G]#b/.test(out) || !C.parseChord(out)) bad = `${sym} ${semis} ${C.keyInfo(k).name} → ${out}`; }
  ok('모든 조·모든 간격에서 코드 이름이 깔끔함(겹임시표 없음)', !bad, bad);
}

// ───────── 스윙(엇박을 늦게 연주) ─────────
section('악보: 스윙');
{
  const base = { timeSig: [4, 4], bpm: 120, key: { tonic: 0, mode: 'major' }, notes: [{ t: 0, d: 2, p: 60, l: '가' }, { t: 2, d: 2, p: 62, l: '나' }, { t: 4, d: 4, p: 64, l: '다' }], chords: [{ t: 0, s: 'C' }] };
  const sw = C.sanitize({ ...base, swing: { unit: 8, ratio: 0.6667 } });
  ok('스윙 표시가 저장 검사를 통과', sw.swing && sw.swing.unit === 8 && Math.abs(sw.swing.ratio - 0.667) < 1e-9, JSON.stringify(sw.swing));
  ok('스윙이 없으면 값이 생기지 않음', !('swing' in C.sanitize(base)));
  for (const bad of [{ unit: 4, ratio: 0.6 }, { unit: 8, ratio: 0.5 }, { unit: 8, ratio: 0.9 }, { unit: 8, ratio: 'a' }, 'swing', 1, [], { ratio: 0.6 }]) ok(`잘못된 스윙 값(${JSON.stringify(bad)})은 버림`, !('swing' in C.sanitize({ ...base, swing: bad })));
  ok('예전 저장본의 스윙을 이어받음', C.sanitize(base, sw).swing?.unit === 8);
  ok('null을 주면 스윙을 끔', !('swing' in C.sanitize({ ...base, swing: null }, sw)));
  ok('6/8에서는 스윙을 쓰지 않음', !('swing' in C.sanitize({ ...base, timeSig: [6, 8], swing: { unit: 8, ratio: 0.66 } })));
  ok('3/4에서는 스윙을 쓸 수 있음', C.sanitize({ ...base, timeSig: [3, 4], swing: { unit: 8, ratio: 0.66 } }).swing?.unit === 8);
  // 시간 계산: 정박은 그대로, 엇박만 늦는다
  for (const [unit, ratio] of [[8, 0.667], [8, 0.6], [16, 0.64], [16, 0.72]]) {
    const sc = C.sanitize({ ...base, swing: { unit, ratio } });
    const beat = 60 / sc.bpm, span = unit === 8 ? 4 : 2;
    let okOn = true, okOff = true, okBack = true, okMono = true, prev = -1;
    for (let k = 0; k <= 64; k++) {
      const t = C.tickToTime(sc, k);
      if (k % span === 0 && Math.abs(t - (k / 4) * beat) > 1e-9) okOn = false;
      if (k % span === span / 2 && Math.abs(t - ((k - span / 2) / 4 + (span / 4) * ratio) * beat) > 1e-9) okOff = false;
      if (Math.abs(C.timeToTick(sc, t) - k) > 1e-6) okBack = false;
      if (t <= prev) okMono = false; prev = t;
    }
    ok(`${unit}분 스윙 ${ratio}: 정박은 제자리`, okOn); ok(`${unit}분 스윙 ${ratio}: 엇박이 비율만큼 늦음`, okOff);
    ok(`${unit}분 스윙 ${ratio}: 시간→칸 되돌리기`, okBack); ok(`${unit}분 스윙 ${ratio}: 시간이 앞으로만 감`, okMono);
    // 원곡 박 지도가 있어도 같다
    const sy = { ...sc, sync: { beats: Array.from({ length: 20 }, (_, i) => 1 + i * 0.5 + (i % 3) * 0.01) } };
    let okSync = true; for (let k = 0; k < 70; k++) if (Math.abs(C.timeToTick(sy, C.tickToTime(sy, k)) - k) > 1e-6) okSync = false;
    ok(`${unit}분 스윙 ${ratio}: 박 지도와 함께 되돌리기`, okSync);
  }
  ok('스윙이 없으면 시간 계산이 예전과 같음', [0, 1, 2, 3, 7, 16].every((k) => Math.abs(C.tickToTime(C.sanitize(base), k) - (k / 4) * 0.5) < 1e-12));
  ok('ABC 악보에 Swing 표시', /^Q:"Swing" 1\/4=120$/m.test(C.toAbc(sw).abc), C.toAbc(sw).abc.split('\n').find((l) => l.startsWith('Q:')));
  ok('16분 스윙은 Swing 16', /^Q:"Swing 16" /m.test(C.toAbc(C.sanitize({ ...base, swing: { unit: 16, ratio: 0.64 } })).abc));
  ok('스윙이 없으면 ABC에 표시 없음', /^Q:1\/4=120$/m.test(C.toAbc(C.sanitize(base)).abc));
  ok('MusicXML에 Swing 표시', /<words[^>]*>Swing<\/words>/.test(C.toMusicXML(sw)) && !/Swing/.test(C.toMusicXML(C.sanitize(base))));
  const m1 = C.toMidi(sw), m0 = C.toMidi(C.sanitize(base));
  ok('MIDI: 스윙이면 엇박 시각이 다름(길이는 같음)', m1.length === m0.length && !m1.every((b, i) => b === m0[i]));
  ok('마디 나눔은 스윙과 상관없이 같음', JSON.stringify(C.layout(sw)) === JSON.stringify(C.layout(C.sanitize(base))));
}

// ───────── 편곡(악기 더하기) ─────────
section('편곡');
{
  const A = await import('../../web/arrange.js');
  const { composeScore } = await import('../../server/compose.mjs');
  const lyr = '[Verse]\n봄바람이 불어와 꽃잎이 흩날려요\n우리 함께 걸어요 이 길 끝까지\n[Chorus]\n노래해요 오늘을 기억해요 이 순간';
  for (const ts of ['4/4', '3/4', '6/8', '2/4']) {
    const sc = C.sanitize(composeScore({ lyrics: lyr, timeSig: ts, bpm: 100, key: 'G major', seed: 3 }));
    const BT = C.barTicks(sc);
    for (const st of A.ARR_STYLES.map((x) => x.id)) {
      const arr = A.arrange(sc, { style: st, fullness: 2 });
      const all = arr.tracks.flatMap((t) => t.notes.map((n) => ({ ...n, id: t.id })));
      ok(`${ts} ${st}: 악기가 둘 이상`, arr.tracks.length >= 2, arr.tracks.map((t) => t.id).join());
      ok(`${ts} ${st}: 모든 음이 악보 안`, all.every((n) => n.t >= 0 && n.d > 0 && n.t + n.d <= sc.bars * BT + 0.01 && Number.isFinite(n.t + n.d)));
      ok(`${ts} ${st}: 음높이·세기 범위`, all.every((n) => n.v >= 1 && n.v <= 127 && Number.isInteger(n.p) && (n.id === 'drums' ? n.p >= 35 && n.p <= 82 : n.p >= 24 && n.p <= 100)));
      ok(`${ts} ${st}: 같은 설정이면 같은 편곡`, JSON.stringify(A.arrange(sc, { style: st, fullness: 2 })) === JSON.stringify(arr));
      ok(`${ts} ${st}: 악기 이름이 요청 글에 들어감`, arr.tags.length === arr.tracks.length + 1 && arr.tags.every((t) => typeof t === 'string' && t));
      const mid = A.arrangementMidi(sc, arr);
      ok(`${ts} ${st}: MIDI 트랙 수 = 빠르기 + 가락 + 악기`, mid[0] === 0x4d && ((mid[10] << 8) | mid[11]) === arr.tracks.length + 2);
    }
    const only = A.arrange(sc, { style: 'pop', instruments: ['bass'] });
    ok(`${ts}: 고른 악기만 나옴`, only.tracks.length === 1 && only.tracks[0].id === 'bass');
    const io = C.sanitize(A.withIntroOutro(sc, 2, 4));
    ok(`${ts}: 전주 2·후주 4마디만큼 길어짐`, io.bars === sc.bars + 6 && io.notes[0].t === sc.notes[0].t + 2 * BT && io.notes.length === sc.notes.length);
    ok(`${ts}: 전주를 붙여도 가사·음높이는 그대로`, io.notes.every((n, i) => n.p === sc.notes[i].p && n.d === sc.notes[i].d && (n.l || '') === (sc.notes[i].l || '')));
    ok(`${ts}: 전주·후주에 구간 이름`, io.sections[0].name === 'Intro' && io.sections[io.sections.length - 1].name === 'Outro');
    ok(`${ts}: 원래 악보는 바뀌지 않음`, sc.bars + 6 === io.bars && !sc.sections.some((x) => x.name === 'Intro'));
    const ai = A.arrange(io, { style: 'ballad', introBars: 2 });
    ok(`${ts}: 전주에 악기 소리가 있음`, ai.tracks.some((t) => t.notes.some((n) => n.t < 2 * BT)));
    ok(`${ts}: 전주·후주 0이면 그대로`, JSON.stringify(C.sanitize(A.withIntroOutro(sc, 0, 0))) === JSON.stringify(sc));
  }
  const plain = C.sanitize({ timeSig: [4, 4], bpm: 100, key: { tonic: 0, mode: 'major' }, notes: [[0, 60], [4, 64], [8, 67], [12, 64], [16, 65], [20, 69], [24, 67], [28, 62], [32, 60]].map(([t, p]) => ({ t, d: 4, p })) });
  const h = A.harmonize(plain);
  ok('코드가 없는 악보에 코드를 붙임', h.length >= 2 && h[0].s === 'C' && h.every((c) => C.parseChord(c.s)), JSON.stringify(h));
  ok('코드가 없어도 편곡이 됨', A.arrange(plain, {}).tracks.length >= 2);
  ok('음표가 하나뿐이어도 편곡이 됨', A.arrange(C.sanitize({ notes: [{ t: 0, d: 4, p: 60 }] }), {}).tracks.length >= 1);
  ok('스윙 편곡은 스윙 표시를 요구', A.arrange(plain, { style: 'swing' }).swing === true && A.arrange(plain, { style: 'pop' }).swing === false);
  ok('설정 다듬기: 꺼짐', A.cleanArrange({ on: false }) === null && A.cleanArrange(null) === null && A.cleanArrange('x') === null);
  const c = A.cleanArrange({ style: '<b>', instruments: ['piano', 'piano', 'x', 3], fullness: 99, intro: -5, outro: 'a' });
  ok('설정 다듬기: 이상한 값은 기본값', c.style === 'auto' && c.instruments.join() === 'piano' && c.fullness === 3 && c.intro === 0 && c.outro === 0, JSON.stringify(c));
  for (const [text, want] of [['잔잔한 어쿠스틱 포크', 'acoustic'], ['신나는 록 밴드', 'rock'], ['트로트', 'trot'], ['jazz swing', 'swing'], ['bossa nova', 'bossa'], ['R&B soul', 'rnb'], ['EDM dance', 'dance'], ['발라드', 'ballad']]) ok(`스타일 글 "${text}" → ${want}`, A.pickStyle(plain, text) === want, A.pickStyle(plain, text));
}

// ───────── 박 안 리듬 느낌 판별(스윙·3분할) ─────────
section('리듬 느낌 판별');
{
  const M = await import('../../server/dsp/meter.mjs');
  const mk = (pos) => { const fps = 100, env = new Float32Array(100 * 60); const beats = []; for (let b = 0; b * 0.5 < 59; b++) { beats.push(b * 0.5); for (const [p, w] of pos) { const f = Math.round((b + p) * 0.5 * fps); if (f < env.length) env[f] += w; } } return { env, fps, beats }; };
  const cls = (pos) => { const x = mk(pos); return M.classifyFeel(M.beatPhaseHist(x.env, x.fps, x.beats)); };
  ok('고른 8분 → 고른 박', cls([[0, 1], [0.5, 0.8]]).feel === 'straight');
  ok('고른 16분 → 고른 박', cls([[0, 1], [0.25, 0.3], [0.5, 0.8], [0.75, 0.3]]).feel === 'straight');
  ok('박만 있는 곡 → 고른 박', cls([[0, 1]]).feel === 'straight');
  for (const r of [0.6, 0.64, 0.667, 0.68]) { const c = cls([[0, 1], [r, 0.8]]); ok(`엇박이 ${r} 자리 → 8분 스윙`, c.feel === 'swing8' && Math.abs(c.ratio - r) < 0.05, JSON.stringify(c)); }
  for (const r of [0.62, 0.667]) { const c = cls([[0, 1], [r / 2, 0.35], [0.5, 0.8], [0.5 + r / 2, 0.35]]); ok(`16분 엇박이 ${r} 자리 → 16분 스윙`, c.feel === 'swing16' && Math.abs(c.ratio - r) < 0.06, JSON.stringify(c)); }
  ok('박을 셋으로 나눔 → 3분할', cls([[0, 1], [1 / 3, 0.7], [2 / 3, 0.7]]).feel === 'triple');
  ok('소리가 없는 곡도 멈추지 않음', cls([]).feel === 'straight');
  ok('박 둘로 나누기', M.subdivideBeats([0, 1, 2], 2).join() === '0,0.5,1,1.5,2' && M.subdivideBeats([0, 3], 3).join() === '0,1,2,3');
}

// ───────── 가사를 소리 나는 대로 (가사 맞춤용) ─────────
section('가사: 소리 나는 대로');
{
  const A = await import('../../server/dsp/align.mjs');
  const { parseLyrics } = await import('../../server/dsp/lyrics.mjs');
  const say = (t) => A.pronounce(parseLyrics(t)).map((x) => x.letters).join(' ');
  for (const [text, want] of [
    ['눈이 내려와', 'nu ni nae ryeo wa'], ['좋아해', 'jo a hae'], ['국물', 'gung mul'], ['없어요', 'eob seo yo'], ['앉아서', 'an ja seo'], ['읽고', 'ig go'], ['닭을', 'dal geul'],
    ['축하해', 'cu ka hae'], ['같이', 'ga ci'], ['굳이', 'gu ji'], ['신라', 'sil ra'], ['괜찮아', 'gwaen ca na'], ['많이', 'ma ni'], ['싫어', 'si reo'], ['좋다', 'jo ta'],
    ['밝은 달빛이', 'bal geun dal bi ci'], ['강아지', 'gang a ji'], ['꽃', 'ggod'], ['부엌', 'bu eog'], ['앞', 'ab'], ['밥만', 'bam man'], ['닫는', 'dan neun'],
  ]) ok(`"${text}" → ${want}`, say(text) === want, say(text));
  ok('받침이 없으면 그대로', say('나비야') === 'na bi ya');
  ok('ㅇ 받침은 넘어가지 않음', say('강이') === 'gang i');
  ok('줄이 바뀌면 이어 읽지 않음', say('눈\n이') === 'nun i', say('눈\n이'));
  ok('한글이 아닌 글자는 그대로', say('hello night') === A.romanize('hel').letters + ' ' + A.romanize('lo').letters + ' night' || say('hello night').replace(/ /g, '') === 'hellonight', say('hello night'));
  const mixed = A.pronounce(parseLyrics('love 눈이 와'));
  ok('섞인 가사도 단위 수가 같음', mixed.length === parseLyrics('love 눈이 와').length && mixed.every((x) => typeof x.letters === 'string' && x.vowelAt >= 0));
  // 단위 수와 순서는 바뀌지 않는다(음절마다 시각을 하나씩 구하므로)
  let same = true;
  for (const t of ['봄바람이 불어와 꽃잎이 흩날려요', '읽었던 책을 덮고 밖으로 나갔어', '옷이 젖었어 값을 깎아 줘', 'ㅋㅋ 123 !!', '']) { const u = parseLyrics(t), p = A.pronounce(u); if (p.length !== u.length || p.some((x) => !x || x.vowelAt > Math.max(0, x.letters.length))) same = false; }
  ok('어떤 가사든 단위 수가 같고 모음 자리가 글자 안', same);
  ok('모음 자리: 넘어온 받침 뒤', A.pronounce(parseLyrics('눈이'))[1].vowelAt === 1 && A.pronounce(parseLyrics('눈이'))[0].vowelAt === 1);
}

report(OUT);
