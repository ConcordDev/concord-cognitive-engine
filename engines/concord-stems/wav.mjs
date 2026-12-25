// Reading, writing and rate conversion for WAV files. No dependencies.
import fs from "node:fs";

/** Any PCM or float WAV as one Float32Array per channel. */
export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let fmt = null;
  let data = null;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString("latin1", p, p + 4);
    const size = b.readUInt32LE(p + 4);
    const at = p + 8;
    if (id === "fmt ") {
      let tag = b.readUInt16LE(at);
      if (tag === 0xfffe && size >= 26) tag = b.readUInt16LE(at + 24);
      fmt = { tag, channels: b.readUInt16LE(at + 2), rate: b.readUInt32LE(at + 4), bits: b.readUInt16LE(at + 14) };
    } else if (id === "data") data = b.subarray(at, Math.min(b.length, at + size));
    p = at + size + (size & 1);
  }
  if (!fmt || !data) throw new Error("WAV has no fmt or data chunk");
  const { tag, channels, rate, bits } = fmt;
  if (channels < 1) throw new Error("WAV has no channels");
  const read = {
    "3:32": (o) => data.readFloatLE(o),
    "3:64": (o) => data.readDoubleLE(o),
    "1:8": (o) => (data[o] - 128) / 128,
    "1:16": (o) => data.readInt16LE(o) / 32768,
    "1:24": (o) => data.readIntLE(o, 3) / 8388608,
    "1:32": (o) => data.readInt32LE(o) / 2147483648,
  }[`${tag}:${bits}`];
  if (!read) throw new Error(`unsupported WAV format tag=${tag} bits=${bits}`);
  const step = bits / 8;
  const frames = Math.floor(data.length / (step * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0, o = 0; i < frames; i++) for (let c = 0; c < channels; c++, o += step) out[c][i] = read(o);
  return { rate, channels: out };
}

export function writeWav(file, channels, rate) {
  const n = channels.length;
  const frames = channels[0].length;
  const bytes = frames * n * 4;
  const b = Buffer.alloc(44 + bytes);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + bytes, 4); b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(n, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * n * 4, 28); b.writeUInt16LE(n * 4, 32); b.writeUInt16LE(32, 34);
  b.write("data", 36, "latin1"); b.writeUInt32LE(bytes, 40);
  for (let i = 0, o = 44; i < frames; i++) for (let c = 0; c < n; c++, o += 4) b.writeFloatLE(channels[c][i], o);
  fs.writeFileSync(`${file}.tmp`, b);
  fs.renameSync(`${file}.tmp`, file);
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Rate conversion with a Kaiser-windowed sinc (about 90 dB stopband), exact output length. */
export function resample(x, from, to, frames = Math.round((x.length * to) / from)) {
  if (from === to) return x.length === frames ? x : Float32Array.from({ length: frames }, (_, i) => x[i] || 0);
  const g = gcd(from, to);
  const up = to / g;
  const down = from / g;
  const cut = Math.min(1, to / from) * 0.97;
  const half = Math.ceil(32 / cut);
  const beta = 9;
  const i0 = (v) => { let s = 1; let t = 1; for (let k = 1; k < 30; k++) { t *= (v / (2 * k)) ** 2; s += t; } return s; };
  const norm = i0(beta);
  const phases = new Map();
  const taps = (phase) => {
    let t = phases.get(phase);
    if (!t) {
      t = new Float64Array(half * 2);
      const f = phase / up;
      for (let k = 0; k < t.length; k++) {
        const d = k - half + 1 - f;
        const w = Math.abs(d) >= half ? 0 : i0(beta * Math.sqrt(1 - (d / half) ** 2)) / norm;
        t[k] = w * cut * (d === 0 ? 1 : Math.sin(Math.PI * cut * d) / (Math.PI * cut * d));
      }
      phases.set(phase, t);
    }
    return t;
  };
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const pos = i * down;
    const base = Math.floor(pos / up);
    const t = taps(pos % up);
    let s = 0;
    for (let k = 0, j = base - half + 1; k < t.length; k++, j++) if (j >= 0 && j < x.length) s += t[k] * x[j];
    out[i] = s;
  }
  return out;
}
