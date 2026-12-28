// 검증 도구의 대조 시험: 일부러 틀린 악보를 넣으면 수치가 떨어지는지 본다
import fs from 'node:fs/promises';
import { verifyScore, loadTrack } from '../server/verify.mjs';
import { transpose } from '../web/score-core.js';
const [id, other] = process.argv.slice(2);
const dir = `data/songs/${id}`;
const load = async (x) => JSON.parse(await fs.readFile(`test/exp_${x}.json`, 'utf8'));
const base = await load(id);
const track = await loadTrack(dir);
const run = async (name, score) => {
  const r = await verifyScore({ score, songDir: dir, track, pitchModelPath: 'models/rmvpe.onnx' });
  console.log(name.padEnd(28), `멜로디 ${(r.melody.match * 100).toFixed(1)}% 옥타브무시 ${(r.melody.matchOctave * 100).toFixed(1)}% 시간차 ${r.melody.offsetMs}ms(그때 ${(r.melody.matchAtBestOffset * 100).toFixed(1)}%) | 잘 맞는 마디 ${r.bars.good}/${r.bars.judged} | 화음 ${r.harmony?.similarity} 조옮김평균 ${r.harmony?.transposedAvg} 순위 ${r.harmony?.rank}`);
};
const cp = (s) => JSON.parse(JSON.stringify(s));
await run('만든 악보 그대로', base);
await run('2반음 올린 악보', transpose(cp(base), 2));
{ const s = cp(base); for (const n of s.notes) n.t += 2; await run('8분음표 하나 늦춘 악보', s); }
{ const s = cp(base); for (const n of s.notes) n.t += 16; for (const c of s.chords) c.t += 16; await run('한 마디 늦춘 악보', s); }
{ const s = cp(base); s.chords = s.chords.map((c) => ({ ...c, s: c.s })); const ps = s.notes.map((n) => n.p); s.notes.forEach((n, i) => { n.p = ps[(i * 7 + 13) % ps.length]; }); await run('음을 뒤섞은 악보', s); }
if (other) { const s = await load(other); await run('다른 곡의 악보', s); }
