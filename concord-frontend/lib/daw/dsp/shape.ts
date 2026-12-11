/**
 * Tone shaping shared by the synth and the drum voices: tune, pitch envelope
 * and drive. Every value is clamped here, so a hand-edited song can't push a
 * voice out of range.
 */
import type { SynthPreset } from '../types';

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export const TUNE_RANGE = 24;
export const PITCH_ENV_RANGE = 48;
export const PITCH_ENV_MAX_SEC = 1;

export function synthTune(p: Pick<SynthPreset, 'tune'>): number {
  return clamp(Math.round(num(p.tune, 0)), -TUNE_RANGE, TUNE_RANGE);
}

export function synthPitchEnv(p: Pick<SynthPreset, 'pitchEnv'>): { amount: number; time: number } {
  const amount = clamp(num(p.pitchEnv?.amount, 0), -PITCH_ENV_RANGE, PITCH_ENV_RANGE);
  const time = clamp(num(p.pitchEnv?.time, 0.05), 0.005, PITCH_ENV_MAX_SEC);
  return { amount, time };
}

export function driveAmount(v: unknown): number {
  return clamp(num(v, 0), 0, 1);
}

const curves = new Map<number, Float32Array>();

/**
 * A tanh curve, normalised so a full-scale input stays full-scale. 0 drive
 * returns null (no shaper in the chain). Curves are cached per 1% step.
 */
export function driveCurve(drive: number): Float32Array | null {
  const d = Math.round(driveAmount(drive) * 100) / 100;
  if (d <= 0) return null;
  const hit = curves.get(d);
  if (hit) return hit;
  const k = 1 + d * 24;
  const n = 1024;
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  curves.set(d, c);
  return c;
}

/** Insert a drive stage in front of `dest` when drive is on; returns where to connect. */
export function driveStage(ctx: BaseAudioContext, dest: AudioNode, drive: number): AudioNode {
  const curve = driveCurve(drive);
  if (!curve || typeof ctx.createWaveShaper !== 'function') return dest;
  const ws = ctx.createWaveShaper();
  ws.curve = curve as Float32Array<ArrayBuffer>;
  ws.oversample = '2x';
  // Driven signals get louder; pull back so turning drive up changes tone more than level.
  const trim = ctx.createGain();
  trim.gain.value = 1 / (1 + driveAmount(drive) * 0.8);
  ws.connect(trim).connect(dest);
  return ws;
}
