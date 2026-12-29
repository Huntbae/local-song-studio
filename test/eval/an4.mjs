// 믿을 만한 기준이 아닌 곳(Suno와 받아쓰기가 서로 다르거나 받아쓰기가 못 들은 곳)에서 우리와 Suno가 다른 경우: 누가 맞는지 보려고 줄 단위로 나란히 적는다
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, CACHE } from './songs.mjs';
import { alignLyricsAudio } from '../../server/dsp/align.mjs';
import { unitTimes } from '../../server/dsp/lyricsync.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
import { buildRefs } from './metrics.mjs';
const id = process.argv[2];
const s = loadSongs().find((x) => x.id === id), dir = path.join(CACHE, id);
const meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
const rd = async (f) => { const b = await fs.readFile(path.join(dir, f)); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const track = { hopSec: meta.hopSec, midi: await rd('f0.bin') }, logp = await rd('emis.bin');
let words = []; try { words = JSON.parse(await fs.readFile(path.join(dir, 'asr.json'), 'utf8')).words; } catch {}
const units = parseLyrics(s.lyrics), at = unitTimes(units, words).times;
const fa = await alignLyricsAudio(null, units, null, { track, emis: { logp, T: logp.length / 31 }, anchorTimes: words.length ? at : null });
const { refs } = buildRefs(s.lyrics, s.ref.lines, at);
const refBy = new Map(refs.map((r) => [r.ui, r]));
const voicedIn = (a, b) => { let v = 0, n = 0; for (let i = Math.round(a / track.hopSec); i < Math.round(b / track.hopSec); i++) { n++; if (track.midi[i] === track.midi[i]) v++; } return n ? v / n : 0; };
let i = 0;
while (i < units.length) {
  let j = i; while (j < units.length && units[j].line === units[i].line) j++;
  const tm = fa.times.slice(i, j), t0 = tm[0].start ?? tm[0].t, t1 = tm[tm.length - 1].end;
  const rf = []; for (let k = i; k < j; k++) if (refBy.has(k)) rf.push(refBy.get(k));
  const r0 = rf[0], bad = rf.filter((r) => { const t = fa.times[r.ui].start ?? fa.times[r.ui].t; return t == null || Math.abs(t - r.start) > 0.5; }).length;
  const asr = []; for (let k = i; k < j; k++) if (at[k]?.t != null) asr.push(at[k].t);
  const sc = tm.reduce((a, x) => a + (x.score ?? -20), 0) / tm.length;
  console.log(`${bad ? '✗' : ' '} 줄${String(units[i].line).padStart(2)} 우리 ${t0?.toFixed(1)}~${t1?.toFixed(1)} (${((t1 - t0) / (j - i)).toFixed(2)}초/음절, 노래 ${(100 * voicedIn(t0, t1)).toFixed(0)}%, 점수 ${sc.toFixed(1)}) | Suno ${r0 ? r0.start.toFixed(1) : '-'}~${rf.length ? rf[rf.length - 1].start.toFixed(1) : '-'} 어긋남 ${bad}/${rf.length} | 받아쓰기 ${asr.length ? asr[0].toFixed(1) + '~' + asr[asr.length - 1].toFixed(1) : '-'} (${asr.length}/${j - i}) | ${units.slice(i, j).map((u) => u.s).join('').slice(0, 22)}`);
  i = j;
}
