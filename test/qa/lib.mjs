// 시험 도구: 확인 항목 세기, 서버 요청, 시험용 소리 만들기
import http from 'node:http';
import fs from 'node:fs';

export const R = { pass: 0, fail: 0, fails: [], groups: {} };
let group = '기타';
export function section(name) { group = name; if (!R.groups[name]) R.groups[name] = { pass: 0, fail: 0 }; }
export function ok(name, cond, detail = '') {
  if (!R.groups[group]) R.groups[group] = { pass: 0, fail: 0 };
  if (cond) { R.pass++; R.groups[group].pass++; return true; }
  R.fail++; R.groups[group].fail++;
  R.fails.push({ group, name, detail: String(detail).slice(0, 400) });
  return false;
}
export const hasHangul = (s) => /[가-힣]/.test(String(s || ''));

/** 가공하지 않은 요청 (주소를 고치지 않고 그대로 보낸다) */
export function raw(base, method, pathname, { headers = {}, body = null, timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    const u = new URL(base);
    let req;
    try { req = http.request({ hostname: u.hostname, port: u.port, path: pathname, method, headers }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8'), json });
      });
      res.on('error', (e) => resolve({ status: 0, error: e.message, headers: {}, buf: Buffer.alloc(0), text: '', json: null }));
    }); } catch (e) { return resolve({ status: 400, clientSide: true, error: e.message, headers: {}, buf: Buffer.alloc(0), text: '', json: { error: '보낼 수 없는 주소' } }); }
    req.on('error', (e) => resolve({ status: 0, error: e.message, headers: {}, buf: Buffer.alloc(0), text: '', json: null }));
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}
export function api(base, method, pathname, json, opts = {}) {
  if (json === undefined) return raw(base, method, pathname, opts);
  const body = Buffer.from(typeof json === 'string' ? json : JSON.stringify(json));
  return raw(base, method, pathname, { ...opts, headers: { 'content-type': 'application/json', 'content-length': body.length, ...(opts.headers || {}) }, body });
}
export async function alive(base) { const r = await raw(base, 'GET', '/api/songs', { timeoutMs: 8000 }); return r.status === 200; }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 조건이 맞을 때까지 곡 상태를 기다린다 */
export async function waitSong(base, id, done, timeoutMs = 300000) {
  const t0 = Date.now();
  let s = null;
  while (Date.now() - t0 < timeoutMs) {
    const r = await raw(base, 'GET', '/api/songs/' + id);
    s = r.json?.song || null;
    if (!s) return null;
    if (done(s)) return s;
    await sleep(700);
  }
  return s;
}

// ───────── 시험용 WAV ─────────
/** 여러 형식의 WAV를 만든다. samples: Float32Array[] (채널별) */
export function encodeWavFmt(channels, sampleRate, { bits = 16, float = false } = {}) {
  const nch = channels.length, n = channels[0].length, bps = bits / 8;
  const data = Buffer.alloc(n * nch * bps);
  let o = 0;
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) {
    const v = Math.max(-1, Math.min(1, channels[c][i]));
    if (float) { if (bits === 32) data.writeFloatLE(v, o); else data.writeDoubleLE(v, o); }
    else if (bits === 8) data.writeUInt8(Math.round((v + 1) * 127.5), o);
    else if (bits === 16) data.writeInt16LE(Math.round(v * 32767), o);
    else if (bits === 24) data.writeIntLE(Math.round(v * 8388607), o, 3);
    else if (bits === 32) data.writeInt32LE(Math.round(v * 2147483647), o);
    o += bps;
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt16LE(nch, 22); h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * nch * bps, 28);
  h.writeUInt16LE(nch * bps, 32); h.writeUInt16LE(bits, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
/** 간단한 노래 비슷한 소리: 음 이름 목록을 일정한 박으로 낸다 (배음 + 떨림) */
export function melody(midis, { sr = 44100, bpm = 120, beats = 1, gap = 0.08, amp = 0.5, lead = 0.5 } = {}) {
  const dur = (60 / bpm) * beats, n = Math.round(sr * (lead + midis.length * dur + 0.5));
  const out = new Float32Array(n);
  midis.forEach((m, k) => {
    if (m === null) return;
    const f = 440 * 2 ** ((m - 69) / 12), s0 = Math.round(sr * (lead + k * dur)), len = Math.round(sr * (dur - gap));
    for (let i = 0; i < len && s0 + i < n; i++) {
      const t = i / sr, env = Math.min(1, t / 0.02) * Math.min(1, (len - i) / (0.03 * sr));
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * t);
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * vib * t) / (h * h);
      out[s0 + i] += amp * env * v * 0.6;
    }
  });
  return out;
}
export function noise(sec, sr = 44100, amp = 0.3) { const a = new Float32Array(Math.round(sec * sr)); let s = 12345; for (let i = 0; i < a.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; a[i] = amp * (s / 0x3fffffff - 1); } return a; }
export function silence(sec, sr = 44100) { return new Float32Array(Math.round(sec * sr)); }

/** 무작위(씨앗 고정) */
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

export function report(file) {
  const total = R.pass + R.fail;
  const pct = total ? (100 * R.pass) / total : 0;
  const out = { total, pass: R.pass, fail: R.fail, pct: +pct.toFixed(3), groups: R.groups, fails: R.fails };
  if (file) fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n합계 ${R.pass}/${total} 통과 (${pct.toFixed(3)}%)`);
  for (const [g, v] of Object.entries(R.groups)) console.log(`  ${v.fail ? '✗' : '✓'} ${g}: ${v.pass}/${v.pass + v.fail}`);
  if (R.fails.length) { console.log('\n실패 항목:'); for (const f of R.fails.slice(0, 80)) console.log(`  [${f.group}] ${f.name}${f.detail ? ' → ' + f.detail : ''}`); if (R.fails.length > 80) console.log(`  … 외 ${R.fails.length - 80}개`); }
  return out;
}
