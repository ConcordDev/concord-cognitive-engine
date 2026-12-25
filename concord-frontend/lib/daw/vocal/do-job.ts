/** The vocal and mastering work itself. The worker loads this file, never jobs.ts: jobs.ts starts
 * the worker, and a worker that loads its own starter sends the site build round forever. */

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
