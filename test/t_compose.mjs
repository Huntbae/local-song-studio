import fs from 'node:fs/promises';
import { composeScore } from '../server/compose.mjs';
import { normalize, toAbc, toMusicXML, barTicks } from '../web/score-core.js';
const meta = JSON.parse(await fs.readFile('data/songs/my74ndmg1zp2/meta.json', 'utf8'));
for (const [key, ts, bpm, seed] of [['C major', '4/4', 120, 7], ['A minor', '3/4', 96, 3], ['F major', '6/8', 80, 11], ['G major', '2/4', 100, 5]]) {
  const s = normalize(composeScore({ lyrics: meta.lyrics, key, bpm, timeSig: ts, seed, title: meta.title }));
  const BT = barTicks(s);
  const withL = s.notes.filter((n) => n.l).length;
  const ps = s.notes.map((n) => n.p);
  let leaps = 0; for (let i = 1; i < ps.length; i++) if (Math.abs(ps[i] - ps[i - 1]) > 7) leaps++;
  const abc = toAbc(s); const xml = toMusicXML(s);
  console.log(`${key} ${ts} ${bpm}bpm: ${s.bars}마디 ${(s.bars * s.beatsPerBar * 60 / bpm).toFixed(0)}초, 음표 ${s.notes.length} (가사 ${withL}), 음역 ${Math.min(...ps)}~${Math.max(...ps)}, 큰 도약 ${leaps}, 코드 ${s.chords.length}개: ${s.chords.slice(0, 10).map((c) => c.s).join(' ')}, 구성 ${s.sections.map((x) => x.name + '@' + (x.t / BT + 1)).join(' ')}, ABC ${abc.abc.length}자, XML ${xml.length}자`);
  // 마디를 넘는 음표가 없는지, 겹침이 없는지
  let bad = 0; for (let i = 1; i < s.notes.length; i++) if (s.notes[i - 1].t + s.notes[i - 1].d > s.notes[i].t) bad++;
  if (bad) console.log('  겹침', bad);
  if (key === 'C major') { await fs.writeFile('test/composed.json', JSON.stringify(s)); const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']; console.log('  ' + s.notes.slice(0, 40).map((n) => `${Math.floor(n.t / BT) + 1}.${n.t % BT}:${NN[n.p % 12]}${Math.floor(n.p / 12) - 1}/${n.d}${n.l ? '(' + n.l + ')' : ''}`).join(' ')); }
}
