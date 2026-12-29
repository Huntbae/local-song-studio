// 편곡 엔진 점검: 스타일·박자별로 편곡을 만들어 구조를 확인하고(음 범위, 겹침, 마디 안), 소리로도 만든다
import fs from 'node:fs/promises';
import { composeScore } from '../../server/compose.mjs';
import { arrange, ARR_STYLES, ARR_INSTRUMENTS, arrangementMidi, withIntroOutro, harmonize, pickStyle } from '../../web/arrange.js';
import { renderArrangement, mixGuide } from '../../server/synth.mjs';
import { renderVoice } from '../../server/verify.mjs';
import { encodeWav } from '../../server/dsp/wav.mjs';
import { barTicks, tickToTime, sanitize } from '../../web/score-core.js';
const lyrics = '[Verse]\n봄바람이 불어와 꽃잎이 흩날려요\n우리 함께 걸어요 이 길 끝까지\n[Chorus]\n노래해요 오늘을 기억해요 이 순간\n사랑해요 그대를 언제까지나';
let pass = 0, fail = 0; const bad = [];
const ok = (name, c, d = '') => { if (c) pass++; else { fail++; bad.push(name + ' ' + d); } };
const wantWav = process.argv.includes('--wav');
for (const ts of ['4/4', '3/4', '6/8', '2/4', '12/8', '5/4']) for (const st of ARR_STYLES.map((s) => s.id)) for (const full of [1, 2, 3]) {
  let sc; try { sc = composeScore({ lyrics, timeSig: ts, bpm: ts === '6/8' ? 76 : 108, key: 'G major', seed: 7 }).score ?? composeScore({ lyrics, timeSig: ts, bpm: 108, key: 'G major', seed: 7 }); } catch (e) { ok(`작곡 ${ts}`, false, e.message); continue; }
  if (!sc.notes) sc = sc.score;
  for (const io of [[0, 0], [2, 2]]) {
    const s2 = withIntroOutro(sc, io[0], io[1]);
    const name = `${ts} ${st} 풍성함${full} 전주${io[0]}`;
    let arr; try { arr = arrange(s2, { style: st, fullness: full, introBars: io[0], instruments: full === 3 ? ARR_INSTRUMENTS.map((x) => x.id) : undefined });
      if (arr.swing) s2.swing = { unit: 8, ratio: 0.667 }; } catch (e) { ok(name + ' 만들기', false, e.stack.split('\n').slice(0, 3).join(' | ')); continue; }
    const BT = barTicks(s2), end = s2.bars * BT;
    ok(name + ' 트랙 있음', arr.tracks.length >= 2, arr.tracks.length);
    let range = 0, out = 0, nan = 0, n = 0;
    for (const tr of arr.tracks) for (const x of tr.notes) { n++; if (!(x.t >= 0 && x.d > 0 && x.t + x.d <= end + 0.01)) out++; if (!Number.isFinite(x.t + x.d + x.p + x.v)) nan++; if (tr.id !== 'drums' && (x.p < 24 || x.p > 100)) range++; if (x.v < 1 || x.v > 127) range++; }
    ok(name + ' 음이 마디 안', out === 0 && nan === 0, `${out} ${nan}`); ok(name + ' 음역·세기', range === 0, range);
    // 반주가 가락을 가리지 않는다: 건반·기타의 가장 높은 음이 같은 때의 가락보다 낮다(가락이 낮을 때 제외)
    let cover = 0, cmp = 0;
    for (const tr of arr.tracks) if (['piano', 'guitar', 'pad'].includes(tr.id)) for (const x of tr.notes) for (const m of s2.notes) if (m.t < x.t + x.d && m.t + m.d > x.t) { cmp++; if (x.p > m.p && m.p >= 62) cover++; }
    ok(name + ' 가락을 가리지 않음', cmp === 0 || cover / cmp < 0.04, `${cover}/${cmp}`);
    if (io[0]) { ok(name + ' 전주만큼 밀림', s2.notes[0].t === sc.notes[0].t + io[0] * BT && s2.bars === sc.bars + io[0] + io[1]); ok(name + ' 전주에 소리 있음', arr.tracks.some((tr) => tr.notes.some((x) => x.t < io[0] * BT))); }
    const mid = arrangementMidi(s2, arr);
    ok(name + ' MIDI', mid[0] === 0x4d && mid.length > 200 && ((mid[10] << 8) | mid[11]) === arr.tracks.length + 2);
    try { sanitize(JSON.parse(JSON.stringify(s2))); ok(name + ' 악보 검사 통과', true); } catch (e) { ok(name + ' 악보 검사 통과', false, e.message); }
    if (wantWav && full === 2 && !io[0] && ts !== '5/4' && ts !== '2/4' && ts !== '12/8' && (st !== 'auto')) {
      const sr = 24000, dur = Math.min(24, tickToTime(s2, end) + 1), t0 = Date.now();
      const acc = renderArrangement(s2, arr, sr, dur), lead = renderVoice(s2, sr, dur), mix = mixGuide(lead, acc, -8);
      let pk = 0, nn = 0; for (let i = 0; i < mix.L.length; i++) { const v = Math.abs(mix.L[i]); if (v > pk) pk = v; if (v !== v) nn++; }
      ok(name + ' 소리(잘림·NaN 없음)', pk <= 0.9 && pk > 0.3 && nn === 0, `${pk} ${nn}`);
      await fs.writeFile(`test/eval/out/arr/${ts.replace('/', '-')}_${st}.wav`, encodeWav([mix.L, mix.R], sr));
      if (st === 'pop') console.log(`  ${ts} ${st}: 트랙 ${arr.tracks.map((t) => t.id + ':' + t.notes.length).join(' ')} · ${dur.toFixed(0)}초 소리 ${Date.now() - t0}ms`);
    }
  }
}
// 코드가 없는 악보에 코드 붙이기
{ const sc = composeScore({ lyrics, timeSig: '4/4', bpm: 100, key: 'C major', seed: 3 }); const s = sc.score || sc; const h = harmonize({ ...s, chords: [] }); ok('코드 붙이기: 첫 코드가 으뜸화음', h[0].s === 'C', h[0].s); ok('코드 붙이기: 마지막이 으뜸화음', h[h.length - 1].s === 'C', h[h.length - 1].s); ok('코드 붙이기: 조 안의 코드만', h.every((c) => ['C', 'Dm', 'Em', 'F', 'G', 'Am'].includes(c.s)), JSON.stringify(h.map((c) => c.s))); console.log('  코드 붙이기 예:', h.slice(0, 12).map((c) => c.s).join(' ')); }
{ const c = (await import('../../web/arrange.js')).cleanArrange; ok('설정 다듬기', c({ style: 'x', instruments: ['piano', 'zzz', 'piano'], fullness: 9, intro: -3 }).style === 'auto' && c({ instruments: ['piano', 'zzz', 'piano'] }).instruments.join() === 'piano' && c({ fullness: 9 }).fullness === 3 && c({ on: false }) === null && c(null) === null); }
ok('스타일 고르기: 6/8', pickStyle({ timeSig: [6, 8], tpb: 6, bpm: 76 }) === 'six8'); ok('스타일 고르기: 3/4', pickStyle({ timeSig: [3, 4], tpb: 4, bpm: 120 }) === 'waltz'); ok('스타일 고르기: 글에서', pickStyle({ timeSig: [4, 4], tpb: 4, bpm: 100 }, '잔잔한 어쿠스틱 발라드') === 'acoustic' && pickStyle({ timeSig: [4, 4], tpb: 4, bpm: 100 }, 'Korean rockabilly shuffle') === 'swing');
console.log(`편곡 엔진 ${pass}/${pass + fail} 통과`); for (const b of bad.slice(0, 25)) console.log('  ✗', b);
