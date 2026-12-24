/**
 * Reference track A/B on the master.
 *
 * A reference is a finished song the engineer compares the mix against. It
 * lives only in this session: it is never saved with the project and never
 * reaches an export, because the offline render builds its own graph and
 * never sees this player.
 *
 *   mix  → mixOut ──┐
 *                    ├→ speakers      A = mix, B = reference
 *   ref  → refOut ──┘
 *
 * Switching A/B crossfades the two outputs over a few milliseconds so the
 * switch doesn't click. With loudness match on, the reference is turned
 * up or down to the mix's integrated loudness, so the comparison is about
 * tone and balance, not which one is louder.
 */

import { integratedLoudness } from './dsp/loudness';

/** Largest gain change loudness match will apply, either way. */
export const REF_MATCH_LIMIT_DB = 24;
/** Crossfade time for the A/B switch. */
export const REF_FADE_SEC = 0.012;
/** How far the reference may drift from the song position before it restarts. */
export const REF_RESYNC_SEC = 0.15;
/** Largest reference file read into memory. */
export const REF_MAX_BYTES = 200 * 1024 * 1024;
export const REF_OFFSET_LIMIT_SEC = 60;

/**
 * Gain in dB that brings the reference to the mix's loudness. 0 when either
 * loudness is unknown, so an unmeasured reference plays at its own level.
 */
export function matchGainDb(mixLufs: number, refLufs: number): number {
  if (!Number.isFinite(mixLufs) || !Number.isFinite(refLufs)) return 0;
  const d = mixLufs - refLufs;
  return Math.max(-REF_MATCH_LIMIT_DB, Math.min(REF_MATCH_LIMIT_DB, d));
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);

export function clampOffset(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(-REF_OFFSET_LIMIT_SEC, Math.min(REF_OFFSET_LIMIT_SEC, Math.round(sec * 10) / 10));
}

/** Integrated LUFS of a decoded buffer (−Infinity for silence). */
export function bufferLufs(buf: Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData' | 'sampleRate'>): number {
  const chans: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
  return integratedLoudness(chans, buf.sampleRate);
}

export interface ReferenceInfo {
  name: string;
  lufs: number;
  durationSec: number;
}

/** What the A/B panel needs; the live engine provides it. */
export interface ReferenceControl {
  load(name: string, data: ArrayBuffer): Promise<ReferenceInfo>;
  clear(): void;
  info(): ReferenceInfo | null;
  isActive(): boolean;
  setActive(on: boolean): void;
  isMatch(): boolean;
  setMatch(on: boolean): void;
  offset(): number;
  setOffset(sec: number): void;
  /** Gain the reference plays at right now, in dB. */
  gainDb(): number;
  /** Whether the mix has been measured, so loudness match has something to match. */
  mixMeasured(): boolean;
  /** The loaded song itself, for matching a master to it. */
  audio?(): { channels: Float32Array[]; sampleRate: number } | null;
}

type Ctx = Pick<BaseAudioContext, 'currentTime' | 'createGain' | 'createBufferSource'>;
type Gain = Pick<GainNode, 'gain' | 'connect' | 'disconnect'>;

function ramp(g: Gain, value: number, at: number) {
  const p = g.gain;
  if (typeof p.cancelScheduledValues === 'function') p.cancelScheduledValues(at);
  if (typeof p.setValueAtTime === 'function' && typeof p.linearRampToValueAtTime === 'function') {
    p.setValueAtTime(p.value, at);
    p.linearRampToValueAtTime(value, at + REF_FADE_SEC);
  } else {
    p.value = value;
  }
}

export class ReferencePlayer {
  private buf: AudioBuffer | null = null;
  private meta: ReferenceInfo | null = null;
  private src: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private startPos = 0;
  private active = false;
  private match = true;
  private offsetSec = 0;
  private mixLufs = -Infinity;
  readonly out: Gain;

  constructor(private ctx: Ctx, destination: AudioNode, private mixOut: Gain) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);
  }

  loadBuffer(name: string, buf: AudioBuffer): ReferenceInfo {
    this.stop();
    this.buf = buf;
    this.meta = { name: name.slice(0, 120), lufs: bufferLufs(buf), durationSec: buf.duration };
    this.applyGain();
    return this.meta;
  }

  clear(): void {
    this.stop();
    this.buf = null;
    this.meta = null;
    this.setActive(false);
  }

  info(): ReferenceInfo | null { return this.meta; }
  audio(): { channels: Float32Array[]; sampleRate: number } | null {
    const buf = this.buf;
    if (!buf) return null;
    return { sampleRate: buf.sampleRate, channels: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)) };
  }
  isActive(): boolean { return this.active; }
  isMatch(): boolean { return this.match; }
  offset(): number { return this.offsetSec; }
  mixMeasured(): boolean { return Number.isFinite(this.mixLufs); }

  setMatch(on: boolean): void { this.match = on; this.applyGain(); }

  setOffset(sec: number): void {
    this.offsetSec = clampOffset(sec);
  }

  /** Latest integrated loudness of the mix; unknown readings keep the last good one. */
  setMixLufs(lufs: number): void {
    if (!Number.isFinite(lufs) || Math.abs(lufs - this.mixLufs) < 0.05) return;
    this.mixLufs = lufs;
    this.applyGain();
  }

  gainDb(): number { return this.match && this.meta ? matchGainDb(this.mixLufs, this.meta.lufs) : 0; }

  /** B on: hear the reference, mute the mix. B off: back to the mix. */
  setActive(on: boolean): void {
    const next = on && !!this.buf;
    this.active = next;
    const at = this.ctx.currentTime;
    ramp(this.mixOut, next ? 0 : 1, at);
    ramp(this.out, next ? dbToGain(this.gainDb()) : 0, at);
  }

  private applyGain(): void {
    if (this.active) ramp(this.out, dbToGain(this.gainDb()), this.ctx.currentTime);
  }

  /** Start under the song: `songSec` is the song time heard at context time `when`. */
  start(when: number, songSec: number): void {
    this.stop();
    if (!this.buf) return;
    const pos = songSec + this.offsetSec;
    if (pos >= this.buf.duration) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buf;
    src.connect(this.out as unknown as AudioNode);
    // A negative position means the reference starts later in the song.
    if (pos < 0) src.start(when - pos, 0);
    else src.start(when, pos);
    this.src = src;
    this.startedAt = when;
    this.startPos = pos;
  }

  stop(): void {
    if (!this.src) return;
    try { this.src.stop(); } catch { /* never started */ }
    try { this.src.disconnect(); } catch { /* already gone */ }
    this.src = null;
  }

  get playing(): boolean { return !!this.src; }

  /** Reference position (seconds) at context time `now`. */
  positionAt(now: number): number { return this.startPos + (now - this.startedAt); }

  /**
   * Keep the reference under the song after a loop wrap or a tempo change.
   * Returns true when it restarted.
   */
  resync(now: number, songSec: number): boolean {
    if (!this.src || !this.buf) return false;
    const want = songSec + this.offsetSec;
    if (Math.abs(this.positionAt(now) - want) <= REF_RESYNC_SEC) return false;
    const lead = 0.03;
    this.start(now + lead, songSec + lead);
    return true;
  }
}
