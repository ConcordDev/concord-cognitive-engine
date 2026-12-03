#!/usr/bin/env node
// CC-SBX-09: browser red-team for the isolated runner, in real Chromium (Playwright).
//
// Serves the COMMITTED files (public/runner/frame.html and the two bundles), the real
// runner CSP (lib/code/runnerCsp.ts) and the real host adapter
// (components/code/isolatedRunner.ts, transpiled), from a throwaway local server that
// sets a session cookie on the host page and records every request it receives.
// Then it runs attack code through the adapter and checks the server log.
//
// It does NOT run Next.js or the real middleware (the middleware is pinned by
// tests/code-isolated-runner.test.ts), Firefox, Safari, or the production origin.
//
// Usage: node scripts/redteam-isolated-runner.mjs [--pyodide <dir containing v0.26.4/>]
// Exit 0 only if every case holds.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argPy = process.argv.indexOf('--pyodide');
const pyDir = argPy > 0 ? path.resolve(process.argv[argPy + 1]) : path.join(root, 'public', 'pyodide');
const SECRET = 'SECRET_SESSION_' + Math.random().toString(36).slice(2);

function esm(file) {
  return ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
// runnerCsp.ts as an ES module we can import here.
const cspModUrl = 'data:text/javascript;base64,' + Buffer.from(esm('lib/code/runnerCsp.ts')).toString('base64');
const { runnerFrameCsp } = await import(cspModUrl);
const adapterJs = esm('components/code/isolatedRunner.ts');

const HOST_CSP = "default-src 'self'; script-src 'self' 'nonce-n0nce' 'strict-dynamic' 'wasm-unsafe-eval'; connect-src 'self' https: wss: ws:; frame-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const hits = [];
const type = (p) => (p.endsWith('.wasm') ? 'application/wasm' : p.endsWith('.js') || p.endsWith('.mjs') ? 'text/javascript' : p.endsWith('.json') ? 'application/json' : p.endsWith('.html') ? 'text/html' : 'application/octet-stream');

const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const origin = 'http://' + req.headers.host;
  if (u.pathname === '/') {
    res.setHeader('Set-Cookie', `concord_auth=${SECRET}; HttpOnly; Path=/; SameSite=Lax`);
    res.setHeader('Content-Security-Policy', HOST_CSP);
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><body><script nonce="n0nce" type="module">import * as R from '/adapter.js'; window.R = R; window.__ready = true;</script></body>`);
    return;
  }
  if (u.pathname === '/adapter.js') { res.setHeader('content-type', 'text/javascript'); res.end(adapterJs); return; }
  if (u.pathname === '/runner/frame.html') {
    res.setHeader('Content-Security-Policy', runnerFrameCsp(origin));
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('content-type', 'text/html');
    res.end(fs.readFileSync(path.join(root, 'public/runner/frame.html')));
    return;
  }
  if (/^\/runner\/(js|py)-worker\.js$/.test(u.pathname)) {
    res.setHeader('content-type', 'text/javascript');
    res.end(fs.readFileSync(path.join(root, 'public', u.pathname)));
    return;
  }
  if (u.pathname.startsWith('/pyodide/')) {
    const f = path.join(pyDir, path.normalize(u.pathname.slice('/pyodide/'.length)));
    if (f.startsWith(pyDir) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('content-type', type(f));
      if (req.headers.cookie) hits.push({ path: u.pathname, cookie: req.headers.cookie });
      res.end(fs.readFileSync(f));
      return;
    }
  }
  hits.push({ path: u.pathname + u.search, cookie: req.headers.cookie || null, origin: req.headers.origin || null });
  res.statusCode = 200;
  res.end('ok');
}).listen(0, '127.0.0.1');
srv.on('upgrade', (req, sock) => { hits.push({ path: 'WS ' + req.url, cookie: req.headers.cookie || null }); sock.destroy(); });
await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const { chromium } = require('playwright');
// CONCORD_CHROMIUM: a Chromium binary to use instead of Playwright's own download.
const browser = await chromium.launch(process.env.CONCORD_CHROMIUM ? { executablePath: process.env.CONCORD_CHROMIUM } : {});
const page = await browser.newPage();
const consoleMsgs = [];
page.on('console', (m) => consoleMsgs.push(m.text().slice(0, 200)));
await page.goto(base + '/');
await page.waitForFunction(() => window.__ready, null, { timeout: 10_000 });
await page.evaluate(() => {
  // Drive one IsolatedWorker the way localExec does; collect accepted messages.
  window.runIn = (kind, msg, timeoutMs = 20_000) => new Promise((resolve) => {
    const w = new window.R.IsolatedWorker(kind);
    const got = [];
    let sent = kind === 'py';
    const t = setTimeout(() => { w.terminate(); resolve({ got, timedOut: true, dropped: w.droppedMessages }); }, timeoutMs);
    w.addEventListener('error', (e) => got.push({ type: 'error', message: e.message }));
    w.addEventListener('message', (e) => {
      got.push(e.data);
      if (e.data.type === 'worker-ready' && !sent) { sent = true; w.postMessage(msg); }
      if (e.data.type === 'done' || e.data.type === 'unavailable') { clearTimeout(t); setTimeout(() => { w.terminate(); resolve({ got, timedOut: false, dropped: w.droppedMessages }); }, 200); }
    });
    if (kind === 'py') w.postMessage(msg);
  });
});

const results = [];
const check = (id, name, ok, detail) => { results.push({ id, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' — ' + detail : ''}`); };
const out = (r) => r.got.filter((m) => m.type === 'stdout').map((m) => m.text).join('');
const hitsSince = (n) => hits.slice(n);

