// 가사 정렬만 빠르게 잰다(저장해 둔 음향 확률과 음높이를 쓴다).
// 기준: Suno가 준 시각. 그 가운데 받아쓰기와도 맞는 곳을 '믿을 만한 기준'으로 따로 센다.
//   node test/eval/al.mjs [--v] [--opt='{…}'] [곡 id …]
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { loadSongs, CACHE } from './songs.mjs';
import { alignLyricsAudio } from '../../server/dsp/align.mjs';
import { unitTimes } from '../../server/dsp/lyricsync.mjs';
import { parseLyrics } from '../../server/dsp/lyrics.mjs';
import { buildRefs } from './metrics.mjs';
const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith('--')), verbose = args.includes('--v');
const opt = JSON.parse((args.find((a) => a.startsWith('--opt=')) || '--opt={}').slice(6));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const tot = { n: 0, miss: 0, w30: 0, w50: 0, tn: 0, tmiss: 0, t15: 0, t30: 0, t50: 0, abs: 0, absN: 0, lines: 0, lineOk: 0, score: 0, songs: 0 };
for (const s of loadSongs()) {
  if (only.length && !only.some((o) => s.id.startsWith(o))) continue;
  
  const dir = path.join(CACHE, s.id);
  if (!fsSync.existsSync(path.join(dir, 'emis.bin'))) continue;
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'f0.json'), 'utf8'));
  const rd = async (f) => { const b = await fs.readFile(path.join(dir, f)); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
  const track = { hopSec: meta.hopSec, midi: await rd('f0.bin'), conf: await rd('conf.bin'), rms: await rd('rms.bin') };
  const logp = await rd('emis.bin');
  let words = null; try { words = JSON.parse(await fs.readFile(path.join(dir, 'asr.json'), 'utf8')).words; } catch {}
  const units = parseLyrics(s.lyrics);
  const t0 = Date.now();
  const fa = await alignLyricsAudio(null, units, null, { track, emis: { logp, T: logp.length / 31 }, anchorTimes: words && !args.includes('--noasr') ? unitTimes(units, words).times : null, ...opt });
  const ms = Date.now() - t0;
  const { refs } = buildRefs(s.lyrics, s.ref.lines, words ? unitTimes(units, words).times : null);
  const tOf = (ui) => { const tm = fa.times[ui]; return tm.t == null ? null : (tm.start ?? tm.t); };
  const dts = []; for (const r of refs) { const t = tOf(r.ui); if (t != null) dts.push(t - r.start); }
  const bias = med(dts);
  const c = { n: 0, miss: 0, w30: 0, w50: 0, tn: 0, tmiss: 0, t15: 0, t30: 0, t50: 0, abs: 0, absN: 0, lines: 0, lineOk: 0, score: 0, songs: 0 }; const bad = [];
  for (const r of refs) {
    const t = tOf(r.ui), d = t == null ? null : Math.abs(t - r.start - bias);
    c.n++; if (d == null) c.miss++; else { if (d <= 0.3) c.w30++; if (d <= 0.5) c.w50++; }
    if (r.trust) {
      c.tn++; if (d == null) c.tmiss++; else { if (d <= 0.15) c.t15++; if (d <= 0.3) c.t30++; if (d <= 0.5) c.t50++; if (d <= 0.5) { c.abs += d; c.absN++; } }
      if (d == null || d > 0.5) bad.push(`  줄${r.line} '${units[r.ui].s}'(${r.ui}) 우리 ${t == null ? '빠짐' : t.toFixed(2)} · Suno ${r.start.toFixed(2)} · 받아쓰기 ${r.asr?.toFixed(2)}`);
    }
  }
  // 줄: 그 줄의 믿을 만한 기준이 모두 0.5초 안이면 맞은 줄
  const byLine = new Map(); for (const r of refs) if (r.trust) { const t = tOf(r.ui); const okk = t != null && Math.abs(t - r.start - bias) <= 0.5; byLine.set(r.line, (byLine.get(r.line) ?? true) && okk); }
  c.lines = byLine.size; c.lineOk = [...byLine.values()].filter(Boolean).length;
  c.score = fa.meanScore; c.songs = 1;
  for (const k in tot) tot[k] += c[k];
  const skipped = fa.times.filter((x) => x.skipped).length;
  if (!c.n) { console.log(`${s.id} ${ms}ms | 기준 없음 | 건너뛴 음절 ${skipped}/${units.length} | 점수 ${fa.meanScore.toFixed(2)}`); } else console.log(`${s.id} ${ms}ms | 믿을 만한 기준 ${c.tn}/${c.n}: 빠짐 ${c.tmiss} · 0.3초 ${(100 * c.t30 / c.tn).toFixed(1)}% · 0.5초 ${(100 * c.t50 / c.tn).toFixed(1)}% | 줄 ${c.lineOk}/${c.lines} | 전체 기준: 빠짐 ${c.miss} · 0.5초 ${(100 * c.w50 / c.n).toFixed(1)}% | 건너뛴 음절 ${skipped}/${units.length} | 치우침 ${(bias * 1000).toFixed(0)}ms | 점수 ${fa.meanScore.toFixed(2)}`);
  if (verbose) for (const b of bad.slice(0, 40)) console.log(b);
  for (const u of fa.unsung || []) console.log(`  부르지 않은 줄로 봄: 줄${u.line} ${u.t0.toFixed(1)}~${u.t1.toFixed(1)} 점수 ${u.score} 음절당 ${u.rate}초 노래 ${u.voiced} 받아쓰기 ${u.heard} | ${units.filter((x) => x.line === u.line).map((x) => x.s).join('')}`);
}
const p = (a, b) => (100 * a / b).toFixed(2) + '%';
console.log(`합계 | 믿을 만한 기준 ${tot.tn}/${tot.n}: 빠짐 ${tot.tmiss} · 0.15초 ${p(tot.t15, tot.tn)} · 0.3초 ${p(tot.t30, tot.tn)} · 0.5초 ${p(tot.t50, tot.tn)} · 평균 어긋남 ${(1000 * tot.abs / tot.absN).toFixed(0)}ms | 정렬 점수 ${(tot.score / tot.songs).toFixed(3)} | 줄 ${tot.lineOk}/${tot.lines} = ${p(tot.lineOk, tot.lines)} | 전체 기준 ${tot.n}: 빠짐 ${tot.miss} · 0.3초 ${p(tot.w30, tot.n)} · 0.5초 ${p(tot.w50, tot.n)}`);
