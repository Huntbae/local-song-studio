import fs from 'node:fs/promises';
import path from 'node:path';
import { CACHE } from './songs.mjs';
for (const id of process.argv.slice(2)) {
  const j = JSON.parse(await fs.readFile(path.join(CACHE, id, 'env.json'), 'utf8')); const env = Float32Array.from(j.env), fps = j.fps, n = env.length;
  const ac = []; const lagMax = Math.round(fps * 4);
  for (let lag = 0; lag <= lagMax; lag++) { let s = 0; for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag]; ac.push(s / (n - lag)); }
  const peaks = [];
  for (let l = 8; l < lagMax; l++) if (ac[l] > ac[l - 1] && ac[l] >= ac[l + 1] && ac[l] > 0.08 * ac[0]) peaks.push([l, ac[l] / ac[0]]);
  console.log(id, peaks.map(([l, v]) => `${(l / fps).toFixed(3)}초(${(60 * fps / l).toFixed(0)}bpm):${v.toFixed(2)}`).join('  '));
}
