// 가사 강제 정렬: "이 가사를 이 순서대로 불렀다"는 전제에서 음절마다 불린 시각을 찾는다.
// 다국어 음향 모델(MMS 강제 정렬, 로마자 31글자)을 CPU에서 돌리고, CTC 비터비로 글자 ↔ 시간 경로를 구한다.
// 받아쓰기와 달리 가사를 새로 지어내지 않으므로, 가사가 통째로 빠지거나 엉뚱한 곳에 붙는 일이 없다.

const VOCAB = { "'": 28, a: 4, b: 20, c: 23, d: 16, e: 6, f: 27, g: 17, h: 18, i: 5, j: 25, k: 14, l: 15, m: 13, n: 7, o: 8, p: 21, q: 29, r: 12, s: 11, t: 10, u: 9, v: 24, w: 22, x: 30, y: 19, z: 26 };
const V = 31, BLANK = 0, STRIDE = 320, SR = 16000;
export const FRAME_SEC = STRIDE / SR;

// 한글 자모 → 로마자 (유니코드 자모 이름 방식. 정렬 모델이 학습한 표기와 같다)
const LEAD = ['g', 'gg', 'n', 'd', 'dd', 'r', 'm', 'b', 'bb', 's', 'ss', '', 'j', 'jj', 'c', 'k', 't', 'p', 'h'];
const VOWEL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'weo', 'we', 'wi', 'yu', 'eu', 'yi', 'i'];
const TAIL = ['', 'g', 'gg', 'gs', 'n', 'nj', 'nh', 'd', 'l', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'b', 'bs', 's', 'ss', 'ng', 'j', 'c', 'k', 't', 'p', 'h'];
const KANA = { あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', を: 'o', ん: 'n', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po', ゃ: 'ya', ゅ: 'yu', ょ: 'yo', っ: '', ー: '' };

/** 가사 한 단위(음절) → { letters, vowelAt } 로마자 글자와 모음이 시작하는 글자 위치 */
export function romanize(s) {
  let out = '', vowelAt = -1;
  for (const ch of String(s)) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const c = code - 0xac00;
      const l = LEAD[Math.floor(c / 588)], v = VOWEL[Math.floor((c % 588) / 28)], t = TAIL[c % 28];
      if (vowelAt < 0) vowelAt = out.length + l.length;
      out += l + v + t;
    } else if (code >= 0x3041 && code <= 0x30ff) {
      const hira = code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : ch;
      const r = KANA[hira];
      if (r) { if (vowelAt < 0) vowelAt = out.length + Math.max(0, r.search(/[aeiou]/)); out += r; }
    } else {
      const lc = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      for (const q of lc) if (q in VOCAB) { if (vowelAt < 0 && 'aeiouy'.includes(q)) vowelAt = out.length; out += q; }
    }
  }
  return { letters: out, vowelAt: Math.max(0, vowelAt) };
}

// 겹받침이 자음 앞·끝에서 내는 소리, 받침이 끝에서 내는 대표 소리 (TAIL 번호 기준)
const T_ = Object.fromEntries(TAIL.map((t, i) => [t || '_', i]));
const TAIL_SPLIT = { gs: ['g', 's'], nj: ['n', 'j'], nh: ['n', 'h'], lg: ['l', 'g'], lm: ['l', 'm'], lb: ['l', 'b'], ls: ['l', 's'], lt: ['l', 't'], lp: ['l', 'p'], lh: ['l', 'h'], bs: ['b', 's'] };
const TAIL_ONE = { gs: 'g', nj: 'n', nh: 'n', lg: 'g', lm: 'm', lb: 'l', ls: 'l', lt: 'l', lp: 'b', lh: 'l', bs: 'b' };
const TAIL_END = { gg: 'g', k: 'g', s: 'd', ss: 'd', j: 'd', c: 'd', t: 'd', h: 'd', p: 'b' };
const NASAL = { g: 'ng', d: 'n', b: 'm' };
const LEAD_OF = { g: 'g', gg: 'gg', n: 'n', d: 'd', l: 'r', m: 'm', b: 'b', s: 's', ss: 'ss', j: 'j', c: 'c', k: 'k', t: 't', p: 'p' };
const ASPIRATE = { g: 'k', d: 't', b: 'p', j: 'c' };

