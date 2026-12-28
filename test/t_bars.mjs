// 마디 표기 검사: 모든 마디의 길이 합이 박자와 같은지, 마디 한가운데(3박 머리)를 가리는 음표·쉼표가 없는지, 음표가 어느 자리에서 시작하는지
import fs from 'node:fs/promises';
import { layout, barTicks, toAbc, toMusicXML } from '../web/score-core.js';
let bad = 0;
for (const f of process.argv.slice(2)) {
  const s = JSON.parse(await fs.readFile(f, 'utf8'));
  const BT = barTicks(s), bars = layout(s);
  let wrong = 0, cross = 0, offStart = 0, tok = 0;
  for (const b of bars) {
    let sum = 0, pos = b.start;
    for (const t of b.tokens) {
      if (t.t !== pos) wrong++;
      const p = t.t - b.start; tok++;
      if (BT === 16 && !t.full && p < 8 && p + t.d > 8 && p % 4 !== 0) cross++;        // 정박이 아닌 자리에서 시작해 마디 가운데를 넘음
      if (BT === 16 && !t.full && p % 4 !== 0 && Math.floor(p / 4) !== Math.floor((p + t.d - 1) / 4) && !(p % 4 === 2 && (t.d === 4 || t.d === 6))) offStart++; // 허용된 당김음꼴 말고 박을 넘는 것
      sum += t.d; pos += t.d;
    }
    if (sum !== BT) wrong++;
  }
  const abc = toAbc(s); const xml = toMusicXML(s);
  const c = [0, 0, 0]; for (const q of s.notes) c[q.t % 2 === 1 ? 2 : q.t % s.tpb === 0 ? 0 : 1]++;
  const pct = (x) => Math.round(100 * x / s.notes.length) + '%';
  console.log(f.replace(/.*\//, ''), `마디 ${bars.length} 표기 조각 ${tok} | 길이 안 맞는 마디 ${wrong} | 마디 가운데를 가리는 조각 ${cross} | 박을 넘는 비표준 조각 ${offStart} | 정박 ${pct(c[0])} 8분 엇박 ${pct(c[1])} 16분 자리 ${pct(c[2])} | 음표 ${s.notes.length}`, (abc.abc ?? abc).length > 100 && String(xml).length > 100 ? '' : '내보내기 실패');
  bad += wrong + cross + offStart;
}
console.log(bad ? '문제 ' + bad + '건' : '모든 마디 통과');
