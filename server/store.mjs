// 곡 저장소 (data/songs/<id>/meta.json 등)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SONGS_DIR } from './config.mjs';

const songs = new Map();
const listeners = new Set();

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(type, payload) { for (const fn of listeners) { try { fn(type, payload); } catch {} } }

export function songDir(id) { return path.join(SONGS_DIR, id); }

/**
 * 파일을 통째로 바꿔 쓴다: 임시 파일에 다 쓴 뒤 이름을 바꾼다.
 * 쓰는 도중 꺼지거나 두 저장이 겹쳐도 반쯤 쓰인(깨진) 파일이 남지 않는다. 같은 파일의 저장은 차례대로 한다.
 */
const writing = new Map();
let tmpSeq = 0;
function writeAtomic(file, data) {
  const prev = writing.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
    try { await fsp.writeFile(tmp, data); await fsp.rename(tmp, file); }
    catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  });
  writing.set(file, next);
  next.catch(() => {}).finally(() => { if (writing.get(file) === next) writing.delete(file); });
  return next;
}

export function loadAll() {
  for (const name of fs.readdirSync(SONGS_DIR)) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(SONGS_DIR, name, 'meta.json'), 'utf8'));
      // 서버가 꺼지면서 끊긴 작업 표시
      if (!meta || typeof meta !== 'object') continue;
      if (['queued', 'generating'].includes(meta.status)) { meta.status = 'error'; meta.error = '작업 도중 서버가 종료되었습니다.'; }
      if (meta.scoreStatus === 'working' || meta.scoreStatus === 'queued') meta.scoreStatus = meta.hasScore ? 'ready' : 'none';
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
      meta.id = name; // 곡 번호는 폴더 이름을 따른다 (정보 파일이 잘못돼 있어도 제 폴더를 가리키도록)
      delete meta.progress; delete meta.scoreProgress; delete meta.coverStatus; // 끊긴 작업의 "하는 중" 표시를 지운다
      songs.set(meta.id, meta);
    } catch {}
  }
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function list() {
  return [...songs.values()].sort((a, b) => b.createdAt - a.createdAt);
}
export function get(id) { return songs.get(id); }

export async function create(meta) {
  await fsp.mkdir(songDir(meta.id), { recursive: true });
  songs.set(meta.id, meta);
  await save(meta.id);
  emit('song', meta);
  return meta;
}

export async function save(id) {
  const meta = songs.get(id);
  if (!meta) return;
  const { progress, scoreProgress, ...persist } = meta;
  await writeAtomic(path.join(songDir(id), 'meta.json'), JSON.stringify(persist, null, 1));
}

/** 변경 후 저장하고 화면에 알린다. persist=false면 화면 알림만(진행률용) */
export async function update(id, patch, persist = true) {
  const meta = songs.get(id);
  if (!meta) return null;
  Object.assign(meta, patch);
  if (persist) await save(id);
  emit('song', meta);
  return meta;
}

export async function remove(id) {
  songs.delete(id);
  await fsp.rm(songDir(id), { recursive: true, force: true });
  emit('removed', { id });
}

export async function readScore(id) {
  try { return JSON.parse(await fsp.readFile(path.join(songDir(id), 'score.json'), 'utf8')); } catch { return null; }
}
export async function writeScore(id, score, alsoAuto = false) {
  const s = JSON.stringify(score);
  await writeAtomic(path.join(songDir(id), 'score.json'), s);
  if (alsoAuto) await writeAtomic(path.join(songDir(id), 'score.auto.json'), s);
}
export async function readAutoScore(id) {
  try { return JSON.parse(await fsp.readFile(path.join(songDir(id), 'score.auto.json'), 'utf8')); } catch { return null; }
}
