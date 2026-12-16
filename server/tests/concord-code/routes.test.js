// Wiring pins for routes/concord-code.js: status, runner policy, device job,
// change receipt. Real libraries, a real express app on a loopback port, fake
// auth (req.user). The device result is a hand-built client report: no member
// code runs anywhere in this test, and none would on the server.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import Database from "better-sqlite3";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { patchHash, verifyChangeReceipt } from "../../lib/concord-code/receipts.js";
import { patchHashOf } from "../../lib/concord-code/edits-hash.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";

const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const PIN = "src/total.pin.test.js";
const FIX = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN_SRC = "import { total } from './total.js';\ntest('qty', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";
const PATCH = "--- a/src/total.js\n+++ b/src/total.js\n@@ -1 +1 @@\n-x\n+y\n";
const jobBody = () => ({ ticketId: "FIX-1", patch: PATCH, pinPath: PIN, language: "javascript", changed: [{ path: "src/total.js", content: FIX }, { path: PIN, content: PIN_SRC }] });
const device = (over = {}) => ({
  execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: PIN, patchHash: patchHash(PATCH),
  pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 }, elapsedMs: 12, ...over,
});

let server, base, db, env;
const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
async function call(method, path, body, user = "u1") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}

before(async () => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  db = new Database(":memory:");
  db.exec(AUDIT_DDL);
  env = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  if (savedKey === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY; else process.env.CONCORD_RECEIPT_SIGNING_KEY = savedKey;
  resetSigningKeyCache();
});
beforeEach(() => { for (const k of Object.keys(env)) delete env[k]; });
const allOn = () => Object.assign(env, { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_RUNNER: "1" });

describe("concord-code routes", () => {
  test("flags off: status says turned off, every other route is absent (404), sign-in is required", async () => {
    assert.equal((await call("GET", "/api/concord-code/status", null, null)).status, 401);
    const s = await call("GET", "/api/concord-code/status");
    assert.deepEqual(s.body, { ok: true, pipeline: false, runner: false, reason: "The fix pipeline is turned off on the server." });
    for (const [m, p] of [["GET", "/api/concord-code/runner-policy"], ["POST", "/api/concord-code/jobs"], ["POST", "/api/concord-code/jobs/x/receipt"], ["POST", "/api/concord-code/receipts/verify"]]) {
      assert.equal((await call(m, p, {})).status, 404, `${m} ${p}`);
    }
  });

  test("pipeline on, runner flag off: connected, device runs off, and jobs are refused", async () => {
    env.CONCORD_CODE_PIPELINE = "1";
    const s = await call("GET", "/api/concord-code/status");
    assert.equal(s.body.pipeline, true);
    assert.equal(s.body.runner, false);
    const j = await call("POST", "/api/concord-code/jobs", jobBody());
    assert.equal(j.status, 409);
    assert.equal(j.body.error, "runner_off");
  });

  test("happy path: job → redeem → receipt is DEVICE_EXECUTED, client-attested, and verifies; one audit line, no code in it", async () => {
    allOn();
    assert.equal((await call("GET", "/api/concord-code/status")).body.runner, true);
    const pol = await call("GET", "/api/concord-code/runner-policy");
    assert.equal(pol.body.enabled, true);
    assert.equal(pol.body.label, "ran on your device");
    const j = await call("POST", "/api/concord-code/jobs", jobBody());
    assert.equal(j.status, 200, JSON.stringify(j.body));
    assert.equal(j.body.gate.execution, "NOT_EXECUTED");
    assert.equal(j.body.patchHash, patchHash(PATCH));
    const red = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token });
    assert.equal(red.body.ok, true);
    assert.equal(red.body.job.payload.patch, PATCH);
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token })).body.error, "token_used");
    const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: device() });
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal(rc.body.receipt.execution, "DEVICE_EXECUTED");
    assert.equal(rc.body.receipt.editsHash, patchHashOf(jobBody().changed), "the receipt names the edits as well as the diff");
    assert.equal(rc.body.receipt.device.attestedBy, "client");
    assert.equal(rc.body.receipt.device.label, "ran on your device");
    assert.match(rc.body.receipt.serverStatement, /^Concord did not run this code/);
    assert.deepEqual(rc.body.check, { valid: true, reason: null });
    const v = await call("POST", "/api/concord-code/receipts/verify", { receipt: rc.body.receipt });
    assert.deepEqual(v.body.check, { valid: true, reason: null });
    const rows = db.prepare("SELECT details FROM audit_log").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].details.includes("price"), false, "the audit line carries the code's hash, never the code");
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: device() })).status, 409);
  });

  test("a report for another patch, or one claiming plain EXECUTED, never yields DEVICE_EXECUTED", async () => {
    allOn();
    for (const bad of [device({ patchHash: patchHash("something else") }), device({ execution: "EXECUTED" })]) {
      const j = await call("POST", "/api/concord-code/jobs", jobBody());
      const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: bad });
      assert.equal(rc.body.receipt.execution, "NOT_EXECUTED");
      assert.equal(rc.body.receipt.device, null);
      assert.ok(["patch_mismatch", "not_device_executed"].includes(rc.body.receipt.deviceRefused), rc.body.receipt.deviceRefused);
      assert.equal(verifyChangeReceipt(rc.body.receipt).valid, true);
    }
  });

  test("another member cannot redeem or receipt a job; the kill switch refuses runs; credentials in a job are refused", async () => {
    allOn();
    const j = await call("POST", "/api/concord-code/jobs", jobBody());
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token }, "u2")).status, 404);
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: device() }, "u2")).status, 404);
    const leak = await call("POST", "/api/concord-code/jobs", { ...jobBody(), changed: [{ path: "a.js", content: "const t = 'ghp_" + "a".repeat(36) + "';" }] });
    assert.equal(leak.status, 400);
    assert.equal(leak.body.error, "credential_in_payload");
    env.CONCORD_CODE_DEVICE_RUNNER_DISABLED = "1";
    assert.equal((await call("GET", "/api/concord-code/status")).body.runner, false);
    const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: device() });
    assert.equal(rc.status, 409);
    assert.equal(rc.body.error, "runner_disabled");
  });
});
