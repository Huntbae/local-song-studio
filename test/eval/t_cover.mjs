// 악보 → 곡 비교 실험: 안내 음원과 요청을 바꿔 가며 곡을 만들고, 악보를 따른 정도와 반주의 풍성함을 잰다.
//   node test/eval/t_cover.mjs [--only=V0,V2] [--seed=11] [--score=파일] [--noise=0.1]
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, EVAL } from './songs.mjs';
import { composeScore } from '../../server/compose.mjs';
import { arrange, withIntroOutro } from '../../web/arrange.js';
import { guideWav, checkAgainstScore } from '../../server/follow.mjs';
import * as mlx from '../../server/mlx.mjs';
import { readWav, resample, toMono } from '../../server/dsp/wav.mjs';
import { stftMag } from '../../server/dsp/fft.mjs';
import { onsetEnvelope } from '../../server/dsp/beat.mjs';
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const M = (f) => path.join(ROOT, 'models', f);
const seed = +arg('seed', 11), noise = +arg('noise', 0.1), only = arg('only', '').split(',').filter(Boolean);
const lyrics = '[Verse]\n창밖에 눈이 내려와\n조용히 너를 불러 봐\n하얀 길 위를 걸으며\n네 이름을 적어 봐\n[Chorus]\n눈 오는 날엔 만나요\n따뜻한 손을 잡아요\n오늘이 지나가기 전에\n내 맘을 전할게요';
const style = 'warm korean pop ballad, female vocal';
let base;
if (arg('score')) base = JSON.parse(await fs.readFile(arg('score'), 'utf8'));
else { const c = composeScore({ lyrics, timeSig: '4/4', bpm: 96, key: 'C major', seed: 5 }); base = c.score || c; }
const out = path.join(EVAL, 'out/cover'); await fs.mkdir(out, { recursive: true });

/** 반주가 얼마나 풍성한가: 반주(원곡 − 보컬)의 크기, 주파수 대역이 고루 찼는지, 소리가 얼마나 자주 새로 시작하는지 */
export async function richness(dir) {
  const mix = await readWav(path.join(dir, 'audio.wav')), voc = await readWav(path.join(dir, 'vocals.wav'));
  const m = resample(toMono(mix.channels), mix.sampleRate, 22050), v = resample(toMono(voc.channels), voc.sampleRate, 22050);
  const n = Math.min(m.length, v.length), inst = new Float32Array(n);
  let ei = 0, ev = 0;
  for (let i = 0; i < n; i++) { inst[i] = m[i] - v[i]; ei += inst[i] * inst[i]; ev += v[i] * v[i]; }
  const mags = stftMag(inst, 2048, 1024), bands = [[40, 200], [200, 800], [800, 3000], [3000, 10000]], be = [0, 0, 0, 0];
  for (const fr of mags) for (let k = 1; k < fr.length; k++) { const f = (k * 22050) / 2048; for (let b = 0; b < 4; b++) if (f >= bands[b][0] && f < bands[b][1]) be[b] += fr[k] * fr[k]; }
  const tot = be.reduce((a, b) => a + b, 0) || 1, share = be.map((x) => x / tot);
  const { env, fps } = onsetEnvelope(inst, 22050);
  let on = 0; for (let i = 1; i < env.length - 1; i++) if (env[i] > 1.2 && env[i] >= env[i - 1] && env[i] > env[i + 1]) on++;
  return { instDb: +(10 * Math.log10((ei || 1e-9) / (ev || 1e-9))).toFixed(1), bass: +share[0].toFixed(3), lowMid: +share[1].toFixed(3), mid: +share[2].toFixed(3), high: +share[3].toFixed(3), onsetsPerSec: +(on / (env.length / fps)).toFixed(2) };
}

