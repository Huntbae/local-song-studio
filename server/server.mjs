// 로컬 작곡 스튜디오 서버 (추가 설치 없이 Node만으로 동작)
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PORT, WEB_DIR, DATA_DIR, SEP_MODEL, PITCH_MODEL, loadSettings, saveSettings, findFfmpeg } from './config.mjs';
import { verifyScore, loadTrack } from './verify.mjs';
import { composeScore } from './compose.mjs';
import { scoreSeconds } from './follow.mjs';
import { normalize } from '../web/score-core.js';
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
async function readJSON(req) {
  const buf = await readBody(req, 50 * 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function sendFile(req, res, file, { download } = {}) {
  let st;
  try { st = fs.statSync(file); } catch { return fail(res, 404, '파일이 없습니다'); }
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
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!FFMPEG) return reject(new Error('ffmpeg가 없어 이 기능을 쓸 수 없습니다. (WAV 파일은 그대로 쓸 수 있습니다)'));
    execFile(FFMPEG, ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 24 }, (err, so, se) => (err ? reject(new Error('ffmpeg 오류: ' + (se || err.message).slice(0, 300))) : resolve()));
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
const num = (v, lo, hi) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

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
  try { await run; } catch (e) { if (!res.writableEnded) res.write(`\n[오류] ${e.message}`); }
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
    const wav = await fsp.readFile(path.join(VOICES_DIR, p.voice + '.wav'));
    let refText = '';
    try { refText = (await fsp.readFile(path.join(VOICES_DIR, p.voice + '.txt'), 'utf8')).trim(); } catch {}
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
const safeName = (s) => String(s || '제목 없음').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 80) || '제목 없음';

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
    if (seg[2] === 'download' && m === 'POST') { const b = await readJSON(req); return sendJSON(res, { started: setup.start({ local: b.local, remote: b.remote }) }); }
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
    if (body.models) Object.assign(s.models, body.models);
    if (typeof body.translateStyle === 'boolean') s.translateStyle = body.translateStyle;
    if (Array.isArray(body.workspaces)) s.workspaces = body.workspaces.map((w) => String(w).trim()).filter(Boolean).slice(0, 50);
    saveSettings(s);
    return sendJSON(res, s);
  }
  if (seg[1] === 'models' && m === 'GET') {
    const list = await mlx.listModels(true);
    return sendJSON(res, list.map((x) => ({ id: x.id, capabilities: x.capabilities, size: x.bytes_on_disk, loaded: x.loaded })));
  }
  if (seg[1] === 'lyrics' && m === 'POST') return handleLyrics(req, res);

  // 악보 먼저: 가사에서 악보(멜로디+코드)를 지어 곡 없이 악보만 있는 항목을 만든다
  if (seg[1] === 'compose' && m === 'POST') {
    const b = await readJSON(req);
    const instrumental = !!b.instrumental;
    const lyrics = instrumental ? '' : String(b.lyrics || '').trim();
    const style = String(b.style || '').trim();
    if (!instrumental && !lyrics) return fail(res, 400, '가사가 비어 있습니다. 가사를 적거나 "연주곡"을 켜 주세요.');
    const timeSig = ['4/4', '3/4', '6/8', '2/4'].includes(b.timeSig) ? b.timeSig : autoTimeSig(style);
    const bpm = num(b.bpm, 40, 220) ?? autoBpm(style);
    const key = b.key && b.key !== 'auto' ? String(b.key) : autoKey(style);
    const seed = num(b.seed, 0, 2 ** 31) ?? rnd(1, 2 ** 31 - 1);
    const title = String(b.title || '').trim() || '제목 없음';
    const score = normalize(composeScore({ lyrics, key, bpm, timeSig, seed, title }));
    const duration = Math.round(scoreSeconds(score));
    const meta = baseMeta({
      type: 'song', title, lyrics, style, instrumental, workspace: b.workspace || loadSettings().workspaces[0],
      params: { bpm, key, timeSig, duration, seed, vocal: b.vocal || 'auto' },
      status: 'draft', scoreFirst: true, hasScore: true, scoreStatus: 'ready', scoreVer: Date.now(),
    });
    await store.create(meta);
    await store.writeScore(meta.id, score, true);
    return sendJSON(res, { song: meta, score });
  }

  if (seg[1] === 'generate' && m === 'POST') {
    const b = await readJSON(req);
    const instrumental = !!b.instrumental;
    const lyrics = String(b.lyrics || '').trim();
    const style = String(b.style || '').trim();
    if (!lyrics && !style) return fail(res, 400, '가사나 스타일 중 하나는 적어 주세요.');
    if (!instrumental && !lyrics) return fail(res, 400, '가사가 비어 있습니다. 연주곡으로 만들려면 "연주곡"을 켜 주세요.');
    const timeSig = ['4/4', '3/4', '6/8', '2/4'].includes(b.timeSig) ? b.timeSig : autoTimeSig(style);
    const bpm = num(b.bpm, 40, 220) ?? autoBpm(style);
    const key = b.key && b.key !== 'auto' ? String(b.key) : autoKey(style);
    const duration = num(b.duration, 10, 600) ?? autoDuration(lyrics, bpm, timeSig, instrumental);
    const count = Math.max(1, Math.min(4, num(b.count, 1, 4) ?? 2));
    const made = [];
    for (let i = 0; i < count; i++) {
      const seed = i === 0 && num(b.seed, 0, 2 ** 31) !== null ? num(b.seed, 0, 2 ** 31) : rnd(1, 2 ** 31 - 1);
      const meta = baseMeta({
        type: 'song', title: String(b.title || '').trim() || '제목 없음', lyrics, style, instrumental, workspace: b.workspace || loadSettings().workspaces[0],
        params: { bpm, key, timeSig, duration, seed, vocal: b.vocal || 'auto' },
        auto: { bpm: num(b.bpm, 40, 220) === null, key: !(b.key && b.key !== 'auto'), duration: num(b.duration, 10, 600) === null },
      });
      await store.create(meta);
      jobs.enqueueGenerate(meta.id);
      made.push(meta);
    }
    return sendJSON(res, { songs: made });
  }

  if (seg[1] === 'speech' && m === 'POST') {
    const b = await readJSON(req);
    const text = String(b.text || '').trim();
    if (!text) return fail(res, 400, '읽을 글을 적어 주세요.');
    const meta = baseMeta({ type: 'speech', title: String(b.title || '').trim() || text.slice(0, 24), lyrics: text, style: b.mode === 'clone' ? `목소리 복제: ${b.voice}` : (b.instructions || ''), workspace: b.workspace || loadSettings().workspaces[0], params: { mode: b.mode === 'clone' ? 'clone' : 'design', voice: b.voice, instructions: b.instructions, seed: rnd(1, 2 ** 31 - 1) } });
    await store.create(meta);
    jobs.enqueueSimple(meta.id, (models) => synthSpeech(models, meta));
    return sendJSON(res, { songs: [meta] });
  }
  if (seg[1] === 'sound' && m === 'POST') {
    const b = await readJSON(req);
    const prompt = String(b.prompt || '').trim();
    if (!prompt) return fail(res, 400, '어떤 소리인지 적어 주세요.');
    const duration = num(b.duration, 1, 30) ?? 6;
    const meta = baseMeta({ type: 'sound', title: String(b.title || '').trim() || prompt.slice(0, 24), lyrics: '', style: prompt, workspace: b.workspace || loadSettings().workspaces[0], params: { duration, seed: rnd(1, 2 ** 31 - 1) } });
    await store.create(meta);
    jobs.enqueueSimple(meta.id, async (models) => {
      if (!models.sfx) throw new Error('효과음 모델(Stable Audio)을 찾지 못했습니다.');
      const en = await jobs.translateStyle(prompt, models.chat, 'sound');
      const { buf } = await mlx.postForBuffer('/v1/audio/sound-generations', { model: models.sfx, prompt: en, duration_seconds: duration, seed: meta.params.seed }, 0);
      return buf;
    });
    return sendJSON(res, { songs: [meta] });
  }

  if (seg[1] === 'voices') {
    if (m === 'GET') {
      const names = (await fsp.readdir(VOICES_DIR)).filter((f) => f.endsWith('.wav')).map((f) => f.slice(0, -4));
      return sendJSON(res, { voices: names });
    }
    if (m === 'POST') {
      const name = safeName(url.searchParams.get('name') || '내 목소리');
      const text = url.searchParams.get('text') || '';
      const buf = await readBody(req, 60 * 1024 * 1024);
      const tmp = path.join(VOICES_DIR, `.${Date.now()}.upload`);
      await fsp.writeFile(tmp, buf);
      const out = path.join(VOICES_DIR, name + '.wav');
      try {
        if (buf.subarray(0, 4).toString() === 'RIFF') {
          const w = decodeWav(buf);
          let mono = resample(toMono(w.channels), w.sampleRate, 24000);
          if (mono.length > 24000 * 28) mono = mono.subarray(0, 24000 * 28);
          await fsp.writeFile(out, encodeWav([mono], 24000));
        } else await runFfmpeg(['-i', tmp, '-t', '28', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', out]);
      } finally { await fsp.rm(tmp, { force: true }); }
      await fsp.writeFile(path.join(VOICES_DIR, name + '.txt'), text);
      return sendJSON(res, { ok: true, name });
    }
  }

  if (seg[1] === 'upload' && m === 'POST') {
    const name = url.searchParams.get('name') || '올린 오디오';
    const buf = await readBody(req);
    const meta = baseMeta({
      type: 'upload', title: safeName(url.searchParams.get('title') || name.replace(/\.[^.]+$/, '')), lyrics: url.searchParams.get('lyrics') || '', style: '직접 올린 오디오', instrumental: url.searchParams.get('instrumental') === '1',
      workspace: url.searchParams.get('workspace') || loadSettings().workspaces[0], params: { bpm: num(url.searchParams.get('bpm'), 40, 220), key: null, timeSig: url.searchParams.get('timeSig') || '4/4' },
    });
    await store.create(meta);
    const dir = store.songDir(meta.id);
    try {
      if (buf.subarray(0, 4).toString() === 'RIFF') await fsp.writeFile(path.join(dir, 'audio.wav'), buf);
      else {
        const tmp = path.join(dir, 'upload' + (path.extname(name) || '.bin'));
        await fsp.writeFile(tmp, buf);
        await runFfmpeg(['-i', tmp, '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', path.join(dir, 'audio.wav')]);
        await fsp.rm(tmp, { force: true });
      }
      const w = decodeWav(await fsp.readFile(path.join(dir, 'audio.wav')));
      await store.update(meta.id, { status: 'ready', hasAudio: true, duration: w.channels[0].length / w.sampleRate, audioVer: Date.now() });
      jobs.enqueueTranscribe(meta.id);
    } catch (e) {
      await store.update(meta.id, { status: 'error', error: e.message });
    }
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
        const patch = {};
        for (const k of ['title', 'liked', 'trashed', 'workspace', 'lyrics']) if (k in b) patch[k] = b[k];
        if (patch.trashed) jobs.cancel(id);
        await store.update(id, patch);
        if ('title' in patch) { const sc = await store.readScore(id); if (sc) { sc.title = patch.title; await store.writeScore(id, sc); } }
        return sendJSON(res, { song: store.get(id) });
      }
      if (m === 'DELETE') {
        if (!song.trashed) return fail(res, 400, '휴지통에 있는 곡만 완전히 지울 수 있습니다.');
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
        const score = await readJSON(req);
        if (!score || !Array.isArray(score.notes)) return fail(res, 400, '악보 형식이 올바르지 않습니다.');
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
      if (b.score && Array.isArray(b.score.notes)) { await store.writeScore(id, b.score); if (song.hasAudio) await store.update(id, { scoreEdited: true, scoreVer: Date.now() }); }
      const score = await store.readScore(id);
      if (!score || !(score.notes || []).length) return fail(res, 400, '악보에 음표가 없습니다.');
      const secs = scoreSeconds(score);
      if (secs > 600) return fail(res, 400, '악보가 10분보다 깁니다. 10분 이하로 줄여 주세요.');
      const follow = ['free', 'balanced', 'strict'].includes(b.follow) ? b.follow : 'balanced';
      const style = typeof b.style === 'string' && b.style.trim() ? b.style.trim() : (song.style || '');
      // 가사는 악보에 적힌 그대로 (구성 표시는 원래 가사에서 가져온다)
      const lyrics = song.instrumental ? '' : (lyricsFromScore(score, song.lyrics) || song.lyrics || '');
      const count = Math.max(1, Math.min(4, num(b.count, 1, 4) ?? 1));
      const made = [];
      for (let i = 0; i < count; i++) {
        const seed = rnd(1, 2 ** 31 - 1);
        const params = { ...(song.params || {}), bpm: score.bpm, timeSig: `${score.timeSig[0]}/${score.timeSig[1]}`, key: `${score.key.name.replace(/m$/, '')} ${score.key.mode}`, duration: Math.round(secs), seed };
        if (i === 0 && !song.hasAudio && (song.status === 'draft' || song.status === 'error' || song.status === 'cancelled')) {
          await store.update(id, { status: 'queued', error: undefined, style, lyrics, params, fromScore: { source: id, follow } });
          jobs.enqueueGenerate(id);
          made.push(store.get(id));
        } else {
          const meta = baseMeta({
            type: 'song', title: song.title, lyrics, style, instrumental: !!song.instrumental, workspace: song.workspace || loadSettings().workspaces[0],
            params, scoreFirst: true, hasScore: true, scoreStatus: 'ready', scoreVer: Date.now(), fromScore: { source: id, follow },
          });
          await store.create(meta);
          await store.writeScore(meta.id, score, true);
          jobs.enqueueGenerate(meta.id);
          made.push(meta);
        }
      }
      return sendJSON(res, { songs: made });
    }
    if (seg[3] === 'verify' && m === 'POST') {
      // 지금 악보(고친 내용 포함)를 연주해 원곡과 견준다
      if (!song.hasAudio) return fail(res, 400, '아직 오디오가 없습니다.');
      const b = await readJSON(req).catch(() => ({}));
      const score = b && b.score && Array.isArray(b.score.notes) ? b.score : await store.readScore(id);
      if (!score) return fail(res, 400, '악보가 없습니다.');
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
      if (typeof b.lyrics === 'string') await store.update(id, { lyrics: b.lyrics });
      const params = { ...(song.params || {}) };
      if (b.timeSig) params.timeSig = b.timeSig;
      if (num(b.bpm, 40, 220) !== null) params.bpm = num(b.bpm, 40, 220);
      await store.update(id, { params });
      jobs.enqueueTranscribe(id, { grid: b.grid || 'auto', reuseVocals: !b.redoVocals });
      return sendJSON(res, { ok: true });
    }
    if (seg[3] === 'cover' && m === 'POST') {
      const b = await readJSON(req);
      const models = await mlx.pickModels();
      const desc = b.prompt || `노래 제목: ${song.title}\n스타일: ${song.style || ''}`;
      await store.update(id, { coverStatus: 'working', coverError: undefined }, false);
      (async () => {
        const en = await jobs.translateStyle(desc, models.chat, 'image');
        jobs.enqueueCover(id, `album cover artwork, ${en}, highly detailed, beautiful composition, no text, no letters, no watermark`);
      })();
      return sendJSON(res, { ok: true });
    }
  }
  return fail(res, 404, '알 수 없는 요청입니다.');
}

