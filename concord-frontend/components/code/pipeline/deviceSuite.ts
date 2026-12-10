/**
 * The batch suite on the member's device (Concord Code CC-RV-02, browser half).
 *
 *   1. Ask the server for a suite job for a held batch. The server hashes the
 *      edits it issues and keeps that hash.
 *   2. Redeem the one-time token and run EXACTLY the files the server handed
 *      back, through the same harness Proof uses (proofRunner.runTestFiles ->
 *      localExec.runGeneratedTests, which uses the isolated runner frame when
 *      NEXT_PUBLIC_CONCORD_CODE_ISOLATED_RUNNER is on).
 *   3. Report the counts with the hash the SERVER issued. The server's judge
 *      (batch-suite.js) decides: ready, returned to the lanes, or still held.
 *
 * Honest label. The run happened in this browser, so the report says
 * execution "DEVICE_EXECUTED", runner "browser", shown as "ran on your device",
 * attested by the client. Nothing here ever says EXECUTED, and a passing suite
 * verifies no ticket: it only lets the batch leave hold.
 *
 * Off unless the server's CONCORD_CODE_PIPELINE and CONCORD_CODE_RUNNER are on;
 * with them off the server answers 404 / 409 and this returns ok:false.
 */

import { DEVICE_EXECUTED, DEVICE_RUN_LABEL } from '../pinProtocol';
import { runTestFiles, type TestRunReport } from '../proof/proofRunner';
import { sendViaApi, type Send } from './pipelineApi';

export interface SuiteFile { path: string; content: string }

export interface BatchSuiteInput {
  batchId: string;
  /**
   * Build the suite from the server's copy of this project (the bytes apply / push
   * ship). When set, edits / context / testFiles / language are not sent.
   */
  projectId?: string;
  /** The batch's changed files. Their canonical hash is what the judge checks. */
  edits?: SuiteFile[];
  /** Unchanged files the suite needs (test files, helpers). */
  context?: SuiteFile[];
  testFiles?: string[];
  /** The batch diff text, if there is one; the server keeps its hash for the change receipt. */
  diff?: string;
  language?: string;
}

export interface SuiteReport {
  execution: typeof DEVICE_EXECUTED;
  runner: 'browser';
  batchId: string;
  patchHash: string;
  total: number;
  passed: number;
  failed: number;
  elapsedMs: number;
  /** Which tests failed (at most 10), so the lane's next try is told. Sent only when some did. */
  failures?: { name: string; error: string }[];
}

/** What the server built the suite from, when it built it from the project. */
export interface SuiteBuilt { edits: string[]; testFiles: string[]; contextFiles: number }

export type BatchSuiteResult =
  | { ok: true; status: 'held' | 'ready' | 'returned'; verdict: string | null; why: string | null; report: SuiteReport; run: TestRunReport; label: typeof DEVICE_RUN_LABEL; built?: SuiteBuilt }
  | { ok: false; stage: 'job' | 'redeem' | 'run' | 'report'; error: string; httpStatus?: number; run?: TestRunReport; paths?: string[] };

export interface DeviceSuiteDeps {
  /**
   * How requests are sent. Defaults to the shared axios client (pipelineApi.sendViaApi),
   * which adds the CSRF token a cookie-signed-in browser needs on a POST.
   */
  send?: Send;
  /** Tests only: a bare fetch. It sends no CSRF token, so a real browser would get 403. */
  fetchImpl?: typeof fetch;
  runFiles?: (contents: Map<string, string>, allPaths: string[], testFiles: string[]) => Promise<TestRunReport>;
  now?: () => number;
}

const base = (batchId: string) => `/api/concord-code/batches/${encodeURIComponent(batchId)}`;

