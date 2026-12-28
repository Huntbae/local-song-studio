// 악보 연주 검증: 악보를 실제로 소리 내어 연주(합성)한 다음, 그 소리를 원곡과 견준다.
//  - 멜로디: 연주한 소리의 음높이(연주음을 다시 측정) ↔ 원곡 노래의 음높이
//  - 화음:   연주한 소리(멜로디+왼손 반주)의 12음 분포 ↔ 원곡 전체 소리의 12음 분포
//  - 시간:   악보를 앞뒤로 조금씩 밀어 보며 가장 잘 맞는 위치(악보가 빠른지 늦은지)
import fs from 'node:fs/promises';
import path from 'node:path';
import { readWav, writeWav, resample, toMono } from './dsp/wav.mjs';
import { trackPitchMono } from './dsp/pitch.mjs';
import { trackPitchRMVPE } from './dsp/rmvpe.mjs';
import { tuningOf } from './dsp/gridnotes.mjs';
import { beatChroma } from './dsp/beat.mjs';
import { tickToTime, lhPitches, barTicks } from '../web/score-core.js';

const hz = (m) => 440 * 2 ** ((m - 69) / 12);

/** 두 극점 공명기(포먼트 하나) */
function resonate(x, sr, f, bw, gain, out) {
  const r = Math.exp((-Math.PI * bw) / sr), a1 = 2 * r * Math.cos((2 * Math.PI * f) / sr), a2 = -r * r, g = (1 - r) * gain;
  let y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const y = g * x[i] + a1 * y1 + a2 * y2; y2 = y1; y1 = y; out[i] += y; }
}
/** 악보의 멜로디를 사람이 "아~"로 부르는 듯한 소리로 만든다 (곡 생성 모델이 노래 선율로 알아듣게 하는 안내 음원) */
export function renderVoice(score, sr, duration) {
  const N = Math.ceil(duration * sr), src = new Float32Array(N);
  const notes = score.notes || [];
  let phase = 0;
  notes.forEach((n, ni) => {
    const t0 = tickToTime(score, n.t), t1 = tickToTime(score, n.t + n.d);
    const a = Math.max(0, Math.round(t0 * sr)), b = Math.min(N, Math.round(t1 * sr));
    if (b - a < 16) return;
    const prev = notes[ni - 1], legato = prev && prev.t + prev.d >= n.t;
    const f0 = hz(n.p), fPrev = legato ? hz(prev.p) : f0 * 0.97;
    const att = Math.round((legato ? 0.012 : 0.03) * sr), rel = Math.min(Math.round(0.05 * sr), (b - a) >> 1), glide = Math.round(0.05 * sr);
    for (let i = a; i < b; i++) {
      const k = i - a, t = k / sr;
      const g = k < glide ? fPrev + (f0 - fPrev) * (k / glide) : f0; // 음을 살짝 끌어올린다
      const vib = t > 0.25 ? 1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, (t - 0.25) / 0.2) : 1; // 긴 음은 떤다
      phase += (g * vib) / sr; if (phase >= 1) phase -= 1;
      let env = 1; if (k < att) env = k / att; if (b - i < rel) env *= (b - i) / rel;
      src[i] += env * (2 * phase - 1); // 톱니파(성대 소리)
    }
  });
  const out = new Float32Array(N);
  resonate(src, sr, 800, 90, 1, out); resonate(src, sr, 1200, 100, 0.6, out); resonate(src, sr, 2800, 140, 0.25, out); resonate(src, sr, 3500, 180, 0.12, out);
  let mx = 1e-6; for (let i = 0; i < N; i++) mx = Math.max(mx, Math.abs(out[i]));
  for (let i = 0; i < N; i++) out[i] = (0.5 * out[i]) / mx;
  return out;
}

/** 악보를 소리로 만든다(피아노 비슷한 음색). 반환: { melody, chords } (Float32Array, 길이 같음) */
export function renderScore(score, sr, duration) {
  const N = Math.ceil(duration * sr);
  const melody = new Float32Array(N), chords = new Float32Array(N);
  const tone = (buf, midi, t0, t1, gain, decay) => {
    const a = Math.max(0, Math.round(t0 * sr)), b = Math.min(N, Math.round(t1 * sr));
    if (b - a < 8) return;
    const f = hz(midi), att = Math.round(0.006 * sr), rel = Math.min(Math.round(0.03 * sr), (b - a) >> 1);
    const H = [1, 0.5, 0.28, 0.16, 0.08, 0.04];
    for (let i = a; i < b; i++) {
      const k = i - a, t = k / sr;
      let env = Math.exp(-t * decay);
      if (k < att) env *= k / att;
      if (b - i < rel) env *= (b - i) / rel;
      let v = 0;
      for (let h = 0; h < H.length; h++) { const fh = f * (h + 1); if (fh < sr * 0.45) v += H[h] * Math.sin(2 * Math.PI * fh * t); }
      buf[i] += gain * env * v;
    }
  };
  for (const n of score.notes || []) tone(melody, n.p, tickToTime(score, n.t), tickToTime(score, n.t + n.d), 0.22, 1.2);
  const BT = barTicks(score), total = (score.bars || 0) * BT, cs = score.chords || [];
  cs.forEach((c, i) => {
    const end = i + 1 < cs.length ? cs[i + 1].t : total;
    const ps = lhPitches(c.s);
    // 왼손 악보와 같이: 마디가 바뀌면 다시 친다
    for (let a = c.t; a < end;) {
      const b = Math.min(end, (Math.floor(a / BT) + 1) * BT);
      for (const p of ps) tone(chords, p, tickToTime(score, a), tickToTime(score, b), 0.16, 0.8);
      a = b;
    }
  });
  return { melody, chords };
}

