// 평가 실행: 준비해 둔 곡(cache/)으로 받아 적기를 돌리고 지표를 낸다.
//   node test/eval/run.mjs [--tag=이름] [--asr] [--given] [--opt='{"timeSig":"auto"}'] [곡 id …]
//   --asr   받아쓰기를 새로 돌린다(모델 서버 필요). 없으면 저장해 둔 asr.json을 쓴다
//   --given 보관함 곡에 만들 때의 빠르기·조·박자를 알려 준다(앱에서 만든 곡의 실제 조건)
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { loadSongs, ROOT, CACHE, EVAL } from './songs.mjs';
import { transcribe } from '../../server/transcribe.mjs';
import { structure, pitch, lyric, mapRefWords, buildRefs, lyricRef } from './metrics.mjs';
import { unitTimes } from '../../server/dsp/lyricsync.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
const args = process.argv.slice(2);
const arg = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const tag = arg('tag', 'run'), opt = JSON.parse(arg('opt', '{}'));
const only = args.filter((a) => !a.startsWith('--'));
const M = (f) => path.join(ROOT, 'models', f);
const outDir = path.join(EVAL, 'out', tag);
await fs.mkdir(outDir, { recursive: true });
const pct = (a, b) => (b ? (100 * a / b).toFixed(2) + '%' : '-');
const rows = [];
for (const s of loadSongs()) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  const dir = path.join(CACHE, s.id);
  if (!fsSync.existsSync(path.join(dir, 'f0.bin')) || !fsSync.existsSync(path.join(dir, 'emis.bin'))) { console.log(s.id, '준비 안 됨(prep.mjs 먼저)'); continue; }
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
  const rd = async (f) => { const b = await fs.readFile(path.join(dir, f)); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
  const track = { hopSec: meta.hopSec, midi: await rd('f0.bin'), conf: await rd('conf.bin'), rms: await rd('rms.bin') };
  const logp = await rd('emis.bin');
  let words = null; try { words = JSON.parse(await fs.readFile(path.join(dir, 'asr.json'), 'utf8')).words; } catch {}
  const useAsr = args.includes('--asr') || !words;
  const given = args.includes('--given') ? s.given : {};
  const dbg = {};
  const t0 = Date.now();
  let r = null, err = null;
  try {
    r = await transcribe({
      audioPath: path.join(dir, 'audio.wav'), songDir: dir, lyrics: s.lyrics, bpm: given.bpm, key: given.key, timeSig: given.timeSig || 'auto',
      modelPath: M('Kim_Vocal_2.onnx'), pitchModelPath: M('rmvpe.onnx'), alignModelPath: M('mms_fa.onnx'), mlxBase: 'http://127.0.0.1:11234', asrModel: 'mlx-community/Qwen3-ASR-0.6B-8bit',
      reuseVocals: true, _noVerify: !args.includes('--verify'), _track: track, _emis: { logp, T: logp.length / 31 }, _words: useAsr ? undefined : words, _debug: dbg, ...opt,
    });
  } catch (e) { err = e; }
  const row = { id: s.id, title: s.title, sec: ((Date.now() - t0) / 1000).toFixed(0) };
  if (err) { row.error = err.stack || String(err); rows.push(row); console.log(s.id, '실패:', err.message); continue; }
  const sc = r.score, secOf = dbg.secOfTick;
  const st = structure(sc);
  const pm = pitch(sc, track, dbg.tuning, secOf);
  const units = parseLyrics(s.lyrics);
  const { refs, miss } = mapRefWords(s.lyrics, s.ref.words);
  const lm = lyric(sc, units, secOf, refs, dbg.sync?.fa?.times || null);
  const asrW = r.words || words || [];
  const R2 = s.ref.lines?.length ? buildRefs(s.lyrics, s.ref.lines, asrW.length ? unitTimes(units, asrW).times : null) : null;
  const lr = R2 ? lyricRef(sc, secOf, R2.refs) : null;
  const skippedN = (dbg.sync?.fa?.times || []).filter((x) => x.skipped).length;
  lm.unsung = r.info.lyricSync?.skipped ?? skippedN; lm.sung = units.length - lm.unsung;
  Object.assign(row, {
    bpm: sc.bpm, refBpm: s.ref.bpm, timeSig: sc.timeSig.join('/'), refTimeSig: s.ref.timeSig, key: sc.key.name, refKey: s.ref.key || null, grid: sc.grid, bars: sc.bars,
    structure: { pass: st.pass, total: st.total, fails: st.checks.filter((c) => !c.ok) }, pitch: pm, lyric: lm, lref: lr, refMapMiss: miss, feel: r.info.feel, swing: r.info.swing, refFeel: s.ref.feel,
    info: { lyricSync: r.info.lyricSync, lyricsNote: r.info.lyricsNote, pitchMatch: r.info.pitchMatch, verify: r.info.verify ? { same: r.info.verify.melody?.same, chord: r.info.verify.chords?.sim } : undefined },
  });
  rows.push(row);
  const clean = JSON.parse(JSON.stringify(sc)); for (const n of clean.notes) delete n.ui;
  await fs.writeFile(path.join(outDir, s.id + '.score.json'), JSON.stringify(clean));
  await fs.writeFile(path.join(outDir, s.id + '.dbg.json'), JSON.stringify({ score: sc, times: dbg.sync?.fa?.times || null, refs }));
  const bpmOk = !s.ref.bpm ? '' : Math.abs(sc.bpm / s.ref.bpm - 1) < 0.04 ? '=' : Math.abs(sc.bpm / s.ref.bpm - 2) < 0.08 ? 'x2' : Math.abs(sc.bpm / s.ref.bpm - 0.5) < 0.02 ? '/2' : 'X';
  console.log(`${s.id} ${String(s.title).slice(0, 10).padEnd(10)} | ${sc.bpm}bpm(${s.ref.bpm ?? '?'}${bpmOk}) ${row.timeSig}(${s.ref.timeSig}) ${r.info.feel}${r.info.swing ? ' ' + r.info.swing.ratio : ''}(${s.ref.feel}) ${sc.key.name} | 구조 ${st.pass}/${st.total} | 음표 ${pm.notes} 같은음 ${pct(pm.noteOk, pm.noteAll)} 헛 ${pm.ghost} 덮음 ${pct(pm.covered, pm.voiced)} 프레임 ${pct(pm.same, pm.voiced)} | 가사 ${lm.placed}/${lm.sung}${lm.shared ? '(함께 ' + lm.shared + ')' : ''}${lm.unsung ? '(안 부름 ' + lm.unsung + ')' : ''} | ` + (lr ? `기준 ${lr.tn}: 빠짐 ${lr.tmiss} 0.15초 ${pct(lr.t15, lr.tn)} 0.3초 ${pct(lr.t30, lr.tn)} 0.5초 ${pct(lr.t50, lr.tn)} 치우침 ${lr.biasMs}ms` : `정렬기 0.15초 ${pct(lm.align15, lm.alignAll)}`));
  for (const f of st.checks.filter((c) => !c.ok)) console.log('     ✗', f.name, f.detail);
}
// 합계
const sum = (f) => rows.reduce((a, r) => a + (r.error ? 0 : f(r) || 0), 0);
const okRows = rows.filter((r) => !r.error);
const S = {
  songs: rows.length, converted: okRows.length,
  structure: [sum((r) => r.structure.pass), sum((r) => r.structure.total)],
  noteSame: [sum((r) => r.pitch.noteOk), sum((r) => r.pitch.noteAll)], ghost: [sum((r) => r.pitch.ghost), sum((r) => r.pitch.notes)],
  covered: [sum((r) => r.pitch.covered), sum((r) => r.pitch.voiced)], frameSame: [sum((r) => r.pitch.same), sum((r) => r.pitch.voiced)],
  placed: [sum((r) => r.lyric.placed), sum((r) => r.lyric.sung)], shared: sum((r) => r.lyric.shared), unsung: sum((r) => r.lyric.unsung), align15: [sum((r) => r.lyric.align15), sum((r) => r.lyric.alignAll)],
  refTrust: [sum((r) => r.lref?.tn), sum((r) => r.lref?.n)], refMiss: [sum((r) => r.lref?.tmiss), sum((r) => r.lref?.tn)], ref15: [sum((r) => r.lref?.t15), sum((r) => r.lref?.tn)], ref30: [sum((r) => r.lref?.t30), sum((r) => r.lref?.tn)], ref50: [sum((r) => r.lref?.t50), sum((r) => r.lref?.tn)],
  all50: [sum((r) => r.lref?.w50), sum((r) => r.lref?.n)],
  meter: [okRows.filter((r) => r.timeSig === r.refTimeSig).length, okRows.length], tempo: [okRows.filter((r) => r.refBpm && Math.abs(r.bpm / r.refBpm - 1) < 0.04).length, okRows.filter((r) => r.refBpm).length],
  feel: [okRows.filter((r) => (r.feel === 'straight') === (r.refFeel === 'straight')).length, okRows.length],
};
console.log(`\n[${tag}] 변환 성공 ${S.converted}/${S.songs} | 구조 ${S.structure.join('/')} (${pct(...S.structure)}) | 박자표 ${S.meter.join('/')} 빠르기 ${S.tempo.join('/')} 느낌 ${S.feel.join('/')}`);
console.log(`  음표 같은음 ${pct(...S.noteSame)} (${S.noteSame.join('/')}) | 헛음표 ${pct(...S.ghost)} (${S.ghost.join('/')}) | 노래 덮음 ${pct(...S.covered)} | 프레임 같은음 ${pct(...S.frameSame)}`);
console.log(`  가사 배치 ${pct(...S.placed)} (${S.placed.join('/')}, 부르지 않은 것으로 본 음절 ${S.unsung}) | 믿을 만한 기준 ${S.refTrust.join('/')}: 빠짐 ${S.refMiss[0]} · 0.15초 ${pct(...S.ref15)} · 0.3초 ${pct(...S.ref30)} · 0.5초 ${pct(...S.ref50)} | Suno 전체 기준 0.5초 ${pct(...S.all50)}`);
await fs.writeFile(path.join(outDir, 'summary.json'), JSON.stringify({ tag, opt, when: new Date().toISOString(), S, rows }, null, 1));