function fetchSender(fetchImpl: typeof fetch): Send {
  return async (method, url, body) => {
    const r = await fetchImpl(url, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json: Record<string, unknown> | null = null;
    try { json = (await r.json()) as Record<string, unknown>; } catch { json = null; }
    return { status: r.status, body: json };
  };
}

const errorOf = (b: Record<string, unknown> | null, fallback: string) => (b && typeof b.error === 'string' ? b.error : fallback);

/** Run one held batch's suite on this device and hand the counts to the server's judge. */
export async function runBatchSuiteOnDevice(input: BatchSuiteInput, deps: DeviceSuiteDeps = {}): Promise<BatchSuiteResult> {
  const send = deps.send ?? (deps.fetchImpl ? fetchSender(deps.fetchImpl) : sendViaApi);
  // sendViaApi never throws: an unreachable server comes back as status 0.
  const postJson = async (url: string, body: unknown) => {
    const r = await send('POST', url, body);
    if (r.status === 0) throw new Error('unreachable');
    return r;
  };
  const runFiles = deps.runFiles ?? ((c, p, t) => runTestFiles(c, p, t));
  const now = deps.now ?? (() => performance.now());

  let job;
  try {
    job = await postJson(`${base(input.batchId)}/suite-job`, input.projectId !== undefined
      ? { projectId: input.projectId, diff: input.diff }
      : { edits: input.edits ?? [], context: input.context ?? [], testFiles: input.testFiles ?? [], diff: input.diff, language: input.language });
  } catch { return { ok: false, stage: 'job', error: 'unreachable' }; }
  const jb = job.body;
  const jobInfo = jb?.job as { id?: unknown } | undefined;
  if (job.status !== 200 || !jb?.ok || typeof jobInfo?.id !== 'string' || typeof jb.token !== 'string' || typeof jb.patchHash !== 'string') {
    const paths = Array.isArray(jb?.paths) ? (jb.paths as unknown[]).filter((p): p is string => typeof p === 'string') : undefined;
    return { ok: false, stage: 'job', error: errorOf(jb, 'job_refused'), httpStatus: job.status, ...(paths?.length ? { paths } : {}) };
  }
  const jobId = jobInfo.id;
  const serverHash = jb.patchHash;
  const b = jb.built as { edits?: unknown; testFiles?: unknown; contextFiles?: unknown } | undefined;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const built: SuiteBuilt | undefined = b && typeof b === 'object' ? { edits: strs(b.edits), testFiles: strs(b.testFiles), contextFiles: typeof b.contextFiles === 'number' ? b.contextFiles : 0 } : undefined;

  let red;
  try { red = await postJson(`/api/concord-code/jobs/${encodeURIComponent(jobId)}/redeem`, { token: jb.token }); } catch { return { ok: false, stage: 'redeem', error: 'unreachable' }; }
  const payload = (red.body?.job as { payload?: { edits?: SuiteFile[]; context?: SuiteFile[]; testFiles?: string[] } } | undefined)?.payload;
  if (red.status !== 200 || !red.body?.ok || !payload || !Array.isArray(payload.edits) || !Array.isArray(payload.testFiles)) {
    return { ok: false, stage: 'redeem', error: errorOf(red.body, 'redeem_refused'), httpStatus: red.status };
  }

  // Run the server's copy, not the local one.
  const files = [...payload.edits, ...(payload.context ?? [])];
  const contents = new Map(files.map((f) => [f.path, f.content]));
  const started = now();
  let run: TestRunReport;
  try { run = await runFiles(contents, files.map((f) => f.path), payload.testFiles); } catch { return { ok: false, stage: 'run', error: 'runner_failed' }; }

  const report: SuiteReport = {
    execution: DEVICE_EXECUTED, runner: 'browser', batchId: input.batchId, patchHash: serverHash,
    total: run.total, passed: run.passed, failed: run.failed, elapsedMs: Math.max(0, Math.round(now() - started)),
  };
  const failures = (run.failures ?? []).slice(0, 10).map((f) => ({ name: String(f.name ?? '').slice(0, 200), error: String(f.error ?? '').slice(0, 1000) }));
  if (failures.length) report.failures = failures;
  let rep;
  try { rep = await postJson(`${base(input.batchId)}/suite-report`, { jobId, report }); } catch { return { ok: false, stage: 'report', error: 'unreachable', run }; }
  const rb = rep.body;
  const status = rb?.status;
  if (rep.status !== 200 || !rb?.ok || (status !== 'held' && status !== 'ready' && status !== 'returned')) {
    return { ok: false, stage: 'report', error: errorOf(rb, 'report_refused'), httpStatus: rep.status, run };
  }
  return {
    ok: true, status, verdict: typeof rb.verdict === 'string' ? rb.verdict : null, why: typeof rb.why === 'string' ? rb.why : null,
    report, run, label: DEVICE_RUN_LABEL, ...(built ? { built } : {}),
  };
}
