// 악보 연주 검증: node test/t_verify.mjs <곡 id...> [--file=악보.json] [--wav]
import fs from 'node:fs/promises';
import { verifyScore } from '../server/verify.mjs';
const args = process.argv.slice(2);
const file = (args.find((a) => a.startsWith('--file=')) || '').slice(7);
for (const id of args.filter((a) => !a.startsWith('--'))) {
  const dir = `data/songs/${id}`;
  const score = JSON.parse(await fs.readFile(file ? file.replace('%', id) : `${dir}/score.json`, 'utf8'));
  const t0 = Date.now();
  const r = await verifyScore({ score, songDir: dir, pitchModelPath: 'models/rmvpe.onnx', writeWav: args.includes('--wav'), keepBars: true });
  console.log(id, score.title || '', `(${Date.now() - t0}ms)`);
  console.log('  멜로디', JSON.stringify(r.melody));
  console.log('  마디', `판정 ${r.bars.judged}마디 중 잘 맞음(70%↑) ${r.bars.good}, 약함(50%↓) ${r.bars.weak.length}: ${r.bars.weak.join(',')}`);
  console.log('  화음', JSON.stringify(r.harmony));
}
