import fs from 'node:fs';
const tag = process.argv[2] || 'base';
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const sum = JSON.parse(fs.readFileSync(`test/eval/out/${tag}/summary.json`, 'utf8'));
for (const r of sum.rows) {
  if (r.error) continue;
  const d = JSON.parse(fs.readFileSync(`test/eval/out/${tag}/${r.id}.dbg.json`, 'utf8'));
  const sc = d.score, beats = sc.sync.beats, tpb = sc.tpb;
  const secOf = (k) => { const pos = k / tpb, last = beats.length - 1; if (pos >= last) return beats[last] + (pos - last) * (beats[last] - beats[last - 1]); const i = Math.floor(pos); return beats[i] + (pos - i) * (beats[i + 1] - beats[i]); };
  const byUi = new Map(); for (const n of sc.notes) if (n.ui !== undefined) byUi.set(n.ui, n);
  const a = [], b = [], c = [], e = [];
  let skippedRef = 0, nullRef = 0;
  for (const rf of d.refs) {
    const tm = d.times?.[rf.ui]; const n = byUi.get(rf.ui);
    if (tm && tm.t != null) { a.push(tm.t - rf.start); b.push(tm.start - rf.start); } else if (tm?.skipped) skippedRef++; else nullRef++;
    if (n && tm && tm.t != null) c.push(secOf(n.t) - tm.t);
    if (n) e.push(secOf(n.t) - rf.start);
  }
  const w = (arr, lim) => (100 * arr.filter((x) => Math.abs(x) <= lim).length / (arr.length || 1)).toFixed(0);
  const mb = med(b);
  console.log(`${r.id} 정렬기모음-Suno 중앙 ${(med(a) * 1000).toFixed(0)}ms | 정렬기첫소리-Suno 중앙 ${(mb * 1000).toFixed(0)}ms (0.15초 안 ${w(b, 0.15)}%, 치우침 빼면 ${w(b.map((x) => x - mb), 0.15)}% / 0.3초 ${w(b.map((x) => x - mb), 0.3)}%) | 음표-정렬기모음 중앙 ${(med(c) * 1000).toFixed(0)}ms | 음표-Suno 중앙 ${(med(e) * 1000).toFixed(0)}ms | Suno 단어 ${d.refs.length} 중 정렬기가 건너뜀 ${skippedRef} 못찾음 ${nullRef}`);
}