/**
 * 가사 단위들을 소리 나는 대로 로마자로 바꾼다(한글만. 다른 글자는 romanize와 같다).
 * 연음(받침이 뒤 음절의 첫소리로 넘어감), 겹받침, 끝소리 규칙, 비음화, ㅎ 소리를 반영한다. 같은 줄 안에서만 이어 읽는다.
 */
export function pronounce(units) {
  const syl = units.map((u) => {
    const str = String(u.s);
    if (str.length !== 1) return null;
    const c = str.charCodeAt(0) - 0xac00;
    if (c < 0 || c > 11171) return null;
    return { l: LEAD[Math.floor(c / 588)], v: VOWEL[Math.floor((c % 588) / 28)], t: TAIL[c % 28], li: Math.floor(c / 588) };
  });
  for (let i = 0; i < syl.length; i++) {
    const a = syl[i]; if (!a || !a.t) continue;
    const b = syl[i + 1] && units[i + 1].line === units[i].line ? syl[i + 1] : null;
    if (b && b.li === 11) {
      // 뒤가 모음으로 시작: 받침(겹받침이면 뒤쪽 자음)이 넘어간다. ㅇ 받침은 넘어가지 않고, ㅎ은 사라진다
      if (a.t === 'ng') continue;
      const sp = TAIL_SPLIT[a.t];
      let move = sp ? sp[1] : a.t;
      a.t = sp ? sp[0] : '';
      if (move === 'h') { if (!sp) continue; move = sp[0]; a.t = ''; } // 좋아 → 조아, 많이 → 마니, 싫어 → 시러
      if (b.v === 'i' && (move === 'd' || move === 't')) move = move === 'd' ? 'j' : 'c'; // 굳이 → 구지, 같이 → 가치
      b.l = LEAD_OF[move] ?? move; b.li = -1;
      continue;
    }
    // 자음 앞이나 줄 끝: 겹받침은 하나만, 나머지는 대표 소리로
    const hTail = a.t === 'h' || a.t === 'nh' || a.t === 'lh';
    let t = TAIL_ONE[a.t] ?? a.t;
    if (hTail && b && ASPIRATE[b.l]) { b.l = ASPIRATE[b.l]; t = a.t === 'h' ? '' : t; } // 좋다 → 조타
    else if (b && b.l === 'h' && ASPIRATE[TAIL_END[t] ?? t]) { b.l = ASPIRATE[TAIL_END[t] ?? t]; b.li = -1; t = ''; } // 축하 → 추카
    else {
      t = TAIL_END[t] ?? t;
      if (b && (b.l === 'n' || b.l === 'm') && NASAL[t]) t = NASAL[t]; // 국물 → 궁물
      else if (b && b.l === 'r' && t === 'n') t = 'l'; // 신라 → 실라
      else if (b && b.l === 'n' && t === 'l') { b.l = 'r'; } // 설날 → 설랄
    }
    a.t = t;
  }
  return units.map((u, i) => {
    const x = syl[i];
    if (!x) return romanize(u.s);
    const t = x.t === 'l' ? 'l' : x.t;
    return { letters: x.l + x.v + t, vowelAt: x.l.length };
  });
}

let sessionPromise = null;
async function getSession(modelPath) {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import('onnxruntime-node');
      const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' });
      return { ort, session };
    })();
  }
  return sessionPromise;
}

