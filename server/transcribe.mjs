// 곡(오디오) → 악보 데이터 받아쓰기 전체 과정
import fs from 'node:fs/promises';
import path from 'node:path';
import { readWav, encodeWav, resample, toMono } from './dsp/wav.mjs';
import { separateVocals } from './dsp/separate.mjs';
import { trackPitchMono, trackPitchSalience } from './dsp/pitch.mjs';
import { segmentNotes, roundPitches, fixOctaves, mergeSame, mergeOrnaments, snapToKey } from './dsp/melody.mjs';
import { trackPitchRMVPE } from './dsp/rmvpe.mjs';
import { decodeGrid, tuningOf, FINE } from './dsp/gridnotes.mjs';
import { syncLyrics, unitTimes } from './dsp/lyricsync.mjs';
import { beatPhaseHist, classifyFeel, beatAlternation, subdivideBeats } from './dsp/meter.mjs';
import { swingWarp, swingUnwarp } from '../web/score-core.js';
import { alignLyricsAudio } from './dsp/align.mjs';
import { verifyScore, saveTrack } from './verify.mjs';
import {
  onsetEnvelope, estimateTempo, trackBeats, extendBeats, makeBeatMapper,
  beatChroma, estimateKey, estimateChords, parseKeyName, keyName,
} from './dsp/beat.mjs';
import { parseLyrics, alignLyrics, assignLyrics, detectLanguage, splitWord } from './dsp/lyrics.mjs';

export function parseTimeSig(str) {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(str || '4/4').trim()) || [0, 4, 4];
  const num = +m[1] || 4, den = +m[2] || 4;
  const compound = den === 8 && num % 3 === 0 && num >= 6;
  return {
    num, den, compound,
    beatsPerBar: compound ? num / 3 : num,
    tpb: compound ? 6 : Math.max(1, 16 / den),
  };
}

function halve(x) {
  const out = new Float32Array(x.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * (x[2 * i] + x[2 * i + 1]);
  return out;
}

async function asrOnce({ mlxBase, asrModel, wavBuf, language, prompt }) {
  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'vocals.wav');
    form.append('model', asrModel);
    if (language) form.append('language', language);
    if (prompt) form.append('prompt', prompt); // 입력한 가사를 힌트로 주면 받아쓰기가 가사와 훨씬 잘 맞는다
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    const res = await fetch(`${mlxBase}/v1/audio/transcriptions`, { method: 'POST', body: form, signal: AbortSignal.timeout(600000) });
    if (res.ok) {
      const json = await res.json();
      return { words: (json.words || []).filter((w) => w.word && w.end >= w.start), text: json.text || '' };
    }
    const text = (await res.text()).slice(0, 200);
    // 다른 모델이 메모리를 차지하고 있으면 쉬고 있는 모델을 내리고 잠시 뒤 다시 시도
    // (모델 서버는 메모리가 모자랄 때 400·500·503을 섞어서 돌려준다)
    if ([400, 500, 503].includes(res.status) && /memory|resident|evict|generation failed|media encoding failed/i.test(text) && attempt < 12) {
      try {
        const ps = await (await fetch(`${mlxBase}/api/ps`)).json();
        for (const m of ps.models || []) {
          const id = String(m.model || m.name || '').replace(/:latest$/, '');
          if (id && id !== asrModel) await fetch(`${mlxBase}/v1/unload-model`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: id, if_idle: true }) }).catch(() => {});
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 15000));
      continue;
    }
    throw new Error(`받아쓰기 실패 (${res.status}): ${text}`);
  }
}

/** 같은 말이 끝없이 되풀이되거나 길이가 0인 단어(받아쓰기 모델의 헛도는 출력)를 걸러낸다 */
function cleanWords(words) {
  const out = [];
  let run = 0;
  for (const w0 of words) {
    const w = { ...w0 };
    const prev = out[out.length - 1];
    const zero = !(w.end - w.start >= 0.03);
    if (prev && prev.word === w.word) { run++; if (run >= 3 || zero) continue; } else run = 0;
    if (zero && prev && Math.abs(prev.start - w.start) < 0.02) continue; // 같은 시각에 겹쳐 나온 단어
    if (zero) w.end = w.start + 0.08;
    if (w.end - w.start > 6) w.end = w.start + 0.6; // 한 단어가 6초 넘게 이어질 수는 없다
    out.push(w);
  }
  return out;
}

/**
 * 보컬을 20~30초 구간으로 나눠 받아쓴다. 긴 음원을 한 번에 넣으면 받아쓰기 모델이 중간부터 헛도는 일이 있다.
 * 구간은 노래가 쉬는 곳(가장 조용한 곳)에서 자른다.
 */
