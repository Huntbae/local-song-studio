import fs from 'node:fs/promises';
import path from 'node:path';
import { loadSongs, ROOT, CACHE } from './songs.mjs';
import { transcribe } from '../../server/transcribe.mjs';
const only = process.argv.slice(2);
for (const s of loadSongs()) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  const dir = path.join(CACHE, s.id);
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
  const rd = async (f) => { const b = await fs.readFile(path.join(dir, f)); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
  const track = { hopSec: meta.hopSec, midi: await rd('f0.bin'), conf: await rd('conf.bin'), rms: await rd('rms.bin') };
  const out = [];
  for (const ts of ['2/4', '3/4', '4/4']) {
    const r = await transcribe({ audioPath: path.join(dir, 'audio.wav'), songDir: dir, lyrics: '', timeSig: ts, reuseVocals: true, _noVerify: true, _noAsr: true, _noAlign: true, _track: track, pitchModelPath: 'x' });
    const ps = r.info.phaseScores; const mx = Math.max(...ps), mean = ps.reduce((a, b) => a + b, 0) / ps.length;
    out.push(`${ts}: ${ps.join(' ')} (최고−평균 ${(mx - mean).toFixed(3)})`);
  }
  console.log(s.id, s.ref.timeSig, '|', out.join(' | '));
}