const variants = {
  V0: { label: '지금 방식(가락만)', arr: false, tags: false },
  V1: { label: '가락만 + 악기 이름을 요청에', arr: false, tags: true },
  V2: { label: '편곡 안내 음원(-8dB) + 악기 이름', arr: true, accDb: -8, tags: true },
  V3: { label: '편곡 안내 음원(-14dB) + 악기 이름', arr: true, accDb: -14, tags: true },
  V4: { label: '가락만 + complete 작업(악기 지정)', arr: false, tags: true, complete: true },
  V5: { label: '편곡 안내 음원(-3dB) + 악기 이름', arr: true, accDb: -3, tags: true },
  V6: { label: '편곡 안내 음원(-8dB) + 악기 이름, 따르는 정도 0.7', arr: true, accDb: -8, tags: true, strength: 0.7 },
  V7: { label: '편곡 안내 음원(-6dB) + 악기 이름', arr: true, accDb: -6, tags: true },
};
const score = base;
const arr = arrange(score, { style: 'ballad', fullness: 2, styleText: style });
console.log(`악보: ${score.notes.length}음 ${score.bars}마디 ${score.bpm}bpm · 편곡 ${arr.style} [${arr.instruments.join(', ')}]`);
const model = await mlx.loadModelDir(M('ACE-Step-1.5-XL-Turbo-cover-4bit'));
for (const [id, v] of Object.entries(variants)) {
  if (only.length && !only.includes(id)) continue;
  const dir = path.join(out, `${id}_s${seed}_n${noise}`); await fs.mkdir(dir, { recursive: true });
  const g = guideWav(score, { arr: v.arr ? arr : null, accDb: v.accDb });
  await fs.writeFile(path.join(dir, 'guide.wav'), g.wav);
  const prompt = [style, ...(v.tags ? arr.tags : [])].join(', ');
  const body = { model, prompt, lyrics, bpm: score.bpm, keyscale: 'C major', timesignature: '4/4', seed, stream: true, task: v.complete ? 'complete' : 'cover', src_audio: g.wav.toString('base64'), cover_strength: 1, cover_noise_strength: noise, vocal_language: 'ko' };
  if (v.complete) { body.track_classes = ['keyboard', 'bass', 'drums', 'strings']; delete body.cover_strength; delete body.cover_noise_strength; }
  if (v.strength != null) body.cover_strength = v.strength;
  let wav = null, t0 = Date.now(), err = null;
  try { await mlx.postSSE('/v1/audio/music-generations', body, (ev) => { if (ev.type === 'complete' && ev.data) wav = Buffer.from(ev.data, 'base64'); else if (ev.type === 'error' || ev.error) throw new Error(ev.error?.message || ev.message || '생성 실패'); }); } catch (e) { err = e; }
  if (!wav) { console.log(`${id} ${v.label}: 실패 ${err?.message || '소리 없음'}`); continue; }
  await fs.writeFile(path.join(dir, 'audio.wav'), wav);
  const gen = ((Date.now() - t0) / 1000).toFixed(0);
  const chk = await checkAgainstScore({ audioPath: path.join(dir, 'audio.wav'), songDir: dir, score, modelPath: M('Kim_Vocal_2.onnx'), pitchModelPath: M('rmvpe.onnx'), alignModelPath: M('mms_fa.onnx') });
  const rich = await richness(dir);
  const vf = chk.info.verify || {};
  const res = { id, label: v.label, seed, noise, prompt, genSec: +gen, melodySame: vf.melody?.same, melodyNote: vf.melody?.notes, chord: vf.chords?.sim, lyric: chk.info.lyricSync, rich };
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify({ ...res, verify: vf }, null, 1));
  console.log(`${id} ${v.label} | 만들기 ${gen}초 | 가락 같은음 ${JSON.stringify(vf.melody?.same ?? vf.melody)} · 화음 ${JSON.stringify(vf.chords?.sim ?? vf.chords)} | 가사 ${JSON.stringify(chk.info.lyricSync)} | 반주 ${JSON.stringify(rich)}`);
}
