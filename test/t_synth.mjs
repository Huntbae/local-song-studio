// 정답을 아는 합성 곡으로 박자·첫박·조·코드·멜로디 받아쓰기를 검증
import { transcribe } from '../server/transcribe.mjs';
import { encodeWav } from '../server/dsp/wav.mjs';
import fs from 'node:fs/promises';
const SR = 44100;
function makeSong({ bpm, key, beatsPerBar = 4, tpb = 4, prog, melody, lead = 0, vibDepth = 0.03 }) {
  const beat = 60 / bpm, tick = beat / tpb;
  const bars = prog.length;
  const total = Math.ceil((lead + bars * beatsPerBar * beat + 1) * SR);
  const mix = new Float32Array(total), voc = new Float32Array(total);
  const f = (m) => 440 * 2 ** ((m - 69) / 12);
  const add = (buf, t0, dur, fn) => { const a = Math.floor(t0 * SR), n = Math.floor(dur * SR); for (let i = 0; i < n && a + i < total; i++) buf[a + i] += fn(i / SR, i / n); };
  const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const chordPcs = (c) => { const r = NAT[c[0]] + (c[1] === '#' ? 1 : c[1] === 'b' ? -1 : 0); const min = /m(?!aj)/.test(c); return [r, r + (min ? 3 : 4), r + 7]; };
  // 드럼·베이스·패드
  for (let b = 0; b < bars; b++) {
    const pcs = chordPcs(prog[b]);
    for (let k = 0; k < beatsPerBar; k++) {
      const t = lead + (b * beatsPerBar + k) * beat;
      if (k % 2 === 0) add(mix, t, 0.18, (x) => 0.7 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-x * 30)) * x) * Math.exp(-x * 18));
      else add(mix, t, 0.12, (x) => 0.3 * (Math.random() * 2 - 1) * Math.exp(-x * 30));
      for (const h of [0, 0.5]) add(mix, t + h * beat, 0.04, (x) => 0.08 * (Math.random() * 2 - 1) * Math.exp(-x * 90));
      add(mix, t, beat * 0.9, (x, r) => 0.22 * Math.sin(2 * Math.PI * f(36 + (pcs[0] % 12)) * x) * (1 - r * 0.5));
    }
    const t = lead + b * beatsPerBar * beat;
    for (const pc of pcs) add(mix, t, beatsPerBar * beat * 0.98, (x, r) => 0.06 * (Math.sin(2 * Math.PI * f(60 + (pc % 12)) * x) + 0.4 * Math.sin(4 * Math.PI * f(60 + (pc % 12)) * x)) * Math.min(1, x * 20) * (1 - r * 0.3));
  }
  // 멜로디(보컬 대역): 배음 있는 소리 + 비브라토
  for (const [t, d, p] of melody) {
    const t0 = lead + t * tick;
    add(voc, t0, d * tick * 0.92, (x, r) => { const ph = 2 * Math.PI * f(p) * x + (vibDepth * f(p) / 5.5) * Math.sin(2 * Math.PI * 5.5 * x) * Math.min(1, x * 3); const env = Math.min(1, x * 40) * Math.min(1, (1 - r) * 12); return 0.25 * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph)); });
  }
  for (let i = 0; i < total; i++) mix[i] += voc[i];
  return { mix, voc };
}
const NN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
async function run(name, spec, timeSig) {
  const { mix, voc } = makeSong(spec);
  await fs.mkdir('test/synth', { recursive: true });
  await fs.writeFile('test/synth/' + name + '.wav', encodeWav([mix, mix], SR));
  const r = await transcribe({ audioPath: 'test/synth/' + name + '.wav', songDir: 'test/synth', lyrics: '', bpm: spec.hint ?? spec.bpm, key: null, timeSig, modelPath: '', mlxBase: '', asrModel: '', _stems: { vL: voc, vR: voc }, _noAsr: true });
  const s = r.score;
  const tpb = spec.tpb || 4;
  // 정답과 비교 (앞쪽 여백 때문에 전체가 일정 칸만큼 밀릴 수 있음 → 가장 잘 맞는 이동량 탐색)
  const truth = spec.melody;
  let best = { hit: -1 };
  for (let off = -64; off <= 64; off++) {
    let hit = 0, pitchOnly = 0, durHit = 0;
    for (const [t, d, p] of truth) { const n = s.notes.find((x) => x.t === t + off); if (n) { pitchOnly++; if (n.p === p) { hit++; if (n.d === d) durHit++; } } }
    if (hit > best.hit) best = { off, hit, onset: pitchOnly, durHit };
  }
  const barT = s.beatsPerBar * s.tpb;
  console.log(`\n[${name}] 요청 ${spec.bpm}BPM → 측정 ${r.info.bpmMeasured} | 조 ${s.key.name} (정답 ${spec.key}) | 음표 ${s.notes.length}개 (정답 ${truth.length})`);
  console.log(`  멜로디: 시작+음높이 일치 ${best.hit}/${truth.length}, 길이까지 일치 ${best.durHit}/${truth.length}, 전체 이동 ${best.off}칸 (마디 기준 나머지 ${((best.off % barT) + barT) % barT})`);
  const chordByBar = [];
  for (let b = 0; b < spec.prog.length; b++) { const t = b * barT + best.off; const c = [...s.chords].reverse().find((x) => x.t <= t + 1); chordByBar.push(c ? c.s : '-'); }
  const okC = chordByBar.filter((c, i) => c.replace(/maj7|7/, '') === spec.prog[i]).length;
  console.log(`  코드: ${okC}/${spec.prog.length} 마디 일치 | 받아쓴 것: ${chordByBar.join(' ')} | 정답: ${spec.prog.join(' ')}`);
  console.log(`  첫박 점수 ${JSON.stringify(r.info.phaseScores)} 선택 ${r.info.downbeat}`);
  return r;
}
// 1) 4/4 G장조 100BPM
const mel1 = [];
const pat = [[0,2,67],[2,2,69],[4,4,71],[8,2,74],[10,2,71],[12,4,69], [16,3,67],[19,1,69],[20,4,71],[24,2,72],[26,2,71],[28,4,69], [32,4,64],[36,2,67],[38,2,69],[40,6,71],[46,2,69], [48,2,66],[50,2,67],[52,4,69],[56,8,67]];
for (let rep = 0; rep < 3; rep++) for (const [t, d, p] of pat) mel1.push([t + rep * 64 + 32, d, p]);
await run('g_major_100', { bpm: 100, key: 'G', prog: ['G','Em','G','D','Em','C','D','G','G','D','Em','C','D','G','G','D','Em','C','D','G'].slice(0, 14), melody: mel1, lead: 0 }, '4/4');
// 2) 4/4 A단조 84BPM, 앞에 0.37초 여백, 16분음표 리듬
const mel2 = [];
const pat2 = [[0,1,69],[1,1,72],[2,2,76],[4,3,74],[7,1,72],[8,4,69],[14,2,67], [16,2,65],[18,1,67],[19,1,69],[20,4,72],[24,6,71], [32,2,64],[34,2,69],[36,2,72],[38,2,71],[40,3,69],[43,1,67],[44,4,64], [48,4,62],[52,4,64],[56,8,57]];
for (let rep = 0; rep < 3; rep++) for (const [t, d, p] of pat2) mel2.push([t + rep * 64 + 32, d, p]);
await run('a_minor_84', { bpm: 84, key: 'Am', prog: ['Am','F','Am','F','C','G','Am','F','C','G','Am','F','C','G'], melody: mel2, lead: 0.37, vibDepth: 0.05 }, '4/4');
// 3) 3/4 F장조 120BPM (빠르기 힌트가 6% 틀린 경우)
const mel3 = [];
const pat3 = [[0,4,65],[4,4,69],[8,4,72],[12,8,74],[20,4,72],[24,4,70],[28,4,69],[32,4,67],[36,12,65]];
for (let rep = 0; rep < 4; rep++) for (const [t, d, p] of pat3) mel3.push([t + rep * 48 + 24, d, p]);
await run('f_waltz_120', { bpm: 120, hint: 113, key: 'F', beatsPerBar: 3, prog: ['F','F','Bb','C','F','Bb','C','F','Bb','C','F','Bb','C','F','Bb','C','F','F'], melody: mel3, lead: 0.1 }, '3/4');
