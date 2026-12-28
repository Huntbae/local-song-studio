import fs from 'node:fs/promises';
import { readWav, resample, toMono } from '../server/dsp/wav.mjs';
import { parseLyrics } from '../server/dsp/lyrics.mjs';
import { alignLyricsAudio } from '../server/dsp/align.mjs';
import { trackPitchRMVPE } from '../server/dsp/rmvpe.mjs';
import { unitTimes } from '../server/dsp/lyricsync.mjs';
for (const id of process.argv.slice(2)) {
  const dir = `data/songs/${id}`;
  const meta = JSON.parse(await fs.readFile(`${dir}/meta.json`, 'utf8'));
  const v = await readWav(`${dir}/vocals.wav`);
  const x = resample(toMono(v.channels), v.sampleRate, 16000);
  const units = parseLyrics(meta.lyrics);
  const track = await trackPitchRMVPE(x, 'models/rmvpe.onnx');
  const t0 = Date.now();
  const r = await alignLyricsAudio(x, units, 'models/mms_fa.onnx', { track });
  console.log(id, meta.title, `음절 ${units.length}개, ${Date.now() - t0}ms, 평균 점수 ${r.meanScore.toFixed(2)}`);
  let line = -1, out = '';
  units.forEach((u, i) => { if (u.line !== line) { out += `\n  ${r.times[i].t != null ? r.times[i].t.toFixed(1) + 's' : '건너뜀'}: `; line = u.line; } out += r.times[i].skipped ? `(${u.s})` : `${u.s}${r.times[i].t !== null ? '' : '?'}${r.times[i].score < -6 ? '~' : ''}`; if (u.last) out += ' '; });
  console.log(out);
  // 받아쓰기 기준점과 비교
  try {
    const words = JSON.parse(await fs.readFile(`${dir}/asr.json`, 'utf8')).words;
    const ut = unitTimes(units, words).times;
    const diffs = [];
    units.forEach((u, i) => { if (ut[i].t !== null && ut[i].conf >= 1 && r.times[i].t !== null) diffs.push(r.times[i].t - ut[i].t); });
    const abs = diffs.map(Math.abs).sort((a, b) => a - b);
    const pct = (th) => (100 * abs.filter((d) => d <= th).length / abs.length).toFixed(0) + '%';
    console.log(`  받아쓰기 시각과 비교: ${abs.length}개 음절, 중앙값 ${(abs[abs.length >> 1] * 1000).toFixed(0)}ms, 0.2초 이내 ${pct(0.2)}, 0.5초 이내 ${pct(0.5)}, 2초 넘게 차이 ${abs.filter((d) => d > 2).length}개`);
  } catch (e) { console.log('  (asr.json 없음)'); }
  await fs.writeFile(`test/align_${id}.json`, JSON.stringify(r.times));
}
