/** The heavy vocal and mastering work, off the UI thread when the browser allows it. */

import { doVocalJob, type VocalJob, type VocalJobResult } from './do-job';

export { doVocalJob } from './do-job';
export type { Measured, VocalJob, VocalJobResult } from './do-job';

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
