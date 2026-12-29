// MLX-Serve(로컬 모델 서버) 연결
import http from 'node:http';
import { MLX_BASE, loadSettings } from './config.mjs';

/** 연결이 끊겼을 때 나오는 영문 오류(ECONNREFUSED, socket hang up, fetch failed …)를 알아듣기 쉬운 말로 바꾼다 */
export function friendly(e) {
  const raw = String(e?.message || e || '');
  const code = String(e?.code || e?.cause?.code || '');
  if (/^(ECONNREFUSED|ECONNRESET|EPIPE|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)$/.test(code) || /ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|fetch failed|^aborted$|other side closed/i.test(raw))
    return '모델 서버(MLX-Serve)와 연결이 끊겼습니다. MLX-Serve가 켜져 있는지 확인하고 다시 해 주세요.';
  return raw || '알 수 없는 오류';
}

function rawRequest(method, urlStr, { headers = {}, body = null, timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => resolve({ res, req }));
    req.on('error', reject);
    if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy(new Error('응답 시간 초과')));
    if (body) req.write(body);
    req.end();
  });
}

async function readAll(res) {
  const parts = [];
  for await (const c of res) parts.push(c);
  return Buffer.concat(parts);
}

function errorFrom(status, buf) {
  let msg = buf.toString('utf8').slice(0, 400);
  try { msg = JSON.parse(buf.toString('utf8')).error?.message || msg; } catch {}
  const e = new Error(`모델 서버 오류 (${status}): ${msg}`);
  e.status = status;
  return e;
}

export async function getJSON(pathname, timeoutMs = 8000) {
  const { res } = await rawRequest('GET', MLX_BASE + pathname, { timeoutMs });
  const buf = await readAll(res);
  if (res.statusCode >= 400) throw errorFrom(res.statusCode, buf);
  return JSON.parse(buf.toString('utf8'));
}

/** 메모리가 모자랄 때 다시 해 보기 전에 기다리는 시간(ms). 모두 합쳐 2분쯤: 방금 끝난 작업이 쓰던 메모리가 풀리는 데 걸리는 시간 */
const MEM_WAITS = [0, 5000, 10000, 15000, 20000, 30000, 40000];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isMemoryError = (e) => e && [400, 500, 503].includes(e.status) && /not enough|out of memory|GPU memory|resident|evict/i.test(e.message || '');

/** 메모리가 모자랄 때: 지금 쓸 모델 말고 올라와 있는 모델을 모두 내린다 */
export async function freeMemory(keep) {
  let loaded = [];
  try { loaded = ((await getJSON('/api/ps', 5000)).models || []).map((m) => String(m.model || m.name || '').replace(/:latest$/, '')); } catch {}
  for (const id of loaded) {
    if (!id || id === keep) continue;
    try { await postOnce('/v1/unload-model', { model: id, if_idle: true }, 30000); } catch {}
  }
  await new Promise((r) => setTimeout(r, 1500));
}

async function postOnce(pathname, obj, timeoutMs = 0) {
  const body = Buffer.from(JSON.stringify(obj));
  const { res } = await rawRequest('POST', MLX_BASE + pathname, { headers: { 'content-type': 'application/json', 'content-length': body.length }, body, timeoutMs });
  const buf = await readAll(res);
  if (res.statusCode >= 400) throw errorFrom(res.statusCode, buf);
  return { buf, type: res.headers['content-type'] || '' };
}

/** 폴더에 있는 모델 묶음을 모델 서버에 올리고 그 이름을 돌려준다 (이미 올라와 있으면 바로 돌아온다) */
export async function loadModelDir(dir) {
  for (let attempt = 0; ; attempt++) {
    try {
      const { buf } = await postOnce('/v1/load-model', { model: dir }, 600000);
      return JSON.parse(buf.toString('utf8')).model?.id || dir.split('/').pop();
    } catch (e) {
      if (!isMemoryError(e)) throw e;
      // 다른 모델이 쓰이는 중이면 내릴 수 없다. 잠깐씩 더 기다리며 몇 번 다시 해 본다(모두 약 1분).
      if (attempt >= 5) throw memoryError(e);
      await freeMemory(dir.split('/').pop());
      await new Promise((r) => setTimeout(r, [0, 3000, 8000, 15000, 25000][attempt]));
    }
  }
}

/** 메모리 부족 오류를 알아듣기 쉬운 말로 바꾼다 */
export function memoryError(e) {
  const err = new Error('메모리가 모자라 모델을 올리지 못했습니다. 다른 무거운 앱을 닫거나, MLX-Serve에서 다른 모델(대화·그림·영상 등)을 쓰고 있다면 끝난 뒤(또는 MLX-Serve 메뉴에서 그 모델을 내린 뒤) 다시 해 주세요.');
  err.status = e?.status; err.cause = e;
  return err;
}

