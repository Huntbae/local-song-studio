// 처음 준비: 필요한 모델이 있는지 살피고, 없으면 내려받는다.
// - 악보용 모델(보컬 분리·음높이·가사 맞춤·악보로 곡 만들기): 이 프로그램이 Hugging Face에서 직접 받는다(이어받기 가능).
// - 작곡·작사·받아쓰기 모델: 모델 서버(MLX-Serve)가 받도록 시킨다.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODELS_DIR, DATA_DIR, HOME_DIR, MLX_BASE, findFfmpeg } from './config.mjs';
import * as mlx from './mlx.mjs';

const MANIFEST = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'models.json'), 'utf8'));
export const MLX_DOWNLOAD_URL = 'https://github.com/ddalcu/mlx-serve/releases/latest/download/MLX-Serve.dmg';
export const MLX_HOME_URL = 'https://github.com/ddalcu/mlx-serve';
const MLX_APP_PATHS = ['/Applications/MLX-Serve.app', path.join(os.homedir(), 'Applications/MLX-Serve.app')];

/** 진행 상황: 키(local:<id> 또는 mlx:<id>) → { state, done, total, file, error } */
const progress = new Map();
let queue = Promise.resolve();
let aborter = null;

const sizeOf = (p) => { try { return fs.statSync(p).size; } catch { return -1; } };
const fileOk = (f) => sizeOf(path.join(MODELS_DIR, f.path)) === f.size;

function localStatus(g) {
  const total = g.files.reduce((a, f) => a + f.size, 0);
  let have = 0;
  for (const f of g.files) {
    if (fileOk(f)) have += f.size;
    else { const part = sizeOf(path.join(MODELS_DIR, f.path) + '.part'); if (part > 0) have += Math.min(part, f.size); }
  }
  const ready = g.files.every(fileOk);
  const p = progress.get('local:' + g.id);
  return { id: g.id, name: g.name, use: g.use, required: g.required, source: g.source, license: g.license, total, have, ready,
    state: ready ? 'ready' : p?.state || (have ? 'partial' : 'missing'), error: p?.error || null, file: p?.file || null, speed: p?.speed || 0 };
}

async function freeBytes(dir) {
  try { const s = await fsp.statfs(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}

export async function status() {
  const running = await mlx.health();
  let list = [], picked = {}, version = null;
  if (running) {
    try { list = await mlx.listModels(true); } catch {}
    try { picked = await mlx.pickModels(); } catch {}
    try { version = (await mlx.getJSON('/api/version', 3000)).version || null; } catch {}
  }
  const installed = running || MLX_APP_PATHS.some((p) => fs.existsSync(p));
  const local = MANIFEST.local.map(localStatus);
  const remote = MANIFEST.mlx.map((m) => {
    const has = list.some((x) => x.id === m.id);
    const other = !has && picked[m.role] ? picked[m.role] : null; // 같은 일을 하는 다른 모델이 이미 있음
    const p = progress.get('mlx:' + m.id);
    return { id: m.id, role: m.role, name: m.name, use: m.use, required: m.required, total: m.size, ready: has || !!other, using: has ? m.id : other,
      state: has || other ? 'ready' : p?.state || 'missing', done: p?.done || 0, pullTotal: p?.total || 0, error: p?.error || null };
  });
  const missingLocal = local.filter((x) => x.required && !x.ready);
  const missingRemote = remote.filter((x) => x.required && !x.ready);
  return {
    ready: running && !missingLocal.length && !missingRemote.length,
    mlx: { installed, running, version, downloadUrl: MLX_DOWNLOAD_URL, homeUrl: MLX_HOME_URL },
    local, remote,
    busy: [...progress.values()].some((p) => p.state === 'downloading' || p.state === 'verifying' || p.state === 'waiting'),
    paths: { data: DATA_DIR, models: MODELS_DIR, home: HOME_DIR, installedApp: !!HOME_DIR },
    disk: { free: await freeBytes(MODELS_DIR), needLocal: missingLocal.reduce((a, x) => a + x.total - x.have, 0), needRemote: missingRemote.reduce((a, x) => a + x.total, 0) },
    ffmpeg: !!findFfmpeg(),
    system: { arch: process.arch, platform: process.platform, mem: os.totalmem(), node: process.version },
  };
}

async function sha256Of(file) {
  const h = crypto.createHash('sha256');
  for await (const c of fs.createReadStream(file, { highWaterMark: 4 << 20 })) h.update(c);
  return h.digest('hex');
}

/** 파일 하나 받기(이어받기). 끝나면 크기와 검사값을 확인한다. */
async function downloadFile(f, prog, signal, base) {
  const dst = path.join(MODELS_DIR, f.path), part = dst + '.part';
  if (fileOk(f)) return;
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  let have = sizeOf(part);
  if (have < 0) have = 0;
  if (have > f.size) { await fsp.rm(part, { force: true }); have = 0; }
  prog.file = path.basename(f.path);
  if (have < f.size) {
    let res = await fetch(f.url, { headers: have ? { range: `bytes=${have}-` } : {}, signal, redirect: 'follow' });
    if (res.status === 416 || (have && res.status === 200)) { // 이어받기를 받아 주지 않으면 처음부터
      await fsp.rm(part, { force: true }); have = 0;
      if (res.status === 416) res = await fetch(f.url, { signal, redirect: 'follow' });
    }
    if (!res.ok) throw new Error(`내려받기 실패 (${res.status}) ${path.basename(f.path)}`);
    const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
    let got = have, t0 = Date.now(), g0 = got;
    try {
      for await (const chunk of res.body) {
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        got += chunk.length;
        prog.done = base + got;
        const dt = Date.now() - t0;
        if (dt > 1500) { prog.speed = Math.round(((got - g0) * 1000) / dt); t0 = Date.now(); g0 = got; }
      }
    } finally { await new Promise((r) => out.end(r)); }
  }
  if (sizeOf(part) !== f.size) throw new Error(`받은 크기가 다릅니다: ${path.basename(f.path)} (다시 누르면 이어서 받습니다)`);
  if (f.sha256) {
    prog.state = 'verifying';
    if ((await sha256Of(part)) !== f.sha256) { await fsp.rm(part, { force: true }); throw new Error(`파일이 손상되었습니다: ${path.basename(f.path)} (다시 받아 주세요)`); }
    prog.state = 'downloading';
  }
  await fsp.rename(part, dst);
}

async function runLocal(g) {
  const key = 'local:' + g.id, prog = progress.get(key);
  if (prog.state === 'cancelled') return;
  aborter = new AbortController();
  prog.state = 'downloading'; prog.error = null;
  try {
    let base = 0;
    for (const f of g.files) { await downloadFile(f, prog, aborter.signal, base); base += f.size; prog.done = base; }
    prog.state = 'done';
  } catch (e) {
    if (aborter.signal.aborted) prog.state = 'cancelled';
    else { prog.state = 'error'; prog.error = e?.message || String(e); }
  }
}

/** 모델 서버에게 모델을 받으라고 시킨다 (Ollama 방식 /api/pull, 한 줄에 하나씩 진행 상황이 온다) */
function pullOnServer(id, prog, signal) {
  return new Promise((resolve, reject) => {
    const u = new URL(MLX_BASE + '/api/pull');
    const body = Buffer.from(JSON.stringify({ model: id, stream: true }));
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length } }, (res) => {
      let buf = '', last = null, err = null;
      res.setEncoding('utf8');
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          try {
            const j = JSON.parse(line.replace(/^data:\s*/, ''));
            last = j;
            if (j.error) err = typeof j.error === 'string' ? j.error : j.error.message || JSON.stringify(j.error);
            if (j.total) { prog.total = j.total; prog.done = j.completed || 0; }
            if (j.status) prog.file = String(j.status).slice(0, 80);
          } catch {}
        }
      });
      res.on('end', () => {
        try { const j = JSON.parse(buf.trim()); last = j; if (j.error) err = typeof j.error === 'string' ? j.error : j.error.message; } catch {}
        if (err || res.statusCode >= 400) reject(new Error(err || `모델 서버 오류 (${res.statusCode})`));
        else resolve(last);
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    signal?.addEventListener('abort', () => req.destroy(new Error('취소됨')));
    req.write(body); req.end();
  });
}

