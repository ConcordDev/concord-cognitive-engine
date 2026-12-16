// A ticket's pin, from the board (CC-RV-01 server half).
//
// Real express app, real ledger (migration 523), real receipt signing, and a
// real code-lens workspace built through the code lens's own actions
// (projects-create, files-write, git-stage, git-commit). The device result is a
// hand-built client report: no member code runs anywhere in this test, and the
// server never runs any. What this pins:
//   - the job carries the SERVER's copies: the file at HEAD, the saved fix, the pin test;
//   - only DEVICE_EXECUTED with the pin held moves the ticket to VERIFIED;
//   - a pin that does not hold is recorded and changes no status;
//   - every refusal is a named error, and another member gets nothing.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { readPinSources, workspaceOf, pinLanguageOf } from "../../lib/concord-code/pin-sources.js";
import { verifyChangeReceipt } from "../../lib/concord-code/receipts.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";
import registerCodeActions from "../../domains/code.js";

const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN_SRC = "import { total } from './total.js';\ntest('qty counts', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (user, name, params) => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};

let server, base, db, env;
const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
const savedState = globalThis._concordSTATE;
async function call(method, path, body, user = "u1") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}

/** A project with src/total.js committed buggy, then fixed and a pin test saved. */
function project(user = "u1", { commit = true, fix = true } = {}) {
  const p = code(user, "projects-create", { name: `shop-${crypto.randomUUID().slice(0, 6)}` }).project;
  code(user, "files-write", { projectId: p.id, path: "src/total.js", content: BUGGY });
  if (commit) {
    code(user, "git-stage", { projectId: p.id, paths: ["src/total.js"] });
    code(user, "git-commit", { projectId: p.id, message: "start" });
  }
  if (fix) code(user, "files-write", { projectId: p.id, path: "src/total.js", content: FIXED });
  code(user, "files-write", { projectId: p.id, path: "src/total.pin.test.js", content: PIN_SRC });
  return p.id;
}
let n = 0;
function ticket(user = "u1") {
  const id = `T-${++n}`;
  assert.equal(openTicket(db, { userId: user, ticket: { id, title: "qty is ignored in total" } }).ok, true);
  return id;
}
const pinBody = (projectId) => ({ projectId, path: "src/total.js", pinPath: "src/total.pin.test.js" });
const deviceFor = (job, patchHash, legs) => ({
  execution: "DEVICE_EXECUTED", runner: "browser", language: job.payload.language, pinPath: job.payload.pinPath, patchHash, elapsedMs: 40, ...legs,
});
const HOLDS = { pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 } };
const NOT_FAILING = { pristine: { ran: true, total: 1, passed: 1, failed: 0 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 } };

async function pinRun(user, ticketId, projectId, legs) {
  const j = await call("POST", `/api/concord-code/tickets/${ticketId}/pin-job`, pinBody(projectId), user);
  assert.equal(j.status, 200, JSON.stringify(j.body));
  const red = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token }, user);
  assert.equal(red.status, 200, JSON.stringify(red.body));
  const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: deviceFor(red.body.job, j.body.patchHash, legs) }, user);
  return { job: j.body, payload: red.body.job.payload, receipt: rc };
}

before(async () => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  globalThis._concordSTATE = { dtus: new Map() };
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
after(() => {
  server?.close();
  globalThis._concordSTATE = savedState;
  if (savedKey === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY; else process.env.CONCORD_RECEIPT_SIGNING_KEY = savedKey;
  resetSigningKeyCache();
});
beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_RUNNER: "1" });
});

describe("pin sources from a real code-lens workspace", () => {
  test("pristine is the file at HEAD, the fix is the saved file, the pin is the saved test", () => {
    const pid = project();
    const s = readPinSources(workspaceOf(globalThis._concordSTATE), { userId: "u1", ...pinBody(pid) });
    assert.equal(s.ok, true, JSON.stringify(s));
    assert.equal(s.pristine, BUGGY);
    assert.equal(s.fixed, FIXED);
    assert.equal(s.pinTest, PIN_SRC);
    assert.match(s.change, /^concord-pin-change\/1\npath: src\/total\.js\nhead: /);
  });
  test("named refusals: no commit, no change, another member's project, pin equals target", () => {
    const ws = workspaceOf(globalThis._concordSTATE);
    assert.equal(readPinSources(ws, { userId: "u1", ...pinBody(project("u1", { commit: false })) }).reason, "no_commit");
    assert.equal(readPinSources(ws, { userId: "u1", ...pinBody(project("u1", { fix: false })) }).reason, "no_change");
    assert.equal(readPinSources(ws, { userId: "u2", ...pinBody(project("u1")) }).reason, "no_project");
    assert.equal(readPinSources(ws, { userId: "u1", projectId: project(), path: "src/total.js", pinPath: "src/total.js" }).reason, "pin_is_the_changed_file");
    assert.equal(readPinSources(null, { userId: "u1" }).reason, "no_workspace");
  });
  test("pin language comes from the file extension; others have no device runner", () => {
    assert.equal(pinLanguageOf("a/b.ts"), "typescript");
    assert.equal(pinLanguageOf("a/b.py"), "python");
    assert.equal(pinLanguageOf("a/b.mjs"), "javascript");
    assert.equal(pinLanguageOf("a/b.rs"), null);
  });
});

