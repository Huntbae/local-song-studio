// 실제 곡으로 받아 적기를 다시 돌리고 노래와의 일치도를 잰다 (가사 생략 가능)
import fs from 'node:fs/promises';
import { transcribe } from '../server/transcribe.mjs';
import { readWav, resample, toMono } from '../server/dsp/wav.mjs';
import { trackPitchRMVPE } from '../server/dsp/rmvpe.mjs';
import { compare } from './t_eval.mjs';
const args = process.argv.slice(2);
const withAsr = args.includes('--asr'), save = args.includes('--save');
const dec = args.find((a) => a.startsWith('--dec=')); const decode = dec ? JSON.parse(dec.slice(6)) : undefined;
const yin = args.includes('--yin');
let tot = 0, n = 0;
for (const id of args.filter((a) => !a.startsWith('--'))) {
  const dir = `data/songs/${id}`;
  const meta = JSON.parse(await fs.readFile(`${dir}/meta.json`, 'utf8'));
  const p = meta.params || {};
  let cached = null; if (args.includes('--cached')) { try { cached = JSON.parse(await fs.readFile(`${dir}/asr.json`, 'utf8')).words; } catch {} }
  const r = await transcribe({
    audioPath: `${dir}/audio.wav`, songDir: dir, lyrics: meta.lyrics, bpm: p.bpm, key: p.key, timeSig: p.timeSig || '4/4',
    modelPath: 'models/Kim_Vocal_2.onnx', pitchModelPath: 'models/rmvpe.onnx', alignModelPath: args.includes('--noalign') ? null : 'models/mms_fa.onnx', mlxBase: 'http://127.0.0.1:11234', asrModel: 'mlx-community/Qwen3-ASR-0.6B-8bit',
    reuseVocals: true, _noVerify: true, _sync: JSON.parse((args.find((a) => a.startsWith('--sync=')) || '--sync={}').slice(7)), _noAsr: !withAsr && !cached, _words: cached && !withAsr ? cached : undefined, _decode: decode, _yin: yin,
  });
  const v = await readWav(`${dir}/vocals.wav`);
  const f0 = await trackPitchRMVPE(resample(toMono(v.channels), v.sampleRate, 16000), 'models/rmvpe.onnx');
  const c = compare(r.score, f0, `${id} 음표 ${r.score.notes.length} 조 ${r.score.key.name} ${r.info.pitchModel}`);
  { const maj = r.score.key.mode === 'minor' ? (r.score.key.tonic + 3) % 12 : r.score.key.tonic; const sc = [0,2,4,5,7,9,11].map((x) => (x + maj) % 12);
    const out = r.score.notes.filter((q) => !sc.includes(q.p % 12)); const d1 = r.score.notes.filter((q) => q.d === 1).length;
    { const tpb = r.score.tpb, ns = r.score.notes, c = [0, 0, 0]; for (const q of ns) c[q.t % 2 === 1 ? 2 : q.t % tpb === 0 ? 0 : 1]++; const pct = (x) => (100 * x / ns.length).toFixed(0) + '%'; { const h = Array(16).fill(0); for (const q of ns) h[q.t % 16]++; console.log('   마디 안 자리별', h.join(' ')); } console.log('   시작 자리: 정박', pct(c[0]), '8분 엇박', pct(c[1]), '16분 자리', pct(c[2]), '| 길이가 홀수 칸인 음표', pct(ns.filter((q) => q.d % 2 === 1).length)); }
    console.log('   조 밖의 음', out.length, '(16분짜리', out.filter((q) => q.d === 1).length + ')', '| 16분음표', d1, '/', r.score.notes.length); }
  if (r.info.lyricSync) console.log('   가사 맞춤', JSON.stringify(r.info.lyricSync), '가사 일치', r.info.lyricMatch, r.info.lyricsNote);
  tot += c.okRate; n++;
  if (save) await fs.writeFile(`test/exp_${id}.json`, JSON.stringify(r.score));
}
console.log('평균 일치', (100 * tot / n).toFixed(1) + '%');
