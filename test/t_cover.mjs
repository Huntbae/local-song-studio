// 악보 → 곡: 악보 연주(안내 음원)를 ACE-Step의 cover 작업에 넣어 곡을 만들고, 만든 곡이 악보를 얼마나 따르는지 잰다
// node test/t_cover.mjs <곡id> <시작마디> <끝마디> [strength] [noise] [tag]
import fs from 'node:fs/promises';
import { readWav, encodeWav, writeWav, resample, toMono } from '../server/dsp/wav.mjs';
import { separateVocals } from '../server/dsp/separate.mjs';
import { renderScore, renderVoice, verifyScore } from '../server/verify.mjs';
import { barTicks } from '../web/score-core.js';
const [id, b0s, b1s, strS = '1', noiseS = '0', tag = 'a'] = process.argv.slice(2);
const b0 = +b0s, b1 = +b1s;
const dir = `data/songs/${id}`;
const meta = JSON.parse(await fs.readFile(`${dir}/meta.json`, 'utf8'));
const full = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8'));
const BT = barTicks(full), t0 = (b0 - 1) * BT, t1 = b1 * BT;
const score = { ...full, sync: undefined, bars: b1 - b0 + 1, minBars: b1 - b0 + 1,
  notes: full.notes.filter((n) => n.t >= t0 && n.t < t1).map((n) => ({ ...n, t: n.t - t0, d: Math.min(n.d, t1 - n.t) })),
  chords: (() => { const cs = full.chords.filter((c) => c.t < t1); const before = cs.filter((c) => c.t <= t0).pop(); return [...(before ? [{ ...before, t: 0 }] : []), ...cs.filter((c) => c.t > t0).map((c) => ({ ...c, t: c.t - t0 }))]; })(),
  sections: [] };
const dur = (score.bars * full.beatsPerBar * 60) / full.bpm;
const lyrics = score.notes.filter((n) => n.l).map((n) => n.l).join('');
console.log(`구간 ${b0}~${b1}마디, ${dur}초, 음표 ${score.notes.length}, 가사: ${lyrics}`);
const out = `test/cover/${id}_${tag}`;
await fs.mkdir(out, { recursive: true });
const r = renderScore(score, 48000, dur);
const g = new Float32Array(r.melody.length);
const GUIDE = process.env.GUIDE || 'piano'; // piano | voice | voice+chords
const vz = GUIDE.startsWith('voice') ? renderVoice(score, 48000, dur) : null;
for (let i = 0; i < g.length; i++) g[i] = Math.max(-1, Math.min(1, vz ? vz[i] + (GUIDE === 'voice+chords' ? 0.7 * r.chords[i] : 0) : 1.6 * r.melody[i] + r.chords[i]));
const guide = encodeWav([g, g], 48000);
await fs.writeFile(`${out}/guide.wav`, guide);
await fs.writeFile(`${out}/score.json`, JSON.stringify(score));
// 가사: 구간에 든 줄만 (악보의 가사에서 줄 나눔을 되살리기는 어려우니 원 가사에서 해당 줄을 고른다)
const lyr = process.env.LYR || meta.lyrics.split('\n').slice(0, 11).join('\n');
const body = { model: process.env.MODEL || 'ACE-Step-1.5-XL-Turbo-cover-4bit', prompt: meta.promptUsed || meta.style, lyrics: lyr, task: 'cover', src_audio: guide.toString('base64'),
  cover_strength: +strS, cover_noise_strength: +noiseS, bpm: full.bpm, keyscale: meta.params.key, timesignature: meta.params.timeSig, seed: 1234, vocal_language: 'ko' };
const t = Date.now();
const res = await fetch('http://127.0.0.1:11234/v1/audio/music-generations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const buf = Buffer.from(await res.arrayBuffer());
console.log('응답', res.status, res.headers.get('content-type'), buf.length, `${((Date.now() - t) / 1000).toFixed(0)}초`);
if (!res.ok) { console.log(buf.toString('utf8').slice(0, 600)); process.exit(1); }
await fs.writeFile(`${out}/audio.wav`, buf);
const w = await readWav(`${out}/audio.wav`);
console.log('만든 곡', w.sampleRate, 'Hz', (w.channels[0].length / w.sampleRate).toFixed(1), '초');
const L = resample(w.channels[0], w.sampleRate, 44100), R = resample(w.channels[1] || w.channels[0], w.sampleRate, 44100);
const [vL, vR] = await separateVocals(L, R, 'models/Kim_Vocal_2.onnx');
await writeWav(`${out}/vocals.wav`, [vL, vR], 44100);
let ev = 0, em = 0; for (let i = 0; i < vL.length; i++) { ev += vL[i] * vL[i]; em += L[i] * L[i]; }
console.log('보컬 비중', (ev / em).toFixed(3));
{ // 가사를 실제로 불렀는지: 강제 정렬 점수
  const { alignLyricsAudio } = await import('../server/dsp/align.mjs');
  const { parseLyrics } = await import('../server/dsp/lyrics.mjs');
  const x16 = resample(toMono([vL, vR]), 44100, 16000);
  const units = parseLyrics(lyr);
  const al = await alignLyricsAudio(x16, units, 'models/mms_fa.onnx');
  const found = al.times.filter((q) => q.t !== null && !q.skipped).length;
  // 음절이 악보의 음표 시각에 불렸는지
  const lyrNotes = score.notes.filter((n) => n.l); let hit = 0, cnt = 0;
  const secOf = (t) => (t / score.tpb) * 60 / score.bpm;
  for (let i = 0; i < Math.min(units.length, lyrNotes.length); i++) { const q = al.times[i]; if (q.t === null) continue; cnt++; if (Math.abs(q.t - secOf(lyrNotes[i].t)) <= 0.25) hit++; }
  console.log(`가사 ${units.length}음절 중 ${found}음절 들림, 정렬 점수 ${al.meanScore.toFixed(2)}, 악보 음표 시각과 0.25초 안 ${cnt ? (100 * hit / cnt).toFixed(0) : 0}%`);
}
const v = await verifyScore({ score, songDir: out, pitchModelPath: 'models/rmvpe.onnx', writeWav: true });
console.log('악보를 따른 정도', JSON.stringify(v.melody), '| 마디', JSON.stringify(v.bars), '| 화음', JSON.stringify(v.harmony));
