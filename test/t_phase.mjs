// 노래 소리가 시작되는 시점(쉬었다 다시 나오는 곳)이 박 안의 어느 위치에 몰리는지 본다
import fs from 'node:fs/promises';
import { loadTrack } from '../server/verify.mjs';
for (const id of process.argv.slice(2)) {
  const dir = `data/songs/${id}`;
  const sc = JSON.parse(await fs.readFile(`${dir}/score.json`, 'utf8'));
  const tr = await loadTrack(dir);
  const beats = sc.sync.beats, m = tr.midi, hop = tr.hopSec;
  const pos = (t) => { let i = 0; while (i < beats.length - 2 && beats[i + 1] <= t) i++; return i + (t - beats[i]) / (beats[i + 1] - beats[i]); };
  const h = new Array(16).fill(0); let n = 0;
  const ons = [];
  for (let i = 6; i < m.length - 8; i++) {
    const v = m[i] === m[i];
    if (!v) continue;
    let silent = true; for (let k = 1; k <= 5; k++) if (m[i - k] === m[i - k]) silent = false;
    let stay = true; for (let k = 1; k <= 7; k++) if (m[i + k] !== m[i + k]) stay = false;
    let change = false;
    if (!silent && stay && m[i - 1] === m[i - 1]) { // 음이 반음 넘게 바뀌어 머무는 곳
      let a = 0, b = 0; for (let k = 1; k <= 5; k++) { a += m[i - k] === m[i - k] ? m[i - k] : m[i]; b += m[i + k]; }
      change = false;
    }
    if ((silent && stay) || change) { ons.push(i * hop); i += 8; }
  }
  for (const t of ons) { const f = pos(t); const b = Math.floor(((f % 1) + 1) % 1 * 16); h[b]++; n++; }
  console.log(id, 'bpm', sc.bpm, '시작점', n, '| 박 안 위치(16등분):', h.map((x) => Math.round(100 * x / n)).join(' '));
}