describe("POST /api/concord-code/tickets/:id/pin-job and the receipt", () => {
  test("a held pin: the job carries the server's copies; the receipt is DEVICE_EXECUTED; the ticket is VERIFIED", async () => {
    const pid = project();
    const tid = ticket();
    const { job, payload, receipt } = await pinRun("u1", tid, pid, HOLDS);
    assert.deepEqual({ pristine: payload.pristine, fixed: payload.fixed, pinTest: payload.pinTest, kind: payload.kind }, { pristine: BUGGY, fixed: FIXED, pinTest: PIN_SRC, kind: "pin" });
    assert.equal(job.gate.checks.pin.ok, true);
    assert.equal(job.gate.execution, "NOT_EXECUTED");
    assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
    assert.equal(receipt.body.receipt.execution, "DEVICE_EXECUTED");
    assert.equal(receipt.body.receipt.device.pinHeld, true);
    assert.equal(receipt.body.receipt.device.attestedBy, "client");
    assert.equal(verifyChangeReceipt(receipt.body.receipt).valid, true);
    assert.deepEqual(receipt.body.ticket, { id: tid, status: "VERIFIED" });
    assert.equal(getTicket(db, tid, "u1").status, "VERIFIED");
    const ev = listEvents(db, tid, "u1");
    assert.deepEqual(ev.map((e) => e.kind), ["opened", "pin", "status", "receipt"]);
    const pin = ev.find((e) => e.kind === "pin").data.pin;
    assert.equal(pin.held, true);
    assert.equal(pin.receipt_digest, receipt.body.receipt.signature.digest);
    assert.equal(ev.at(-1).data.receipt_id, receipt.body.receipt.signature.digest);
    assert.equal(ev.at(-1).data.verification, "DEVICE_EXECUTED");
  });

  test("a pin that passes on the pristine code proves nothing: recorded, no status change", async () => {
    const tid = ticket();
    const { receipt } = await pinRun("u1", tid, project(), NOT_FAILING);
    assert.equal(receipt.status, 200);
    assert.equal(receipt.body.receipt.device.pinHeld, false);
    assert.deepEqual(receipt.body.ticket, { id: tid, status: "OPEN" });
    const pin = listEvents(db, tid, "u1").find((e) => e.kind === "pin").data.pin;
    assert.equal(pin.held, false);
  });

  test("a report for another change is NOT_EXECUTED and verifies nothing", async () => {
    const pid = project();
    const tid = ticket();
    const j = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid));
    const red = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token });
    const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: deviceFor(red.body.job, "sha256:" + "0".repeat(64), HOLDS) });
    assert.equal(rc.body.receipt.execution, "NOT_EXECUTED");
    assert.equal(rc.body.receipt.deviceRefused, "patch_mismatch");
    assert.equal(getTicket(db, tid, "u1").status, "OPEN");
  });

  test("refusals are named: another member, unknown ticket, verified ticket, no commit, bad language", async () => {
    const pid = project();
    const tid = ticket();
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid), "u2")).status, 404);
    assert.equal((await call("POST", "/api/concord-code/tickets/nope/pin-job", pinBody(pid))).body.error, "no_ticket");
    const noCommit = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(project("u1", { commit: false })));
    assert.deepEqual([noCommit.status, noCommit.body.error], [409, "no_commit"]);
    const rs = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, { projectId: pid, path: "src/lib.rs", pinPath: "src/total.pin.test.js" });
    assert.equal(rs.body.error, "unsupported_language");
    const mix = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, { projectId: pid, path: "src/total.js", pinPath: "tests/test_total.py" });
    assert.equal(mix.body.error, "pin_language_mismatch");
    await pinRun("u1", tid, pid, HOLDS);
    const again = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid));
    assert.deepEqual([again.status, again.body.error, again.body.status], [409, "ticket_not_pinnable", "VERIFIED"]);
  });

  test("a GitHub ticket has no project to pin; a project ticket is pinned only in its own project", async () => {
    const pid = project();
    const gh = `T-gh-${++n}`;
    assert.equal(openTicket(db, { userId: "u1", ticket: { id: gh, title: "x", repo_kind: "github", repo_id: "acme/shop@main" } }).ok, true);
    const a = await call("POST", `/api/concord-code/tickets/${gh}/pin-job`, pinBody(pid));
    assert.deepEqual([a.status, a.body.error], [409, "pin_concord_projects_only"]);
    const other = `T-cc-${++n}`;
    assert.equal(openTicket(db, { userId: "u1", ticket: { id: other, title: "x", repo_kind: "concord", repo_id: "some-other-project" } }).ok, true);
    const b = await call("POST", `/api/concord-code/tickets/${other}/pin-job`, pinBody(pid));
    assert.deepEqual([b.status, b.body.error], [409, "wrong_project"]);
    const own = `T-cc-${++n}`;
    assert.equal(openTicket(db, { userId: "u1", ticket: { id: own, title: "x", repo_kind: "concord", repo_id: pid } }).ok, true);
    assert.equal((await call("POST", `/api/concord-code/tickets/${own}/pin-job`, pinBody(pid))).status, 200);
  });

  test("off unless the pipeline and runner are on for the caller, and the kill switch wins", async () => {
    const tid = ticket();
    const pid = project();
    for (const k of Object.keys(env)) delete env[k];
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid))).status, 404);
    Object.assign(env, { CONCORD_CODE_PIPELINE: "1" });
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid))).body.error, "runner_off");
    Object.assign(env, { CONCORD_CODE_RUNNER: "1", CONCORD_CODE_DEVICE_RUNNER_DISABLED: "1" });
    assert.equal((await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid))).body.error, "runner_off");
  });

  test("owner preview: the owner can pin, anyone else gets 404", async () => {
    for (const k of Object.keys(env)) delete env[k];
    Object.assign(env, { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "owner" });
    const tid = ticket("owner");
    const pid = project("owner");
    const { receipt } = await pinRun("owner", tid, pid, HOLDS);
    assert.equal(receipt.body.ticket.status, "VERIFIED");
    const other = ticket("u1");
    assert.equal((await call("POST", `/api/concord-code/tickets/${other}/pin-job`, pinBody(project("u1")), "u1")).status, 404);
  });
});

