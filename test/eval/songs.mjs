// 평가에 쓰는 곡 목록: 내려받은 Suno 앨범 9곡(S01~S09) + 이 앱 보관함의 곡(L…)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const EVAL = path.join(ROOT, 'test/eval');
export const CACHE = process.env.EVAL_CACHE || path.join(EVAL, 'cache');
// 내려받은 앨범 폴더: test/eval/album 에 두거나(바로 가기도 됨) EVAL_ALBUM으로 알려 준다
const ALBUM = process.env.EVAL_ALBUM || path.join(EVAL, 'album');

export function loadSongs() {
  const out = [];
  let suno = {};
  try { suno = JSON.parse(fs.readFileSync(path.join(EVAL, 'ref/suno.json'), 'utf8')); } catch {}
  let files = [];
  try { files = fs.readdirSync(ALBUM).filter((f) => /^\d\d .*\.wav$/.test(f)); } catch {}
  for (const f of files.sort()) {
    const no = f.slice(0, 2), ref = suno[no];
    if (!ref?.clip) continue;
    const tags = ref.clip.tags || '';
    const bpm = +(/(\d{2,3})\s*BPM/i.exec(tags)?.[1] || 0) || null;
    const timeSig = /6\/8/.test(tags) ? '6/8' : /3\/4|waltz/i.test(tags) ? '3/4' : '4/4';
    const feel = /shuffle|swing/i.test(tags) ? 'swing' : 'straight';
    out.push({ id: 'S' + no, title: ref.clip.title, src: path.join(ALBUM, f), lyrics: ref.clip.prompt || '', ref: { bpm, timeSig, feel, words: ref.aligned?.aligned_words || [], lines: ref.aligned?.aligned_lyrics || [] }, given: {} });
  }
  // 보관함 곡: 만들 때 준 빠르기·조·박자가 정답이다(앱이 그렇게 만들어 달라고 한 값)
  const dir = path.join(ROOT, 'data/songs');
  let ids = [];
  try { ids = fs.readdirSync(dir); } catch {}
  for (const id of ids.sort()) {
    let m; try { m = JSON.parse(fs.readFileSync(path.join(dir, id, 'meta.json'), 'utf8')); } catch { continue; }
    if (!['song', 'upload'].includes(m.type) || m.trashed || !m.hasAudio || !(m.lyrics || '').trim()) continue;
    const p = m.params || {};
    out.push({ id: 'L' + id.slice(-6), title: m.title, src: path.join(dir, id, 'audio.wav'), vocals: path.join(dir, id, 'vocals.wav'), lyrics: m.lyrics, ref: { bpm: p.bpm || null, timeSig: p.timeSig || '4/4', feel: 'straight', key: p.key || null, words: [] }, given: { bpm: p.bpm, key: p.key, timeSig: p.timeSig } });
  }
  return out;
}