async function handleMedia(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean); // media/:id/:file
  const song = store.get(seg[1]);
  if (!song) return fail(res, 404, '곡을 찾을 수 없습니다.');
  const file = seg[2];
  const dl = url.searchParams.get('dl') === '1';
  const dir = store.songDir(song.id);
  const title = safeName(song.title);
  if (file === 'audio.wav') return sendFile(req, res, path.join(dir, 'audio.wav'), { download: dl && `${title}.wav` });
  if (file === 'vocals.wav') return sendFile(req, res, path.join(dir, 'vocals.wav'), { download: dl && `${title} (보컬).wav` });
  if (file === 'guide.wav') return sendFile(req, res, path.join(dir, 'guide.wav'), { download: dl && `${title} (안내 음원).wav` });
  if (file === 'verify.wav') return sendFile(req, res, path.join(dir, 'verify.wav'), { download: dl && `${title} (원곡-악보 비교).wav` });
  if (file === 'cover.png') return sendFile(req, res, path.join(dir, 'cover.png'), { download: dl && `${title} (커버).png` });
  if (file === 'inst.wav') return sendFile(req, res, await ensureInst(song.id), { download: dl && `${title} (반주).wav` });
  if (file === 'audio.mp3') return sendFile(req, res, await ensureMp3(song.id), { download: dl && `${title}.mp3` });
  return fail(res, 404, '파일이 없습니다');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname.startsWith('/media/')) return await handleMedia(req, res, url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (!file.startsWith(WEB_DIR)) return fail(res, 403, '접근할 수 없습니다');
    return sendFile(req, res, file);
  } catch (e) {
    console.error('[요청 오류]', req.method, url.pathname, e);
    if (!res.headersSent) fail(res, 500, e.message || '서버 오류');
    else res.end();
  }
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`이미 실행 중입니다: http://localhost:${PORT}`); process.exit(0); }
  throw e;
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`로컬 작곡 스튜디오 실행 중: http://localhost:${PORT}`);
  console.log(`ffmpeg: ${FFMPEG || '없음 (WAV만 사용 가능)'}`);
});
