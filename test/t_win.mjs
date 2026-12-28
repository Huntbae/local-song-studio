// 특정 가사 줄이 어느 시간 구간에서 불렸는지 구간별 정렬 점수로 확인
import fs from 'node:fs/promises';
import { readWav, resample, toMono } from '../server/dsp/wav.mjs';
import { emissions, ctcAlign, romanize, FRAME_SEC } from '../server/dsp/align.mjs';
const VOC = JSON.parse(await fs.readFile('models/mms_fa_vocab.json', 'utf8'));
const [id, specJson] = process.argv.slice(2);
const spec = JSON.parse(specJson); // [[text, [[a,b],...]], ...]
const v = await readWav(`data/songs/${id}/vocals.wav`);
const x = resample(toMono(v.channels), v.sampleRate, 16000);
const { logp, T } = await emissions(x, 'models/mms_fa.onnx');
for (const [text, wins] of spec) {
  const toks = [...romanize(text.replace(/\s/g, '')).letters].map((c) => VOC[c]);
  const res = wins.map(([a, b]) => {
    const f0 = Math.round(a / FRAME_SEC), f1 = Math.min(T, Math.round(b / FRAME_SEC));
    const al = ctcAlign(logp.subarray(f0 * 31, f1 * 31), f1 - f0, toks);
    if (!al) return `${a}-${b}: 불가`;
    const sc = al.reduce((s, q) => s + q.score, 0) / al.length;
    return `${a}-${b}: ${sc.toFixed(2)} (시작 ${(a + al[0].start * FRAME_SEC).toFixed(1)}s)`;
  });
  console.log(text, '→', res.join(' | '));
}
