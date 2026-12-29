// 악보 먼저 짓기: 가사(구성 표시 포함)와 조·빠르기·박자에서 멜로디와 코드를 지어 악보를 만든다.
// 규칙 기반이라 즉시 만들어지고, 같은 씨앗(seed)이면 같은 악보가 나온다. 만든 악보는 편집기에서 고칠 수 있다.
import { parseLyrics } from './dsp/lyrics.mjs';
import { parseKeyName, keyName, keyUsesFlats } from './dsp/beat.mjs';
import { parseTimeSig } from './transcribe.mjs';

const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function rng(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 구성별 코드 진행 (음계의 몇 번째 음에서 쌓는 화음인지, 0 = 으뜸화음)
const PROG = {
  major: {
    verse: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 0], [5, 3, 0, 4]],
    chorus: [[3, 4, 2, 5], [0, 4, 5, 3], [3, 0, 4, 5], [3, 4, 0, 0]],
    bridge: [[5, 3, 0, 4], [1, 4, 0, 5]],
  },
  minor: {
    verse: [[0, 5, 2, 6], [0, 3, 6, 2], [0, 6, 5, 6]],
    chorus: [[5, 6, 0, 0], [5, 2, 6, 0], [3, 6, 2, 5]],
    bridge: [[3, 0, 5, 6]],
  },
};
const kindOf = (name) => (/chorus|hook|후렴|사비/i.test(name) ? 'chorus' : /bridge|브리지|브릿지/i.test(name) ? 'bridge' : 'verse');

/**
 * @param o.lyrics 가사(대괄호 구성 표시 가능), o.key 'C major' 등, o.bpm, o.timeSig '4/4', o.seed, o.title
 * @returns 악보 객체 (score.json 형식)
 */
