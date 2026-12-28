import fs from 'node:fs/promises';
import { readWav, resample, toMono } from '../server/dsp/wav.mjs';
import { trackPitchMono } from '../server/dsp/pitch.mjs';
import { trackPitchRMVPE } from '../server/dsp/rmvpe.mjs';
import { compare } from './t_eval.mjs';
for (const id of process.argv.slice(2)) {
  const dir = id.includes('/') ? null : `data/songs/${id}`;
  const v = await readWav(dir ? `${dir}/vocals.wav` : id);
  const voc16 = resample(toMono(v.channels), v.sampleRate, 16000);
  let t0 = Date.now();
  const y = trackPitchMono(voc16, 16000);
  const tY = Date.now() - t0; t0 = Date.now();
  const r = await trackPitchRMVPE(voc16, 'models/rmvpe.onnx');
  const tR = Date.now() - t0;
  const n = Math.min(y.midi.length, r.midi.length);
  let both = 0, agree = 0, oct = 0, yOnly = 0, rOnly = 0, semi = 0;
  for (let i = 0; i < n; i++) {
    const a = y.midi[i], b = r.midi[i];
    const va = a === a, vb = b === b;
    if (va && vb) { both++; const d = Math.abs(a - b); if (d < 0.5) agree++; else if (Math.abs(d - 12) < 0.6 || Math.abs(d - 24) < 0.6) oct++; else if (d < 2.5) semi++; }
    else if (va) yOnly++; else if (vb) rOnly++;
  }
  console.log(id, `YIN ${tY}ms RMVPE ${tR}ms | 둘 다 유성 ${(both / 100).toFixed(1)}s 일치 ${(100 * agree / both).toFixed(1)}% 옥타브차 ${(100 * oct / both).toFixed(1)}% 근접 ${(100 * semi / both).toFixed(1)}% | YIN만 ${(yOnly / 100).toFixed(1)}s RMVPE만 ${(rOnly / 100).toFixed(1)}s`);
  if (dir) { const score = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8')); compare(score, r, '  현재 악보 vs RMVPE'); compare(score, y, '  현재 악보 vs YIN  '); }
}