async function runASR({ mlxBase, asrModel, voc16, language, prompt, onProgress = () => {} }) {
  const SR = 16000, FR = 800; // 50ms
  const nF = Math.floor(voc16.length / FR);
  const env = new Float32Array(nF);
  let peak = 0;
  for (let f = 0; f < nF; f++) { let e = 0; for (let i = f * FR; i < (f + 1) * FR; i += 4) e += voc16[i] * voc16[i]; env[f] = Math.sqrt(e / (FR / 4)); if (env[f] > peak) peak = env[f]; }
  const cuts = [0];
  const MINF = 20 * 20, MAXF = 30 * 20;
  while (nF - cuts[cuts.length - 1] > MAXF) {
    const s = cuts[cuts.length - 1];
    let best = s + MINF, bv = Infinity;
    for (let f = s + MINF; f <= Math.min(nF - 6, s + MAXF); f++) {
      let v = 0; for (let q = -3; q <= 3; q++) v += env[f + q] || 0;
      if (v < bv) { bv = v; best = f; }
    }
    cuts.push(best);
  }
  cuts.push(nF);
  const words = [];
  const texts = [];
  for (let c = 0; c < cuts.length - 1; c++) {
    const a = cuts[c] * FR, b = c === cuts.length - 2 ? voc16.length : cuts[c + 1] * FR;
    let mx = 0; for (let f = cuts[c]; f < cuts[c + 1]; f++) if (env[f] > mx) mx = env[f];
    onProgress((c + 1) / (cuts.length - 1));
    if (mx < peak * 0.05) continue; // 노래가 없는 구간
    const r = await asrOnce({ mlxBase, asrModel, wavBuf: encodeWav([voc16.subarray(a, b)], SR), language, prompt });
    const off = a / SR, dur = (b - a) / SR;
    for (const w of cleanWords(r.words)) if (w.start < dur + 0.5) words.push({ word: w.word, start: w.start + off, end: Math.min(w.end, dur) + off });
    texts.push(r.text);
  }
  return { words, text: words.map((w) => w.word).join(' ') };
}

function quantize(notes, tickOf, grid, tickSec, keepUi = false) {
  const fillSec = Math.min(0.3, 1.6 * tickSec);
  const out = [];
  for (const n of notes) {
    const ra = tickOf(n.on), rb = tickOf(n.off);
    let a = Math.round(ra / grid) * grid, b = Math.round(rb / grid) * grid;
    const rawLen = rb - ra;
    if (a < 0) a = 0;
    if (b <= a) { if (rawLen < 0.4 * grid && !n.l) continue; b = a + grid; }
    const prev = out[out.length - 1];
    if (prev && a <= prev.t) {
      // 같은 자리에 겹침: 한 칸 뒤로 밀 수 있으면 밀고, 아니면 합친다
      const shifted = prev.t + grid;
      if (shifted - ra < 1.3 * grid && (n.l || rawLen >= 0.6 * grid)) {
        a = shifted; if (b <= a) b = a + grid;
      } else {
        if (rawLen > prev.rawLen) { prev.p = n.p; prev.rawLen = rawLen; }
        prev.d = Math.max(prev.d, b - prev.t);
        if (n.l) { if (keepUi && prev.l && n.ui !== undefined) prev.um = [...(prev.um || []), n.ui, ...(n.um || [])]; else if (keepUi && !prev.l) { prev.ui = n.ui; prev.um = n.um; } prev.l = (prev.l || '') + n.l; prev.h = n.h; }
        if (n.sec && !prev.sec) prev.sec = n.sec;
        continue;
      }
    }
    if (prev && a < prev.t + prev.d) prev.d = a - prev.t;
    out.push({ t: a, d: b - a, p: n.p, l: n.l, h: n.h, sec: n.sec, rawLen, offSec: n.off, onSec: n.on, ui: n.ui, um: n.um });
  }
  // 짧은 틈(자음·숨)은 앞 음을 늘여 메운다. 노래 악보에서는 짧은 쉼표를 적지 않는 것이 보통이다
  for (let i = 0; i < out.length; i++) {
    const cur = out[i], next = out[i + 1];
    const gap = next ? next.t - (cur.t + cur.d) : Infinity;
    if (gap <= 0) continue;
    if (next && (next.onSec - cur.offSec < fillSec || (gap <= grid && next.onSec - cur.offSec < fillSec * 1.5))) { cur.d += gap; continue; }
    // 16분 반 칸에서 끝나는 음은 8분 단위까지 늘여 읽기 쉽게
    if (grid === 1 && (cur.t + cur.d) % 2 === 1 && gap >= 1) cur.d += 1;
  }
  return out.filter((n) => n.d > 0).map((n) => {
    const o = { t: n.t, d: n.d, p: n.p };
    if (n.l) o.l = n.l;
    if (n.h && n.l) o.h = true;
    if (n.sec) o.sec = n.sec;
    if (keepUi && n.ui !== undefined && n.l) { o.ui = n.ui; if (n.um && n.um.length) o.um = n.um; } // 시험용: 가사 단위 번호
    return o;
  });
}