export function composeScore(o) {
  const ts = parseTimeSig(o.timeSig || '4/4');
  const k = parseKeyName(o.key) || { tonic: 0, mode: 'major' };
  const scale = k.mode === 'minor' ? MINOR : MAJOR;
  const names = keyUsesFlats(k.tonic, k.mode) ? FLAT : SHARP;
  const rand = rng(o.seed || 1);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const B = ts.beatsPerBar, tpb = ts.tpb, BT = B * tpb;
  const E = 2; // 8분음표 = 2칸
  // 으뜸음 높이: 멜로디가 대략 가온 다(C4) ~ 높은 미(E5)에 놓이도록
  const tonicMidi = 48 + k.tonic;
  const idxNear = (midi) => { let best = 0; for (let i = 0; i < 28; i++) if (Math.abs(midiOf(i) - midi) < Math.abs(midiOf(best) - midi)) best = i; return best; };
  const midiOf = (idx) => tonicMidi + 12 * Math.floor(idx / 7) + scale[((idx % 7) + 7) % 7];
  const chordName = (deg) => {
    const root = (k.tonic + scale[deg]) % 12, third = (scale[(deg + 2) % 7] - scale[deg] + 12) % 12, fifth = (scale[(deg + 4) % 7] - scale[deg] + 12) % 12;
    return names[root] + (fifth === 6 ? 'dim' : third === 3 ? 'm' : '');
  };
  const chordTones = (deg) => [deg, deg + 2, deg + 4]; // 음계 번호(옥타브 무시)
  const isChordTone = (idx, deg) => chordTones(deg).some((c) => (((idx - c) % 7) + 7) % 7 === 0);
  const nearestChordTone = (idx, deg, lo, hi) => { for (let d = 0; d < 7; d++) for (const s of rand() < 0.5 ? [1, -1] : [-1, 1]) { const c = idx + s * d; if (c >= lo && c <= hi && isChordTone(c, deg)) return c; } return idx; };

  // 가사 → 구성/줄/음절
  const units = parseLyrics(o.lyrics || '');
  const lines = [];
  let sec = '';
  for (const u of units) {
    if (u.sec) sec = u.sec;
    if (!lines.length || lines[lines.length - 1].line !== u.line) lines.push({ line: u.line, sec: u.sec ? u.sec : null, secName: sec, syl: [] });
    lines[lines.length - 1].syl.push(u);
  }
  if (!lines.length) { // 가사가 없으면 8줄짜리 연주 멜로디
    for (let i = 0; i < 8; i++) { const len = [7, 6, 7, 5][i % 4]; lines.push({ line: i, sec: i === 0 ? 'A' : i === 4 ? 'B' : null, secName: i < 4 ? 'A' : 'B', syl: Array.from({ length: len }, (_, q) => ({ s: '', last: q === len - 1 })) }); }
  }
  // 구성 묶기
  const sections = [];
  for (const ln of lines) { if (ln.sec || !sections.length) sections.push({ name: ln.sec || ln.secName || '', kind: kindOf(ln.sec || ln.secName || ''), lines: [] }); sections[sections.length - 1].lines.push(ln); }

  const phraseBars = BT >= 12 ? 2 : 4; // 가사 한 줄 = 2마디(2/4는 4마디)
  const progOf = new Map(), memo = new Map();
  const notes = [], chords = [], secMarks = [];
  let bar = 0;
  const putChord = (b, deg) => { const s = chordName(deg), prev = chords[chords.length - 1]; if (!prev || prev.s !== s) chords.push({ t: b * BT, s }); };
  const table = PROG[k.mode === 'minor' ? 'minor' : 'major'];
  const progFor = (kind) => { if (!progOf.has(kind)) progOf.set(kind, pick(table[kind])); return progOf.get(kind); };

  // 전주 2마디 (코드만)
  const introProg = progFor('verse');
  for (let i = 0; i < 2; i++) putChord(bar + i, introProg[(i + 2) % 4] ?? 0);
  bar += 2;

  for (const sc of sections) {
    const prog = progFor(sc.kind);
    const center = idxNear(sc.kind === 'chorus' ? 68 : sc.kind === 'bridge' ? 66 : 64); // 절은 미(E4) 언저리, 후렴은 조금 높게
    const lo = center - 4, hi = center + 5;
    if (sc.name) secMarks.push({ t: bar * BT, name: sc.name });
    const key0 = `${sc.kind}|${sc.lines.map((l) => l.syl.length).join(',')}`;
    const cached = memo.get(key0); // 같은 구성이 다시 나오면(2절 후렴 등) 같은 가락을 쓴다
    const made = [];
    let pb = 0; // 구성 안에서 지금까지 쓴 마디 수
    sc.lines.forEach((ln, li) => {
      const n = ln.syl.length;
      const U0 = (phraseBars * BT) / E; // 한 줄에 들어가는 8분음표 자리 수
      let bars = n > U0 - 2 ? phraseBars * 2 : phraseBars;
      while (n > (bars * BT) / E - 2) bars += phraseBars; // 아주 긴 줄은 음절이 다 들어갈 때까지 마디를 늘린다 (넘친 음절이 사라지지 않도록)
      const U = (bars * BT) / E - 2; // 끝의 숨 쉴 자리는 비운다
      let pat = cached?.[li];
      if (!pat) {
        // ── 리듬: 음절마다 8분음표 하나, 남는 자리는 줄 끝과 낱말 끝을 길게
        const same = li >= 2 && made[li - 2] && made[li - 2].durs.length === n ? made[li - 2] : null; // 1·3째 줄은 닮게
        let start, durs;
        if (same) { start = same.start; durs = same.durs.slice(); } else {
          start = n < U - 3 && rand() < 0.5 ? 1 : 0;
          durs = new Array(n).fill(1);
          let extra = U - start - n;
          const give = (i, m) => { const g = Math.min(m, extra); durs[i] += g; extra -= g; };
          if (extra > 0) give(n - 1, Math.min(3, extra));
          const ends = []; for (let i = n - 2; i >= 0; i--) if (ln.syl[i].last) ends.push(i);
          for (let round = 0; round < 2 && extra > 0; round++) for (const i of ends) { if (extra <= 0) break; if (rand() < 0.75) give(i, 1); }
          for (let i = 0; i < n && extra > 0; i++) if (rand() < 0.3) give(i, 1);
          if (extra > 0) give(n - 1, extra);
        }
        // ── 가락: 음계 위를 한두 칸씩 움직이되, 센박에서는 그 마디 화음의 구성음에 놓는다
        let idxs;
        const lastLine = li === sc.lines.length - 1;
        if (same) idxs = same.idxs.slice();
        else {
          idxs = [];
          let pos = start, cur = nearestChordTone(center + pick([-2, 0, 0, 2]), prog[pb % 4], lo, hi);
          const peak = Math.floor(n * (0.35 + 0.3 * rand()));
          for (let i = 0; i < n; i++) {
            const deg = prog[(pb + Math.floor((pos * E) / BT)) % 4];
            if (i > 0) {
              const up = i <= peak ? 0.62 : 0.3;
              let step = rand() < 0.18 ? 0 : (rand() < up ? 1 : -1) * (rand() < 0.22 ? 2 : 1);
              if (cur + step > hi) step = -1; if (cur + step < lo) step = 1;
              cur += step;
            }
            const strong = (pos * E) % (tpb * (ts.compound ? 1 : 2)) === 0;
            if (strong || durs[i] >= 3) cur = nearestChordTone(cur, deg, lo, hi);
            idxs.push(cur);
            pos += durs[i];
          }
        }
        // 줄 끝 음: 그 마디 화음의 구성음, 구성의 마지막 줄은 으뜸음 쪽으로
        {
          let pos = start; for (let i = 0; i < n - 1; i++) pos += durs[i];
          const deg = prog[(pb + Math.floor((pos * E) / BT)) % 4];
          let end = nearestChordTone(idxs[n - 1], deg, lo, hi);
          if (lastLine && isChordTone(0, deg)) end = [7, 14].reduce((a, b) => (Math.abs(b - idxs[Math.max(0, n - 2)]) < Math.abs(a - idxs[Math.max(0, n - 2)]) ? b : a));
          idxs[n - 1] = end;
        }
        pat = { start, durs, idxs, bars };
      }
      made[li] = pat;
      // 악보에 적기
      let pos = pat.start;
      for (let i = 0; i < n; i++) {
        const nt = { t: bar * BT + pos * E, d: pat.durs[i] * E, p: midiOf(pat.idxs[i]) };
        const u = ln.syl[i];
        if (u.s) { nt.l = u.s; if (!u.last && /^[A-Za-z\u00C0-\u024F']/.test(u.s)) nt.h = true; }
        notes.push(nt);
        pos += pat.durs[i];
      }
      for (let b = 0; b < pat.bars; b++) putChord(bar + b, prog[(pb + b) % 4]);
      bar += pat.bars; pb += pat.bars;
    });
    memo.set(key0, made);
  }
  // 끝맺음 2마디: 으뜸화음
  putChord(bar, k.mode === 'minor' ? 0 : 3); putChord(bar + 1, 0);
  bar += 2;

  return {
    v: 1, key: { tonic: k.tonic, mode: k.mode, name: keyName(k.tonic, k.mode) }, timeSig: [ts.num, ts.den], bpm: Math.round(o.bpm || 100),
    tpb, beatsPerBar: B, grid: 2, clef: 'treble', layout: 'piano', bars: bar, minBars: bar,
    notes, chords, sections: secMarks, title: o.title || '',
  };
}
