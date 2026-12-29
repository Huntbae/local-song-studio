// 송작가 서버 (추가 설치 없이 Node만으로 동작)
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PORT, WEB_DIR, DATA_DIR, SEP_MODEL, PITCH_MODEL, loadSettings, saveSettings, findFfmpeg } from './config.mjs';
import { verifyScore, loadTrack } from './verify.mjs';
import { composeScore } from './compose.mjs';
import { scoreSeconds, guideWav } from './follow.mjs';
import { cleanArrange, withIntroOutro, arrange, arrangementMidi } from '../web/arrange.js';
import { normalize, sanitize } from '../web/score-core.js';
import { parseKeyName } from './dsp/beat.mjs';
import * as store from './store.mjs';
import * as mlx from './mlx.mjs';
import * as jobs from './jobs.mjs';
import * as setup from './setup.mjs';
import { decodeWav, encodeWav, resample, toMono } from './dsp/wav.mjs';

const FFMPEG = findFfmpeg();
const VOICES_DIR = path.join(DATA_DIR, 'voices');
fs.mkdirSync(VOICES_DIR, { recursive: true });
store.loadAll();

// ───────── 공통 도구 ─────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function sendJSON(res, obj, status = 200) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' });
  res.end(body);
}
function fail(res, status, message) { sendJSON(res, { error: message }, status); }

async function readBody(req, limit = 600 * 1024 * 1024) {
  const parts = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('파일이 너무 큽니다'); parts.push(c); }
  return Buffer.concat(parts);
}
/** 잘못된 요청(보낸 쪽 잘못)을 알리는 오류. 주소 처리 끝에서 이 상태 번호로 답한다 */
function bad(message, status = 400) { const e = new Error(message); e.status = status; return e; }

