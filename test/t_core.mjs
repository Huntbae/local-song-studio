import fs from 'node:fs/promises';
import * as core from '../web/score-core.js';
const s = JSON.parse(await fs.readFile('test/score.json', 'utf8'));
s.title = '눈 오는 날';
core.normalize(s);
const r = core.toAbc(s);
console.log(r.abc);
console.log('tokens', r.tokens.length, 'lines', r.lines);
const xml = core.toMusicXML(s);
console.log(xml.length, xml.split('\n').slice(8, 14).join('\n'));
const midi = core.toMidi(s);
await fs.writeFile('test/out.mid', midi); await fs.writeFile('test/out.musicxml', xml);
console.log('midi bytes', midi.length);
// 조 철자 확인
for (const k of [{tonic:9,mode:'minor'},{tonic:2,mode:'minor'},{tonic:4,mode:'major'},{tonic:3,mode:'major'},{tonic:6,mode:'major'}]) {
  console.log(core.keyInfo(k).label, [60,61,62,63,64,65,66,67,68,69,70,71].map(m => core.noteName(m, k)).join(' '));
}
console.log(core.transposeChord('F#m7/C#', 2, {tonic:10, mode:'major'}), core.parseChord('Bbmaj7').kind, core.chordPitches('Am7'));
console.log(core.tickToTime(s, 82).toFixed(2), core.timeToTick(s, 11.52).toFixed(1));
