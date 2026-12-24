/**
 * Loading and decoding of recorded sounds.
 *
 * A bank file is "CSB1", a uint32 header length, a JSON header, then every
 * recorded note as its own small MP3 or FLAC file. The whole bank is fetched
 * once; notes are decoded only when something needs them, and the least
 * recently used ones are dropped when they add up to a lot of memory.
 */

import { BANK_INFO } from './recorded';

export interface BankZone {
  /** MIDI note recorded (instruments). */
  n?: number;
  /** Piece index (kits). */
  p?: number;
  /** Strength, 0 is the softest. */
  v?: number;
  /** Alternate take. */
  t?: number;
  /** Tuning correction, cents. */
  c?: number;
  /** Level that puts this note at the common loudness, dB. */
  g: number;
  /** Length in frames at the bank's sample rate. */
  f: number;
  /** Loop start and end, frames. */
  ls?: number;
  le?: number;
  /** Byte offset and length inside the bank. */
  o: number;
  b: number;
}

export interface BankHeader {
  v: number;
  id: string;
  kind: 'ring' | 'hold' | 'short' | 'kit';
  sr: number;
  layers?: number;
  pieces?: Array<{ name: string; gm: number[]; cuts?: number[] }>;
  zones: BankZone[];
}

export interface Bank {
  header: BankHeader;
  data: ArrayBuffer;
  /** Byte where the first note starts. */
  base: number;
}

export interface Decoded {
  buffer: AudioBuffer;
  /** Seconds of padding before the recording really starts. */
  lead: number;
}

const MAGIC = 0x31425343; // "CSB1", little endian

export function parseBank(data: ArrayBuffer): Bank {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('That is not a sound bank.');
  const len = view.getUint32(4, true);
  if (8 + len > data.byteLength) throw new Error('The sound bank is cut short.');
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, len))) as BankHeader;
  const base = 8 + len;
  const last = header.zones.reduce((m, z) => Math.max(m, z.o + z.b), 0);
  if (base + last > data.byteLength) throw new Error('The sound bank is cut short.');
  return { header, data, base };
}

export function bankUrl(id: string): string {
  const info = BANK_INFO[id];
  return `/sounds/banks/${id}.bank${info?.rev ? `?v=${info.rev}` : ''}`;
}