/** 요청 본문을 JSON으로 읽는다. 항상 객체를 돌려준다(빈 본문·배열·단순 값은 빈 객체로 본다) */
async function readJSON(req) {
  const buf = await readBody(req, 50 * 1024 * 1024);
  if (!buf.length) return {};
  let v;
  try { v = JSON.parse(buf.toString('utf8')); } catch { throw bad('요청 내용을 읽을 수 없습니다(형식 오류).'); }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

// ───────── 들어온 값 다듬기 ─────────
/** 글자 값: 글이나 숫자가 아니면 빈 글. 줄바꿈을 살릴지(multiline) 고를 수 있다 */
function str(v, max, multiline = false) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  let s = String(v).replace(/\r\n?/g, '\n');
  s = multiline ? s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : s.replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return s.trim().slice(0, max);
}
const flag = (v) => v === true || v === 1 || v === 'true' || v === '1';
const TIME_SIGS = ['4/4', '3/4', '6/8', '2/4'];
/** 조 이름을 'C major' 꼴로 맞춘다. 알아볼 수 없으면 null */
function cleanKey(v) {
  if (typeof v !== 'string' || !/^\s*[A-Ga-g]\s*[#b♯♭]?\s*(major|minor|maj|min|m)?\s*$/i.test(v)) return null;
  const k = parseKeyName(v);
  if (!k) return null;
  const flat = [5, 10, 3, 8, 1].includes(k.mode === 'minor' ? (k.tonic + 3) % 12 : k.tonic);
  const name = (flat ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])[k.tonic];
  return `${name} ${k.mode}`;
}
const cleanVocal = (v) => (['auto', 'male', 'female'].includes(v) ? v : 'auto');
const cleanTitle = (v) => str(v, 200);
function cleanWorkspace(v) { return str(v, 60) || loadSettings().workspaces[0] || '내 작업공간'; }
function cleanSeed(v) { const n = num(v, 0, 2 ** 31 - 1); return n === null ? null : Math.floor(n); }

function sendFile(req, res, file, { download } = {}) {
  let st;
  try { st = fs.statSync(file); } catch { return fail(res, 404, '파일이 없습니다'); }
  if (!st.isFile()) return fail(res, 404, '파일이 없습니다');
  // 읽다가 오류가 나도(파일이 그새 지워짐 등) 서버가 죽지 않도록 한다
  const pipe = (stream) => { stream.on('error', () => { if (!res.headersSent) fail(res, 404, '파일이 없습니다'); else res.destroy(); }); stream.pipe(res); };
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  if (download) headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download)}`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? +range[1] : st.size - +range[2];
    let end = range[1] && range[2] ? +range[2] : st.size - 1;
    if (start < 0) start = 0;
    if (end >= st.size) end = st.size - 1;
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return pipe(fs.createReadStream(file, { start, end }));
  }
  res.writeHead(200, { ...headers, 'content-length': st.size });
  if (req.method === 'HEAD') return res.end();
  pipe(fs.createReadStream(file));
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!FFMPEG) return reject(new Error('ffmpeg가 없어 이 기능을 쓸 수 없습니다. (WAV 파일은 그대로 쓸 수 있습니다)'));
    execFile(FFMPEG, ['-nostdin', '-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 24, timeout: 15 * 60 * 1000 }, (err, so, se) => (err ? reject(new Error('ffmpeg 오류: ' + (se || err.message).slice(0, 300))) : resolve()));
  });
}

// ───────── 생성 조건 자동 결정 ─────────
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function autoBpm(style) {
  const s = (style || '').toLowerCase();
  const m = /(\d{2,3})\s*(?:-|~|to)?\s*(\d{2,3})?\s*bpm/.exec(s);
  if (m) { const a = +m[1], b = m[2] ? +m[2] : a; const v = Math.round((a + b) / 2); if (v >= 40 && v <= 220) return v; }
  const table = [
    [/drum and bass|dnb|드럼앤베이스/, [168, 176]], [/punk|펑크록|metal|메탈/, [150, 170]], [/edm|house|하우스|techno|테크노|dance|댄스|disco|디스코|k-?pop/, [116, 128]],
    [/trot|트로트|rockabilly|swing|스윙/, [120, 140]], [/rock|록|락/, [112, 132]], [/funk|펑크|synth ?pop|신스팝|city ?pop|시티팝/, [100, 116]],
    [/hip ?hop|힙합|trap|트랩|boom bap/, [84, 96]], [/r&b|알앤비|soul|소울|lo-?fi|로파이|chill/, [76, 92]],
    [/ballad|발라드|lullaby|자장가|ambient|앰비언트|sad|슬픈|piano|피아노/, [66, 80]], [/folk|포크|acoustic|어쿠스틱|country|컨트리/, [84, 104]],
    [/waltz|왈츠/, [90, 108]], [/jazz|재즈|bossa|보사/, [96, 126]],
  ];
  for (const [re, [a, b]] of table) if (re.test(s)) return rnd(a, b);
  return rnd(84, 118);
}
function autoKey(style) {
  const s = style || '';
  const m = /\b([A-G](?:#|b)?)\s*(major|minor|maj|min)\b/i.exec(s);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${/min/i.test(m[2]) ? 'minor' : 'major'}`;
  const minor = /minor|단조|sad|슬픈|dark|어두운|melanchol|쓸쓸|우울|이별/i.test(s);
  return minor ? pick(['A minor', 'E minor', 'D minor', 'B minor', 'C minor', 'G minor', 'F# minor']) : pick(['C major', 'G major', 'D major', 'F major', 'A major', 'E major', 'Bb major', 'Eb major']);
}
function autoTimeSig(style) {
  const s = (style || '').toLowerCase();
  if (/\b6\/8\b|\b12\/8\b/.test(s)) return '6/8';
  if (/\b3\/4\b|waltz|왈츠/.test(s)) return '3/4';
  return '4/4';
}
function autoDuration(lyrics, bpm, timeSig, instrumental) {
  if (instrumental) return 90;
  const lines = String(lyrics || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^\[.*\]$/.test(l));
  const sections = (String(lyrics || '').match(/^\s*\[.*\]\s*$/gm) || []).length;
  const beatsPerLine = timeSig === '4/4' ? 8 : 6;
  const est = 14 + lines.length * beatsPerLine * (60 / bpm) * 1.08 + sections * 2.5;
  return Math.round(Math.max(30, Math.min(300, est)));
}
const num = (v, lo, hi) => { if ((typeof v !== 'number' && typeof v !== 'string') || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

// ───────── 실시간 알림(SSE) ─────────
const clients = new Set();
store.onChange((type, payload) => {
  const line = `data: ${JSON.stringify({ type, payload })}\n\n`;
  for (const res of clients) res.write(line);
});
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000).unref();

// ───────── 가사 쓰기(스트리밍) ─────────
const LANG_NAME = { ko: '한국어', en: '영어(English)', ja: '일본어', zh: '중국어', es: '스페인어' };
function lyricSystemPrompt(language) {
  return `당신은 히트곡을 쓰는 전문 작사가입니다. 사용자의 요청에 맞는 노래를 기획하고 가사를 씁니다.

반드시 아래 형식 그대로만 출력합니다. 인사, 설명, 마크다운 기호(#, *, \`)는 쓰지 않습니다.

제목: (노래 제목 한 줄)
스타일: (영어 음악 스타일 태그 6~9개를 쉼표로 구분. 장르, 분위기, 주요 악기, 보컬 종류, 빠르기(예: 92 bpm), 조(예: A minor)를 포함)
가사:
[Verse 1]
(가사)

[Chorus]
(가사)

규칙:
- 구성 표시는 [Intro], [Verse 1], [Pre-Chorus], [Chorus], [Verse 2], [Bridge], [Outro] 처럼 대괄호와 영어로만 씁니다.
- 한 줄은 노래하기 좋게 짧게 쓰고, 한 구성은 4줄 안팎으로 씁니다.
- 후렴([Chorus])은 기억에 남도록 핵심 구절을 반복합니다.
- 가사는 ${LANG_NAME[language] || language || '한국어'}로 씁니다.
- 구체적인 장면과 감각적인 표현을 쓰고, 뻔한 상투어는 피합니다.`;
}

async function handleLyrics(req, res) {
  const body = await readJSON(req);
  const models = await mlx.pickModels();
  if (!models.chat) return fail(res, 503, '작사에 쓸 언어 모델을 찾지 못했습니다. MLX-Serve를 확인해 주세요.');
  let user;
  if (body.mode === 'rewrite' && body.current) {
    user = `아래 가사를 요청에 맞게 고쳐 써 주세요. 형식(제목/스타일/가사)은 그대로 지킵니다.\n\n요청: ${body.prompt || '더 자연스럽고 노래하기 좋게 다듬기'}\n\n현재 스타일: ${body.style || '(없음)'}\n\n현재 가사:\n${body.current}`;
  } else {
    user = `노래 요청: ${body.prompt || '자유 주제'}${body.style ? `\n원하는 스타일: ${body.style}` : ''}`;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const run = mlx.postSSE('/v1/chat/completions', {
    model: models.chat, stream: true, temperature: 0.9, top_p: 0.95, max_tokens: 1400, enable_thinking: false,
    messages: [{ role: 'system', content: lyricSystemPrompt(body.language || 'ko') }, { role: 'user', content: user }],
  }, (ev) => {
    const t = ev.choices?.[0]?.delta?.content;
    if (t) res.write(t);
  });
  req.on('close', () => { if (!res.writableEnded) run.abort(); });
  try { await run; } catch (e) { if (!res.writableEnded && !res.destroyed) res.write(`\n[오류] ${mlx.friendly(e)}`); }
  res.end();
}

// ───────── 음성(TTS) ─────────
function splitSentences(text) {
  const raw = String(text).replace(/\r/g, '').split(/(?<=[.!?。！？…])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const s of raw) {
    if (out.length && (out[out.length - 1] + ' ' + s).length <= 110) out[out.length - 1] += ' ' + s;
    else out.push(s);
  }
  return out;
}
async function synthSpeech(models, song) {
  const p = song.params;
  const chunks = splitSentences(song.lyrics);
  if (!chunks.length) throw new Error('읽을 글이 없습니다.');
  let ref = null;
  if (p.mode === 'clone') {
    if (!models.ttsClone) throw new Error('목소리 복제 모델(Qwen3-TTS Base)을 찾지 못했습니다.');
    const vname = voiceName(p.voice);
    let wav;
    try { if (!vname) throw new Error('no voice'); wav = await fsp.readFile(path.join(VOICES_DIR, vname + '.wav')); }
    catch { throw new Error('등록된 목소리를 찾지 못했습니다. 목소리를 다시 등록해 주세요.'); }
    let refText = '';
    try { refText = (await fsp.readFile(path.join(VOICES_DIR, vname + '.txt'), 'utf8')).trim(); } catch {}
    ref = { ref_audio: wav.toString('base64'), ...(refText ? { ref_text: refText } : {}) };
  } else if (!models.ttsDesign) throw new Error('목소리 디자인 모델(Qwen3-TTS VoiceDesign)을 찾지 못했습니다.');
  const pcm = [];
  let sr = 24000;
  for (let i = 0; i < chunks.length; i++) {
    await store.update(song.id, { progress: { ratio: 0.05 + (0.9 * i) / chunks.length, label: `읽는 중 (${i + 1}/${chunks.length})` } }, false);
    const body = ref
      ? { model: models.ttsClone, input: chunks[i], ...ref, seed: p.seed }
      : { model: models.ttsDesign, input: chunks[i], instructions: p.instructions || '차분하고 또렷한 목소리', seed: p.seed };
    const { buf } = await mlx.postForBuffer('/v1/audio/speech', body, 0);
    const w = decodeWav(buf);
    sr = w.sampleRate;
    pcm.push(w.channels[0], new Float32Array(Math.round(sr * 0.28)));
  }
  const total = pcm.reduce((s, a) => s + a.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const a of pcm) { all.set(a, o); o += a.length; }
  return encodeWav([all], sr);
}

// ───────── 파일 준비(반주·MP3) ─────────
async function ensureInst(id) {
  const dir = store.songDir(id);
  const out = path.join(dir, 'inst.wav');
  try { const a = await fsp.stat(out), b = await fsp.stat(path.join(dir, 'vocals.wav')); if (a.mtimeMs >= b.mtimeMs) return out; } catch {}
  const mix = decodeWav(await fsp.readFile(path.join(dir, 'audio.wav')));
  const voc = decodeWav(await fsp.readFile(path.join(dir, 'vocals.wav')));
  const L = resample(mix.channels[0], mix.sampleRate, 44100), R = mix.channels[1] ? resample(mix.channels[1], mix.sampleRate, 44100) : L;
  const n = Math.min(L.length, voc.channels[0].length);
  const oL = new Float32Array(n), oR = new Float32Array(n);
  const vR = voc.channels[1] || voc.channels[0];
  for (let i = 0; i < n; i++) { oL[i] = L[i] - voc.channels[0][i]; oR[i] = R[i] - vR[i]; }
  await fsp.writeFile(out, encodeWav([oL, oR], 44100));
  return out;
}
async function ensureMp3(id) {
  const dir = store.songDir(id);
  const out = path.join(dir, 'audio.mp3');
  try { const a = await fsp.stat(out), b = await fsp.stat(path.join(dir, 'audio.wav')); if (a.mtimeMs >= b.mtimeMs) return out; } catch {}
  await runFfmpeg(['-i', path.join(dir, 'audio.wav'), '-codec:a', 'libmp3lame', '-b:a', '256k', out]);
  return out;
}

/** 악보에 적힌 가사를 글로 되돌린다. 줄 나눔과 구성 표시([Verse] 등)는 악보의 구간 이름과 긴 쉼에서 가져온다 */
function lyricsFromScore(score, original) {
  const notes = (score.notes || []).filter((n) => n.l);
  if (!notes.length) return '';
  const BT = score.beatsPerBar * score.tpb;
  const secs = (score.sections || []).slice().sort((a, b) => a.t - b.t);
  let si = 0, out = '', prevEnd = null, lineLen = 0;
  for (const n of notes) {
    let brk = false;
    while (si < secs.length && secs[si].t <= n.t) { out += `${out ? '\n\n' : ''}[${secs[si].name}]\n`; si++; brk = true; lineLen = 0; }
    if (!brk && prevEnd !== null && (n.t - prevEnd >= score.tpb || (lineLen >= 6 && Math.floor(n.t / BT) !== Math.floor((prevEnd - 1) / BT) && n.t - prevEnd >= 2))) { out += '\n'; lineLen = 0; }
    out += n.l + (n.h ? '' : ' ');
    lineLen++; prevEnd = n.t + n.d;
  }
  // 한글은 음절마다 띄어 쓰면 읽기 어려우니, 원래 가사와 글자(공백 제외)가 같으면 원래 가사를 쓴다
  const strip = (x) => String(x || '').replace(/\[[^\]]*\]/g, '').replace(/[\s\p{P}]/gu, '');
  if (original && strip(original) === strip(out)) return original;
  return out.split('\n').map((l) => (/[가-힣]/.test(l) && !l.startsWith('[') ? l.replace(/ (?=[가-힣])/g, '') : l.trimEnd())).join('\n');
}

function baseMeta(extra) {
  return { id: store.newId(), createdAt: Date.now(), status: 'queued', liked: false, trashed: false, hasAudio: false, hasScore: false, scoreStatus: 'none', ...extra };
}
const safeName = (s) => str(s, 400).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').trim().slice(0, 80) || '제목 없음';
/** 목소리 이름(파일 이름으로 쓴다). 쓸 수 없으면 빈 글 */
const voiceName = (s) => { const n = str(s, 400).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').trim().slice(0, 80); return n; };

// ───────── 주소 처리 ─────────
async function handleApi(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const m = req.method;

  if (seg[1] === 'status' && m === 'GET') {
    const ok = await mlx.health();
    const models = ok ? await mlx.pickModels() : {};
    return sendJSON(res, { mlx: ok, models, ffmpeg: !!FFMPEG, separator: fs.existsSync(SEP_MODEL), queue: jobs.queueSizes(), settings: loadSettings() });
  }
  // 처음 준비(모델 확인·내려받기)
  if (seg[1] === 'setup') {
    if (!seg[2] && m === 'GET') return sendJSON(res, await setup.status());
    if (seg[2] === 'download' && m === 'POST') {
      const b = await readJSON(req);
      // 목록이 없으면(안 보냄) 필수 가운데 빠진 것 전부, 목록이 이상하면 아무것도 받지 않는다
      const ids = (v) => (v === undefined || v === null ? undefined : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
      return sendJSON(res, { started: setup.start({ local: ids(b.local), remote: ids(b.remote) }) });
    }
    if (seg[2] === 'cancel' && m === 'POST') { setup.cancel(); return sendJSON(res, { ok: true }); }
    if (seg[2] === 'open' && m === 'POST') { const b = await readJSON(req); return sendJSON(res, { ok: await setup.open(b.what) }); }
  }
  if (seg[1] === 'events' && m === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(': ok\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (seg[1] === 'settings' && m === 'PUT') {
    const body = await readJSON(req);
    const s = loadSettings();
    if (body.models && typeof body.models === 'object' && !Array.isArray(body.models)) {
      for (const role of Object.keys(s.models)) if (typeof body.models[role] === 'string') s.models[role] = body.models[role].trim().slice(0, 200);
    }
    if (typeof body.translateStyle === 'boolean') s.translateStyle = body.translateStyle;
    if (Array.isArray(body.workspaces)) {
      const ws = [...new Set(body.workspaces.filter((w) => typeof w === 'string').map((w) => str(w, 60)).filter(Boolean))].slice(0, 50);
      s.workspaces = ws.length ? ws : ['내 작업공간']; // 작업공간은 적어도 하나 있어야 한다
    }
    saveSettings(s);
    return sendJSON(res, s);
  }
  if (seg[1] === 'models' && m === 'GET') {
    let list;
    try { list = await mlx.listModels(true); } catch { return fail(res, 503, '모델 서버(MLX-Serve)가 꺼져 있어 모델 목록을 가져오지 못했습니다.'); }
    return sendJSON(res, list.map((x) => ({ id: x.id, capabilities: x.capabilities, size: x.bytes_on_disk, loaded: x.loaded })));
  }
  if (seg[1] === 'lyrics' && m === 'POST') return handleLyrics(req, res);

  // 악보 먼저: 가사에서 악보(멜로디+코드)를 지어 곡 없이 악보만 있는 항목을 만든다
  if (seg[1] === 'compose' && m === 'POST') {
    const b = await readJSON(req);
    const instrumental = flag(b.instrumental);
    const lyrics = instrumental ? '' : str(b.lyrics, 20000, true);
    const style = str(b.style, 1000);
    // 구성 표시([Verse] 등)만 있고 노래할 글이 없으면 가사가 없는 것으로 본다
    if (!instrumental && !lyrics.replace(/^\s*\[[^\]]*\]\s*$/gm, '').trim()) return fail(res, 400, '가사가 비어 있습니다. 가사를 적거나 "연주곡"을 켜 주세요.');
    const timeSig = TIME_SIGS.includes(b.timeSig) ? b.timeSig : autoTimeSig(style);
    const bpm = Math.round(num(b.bpm, 40, 220) ?? autoBpm(style));
    const key = cleanKey(b.key) || autoKey(style);
    const seed = cleanSeed(b.seed) ?? rnd(1, 2 ** 31 - 1);
    const title = cleanTitle(b.title) || '제목 없음';
    const score = sanitize(composeScore({ lyrics, key, bpm, timeSig, seed, title }));
    if (!score.notes.length) return fail(res, 400, instrumental ? '악보를 짓지 못했습니다. 조건을 바꿔 다시 해 주세요.' : '노래할 가사가 없습니다. 구성 표시([Verse] 등) 아래에 가사를 적어 주세요.');
    const duration = Math.round(scoreSeconds(score));
    const meta = baseMeta({
      type: 'song', title, lyrics, style, instrumental, workspace: cleanWorkspace(b.workspace),
      params: { bpm, key, timeSig, duration, seed, vocal: cleanVocal(b.vocal) },
      status: 'draft', scoreFirst: true, hasScore: true, scoreStatus: 'ready', scoreVer: Date.now(),
    });
    await store.create(meta);
    await store.writeScore(meta.id, score, true);
    return sendJSON(res, { song: meta, score });
  }

  if (seg[1] === 'generate' && m === 'POST') {
    const b = await readJSON(req);
    const instrumental = flag(b.instrumental);
    const lyrics = str(b.lyrics, 20000, true);
    const style = str(b.style, 1000);
    if (!lyrics && !style) return fail(res, 400, '가사나 스타일 중 하나는 적어 주세요.');
    if (!instrumental && !lyrics) return fail(res, 400, '가사가 비어 있습니다. 연주곡으로 만들려면 "연주곡"을 켜 주세요.');
    const timeSig = TIME_SIGS.includes(b.timeSig) ? b.timeSig : autoTimeSig(style);
    const bpm = Math.round(num(b.bpm, 40, 220) ?? autoBpm(style));
    const key = cleanKey(b.key) || autoKey(style);
    const duration = Math.round(num(b.duration, 10, 600) ?? autoDuration(lyrics, bpm, timeSig, instrumental));
    const count = Math.floor(Math.max(1, Math.min(4, num(b.count, 1, 4) ?? 2)));
    const title = cleanTitle(b.title) || '제목 없음', workspace = cleanWorkspace(b.workspace);
    const made = [];
    for (let i = 0; i < count; i++) {
      const seed = i === 0 && cleanSeed(b.seed) !== null ? cleanSeed(b.seed) : rnd(1, 2 ** 31 - 1);
      const meta = baseMeta({
        type: 'song', title, lyrics, style, instrumental, workspace,
        params: { bpm, key, timeSig, duration, seed, vocal: cleanVocal(b.vocal) },
        auto: { bpm: num(b.bpm, 40, 220) === null, key: !cleanKey(b.key), duration: num(b.duration, 10, 600) === null },
      });
      await store.create(meta);
      jobs.enqueueGenerate(meta.id);
      made.push(meta);
    }
    return sendJSON(res, { songs: made });
  }

  if (seg[1] === 'speech' && m === 'POST') {
    const b = await readJSON(req);
    const text = str(b.text, 20000, true);
    if (!text) return fail(res, 400, '읽을 글을 적어 주세요.');
    const clone = b.mode === 'clone';
    const voice = clone ? voiceName(b.voice) : undefined, instructions = str(b.instructions, 500);
    if (clone && (!voice || !fs.existsSync(path.join(VOICES_DIR, voice + '.wav')))) return fail(res, 400, '등록된 목소리를 찾지 못했습니다. 목소리를 먼저 등록해 주세요.');
    const meta = baseMeta({ type: 'speech', title: cleanTitle(b.title) || str(text, 24), lyrics: text, style: clone ? `목소리 복제: ${voice}` : instructions, workspace: cleanWorkspace(b.workspace), params: { mode: clone ? 'clone' : 'design', voice, instructions, seed: rnd(1, 2 ** 31 - 1) } });
    await store.create(meta);
    jobs.enqueueSimple(meta.id, (models) => synthSpeech(models, meta));
    return sendJSON(res, { songs: [meta] });
  }
  if (seg[1] === 'sound' && m === 'POST') {
    const b = await readJSON(req);
    const prompt = str(b.prompt, 1000);
    if (!prompt) return fail(res, 400, '어떤 소리인지 적어 주세요.');
    const duration = num(b.duration, 1, 30) ?? 6;
    const meta = baseMeta({ type: 'sound', title: cleanTitle(b.title) || prompt.slice(0, 24), lyrics: '', style: prompt, workspace: cleanWorkspace(b.workspace), params: { duration, seed: rnd(1, 2 ** 31 - 1) } });
    await store.create(meta);
    jobs.enqueueSimple(meta.id, async (models) => {
      if (!models.sfx) throw new Error('효과음 모델(Stable Audio)을 찾지 못했습니다.');
      const en = await jobs.translateStyle(prompt, models.chat, 'sound');
      const { buf } = await mlx.postForBuffer('/v1/audio/sound-generations', { model: models.sfx, prompt: en, duration_seconds: duration, seed: meta.params.seed }, 0);
      return buf;
    });
    return sendJSON(res, { songs: [meta] });
  }

  if (seg[1] === 'voices' && seg.length === 2) {
    if (m === 'GET') {
      const names = (await fsp.readdir(VOICES_DIR)).filter((f) => f.endsWith('.wav')).map((f) => f.slice(0, -4));
      return sendJSON(res, { voices: names });
    }
    if (m === 'POST') {
      const name = voiceName(url.searchParams.get('name')) || '내 목소리';
      const text = str(url.searchParams.get('text'), 2000, true);
      const buf = await readBody(req, 60 * 1024 * 1024);
      if (!buf.length) return fail(res, 400, '목소리 파일이 비어 있습니다.');
      const tmp = path.join(VOICES_DIR, `.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.upload`);
      const made = tmp + '.wav';
      const out = path.join(VOICES_DIR, name + '.wav');
      // 임시 파일로 바꾼 뒤, 온전한 소리일 때만 제자리에 둔다 (잘못된 파일이 목록에 남지 않도록)
      try {
        let mono = null;
        // 바로 읽을 수 있는 WAV는 그대로, 아니면(MP3·M4A, 압축된 WAV 등) ffmpeg로 바꿔 읽는다
        if (buf.subarray(0, 4).toString() === 'RIFF') { try { const w = decodeWav(buf); mono = resample(toMono(w.channels), w.sampleRate, 24000); } catch { mono = null; } }
        if (!mono) {
          await fsp.writeFile(tmp, buf);
          await runFfmpeg(['-i', tmp, '-t', '28', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', made]);
          mono = decodeWav(await fsp.readFile(made)).channels[0];
        }
        if (!mono || mono.length < 24000 * 0.5) throw new Error('short');
        if (mono.length > 24000 * 28) mono = mono.subarray(0, 24000 * 28);
        await fsp.writeFile(out, encodeWav([mono], 24000));
      } catch (e) {
        return fail(res, 400, e.message === 'short' ? '녹음이 너무 짧습니다. 1초 이상의 목소리를 올려 주세요.' : /ffmpeg가 없어/.test(e.message) ? e.message : '소리 파일을 읽지 못했습니다. WAV나 MP3 같은 소리 파일을 올려 주세요.');
      } finally { await fsp.rm(tmp, { force: true }); await fsp.rm(made, { force: true }); }
      await fsp.writeFile(path.join(VOICES_DIR, name + '.txt'), text);
      return sendJSON(res, { ok: true, name });
    }
    if (m === 'DELETE') {
      // 등록한 목소리 지우기
      const name = voiceName(url.searchParams.get('name'));
      const file = name ? path.join(VOICES_DIR, name + '.wav') : '';
      if (!name || !fs.existsSync(file)) return fail(res, 404, '등록된 목소리를 찾지 못했습니다.');
      await fsp.rm(file, { force: true });
      await fsp.rm(path.join(VOICES_DIR, name + '.txt'), { force: true });
      return sendJSON(res, { ok: true });
    }
    return fail(res, 405, '이 주소에서는 쓸 수 없는 요청입니다.');
  }

  if (seg[1] === 'upload' && m === 'POST') {
    const name = str(url.searchParams.get('name'), 300) || '올린 오디오';
    const buf = await readBody(req);
    if (!buf.length) return fail(res, 400, '파일이 비어 있습니다.');
    const ts = url.searchParams.get('timeSig');
    const bpm = num(url.searchParams.get('bpm'), 40, 220);
    const meta = baseMeta({
      type: 'upload', title: safeName(url.searchParams.get('title') || name.replace(/\.[^.]+$/, '')), lyrics: str(url.searchParams.get('lyrics'), 20000, true), style: '직접 올린 오디오', instrumental: flag(url.searchParams.get('instrumental')),
      workspace: cleanWorkspace(url.searchParams.get('workspace')), params: { bpm: bpm === null ? null : Math.round(bpm), key: null, timeSig: TIME_SIGS.includes(ts) ? ts : 'auto' }, // 박자를 고르지 않으면 들어 보고 정한다
    });
    // 먼저 소리 파일로 읽을 수 있는지 확인한 뒤에 보관함에 넣는다 (읽을 수 없는 파일이 목록에 남지 않도록)
    const dir = store.songDir(meta.id);
    await fsp.mkdir(dir, { recursive: true });
    let duration = 0;
    try {
      let wavBuf = buf;
      let w = null;
      if (buf.subarray(0, 4).toString() === 'RIFF') { try { w = decodeWav(buf); } catch { w = null; } }
      if (!w) {
        // WAV가 아니거나, 이 프로그램이 바로 읽지 못하는 WAV면 ffmpeg로 바꾼다
        const ext = (path.extname(name).match(/^\.[A-Za-z0-9]{1,5}$/) || ['.bin'])[0];
        const tmp = path.join(dir, 'upload' + ext);
        await fsp.writeFile(tmp, buf);
        try { await runFfmpeg(['-i', tmp, '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', path.join(dir, 'converted.wav')]); }
        finally { await fsp.rm(tmp, { force: true }); }
        wavBuf = await fsp.readFile(path.join(dir, 'converted.wav'));
        await fsp.rm(path.join(dir, 'converted.wav'), { force: true });
        w = decodeWav(wavBuf);
      }
      duration = w.channels[0].length / w.sampleRate;
      if (!(duration >= 1)) throw bad('소리가 너무 짧습니다. 1초 이상의 파일을 올려 주세요.');
      if (duration > 1200) throw bad('소리가 너무 깁니다. 20분 이하의 파일을 올려 주세요.');
      await fsp.writeFile(path.join(dir, 'audio.wav'), wavBuf);
    } catch (e) {
      await fsp.rm(dir, { recursive: true, force: true });
      return fail(res, 400, e.status === 400 || /ffmpeg가 없어/.test(e.message) ? e.message : '소리 파일을 읽지 못했습니다. WAV나 MP3 같은 소리 파일을 올려 주세요.');
    }
    await store.create({ ...meta, status: 'ready', hasAudio: true, duration, audioVer: Date.now() });
    jobs.enqueueTranscribe(meta.id);
    return sendJSON(res, { songs: [store.get(meta.id)] });
  }

  if (seg[1] === 'songs') {
    if (seg.length === 2 && m === 'GET') return sendJSON(res, { songs: store.list() });
    const id = seg[2];
    const song = store.get(id);
    if (!song) return fail(res, 404, '곡을 찾을 수 없습니다.');
    if (seg.length === 3) {
      if (m === 'GET') return sendJSON(res, { song, score: await store.readScore(id) });
      if (m === 'PATCH') {
        const b = await readJSON(req);
        // 바꿀 수 있는 값만, 모양이 맞을 때만 받는다
        const patch = {};
        if (cleanTitle(b.title)) patch.title = cleanTitle(b.title);
        if (typeof b.liked === 'boolean') patch.liked = b.liked;
        if (typeof b.trashed === 'boolean') patch.trashed = b.trashed;
        if (typeof b.workspace === 'string' && str(b.workspace, 60)) patch.workspace = str(b.workspace, 60);
        if (typeof b.lyrics === 'string') patch.lyrics = str(b.lyrics, 20000, true);
        if (patch.trashed) {
          jobs.cancel(id);
          // 기다리던 작업은 취소로 끝낸다 (되살렸을 때 "대기 중"으로 멈춰 있지 않도록)
          if (song.status === 'queued') Object.assign(patch, { status: 'cancelled', error: '취소했습니다.', progress: undefined });
        }
        await store.update(id, patch);
        if ('title' in patch) { const sc = await store.readScore(id); if (sc) { sc.title = patch.title; await store.writeScore(id, sc); } }
        return sendJSON(res, { song: store.get(id) });
      }
      if (m === 'DELETE') {
        if (!song.trashed) return fail(res, 400, '휴지통에 있는 곡만 완전히 지울 수 있습니다.');
        jobs.cancel(id);
        await store.remove(id);
        return sendJSON(res, { ok: true });
      }
    }
    if (seg[3] === 'cancel' && m === 'POST') {
      jobs.cancel(id);
      if (song.status === 'queued') await store.update(id, { status: 'cancelled', error: '취소했습니다.' });
      return sendJSON(res, { ok: true });
    }
    if (seg[3] === 'score') {
      if (seg.length === 4 && m === 'PUT') {
        const input = await readJSON(req);
        if (!Array.isArray(input.notes)) return fail(res, 400, '악보 형식이 올바르지 않습니다.');
        const score = sanitize(input, await store.readScore(id));
        await store.writeScore(id, score);
        await store.update(id, { hasScore: true, scoreStatus: 'ready', scoreEdited: true, scoreVer: Date.now() });
        return sendJSON(res, { ok: true });
      }
      if (seg[4] === 'reset' && m === 'POST') {
        const auto = await store.readAutoScore(id);
        if (!auto) return fail(res, 404, '자동 생성된 악보가 없습니다.');
        auto.title = song.title;
        await store.writeScore(id, auto);
        await store.update(id, { scoreEdited: false, scoreVer: Date.now() });
        return sendJSON(res, { score: auto });
      }
    }
    if (seg[3] === 'from-score' && m === 'POST') {
      // 이 악보로 곡 만들기: 악보만 있는 항목이면 그 자리에, 이미 곡이 있으면 새 항목으로 만든다
      const b = await readJSON(req);
      if (b.score && Array.isArray(b.score.notes)) { await store.writeScore(id, sanitize(b.score, await store.readScore(id))); if (song.hasAudio) await store.update(id, { scoreEdited: true, scoreVer: Date.now() }); }
      const stored = await store.readScore(id);
      if (!stored || !(stored.notes || []).length) return fail(res, 400, '악보에 음표가 없습니다.');
      const score = sanitize(stored);
      if (!score.notes.length) return fail(res, 400, '악보에 음표가 없습니다.');
      const secs = scoreSeconds(score);
      if (secs > 600) return fail(res, 400, '악보가 10분보다 깁니다. 10분 이하로 줄여 주세요.');
      const follow = ['free', 'balanced', 'strict'].includes(b.follow) ? b.follow : 'balanced';
      const style = str(b.style, 1000) && typeof b.style === 'string' ? str(b.style, 1000) : (song.style || '');
      // 악기 더하기(편곡): 가락만 있는 악보에 반주 악기를 붙여 안내 음원을 만든다. 전주·후주는 악보에 마디를 더한다
      const arrOpt = cleanArrange(b.arrange);
      const withBars = (sc) => (arrOpt && (arrOpt.intro || arrOpt.outro) ? sanitize(withIntroOutro(sc, arrOpt.intro, arrOpt.outro)) : sc);
      if (arrOpt && scoreSeconds(withBars(score)) > 600) return fail(res, 400, '전주·후주를 더하면 10분보다 길어집니다. 마디 수를 줄여 주세요.');
      // 가사는 악보에 적힌 그대로 (구성 표시는 원래 가사에서 가져온다)
      const lyrics = song.instrumental ? '' : (lyricsFromScore(score, song.lyrics) || song.lyrics || '');
      const count = Math.max(1, Math.min(4, num(b.count, 1, 4) ?? 1));
      const made = [];
      for (let i = 0; i < count; i++) {
        const seed = rnd(1, 2 ** 31 - 1);
        const params = { ...(song.params || {}), bpm: score.bpm, timeSig: `${score.timeSig[0]}/${score.timeSig[1]}`, key: `${score.key.name.replace(/m$/, '')} ${score.key.mode}`, duration: Math.round(secs), seed };
        const fromScore = { source: id, follow, ...(arrOpt ? { arrange: arrOpt } : {}) };
        if (i === 0 && !song.hasAudio && (song.status === 'draft' || song.status === 'error' || song.status === 'cancelled')) {
          // 같은 항목에서 다시 만들 때 전주가 두 번 붙지 않도록, 전주·후주는 한 번만 악보에 더한다
          if (arrOpt && (arrOpt.intro || arrOpt.outro) && !song.introAdded) { await store.writeScore(id, withBars(score)); await store.update(id, { introAdded: { intro: arrOpt.intro, outro: arrOpt.outro }, scoreVer: Date.now() }); }
          else if (fromScore.arrange && song.introAdded) fromScore.arrange = { ...arrOpt, intro: song.introAdded.intro, outro: song.introAdded.outro };
          await store.update(id, { status: 'queued', error: undefined, style, lyrics, params, fromScore });
          jobs.enqueueGenerate(id);
          made.push(store.get(id));
        } else {
          const meta = baseMeta({
            type: 'song', title: song.title, lyrics, style, instrumental: !!song.instrumental, workspace: song.workspace || loadSettings().workspaces[0],
            params, scoreFirst: true, hasScore: true, scoreStatus: 'ready', scoreVer: Date.now(), fromScore,
            ...(arrOpt && (arrOpt.intro || arrOpt.outro) ? { introAdded: { intro: arrOpt.intro, outro: arrOpt.outro } } : {}),
          });
          await store.create(meta);
          await store.writeScore(meta.id, withBars(score), true);
          jobs.enqueueGenerate(meta.id);
          made.push(meta);
        }
      }
      return sendJSON(res, { songs: made });
    }
    if (seg[3] === 'arrange' && m === 'POST') {
      // 편곡 미리 듣기(WAV) 또는 악기별 MIDI: 곡을 만들기 전에 더할 악기를 들어 보고 고른다. 저장하지 않는다
      const b = await readJSON(req);
      const stored = await store.readScore(id);
      const given = b.score && Array.isArray(b.score.notes) ? sanitize(b.score, stored) : stored && sanitize(stored);
      if (!given || !given.notes.length) return fail(res, 400, '악보에 음표가 없습니다.');
      const opt = cleanArrange(b.arrange) || cleanArrange({});
      const already = song.introAdded && !song.hasAudio; // 이미 전주가 붙은 악보
      let sc = !already && (opt.intro || opt.outro) ? sanitize(withIntroOutro(given, opt.intro, opt.outro)) : given;
      if (scoreSeconds(sc) > 600) return fail(res, 400, '악보가 10분보다 깁니다.');
      const arr = arrange(sc, { style: opt.style, instruments: opt.instruments, fullness: opt.fullness, styleText: typeof b.style === 'string' ? b.style : song.style, introBars: already ? song.introAdded.intro : opt.intro, seed: 1 });
      if (arr.swing && !sc.swing) sc = { ...sc, swing: { unit: 8, ratio: 0.667 } };
      const info = encodeURIComponent(JSON.stringify({ style: arr.style, instruments: arr.instruments, bars: sc.bars }));
      if (b.format === 'mid') {
        const mid = Buffer.from(arrangementMidi(sc, arr));
        res.writeHead(200, { 'content-type': 'audio/midi', 'content-length': mid.length, 'cache-control': 'no-store', 'x-arrange': info });
        return res.end(mid);
      }
      // 미리 듣기는 앞부분만(기본 40초): 긴 곡도 곧바로 들을 수 있게
      const maxSec = Math.max(10, Math.min(600, num(b.seconds, 10, 600) ?? 40));
      const total = scoreSeconds(sc);
      const g = guideWav(sc, { instrumental: !!song.instrumental, arr, accDb: -8, minSec: 1, maxSec: Math.min(total, maxSec) });
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': g.wav.length, 'cache-control': 'no-store', 'x-arrange': info });
      return res.end(g.wav);
    }
    if (seg[3] === 'verify' && m === 'POST') {
      // 지금 악보(고친 내용 포함)를 연주해 원곡과 견준다
      if (!song.hasAudio) return fail(res, 400, '아직 오디오가 없습니다.');
      const b = await readJSON(req);
      const stored = await store.readScore(id);
      const given = b.score && Array.isArray(b.score.notes) ? b.score : stored;
      if (!given) return fail(res, 400, '악보가 없습니다.');
      const score = sanitize(given, stored);
      const dir = store.songDir(id);
      if (!fs.existsSync(path.join(dir, 'vocals.wav'))) return fail(res, 400, '보컬 파일이 없습니다. 먼저 「원곡에서 다시 받아 적기」를 해 주세요.');
      const track = await loadTrack(dir);
      const verify = await verifyScore({ score, songDir: dir, track, pitchModelPath: fs.existsSync(PITCH_MODEL) ? PITCH_MODEL : null, writeWav: true });
      await store.update(id, { scoreInfo: { ...(store.get(id).scoreInfo || {}), verify } }, false);
      return sendJSON(res, { verify });
    }
    if (seg[3] === 'transcribe' && m === 'POST') {
      const b = await readJSON(req);
      if (!song.hasAudio) return fail(res, 400, '아직 오디오가 없습니다.');
      if (['queued', 'working'].includes(song.scoreStatus)) return fail(res, 409, '이미 악보를 만드는 중입니다. 끝난 뒤 다시 해 주세요.');
      if (typeof b.lyrics === 'string') await store.update(id, { lyrics: str(b.lyrics, 20000, true) });
      const params = { ...(song.params || {}) };
      if (TIME_SIGS.includes(b.timeSig) || b.timeSig === 'auto') params.timeSig = b.timeSig;
      if (num(b.bpm, 40, 220) !== null) params.bpm = Math.round(num(b.bpm, 40, 220));
      await store.update(id, { params });
      jobs.enqueueTranscribe(id, { grid: ['auto', '16', '8'].includes(String(b.grid)) ? String(b.grid) : 'auto', reuseVocals: !flag(b.redoVocals), swing: b.swing === 'off' ? false : undefined });
      return sendJSON(res, { ok: true });
    }
    if (seg[3] === 'cover' && m === 'POST') {
      const b = await readJSON(req);
      const models = await mlx.pickModels();
      if (song.coverStatus === 'working') return fail(res, 409, '이미 커버 이미지를 만드는 중입니다.');
      const desc = str(b.prompt, 1000) || `노래 제목: ${song.title}\n스타일: ${song.style || ''}`;
      await store.update(id, { coverStatus: 'working', coverError: undefined }, false);
      (async () => {
        try {
          const en = await jobs.translateStyle(desc, models.chat, 'image');
          jobs.enqueueCover(id, `album cover artwork, ${en}, highly detailed, beautiful composition, no text, no letters, no watermark`);
        } catch (e) { await store.update(id, { coverStatus: undefined, coverError: mlx.friendly(e) }); }
      })();
      return sendJSON(res, { ok: true });
    }
  }
  return fail(res, 404, '알 수 없는 요청입니다.');
}

async function handleMedia(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean); // media/:id/:file
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '이 주소는 읽기만 할 수 있습니다.');
  const song = seg.length === 3 ? store.get(seg[1]) : null;
  if (!song) return fail(res, 404, '곡을 찾을 수 없습니다.');
  const file = seg[2];
  const has = (f) => fs.existsSync(path.join(store.songDir(song.id), f));
  const dl = url.searchParams.get('dl') === '1';
  const dir = store.songDir(song.id);
  const title = safeName(song.title);
  if (file === 'audio.wav') return sendFile(req, res, path.join(dir, 'audio.wav'), { download: dl && `${title}.wav` });
  if (file === 'vocals.wav') return sendFile(req, res, path.join(dir, 'vocals.wav'), { download: dl && `${title} (보컬).wav` });
  if (file === 'guide.wav') return sendFile(req, res, path.join(dir, 'guide.wav'), { download: dl && `${title} (안내 음원).wav` });
  if (file === 'verify.wav') return sendFile(req, res, path.join(dir, 'verify.wav'), { download: dl && `${title} (원곡-악보 비교).wav` });
  if (file === 'cover.png') return sendFile(req, res, path.join(dir, 'cover.png'), { download: dl && `${title} (커버).png` });
  if (file === 'inst.wav') {
    if (!has('audio.wav') || !has('vocals.wav')) return fail(res, 404, '반주 파일이 없습니다. 악보를 만들면(보컬 분리) 들을 수 있습니다.');
    return sendFile(req, res, await ensureInst(song.id), { download: dl && `${title} (반주).wav` });
  }
  if (file === 'audio.mp3') {
    if (!has('audio.wav')) return fail(res, 404, '파일이 없습니다');
    if (!FFMPEG) return fail(res, 501, 'ffmpeg가 없어 MP3로 바꿀 수 없습니다. WAV로 받아 주세요.');
    return sendFile(req, res, await ensureMp3(song.id), { download: dl && `${title}.mp3` });
  }
  return fail(res, 404, '파일이 없습니다');
}

// 오디오를 올릴 때 가사를 주소에 실어 보낸다. 기본 한도(16KB)로는 긴 가사(한글 2,300자쯤부터)가 잘려 연결이 끊기므로 넉넉히 늘린다.
const server = http.createServer({ maxHeaderSize: 1024 * 1024 }, async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return fail(res, 400, '주소가 올바르지 않습니다.'); }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/media' || url.pathname.startsWith('/media/')) return await handleMedia(req, res, url);
    if (url.pathname === '/api') return fail(res, 404, '알 수 없는 요청입니다.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '이 주소는 읽기만 할 수 있습니다.');
    let rel;
    try { rel = decodeURIComponent(url.pathname); } catch { return fail(res, 400, '주소가 올바르지 않습니다.'); }
    if (rel.includes('\0')) return fail(res, 400, '주소가 올바르지 않습니다.');
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (file !== WEB_DIR && !file.startsWith(WEB_DIR + path.sep)) return fail(res, 403, '접근할 수 없습니다');
    return sendFile(req, res, file);
  } catch (e) {
    // 보낸 쪽 잘못(400번대)은 그대로 알리고, 그 밖의 오류는 기록을 남긴다
    const status = e && e.status >= 400 && e.status < 500 ? e.status : e && e.message === '파일이 너무 큽니다' ? 413 : 500;
    if (status === 500) console.error('[요청 오류]', req.method, url.pathname, e);
    if (!res.headersSent) fail(res, status, status === 500 ? '서버에서 처리하지 못했습니다: ' + mlx.friendly(e) : e.message);
    else res.end();
  }
});
// 어디선가 놓친 오류 때문에 프로그램 전체가 꺼지지 않도록 한다 (기록만 남기고 계속 돈다)
process.on('uncaughtException', (e) => { if (e && e.code === 'EADDRINUSE') return; console.error('[놓친 오류]', e); });
process.on('unhandledRejection', (e) => { console.error('[놓친 오류]', e); });
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`이미 실행 중입니다: http://localhost:${PORT}`); process.exit(0); }
  console.error('[서버 시작 오류]', e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`송작가 실행 중: http://localhost:${PORT}`);
  console.log(`ffmpeg: ${FFMPEG || '없음 (WAV만 사용 가능)'}`);
});
