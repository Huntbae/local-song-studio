// 평가 준비: 곡마다 보컬 분리, 음높이 추적, 가사 정렬용 음향 확률을 한 번만 계산해 cache/에 둔다(오래 걸리는 단계).
//   node test/eval/prep.mjs [곡 id …]
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { loadSongs, ROOT, CACHE } from './songs.mjs';
import { readWav, encodeWav, resample, toMono } from '../../server/dsp/wav.mjs';
import { separateVocals } from '../../server/dsp/separate.mjs';
import { trackPitchRMVPE } from '../../server/dsp/rmvpe.mjs';
import { emissions } from '../../server/dsp/align.mjs';
const M = (f) => path.join(ROOT, 'models', f);
const only = process.argv.slice(2);
const T0 = Date.now(), el = () => ((Date.now() - T0) / 1000).toFixed(0) + '초';
for (const s of loadSongs()) {
  if (only.length && !only.includes(s.id)) continue;
  const dir = path.join(CACHE, s.id);
  await fs.mkdir(dir, { recursive: true });
  const audio = path.join(dir, 'audio.wav'), vocals = path.join(dir, 'vocals.wav');
  if (!fsSync.existsSync(audio)) { try { await fs.link(s.src, audio); } catch { await fs.copyFile(s.src, audio); } }
  if (!fsSync.existsSync(vocals)) {
    if (s.vocals && fsSync.existsSync(s.vocals)) { try { await fs.link(s.vocals, vocals); } catch { await fs.copyFile(s.vocals, vocals); } }
    else {
      const w = await readWav(audio);
      const L = resample(w.channels[0], w.sampleRate, 44100), R = w.channels[1] ? resample(w.channels[1], w.sampleRate, 44100) : L;
      const [vL, vR] = await separateVocals(L, R, M('Kim_Vocal_2.onnx'));
      await fs.writeFile(vocals + '.part', encodeWav([vL, vR], 44100)); await fs.rename(vocals + '.part', vocals);
      console.log(`[${el()}] ${s.id} 보컬 분리 끝`);
    }
  }
  const f0p = path.join(dir, 'f0.bin'), emp = path.join(dir, 'emis.bin');
  if (!fsSync.existsSync(f0p) || !fsSync.existsSync(emp)) {
    const v = await readWav(vocals);
    const voc16 = resample(toMono(v.channels), v.sampleRate, 16000);
    if (!fsSync.existsSync(f0p)) {
      const tr = await trackPitchRMVPE(voc16, M('rmvpe.onnx'));
      await fs.writeFile(path.join(dir, 'f0.json'), JSON.stringify({ hopSec: tr.hopSec, n: tr.midi.length, keys: Object.keys(tr) }));
      await fs.writeFile(f0p, Buffer.from(tr.midi.buffer, tr.midi.byteOffset, tr.midi.byteLength));
      for (const k of ['conf', 'rms']) await fs.writeFile(path.join(dir, k + '.bin'), Buffer.from(tr[k].buffer, tr[k].byteOffset, tr[k].byteLength));
      console.log(`[${el()}] ${s.id} 음높이 추적 끝 (${tr.midi.length}프레임)`);
    }
    if (!fsSync.existsSync(emp)) {
      const e = await emissions(voc16, M('mms_fa.onnx'));
      await fs.writeFile(emp, Buffer.from(e.logp.buffer, e.logp.byteOffset, e.logp.byteLength));
      console.log(`[${el()}] ${s.id} 정렬용 음향 확률 끝 (${e.T}프레임)`);
    }
  }
}
console.log(`[${el()}] 준비 끝`);