/** JSON을 보내고 응답 본문(Buffer)을 받는다. 메모리 부족이면 다른 모델을 내리고 다시 시도한다 */
export async function postForBuffer(pathname, obj, timeoutMs = 0) {
  for (let attempt = 0; ; attempt++) {
    try { return await postOnce(pathname, obj, timeoutMs); }
    catch (e) {
      if (!isMemoryError(e)) throw e;
      if (attempt >= MEM_WAITS.length) throw memoryError(e);
      await freeMemory(obj && obj.model);
      await wait(MEM_WAITS[attempt]);
    }
  }
}

/** 스트리밍(SSE) 요청. 이벤트(JSON)마다 onEvent 호출. abort()로 취소 가능 */
export function postSSE(pathname, obj, onEvent) {
  let reqRef = null, aborted = false;
  const promise = (async () => {
    const body = Buffer.from(JSON.stringify(obj));
    let res, req;
    for (let attempt = 0; ; attempt++) {
      ({ res, req } = await rawRequest('POST', MLX_BASE + pathname, { headers: { 'content-type': 'application/json', 'content-length': body.length, accept: 'text/event-stream' }, body }));
      reqRef = req;
      if (aborted) req.destroy();
      if (res.statusCode < 400) break;
      const err = errorFrom(res.statusCode, await readAll(res));
      if (!isMemoryError(err) || aborted) throw err;
      if (attempt >= MEM_WAITS.length) throw memoryError(err);
      await freeMemory(obj && obj.model);
      // 기다리는 동안 취소하면 곧바로 그만둔다
      for (let waited = 0; waited < MEM_WAITS[attempt] && !aborted; waited += 500) await wait(500);
      if (aborted) throw new Error('취소됨');
    }
    let parts = [], prevNL = false;
    const emit = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split('\n')) {
        const l = line.trim();
        if (!l.startsWith('data:')) continue;
        const payload = l.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let ev;
        try { ev = JSON.parse(payload); } catch { continue; }
        onEvent(ev);
      }
    };
    for await (const chunk of res) {
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (c === 10) {
          if (prevNL) { parts.push(chunk.subarray(start, i + 1)); emit(parts.length === 1 ? parts[0] : Buffer.concat(parts)); parts = []; start = i + 1; prevNL = false; }
          else prevNL = true;
        } else if (c !== 13) prevNL = false;
      }
      if (start < chunk.length) parts.push(chunk.subarray(start));
    }
    if (parts.length) emit(Buffer.concat(parts));
  })();
  promise.abort = () => { aborted = true; reqRef?.destroy(new Error('취소됨')); };
  return promise;
}

// ───────── 모델 고르기 ─────────
let modelCache = { at: 0, list: [] };
export async function listModels(force = false) {
  if (!force && Date.now() - modelCache.at < 15000) return modelCache.list;
  const j = await getJSON('/v1/models');
  modelCache = { at: Date.now(), list: j.data || [] };
  return modelCache.list;
}

const PREFS = {
  music: { cap: 'music', prefer: [/ace-step/i, /ace-music/i] },
  chat: { cap: 'chat', prefer: [/gemma-3-12b/i, /gemma-4/i, /gemma/i, /qwen3\.8-27b/i] },
  asr: { cap: 'transcription', prefer: [/qwen3-asr-1\.7b/i, /qwen3-asr/i] },
  ttsDesign: { cap: 'audio', prefer: [/tts.*1\.7b.*voicedesign/i, /voicedesign/i] },
  ttsClone: { cap: 'audio', prefer: [/tts.*1\.7b.*base/i, /tts.*base/i] },
  sfx: { cap: 'sound', prefer: [/stable-audio/i] },
  image: { cap: 'image', prefer: [/klein-4b/i, /klein/i, /flux/i] },
};

/** 역할별로 쓸 모델을 정한다 (설정값 우선, 없으면 설치된 것 중 자동 선택) */
export async function pickModels() {
  const settings = loadSettings();
  let list = [];
  try { list = await listModels(); } catch {}
  const out = {};
  for (const [role, pref] of Object.entries(PREFS)) {
    const fixed = settings.models[role];
    if (fixed && list.some((m) => m.id === fixed)) { out[role] = fixed; continue; }
    const cands = list.filter((m) => (m.capabilities || []).includes(pref.cap));
    let chosen = null;
    for (const re of pref.prefer) { chosen = cands.find((m) => re.test(m.id)); if (chosen) break; }
    if (!chosen && role !== 'ttsDesign' && role !== 'ttsClone') chosen = cands.sort((a, b) => (a.bytes_on_disk || 0) - (b.bytes_on_disk || 0))[0];
    out[role] = chosen ? chosen.id : null;
  }
  return out;
}

export async function health() {
  try { await getJSON('/health', 3000); return true; } catch (e) { return e.status === 503 ? true : false; }
}

export async function unloadModel(id) {
  try { await postOnce('/v1/unload-model', { model: id, if_idle: true }, 20000); } catch {}
}
