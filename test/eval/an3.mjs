import fs from 'node:fs';
import { loadSongs, CACHE } from './songs.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
import { unitTimes } from '../../server/dsp/lyricsync.mjs';
import { mapRefWords } from './metrics.mjs';
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const show = process.argv[2];
for (const s of loadSongs()) {
  if (!s.ref?.words?.length) continue;
  let words; try { words = JSON.parse(fs.readFileSync(`${CACHE}/${s.id}/asr.json`, 'utf8')).words; } catch { continue; }
  const units = parseLyrics(s.lyrics);
  const ut = unitTimes(units, words);
  const { refs } = mapRefWords(s.lyrics, s.ref.words);
  const d = [], dc = []; let none = 0;
  for (const r of refs) { const tm = ut.times[r.ui]; if (tm.t == null) none++; else { d.push(tm.t - r.start); if (tm.conf >= 1) dc.push(tm.t - r.start); } }
  const b = med(d);
  const w = (arr, lim) => arr.filter((x) => Math.abs(x - b) <= lim).length;
  console.log(`${s.id} 받아쓰기 단어 ${words.length} | 가사 음절 맞음 ${(100 * ut.matched).toFixed(0)}% | Suno 단어 ${refs.length} 중 시각 없음 ${none} | 있는 것 가운데 0.3초 ${(100 * w(d, 0.3) / d.length).toFixed(1)}% 0.5초 ${(100 * w(d, 0.5) / d.length).toFixed(1)}% 1초 ${(100 * w(d, 1) / d.length).toFixed(1)}% | 확실한 것(${dc.length}) 0.5초 ${(100 * w(dc, 0.5) / dc.length).toFixed(1)}% 1초 ${(100 * w(dc, 1) / dc.length).toFixed(1)}% | 치우침 ${(b * 1000).toFixed(0)}ms`);
  if (show === s.id) {
    console.log(s.lyrics.split('\n').slice(0, 14).join(' / '));
    console.log('Suno:', s.ref.words.filter((w) => w.start_s < 30).map((w) => `${w.start_s.toFixed(1)} ${w.word.replace(/\n/g, '⏎')}`).join(' | '));
    console.log('ASR :', words.filter((w) => w.start < 30).map((w) => `${w.start.toFixed(1)} ${w.word}`).join(' | '));
  }
}
