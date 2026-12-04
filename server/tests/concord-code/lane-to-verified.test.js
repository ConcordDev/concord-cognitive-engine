// The whole lane path, on the server: a lane writes the fix (real cockpit engine,
// fake brain), the member takes it into the project, the pin runs on the
// member's device (the device report is supplied, as the browser would send it),
// and the ticket is VERIFIED only with the signed receipt of a pin that held.
// Nothing here calls a real model or runs member code on the server.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";
import { createRun, getRun } from "../../lib/cockpit/run-store.js";
import { driveRun } from "../../lib/cockpit/engine.js";
import { makeExec } from "../../lib/cockpit/executor.js";
import { verifyStep } from "../../lib/cockpit/verifier.js";
import { tierGateForRun } from "../../lib/concord-code/tier-policy.js";
import { laneTick } from "../../lib/concord-code/lanes.js";
import registerCodeActions from "../../domains/code.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const AUDIT_DDL = "CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN = "src/total.pin.test.js";
const PIN_SRC = "import { total } from './total.js';\ntest('qty counts', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";
const LANES = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (name, params, user = "u1") => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};
const saved = (pid, p) => globalThis._concordSTATE.codeLens.files.get("u1").get(pid).get(p)?.content;

let server, base, db, env;
const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
const savedState = globalThis._concordSTATE;
async function call(method, url, body, user = "u1") {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}

before(async () => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  globalThis._concordSTATE = { dtus: new Map() };
  db = await ccDb();
  db.exec(AUDIT_DDL);
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(db);
  env = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env, lensAction: (k) => ACTIONS.get(k) });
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
  Object.assign(env, { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "u1" });
});

let n = 0;
/** A project with the bug committed and its pin test saved; a lane writes the fix. */
async function laneFixed() {
  const pid = code("projects-create", { name: `shop-${++n}` }).project.id;
  code("files-write", { projectId: pid, path: "src/total.js", content: BUGGY });
  code("files-write", { projectId: pid, path: PIN, content: PIN_SRC });
  code("git-stage", { projectId: pid });
  code("git-commit", { projectId: pid, message: "start" });
  const tid = `T-${n}`;
  assert.equal(openTicket(db, { userId: "u1", ticket: { id: tid, title: "Total ignores qty", repo_kind: "concord", repo_id: pid, suspected_area: ["src/total.js"], tier: "CHEAP" } }).ok, true);
  const now = 1_800_000_000 + n * 100;
  const tick = laneTick(db, { createRun, env: { ...env }, now });
  const s = tick.started.find((x) => x.ticketId === tid);
  assert.ok(s, JSON.stringify(tick));
  const run = getRun(db, s.runId);
  const brainChat = async () => ({ ok: true, text: JSON.stringify({ path: "src/total.js", content: FIXED, reason: "multiply by qty" }) });
  await driveRun({ db, runId: run.id, owner: "t", maxTicks: 20, deps: {
    exec: makeExec({ db, userId: "u1", runMacro: async () => ({ ok: false }), lensActions: new Map(), surface: run.surface, runId: run.id }),
    lensActions: new Map(), verify: verifyStep, tierGate: tierGateForRun(run), sleep: async () => {}, lane: { brainChat },
  } });
  laneTick(db, { createRun: () => ({ ok: false }), env: { ...env }, now: now + 1 });
  assert.equal(getTicket(db, tid, "u1").status, "FIXED_PENDING_VERIFY");
  return { pid, tid };
}

/** The device half of the pin, as the browser reports it. */
async function devicePin(tid, pid, { fixedPasses = true } = {}) {
  const j = await call("POST", `/api/concord-code/tickets/${tid}/pin-job`, { projectId: pid, path: "src/total.js", pinPath: PIN });
  assert.equal(j.status, 200, JSON.stringify(j.body));
  assert.equal((await call("POST", `/api/concord-code/jobs/${j.body.job.id}/redeem`, { token: j.body.token })).status, 200);
  const device = { execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: PIN, patchHash: j.body.patchHash, elapsedMs: 5,
    pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: fixedPasses ? 1 : 0, failed: fixedPasses ? 0 : 1 } };
  return call("POST", `/api/concord-code/jobs/${j.body.job.id}/receipt`, { device });
}

