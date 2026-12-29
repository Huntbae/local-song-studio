import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, CACHE } from './songs.mjs';
import { estimateTempo, trackBeats, extendBeats } from '../../server/dsp/beat.mjs';
import { beatPhaseHist, classifyFeel, beatAlternation, subdivideBeats } from '../../server/dsp/meter.mjs';
for (const s of loadSongs()) {
  const j = JSON.parse(await fs.readFile(path.join(CACHE, s.id, 'env.json'), 'utf8')); const env = Float32Array.from(j.env), low = Float32Array.from(j.low), fps = j.fps, dur = j.dur;
  const given = process.argv.includes('--given') ? s.given?.bpm : null;
  const tempo = estimateTempo(env, fps, given || null);
  const beats = extendBeats(trackBeats(env, fps, tempo.period), dur, tempo.period / fps).beats.filter((b) => b >= 0 && b <= dur);
  const c = classifyFeel(beatPhaseHist(env, fps, beats));
  let extra = '';
  if (c.feel === 'swing16') { const c2 = classifyFeel(beatPhaseHist(env, fps, subdivideBeats(beats, 2))); extra = ` | 2배로 보면 ${c2.feel} ${c2.ratio.toFixed(2)}`; }
  if (c.feel === 'triple') { const c3 = classifyFeel(beatPhaseHist(env, fps, subdivideBeats(beats, 3))); extra = ` | 3배로 보면 ${c3.feel} ${c3.ratio.toFixed(2)} ${JSON.stringify(c3.f)}`; }
  console.log(`${s.id} ${tempo.bpm.toFixed(0)}bpm (태그 ${s.ref.bpm ?? '?'} ${s.ref.timeSig} ${s.ref.feel}) → ${c.feel} ${c.ratio.toFixed(2)} | 저음 되풀이 ${JSON.stringify(beatAlternation(low, fps, beats))} | ${JSON.stringify(c.f)}${extra}`);
}
