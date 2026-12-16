// CC-RV-02 browser half, server side: the suite-job / suite-report routes. Real
// libraries (ledger, lanes, batch-suite judge, device-job store), a real express
// app on a loopback port, fake auth (req.user). The device report is hand-built:
// no member code runs here, and none would on the server.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, appendEvent, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { formBatches } from "../../lib/concord-code/lanes.js";
import { patchHashOf } from "../../lib/concord-code/project-apply.js";

const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const EDITS = [{ path: "src/total.js", content: "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n" }];
const CONTEXT = [{ path: "src/total.test.js", content: "import { total } from './total.js';\ntest('qty', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('qty'); });\n" }];
const jobBody = (over = {}) => ({ edits: EDITS, context: CONTEXT, testFiles: ["src/total.test.js"], diff: "--- a/src/total.js\n+++ b/src/total.js\n", language: "javascript", ...over });
const report = (batchId, patchHash, over = {}) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash, total: 1, passed: 1, failed: 0, elapsedMs: 9, ...over });

let server, base, db, env, batchId, n = 0;
async function call(method, path, body, user = "u1") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
/** A fresh held batch of two FIXED_PENDING_VERIFY tickets for u1. */
function heldBatch() {
  const g = `g${++n}`;
  for (const id of [`${g}-A`, `${g}-B`]) {
    openTicket(db, { userId: "u1", ticket: { id, title: `fix ${id}`, root_cause_group: g, suspected_area: ["src/total.js"], repro: "1. open cart", tier: "MID" } });
  }
  formBatches(db, { userId: "u1", now: 1_800_000_000 });
  const b = { id: getTicket(db, `${g}-A`, "u1").batch_id };
  assert.equal(getTicket(db, `${g}-B`, "u1").batch_id, b.id, "both tickets share one root cause, so one batch");
  for (const id of [`${g}-A`, `${g}-B`]) appendEvent(db, { ticketId: id, userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } });
  return { id: b.id, tickets: [`${g}-A`, `${g}-B`] };
}
const status = (id) => db.prepare("SELECT status FROM cc_batches WHERE id = ?").get(id).status;
const allOn = () => Object.assign(env, { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_RUNNER: "1" });
async function issue(id, body = jobBody()) {
  const j = await call("POST", `/api/concord-code/batches/${id}/suite-job`, body);
  assert.equal(j.status, 200, JSON.stringify(j.body));
  return j.body;
}

before(async () => {
  db = await ccDb();
  db.exec(AUDIT_DDL);
  env = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
beforeEach(() => { for (const k of Object.keys(env)) delete env[k]; batchId = heldBatch(); });

describe("batch suite on the member's device (routes)", () => {
  test("flags off: both routes are absent; pipeline on with the runner off refuses the job", async () => {
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody())).status, 404);
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, {})).status, 404);
    env.CONCORD_CODE_PIPELINE = "1";
    const j = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody());
    assert.deepEqual([j.status, j.body.error], [409, "runner_off"]);
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody(), null)).status, 401);
  });

  test("happy path: job → redeem → a passing DEVICE_EXECUTED report for the issued hash makes the batch ready", async () => {
    allOn();
    const j = await issue(batchId.id);
    assert.equal(j.patchHash, patchHashOf(EDITS), "the server hashes the edits it issued");
    const red = await call("POST", `/api/concord-code/jobs/${j.job.id}/redeem`, { token: j.token });
    assert.equal(red.body.ok, true);
    assert.deepEqual(red.body.job.payload.edits, EDITS);
    assert.deepEqual(red.body.job.payload.testFiles, ["src/total.test.js"]);
    const r = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.status, r.body.verdict, r.body.attestedBy, r.body.label], ["ready", "passed", "client", "ran on your device"]);
    assert.equal(status(batchId.id), "ready");
    for (const t of batchId.tickets) assert.equal(getTicket(db, t, "u1").status, "FIXED_PENDING_VERIFY", "a passing suite verifies nothing");
    const audit = db.prepare("SELECT details FROM audit_log ORDER BY timestamp DESC LIMIT 1").get();
    assert.equal(audit.details.includes("price"), false, "the audit line carries the hash, never the code");
    const again = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash) });
    assert.deepEqual([again.status, again.body.error], [409, "report_already_received"]);
  });

  test("a report for other edits, a server EXECUTED claim, or another batch never releases it; each uses up the job", async () => {
    allOn();
    for (const bad of [report(batchId.id, patchHashOf([{ path: "x.js", content: "y" }])), report(batchId.id, null, { execution: "EXECUTED" }), report("other-batch", null)]) {
      const j = await issue(batchId.id);
      if (bad.patchHash === null) bad.patchHash = j.patchHash;
      const r = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: bad });
      assert.equal(r.body.status, "held", JSON.stringify(r.body));
      assert.ok(["patch_mismatch", "not_device_executed", "other_batch"].includes(r.body.why), r.body.why);
      assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash) })).status, 409);
    }
    assert.equal(status(batchId.id), "held");
  });

  test("a failing or empty suite returns every ticket to the lanes with a suite_failed kickback", async () => {
    allOn();
    const j = await issue(batchId.id);
    const r = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash, { passed: 0, failed: 1 }) });
    assert.deepEqual([r.body.status, r.body.verdict], ["returned", "suite_failed"]);
    for (const t of batchId.tickets) {
      assert.equal(getTicket(db, t, "u1").status, "OPEN");
      assert.match(listEvents(db, t, "u1").find((e) => e.kind === "kickback").data.reason, /^suite_failed/);
    }
  });

  test("another member, a batch that is not held, missing tests, and the kill switch are refused", async () => {
    allOn();
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody(), "u2")).status, 404);
    const j = await issue(batchId.id);
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash) }, "u2")).status, 404);
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.job.id}/redeem`, { token: j.token }, "u2")).status, 404);
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody({ testFiles: [] }))).body.error, "tests_required");
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody({ testFiles: ["nope.test.js"] }))).body.error, "test_file_missing");
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody({ edits: [] }))).body.error, "edits_required");
    env.CONCORD_CODE_DEVICE_RUNNER_DISABLED = "1";
    const k = await call("POST", `/api/concord-code/batches/${batchId.id}/suite-report`, { jobId: j.job.id, report: report(batchId.id, j.patchHash) });
    assert.deepEqual([k.status, k.body.error], [409, "runner_disabled"]);
    assert.equal(status(batchId.id), "held");
    delete env.CONCORD_CODE_DEVICE_RUNNER_DISABLED;
    db.prepare("UPDATE cc_batches SET status = 'ready' WHERE id = ?").run(batchId.id);
    assert.equal((await call("POST", `/api/concord-code/batches/${batchId.id}/suite-job`, jobBody())).body.error, "batch_not_held");
  });
});