/**
 * 음표마다 그 구간에서 실제로 부른 음(중앙값)과 견주어, 반음 넘게 다르면 부른 음으로 고친다.
 * 가사에 맞춰 긴 음표를 나누면 나뉜 조각이 원래 음을 그대로 물려받는데, 조각마다 부른 음이 다를 수 있기 때문이다.
 * 두 음 사이 한가운데(±0.15)로 불러 어느 쪽인지 애매하면 조 안의 음을 고른다.
 */
function refinePitches(notes, track, secOfTick, tuning, scale) {
  const { midi, hopSec } = track;
  const inKey = (p) => !scale || scale.includes(((p % 12) + 12) % 12);
  let changed = 0;
  for (const n of notes) {
    const a = Math.max(0, Math.round(secOfTick(n.t) / hopSec)), b = Math.min(midi.length, Math.round(secOfTick(n.t + n.d) / hopSec));
    const v = [];
    for (let i = a; i < b; i++) if (midi[i] === midi[i]) v.push(midi[i] - tuning);
    if (v.length < Math.max(3, 0.3 * (b - a))) continue; // 노래가 거의 없는 자리는 건드리지 않는다
    v.sort((x, y) => x - y);
    const m = v[v.length >> 1];
    if (Math.abs(m - n.p) <= 0.5) continue;
    let q = Math.round(m);
    if (Math.abs(m - q) > 0.35) { const lo = Math.floor(m), hi = lo + 1; if (inKey(lo) !== inKey(hi)) q = inKey(lo) ? lo : hi; }
    if (q !== n.p) { n.p = q; changed++; }
  }
  // 고친 뒤 같은 음이 이어지고 뒤 음표에 가사가 없으면 하나로 잇는다
  const out = [];
  for (const n of notes) {
    const prev = out[out.length - 1];
    if (prev && !n.l && !n.sec && prev.p === n.p && prev.t + prev.d === n.t && changed) { prev.d += n.d; continue; }
    out.push(n);
  }
  return { notes: out, changed };
}

/**
 * @param {object} o
 * @param {string} o.audioPath  원곡 WAV
 * @param {string} o.songDir    결과(보컬 파일 등)를 둘 폴더
 * @param {string} [o.lyrics]
 * @param {number} [o.bpm]      요청한 빠르기 (힌트)
 * @param {string} [o.key]      요청한 조 (힌트, 예: "C major")
 * @param {string} [o.timeSig]  예: "4/4"
 * @param {string} o.modelPath  보컬 분리 모델 경로
 * @param {string} o.mlxBase
 * @param {string} o.asrModel
 * @param {string} [o.grid]     'auto' | '16' | '8'
 * @param {boolean} [o.reuseVocals]
 * @param {(stage:string, ratio:number)=>void} [o.onProgress]
 */
