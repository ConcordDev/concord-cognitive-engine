/// <reference lib="webworker" />
import { doVocalJob, type VocalJob } from './do-job';

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (ev: MessageEvent<VocalJob>) => {
  try {
    const result = doVocalJob(ev.data, (fraction) => scope.postMessage({ type: 'progress', fraction }));
    scope.postMessage({ type: 'done', result });
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'The vocal tools could not read this take.' });
  }
};
