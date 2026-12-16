/**
 * Concord Code wiring, happy path, against a real backend with real auth.
 *
 * A member signs up, asks the server for the pipeline status and runner policy,
 * creates a device job (the server gates the change and runs no code), redeems
 * the one-time token, reports a device run, and gets a change receipt that says
 * DEVICE_EXECUTED / "ran on your device", attested by the client.
 *
 * The device report here is hand-built: this spec checks the server wiring, not
 * the isolated runner (code-runner-isolation.spec.ts covers that). So the
 * receipt it gets proves the routes are wired and refuse what they should; it is
 * not proof that any code ran.
 *
 * Needs a backend started with CONCORD_CODE_PIPELINE=1 and CONCORD_CODE_RUNNER=1.
 * Runs only when CONCORD_E2E_CODE_PIPELINE=1.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const API = process.env.E2E_API_URL || BASE;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36';
const H = { 'user-agent': UA, 'content-type': 'application/json' };

test.skip(process.env.CONCORD_E2E_CODE_PIPELINE !== '1', 'set CONCORD_E2E_CODE_PIPELINE=1 against a backend with CONCORD_CODE_PIPELINE=1 and CONCORD_CODE_RUNNER=1');

const PIN = 'src/total.pin.test.js';
const PATCH = '--- a/src/total.js\n+++ b/src/total.js\n@@ -1 +1 @@\n-export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n+export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n';
const sha = (s: string) => createHash('sha256').update(s.replace(/\r\n?/g, '\n')).digest('hex');

async function post(req: APIRequestContext, path: string, data: unknown) {
  const r = await req.post(`${API}${path}`, { headers: H, data });
  return { status: r.status(), body: await r.json() };
}

test('status → policy → job → redeem → receipt says DEVICE_EXECUTED, ran on your device', async ({ request }) => {
  const user = `ccw${Date.now().toString(36)}`;
  const reg = await post(request, '/api/auth/register', { username: user, email: `${user}@example.com`, password: 'Wiring-Pass-12345!', dateOfBirth: '1990-01-01' });
  expect(reg.body.ok).toBe(true);

  const status = await (await request.get(`${API}/api/concord-code/status`, { headers: H })).json();
  expect(status).toMatchObject({ ok: true, pipeline: true, runner: true });
  const policy = await (await request.get(`${API}/api/concord-code/runner-policy`, { headers: H })).json();
  expect(policy).toMatchObject({ ok: true, enabled: true, label: 'ran on your device' });

  const job = await post(request, '/api/concord-code/jobs', {
    ticketId: 'FIX-E2E-1', patch: PATCH, pinPath: PIN, language: 'javascript',
    changed: [
      { path: 'src/total.js', content: 'export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n' },
      { path: PIN, content: "import { total } from './total.js';\ntest('qty', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('qty'); });\n" },
    ],
  });
  expect(job.status).toBe(200);
  expect(job.body.gate.execution).toBe('NOT_EXECUTED');
  expect(job.body.patchHash).toBe(sha(PATCH));

  const redeemed = await post(request, `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token });
  expect(redeemed.body.ok).toBe(true);
  expect((await post(request, `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token })).body.error).toBe('token_used');

  const device = {
    execution: 'DEVICE_EXECUTED', runner: 'browser', language: 'javascript', pinPath: PIN, patchHash: sha(PATCH),
    pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 }, elapsedMs: 10,
  };
  const rc = await post(request, `/api/concord-code/jobs/${job.body.job.id}/receipt`, { device });
  expect(rc.status).toBe(200);
  expect(rc.body.receipt.execution).toBe('DEVICE_EXECUTED');
  expect(rc.body.receipt.device).toMatchObject({ attestedBy: 'client', label: 'ran on your device' });
  expect(rc.body.receipt.serverStatement).toMatch(/^Concord did not run this code/);
  expect(JSON.stringify(rc.body.receipt)).not.toMatch(/"execution":"EXECUTED"/);

  // A second report for the same job is refused; a report for another patch never becomes DEVICE_EXECUTED.
  expect((await post(request, `/api/concord-code/jobs/${job.body.job.id}/receipt`, { device })).status).toBe(409);
  const job2 = await post(request, '/api/concord-code/jobs', { ticketId: 'FIX-E2E-2', patch: PATCH, pinPath: PIN, changed: [] });
  const swapped = await post(request, `/api/concord-code/jobs/${job2.body.job.id}/receipt`, { device: { ...device, patchHash: sha('other') } });
  expect(swapped.body.receipt.execution).toBe('NOT_EXECUTED');
  expect(swapped.body.receipt.deviceRefused).toBe('patch_mismatch');
});
