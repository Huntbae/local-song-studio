import { transcribe } from '../server/transcribe.mjs';
import fs from 'node:fs/promises';
const req = JSON.parse(await fs.readFile('test/req.json', 'utf8'));
const t0 = Date.now();
const r = await transcribe({
  audioPath: process.argv[2] || 'test/song.wav', songDir: 'test', lyrics: req.lyrics, bpm: req.bpm, key: req.keyscale, timeSig: req.timesignature,
  modelPath: 'models/Kim_Vocal_2.onnx', mlxBase: 'http://127.0.0.1:11234', asrModel: 'mlx-community/Qwen3-ASR-0.6B-8bit', reuseVocals: true,
  onProgress: (s, p) => process.stdout.write(`\r${s} ${(p * 100).toFixed(0)}%   `),
});
console.log('\n', Date.now() - t0, 'ms');
console.log(JSON.stringify(r.info, null, 1));
const s = r.score;
console.log('key', s.key, 'bpm', s.bpm, 'bars', s.bars, 'clef', s.clef, 'grid', s.grid);
const NN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
console.log(s.notes.map(n => `${n.t}:${NN[n.p % 12]}${Math.floor(n.p / 12) - 1}/${n.d}${n.l ? '(' + n.l + ')' : ''}`).join(' '));
console.log('chords', s.chords.map(c => `${c.t}:${c.s}`).join(' '));
console.log('sections', JSON.stringify(s.sections));
await fs.writeFile('test/score.json', JSON.stringify(s));