type FetchBytes = (url: string) => Promise<ArrayBuffer>;
const overTheNetwork: FetchBytes = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The sound did not load (${res.status}).`);
  return res.arrayBuffer();
};

/**
 * MP3 decoders leave a short silence in front, and how much depends on the
 * browser. This is a click at a known place (sample 1220 at 44.1 kHz): decode it
 * once and the difference is that browser's padding.
 */
const PROBE_AT = 1220;
const PROBE_RATE = 44100;
const PROBE = '//sgxAADwAABpAAAACAAADSCgAAE8nQy/4nMK/wOYOZ4DJQPKfwy4BFgE6f4G8YG2YDTgAsf+BoAJ1EAxmy//+bkTDAg/oMyzxhgT7wTsCAIk7ACRw2sv8yhNKAo+I1b3/4IQgNLLJTyqtnz//4202NHg14NPUxBTUUzLjEwMFVVVf/7IsQ2gAYwlUAZGYAAvQwrAxuAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//sixD0DwAABpBwAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+yDEdAPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV';

/** Seconds of silence this browser's MP3 decoder adds in front. */
export async function decoderPadding(ctx: BaseAudioContext): Promise<number> {
  const bytes = Uint8Array.from(atob(PROBE), (c) => c.charCodeAt(0));
  const buf = await ctx.decodeAudioData(bytes.buffer);
  const x = buf.getChannelData(0);
  let hi = 0;
  let lo = 0;
  for (let i = 1; i < x.length; i++) { if (x[i] > x[hi]) hi = i; if (x[i] < x[lo]) lo = i; }
  const at = (hi + lo) / 2 / buf.sampleRate;
  const pad = at - PROBE_AT / PROBE_RATE;
  // Outside this window the probe was not decoded as expected; no padding is the safer guess.
  return pad > 0 && pad < 0.12 ? pad : 0;
}

const isFlac = (data: ArrayBuffer, at: number) => new DataView(data).getUint32(at, false) === 0x664c6143; // "fLaC"

/**
 * Coding leaves tiny differences between the two ends of a loop. Fade the last
 * 8 ms into what comes just before the loop start, so the jump back is seamless.
 */
export function smoothLoop(channels: Float32Array[], startFrame: number, endFrame: number, frames: number): void {
  const end = Math.round(endFrame);
  const n = Math.min(frames, Math.floor(startFrame) - 1, end - 1);
  // A decoder that returned less than the loop needs leaves nothing to smooth.
  if (n < 2 || channels.some((c) => c.length < end)) return;
  for (const c of channels) {
    const at = (pos: number) => { const i = Math.floor(pos); const f = pos - i; return (c[i] || 0) * (1 - f) + (c[i + 1] || 0) * f; };
    const tail = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const to = end - n + i;
      const t = (i + 1) / n;
      tail[i] = c[to] * (1 - t) + at(startFrame + (to - endFrame)) * t;
    }
    // Players read a sample or two past the loop end, so carry the start on for a few.
    const past = Array.from({ length: Math.min(8, c.length - end) }, (_, i) => at(startFrame + (end + i - endFrame)));
    c.set(tail, end - n);
    c.set(past, end);
  }
}

export class SoundStore {
  private banks = new Map<string, Promise<Bank>>();
  private ready = new Map<string, Bank>();
  private decoded = new Map<string, Decoded & { used: number; bytes: number }>();
  private decoding = new Map<string, Promise<Decoded>>();
  private pinned = new Map<string, Set<string>>();
  private padding: Promise<number> | null = null;
  private clock = 0;
  private bytes = 0;

  constructor(private fetchBytes: FetchBytes = overTheNetwork, private maxBytes = 320e6) {}

  /** The bank if it has already loaded. */
  peek(id: string): Bank | undefined { return this.ready.get(id); }

  load(id: string): Promise<Bank> {
    let p = this.banks.get(id);
    if (!p) {
      p = this.fetchBytes(bankUrl(id)).then((data) => {
        const bank = parseBank(data);
        this.ready.set(id, bank);
        return bank;
      });
      this.banks.set(id, p);
      // A failed load must not stick: the next try fetches again.
      p.catch(() => { this.banks.delete(id); });
    }
    return p;
  }

  private key(bank: string, index: number, rate: number): string { return `${bank}#${index}@${rate}`; }

  get(bank: string, index: number, rate: number): Decoded | undefined {
    const hit = this.decoded.get(this.key(bank, index, rate));
    if (hit) hit.used = ++this.clock;
    return hit;
  }

  /** Decode one note of a loaded bank at the context's sample rate. */
  decode(ctx: BaseAudioContext, bank: Bank, index: number): Promise<Decoded> {
    const rate = ctx.sampleRate;
    const key = this.key(bank.header.id, index, rate);
    const hit = this.decoded.get(key);
    if (hit) { hit.used = ++this.clock; return Promise.resolve(hit); }
    let p = this.decoding.get(key);
    if (!p) {
      const z = bank.header.zones[index];
      // decodeAudioData empties the array it is given, so it gets its own copy.
      const bytes = bank.data.slice(bank.base + z.o, bank.base + z.o + z.b);
      const flac = isFlac(bank.data, bank.base + z.o);
      this.padding ??= decoderPadding(ctx).catch(() => 0);
      p = Promise.all([ctx.decodeAudioData(bytes), flac ? 0 : this.padding]).then(([buffer, lead]) => {
        if (z.ls !== undefined && z.le !== undefined) {
          const frame = (n: number) => (lead + n / bank.header.sr) * buffer.sampleRate;
          smoothLoop(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), frame(z.ls), frame(z.le), Math.round(buffer.sampleRate * 0.008));
        }
        const d = { buffer, lead, used: ++this.clock, bytes: buffer.length * buffer.numberOfChannels * 4 };
        this.decoded.set(key, d);
        this.bytes += d.bytes;
        this.decoding.delete(key);
        this.trim();
        return d;
      }, (e) => { this.decoding.delete(key); throw e; });
      this.decoding.set(key, p);
    }
    return p;
  }

  /** Notes the open song plays stay decoded; everything else can be dropped. `owner` replaces its earlier list. */
  pin(keys: Iterable<{ bank: string; index: number }>, rate: number, owner = 'song'): void {
    this.pinned.set(owner, new Set([...keys].map((k) => this.key(k.bank, k.index, rate))));
  }

  private isPinned(key: string): boolean {
    for (const set of this.pinned.values()) if (set.has(key)) return true;
    return false;
  }

  private trim(): void {
    if (this.bytes <= this.maxBytes) return;
    const old = [...this.decoded.entries()].filter(([k]) => !this.isPinned(k)).sort((a, b) => a[1].used - b[1].used);
    for (const [k, d] of old) {
      if (this.bytes <= this.maxBytes * 0.85) break;
      this.decoded.delete(k);
      this.bytes -= d.bytes;
    }
  }

  get decodedBytes(): number { return this.bytes; }
}

let shared: SoundStore | null = null;

/** The one store the page uses, so live playback, previews and exports share decoded notes. */
export function soundStore(): SoundStore {
  if (!shared) {
    const gb = typeof navigator === 'undefined' ? 8 : Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory) || 4;
    shared = new SoundStore(overTheNetwork, gb >= 8 ? 420e6 : gb >= 4 ? 240e6 : 120e6);
  }
  return shared;
}

/** Tests swap in a store that reads from memory. */
export function setSoundStore(store: SoundStore | null): void { shared = store; }