// 12음 분포의 상관(평균을 뺀 뒤 견준다). rot: 연주 쪽을 rot 반음 옮겼을 때
const cos = (a, b, rot = 0) => { let ma = 0, mb = 0; for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12; let x = 0, y = 0, z = 0; for (let i = 0; i < 12; i++) { const p = a[(i + rot) % 12] - ma, q = b[i] - mb; x += p * q; y += p * p; z += q * q; } return y && z ? x / Math.sqrt(y * z) : 0; };

/**
 * @param o.score 악보, o.songDir 곡 폴더(audio.wav, vocals.wav), o.pitchModelPath
 * @param [o.track] 이미 구한 노래 음높이, [o.writeWav] 비교용 소리 파일(왼쪽 원곡, 오른쪽 악보 연주)을 만들지
 */
export async function verifyScore(o) {
  const { score, songDir } = o;
  const SR = 16000;
  const mixW = await readWav(path.join(songDir, 'audio.wav'));
  const mix = resample(toMono(mixW.channels), mixW.sampleRate, SR);
  const duration = mix.length / SR;
  let track = o.track;
  if (!track) {
    const vw = await readWav(path.join(songDir, 'vocals.wav'));
    const voc = resample(toMono(vw.channels), vw.sampleRate, SR);
    track = o.pitchModelPath ? await trackPitchRMVPE(voc, o.pitchModelPath) : trackPitchMono(voc, SR);
  }
  const tuning = tuningOf(track);
  const { melody, chords } = renderScore(score, SR, duration);

  // ── 멜로디: 연주한 소리를 다시 재서 노래와 견준다 (10ms 단위)
  const played = trackPitchMono(melody, SR);
  const HOP = 0.01, F = Math.floor(duration / HOP);
  const at = (tr, t) => { const i = Math.round(t / tr.hopSec); return i >= 0 && i < tr.midi.length ? tr.midi[i] : NaN; };
  const sung = new Float32Array(F), play = new Float32Array(F);
  for (let f = 0; f < F; f++) { sung[f] = at(track, f * HOP) - tuning; play[f] = at(played, f * HOP); }
  const measure = (shift) => {
    let both = 0, ok = 0, okOct = 0, near = 0, onlySung = 0, onlyPlay = 0, voiced = 0, sounding = 0;
    for (let f = 0; f < F; f++) {
      const s = sung[f], g = f - shift, p = g >= 0 && g < F ? play[g] : NaN;
      const sv = s === s, pv = p === p;
      if (sv) voiced++; if (pv) sounding++;
      if (sv && pv) {
        both++;
        const d = Math.abs(s - p);
        if (d <= 0.6) ok++;
        else if (d <= 2.5) near++;
        const dm = Math.abs(((s - p) % 12 + 18) % 12 - 6);
        if (dm <= 0.6) okOct++;
      } else if (sv) onlySung++; else if (pv) onlyPlay++;
    }
    return { both, ok, okOct, near, onlySung, onlyPlay, voiced, sounding };
  };
  const m0 = measure(0);
  let bestShift = 0, bestOk = m0.ok;
  for (let sft = -30; sft <= 30; sft++) { const m = measure(sft); if (m.ok > bestOk) { bestOk = m.ok; bestShift = sft; } }
  const r3 = (x) => +x.toFixed(3);
  const melodyRes = {
    match: r3(m0.voiced ? m0.ok / m0.voiced : 0), // 노래가 나오는 시간 가운데 악보 연주와 같은 음인 비율
    matchOctave: r3(m0.voiced ? m0.okOct / m0.voiced : 0), // 옥타브 차이는 같은 음으로 볼 때
    nearMiss: r3(m0.voiced ? m0.near / m0.voiced : 0), // 반음 한두 개 차이
    missing: r3(m0.voiced ? m0.onlySung / m0.voiced : 0), // 노래는 나오는데 악보에 음표가 없음
    extra: r3(m0.sounding ? m0.onlyPlay / m0.sounding : 0), // 악보는 소리 나는데 노래는 쉼
    precision: r3(m0.sounding ? m0.ok / m0.sounding : 0), // 악보가 소리 내는 시간 가운데 노래와 같은 음인 비율
    offsetMs: bestShift * 10, // 양수: 악보를 이만큼 늦추면 가장 잘 맞음(= 악보가 빠름)
    matchAtBestOffset: r3(m0.voiced ? bestOk / m0.voiced : 0),
    sungSec: +(m0.voiced * HOP).toFixed(1),
  };

  // ── 마디별 일치율
  const BT = barTicks(score), bars = [];
  for (let b = 0; b < (score.bars || 0); b++) {
    const a = Math.max(0, Math.round(tickToTime(score, b * BT) / HOP)), e = Math.min(F, Math.round(tickToTime(score, (b + 1) * BT) / HOP));
    let v = 0, ok = 0, pl = 0;
    for (let f = a; f < e; f++) { const s = sung[f], p = play[f]; if (p === p) pl++; if (s !== s) continue; v++; if (p === p && Math.abs(s - p) <= 0.6) ok++; }
    bars.push({ bar: b + 1, sungSec: +(v * HOP).toFixed(2), match: v ? +(ok / v).toFixed(2) : null, playedSec: +(pl * HOP).toFixed(2) });
  }
  const judged = bars.filter((x) => x.sungSec >= 0.4);
  const weakBars = judged.filter((x) => x.match < 0.5).map((x) => x.bar);
  const goodBars = judged.filter((x) => x.match >= 0.7).length;

  // ── 화음: 연주(멜로디+왼손)와 원곡 전체 소리의 12음 분포를 마디마다 견준다
  let harmony = null;
  let beats = score.sync?.beats;
  if (!beats || beats.length < 2) { beats = []; const nb = (score.bars || 0) * score.beatsPerBar; for (let i = 0; i <= nb; i++) beats.push((i * 60) / score.bpm); } // 박자 지도가 없으면 일정한 빠르기
  if (beats && beats.length > 8 && (score.chords || []).length) {
    const B = score.beatsPerBar;
    const perf = new Float32Array(melody.length);
    for (let i = 0; i < perf.length; i++) perf[i] = melody[i] + chords[i];
    const co = beatChroma(mix, SR, beats), cp = beatChroma(perf, SR, beats);
    const sims = new Float64Array(12); let nb = 0;
    const barSim = [];
    for (let b = 0; b * B + B <= co.mid.length; b++) {
      const vo = new Float32Array(12), vp = new Float32Array(12);
      for (let k = 0; k < B; k++) for (let i = 0; i < 12; i++) { vo[i] += co.mid[b * B + k][i] + co.bass[b * B + k][i]; vp[i] += cp.mid[b * B + k][i] + cp.bass[b * B + k][i]; }
      let ep = 0; for (let i = 0; i < 12; i++) ep += vp[i];
      if (ep < 1e-3) { barSim.push(null); continue; }
      for (let r = 0; r < 12; r++) sims[r] += cos(vp, vo, r);
      barSim.push(+cos(vp, vo, 0).toFixed(2));
      nb++;
    }
    if (nb) {
      const s = Array.from(sims, (x) => x / nb);
      const others = s.slice(1);
      harmony = {
        similarity: r3(s[0]), // 1에 가까울수록 같은 화음
        transposedAvg: r3(others.reduce((a, b) => a + b, 0) / 11), // 일부러 조를 옮겨 연주했을 때의 평균(대조군)
        transposedBest: r3(Math.max(...others)),
        rank: 1 + others.filter((x) => x > s[0]).length, // 12가지 조 가운데 지금 악보의 순위 (1이면 지금 조가 가장 잘 맞음)
        weakBars: barSim.map((x, i) => (x !== null && x < 0.15 ? i + 1 : 0)).filter(Boolean),
      };
    }
  }

  // ── 비교해서 듣는 파일: 왼쪽 = 원곡, 오른쪽 = 악보 연주
  let wav = null;
  if (o.writeWav) {
    const OSR = 22050;
    const L = resample(toMono(mixW.channels), mixW.sampleRate, OSR);
    const r = renderScore(score, OSR, L.length / OSR);
    const R = new Float32Array(L.length);
    for (let i = 0; i < R.length; i++) R[i] = Math.max(-1, Math.min(1, 1.6 * r.melody[i] + r.chords[i]));
    wav = path.join(songDir, 'verify.wav');
    await writeWav(wav, [L, R], OSR);
  }

  const res = {
    at: new Date().toISOString(), melody: melodyRes,
    bars: { judged: judged.length, good: goodBars, weak: weakBars },
    harmony, hasWav: !!wav,
  };
  if (o.keepBars) res.barList = bars;
  return res;
}

/** 노래 음높이를 곡 폴더에 보관/읽기 (검증을 빠르게 다시 하기 위함) */
export async function saveTrack(songDir, track) {
  const buf = Buffer.alloc(8 + track.midi.length * 4);
  buf.writeDoubleLE(track.hopSec, 0);
  Buffer.from(track.midi.buffer, track.midi.byteOffset, track.midi.length * 4).copy(buf, 8);
  await fs.writeFile(path.join(songDir, 'pitch.f32'), buf);
}
export async function loadTrack(songDir) {
  try {
    const buf = await fs.readFile(path.join(songDir, 'pitch.f32'));
    const midi = new Float32Array((buf.length - 8) / 4);
    for (let i = 0; i < midi.length; i++) midi[i] = buf.readFloatLE(8 + i * 4);
    return { hopSec: buf.readDoubleLE(0), midi };
  } catch { return null; }
}