describe("a lane's fix, taken in and pinned on the device", () => {
  test("lane fix -> taken into the project -> pin holds on the device -> VERIFIED with a receipt", async () => {
    const { pid, tid } = await laneFixed();
    assert.equal(saved(pid, "src/total.js"), BUGGY, "the lane did not touch the project");
    const tk = await call("POST", `/api/concord-code/tickets/${tid}/take-lane-fix`, { projectId: pid });
    assert.equal(tk.status, 200, JSON.stringify(tk.body));
    assert.deepEqual(tk.body.taken.paths, ["src/total.js"]);
    assert.equal(tk.body.ticket.status, "FIXED_PENDING_VERIFY", "taking the fix verifies nothing");
    assert.equal(saved(pid, "src/total.js"), FIXED);
    const rc = await devicePin(tid, pid);
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal(rc.body.ticket.status, "VERIFIED");
    assert.ok(rc.body.receipt?.signature?.digest, "verified only with a signed receipt");
    const kinds = listEvents(db, tid, "u1").map((e) => e.kind);
    assert.deepEqual(kinds.filter((k) => ["lane_patch", "lane_fix_taken", "receipt"].includes(k)), ["lane_patch", "lane_fix_taken", "receipt"]);
  });

  test("a pin that still fails on the lane's fix is never VERIFIED", async () => {
    const { pid, tid } = await laneFixed();
    await call("POST", `/api/concord-code/tickets/${tid}/take-lane-fix`, { projectId: pid });
    const rc = await devicePin(tid, pid, { fixedPasses: false });
    // The run is recorded honestly (a pin that did not hold), and nothing is verified.
    assert.equal(rc.body.ticket?.status, "FIXED_PENDING_VERIFY", JSON.stringify(rc.body.ticket));
    assert.equal(getTicket(db, tid, "u1").status, "FIXED_PENDING_VERIFY");
    const ev = listEvents(db, tid, "u1");
    assert.equal(ev.filter((e) => e.kind === "pin").at(-1).data.pin.held, false);
    assert.ok(!ev.some((e) => e.kind === "receipt"), "no receipt event, so no VERIFIED");
  });

  test("refuses: work saved since the lane read the file, taking it twice, wrong project, another member, a ticket with no lane fix", async () => {
    const a = await laneFixed();
    code("files-write", { projectId: a.pid, path: "src/total.js", content: BUGGY + "// mine\n" });
    const ch = await call("POST", `/api/concord-code/tickets/${a.tid}/take-lane-fix`, { projectId: a.pid });
    assert.deepEqual([ch.status, ch.body.error, ch.body.paths], [409, "changed_since_lane_read", ["src/total.js"]]);
    assert.equal(saved(a.pid, "src/total.js"), BUGGY + "// mine\n", "the member's work is kept");

    const b = await laneFixed();
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/take-lane-fix`, { projectId: a.pid })).body.error, "wrong_project");
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/take-lane-fix`, { projectId: b.pid }, "u2")).status, 404);
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/take-lane-fix`, { projectId: b.pid })).status, 200);
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/take-lane-fix`, { projectId: b.pid })).body.error, "already_taken");

    assert.equal(openTicket(db, { userId: "u1", ticket: { id: "T-open", title: "x", repo_kind: "concord", repo_id: b.pid, suspected_area: ["src/total.js"] } }).ok, true);
    assert.equal((await call("POST", "/api/concord-code/tickets/T-open/take-lane-fix", { projectId: b.pid })).body.error, "no_lane_fix_pending");
    for (const k of Object.keys(env)) delete env[k];
    assert.equal((await call("POST", `/api/concord-code/tickets/${b.tid}/take-lane-fix`, { projectId: b.pid })).status, 404, "off unless the pipeline is on for the caller");
  });
});
