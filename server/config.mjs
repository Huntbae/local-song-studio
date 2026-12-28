// 경로와 기본 설정
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_DIR = path.join(ROOT, 'web');
// 저장 위치
// - 폴더째로 실행할 때(개발용): 프로그램 폴더 안의 data, models
// - 설치한 앱으로 실행할 때: 앱 밖의 STUDIO_HOME(~/Library/Application Support/LocalSongStudio) 아래 data, models
//   그 안의 paths.json에 { "data": "...", "models": "..." }을 적으면 다른 폴더를 쓴다(이미 받아 둔 모델·곡을 그대로 쓸 때)
export const HOME_DIR = process.env.STUDIO_HOME || null;
let customPaths = {};
if (HOME_DIR) { try { customPaths = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'paths.json'), 'utf8')); } catch {} }
export const DATA_DIR = process.env.STUDIO_DATA || customPaths.data || path.join(HOME_DIR || ROOT, 'data');
export const MODELS_DIR = process.env.STUDIO_MODELS || customPaths.models || path.join(HOME_DIR || ROOT, 'models');
export const SONGS_DIR = path.join(DATA_DIR, 'songs');
export const SEP_MODEL = path.join(MODELS_DIR, 'Kim_Vocal_2.onnx');
export const ALIGN_MODEL = path.join(MODELS_DIR, 'mms_fa.onnx'); // 가사 강제 정렬(없으면 받아쓰기 시각으로 맞춤)
export const COVER_MODEL_DIR = path.join(MODELS_DIR, 'ACE-Step-1.5-XL-Turbo-cover-4bit'); // 악보 → 곡(안내 음원을 따라 만들기)에 쓰는 모델 묶음
export const PITCH_MODEL = path.join(MODELS_DIR, 'rmvpe.onnx'); // 노래 음높이 추적(없으면 기본 방식 사용)
export const PORT = +(process.env.PORT || 4170);
export const MLX_BASE = process.env.MLX_BASE || 'http://127.0.0.1:11234';

fs.mkdirSync(SONGS_DIR, { recursive: true });
fs.mkdirSync(MODELS_DIR, { recursive: true });

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const DEFAULTS = {
  models: { music: '', chat: '', asr: '', ttsDesign: '', ttsClone: '', sfx: '', image: '' },
  workspaces: ['내 작업공간'],
  translateStyle: true,
};
export function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return { ...DEFAULTS, ...s, models: { ...DEFAULTS.models, ...(s.models || {}) } };
  } catch { return JSON.parse(JSON.stringify(DEFAULTS)); }
}
export function saveSettings(s) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2));
}

/** ffmpeg 위치 찾기 (없어도 핵심 기능은 동작) */
export function findFfmpeg() {
  const cands = [
    process.env.FFMPEG,
    ...(process.env.PATH || '').split(':').map((p) => path.join(p, 'ffmpeg')),
    '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg',
    path.join(os.homedir(), '.aside/runtime/home/.local/bin/ffmpeg'),
    '/Users/' + os.userInfo().username + '/.aside/runtime/home/.local/bin/ffmpeg',
  ].filter(Boolean);
  for (const c of cands) {
    try { fs.accessSync(c, fs.constants.X_OK); return c; } catch {}
  }
  return null;
}
