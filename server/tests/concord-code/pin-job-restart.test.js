// A device pin job survives a backend restart (migration 535).
//
// The member clicks "Run pin", the server issues a job and a one-time token,
// and the backend restarts before the browser's receipt arrives. Before: the
// job, its token state and the server's copy of what it issued lived in process
// memory, so after the restart redeem and receipt both answered no_job and the
// member had to run the pin again. Now they are a row in cc_device_jobs: a fresh
// process on the same database file redeems the token, takes the receipt and
// moves the ticket to VERIFIED, exactly once. The token itself is never stored.
//
// Real express apps (two, one per "process"), a real file database, real ledger,
// real receipt signing. The device result is a hand-built client report: no
// member code runs anywhere here.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import Database from "better-sqlite3";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";
import { up as up535 } from "../../migrations/535_cc_device_jobs.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket } from "../../lib/concord-code/ledger.js";
import { resetSigningKeyCache } from "../../lib/receipts/attest.js";
import registerCodeActions from "../../domains/code.js";

const AUDIT_DDL = "CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)";
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN_SRC = "import { total } from './total.js';\ntest('qty counts', () => { if (total([{ price: 2, qty: 3 }]) !== 6) throw new Error('x'); });\n";
const HOLDS = { pristine: { ran: true, total: 1, passed: 0, failed: 1 }, fixed: { ran: true, total: 1, passed: 1, failed: 0 } };
const ENV = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_RUNNER: "1" };

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (user, name, params) => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};

let dir, dbFile;
const open = new Set(); // every booted "process", closed in after() even when an assertion fails
const savedKey = process.env.CONCORD_RECEIPT_SIGNING_KEY;
const savedState = globalThis._concordSTATE;

/** One backend "process": its own db handle, its own app and routes, its own port. */
async function boot() {
  const db = new Database(dbFile);
  up523(db); up535(db); db.exec(AUDIT_DDL);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env: { ...ENV } });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body, user = "u1") => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-test-user": user }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const stop = async () => {
    if (!open.delete(stop)) return;
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    db.close();
  };
  open.add(stop);
  return { db, call, stop };
}

function project(user = "u1") {
  const p = code(user, "projects-create", { name: `shop-${crypto.randomUUID().slice(0, 6)}` }).project;
  code(user, "files-write", { projectId: p.id, path: "src/total.js", content: BUGGY });
  code(user, "git-stage", { projectId: p.id, paths: ["src/total.js"] });
  code(user, "git-commit", { projectId: p.id, message: "start" });
  code(user, "files-write", { projectId: p.id, path: "src/total.js", content: FIXED });
  code(user, "files-write", { projectId: p.id, path: "src/total.pin.test.js", content: PIN_SRC });
  return p.id;
}
let n = 0;
function ticket(db, user = "u1") {
  const id = `T-R${++n}`;
  assert.equal(openTicket(db, { userId: user, ticket: { id, title: "qty is ignored in total" } }).ok, true);
  return id;
}
const pinBody = (projectId) => ({ projectId, path: "src/total.js", pinPath: "src/total.pin.test.js" });
const deviceFor = (job, patchHash) => ({ execution: "DEVICE_EXECUTED", runner: "browser", language: job.payload.language, pinPath: job.payload.pinPath, patchHash, elapsedMs: 40, ...HOLDS });

before(() => {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
  globalThis._concordSTATE = { dtus: new Map() };
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-pin-restart-"));
  dbFile = path.join(dir, "concord.db");
});
after(async () => {
  for (const stop of [...open]) await stop();
  globalThis._concordSTATE = savedState;
  if (savedKey === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY; else process.env.CONCORD_RECEIPT_SIGNING_KEY = savedKey;
  resetSigningKeyCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a device pin job across a backend restart", () => {
  test("issued before the restart, redeemed and receipted after it: VERIFIED, once", async () => {
    const pid = project();
    const a = await boot();
    const tid = ticket(a.db);
    const job = await a.call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid));
    assert.equal(job.status, 200, JSON.stringify(job.body));
    await a.stop();

    const b = await boot();
    const red = await b.call("POST", `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token });
    assert.equal(red.status, 200, JSON.stringify(red.body));
    assert.equal(red.body.job.payload.fixed, FIXED);
    const rc = await b.call("POST", `/api/concord-code/jobs/${job.body.job.id}/receipt`, { device: deviceFor(red.body.job, job.body.patchHash) });
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal(rc.body.receipt.execution, "DEVICE_EXECUTED");
    assert.equal(rc.body.ticket.status, "VERIFIED");
    assert.equal(getTicket(b.db, tid, "u1").status, "VERIFIED");
    await b.stop();

    // A second restart does not reopen the job: one token use, one receipt.
    const c = await boot();
    assert.equal((await c.call("POST", `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token })).body.error, "token_used");
    assert.equal((await c.call("POST", `/api/concord-code/jobs/${job.body.job.id}/receipt`, { device: deviceFor(red.body.job, job.body.patchHash) })).body.error, "receipt_already_issued");
    await c.stop();
  });

  test("redeemed before the restart, receipted after it", async () => {
    const pid = project();
    const a = await boot();
    const tid = ticket(a.db);
    const job = await a.call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid));
    const red = await a.call("POST", `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token });
    assert.equal(red.status, 200);
    await a.stop();

    const b = await boot();
    const rc = await b.call("POST", `/api/concord-code/jobs/${job.body.job.id}/receipt`, { device: deviceFor(red.body.job, job.body.patchHash) });
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal(rc.body.ticket.status, "VERIFIED");
    await b.stop();
  });

  test("the stored row holds the token's hash, never the token; another member still gets nothing", async () => {
    const pid = project();
    const a = await boot();
    const tid = ticket(a.db);
    const job = await a.call("POST", `/api/concord-code/tickets/${tid}/pin-job`, pinBody(pid));
    const row = a.db.prepare("SELECT * FROM cc_device_jobs WHERE id = ?").get(job.body.job.id);
    assert.ok(row);
    assert.equal(row.token_hash, crypto.createHash("sha256").update(job.body.token).digest("hex"));
    assert.ok(!Object.values(row).some((v) => typeof v === "string" && v.includes(job.body.token)), "plain token stored");
    await a.stop();

    const b = await boot();
    assert.equal((await b.call("POST", `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: job.body.token }, "u2")).status, 404);
    assert.equal((await b.call("POST", `/api/concord-code/jobs/${job.body.job.id}/redeem`, { token: "wrong" })).body.error, "bad_token");
    await b.stop();
  });
});
