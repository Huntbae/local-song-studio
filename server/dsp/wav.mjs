// WAV 읽기/쓰기와 표본화 주파수 변환
import fs from 'node:fs/promises';

/** WAV 버퍼를 읽어 채널별 Float32Array로 돌려준다 */
export function decodeWav(buf) {
  if (!buf || buf.byteLength < 12) throw new Error('WAV 파일이 아닙니다');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('WAV 파일이 아닙니다');
  let pos = 12, fmt = null, dataOff = -1, dataLen = 0;
  while (pos + 8 <= buf.byteLength) {
    const id = tag(pos);
    let size = dv.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.byteLength) throw new Error('WAV 구조를 읽을 수 없습니다');
      fmt = {
        format: dv.getUint16(body, true),
        channels: dv.getUint16(body + 2, true),
        sampleRate: dv.getUint32(body + 4, true),
        bits: dv.getUint16(body + 14, true),
      };
      if (fmt.format === 0xfffe && size >= 26 && body + 26 <= buf.byteLength) fmt.format = dv.getUint16(body + 24, true);
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, buf.byteLength - body);
      break;
    }
    pos = body + size + (size & 1);
  }
  if (!fmt || dataOff < 0) throw new Error('WAV 구조를 읽을 수 없습니다');
  const { channels: nch, bits, format } = fmt;
  // 머리말 값이 이상하면(채널 0개, 표본화 주파수 0 등) 읽지 않는다. 그대로 읽으면 끝없이 돌거나 잡음이 된다
  const okBits = format === 3 ? [32, 64] : format === 1 ? [8, 16, 24, 32] : [];
  if (!okBits.includes(bits)) throw new Error(format === 1 || format === 3 ? '지원하지 않는 WAV 비트 수: ' + bits : '지원하지 않는 WAV 형식입니다 (' + format + ')');
  if (!(nch >= 1 && nch <= 16)) throw new Error('지원하지 않는 WAV 채널 수: ' + nch);
  if (!(fmt.sampleRate >= 2000 && fmt.sampleRate <= 384000)) throw new Error('지원하지 않는 WAV 표본화 주파수: ' + fmt.sampleRate);
  const bytes = bits / 8;
  const frames = Math.floor(dataLen / (bytes * nch));
  const chans = [];
  for (let c = 0; c < nch; c++) chans.push(new Float32Array(frames));
  let o = dataOff;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      let v;
      if (format === 3) v = bits === 64 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
      else if (bits === 16) v = dv.getInt16(o, true) / 32768;
      else if (bits === 24) v = ((dv.getInt8(o + 2) << 16) | (dv.getUint8(o + 1) << 8) | dv.getUint8(o)) / 8388608;
      else if (bits === 32) v = dv.getInt32(o, true) / 2147483648;
      else if (bits === 8) v = (dv.getUint8(o) - 128) / 128;
      else throw new Error('지원하지 않는 WAV 비트 수: ' + bits);
      chans[c][i] = v;
      o += bytes;
    }
  }
  return { sampleRate: fmt.sampleRate, channels: chans };
}

export async function readWav(file) {
  return decodeWav(await fs.readFile(file));
}

/** 16비트 WAV 버퍼 만들기 */
export function encodeWav(channels, sampleRate) {
  const nch = channels.length, frames = channels[0].length;
  const buf = Buffer.alloc(44 + frames * nch * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * nch * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(nch, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * nch * 2, 28);
  buf.writeUInt16LE(nch * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * nch * 2, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      let v = channels[c][i];
      v = v > 1 ? 1 : v < -1 ? -1 : v;
      buf.writeInt16LE(Math.round(v * 32767), o);
      o += 2;
    }
  }
  return buf;
}

export async function writeWav(file, channels, sampleRate) {
  await fs.writeFile(file, encodeWav(channels, sampleRate));
}

/** 창함수 sinc 보간으로 표본화 주파수 변환 */
const HALF_TAPS = 16, KRES = 512;
let kernelTable = null;
function kernel() {
  if (kernelTable) return kernelTable;
  kernelTable = new Float32Array(HALF_TAPS * KRES + 2);
  for (let i = 0; i <= HALF_TAPS * KRES; i++) {
    const u = i / KRES;
    const a = Math.PI * u * 0.94;
    const s = u < 1e-9 ? 1 : Math.sin(a) / a;
    const w = 0.5 + 0.5 * Math.cos((Math.PI * u) / HALF_TAPS);
    kernelTable[i] = s * w;
  }
  return kernelTable;
}
export function resample(x, from, to) {
  if (from === to) return x;
  const ratio = to / from;
  const outLen = Math.floor(x.length * ratio);
  const out = new Float32Array(outLen);
  const table = kernel();
  const stretch = ratio < 1 ? 1 / ratio : 1;
  const inv = 1 / ratio;
  const width = Math.ceil(HALF_TAPS * stretch);
  const scale = KRES / stretch;
  const maxIdx = HALF_TAPS * KRES;
  const n = x.length;
  for (let i = 0; i < outLen; i++) {
    const pos = i * inv;
    const ip = Math.floor(pos);
    let j0 = ip - width + 1, j1 = ip + width;
    if (j0 < 0) j0 = 0;
    if (j1 >= n) j1 = n - 1;
    let acc = 0, norm = 0;
    for (let j = j0; j <= j1; j++) {
      let u = (j - pos) * scale;
      if (u < 0) u = -u;
      const k = (u + 0.5) | 0;
      if (k >= maxIdx) continue;
      const v = table[k];
      acc += x[j] * v; norm += v;
    }
    out[i] = norm ? acc / norm : 0;
  }
  return out;
}

export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length, out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i];
  const g = 1 / channels.length;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}
