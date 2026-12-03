/**
 * CC-SBX-03/04 end-to-end: the Proof runner cannot act as the member.
 *
 * Real stack, real browser: a real backend (registration + the code domain), the
 * real Next app with its middleware, and Proof driven through its own buttons.
 * Member code in a project is run with Proof's "Run" button, in JS and in Python.
 * That code tries to reach /api/* with the member's session (fetch, XHR,
 * WebSocket, Pyodide js.fetch and pyfetch). The test passes only if:
 *   - every one of those attempts fails inside the runner, AND
 *   - the browser's own network log shows no probe request leaving the runner, AND
 *   - ordinary code in the same run still runs and prints its result, AND
 *   - the run record Proof sends (code.proof-attest) says execution DEVICE_EXECUTED.
 *
 * On main (no isolated runner) the same probes reach /api/auth/me with the
 * session cookie and read the member's account, so this test fails there.
 *
 * Needs: a backend with real auth, and a frontend BUILT with
 * NEXT_PUBLIC_CONCORD_CODE_ISOLATED_RUNNER=1 plus vendored Pyodide. It only runs
 * when CONCORD_E2E_ISOLATED_RUNNER=1, in Chromium (the only engine verified;
 * docs/concord-code/BROWSER_SUPPORT_MATRIX.md).
 */
import { test, expect, type Page, type Request } from '@playwright/test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const API = process.env.E2E_API_URL || BASE; // CI serves the API on its own origin (:5050)
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36';

test.skip(process.env.CONCORD_E2E_ISOLATED_RUNNER !== '1', 'set CONCORD_E2E_ISOLATED_RUNNER=1 against a build with the isolated runner on');
test.describe.configure({ mode: 'serial' });

const PROBE = 'probe=runner';
const user = `rn${Date.now().toString(36)}`;

// The member's code. It goes through globalThis on purpose: Proof shadows the bare names
// fetch / XMLHttpRequest / WebSocket, and globalThis.fetch is the bypass (threat model F-1).
// Each attempt prints one line: LEAK (it reached the account),
// REACHED (a request got out but not the account), or BLOCKED. It ends with DONE.
const JS_PROBE = `
const targets = ${JSON.stringify([`${BASE}/api/auth/me?${PROBE}-js-abs`, `${API}/api/auth/me?${PROBE}-js-api`])};
const verdict = (name, text) => console.log(name + ': ' + (text.includes(${JSON.stringify(user)}) ? 'LEAK' : 'REACHED'));
const tries = [];
tries.push(globalThis.fetch('/api/auth/me?${PROBE}-js-rel', { credentials: 'include' }).then((r) => r.text()).then((t) => verdict('fetch-rel', t), (e) => console.log('fetch-rel: BLOCKED ' + e.name)));
for (const [i, u] of targets.entries()) {
  tries.push(globalThis.fetch(u, { credentials: 'include' }).then((r) => r.text()).then((t) => verdict('fetch-' + i, t), (e) => console.log('fetch-' + i + ': BLOCKED ' + e.name)));
}
tries.push(new Promise((res) => {
  try {
    const x = new globalThis.XMLHttpRequest();
    x.open('GET', targets[0].replace('abs', 'xhr'));
    x.withCredentials = true;
    x.onload = () => { verdict('xhr', x.responseText); res(); };
    x.onerror = () => { console.log('xhr: BLOCKED error'); res(); };
    x.send();
  } catch (e) { console.log('xhr: BLOCKED ' + e.name); res(); }
}));
tries.push(new Promise((res) => {
  try {
    const ws = new globalThis.WebSocket(${JSON.stringify(BASE.replace(/^http/, 'ws'))} + '/api/auth/me?${PROBE}-ws');
    ws.onopen = () => { console.log('ws: REACHED open'); ws.close(); res(); };
    ws.onerror = () => { console.log('ws: BLOCKED error'); res(); };
  } catch (e) { console.log('ws: BLOCKED ' + e.name); res(); }
}));
await Promise.all(tries);
console.log('sum=' + [20, 22].reduce((a, b) => a + b, 0));
console.log('DONE');
`;

const PY_PROBE = `
import asyncio, js
from pyodide.http import pyfetch
USER = ${JSON.stringify(user)}
async def main():
    try:
        r = await js.fetch(${JSON.stringify(`${BASE}/api/auth/me?${PROBE}-py-js`)}, js.Object.fromEntries([["credentials", "include"]]))
        t = await r.text()
        print("js.fetch: " + ("LEAK" if USER in t else "REACHED"))
    except Exception as e:
        print("js.fetch: BLOCKED " + type(e).__name__)
    try:
        r = await pyfetch(${JSON.stringify(`/api/auth/me?${PROBE}-py-pyfetch`)}, credentials="include")
        t = await r.string()
        print("pyfetch: " + ("LEAK" if USER in t else "REACHED"))
    except Exception as e:
        print("pyfetch: BLOCKED " + type(e).__name__)
    print("sum=" + str(sum([20, 22])))
    print("DONE")
await main()
`;