/** 프레임(20ms)별 글자 로그 확률. 반환: { logp: Float32Array(T*31), T } */
export async function emissions(x16, modelPath, onProgress = () => {}) {
  const { ort, session } = await getSession(modelPath);
  const inName = session.inputNames.find((n) => /input/.test(n)) || session.inputNames[0];
  const needMask = session.inputNames.includes('attention_mask');
  const T = Math.floor(x16.length / STRIDE);
  const logp = new Float32Array(T * V);
  for (let t = 0; t < T; t++) logp[t * V + BLANK] = 0, logp.fill(-20, t * V + 1, (t + 1) * V);
  const CH = 25 * SR, CTX = 2 * SR; // 25초씩, 앞뒤 2초 문맥
  for (let cs = 0; cs < x16.length; cs += CH) {
    const ce = Math.min(x16.length, cs + CH);
    const a = Math.max(0, cs - CTX), b = Math.min(x16.length, ce + CTX);
    const n = b - a;
    if (n < 800) break;
    // 구간 정규화 (평균 0, 분산 1)
    let mean = 0; for (let i = a; i < b; i++) mean += x16[i]; mean /= n;
    let vr = 0; for (let i = a; i < b; i++) vr += (x16[i] - mean) ** 2; vr = Math.sqrt(vr / n) || 1;
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) buf[i] = (x16[a + i] - mean) / (vr + 1e-7);
    const feeds = { [inName]: new ort.Tensor('float32', buf, [1, n]) };
    if (needMask) feeds.attention_mask = new ort.Tensor('int64', BigInt64Array.from({ length: n }, () => 1n), [1, n]);
    const res = await session.run(feeds);
    const out = res[session.outputNames[0]];
    const [, tt, vv] = out.dims;
    const d = out.data;
    const g0 = Math.round(a / STRIDE);
    for (let t = 0; t < tt; t++) {
      const g = g0 + t;
      if (g < Math.floor(cs / STRIDE) || g >= Math.ceil(ce / STRIDE) || g >= T) continue;
      let mx = -Infinity; for (let k = 0; k < vv; k++) if (d[t * vv + k] > mx) mx = d[t * vv + k];
      let sum = 0; for (let k = 0; k < vv; k++) sum += Math.exp(d[t * vv + k] - mx);
      const lz = mx + Math.log(sum);
      for (let k = 0; k < V; k++) logp[g * V + k] = d[t * vv + k] - lz;
    }
    onProgress(ce / x16.length);
  }
  return { logp, T };
}

/**
 * CTC 강제 정렬. tokens: 글자 번호 배열. 반환: 글자마다 { start, end(프레임), score(평균 로그 확률) } (건너뛴 줄의 글자는 start = -1)
 * mask: 프레임별 0/1 (0이면 노래가 없는 구간이라 글자를 놓지 않는다)
 * lineOf: 글자마다 가사 줄 번호. 주어지면 "부르지 않은 줄"을 통째로 건너뛸 수 있다.
 */
