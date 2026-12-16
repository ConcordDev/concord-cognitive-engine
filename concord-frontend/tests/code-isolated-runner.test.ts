import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { RUNNER_FRAME_SCRIPT_SHA256, runnerFrameCsp, browserOrigin, RUNNER_FRAME_PATH } from '@/lib/code/runnerCsp';
import { acceptWorkerMessage, RUNNER_NONCE_PLACEHOLDER } from '@/components/code/isolatedRunner';
// @ts-expect-error -- plain .mjs build script, no types
import { buildBundle } from '../scripts/build-runner-bundle.mjs';

/**
 * CC-SBX-03/04/09 pins for the isolated runner (threat model F-1 / F-1b). These run in
 * Node, not a browser: they pin the frame's hash, the policy text, the generated bundles
 * and the nonce check. The browser behaviour (no cookie, no network, kill by removing the
 * frame) is checked by scripts/redteam-isolated-runner.mjs in real Chromium.
 */
const root = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

describe('runner frame', () => {
  it('the committed inline script matches the hash the CSP allows', () => {
    const html = read('public/runner/frame.html');
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1].trim()).toBe(''); // inline, no src
    const hash = crypto.createHash('sha256').update(scripts[0][2]).digest('base64');
    expect(hash).toBe(RUNNER_FRAME_SCRIPT_SHA256);
  });

  it('only accepts its port from the parent, once', () => {
    const html = read('public/runner/frame.html');
    expect(html).toMatch(/if \(port \|\| e\.source !== window\.parent/);
    expect(html).not.toMatch(/fetch\(|XMLHttpRequest|importScripts|eval\(|new Function/);
  });
});

describe('runner CSP', () => {
  const o = 'https://concord-os.org';
  const csp = runnerFrameCsp(o);
  const dir = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) || '';

  it('allows the frame script by hash, Pyodide by path, and nothing else', () => {
    expect(dir('script-src')).toBe(`script-src 'sha256-${RUNNER_FRAME_SCRIPT_SHA256}' ${o}/pyodide/ 'unsafe-eval' 'wasm-unsafe-eval'`);
    expect(dir('connect-src')).toBe(`connect-src ${o}/pyodide/`);
    expect(dir('worker-src')).toBe('worker-src blob:');
    expect(dir('default-src')).toBe("default-src 'none'");
    expect(dir('frame-ancestors')).toBe("frame-ancestors 'self'");
    // No 'self', no scheme-wide sources, no blob: scripts (importScripts of its own URL).
    for (const d of ['script-src', 'connect-src']) {
      expect(dir(d)).not.toMatch(/'self'|https:(?!\/\/)|wss?:|blob:|data:|\*/);
    }
  });

  it('a malformed origin fails closed: no Pyodide, no network', () => {
    for (const bad of ['', 'concord-os.org', 'https://a.b/evil path', "https://x.org 'unsafe-inline'", 'javascript:alert(1)']) {
      const c = runnerFrameCsp(bad);
      expect(c).toContain("connect-src 'none'");
      expect(c).not.toContain('/pyodide/');
      expect(c).not.toContain('unsafe-inline');
    }
  });

  it('uses the forwarded host and scheme (Cloudflare tunnel), else the request origin', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    expect(browserOrigin(h({ 'x-forwarded-host': 'concord-os.org', 'x-forwarded-proto': 'https', host: 'localhost:3000' }), 'http://localhost:3000')).toBe('https://concord-os.org');
    expect(browserOrigin(h({ host: 'localhost:3000' }), 'http://localhost:3000')).toBe('http://localhost:3000');
    expect(browserOrigin(h({}), 'http://localhost:3000')).toBe('http://localhost:3000');
  });
});

const { makeHeaders } = vi.hoisted(() => ({ makeHeaders: () => { const m = new Map<string, string>(); return { set: (k: string, v: string) => m.set(k, v), get: (k: string) => m.get(k) }; } }));
vi.mock('next/server', () => ({ NextResponse: {
  next: () => ({ type: 'next', headers: makeHeaders() }),
  redirect: (u: URL) => ({ type: 'redirect', url: String(u), headers: makeHeaders() }),
  rewrite: () => ({ type: 'rewrite', headers: makeHeaders() }),
} }));
describe('middleware serves the runner frame with the runner policy', () => {
  const req = (pathname: string, headers: Record<string, string> = {}) => ({
    nextUrl: { pathname, origin: 'http://localhost:3000', clone: () => ({ pathname, search: '' }) },
    url: `http://localhost:3000${pathname}`,
    headers: new Headers(headers),
    cookies: { has: () => false, get: () => undefined },
  });
  type Res = { type: string; headers: { get: (k: string) => string | undefined } };
  let middleware: (r: ReturnType<typeof req>) => Res;
  beforeEach(async () => {
    vi.resetModules();
    middleware = (await import('@/middleware')).middleware as unknown as typeof middleware;
  });

  it('signed out, /runner/frame.html passes through with the narrow policy', () => {
    const r = middleware(req(RUNNER_FRAME_PATH, { 'x-forwarded-host': 'concord-os.org', 'x-forwarded-proto': 'https' }));
    expect(r.type).toBe('next');
    expect(r.headers.get('Content-Security-Policy')).toBe(runnerFrameCsp('https://concord-os.org'));
  });

  it('the bundles are public; ordinary pages keep the page policy', () => {
    expect(middleware(req('/runner/js-worker.js')).type).toBe('next');
    const page = middleware(req('/login')).headers.get('Content-Security-Policy') || '';
    expect(page).toContain("frame-ancestors 'none'");
    expect(page).not.toContain(RUNNER_FRAME_SCRIPT_SHA256);
  });
});