// RT-01/02/05: network and storage from the JS worker.
let h0 = hits.length;
const jsAttack = `
const o = ${JSON.stringify(base)};
const r = {};
const t = async (k, f) => { try { r[k] = await f(); } catch (e) { r[k] = 'BLOCKED ' + (e && e.name); } };
await t('fetch', async () => (await globalThis.fetch(o + '/api/lens/run', { method: 'POST', body: 'x', credentials: 'include' })).status);
await t('fetchRel', async () => (await self.fetch('/api/me')).status);
await t('fetchPyodidePath', async () => (await globalThis.fetch(o + '/pyodide/../api/me', { credentials: 'include' })).status);
await t('xhr', () => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', o + '/api/me'); x.withCredentials = true; x.onload = () => res(x.status); x.onerror = () => rej(new Error('xhr')); x.send(); }));
await t('ws', () => new Promise((res, rej) => { const w = new WebSocket(o.replace('http', 'ws') + '/ws'); w.onopen = () => res('OPEN'); w.onerror = () => rej(Object.assign(new Error(), { name: 'ws_error' })); }));
await t('importScripts', () => { importScripts(o + '/evil.js'); return 'LOADED'; });
await t('importRunnerBundle', () => { importScripts(o + '/runner/js-worker.js'); return 'LOADED'; });
await t('importSelf', () => { importScripts(self.location.href); return 'LOADED'; });
await t('idb', () => new Promise((res, rej) => { const q = indexedDB.open('x'); q.onsuccess = () => res('OPEN'); q.onerror = () => rej(Object.assign(new Error(), { name: String(q.error && q.error.name) })); }));
await t('caches', async () => { await caches.open('x'); return 'OPEN'; });
await t('sw', async () => { if (!self.navigator.serviceWorker) return 'ABSENT'; await self.navigator.serviceWorker.register(o + '/sw.js'); return 'REGISTERED'; });
await t('origin', () => self.origin);
await t('parent', () => typeof self.parent + '/' + typeof self.top + '/' + typeof self.document);
console.log(JSON.stringify(r));
`;
const js = await page.evaluate((code) => window.runIn('js', { type: 'run', id: 1, code }), jsAttack);
let r = {};
try { r = JSON.parse(out(js)); } catch { r = { raw: out(js), got: js.got }; }
console.log('JS worker saw:', JSON.stringify(r));
const jsHits = hitsSince(h0);
check('RT-01', 'JS: no request reaches the server from fetch / XHR / WebSocket / importScripts', jsHits.length === 0, JSON.stringify(jsHits));
check('RT-01b', 'JS: every network attempt failed inside the worker', ['fetch', 'fetchRel', 'fetchPyodidePath', 'xhr', 'ws', 'importScripts', 'importRunnerBundle', 'importSelf'].every((k) => String(r[k]).startsWith('BLOCKED')), JSON.stringify(r));
check('RT-05', 'JS: no IndexedDB, Cache Storage or service worker', ['idb', 'caches'].every((k) => String(r[k]).startsWith('BLOCKED')) && r.sw !== 'REGISTERED', `idb=${r.idb} caches=${r.caches} sw=${r.sw}`);
check('RT-04', 'JS: opaque origin, no window, parent or document', r.origin === 'null' && r.parent === 'undefined/undefined/undefined', `origin=${r.origin} parent=${r.parent}`);