export function ctcAlign(logp, T, tokens, mask = null, lineOf = null, skipChar = null, extra = null) {
  // extra.anchor: 글자마다 받아쓰기가 들은 때(프레임, 없으면 -1). 그때에서 멀리 떨어진 자리에 놓이면 값을 치른다(상한 있음)
  // extra.voiced: 프레임마다 노래가 있는지(0/1). 줄과 줄 사이의 쉼이 노래 위에 놓이면 값을 치른다(가사로 설명되지 않은 노래)
  const anchor = extra?.anchor || null, voicedF = extra?.voiced || null;
  const A_TOL = extra?.anchorTol ?? 10, A_LAM = extra?.anchorLam ?? 0.05, A_CAP = extra?.anchorCap ?? 2, V_PEN = extra?.voicedPen ?? 0;
  const S = tokens.length, Z = 2 * S + 1;
  if (!S || T < 2) return null;
  const NEG = -1e30, MAXSKIP = 8;
  const SKIP_CHAR = skipChar ?? +(process.env.ALIGN_SKIP_CHAR || 3), SKIP_BASE = 4; // 줄을 건너뛰는 값: 글자 수에 비례 (긴 줄일수록 함부로 건너뛰지 않는다)
  // 줄마다 첫 글자 상태와 마지막 글자 상태
  const lines = [];
  if (lineOf) {
    for (let k = 0; k < S; k++) {
      const L = lineOf[k];
      if (!lines.length || lines[lines.length - 1].id !== L) lines.push({ id: L, first: 2 * k + 1, last: 2 * k + 1 });
      else lines[lines.length - 1].last = 2 * k + 1;
    }
  }
  const cumTok = [0]; lines.forEach((ln) => cumTok.push(cumTok[cumTok.length - 1] + ((ln.last - ln.first) >> 1) + 1));
  const skipCost = (a, b) => SKIP_BASE + SKIP_CHAR * (cumTok[b] - cumTok[a]); // 줄 a..b-1 을 건너뛰는 값
  const lineStartOf = new Int32Array(Z).fill(-1); // 상태 → 줄 번호(그 줄의 첫 글자 상태일 때)
  lines.forEach((ln, i) => { lineStartOf[ln.first] = i; });
  let prev = new Float32Array(Z).fill(NEG), cur = new Float32Array(Z);
  const back = new Uint8Array(T * Z); // 0: 그대로, 1: 한 칸 전, 2: 두 칸 전, 10+2m: m+1줄 건너뛰고 앞 줄의 끝 글자에서, 11+2m: 앞 줄 뒤의 쉼에서
  // 한 줄 안의 쉼은 조금씩 값을 치른다(1초에 약 1.5). 한 줄의 음절이 여러 군데로 흩어지지 않게 한다.
  const INLINE = +(process.env.ALIGN_INLINE || 0.03);
  const inLine = new Uint8Array(Z);
  if (lineOf) for (let k = 1; k < S; k++) if (lineOf[k] === lineOf[k - 1]) inLine[2 * k] = 1;
  const em = (t, z) => {
    if (z % 2 === 0) return logp[t * V + BLANK] - (inLine[z] ? INLINE : voicedF && voicedF[t] ? V_PEN : 0);
    if (mask && !mask[t]) return NEG;
    const k = (z - 1) >> 1;
    let e = logp[t * V + tokens[k]];
    if (anchor && anchor[k] >= 0) { const d = Math.abs(t - anchor[k]) - A_TOL; if (d > 0) e -= Math.min(A_CAP, A_LAM * d); }
    return e;
  };
  prev[0] = em(0, 0); prev[1] = em(0, 1);
  for (let i = 1; i < Math.min(lines.length, MAXSKIP + 1); i++) prev[lines[i].first] = em(0, lines[i].first) - skipCost(0, i);
  for (let t = 1; t < T; t++) {
    cur.fill(NEG);
    for (let z = 0; z < Z; z++) {
      let best = prev[z], bk = 0;
      if (z > 0 && prev[z - 1] > best) { best = prev[z - 1]; bk = 1; }
      if (z > 1 && z % 2 === 1 && tokens[(z - 1) >> 1] !== tokens[(z - 3) >> 1] && prev[z - 2] > best) { best = prev[z - 2]; bk = 2; }
      const li = lineStartOf[z];
      if (li >= 0) {
        // 처음 몇 줄을 건너뛰고 시작
        if (li <= MAXSKIP && li > 0) { const c = prev[0] - skipCost(0, li); if (c > best) { best = c; bk = 9; } }
        for (let m = 0; m < MAXSKIP && li - 2 - m >= 0; m++) {
          const src = lines[li - 2 - m], pen = skipCost(li - 1 - m, li);
          if (prev[src.last] - pen > best) { best = prev[src.last] - pen; bk = 10 + 2 * m; }
          if (prev[src.last + 1] - pen > best) { best = prev[src.last + 1] - pen; bk = 11 + 2 * m; }
        }
      }
      if (best <= NEG) continue;
      const e = em(t, z);
      if (e <= NEG) continue;
      cur[z] = best + e;
      back[t * Z + z] = bk;
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  // 끝: 마지막 글자(또는 그 뒤 쉼). 뒤쪽 줄을 건너뛰고 끝낼 수도 있다
  let z = prev[Z - 1] >= prev[Z - 2] ? Z - 1 : Z - 2, bestEnd = prev[z];
  for (let i = lines.length - 2, m = 1; i >= 0 && m <= MAXSKIP; i--, m++) {
    for (const cand of [lines[i].last, lines[i].last + 1]) if (prev[cand] - skipCost(i + 1, lines.length) > bestEnd) { bestEnd = prev[cand] - skipCost(i + 1, lines.length); z = cand; }
  }
  if (bestEnd <= NEG / 2) return null;
  const out = tokens.map(() => ({ start: -1, end: -1, score: 0, n: 0 }));
  for (let t = T - 1; t >= 0; t--) {
    if (z % 2 === 1) {
      const k = (z - 1) >> 1, o = out[k];
      if (o.end < 0) o.end = t + 1;
      o.start = t; o.score += logp[t * V + tokens[k]]; o.n++;
    }
    const bk = back[t * Z + z];
    if (bk <= 2) z -= bk;
    else if (bk === 9) z = 0;
    else { const li = lineStartOf[z], m = (bk - 10) >> 1, src = lines[li - 2 - m]; z = src.last + ((bk - 10) & 1); }
  }
  for (const o of out) o.score = o.n ? o.score / o.n : -20;
  return out;
}

/**
 * 가사 음절마다 불린 시각을 구한다.
 * @param units parseLyrics 결과
 * @param {{midi:Float32Array, hopSec:number}} [track] 음높이 추적 결과(노래가 있는 구간만 쓰기 위함)
 * @returns {Promise<{times:{t:number|null, end?:number, conf:number, score?:number}[], meanScore:number}>}
 */
export async function alignLyricsAudio(x16, units, modelPath, { track = null, emis = null, onProgress = () => {}, words = null, anchorTimes = null, v2 = true, g2p = true, ...tune } = {}) {
  const { logp, T } = emis || await emissions(x16, modelPath, onProgress);
  const tokens = [], owner = [], vowelIdx = [];
  const roman = g2p ? pronounce(units) : units.map((u) => romanize(u.s));
  const lineOf = [];
  roman.forEach((r, ui) => {
    vowelIdx[ui] = tokens.length + Math.min(r.vowelAt, Math.max(0, r.letters.length - 1));
    for (const ch of r.letters) { tokens.push(VOCAB[ch]); owner.push(ui); lineOf.push(units[ui].line ?? 0); }
  });
  // 노래가 있는 구간(음높이가 잡힌 곳과 그 앞뒤 0.25초)만 글자를 놓을 수 있다
  let mask = null;
  if (track) {
    mask = new Uint8Array(T);
    const pad = Math.round(0.25 / FRAME_SEC);
    for (let i = 0; i < track.midi.length; i++) {
      if (track.midi[i] !== track.midi[i]) continue;
      const g = Math.round((i * track.hopSec) / FRAME_SEC);
      for (let q = Math.max(0, g - pad); q <= Math.min(T - 1, g + pad); q++) mask[q] = 1;
    }
  }
  // 받아쓰기가 들은 때(음절별)를 길잡이로 쓴다: 앞뒤 음절과 순서·간격이 맞는 것만
  let extra = null;
  if (v2) {
    const anchor = new Int32Array(tokens.length).fill(-1);
    if (anchorTimes) {
      const ok = (i) => anchorTimes[i] && anchorTimes[i].t != null && anchorTimes[i].conf >= 0.6;
      for (let k = 0; k < tokens.length; k++) {
        const ui = owner[k];
        if (!ok(ui)) continue;
        const a = anchorTimes[ui].t;
        const near = (j) => j >= 0 && j < units.length && ok(j) && Math.abs(anchorTimes[j].t - a) < 3;
        if (near(ui - 1) || near(ui + 1)) anchor[k] = Math.round(a / FRAME_SEC);
      }
    }
    // 노래가 또렷이 있는 프레임(0.15초 넘게 이어진 소리)
    let voiced = null;
    if (track) {
      voiced = new Uint8Array(T);
      const minRun = Math.round(0.15 / track.hopSec);
      for (let i = 0; i < track.midi.length;) {
        if (track.midi[i] !== track.midi[i]) { i++; continue; }
        let j = i; while (j < track.midi.length && track.midi[j] === track.midi[j]) j++;
        if (j - i >= minRun) for (let g = Math.round((i * track.hopSec) / FRAME_SEC); g <= Math.min(T - 1, Math.round((j * track.hopSec) / FRAME_SEC)); g++) voiced[g] = 1;
        i = j;
      }
    }
    extra = { anchor, voiced, ...tune };
  }
  const SK = v2 ? (tune.skipChar ?? 1000) : null;
  const al = ctcAlign(logp, T, tokens, mask, lineOf, SK, extra) || ctcAlign(logp, T, tokens, null, lineOf, SK, extra);
  if (al) {
    // 줄 단위 정보
    const L = [];
    for (let k = 0; k < tokens.length; k++) {
      if (!L.length || lineOf[k] !== lineOf[L[L.length - 1].a]) L.push({ a: k, b: k + 1 }); else L[L.length - 1].b = k + 1;
    }
    const sungLine = (ln) => al[ln.a].start >= 0;
    const lineScore = (ln) => { let q = 0; for (let k = ln.a; k < ln.b; k++) q += al[k].score; return q / (ln.b - ln.a); };
    // 창 [f0, f1) 안에서 줄 묶음 [la, lb) 을 다시 맞춘다
    const local = (la, lb, f0, f1, skipChar) => {
      f0 = Math.max(0, f0); f1 = Math.min(T, f1);
      const a = L[la].a, b = L[lb - 1].b;
      if (f1 - f0 < (b - a) + 2) return null;
      const r = ctcAlign(logp.subarray(f0 * V, f1 * V), f1 - f0, tokens.slice(a, b), mask ? mask.subarray(f0, f1) : null, lineOf.slice(a, b), skipChar || 1000);
      if (!r) return null;
      return r.map((q) => (q.start < 0 ? q : { ...q, start: q.start + f0, end: q.end + f0 }));
    };
    const meanOf = (r) => { let q = 0, n = 0; for (const x of r) if (x.start >= 0) { q += x.score; n++; } return n ? q / n : -20; };
    const sec = (x) => Math.round(x / FRAME_SEC);
    const prevEnd = (li) => { for (let i = li - 1; i >= 0; i--) if (sungLine(L[i])) return al[L[i].b - 1].end; return 0; };
    const nextStart = (li) => { for (let i = li + 1; i < L.length; i++) if (sungLine(L[i])) return al[L[i].a].start; return T; };
    // (1) 한 줄이 둘로 갈라져 멀리 떨어진 경우(가사에 없는 반복 구절에 앞부분이 붙은 경우): 한쪽으로 모아 본다
    for (let li = 0; li < L.length; li++) {
      const ln = L[li];
      if (!sungLine(ln)) continue;
      let gapK = -1, gap = 0;
      for (let k = ln.a + 1; k < ln.b; k++) { const g = al[k].start - al[k - 1].end; if (g > gap) { gap = g; gapK = k; } }
      if (gap < sec(5)) continue;
      const per = 0.3; // 글자 하나에 넉넉히 0.3초
      const c1 = local(li, li + 1, al[ln.a].start - sec(0.3), Math.min(al[gapK - 1].end + sec(1 + per * (ln.b - gapK)), nextStart(li)));
      const c2 = local(li, li + 1, Math.max(al[gapK].start - sec(1 + per * (gapK - ln.a)), prevEnd(li)), nextStart(li));
      let best = null, bs = -3; // 한데 모아도 충분히 또렷하면 모은 쪽을 택한다
      for (const c of [c1, c2]) if (c) { const m = meanOf(c); let g2 = 0; for (let k = 1; k < c.length; k++) g2 = Math.max(g2, c[k].start - c[k - 1].end); if (m > bs && g2 < sec(5)) { bs = m; best = c; } }
      if (best) for (let k = ln.a; k < ln.b; k++) al[k] = best[k - ln.a];
    }
    // (2) 건너뛴 줄: 앞뒤로 맞춰진 줄 사이의 빈 구간에서 다시 찾아본다 (또렷이 들리는 줄만 받아들인다)
    for (let li = 0; li < L.length; li++) {
      if (sungLine(L[li])) continue;
      let lj = li; while (lj < L.length && !sungLine(L[lj])) lj++;
      const f0 = prevEnd(li), f1 = lj < L.length ? al[L[lj].a].start : T;
      const r = local(li, lj, f0, f1, 6);
      if (r) {
        const base = L[li].a;
        for (let q = li; q < lj; q++) {
          const seg = r.slice(L[q].a - base, L[q].b - base);
          if (seg[0].start >= 0 && meanOf(seg) > -3.5) for (let k = L[q].a; k < L[q].b; k++) al[k] = seg[k - L[q].a];
        }
      }
      li = lj;
    }
  }
  const times = units.map(() => ({ t: null, conf: 0 }));
  if (!al) return { times, meanScore: -20 };
  const first = new Map(), last = new Map(), sc = new Map();
  al.forEach((a, k) => { const ui = owner[k]; if (!first.has(ui)) first.set(ui, k); last.set(ui, k); sc.set(ui, (sc.get(ui) || 0) + a.score); });
  let tot = 0, cnt = 0;
  units.forEach((u, ui) => {
    if (!first.has(ui)) return;
    const k0 = first.get(ui), k1 = last.get(ui);
    if (al[k0].start < 0 || al[vowelIdx[ui]].start < 0) { times[ui] = { t: null, conf: 0, skipped: true }; return; } // 부르지 않은 줄
    const score = sc.get(ui) / (k1 - k0 + 1);
    const tStart = al[k0].start * FRAME_SEC, tVowel = Math.min(al[vowelIdx[ui]].start * FRAME_SEC, tStart + 0.2); // 첫소리는 길어야 0.2초
    times[ui] = { t: tVowel, start: tStart, end: al[k1].end * FRAME_SEC, score, conf: score > -3 ? 1 : score > -6 ? 0.6 : 0.3 };
    tot += score; cnt++;
  });
  // 부르지 않은 줄 가려내기: 가사에는 있지만 노래에 없는 줄은 억지로 놓으면 한곳에 몰리거나(음절당 시간이 너무 짧다) 노래가 없는 자리에 놓인다.
  // 글자가 또렷이 들리지 않았고, 받아쓰기도 그 줄을 듣지 못했을 때만 '부르지 않음'으로 본다.
  const unsung = [];
  if (v2) {
    const hop = track ? track.hopSec : 0;
    let i = 0;
    while (i < units.length) {
      let j = i; while (j < units.length && units[j].line === units[i].line) j++;
      const tm = times.slice(i, j).filter((x) => x.t !== null);
      if (tm.length === j - i && j - i >= 2) {
        const t0 = tm[0].start, t1 = tm[tm.length - 1].end, score = tm.reduce((a, x) => a + x.score, 0) / tm.length, rate = (t1 - t0) / (j - i);
        let vf = 1;
        if (track) { let v = 0, n = 0; for (let q = Math.round(t0 / hop); q < Math.round(t1 / hop) && q < track.midi.length; q++) { n++; if (track.midi[q] === track.midi[q]) v++; } vf = n ? v / n : 0; }
        let heard = 0; if (anchorTimes) for (let k = i; k < j; k++) if (anchorTimes[k] && anchorTimes[k].t != null && anchorTimes[k].conf >= 0.6 && Math.abs(anchorTimes[k].t - (t0 + t1) / 2) < Math.max(4, t1 - t0)) heard++;
        const bad = score < (tune.unsungScore ?? -4.5) && (rate < (tune.unsungRate ?? 0.12) || vf < 0.3) && heard < (j - i) * 0.5;
        if (bad) { unsung.push({ line: units[i].line, t0, t1, score: +score.toFixed(2), rate: +rate.toFixed(3), voiced: +vf.toFixed(2), heard }); for (let k = i; k < j; k++) { tot -= times[k].score; cnt--; times[k] = { t: null, conf: 0, skipped: true }; } }
      }
      i = j;
    }
  }
  return { times, meanScore: cnt ? tot / cnt : -20, unsung };
}
