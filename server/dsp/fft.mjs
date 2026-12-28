// 고속 푸리에 변환 도구 (의존성 없음)

/** 2의 거듭제곱 길이 복소 FFT (제자리 계산) */
export class FFT {
  constructor(n) {
    if (n & (n - 1)) throw new Error('FFT 길이는 2의 거듭제곱이어야 합니다: ' + n);
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    let bits = Math.log2(n) | 0;
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  /** 정방향: X[k] = sum x[n] e^{-2πi nk/N} */
  forward(re, im) {
    const n = this.n, rev = this.rev, cos = this.cos, sin = this.sin;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = cos[k], wi = -sin[k];
          const a = i + j, b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
}

/**
 * 길이 N = P × M (M은 2의 거듭제곱) 복소 FFT.
 * 보컬 분리 모델이 쓰는 7680(=15×512) 길이 변환용.
 */
export class MixedFFT {
  constructor(n) {
    let m = 1;
    while (n % (m * 2) === 0) m *= 2;
    this.n = n; this.m = m; this.p = n / m;
    this.fft = new FFT(m);
    this.cos = new Float64Array(n);
    this.sin = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.subRe = []; this.subIm = [];
    for (let r = 0; r < this.p; r++) {
      this.subRe.push(new Float64Array(m));
      this.subIm.push(new Float64Array(m));
    }
  }
  _sub(inRe, inIm, conj) {
    const { p, m } = this;
    for (let r = 0; r < p; r++) {
      const sr = this.subRe[r], si = this.subIm[r];
      if (inIm) {
        if (conj) for (let k = 0, j = r; k < m; k++, j += p) { sr[k] = inRe[j]; si[k] = -inIm[j]; }
        else for (let k = 0, j = r; k < m; k++, j += p) { sr[k] = inRe[j]; si[k] = inIm[j]; }
      } else {
        for (let k = 0, j = r; k < m; k++, j += p) { sr[k] = inRe[j]; si[k] = 0; }
      }
      this.fft.forward(sr, si);
    }
  }
  /** 실수 입력의 정방향 변환. 앞쪽 bins개만 계산 */
  forwardReal(input, outRe, outIm, bins) {
    const { p, m, n, cos, sin } = this;
    this._sub(input, null, false);
    const mask = m - 1;
    for (let k = 0; k < bins; k++) {
      const km = k & mask;
      let ar = 0, ai = 0, idx = 0;
      for (let r = 0; r < p; r++) {
        const yr = this.subRe[r][km], yi = this.subIm[r][km];
        const wr = cos[idx], wi = -sin[idx];
        ar += yr * wr - yi * wi;
        ai += yr * wi + yi * wr;
        idx += k; if (idx >= n) idx -= n;
      }
      outRe[k] = ar; outIm[k] = ai;
    }
  }
  /**
   * 한쪽 스펙트럼(0..N/2)에서 실수 신호를 복원.
   * specRe/specIm 길이 bins (나머지는 0), 출력 길이 N.
   */
  inverseReal(specRe, specIm, bins, out, fullRe, fullIm) {
    const { p, m, n, cos, sin } = this;
    fullRe.fill(0); fullIm.fill(0);
    const lim = Math.min(bins, n / 2 + 1);
    for (let k = 0; k < lim; k++) {
      fullRe[k] = specRe[k]; fullIm[k] = specIm[k];
      if (k > 0 && k < n / 2) { fullRe[n - k] = specRe[k]; fullIm[n - k] = -specIm[k]; }
    }
    // 역변환 = conj(FFT(conj(X)))/N, 실수부만 필요
    this._sub(fullRe, fullIm, true);
    const mask = m - 1, inv = 1 / n;
    for (let k = 0; k < n; k++) {
      const km = k & mask;
      let ar = 0, idx = 0;
      for (let r = 0; r < p; r++) {
        ar += this.subRe[r][km] * cos[idx] + this.subIm[r][km] * sin[idx];
        idx += k; if (idx >= n) idx -= n;
      }
      out[k] = ar * inv;
    }
  }
}

/** 실수 신호의 크기 스펙트럼 묶음(STFT). 반환: 프레임별 Float32Array(n/2+1) */
export function stftMag(x, nfft, hop, { window = 'hann', power = 1 } = {}) {
  const fft = new FFT(nfft);
  const win = new Float64Array(nfft);
  for (let i = 0; i < nfft; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nfft);
  const half = nfft / 2;
  const frames = Math.max(1, Math.floor((x.length + hop - 1) / hop));
  const out = new Array(frames);
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  for (let f = 0; f < frames; f++) {
    const start = f * hop - half;
    for (let i = 0; i < nfft; i++) {
      const j = start + i;
      re[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    const mag = new Float32Array(half + 1);
    for (let k = 0; k <= half; k++) {
      const v = Math.hypot(re[k], im[k]);
      mag[k] = power === 1 ? v : v * v;
    }
    out[f] = mag;
  }
  return out;
}
