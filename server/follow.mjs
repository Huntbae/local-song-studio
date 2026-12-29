// 악보 → 곡: 악보를 안내 음원으로 바꾸는 일과, 만든 곡이 악보를 얼마나 따랐는지 재는 일
import fs from 'node:fs/promises';
import path from 'node:path';
import { readWav, encodeWav, resample, toMono } from './dsp/wav.mjs';
import { separateVocals } from './dsp/separate.mjs';
import { trackPitchMono } from './dsp/pitch.mjs';
import { trackPitchRMVPE } from './dsp/rmvpe.mjs';
import { alignLyricsAudio } from './dsp/align.mjs';
import { parseLyrics } from './dsp/lyrics.mjs';
import { renderScore, renderVoice, verifyScore, saveTrack } from './verify.mjs';
import { tickToTime, barTicks } from '../web/score-core.js';
import { renderArrangement, mixGuide } from './synth.mjs';

/** 악보를 따르는 정도 → 생성 모델 설정. noise: 안내 음원을 얼마나 그대로 남기고 시작하는가 */
export const FOLLOW = {
  free: { noise: 0, label: '자유롭게' }, // 가사가 가장 또렷하지만 가락은 느슨하게 따른다
  balanced: { noise: 0.1, label: '균형' },
  strict: { noise: 0.2, label: '악보대로' }, // 가락을 가장 잘 따르지만 반주가 옅어지고 발음이 흐려질 수 있다
};

/** 악보의 길이(초) */
export function scoreSeconds(score) { return Math.max(0, tickToTime(score, (score.bars || 1) * barTicks(score))); }

/**
 * 안내 음원(48kHz 스테레오 WAV): 멜로디를 사람이 "아~"로 부르는 듯한 소리로 낸다. 연주곡은 피아노 음색 + 왼손 반주.
 * 생성 모델은 이 소리의 가락·박자·길이를 뼈대로 삼아 곡을 만든다.
 */
export function guideWav(score, { instrumental = false, minSec = 12, maxSec = Infinity, arr = null, accDb = -8 } = {}) {
  const SR = 48000, dur = Math.min(maxSec, Math.max(minSec, scoreSeconds(score)));
  let mono;
  if (instrumental) {
    const r = renderScore(score, SR, dur);
    mono = new Float32Array(r.melody.length);
    if (arr) for (let i = 0; i < mono.length; i++) mono[i] = 1.6 * r.melody[i];
    else for (let i = 0; i < mono.length; i++) mono[i] = Math.max(-1, Math.min(1, 1.6 * r.melody[i] + r.chords[i]));
  } else mono = renderVoice(score, SR, dur);
  if (arr && arr.tracks && arr.tracks.length) {
    // 편곡(더한 악기)을 가락 뒤에 깐다. 가락이 묻히지 않게 반주는 작게 섞는다
    const m = mixGuide(mono, renderArrangement(score, arr, SR, dur), accDb);
    return { wav: encodeWav([m.L, m.R], SR), duration: dur };
  }
  return { wav: encodeWav([mono, mono], SR), duration: dur };
}

/**
 * 만든 곡이 악보를 얼마나 따랐는지 잰다 (악보는 바꾸지 않는다).
 * 보컬 분리 → 노래 음높이 → 악보 연주와 비교, 가사가 악보의 음표 자리에서 불렸는지 확인
 */
export async function checkAgainstScore(o) {
  const progress = o.onProgress || (() => {});
  progress('load', 0.01);
  const wav = await readWav(o.audioPath);
  const L = resample(wav.channels[0], wav.sampleRate, 44100), R = wav.channels[1] ? resample(wav.channels[1], wav.sampleRate, 44100) : L;
  const duration = L.length / 44100;
  const [vL, vR] = await separateVocals(L, R, o.modelPath, (r) => progress('separate', 0.03 + 0.72 * r));
  await fs.writeFile(path.join(o.songDir, 'vocals.wav'), encodeWav([vL, vR], 44100));
  let ev = 0, em = 0; for (let i = 0; i < L.length; i += 4) { ev += vL[i] * vL[i] + vR[i] * vR[i]; em += L[i] * L[i] + R[i] * R[i]; }
  const vocalRatio = em ? ev / em : 0;
  progress('pitch', 0.78);
  const voc16 = resample(toMono([vL, vR]), 44100, 16000);
  let track = null, pitchModel = 'yin';
  if (o.pitchModelPath) { try { track = await trackPitchRMVPE(voc16, o.pitchModelPath); pitchModel = 'rmvpe'; } catch { track = null; } }
  if (!track) track = trackPitchMono(voc16, 16000);
  await saveTrack(o.songDir, track);
  const score = o.score;
  // 가사: 악보에 적힌 음절이 그 음표 자리에서 불렸는가
  let lyricSync = null;
  const lyrNotes = (score.notes || []).filter((n) => n.l);
  if (lyrNotes.length && o.alignModelPath) {
    progress('lyrics', 0.86);
    try {
      const units = parseLyrics(lyrNotes.map((n) => n.l + (n.h ? '' : ' ')).join('').replace(/ +/g, ' '));
      // 악보의 음표와 1:1로 견주기 위해 음표 하나를 한 단위로 본다
      const perNote = lyrNotes.map((n, i) => ({ s: n.l, w: i, line: Math.floor(i / 12), last: true }));
      const al = await alignLyricsAudio(voc16, perNote.length ? perNote : units, o.alignModelPath, { track });
      let heard = 0, hit = 0;
      al.times.forEach((q, i) => { if (q.t === null || q.skipped) return; heard++; if (Math.abs(q.t - tickToTime(score, lyrNotes[i].t)) <= 0.25) hit++; });
      lyricSync = { method: 'score', total: lyrNotes.length, placed: heard, within: heard ? +(hit / lyrNotes.length).toFixed(3) : 0, alignScore: +al.meanScore.toFixed(2) };
    } catch {}
  }
  progress('verify', 0.93);
  const verify = await verifyScore({ score, songDir: o.songDir, track, writeWav: true });
  progress('done', 1);
  return { info: { duration, source: 'score', fromScore: true, vocalRatio: +vocalRatio.toFixed(3), pitchModel, lyricSync, verify, noteCount: (score.notes || []).length } };
}