async function runRemote(m) {
  const key = 'mlx:' + m.id, prog = progress.get(key);
  if (prog.state === 'cancelled') return;
  aborter = new AbortController();
  prog.state = 'downloading'; prog.error = null;
  try {
    if (!(await mlx.health())) throw new Error('모델 서버(MLX-Serve)가 꺼져 있습니다. 먼저 켜 주세요.');
    await pullOnServer(m.id, prog, aborter.signal);
    const list = await mlx.listModels(true);
    if (!list.some((x) => x.id === m.id)) throw new Error('받기가 끝났지만 모델 서버 목록에 보이지 않습니다. MLX-Serve 앱에서 받아 주세요: ' + m.id);
    prog.state = 'done';
  } catch (e) {
    if (aborter.signal.aborted) prog.state = 'cancelled';
    else { prog.state = 'error'; prog.error = e?.message || String(e); }
  }
}

/** 받기 시작. ids가 없으면 필수 가운데 빠진 것 전부 */
export function start({ local, remote } = {}) {
  const started = [];
  for (const g of MANIFEST.local) {
    if (local ? !local.includes(g.id) : !g.required) continue;
    if (g.files.every(fileOk)) continue;
    const key = 'local:' + g.id, cur = progress.get(key);
    if (cur && ['waiting', 'downloading', 'verifying'].includes(cur.state)) continue;
    progress.set(key, { state: 'waiting', done: 0, total: g.files.reduce((a, f) => a + f.size, 0), file: null, error: null, speed: 0 });
    queue = queue.then(() => runLocal(g));
    started.push(key);
  }
  for (const m of MANIFEST.mlx) {
    if (remote ? !remote.includes(m.id) : false) continue;
    if (!remote) continue;
    const key = 'mlx:' + m.id, cur = progress.get(key);
    if (cur && ['waiting', 'downloading'].includes(cur.state)) continue;
    progress.set(key, { state: 'waiting', done: 0, total: 0, file: null, error: null });
    queue = queue.then(() => runRemote(m));
    started.push(key);
  }
  return started;
}

export function cancel() {
  for (const p of progress.values()) if (['waiting', 'downloading', 'verifying'].includes(p.state)) p.state = 'cancelled';
  aborter?.abort();
}

/** 맥에서 앱·폴더·주소 열기 */
export function open(what) {
  const run = (args) => new Promise((resolve) => execFile('/usr/bin/open', args, (e) => resolve(!e)));
  if (what === 'mlx') return run(['-a', 'MLX-Serve']);
  if (what === 'mlx-download') return run([MLX_DOWNLOAD_URL]);
  if (what === 'mlx-home') return run([MLX_HOME_URL]);
  if (what === 'models') return run([MODELS_DIR]);
  if (what === 'data') return run([DATA_DIR]);
  return Promise.resolve(false);
}
