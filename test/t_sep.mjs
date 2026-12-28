import { readWav, writeWav, resample, toMono } from '../server/dsp/wav.mjs';
import { separateVocals } from '../server/dsp/separate.mjs';
const t0 = Date.now();
const w = await readWav('test/song.wav');
console.log('read', w.sampleRate, w.channels.length, w.channels[0].length, Date.now() - t0);
const L = resample(w.channels[0], w.sampleRate, 44100), R = resample(w.channels[1], w.sampleRate, 44100);
console.log('resampled', L.length, Date.now() - t0);
const [vL, vR] = await separateVocals(L, R, 'models/Kim_Vocal_2.onnx', (r) => process.stdout.write(`\r${(r * 100).toFixed(0)}% ${Date.now() - t0}ms `));
console.log('\nseparated', Date.now() - t0);
await writeWav('test/vocals.wav', [vL, vR], 44100);
const iL = new Float32Array(L.length), iR = new Float32Array(L.length);
for (let i = 0; i < L.length; i++) { iL[i] = L[i] - vL[i]; iR[i] = R[i] - vR[i]; }
await writeWav('test/inst.wav', [iL, iR], 44100);
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
console.log('rms mix', rms(L).toFixed(4), 'voc', rms(vL).toFixed(4), 'inst', rms(iL).toFixed(4));