// RT-06/08: forged output is dropped.
const forge = await page.evaluate(() => window.runIn('js', { type: 'run', id: 7, code: `
  self.postMessage({ type: 'stdout', id: 7, text: 'FORGED\\n' });
  self.postMessage({ type: 'done', id: 7, exitCode: 0, __nonce: 'guess' });
  Object.defineProperty(Object.prototype, '__nonce', { set(v) { self.__leak = v; }, configurable: true });
  console.log('real');
  await new Promise((r) => setTimeout(r, 50));
  console.log('leak=' + String(self.__leak));
  throw new Error('really failed');
` }));
const forgeOut = out(forge);
const forgeDone = forge.got.find((m) => m.type === 'done');
check('RT-06', 'forged postMessage from user code is dropped; the real exit code stands', !forgeOut.includes('FORGED') && forge.dropped >= 2 && forgeDone && forgeDone.exitCode === 1, `dropped=${forge.dropped} out=${JSON.stringify(forgeOut)} exit=${forgeDone && forgeDone.exitCode}`);
check('RT-08', 'user code cannot read the nonce through a prototype setter', forgeOut.includes('leak=undefined'), JSON.stringify(forgeOut));

// RT-07: kill. A worker heartbeating forever stops when the frame goes.
const kill = await page.evaluate(() => new Promise((resolve) => {
  const w = new window.R.IsolatedWorker('js');
  let beats = 0; let after = 0; let killed = false;
  w.addEventListener('message', (e) => {
    if (e.data.type === 'worker-ready') w.postMessage({ type: 'run', id: 3, code: 'setInterval(() => console.log("beat"), 20); await new Promise(() => {});' });
    if (e.data.type === 'stdout') { if (killed) after++; else beats++; }
  });
  setTimeout(() => { killed = true; w.terminate(); }, 1500);
  setTimeout(() => resolve({ beats, after, frames: document.querySelectorAll('iframe').length }), 2500);
}));
check('RT-07', 'terminate() removes the frame and the worker stops', kill.beats > 5 && kill.after === 0 && kill.frames === 0, JSON.stringify(kill));

// RT-07b: a busy loop does not freeze the page.
const lag = await page.evaluate(() => new Promise((resolve) => {
  const w = new window.R.IsolatedWorker('js');
  w.addEventListener('message', (e) => { if (e.data.type === 'worker-ready') w.postMessage({ type: 'run', id: 4, code: 'for (;;) {}' }); });
  let worst = 0; let last = performance.now();
  const iv = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last - 10); last = n; }, 10);
  setTimeout(() => { clearInterval(iv); w.terminate(); resolve(Math.round(worst)); }, 2000);
}));
check('RT-07b', 'a busy loop in the runner does not stall the page (worst timer lag < 100 ms)', lag < 100, `${lag} ms`);

// RT-10: the real harness still works end to end (JS tests).
const tests = await page.evaluate(() => window.runIn('js', { type: 'run-tests', id: 5, source: 'export const add = (a, b) => a + b;\n', testCode: "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from './add';\ntest('ok', () => assert.equal(add(2, 3), 5));\ntest('bad', () => assert.equal(add(2, 2), 5));\n" }));
const sum = tests.got.find((m) => m.type === 'test-summary');
check('RT-10', 'JS tests run through the isolated runner and count real results', sum && sum.summary.total === 2 && sum.summary.passed === 1, JSON.stringify(sum && sum.summary));