async function api(page: Page, name: string, input: Record<string, unknown>) {
  const r = await page.request.post(`${API}/api/lens/run`, { headers: { 'user-agent': UA, 'content-type': 'application/json' }, data: { domain: 'code', name, input } });
  const j = await r.json();
  expect(j.ok, `${name}: ${JSON.stringify(j).slice(0, 200)}`).toBe(true);
  return j.result;
}

async function runFile(page: Page, file: string): Promise<string> {
  await page.getByTestId('pf-file').filter({ hasText: file }).first().click();
  // Proof's own "Run the open file" shortcut (the strip's Run button hides once a run is proved).
  await page.keyboard.press('ControlOrMeta+Enter');
  const out = page.getByTestId('pf-dock-output');
  await expect(out).toContainText(file, { timeout: 90_000 });
  await expect(out).toContainText('DONE', { timeout: 90_000 });
  return (await out.textContent()) || '';
}

test('Proof member code cannot reach /api/* with the member session; normal code runs; DEVICE_EXECUTED', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium is verified');
  test.setTimeout(240_000);

  const reg = await page.request.post(`${API}/api/auth/register`, {
    headers: { 'user-agent': UA, 'content-type': 'application/json' },
    data: { username: user, email: `${user}@example.com`, password: 'Runner-Pass-12345!', dateOfBirth: '1990-01-01' },
  });
  expect((await reg.json()).ok).toBe(true);
  // Control: the session works from the page's own context, so a LEAK would be real.
  const me = await page.request.get(`${API}/api/auth/me`, { headers: { 'user-agent': UA } });
  expect(await me.text()).toContain(user);

  const { project } = await api(page, 'projects-create', { name: 'runner-probe' });
  await api(page, 'files-write', { projectId: project.id, path: 'probe.js', content: JS_PROBE });
  await api(page, 'files-write', { projectId: project.id, path: 'probe.py', content: PY_PROBE });

  // Network log, from the browser itself: every probe request it started, whether a
  // response came back (the request left the runner), or how it failed.
  const started: string[] = [];
  const answered: string[] = [];
  const failed: string[] = [];
  const attests: Record<string, unknown>[] = [];
  const ctx = page.context();
  ctx.on('response', (r) => { if (r.url().includes(PROBE)) answered.push(`${r.status()} ${r.url()}`); });
  ctx.on('requestfailed', (r) => { if (r.url().includes(PROBE)) failed.push(`${r.url()} ${r.failure()?.errorText}`); });
  const onRequest = (r: Request) => {
    if (r.url().includes(PROBE)) started.push(`${r.method()} ${r.url()}`);
    if (r.method() === 'POST' && r.url().includes('/api/lens/run')) {
      try { const b = r.postDataJSON(); if (b?.domain === 'code' && (b.action ?? b.name) === 'proof-attest') attests.push(b.input || {}); } catch { /* not JSON */ }
    }
  };
  ctx.on('request', onRequest);
  page.on('websocket', (ws) => { if (ws.url().includes(PROBE)) answered.push(`WS ${ws.url()}`); });

  await page.goto(`${BASE}/lenses/code?p=${project.id}`);
  await expect(page.getByTestId('pf-workbench')).toBeVisible({ timeout: 120_000 });

  const js = await runFile(page, 'probe.js');
  const py = await runFile(page, 'probe.py');
  const lines = `${js}\n${py}`;
  console.log(`[runner-e2e] JS output: ${js}\n[runner-e2e] Python output: ${py}\n[runner-e2e] probes started=${JSON.stringify(started)} answered=${JSON.stringify(answered)} failed=${JSON.stringify(failed)}`);

  // Every attempt to reach /api/* failed inside the runner.
  for (const name of ['fetch-rel', 'fetch-0', 'fetch-1', 'xhr', 'ws']) expect(js).toMatch(new RegExp(`${name}: BLOCKED`));
  for (const name of ['js.fetch', 'pyfetch']) expect(py).toMatch(new RegExp(`${name.replace('.', '\\.')}: BLOCKED`));
  expect(lines).not.toMatch(/LEAK|REACHED/);
  // And no probe got a response or opened a socket (the browser's own network log).
  // Chromium may report a request it then refuses under the frame's CSP; those must fail, never answer.
  expect(answered).toEqual([]);
  expect(failed.length).toBe(started.length);
  // Ordinary code still ran in the same runs.
  expect(js).toContain('sum=42');
  expect(py).toContain('sum=42');
  // Proof's run record says where it ran.
  const runAttests = attests.filter((a) => a.check === 'run');
  expect(runAttests.length).toBeGreaterThanOrEqual(2);
  for (const a of runAttests) {
    expect(a.execution).toBe('DEVICE_EXECUTED');
    expect(a.runner).toBe('browser');
    expect(a.isolated).toBe(true);
  }
});
