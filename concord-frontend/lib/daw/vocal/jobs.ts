/** The heavy vocal and mastering work, off the UI thread when the browser allows it. */

import { cleanVocal, type CleanResult, type CleanSettings } from './clean';
import { integratedLoudness, truePeak } from '../dsp/loudness';
import { toneOf, type Tone } from './tone';
import { lineUp, makeDouble, type LineUpResult } from './align';

export type VocalJob =
  | { kind: 'clean'; channels: Float32Array[]; sampleRate: number; settings: CleanSettings }
  | { kind: 'lineUp'; lead: Float32Array; channels: Float32Array[]; sampleRate: number; tight: number }
  | { kind: 'double'; channels: Float32Array[]; sampleRate: number; side: -1 | 1 }
  | { kind: 'measure'; channels: Float32Array[]; sampleRate: number; peak?: boolean };

export interface Measured { lufs: number; tone: Tone | null; /** dBTP, when asked for. */ peakDb: number | null }

export interface VocalJobResult { clean: CleanResult; lineUp: LineUpResult | null; double: Float32Array[]; measure: Measured }

export function doVocalJob(job: VocalJob, onProgress?: (f: number) => void): VocalJobResult[VocalJob['kind']] {
  if (job.kind === 'clean') return cleanVocal(job.channels, job.sampleRate, job.settings, onProgress);
  if (job.kind === 'lineUp') return lineUp(job.lead, job.channels, job.sampleRate, job.tight);
  if (job.kind === 'measure') return { lufs: integratedLoudness(job.channels, job.sampleRate), tone: toneOf(job.channels, job.sampleRate), peakDb: job.peak ? 20 * Math.log10(Math.max(1e-6, truePeak(job.channels))) : null };
  return makeDouble(job.channels, job.sampleRate, job.side);
}

export function stopped(): Error {
  const e = new Error('Stopped');
  e.name = 'AbortError';
  return e;
}

export type RunVocalJob = <J extends VocalJob>(job: J, opts?: { signal?: AbortSignal; onProgress?: (f: number) => void }) => Promise<VocalJobResult[J['kind']]>;

export const runVocalJob: RunVocalJob = async <J extends VocalJob>(job: J, opts: { signal?: AbortSignal; onProgress?: (f: number) => void } = {}) => {
  type Out = VocalJobResult[J['kind']];
  if (opts.signal?.aborted) throw stopped();
  if (typeof Worker === 'undefined') return doVocalJob(job, opts.onProgress) as Out;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./vocal.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return doVocalJob(job, opts.onProgress) as Out;
  }
  return new Promise<Out>((resolve, reject) => {
    const onAbort = () => { worker.terminate(); reject(stopped()); };
    const end = () => { opts.signal?.removeEventListener('abort', onAbort); worker.terminate(); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') { opts.onProgress?.(m.fraction); return; }
      end();
      if (m.type === 'done') resolve(m.result as Out);
      else reject(new Error(m.message));
    };
    worker.onerror = (ev) => { end(); reject(new Error(ev.message || 'The vocal tools stopped unexpectedly. Try again.')); };
    // Copied, not handed over: the song is still playing from these buffers.
    worker.postMessage(job);
  });
};
