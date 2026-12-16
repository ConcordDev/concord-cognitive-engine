/**
 * CC-SBX-03/04: the isolated runner transport.
 *
 * The in-page runner (local-exec.worker.ts, python-exec.worker.ts) runs a
 * member's code in a same-origin Web Worker. Shadowing `fetch` by name does
 * not stop `globalThis.fetch`, and Pyodide's `js.fetch` reaches the page's
 * fetch too, so code under test could call Concord's API with the member's
 * session cookie (threat model F-1 / F-1b,
 * docs/concord-code/BROWSER_RUNNER_THREAT_MODEL.md).
 *
 * This module swaps only the transport. `IsolatedWorker` looks like a Worker
 * to localExec.ts (postMessage / onmessage / onerror / addEventListener /
 * terminate), but the worker actually runs inside
 *   <iframe sandbox="allow-scripts" src="/runner/frame.html">
 * whose origin is "null" (no cookies, no storage, no access to this page) and
 * whose own CSP allows no network except the vendored Pyodide files
 * (lib/code/runnerCsp.ts). The worker code is the generated bundle in
 * public/runner/, built from the same worker TypeScript.
 *
 * Results are trusted only if they carry this run's nonce: the bundle stamps
 * it through a send function captured before user code runs, so user code that
 * calls self.postMessage itself cannot forge output, a summary or `done`.
 *
 * Every IsolatedWorker is one frame + one worker. terminate() removes the
 * frame, which kills the worker even if it is stuck in a loop.
 *
 * What this does NOT do (stated, not hidden): it does not stop code under test
 * from calling the harness's own report function with a made-up summary
 * (that function is in its scope by design); it does not limit CPU or memory
 * beyond the caller's timeout; and it is only verified in Chromium
 * (docs/concord-code/BROWSER_SUPPORT_MATRIX.md). The UI says "ran on your
 * device", never "secure sandbox".
 */

export type RunnerKind = 'js' | 'py';

export const RUNNER_FRAME_URL = '/runner/frame.html';
export const RUNNER_BUNDLE_URL: Record<RunnerKind, string> = {
  js: '/runner/js-worker.js',
  py: '/runner/py-worker.js',
};
export const RUNNER_NONCE_PLACEHOLDER = '__CONCORD_RUNNER_NONCE__';
/** How long the frame may take to load and say it is ready. */
export const RUNNER_FRAME_START_LIMIT_MS = 15_000;

/** Off by default (CONCORD_CODE_* flag rule). See the PR for why it should be turned on. */
let isolatedOverride: boolean | null = null;
export function isolatedRunnerEnabled(): boolean {
  if (isolatedOverride !== null) return isolatedOverride;
  return process.env.NEXT_PUBLIC_CONCORD_CODE_ISOLATED_RUNNER === '1';
}
/** Test hook only. */
export function setIsolatedRunnerForTests(on: boolean | null): void {
  isolatedOverride = on;
}

const bundleCache: Partial<Record<RunnerKind, Promise<string>>> = {};
function loadBundle(kind: RunnerKind): Promise<string> {
  if (!bundleCache[kind]) {
    const p = fetch(RUNNER_BUNDLE_URL[kind], { credentials: 'same-origin' }).then((r) => {
      if (!r.ok) throw new Error(`runner bundle ${RUNNER_BUNDLE_URL[kind]} returned ${r.status}`);
      return r.text();
    }).then((text) => {
      if (!text.includes(RUNNER_NONCE_PLACEHOLDER)) throw new Error('runner bundle has no nonce slot');
      return text;
    });
    // A failed load is not cached: a later run retries.
    p.catch(() => { if (bundleCache[kind] === p) delete bundleCache[kind]; });
    bundleCache[kind] = p;
  }
  return bundleCache[kind]!;
}

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Strip and check the nonce. Returns null for anything not stamped by this run's bundle. */
export function acceptWorkerMessage(data: unknown, nonce: string): Record<string, unknown> | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.__nonce !== nonce) return null;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(d)) if (k !== '__nonce') out[k] = d[k];
  return out;
}

export class IsolatedWorker extends EventTarget {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  /** Messages the frame dropped because they lacked this run's nonce (for tests and the audit line). */
  droppedMessages = 0;

  private readonly nonce = newNonce();
  private readonly frame: HTMLIFrameElement;
  private port: MessagePort | null = null;
  private started = false;
  private dead = false;
  private readonly queue: unknown[] = [];
  private readonly startTimer: ReturnType<typeof setTimeout>;

  constructor(private readonly kind: RunnerKind) {
    super();
    const bundle = loadBundle(kind);
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('tabindex', '-1');
    frame.title = 'Code runner';
    frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
    frame.src = RUNNER_FRAME_URL;
    this.frame = frame;
    this.startTimer = setTimeout(() => this.fail('The isolated runner did not start in time.'), RUNNER_FRAME_START_LIMIT_MS);
    frame.addEventListener('load', () => {
      if (this.dead || this.port) return;
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.port.onmessage = (ev) => this.fromFrame(ev.data, bundle);
      // The frame's origin is "null", so '*' is the only target that reaches it.
      // The port, not the window, carries everything after this one message.
      frame.contentWindow?.postMessage({ type: 'concord-runner-init' }, '*', [channel.port2]);
    });
    (document.body || document.documentElement).appendChild(frame);
  }

  private fromFrame(d: { type?: string; data?: unknown; message?: string } | null, bundle: Promise<string>): void {
    if (this.dead || !d) return;
    if (d.type === 'frame-ready') {
      bundle.then((text) => {
        if (this.dead) return;
        this.port?.postMessage({ type: 'start', source: text.split(RUNNER_NONCE_PLACEHOLDER).join(this.nonce) });
        clearTimeout(this.startTimer);
        this.started = true;
        for (const m of this.queue.splice(0)) this.port?.postMessage({ type: 'message', data: m });
      }, (err: unknown) => this.fail(`The isolated runner could not load: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    if (d.type === 'worker-message') {
      const msg = acceptWorkerMessage(d.data, this.nonce);
      if (!msg) { this.droppedMessages++; return; }
      const ev = new MessageEvent('message', { data: msg });
      this.onmessage?.(ev);
      this.dispatchEvent(ev);
      return;
    }
    if (d.type === 'worker-error') this.fail(String(d.message || 'The runner stopped.'), false);
  }

  private fail(message: string, kill = true): void {
    if (this.dead) return;
    const ev = new ErrorEvent('error', { message });
    this.onerror?.(ev);
    this.dispatchEvent(ev);
    if (kill) this.terminate();
  }

  postMessage(data: unknown): void {
    if (this.dead) return;
    if (!this.started) { this.queue.push(data); return; }
    this.port?.postMessage({ type: 'message', data });
  }

  terminate(): void {
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.startTimer);
    try { this.port?.postMessage({ type: 'terminate' }); } catch { /* port gone */ }
    try { this.port?.close(); } catch { /* port gone */ }
    // Removing the frame is what actually kills a worker stuck in a loop.
    this.frame.remove();
  }
}

/** A Worker-shaped runner: isolated when the flag is on, the in-page worker otherwise. */
export function createIsolatedWorker(kind: RunnerKind): Worker {
  return new IsolatedWorker(kind) as unknown as Worker;
}
