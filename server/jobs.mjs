// 생성·받아쓰기 작업 대기열
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as store from './store.mjs';
import * as mlx from './mlx.mjs';
import fsSync from 'node:fs';
import { SEP_MODEL, PITCH_MODEL, ALIGN_MODEL, COVER_MODEL_DIR, MLX_BASE, loadSettings } from './config.mjs';
import { guideWav, FOLLOW } from './follow.mjs';
import { decodeWav } from './dsp/wav.mjs';

function makeQueue() {
  const items = [];
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    while (items.length) {
      const fn = items.shift();
      try { await fn(); } catch (e) { console.error('[작업 오류]', e); }
    }
    running = false;
  };
  return { push(fn) { items.push(fn); pump(); }, get size() { return items.length + (running ? 1 : 0); } };
}
const genQueue = makeQueue();
const trQueue = makeQueue();
const cancels = new Map();

export function queueSizes() { return { generate: genQueue.size, transcribe: trQueue.size }; }

const hasHangul = (s) => /[\uAC00-\uD7A3]/.test(s || '');
const styleCache = new Map();

const TRANSLATE_SYS = {
  music: 'You convert a music style description into concise English style tags for a text-to-music model. Keep every detail (genre, mood, instruments, vocal type, tempo). Output ONLY the comma-separated English tags on one line. No explanations.',
  sound: 'You translate a sound effect description into one concise English prompt for a text-to-sound-effect model. Output ONLY the English prompt on one line. No explanations.',
  image: 'You turn a song title and style into one concise English prompt describing an album cover illustration (subject, mood, colors, art style). Never include any text or letters in the image. Output ONLY the English prompt on one line.',
};
/** 한글로 쓴 설명을 모델이 잘 알아듣는 영어로 바꾼다 */
export async function translateStyle(style, chatModel, kind = 'music') {
  if ((kind !== 'image' && !hasHangul(style)) || !chatModel) return style;
  const ck = kind + ':' + style;
  if (styleCache.has(ck)) return styleCache.get(ck);
  try {
    const { buf } = await mlx.postForBuffer('/v1/chat/completions', {
      model: chatModel, temperature: 0.2, max_tokens: 160,
      messages: [{ role: 'system', content: TRANSLATE_SYS[kind] }, { role: 'user', content: style }],
    }, 180000);
    let out = JSON.parse(buf.toString('utf8')).choices?.[0]?.message?.content || '';
    out = out.replace(/[`*#"\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (out && !hasHangul(out)) { styleCache.set(ck, out); return out; }
  } catch (e) { console.error('[영어 변환 실패]', e.message); }
  return style;
}

function wavDuration(buf) {
  try { const w = decodeWav(buf); return w.channels[0].length / w.sampleRate; } catch { return 0; }
}

export function cancel(id) {
  const c = cancels.get(id);
  if (c) c();
}

// ───────── 노래 생성 ─────────
export function enqueueGenerate(id) {
  genQueue.push(async () => {
    const song = store.get(id);
    if (!song || song.trashed || song.status === 'cancelled') return;
    let cancelled = false;
    try {
      const models = await mlx.pickModels();
      if (!models.music) throw new Error('음악 생성 모델(ACE-Step)을 찾지 못했습니다. MLX-Serve가 켜져 있는지 확인해 주세요.');
      await store.update(id, { status: 'generating', progress: { ratio: 0.01, label: '준비 중' } });
      const p = song.params;
      let style = song.style || '';
      if (loadSettings().translateStyle && hasHangul(style)) {
        await store.update(id, { progress: { ratio: 0.02, label: '스타일을 영어 태그로 바꾸는 중' } }, false);
        style = await translateStyle(style, models.chat);
      }
      const tags = [style];
      if (!song.instrumental && p.vocal === 'male') tags.push('male vocal');
      if (!song.instrumental && p.vocal === 'female') tags.push('female vocal');
      if (song.instrumental) tags.push('instrumental', 'no vocals');
      const prompt = tags.filter(Boolean).join(', ');
      const body = {
        model: models.music, prompt, lyrics: song.instrumental ? '' : (song.lyrics || ''),
        duration_seconds: p.duration, bpm: p.bpm, keyscale: p.key, timesignature: p.timeSig, seed: p.seed, stream: true,
      };
      if (song.fromScore) {
        // 악보 → 곡: 악보를 연주한 안내 음원을 뼈대로 삼아 만든다 (가락·박자·길이를 악보에서 가져온다)
        const score = await store.readScore(id);
        if (!score || !(score.notes || []).length) throw new Error('악보에 음표가 없습니다. 악보를 먼저 채워 주세요.');
        if (!fsSync.existsSync(path.join(COVER_MODEL_DIR, 'fsq.safetensors'))) throw new Error('악보로 곡을 만드는 모델 묶음이 없습니다 . 왼쪽 아래 "설치 상태 보기"에서 「악보로 곡 만들기」 모델을 받아 주세요.');
        await store.update(id, { progress: { ratio: 0.02, label: '악보를 안내 음원으로 바꾸는 중' } }, false);
        const g = guideWav(score, { instrumental: !!song.instrumental });
        await fsp.writeFile(path.join(store.songDir(id), 'guide.wav'), g.wav);
        await mlx.freeMemory(path.basename(COVER_MODEL_DIR));
        body.model = await mlx.loadModelDir(COVER_MODEL_DIR);
        body.task = 'cover';
        body.src_audio = g.wav.toString('base64');
        body.cover_strength = 1;
        body.cover_noise_strength = (FOLLOW[song.fromScore.follow] || FOLLOW.balanced).noise;
        delete body.duration_seconds; // 길이는 악보가 정한다
        if (!song.instrumental) body.vocal_language = /[가-힣]/.test(song.lyrics || '') ? 'ko' : /[ぁ-ヿ]/.test(song.lyrics || '') ? 'ja' : 'en';
      }
      let wavBuf = null, lastSent = 0;
      const run = mlx.postSSE('/v1/audio/music-generations', body, (ev) => {
        if (ev.type === 'progress') {
          let ratio = 0.03, label = '준비 중';
          const f = ev.total ? ev.step / ev.total : 0;
          if (ev.stage === 'encode') { ratio = 0.03 + 0.05 * f; label = '가사와 스타일 읽는 중'; }
          else if (ev.stage === 'diffuse') { ratio = 0.08 + 0.72 * f; label = `작곡 중 (${ev.step}/${ev.total})`; }
          else if (ev.stage === 'decode') { ratio = 0.8 + 0.18 * f; label = '소리로 바꾸는 중'; }
          else { label = ev.stage || label; ratio = 0.05; }
          if (Date.now() - lastSent > 250) { lastSent = Date.now(); store.update(id, { progress: { ratio, label } }, false); }
        } else if (ev.type === 'complete' && ev.data) {
          wavBuf = Buffer.from(ev.data, 'base64');
        } else if (ev.type === 'error' || ev.error) {
          throw new Error(ev.error?.message || ev.message || '생성 실패');
        }
      });
      cancels.set(id, () => { cancelled = true; run.abort(); });
      await run;
      cancels.delete(id);
      if (!wavBuf) throw new Error('모델이 오디오를 돌려주지 않았습니다.');
      await fsp.writeFile(path.join(store.songDir(id), 'audio.wav'), wavBuf);
      await store.update(id, { status: 'ready', hasAudio: true, duration: wavDuration(wavBuf), promptUsed: prompt, progress: undefined, audioVer: Date.now() });
      if (song.fromScore) enqueueCheck(id); else enqueueTranscribe(id);
    } catch (e) {
      cancels.delete(id);
      await store.update(id, cancelled ? { status: 'cancelled', error: '취소했습니다.', progress: undefined } : { status: 'error', error: e.message, progress: undefined });
    }
  });
}

// ───────── 악보 받아쓰기 ─────────
const STAGE_LABEL = {
  load: '곡을 불러오는 중', separate: '보컬을 분리하는 중', beat: '박자를 분석하는 중', chords: '코드를 분석하는 중',
  pitch: '멜로디를 받아 적는 중', lyrics: '가사를 음표에 맞추는 중', score: '악보를 정리하는 중', verify: '악보를 연주해 원곡과 견주는 중', done: '완료',
};

export function enqueueTranscribe(id, opts = {}) {
  const song = store.get(id);
  if (!song) return;
  store.update(id, { scoreStatus: 'queued', scoreError: undefined, scoreProgress: { ratio: 0, label: '악보 대기 중' } }, false);
  trQueue.push(async () => {
    const s = store.get(id);
    if (!s || !s.hasAudio) return;
    try {
      const models = await mlx.pickModels();
      await store.update(id, { scoreStatus: 'working', scoreProgress: { ratio: 0.01, label: STAGE_LABEL.load } }, false);
      const result = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./transcribe-worker.mjs', import.meta.url), {
          workerData: {
            audioPath: path.join(store.songDir(id), 'audio.wav'), songDir: store.songDir(id),
            lyrics: s.instrumental ? '' : (opts.lyrics ?? s.lyrics ?? ''),
            bpm: opts.bpm ?? s.params?.bpm, key: opts.key ?? s.params?.key, timeSig: opts.timeSig ?? s.params?.timeSig ?? '4/4',
            modelPath: SEP_MODEL, pitchModelPath: fsSync.existsSync(PITCH_MODEL) ? PITCH_MODEL : null, alignModelPath: fsSync.existsSync(ALIGN_MODEL) ? ALIGN_MODEL : null, mlxBase: MLX_BASE, asrModel: models.asr, grid: opts.grid || 'auto', reuseVocals: opts.reuseVocals !== false,
          },
        });
        worker.on('message', (m) => {
          if (m.type === 'progress') store.update(id, { scoreProgress: { ratio: m.ratio, label: STAGE_LABEL[m.stage] || m.stage } }, false);
          else if (m.type === 'done') resolve(m.result);
          else if (m.type === 'error') reject(new Error(m.message));
        });
        worker.on('error', reject);
        worker.on('exit', (code) => { if (code !== 0) reject(new Error('받아쓰기 작업이 비정상 종료되었습니다 (' + code + ')')); });
      });
      const score = result.score;
      score.title = s.title || '';
      // 직접 고친 악보가 있었다면 덮어쓰기 전에 보관해 둔다 (곡 폴더의 score.prev.json)
      if (s.scoreEdited) await fsp.copyFile(path.join(store.songDir(id), 'score.json'), path.join(store.songDir(id), 'score.prev.json')).catch(() => {});
      await store.writeScore(id, score, true);
      await store.update(id, { scoreStatus: 'ready', hasScore: true, hasVocals: true, scoreEdited: false, scoreInfo: result.info, scoreProgress: undefined, scoreVer: Date.now() });
    } catch (e) {
      console.error('[받아쓰기 오류]', e);
      await store.update(id, { scoreStatus: 'error', scoreError: e.message, scoreProgress: undefined });
    }
  });
}

/** 악보로 만든 곡: 악보는 그대로 두고, 만든 곡이 악보를 얼마나 따랐는지만 잰다 */
export function enqueueCheck(id) {
  if (!store.get(id)) return;
  store.update(id, { scoreStatus: 'queued', scoreError: undefined, scoreProgress: { ratio: 0, label: '악보 대조 대기 중' } }, false);
  trQueue.push(async () => {
    const s = store.get(id);
    if (!s || !s.hasAudio) return;
    try {
      const score = await store.readScore(id);
      await store.update(id, { scoreStatus: 'working', scoreProgress: { ratio: 0.01, label: STAGE_LABEL.load } }, false);
      const result = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./transcribe-worker.mjs', import.meta.url), {
          workerData: {
            mode: 'check', score, audioPath: path.join(store.songDir(id), 'audio.wav'), songDir: store.songDir(id),
            modelPath: SEP_MODEL, pitchModelPath: fsSync.existsSync(PITCH_MODEL) ? PITCH_MODEL : null, alignModelPath: fsSync.existsSync(ALIGN_MODEL) ? ALIGN_MODEL : null,
          },
        });
        worker.on('message', (m) => {
          if (m.type === 'progress') store.update(id, { scoreProgress: { ratio: m.ratio, label: m.stage === 'verify' || m.stage === 'pitch' || m.stage === 'lyrics' ? '만든 곡이 악보를 따랐는지 확인하는 중' : STAGE_LABEL[m.stage] || m.stage } }, false);
          else if (m.type === 'done') resolve(m.result);
          else if (m.type === 'error') reject(new Error(m.message));
        });
        worker.on('error', reject);
        worker.on('exit', (code) => { if (code !== 0) reject(new Error('악보 대조 작업이 비정상 종료되었습니다 (' + code + ')')); });
      });
      await store.update(id, { scoreStatus: 'ready', hasScore: true, hasVocals: true, scoreInfo: result.info, scoreProgress: undefined, scoreVer: Date.now() });
    } catch (e) {
      console.error('[악보 대조 오류]', e);
      // 대조에 실패해도 악보와 곡은 그대로 쓸 수 있다
      await store.update(id, { scoreStatus: 'ready', scoreProgress: undefined, scoreInfo: { fromScore: true, verifyError: e.message } });
    }
  });
}

// ───────── 음성·효과음·이미지 (짧은 작업) ─────────
export function enqueueSimple(id, runner) {
  genQueue.push(async () => {
    const song = store.get(id);
    if (!song || song.trashed) return;
    try {
      await store.update(id, { status: 'generating', progress: { ratio: 0.3, label: '만드는 중' } });
      const models = await mlx.pickModels();
      const buf = await runner(models);
      await fsp.writeFile(path.join(store.songDir(id), 'audio.wav'), buf);
      await store.update(id, { status: 'ready', hasAudio: true, duration: wavDuration(buf), progress: undefined, audioVer: Date.now() });
    } catch (e) {
      await store.update(id, { status: 'error', error: e.message, progress: undefined });
    }
  });
}

export function enqueueCover(id, prompt) {
  genQueue.push(async () => {
    const song = store.get(id);
    if (!song) return;
    try {
      await store.update(id, { coverStatus: 'working' }, false);
      const models = await mlx.pickModels();
      if (!models.image) throw new Error('이미지 모델을 찾지 못했습니다.');
      const { buf } = await mlx.postForBuffer('/v1/images/generations', { model: models.image, prompt, size: '768x768', n: 1, response_format: 'b64_json' }, 0);
      const j = JSON.parse(buf.toString('utf8'));
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) throw new Error('이미지를 받지 못했습니다.');
      await fsp.writeFile(path.join(store.songDir(id), 'cover.png'), Buffer.from(b64, 'base64'));
      await store.update(id, { hasCover: true, coverStatus: undefined, coverVer: Date.now() });
    } catch (e) {
      await store.update(id, { coverStatus: undefined, coverError: e.message });
    }
  });
}