export async function transcribe(o) {
  const progress = o.onProgress || (() => {});
  // 박자를 알려 주지 않았으면(또는 'auto') 들어 보고 정한다
  const autoMeter = !o.timeSig || o.timeSig === 'auto';
  let ts = parseTimeSig(autoMeter ? '4/4' : o.timeSig);
  progress('load', 0.01);
  const wav = await readWav(o.audioPath);
  const sr0 = wav.sampleRate;
  const srcL = wav.channels[0], srcR = wav.channels[1] || wav.channels[0];
  const L = resample(srcL, sr0, 44100), R = wav.channels[1] ? resample(srcR, sr0, 44100) : L;
  const duration = L.length / 44100;

  // 1) 보컬 분리
  const vocalsPath = path.join(o.songDir, 'vocals.wav');
  let vL, vR;
  let reused = false;
  if (o.reuseVocals) {
    try {
      const v = await readWav(vocalsPath);
      if (v.sampleRate === 44100 && Math.abs(v.channels[0].length - L.length) < 4410) { vL = v.channels[0]; vR = v.channels[1] || v.channels[0]; reused = true; }
    } catch {}
  }
  if (o._stems) { vL = o._stems.vL; vR = o._stems.vR; reused = true; }
  if (!reused) {
    [vL, vR] = await separateVocals(L, R, o.modelPath, (r) => progress('separate', 0.03 + 0.62 * r));
    await fs.writeFile(vocalsPath, encodeWav([vL, vR], 44100));
  }
  progress('beat', 0.67);
  const mixMono = toMono([L, R]);
  const vocMono = toMono([vL, vR]);
  const instMono = new Float32Array(mixMono.length);
  for (let i = 0; i < mixMono.length; i++) instMono[i] = mixMono[i] - vocMono[i];
  const mix22 = halve(mixMono), inst22 = halve(instMono);

  // 2) 박자
  const { env, low, fps } = onsetEnvelope(mix22, 22050);
  const tempo = estimateTempo(env, fps, o.bpm || null);
  const rawBeats = trackBeats(env, fps, tempo.period);
  const ext = extendBeats(rawBeats, duration, tempo.period / fps);
  let beats = ext.beats, periodSec = ext.period;
  // 2-1) 리듬 느낌: 박 안에서 소리가 시작하는 자리를 보고 스윙·3분할을 가린다
  let swing = null, feel = { feel: 'straight', ratio: 0.5 }, meterNote = '', swingFrom = '';
  if (!ts.compound && !o._noFeel) {
    const inSong = (bs) => bs.filter((b) => b >= 0 && b <= duration);
    feel = classifyFeel(beatPhaseHist(env, fps, inSong(beats)));
    if (feel.feel === 'swing16' && 60 / periodSec < 88 && !o.bpm) {
      // 느린 박에 16분 스윙으로 들리면, 실제로는 두 배 빠른 셔플(8분 스윙)이다
      const two = subdivideBeats(beats, 2), f2 = classifyFeel(beatPhaseHist(env, fps, inSong(two)));
      if (f2.feel === 'swing8') { beats = two; periodSec /= 2; feel = f2; }
    }
    if (feel.feel === 'triple') {
      if (autoMeter) {
        // 박이 셋으로 나뉜다: 강–약 두 박이 번갈아 나오면 6/8, 아니면 한 마디가 한 박으로 들리는 빠른 3/4
        const alt = beatAlternation(low, fps, inSong(beats));
        if (alt.ac2 - alt.ac1 > 0.15) { ts = parseTimeSig('6/8'); meterNote = '6/8'; }
        else { ts = parseTimeSig('3/4'); beats = subdivideBeats(beats, 3); periodSec /= 3; meterNote = '3/4'; }
      } else swing = { unit: 8, ratio: 0.667 };
    } else if (feel.feel === 'swing8') swing = { unit: 8, ratio: +feel.ratio.toFixed(3) };
    else if (feel.feel === 'swing16') swing = { unit: 16, ratio: +feel.ratio.toFixed(3) };
    if (o.swing === false) swing = null;
  }
  const beatPos = makeBeatMapper(beats);
  const bpmMeasured = 60 / periodSec;
  const SW = { tpb: 4, swing }, warp = swing ? (p) => swingWarp(SW, p) : (p) => p, unwarp = swing ? (p) => swingUnwarp(SW, p) : (p) => p;

  // 3) 화음용 크로마와 첫 박(마디 시작) 추정
  progress('chords', 0.72);
  const chroma = beatChroma(inst22, 22050, beats);
  const nB = chroma.mid.length;
  const nov = new Float32Array(nB), lowOn = new Float32Array(nB);
  const cosd = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < 12; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 1; };
  for (let b = 2; b < nB - 1; b++) {
    const pa = new Float32Array(12), pb = new Float32Array(12);
    for (let k = 0; k < 12; k++) { pa[k] = chroma.mid[b - 2][k] + chroma.mid[b - 1][k] + chroma.bass[b - 2][k] + chroma.bass[b - 1][k]; pb[k] = chroma.mid[b][k] + chroma.mid[b + 1][k] + chroma.bass[b][k] + chroma.bass[b + 1][k]; }
    nov[b] = 1 - cosd(pa, pb);
    const f = Math.round(beats[b] * fps);
    let mx = 0;
    for (let q = f - 4; q <= f + 4; q++) if (q >= 0 && q < low.length && low[q] > mx) mx = low[q];
    lowOn[b] = mx;
  }
  const z = (arr) => { let m = 0, s = 0; for (const v of arr) m += v; m /= arr.length || 1; for (const v of arr) s += (v - m) ** 2; s = Math.sqrt(s / (arr.length || 1)) || 1; return arr.map((v) => (v - m) / s); };
  const zn = z(nov), zl = z(lowOn);
  // 마디의 첫 박 찾기: 화음이 바뀌고 저음이 울리는 박이 마디 첫 박이다
  const scanBar = (Bc) => {
    let db = 0, best = -Infinity, sum = 0; const scores = [];
    for (let ph = 0; ph < Bc; ph++) {
      let s = 0, c = 0;
      for (let b = ph; b < nB; b += Bc) { if (beats[b] < 0 || beats[b] > duration) continue; s += zn[b] + 0.5 * zl[b]; c++; }
      s = c ? s / c : -Infinity;
      scores.push(+s.toFixed(3)); sum += s;
      if (s > best) { best = s; db = ph; }
    }
    return { downbeat: db, scores, contrast: best - sum / Bc };
  };
  if (autoMeter && !meterNote && !o._noFeel) {
    // 3박인지 4박인지: 첫 박이 세 박마다 뚜렷이 돌아올 때만 3/4로 본다(애매하면 4/4)
    const c4 = scanBar(4), c3 = scanBar(3);
    if (c3.contrast > 0.2 && c3.contrast > 1.5 * c4.contrast) { ts = parseTimeSig('3/4'); meterNote = '3/4'; }
  }
  const B = ts.beatsPerBar;
  const { downbeat, scores: phaseScores } = scanBar(B);
  // 악보의 첫 마디 시작: 소리가 처음 나는 때 직전(또는 바로 그 자리)의 첫 박
  let firstSound = 0;
  {
    let peak = 0;
    for (let i = 0; i < mix22.length; i += 4) { const v = Math.abs(mix22[i]); if (v > peak) peak = v; }
    const thr = peak * 0.02, win = 441;
    for (let i = 0; i + win < mix22.length; i += win) {
      let e = 0;
      for (let k = 0; k < win; k += 3) e = Math.max(e, Math.abs(mix22[i + k]));
      if (e > thr) { firstSound = i / 22050; break; }
    }
  }
  let i0 = downbeat;
  const eps = 0.25 * periodSec;
  for (let b = downbeat; b < beats.length; b += B) { if (beats[b] <= firstSound + eps) i0 = b; else break; }
  while (beats[i0] > firstSound + eps && i0 - B >= 0) i0 -= B;
  const tickOf = (t) => unwarp(beatPos(t) - i0) * ts.tpb;

  // 4) 선율
  progress('pitch', 0.78);
  let vocEnergy = 0, mixEnergy = 0;
  for (let i = 0; i < vocMono.length; i += 8) { vocEnergy += vocMono[i] * vocMono[i]; mixEnergy += mixMono[i] * mixMono[i]; }
  const vocalRatio = Math.sqrt(vocEnergy / Math.max(1e-12, mixEnergy));
  let source = 'vocal';
  let seg = null, track = null, pitchModel = 'yin';
  const voc16 = resample(vocMono, 44100, 16000);
  if (vocalRatio > 0.08) {
    // 노래 전용 음높이 모델이 있으면 그것을 쓰고, 없으면 기본 방식(YIN)으로 추적한다
    if (o.pitchModelPath && !o._yin) {
      try { track = o._track || await trackPitchRMVPE(voc16, o.pitchModelPath); pitchModel = 'rmvpe'; } catch (e) { track = null; }
    }
    if (!track) track = trackPitchMono(voc16, 16000);
    let voicedSec = 0;
    for (let i = 0; i < track.midi.length; i++) if (track.midi[i] === track.midi[i]) voicedSec += track.hopSec;
    if (voicedSec < Math.max(2, duration * 0.03)) track = null;
  }
  const tickSec = 60 / bpmMeasured / ts.tpb;
  let grid = o.grid === '8' ? 2 : o.grid === '16' ? 1 : tickSec < 0.105 ? 2 : 1;
  const secOfTick = (k) => {
    const pos = i0 + warp(k / ts.tpb), last = beats.length - 1;
    if (pos <= 0) return beats[0] + pos * (beats[1] - beats[0]);
    if (pos >= last) return beats[last] + (pos - last) * (beats[last] - beats[last - 1]);
    const i = Math.floor(pos);
    return beats[i] + (pos - i) * (beats[i + 1] - beats[i]);
  };
  const hint = parseKeyName(o.key);
  const keyFrom = (list) => {
    const hist = new Float32Array(12);
    for (let b = 0; b < nB; b++) for (let k = 0; k < 12; k++) hist[k] += chroma.mid[b][k];
    let hs = 0; for (const v of hist) hs += v;
    if (hs) for (let k = 0; k < 12; k++) hist[k] /= hs;
    const mel = new Float32Array(12);
    let ms = 0;
    for (const n of list) { const d = n.off - n.on; mel[((n.p % 12) + 12) % 12] += d; ms += d; }
    if (ms) for (let k = 0; k < 12; k++) hist[k] += (1.2 * mel[k]) / ms;
    const key = estimateKey(hist, hint);
    const majTonic = key.mode === 'minor' ? (key.tonic + 3) % 12 : key.tonic;
    const scale = [0, 2, 4, 5, 7, 9, 11].map((x) => (x + majTonic) % 12);
    if (key.mode === 'minor') scale.push((key.tonic + 11) % 12);
    return { key, scale };
  };
  let rawNotes, key, tuning = 0, gridNotes = null, scaleUsed = null;
  if (track) {
    // 격자마다 실제 노래와 가장 많이 겹치는 음을 고른다
    tuning = tuningOf(track);
    const nTicks = Math.max(1, Math.ceil(tickOf(duration)));
    const toRaw = (list) => list.map((n) => ({ on: secOfTick(n.t), off: secOfTick(n.t + n.d), p: n.p }));
    // 스윙의 깊이는 가수가 실제로 부른 자리로 정한다: 반주가 깊게 흔들어도 노래는 보통 더 얕게 흔든다.
    // 후보 비율마다 격자를 다시 놓아 보고, 받아 적은 음이 실제 음높이와 가장 오래 겹치는 비율을 고른다(반주에서 잰 값과 비슷하면 그 값을 둔다)
    if (swing && !o._swingFixed) {
      const fit = (r) => {
        swing.ratio = r;
        const ns = toRaw(decodeGrid(track, { secOfTick, nTicks, tuning, grid }));
        let ok = 0, j = 0;
        for (let i = 0; i < track.midi.length; i++) {
          const m = track.midi[i]; if (m !== m) continue;
          const t = i * track.hopSec;
          while (j < ns.length && ns[j].off <= t) j++;
          if (j < ns.length && ns[j].on <= t && Math.abs(m - tuning - ns[j].p) <= 0.5) ok++;
        }
        return ok;
      };
      const r0 = swing.ratio;
      let best = r0, bestFit = fit(r0) * 1.003; // 조금 나은 정도로는 바꾸지 않는다
      for (let r = 0.54; r <= 0.721; r += 0.02) { const v = fit(+r.toFixed(2)); if (v > bestFit) { bestFit = v; best = +r.toFixed(2); } }
      swing.ratio = best;
      swingFrom = best === r0 ? 'band' : 'voice';
    }
    const first = toRaw(decodeGrid(track, { secOfTick, nTicks, tuning, grid }));
    const kf = keyFrom(first);
    key = kf.key; scaleUsed = kf.scale;
    // 기본은 정박 우선. '16'(들리는 그대로)을 고르면 16분 자리도 자유롭게 쓴다
    gridNotes = decodeGrid(track, { secOfTick, nTicks, tuning, grid, scale: kf.scale, tpb: ts.tpb, ...(o.grid === '16' ? FINE : {}), ...(o._decode || {}) });
    rawNotes = toRaw(gridNotes);
  } else {
    source = 'instrument';
    const trk = trackPitchSalience(mix22, 22050);
    seg = segmentNotes(trk, { minDur: 0.1, dipDb: 12 });
    tuning = seg.tuning;
    rawNotes = mergeSame(fixOctaves(roundPitches(seg.notes)));
    const kf = keyFrom(rawNotes);
    key = kf.key;
    rawNotes = mergeSame(snapToKey(mergeOrnaments(rawNotes, kf.scale), kf.scale));
  }

  // 5) 가사 정렬
  let asrText = '', lyricMatch = 0, lyricsNote = '', lyricSync = null, asrWords = null, lyricsMethod = '';
  if (source === 'vocal') {
    progress('lyrics', 0.88);
    const units = parseLyrics(o.lyrics || '');
    // 5-1) 받아쓰기: 가사를 입력하지 않았을 때의 가사가 되고, 입력한 가사를 맞출 때는 "이 말이 대략 언제 들렸는가"의 길잡이가 된다
    let asr = null, asrErr = null;
    try {
      if (o._noAsr) throw new Error('시험: 받아쓰기 생략');
      const lang = o.language || detectLanguage(o.lyrics) || undefined;
      const plain = String(o.lyrics || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
      asr = o._words ? { words: o._words, text: o._words.map((w) => w.word).join(' ') }
        : await runASR({ mlxBase: o.mlxBase, asrModel: o.asrModel, voc16, language: lang, prompt: plain || undefined, onProgress: (r) => progress('lyrics', 0.88 + 0.04 * r) });
      asrText = asr.text;
      asrWords = asr.words;
      if (!o._words) await fs.writeFile(path.join(o.songDir, 'asr.json'), JSON.stringify({ words: asr.words })).catch(() => {});
    } catch (e) { asrErr = e; }
    // 5-2) 가사 강제 정렬: 입력한 가사를 기준으로 음절마다 불린 시각을 찾는다.
    //      받아쓰기가 들은 시각은 길잡이로만 쓴다(멀리 벗어나면 값을 조금 치른다). 받아쓰기가 없어도 맞출 수 있다.
    let fa = null;
    if (units.length && gridNotes && o.alignModelPath && !o._noAlign) {
      try {
        const anchorTimes = asr && asr.words.length ? unitTimes(units, asr.words).times : null;
        fa = await alignLyricsAudio(voc16, units, o.alignModelPath, { track, emis: o._emis, anchorTimes, onProgress: (r) => progress('lyrics', 0.92 + 0.03 * r), ...(o._align || {}) });
        const found = fa.times.filter((x) => x.t !== null).length;
        if (found < units.length * 0.4 || fa.meanScore < -5) fa = null; // 가사와 노래가 너무 다르다
      } catch (e) { fa = null; }
    }
    try {
      if (!asr && !fa) throw asrErr;
      const words = asr ? asr.words : [];
      const heardUnits = () => { const h = []; words.forEach((w, wi) => splitWord(w.word).forEach((u, k, arr) => h.push({ s: u, w: wi, line: 0, last: k === arr.length - 1 }))); return h; };
      if (gridNotes) {
        let sync = null;
        if (fa) {
          const times = fa.times.map((x) => ({ ...x }));
          // 정렬이 건너뛴 줄 가운데 받아쓰기가 또렷이 들은 줄은 되살린다
          if (asr) {
            let i = 0;
            while (i < units.length) {
              if (!times[i].skipped) { i++; continue; }
              let j = i; while (j < units.length && times[j].skipped) j++;
              let prevT = 0, nextT = Infinity;
              for (let k = i - 1; k >= 0; k--) if (times[k].t !== null) { prevT = times[k].end ?? times[k].t; break; }
              for (let k = j; k < units.length; k++) if (times[k].t !== null) { nextT = times[k].t; break; }
              // 이 빈 구간에서 받아쓰기가 들은 단어만 가지고 맞춰 본다
              const win = words.filter((w) => w.start >= prevT - 0.15 && w.start < nextT - 0.05);
              if (win.length) {
                const ut = unitTimes(units.slice(i, j), win).times;
                let a = i;
                while (a < j) {
                  let b = a; while (b < j && units[b].line === units[a].line) b++;
                  let ok = 0; for (let k = a; k < b; k++) if (ut[k - i].t !== null && ut[k - i].conf >= 0.6) ok++;
                  if (ok >= (b - a) * 0.5) for (let k = a; k < b; k++) times[k] = ut[k - i].t !== null ? { t: ut[k - i].t, conf: 0.6 * ut[k - i].conf, byAsr: true } : { t: null, conf: 0, byAsr: true };
                  a = b;
                }
              }
              i = j;
            }
          }
          const sung = times.filter((x) => !x.skipped).length;
          lyricMatch = sung / units.length;
          const sopt = { secOfTick, grid, times, matched: lyricMatch, ...(o.grid === '16' ? { oddSplit: 0.04 } : {}), ...(o._sync || {}) };
          sync = syncLyrics(gridNotes, units, words, sopt);
          // 자리가 모자라 빠진 음절이 있으면: 쉼표 자리에도 놓아 보고, 8분 격자였다면 16분 자리까지 써 본다. 그래도 남으면 앞 음표에 함께 적는다
          if (sync.dropped > 0) { const s2 = syncLyrics(gridNotes, units, words, { ...sopt, restCands: true }); if (s2.dropped < sync.dropped) sync = s2; }
          if (sync.dropped > 0 && grid === 2 && o.grid !== '8') { const s3 = syncLyrics(gridNotes, units, words, { ...sopt, grid: 1, restCands: true, oddSplit: 0.3 }); if (s3.dropped < sync.dropped) { sync = s3; grid = 1; } }
          if (sync.dropped > 0) { const s4 = syncLyrics(gridNotes, units, words, { ...sopt, grid, restCands: true, ...(grid === 1 && sopt.grid === 2 ? { oddSplit: 0.3 } : {}), mergeDropped: true }); if ((s4.merged || 0) > 0) sync = s4; }
          lyricsMethod = 'align';
          if (sync.skipped) lyricsNote = `가사 ${units.length}음절 가운데 ${sync.skipped}음절은 노래에서 찾지 못해 악보에 넣지 않았습니다(가사에는 있지만 부르지 않았거나 다르게 부른 줄).`;
        } else {
          sync = units.length ? syncLyrics(gridNotes, units, words, { secOfTick, grid }) : null;
          lyricMatch = sync ? sync.matched : 1;
          lyricsMethod = 'asr';
          if (!sync || sync.matched < 0.25) {
            if (units.length) lyricsNote = '입력한 가사와 노래가 많이 달라서, 들리는 대로 가사를 붙였습니다.';
            sync = syncLyrics(gridNotes, heardUnits(), words, { secOfTick, grid });
            lyricsMethod = 'heard';
          }
        }
        lyricSync = { method: lyricsMethod, total: units.length || sync.placed + sync.dropped, placed: sync.placed, dropped: sync.dropped - (sync.merged || 0), shared: sync.merged || 0, skipped: sync.skipped || 0, checked: sync.anchored, within: +sync.within.toFixed(3), meanAbsMs: Math.round(sync.meanAbsDt * 1000), alignScore: fa ? +fa.meanScore.toFixed(2) : undefined };
        rawNotes = sync.notes.map((n) => ({ on: secOfTick(n.t), off: secOfTick(n.t + n.d), p: n.p, l: n.l, h: n.h, sec: n.sec, ui: n.ui, um: n.um }));
        if (o._debug) o._debug.sync = { units, fa, sync };
      } else {
        const al = alignLyrics(units, words);
        lyricMatch = al.matched;
        let groups = al.groups;
        if (units.length && al.matched < 0.25) {
          groups = alignLyrics([], words).groups;
          lyricsNote = '입력한 가사와 노래가 많이 달라서, 들리는 대로 가사를 붙였습니다.';
        }
        rawNotes = assignLyrics(rawNotes, groups);
      }
    } catch (e) {
      if (!o._noAsr) lyricsNote = /memory|generation failed|media encoding/i.test(e?.message || '')
        ? '맥의 메모리가 모자라 가사를 음표 밑에 붙이지 못했습니다. 다른 무거운 앱을 닫고 「악보 도구 → 원곡에서 다시 받아 적기」를 눌러 주세요.'
        : /fetch failed|ECONNREFUSED|ECONNRESET|socket hang up|EPIPE|응답 시간 초과/i.test((e?.message || '') + ' ' + (e?.cause?.code || e?.cause?.message || ''))
          ? '모델 서버(MLX-Serve)에 연결하지 못해 가사를 음표 밑에 붙이지 못했습니다. MLX-Serve를 켠 뒤 「악보 도구 → 원곡에서 다시 받아 적기」를 눌러 주세요.'
          : '가사 자동 배치를 건너뛰었습니다: ' + (e?.message || e);
    }
  }

  // 6) 격자 맞춤
  progress('score', 0.95);
  let notes = quantize(rawNotes, tickOf, grid, tickSec, !!o._debug);
  let pitchFixed = 0;
  if (track && gridNotes && !o._noRefine) { const rf = refinePitches(notes, track, secOfTick, tuning, scaleUsed); notes = rf.notes; pitchFixed = rf.changed; }
  if (o._debug) Object.assign(o._debug, { track, tuning, secOfTick, tickOf, beats, i0, voc16 });

  // 악보가 실제 노래 음높이와 겹치는 비율 (유성 구간 기준)
  let pitchMatch = 0;
  if (track) {
    const sp = new Float32Array(track.midi.length).fill(NaN);
    for (const nt of notes) {
      const a = Math.round(secOfTick(nt.t) / track.hopSec), b = Math.round(secOfTick(nt.t + nt.d) / track.hopSec);
      for (let i = Math.max(0, a); i < Math.min(sp.length, b); i++) sp[i] = nt.p;
    }
    let voiced = 0, ok = 0;
    for (let i = 0; i < sp.length; i++) { const v = track.midi[i]; if (v !== v) continue; voiced++; if (Math.abs(v - tuning - sp[i]) <= 0.6) ok++; }
    pitchMatch = voiced ? ok / voiced : 0;
  }

  // 7) 화음
  const beatChords = estimateChords(chroma, B, downbeat, key);
  const chords = [];
  let lastC = null;
  for (let b = i0; b < nB; b++) {
    if (beats[b] > duration - 0.2) break;
    const c = beatChords[b];
    if (!c || c === lastC) { if (c) lastC = c; continue; }
    // 한 박짜리 스쳐 가는 코드는 버린다 (마디 첫 박 제외)
    const pos = (((b - downbeat) % B) + B) % B;
    if (pos !== 0 && beatChords[b + 1] && beatChords[b + 1] !== c) continue;
    chords.push({ t: (b - i0) * ts.tpb, s: c });
    lastC = c;
  }
  const sections = [];
  for (const n of notes) if (n.sec) { sections.push({ t: n.t, name: n.sec }); delete n.sec; }

  const barTicks = B * ts.tpb;
  const totalTicks = Math.max(tickOf(duration), notes.length ? notes[notes.length - 1].t + notes[notes.length - 1].d : 0);
  const bars = Math.max(1, Math.ceil(totalTicks / barTicks - 0.05));
  const minBars = bars;
  // 동기화 정보: 악보의 박 번호 → 원곡 시간(초)
  const syncBeats = [];
  for (let b = i0; b < beats.length && syncBeats.length <= bars * B + 1; b++) syncBeats.push(+beats[b].toFixed(4));

  const pitches = notes.map((n) => n.p).sort((a, b) => a - b);
  const medP = pitches.length ? pitches[pitches.length >> 1] : 67;
  const clef = medP >= 60 ? 'treble' : medP >= 47 ? 'treble-8' : 'bass';

  const result = {
    words: asrWords,
    score: {
      v: 1,
      key: { tonic: key.tonic, mode: key.mode, name: keyName(key.tonic, key.mode) },
      timeSig: [ts.num, ts.den],
      bpm: o.bpm && Math.abs(bpmMeasured / o.bpm - 1) < 0.025 ? Math.round(o.bpm) : Math.round(bpmMeasured),
      tpb: ts.tpb,
      beatsPerBar: B,
      grid,
      clef,
      layout: 'piano',
      bars,
      minBars,
      notes, chords, sections,
      ...(swing ? { swing } : {}),
      sync: { beats: syncBeats },
    },
    info: {
      duration, source, vocalRatio: +vocalRatio.toFixed(3), bpmMeasured: +bpmMeasured.toFixed(2), bpmRequested: o.bpm || null,
      feel: feel.feel, swing, swingFrom: swingFrom || undefined, timeSigAuto: autoMeter ? `${ts.num}/${ts.den}` : undefined,
      tuningCents: Math.round(tuning * 100), pitchModel, pitchMatch: +pitchMatch.toFixed(3), downbeat, phaseScores, asrText, lyricMatch: +lyricMatch.toFixed(2), lyricsNote, lyricSync,
      noteCount: notes.length, pitchFixed, reusedVocals: reused,
    },
  };
  // 8) 연주 검증: 만든 악보를 실제로 연주해 원곡과 견준다
  if (track && o.songDir && !o._noVerify) {
    progress('verify', 0.98);
    try {
      await saveTrack(o.songDir, track);
      result.info.verify = await verifyScore({ score: result.score, songDir: o.songDir, track, writeWav: true });
    } catch (e) { result.info.verifyError = e?.message || String(e); }
  }
  progress('done', 1);
  return result;
}
