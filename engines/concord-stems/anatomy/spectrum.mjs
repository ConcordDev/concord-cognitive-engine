/** Small, dependency-free signal tools for taking a song apart. */
/** In-place complex FFT with the twiddle factors kept between calls. */
export class Fft {
  constructor(size) {
    this.size = size;
    const bits = Math.log2(size);
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
    this.rev = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) {
        if (i & (1 << b)) {
          r |= 1 << (bits - 1 - b);
        }
      }
      return r;
    });
    this.win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }
  /** Magnitudes of one Hann-windowed frame starting at `at`; samples outside the signal read as silence. */
  frame(x, at, out) {
    const { size: n, re, im, rev, win, cos, sin } = this;
    for (let i = 0; i < n; i++) {
      const j = at + i;
      re[rev[i]] = j >= 0 && j < x.length ? x[j] * win[i] : 0;
      im[i] = 0;
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let a = 0; a < n; a += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const i = a + k;
          const j = i + half;
          const xr = re[j] * cos[t] + im[j] * sin[t];
          const xi = im[j] * cos[t] - re[j] * sin[t];
          re[j] = re[i] - xr;
          im[j] = im[i] - xi;
          re[i] += xr;
          im[i] += xi;
        }
      }
    }
    for (let b = 0; b < out.length; b++) {
      out[b] = (Math.hypot(re[b], im[b]) * 2) / n;
    }
  }
}
/** One channel at a lower rate, for analysis only: averages neighbours, which is plenty below a quarter of the new rate. */
export function toMono(channels, factor = 1) {
  const n = Math.floor((channels[0]?.length || 0) / factor);
  const out = new Float32Array(n);
  const k = 1 / (factor * Math.max(1, channels.length));
  for (const c of channels) {
    for (let i = 0, j = 0; i < n; i++) {
      let s = 0;
      for (let f = 0; f < factor; f++) {
        s += c[j++];
      }
      out[i] += s * k;
    }
  }
  return out;
}
export const median = (list) => {
  if (!list.length) {
    return 0;
  }
  const s = Float64Array.from(list).sort();
  return s[s.length >> 1];
};
export const cosine = (a, b) => {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
};
export const db = (v) => 20 * Math.log10(Math.max(1e-6, v));
/** Root mean square between two times. */
export function level(x, rate, from, to) {
  const a = Math.max(0, Math.round(from * rate));
  const b = Math.min(x.length, Math.round(to * rate));
  if (b <= a) {
    return 0;
  }
  let s = 0;
  for (let i = a; i < b; i++) {
    s += x[i] * x[i];
  }
  return Math.sqrt(s / (b - a));
}