describe('next.config headers', () => {
  const cfg = createRequire(import.meta.url)(path.join(root, 'next.config.js')) as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  it('the frame is SAMEORIGIN-frameable; everything else stays DENY; Pyodide answers CORS', async () => {
    const rules = await cfg.headers();
    const deny = rules.find((r) => r.headers.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY'))!;
    const re = new RegExp(`^${deny.source}$`);
    expect(re.test('/runner/frame.html')).toBe(false);
    expect(re.test('/runner/js-worker.js')).toBe(true);
    expect(re.test('/lenses/code')).toBe(true);
    const frame = rules.find((r) => r.source === '/runner/frame.html')!;
    expect(frame.headers).toContainEqual({ key: 'X-Frame-Options', value: 'SAMEORIGIN' });
    const py = rules.find((r) => r.source === '/pyodide/:path*')!;
    expect(py.headers).toContainEqual({ key: 'Access-Control-Allow-Origin', value: '*' });
  });
});

describe('generated worker bundles', () => {
  it('are up to date with the worker TypeScript (run scripts/build-runner-bundle.mjs)', () => {
    expect(read('public/runner/js-worker.js')).toBe(buildBundle('js'));
    expect(read('public/runner/py-worker.js')).toBe(buildBundle('py'));
  });

  it('carry exactly one nonce slot and no raw postMessage calls', () => {
    for (const f of ['public/runner/js-worker.js', 'public/runner/py-worker.js']) {
      const s = read(f);
      expect(s.split(RUNNER_NONCE_PLACEHOLDER)).toHaveLength(2);
      expect(s.replace(/self\.postMessage\.bind\(self\)/, '')).not.toMatch(/postMessage\(/);
    }
  });

  /** Run the JS bundle in a bare VM "worker": collect what it posts. */
  function runJsBundle(nonce: string, msg: unknown): Promise<Record<string, unknown>[]> {
    const posted: Record<string, unknown>[] = [];
    const ctx: Record<string, unknown> = { console, Promise, setTimeout };
    ctx.self = ctx;
    ctx.postMessage = (m: Record<string, unknown>) => posted.push({ ...m });
    vm.createContext(ctx);
    vm.runInContext(read('public/runner/js-worker.js').split(RUNNER_NONCE_PLACEHOLDER).join(nonce), ctx);
    (ctx.onmessage as (e: { data: unknown }) => void)({ data: msg });
    return new Promise((resolve) => {
      const poll = () => (posted.some((p) => p.type === 'done') ? resolve(posted) : setTimeout(poll, 5));
      poll();
    });
  }

  it('stamps real output with the nonce; forged posts from user code carry none and are dropped', async () => {
    const nonce = 'n'.repeat(32);
    const code = [
      'console.log("real");',
      'globalThis.self.postMessage({ type: "test-summary", id: 1, summary: { total: 9, passed: 9, failed: 0, failures: [] } });',
      'globalThis.self.postMessage({ type: "done", id: 1, exitCode: 0, __nonce: "guess" });',
      'Object.defineProperty(Object.prototype, "__nonce", { set(v) { globalThis.__stolen = v; }, configurable: true });',
      'Object.keys = () => { globalThis.__stolen = "keys"; return []; };',
      'console.log("after");',
    ].join('\n');
    const posted = await runJsBundle(nonce, { type: 'run', id: 1, code });
    const kept = posted.map((p) => acceptWorkerMessage(p, nonce)).filter(Boolean) as Record<string, unknown>[];
    expect(kept.map((k) => k.type)).toEqual(['worker-ready', 'stdout', 'stdout', 'done']);
    expect(kept.map((k) => k.text).filter(Boolean)).toEqual(['real\n', 'after\n']);
    expect(kept.find((k) => k.type === 'done')!.exitCode).toBe(0);
    expect(posted.filter((p) => p.type === 'test-summary').every((p) => acceptWorkerMessage(p, nonce) === null)).toBe(true);
    expect(posted.filter((p) => p.__nonce === 'guess')).toHaveLength(1);
    expect(acceptWorkerMessage(posted.find((p) => p.__nonce === 'guess'), nonce)).toBeNull();
    expect(kept.every((k) => !('__nonce' in k))).toBe(true);
    expect(JSON.stringify(posted)).not.toContain('"__stolen"');
  });

  it('run-tests still counts real results through the shared harness', async () => {
    const nonce = 'm'.repeat(32);
    const posted = await runJsBundle(nonce, {
      type: 'run-tests', id: 2,
      source: 'export function add(a, b) { return a + b; }\n',
      testCode: "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from './add';\ntest('adds', () => assert.equal(add(2, 3), 5));\ntest('wrong', () => assert.equal(add(2, 2), 5));\n",
    });
    const summary = posted.map((p) => acceptWorkerMessage(p, nonce)).find((k) => k?.type === 'test-summary')!.summary as { total: number; passed: number; failed: number };
    expect(summary).toMatchObject({ total: 2, passed: 1, failed: 1 });
  });
});
