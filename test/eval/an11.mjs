// 만든 곡(편곡 실험 결과)을 다시 받아 적어, 가사가 모두 불렸는지 받아쓰기 글과 견준다
//   node test/eval/an11.mjs V2_s33_n0.1 V0_s33_n0.1
import fs from 'node:fs/promises';
import path from 'node:path';
import { transcribe } from '../../server/transcribe.mjs';
import { ROOT, EVAL } from './songs.mjs';
const M = (f) => path.join(ROOT, 'models', f);
const src = await fs.readFile(path.join(EVAL, 't_cover.mjs'), 'utf8');
const lyrics = JSON.parse('"' + /const lyrics = '((?:[^'\\]|\\.)*)'/.exec(src)[1].replace(/"/g, '\\"') + '"');
for (const id of process.argv.slice(2)) {
  const dir = path.join(EVAL, 'out/cover', id);
  try {
    const r = await transcribe({ audioPath: path.join(dir, 'audio.wav'), songDir: dir, lyrics, bpm: 96, key: 'C major', timeSig: '4/4', modelPath: M('Kim_Vocal_2.onnx'), pitchModelPath: M('rmvpe.onnx'), alignModelPath: M('mms_fa.onnx'), mlxBase: 'http://127.0.0.1:11234', asrModel: 'mlx-community/Qwen3-ASR-0.6B-8bit', reuseVocals: true, _noVerify: true });
    const i = r.info;
    console.log(id, '| 가사', JSON.stringify(i.lyricSync), '\n   들은 글:', (i.asrText || '').replace(/\s+/g, ' ').slice(0, 300), '\n   안 부른 줄:', JSON.stringify(i.unsung || i.lyricSync?.unsung || null), i.lyricsNote || '');
  } catch (e) { console.log(id, '실패', e.message); }
}