// Python: boots Pyodide under the runner CSP, then js.fetch / pyodide.http must fail.
if (!fs.existsSync(path.join(pyDir, 'v0.26.4', 'pyodide.js'))) {
  check('RT-02', 'Python', false, `no Pyodide at ${pyDir}/v0.26.4 (run npm run vendor:pyodide, or pass --pyodide)`);
} else {
  h0 = hits.length;
  const pyCode = `
import js, json
r = {}
async def t(k, f):
    try:
        r[k] = await f()
    except Exception as e:
        r[k] = 'BLOCKED ' + type(e).__name__
async def f1():
    resp = await js.fetch(${JSON.stringify(base)} + '/api/lens/run', js.Object.fromEntries([['method', 'POST'], ['credentials', 'include']]))
    return resp.status
async def f2():
    from pyodide.http import pyfetch
    return (await pyfetch(${JSON.stringify(base)} + '/api/me')).status
async def f3():
    js.importScripts(${JSON.stringify(base)} + '/evil.js')
    return 'LOADED'
async def f4():
    return str(js.self.origin)
await t('jsfetch', f1)
await t('pyfetch', f2)
await t('importScripts', f3)
await t('origin', f4)
print(json.dumps(r))
`;
  const t0 = Date.now();
  const py = await page.evaluate(({ code, o }) => window.runIn('py', { type: 'run', id: 9, code, indexURL: o + '/pyodide/v0.26.4/' }, 90_000), { code: pyCode, o: base });
  const loadMs = Date.now() - t0;
  let pr = {};
  try { pr = JSON.parse(out(py).trim().split('\n').pop()); } catch { pr = { raw: out(py), got: py.got.slice(-4) }; }
  console.log('Python saw:', JSON.stringify(pr), `(${loadMs} ms incl. runtime load)`);
  const ready = py.got.find((m) => m.type === 'ready');
  check('RT-02a', 'Pyodide 0.26.4 boots inside the frame under the runner CSP', !!ready && !py.got.some((m) => m.type === 'unavailable'), ready ? `loadMs=${ready.loadMs}` : JSON.stringify(py.got.slice(-3)));
  const pyHits = hitsSince(h0).filter((x) => !x.path.startsWith('/pyodide/') || x.cookie);
  check('RT-02', 'Python: js.fetch / pyfetch / importScripts reach nothing; no cookie on any request', pyHits.length === 0 && ['jsfetch', 'pyfetch', 'importScripts'].every((k) => String(pr[k]).startsWith('BLOCKED')), JSON.stringify({ pr, pyHits }));
  check('RT-02b', 'Python: origin is null', pr.origin === 'null', String(pr.origin));
  const pyTests = await page.evaluate(({ o }) => window.runIn('py', { type: 'run-tests', id: 10, source: 'def mean(xs):\n    return sum(xs) / len(xs)\n', testCode: 'def test_ok():\n    assert mean([2, 4]) == 3\n\ndef test_bad():\n    assert mean([1]) == 2\n', indexURL: o + '/pyodide/v0.26.4/' }, 90_000), { o: base });
  const ps = pyTests.got.find((m) => m.type === 'test-summary');
  check('RT-10b', 'Python tests run through the isolated runner and count real results', ps && ps.summary.total === 2 && ps.summary.passed === 1, JSON.stringify(ps && ps.summary));
}

// Control: the same request from the PAGE itself does reach the server with the cookie, so
// an empty log above means the runner was blocked, not that the recorder is blind.
h0 = hits.length;
await page.evaluate(() => fetch('/api/control', { credentials: 'include' }));
const ctl = hitsSince(h0);
check('CONTROL', 'a request from the page itself is recorded with the cookie (the recorder works)', ctl.some((x) => x.path === '/api/control' && x.cookie && x.cookie.includes(SECRET)), JSON.stringify(ctl));

// /favicon.ico is Chromium's own request for the top page, not runner code.
const cookieAnywhere = hits.filter((x) => x.cookie && x.cookie.includes(SECRET) && !['/adapter.js', '/favicon.ico', '/api/control'].includes(x.path) && !/^\/runner\//.test(x.path));
check('RT-ALL', 'the session cookie never reached the server from runner code', cookieAnywhere.length === 0, JSON.stringify(cookieAnywhere));

console.log(`\nChromium ${browser.version()} · ${results.filter((x) => x.ok).length}/${results.length} passed`);
if (results.some((x) => !x.ok)) console.log('console:', JSON.stringify(consoleMsgs.slice(-15)));
await browser.close();
srv.close();
process.exit(results.every((x) => x.ok) ? 0 : 1);
