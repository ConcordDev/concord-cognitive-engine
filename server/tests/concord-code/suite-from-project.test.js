// The batch suite built from the server's copy of the project: the device runs
// the bytes apply / push will ship, every project test file, and a lane fix
// the member never put in the project is refused rather than tested as old code.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/concord-code/suite-from-project.test.js
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, appendEvent, getTicket } from "../../lib/concord-code/ledger.js";
import { formBatches } from "../../lib/concord-code/lanes.js";
import { sha256Hex } from "../../lib/concord-code/pin-sources.js";

const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const TEST = "import { total } from './total.js';\ntest('qty', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('qty'); });\n";

const files = new Map();
const ws = { projects: new Map([["u1", [{ id: "P1" }, { id: "P2" }]]]), files: new Map([["u1", new Map([["P1", files], ["P2", new Map([["a.js", { content: "x" }]])]])]]) };
const env = { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "u1", CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_RUNNER: "1" };
let server, base, db, n = 0;
async function call(path, body, user = "u1") {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
function setProject(entries) { files.clear(); for (const [p, c] of entries) files.set(p, { content: c }); }
/** A held batch of one ticket whose lane proposed FIXED for src/total.js. */
function laneBatch() {
  const id = `T${++n}`;
  openTicket(db, { userId: "u1", ticket: { id, title: "Total ignores qty", root_cause_group: `g${n}`, suspected_area: ["src/total.js"], repo_kind: "concord", repo_id: "P1", tier: "MID" } });
  formBatches(db, { userId: "u1", now: 1_800_000_000 });
  appendEvent(db, { ticketId: id, userId: "u1", kind: "lane_patch", data: { lane_patch: { run_id: `run${n}`, path: "src/total.js", content: FIXED, base_sha: sha256Hex(BUGGY), after_sha: sha256Hex(FIXED), reason: "qty" } } });
  appendEvent(db, { ticketId: id, userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY", run_id: `run${n}` } });
  return { id, batchId: getTicket(db, id, "u1").batch_id };
}

before(async () => {
  db = await ccDb();
  db.exec(AUDIT_DDL);
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env, workspace: () => ws });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test("a lane fix the member has not put in the project is refused, not tested as the old code", async () => {
  setProject([["src/total.js", BUGGY], ["src/total.test.js", TEST]]);
  const { batchId } = laneBatch();
  const r = await call(`/api/concord-code/batches/${batchId}/suite-job`, { projectId: "P1" });
  assert.deepEqual([r.status, r.body.error, r.body.paths], [409, "lane_fix_not_in_project", ["src/total.js"]]);
});

test("built from the project: the fixed file is the edit, every test file runs, and the device gets the server's copy", async () => {
  setProject([["src/total.js", FIXED], ["src/total.test.js", TEST], ["src/util.js", "export const one = 1;\n"], ["README.md", "# shop\n"], ["test_api.py", "def test_x():\n  assert True\n"]]);
  const { batchId } = laneBatch();
  const j = await call(`/api/concord-code/batches/${batchId}/suite-job`, { projectId: "P1", edits: [{ path: "src/total.js", content: "a client copy is ignored" }] });
  assert.equal(j.status, 200, JSON.stringify(j.body));
  assert.deepEqual(j.body.built, { edits: ["src/total.js"], testFiles: ["src/total.test.js", "test_api.py"], contextFiles: 3 });
  const red = await call(`/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token });
  assert.equal(red.status, 200, JSON.stringify(red.body));
  const payload = red.body.job.payload;
  assert.deepEqual(payload.edits, [{ path: "src/total.js", content: FIXED }]);
  assert.deepEqual(payload.context.map((f) => f.path), ["src/total.test.js", "src/util.js", "test_api.py"], "README is not source");
  const report = { execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash: j.body.patchHash, total: 2, passed: 2, failed: 0, elapsedMs: 3 };
  const s = await call(`/api/concord-code/batches/${batchId}/suite-report`, { jobId: j.body.job.id, report });
  assert.deepEqual([s.status, s.body.status], [200, "ready"], JSON.stringify(s.body));
});

test("refuses with a reason: no test files, a project that is not the tickets', someone else's project", async () => {
  setProject([["src/total.js", FIXED]]);
  const { batchId } = laneBatch();
  const none = await call(`/api/concord-code/batches/${batchId}/suite-job`, { projectId: "P1" });
  assert.deepEqual([none.status, none.body.error], [409, "no_test_files"]);
  const other = await call(`/api/concord-code/batches/${batchId}/suite-job`, { projectId: "P2" });
  assert.deepEqual([other.status, other.body.error], [409, "wrong_project"]);
  const notMine = await call(`/api/concord-code/batches/${batchId}/suite-job`, { projectId: "P9" });
  assert.deepEqual([notMine.status, notMine.body.error], [404, "no_project"]);
});