describe("the red check: the pin against the committed code, before a fix", () => {
  async function redRun(user, ticketId, projectId, leg) {
    const j = await call("POST", `/api/concord-code/tickets/${ticketId}/pin-red-job`, pinBody(projectId), user);
    assert.equal(j.status, 200, JSON.stringify(j.body));
    const red = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token }, user);
    assert.equal(red.status, 200, JSON.stringify(red.body));
    const device = { execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: "src/total.pin.test.js", patchHash: j.body.patchHash, pristine: leg, elapsedMs: 9 };
    return { job: j.body, payload: red.body.job.payload, report: await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, { device }, user) };
  }

  test("runs before any fix exists, on the committed file only; recorded, no status change", async () => {
    const pid = project("u1", { fix: false });
    const tid = ticket();
    const { payload, report } = await redRun("u1", tid, pid, { ran: true, total: 1, passed: 0, failed: 1 });
    assert.deepEqual(Object.keys(payload).sort(), ["kind", "language", "path", "pinPath", "pinTest", "pristine"]);
    assert.equal(payload.pristine, BUGGY);
    assert.equal(report.status, 200, JSON.stringify(report.body));
    assert.equal(report.body.red.fails, true);
    assert.equal(report.body.red.attested_by, "client");
    assert.deepEqual(report.body.ticket, { id: tid, status: "OPEN" });
    const ev = listEvents(db, tid, "u1").find((e) => e.kind === "pin_red").data.pin_red;
    assert.equal(ev.fails, true);
    assert.equal(ev.pristine_sha, crypto.createHash("sha256").update(BUGGY).digest("hex"));
  });

  test("a pin that passes on the committed code is recorded as not failing", async () => {
    const tid = ticket();
    const { report } = await redRun("u1", tid, project("u1", { fix: false }), { ran: true, total: 1, passed: 1, failed: 0 });
    assert.equal(report.body.red.fails, false);
    assert.equal(getTicket(db, tid, "u1").status, "OPEN");
  });

  test("a red job has no change receipt, a report for another job is refused, and one report per job", async () => {
    const pid = project("u1", { fix: false });
    const tid = ticket();
    const j = await call("POST", `/api/concord-code/tickets/${tid}/pin-red-job`, pinBody(pid));
    await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token });
    const rc = await call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device: { execution: "DEVICE_EXECUTED" } });
    assert.deepEqual([rc.status, rc.body.error], [409, "red_check_has_no_receipt"]);
    const dev = (over) => ({ device: { execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: "src/total.pin.test.js", patchHash: j.body.patchHash, pristine: { ran: true, total: 1, passed: 0, failed: 1 }, elapsedMs: 1, ...over } });
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, dev({ patchHash: "sha256:" + "0".repeat(64) }))).body.error, "patch_mismatch");
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, dev({ pristine: { ran: true, total: 1, passed: 2, failed: 1 } }))).body.error, "malformed_leg");
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, dev({}), "u2")).status, 404);
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, dev({}))).status, 200);
    assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/red-report`, dev({}))).body.error, "already_reported");
  });

  test("a held pin records the shas of exactly what was verified", async () => {
    const pid = project();
    const tid = ticket();
    await pinRun("u1", tid, pid, HOLDS);
    const pin = listEvents(db, tid, "u1").find((e) => e.kind === "pin").data.pin;
    const h = (s) => crypto.createHash("sha256").update(s).digest("hex");
    assert.deepEqual([pin.pristine_sha, pin.fixed_sha, pin.pin_sha], [h(BUGGY), h(FIXED), h(PIN_SRC)]);
  });
});
