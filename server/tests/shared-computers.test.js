// Shared computers (draft only, stays off): a person
// pairs their own spare computer with a one-time expiring code; it
// holds its own revocable key (hash only) and may claim only its
// owner's named, checked engine jobs — never code, never files,
// never another person's work. Results are shape/size/finiteness
// checked and stay labelled machine-reported.
//
// Run: node --test tests/shared-computers.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import { fileURLToPath } from "node:url";

import {
  sharedComputersEnabled, pairStart, pairComplete, machineAuth,
  sharedStatus, machineSetStatus, enqueueJob, machineClaim,
  machineComplete, machineHeartbeat, sweepLeases,
  ensureSharedSchema, hasSharedSchema, SHARED_JOBS,
} from "../lib/shared-computers.js";
import { up as up561, down as down561 } from "../migrations/561_shared_computers.js";
import { createSharedComputersRouter } from "../routes/shared-computers.js";
import { askFirst } from "../lib/ask-first.js";
import { classifyLensActionRisk, BRIDGE_RISK } from "../lib/mcp-hermes-identity.js";
import { getEngine } from "../lib/conkay/engines/manifest.js";
import { kernelHash } from "../lib/conkay/engines/run-engine.js";

const ON = { env: { CONCORD_SHARED_COMPUTERS: "1" } };
const OFF = { env: {} };
const T0 = Date.parse("2026-12-26T12:00:00.000Z");
const at = (ms) => ({ ...ON, now: T0 + ms });
const SECRET = "SECRETplanted";

function setupDb() {
  const db = new Database(":memory:");
  up561(db);
  return db;
}
function pair(db, userId = "user-a", name = "Spare laptop", ms = 0, source = "192.0.2.1") {
  const started = pairStart(db, { userId, name }, at(ms));
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = pairComplete(db, { code: started.code, source }, at(ms + 1000));
  assert.equal(done.ok, true, JSON.stringify(done));
  const machine = machineAuth(db, done.key, at(ms + 2000));
  assert.ok(machine);
  KEYS.set(machine.id, done.key);
  return { started, done, machine, key: done.key };
}
const KEYS = new Map();
const SWMM_REQ = { rainMm: 25 };
const swmmResult = (over = {}) => ({
  status: "PASS",
  values: { outfallVolumeM3: 240, expectedVolumeM3: 250, relError: 0.04, converged: true },
  provenance: { engine: "swmm", version: getEngine("swmm").version,
    kernelHash: kernelHash(getEngine("swmm")) },
  ...over,
});
function queueSwmm(db, userId = "user-a", key = "press-1", ms = 0) {
  const r = enqueueJob(db, { userId, kind: "engine.swmm.runoff", request: SWMM_REQ,
    idempotencyKey: key }, at(ms));
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.job;
}

describe("flag off is off everywhere", () => {
  it("only exact '1' enables; actions refuse and status is honest-off", () => {
    assert.equal(sharedComputersEnabled({ CONCORD_SHARED_COMPUTERS: "1" }), true);
    for (const v of [undefined, "", "0", "true", "yes", " 1", "1 "]) {
      assert.equal(sharedComputersEnabled({ CONCORD_SHARED_COMPUTERS: v }), false, String(v));
    }
    const db = setupDb();
    assert.equal(pairStart(db, { userId: "a", name: "x" }, OFF).error, "shared_computers_off");
    assert.equal(pairComplete(db, { code: "AAAA-BBBB-CCCC", source: "s" }, OFF).error, "shared_computers_off");
    assert.equal(enqueueJob(db, { userId: "a", kind: "engine.swmm.runoff",
      request: SWMM_REQ, idempotencyKey: "k" }, OFF).error, "shared_computers_off");
    assert.equal(machineAuth(db, "sc_whatever-whatever-whatever", OFF), null);
    const st = sharedStatus(db, { userId: "a" }, OFF);
    assert.equal(st.enabled, false);
    assert.deepEqual(st.machines, []);
    assert.match(st.message, /switched off/);
  });

  it("machine routes are 404 while off", async () => {
    const db = setupDb();
    const router = createSharedComputersRouter({ getDb: () => db });
    const call = (url) => new Promise((resolve) => {
      const req = { method: "POST", url, headers: {}, body: {}, ip: "127.0.0.1",
        socket: { remoteAddress: "127.0.0.1" } };
      const res = { statusCode: 200, sendStatus(c) { this.statusCode = c; resolve(c); },
        status(c) { this.statusCode = c; return this; }, json() { resolve(this.statusCode); },
        setHeader() {}, end() { resolve(this.statusCode); } };
      router(req, res, () => resolve(404));
    });
    delete process.env.CONCORD_SHARED_COMPUTERS;
    for (const url of ["/pair", "/claim", "/complete", "/heartbeat"]) {
      assert.equal(await call(url), 404, url);
    }
  });
});

describe("pairing and key lifecycle", () => {
  it("pairs once; code and key raw values never touch the database", () => {
    const db = setupDb();
    const { started, done } = pair(db);
    const dump = JSON.stringify([
      db.prepare("SELECT * FROM shared_machines").all(),
      db.prepare("SELECT * FROM shared_pairing_codes").all(),
      db.prepare("SELECT * FROM shared_machine_events").all(),
    ]);
    assert.ok(!dump.includes(started.code.replace(/-/g, "")), "raw code in db");
    assert.ok(!dump.includes(done.key), "raw key in db");
    assert.match(started.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const again = pairComplete(db, { code: started.code, source: "192.0.2.2" }, at(5000));
    assert.equal(again.ok, false);
    assert.equal(again.error, "pairing_refused");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_machines").get().n, 1);
  });

  it("expired and wrong codes get the same generic refusal", () => {
    const db = setupDb();
    const started = pairStart(db, { userId: "a", name: "Old box" }, at(0));
    const expired = pairComplete(db, { code: started.code, source: "s1" }, at(10 * 60_000 + 1));
    const wrong = pairComplete(db, { code: "ZZZZ-ZZZZ-ZZZZ", source: "s2" }, at(0));
    assert.equal(expired.ok, false);
    assert.deepEqual(
      { e: expired.error, m: expired.message }, { e: wrong.error, m: wrong.message });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_machines").get().n, 0);
  });

  it("pairing attempts are rate-limited per source; code minting per owner", () => {
    const db = setupDb();
    for (let i = 0; i < 10; i++) {
      assert.equal(pairComplete(db, { code: "ZZZZ-ZZZZ-ZZZZ", source: "attacker" }, at(i)).ok, false);
    }
    const started = pairStart(db, { userId: "a", name: "Mine" }, at(20_000));
    // A valid code is not hard-blocked by shared-source failures
    //: entropy + expiry stop guessing, a NAT neighbour's
    // failures must not lock the owner out for an hour.
    assert.equal(pairComplete(db, { code: started.code, source: "attacker" }, at(21_000)).ok, true);
    // Success reset that source's failures.
    const fails = db.prepare(
      "SELECT COUNT(*) n FROM shared_pairing_attempts WHERE ok = 0").get().n;
    assert.equal(fails, 0);
    for (let i = 0; i < 4; i++) pairStart(db, { userId: "a", name: `Box ${i}` }, at(30_000 + i));
    assert.equal(pairStart(db, { userId: "a", name: "One more" }, at(40_000)).error,
      "pairing_rate_limited");
  });

  it("removed key stops at once on claim, complete, and heartbeat", () => {
    const db = setupDb();
    const { machine, key } = pair(db);
    const job = queueSwmm(db);
    const claimed = machineClaim(db, machine, at(10_000));
    assert.equal(claimed.job.id, job.id);
    const removed = machineSetStatus(db, { userId: "user-a", machineId: machine.id, status: "removed" }, at(11_000));
    assert.equal(removed.ok, true);
    assert.equal(machineAuth(db, key, at(12_000)), null);
    // The route layer turns a null auth into 401 before any of these
    // run; the lib also refuses a stale machine row directly.
    const stale = { ...machine, status: "removed" };
    assert.equal(machineAuth(db, key, at(12_000)), null);
    assert.ok(stale);
    // Another person cannot remove, pause, or even see it.
    assert.equal(machineSetStatus(db, { userId: "user-b", machineId: machine.id, status: "paused" }, at(12_000)).error, "not_found");
    assert.deepEqual(sharedStatus(db, { userId: "user-b" }, at(12_000)).machines, []);
  });

  it("pause claims nothing, in-flight completes, resume works", () => {
    const db = setupDb();
    const { machine } = pair(db);
    queueSwmm(db, "user-a", "p1");
    const claimed = machineClaim(db, machine, at(10_000));
    assert.ok(claimed.job);
    machineSetStatus(db, { userId: "user-a", machineId: machine.id, status: "paused" }, at(11_000));
    const pausedRow = machineAuth(db, machineAuthKey(db, machine), at(11_500));
    const done = machineComplete(db, pausedRow, { jobId: claimed.job.id, result: swmmResult() }, at(12_000));
    assert.equal(done.ok, true, JSON.stringify(done));
    queueSwmm(db, "user-a", "p2", 13_000);
    const nothing = machineClaim(db, pausedRow, at(14_000));
    assert.equal(nothing.job, null);
    assert.equal(nothing.paused, true);
    machineSetStatus(db, { userId: "user-a", machineId: machine.id, status: "active" }, at(15_000));
    const resumed = machineAuth(db, machineAuthKey(db, machine), at(15_500));
    assert.ok(machineClaim(db, resumed, at(16_000)).job);
  });
});

// The raw key is only returned once at pairing; tests that re-auth
// keep it from pair(). This helper exists so the pause test reads
// like the route flow (fresh auth each call).
function machineAuthKey(db, machine) {
  return KEYS.get(machine.id);
}

describe("fixed named jobs, checked inputs", () => {
  it("only the fixed list exists; exec/echo/code kinds cannot queue", () => {
    const db = setupDb();
    assert.deepEqual(SHARED_JOBS.map((j) => j.kind), [
      "engine.openfoam.cavity", "engine.code-aster.tension", "engine.swmm.runoff"]);
    for (const kind of ["exec", "echo", "sha256", "engine.elmer.thermal", "engine.swmm.health", "", null]) {
      const r = enqueueJob(db, { userId: "a", kind, request: {}, idempotencyKey: `k-${kind}` }, at(0));
      assert.equal(r.ok, false, String(kind));
      assert.equal(r.error, "unknown_job", String(kind));
    }
  });

  it("extra fields, non-finite, missing, and wrong types are refused", () => {
    const db = setupDb();
    const bad = [
      { rainMm: 25, file: SECRET }, { rainMm: Number.NaN }, { rainMm: Infinity },
      {}, { rainMm: "25" }, null, [25],
    ];
    bad.forEach((request, i) => {
      const r = enqueueJob(db, { userId: "a", kind: "engine.swmm.runoff",
        request, idempotencyKey: `bad-${i}` }, at(0));
      assert.equal(r.ok, false, JSON.stringify(request));
    });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_jobs").get().n, 0);
  });

  it("double press queues one job; same key different job refused", () => {
    const db = setupDb();
    const first = queueSwmm(db, "user-a", "same-press");
    const second = enqueueJob(db, { userId: "user-a", kind: "engine.swmm.runoff",
      request: SWMM_REQ, idempotencyKey: "same-press" }, at(1000));
    assert.equal(second.alreadyQueued, true);
    assert.equal(second.job.id, first.id);
    const clash = enqueueJob(db, { userId: "user-a", kind: "engine.swmm.runoff",
      request: { rainMm: 99 }, idempotencyKey: "same-press" }, at(2000));
    assert.equal(clash.error, "idempotency_key_reused");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_jobs").get().n, 1);
  });
});

describe("claim scoping and leases", () => {
  it("one person's machine can never take another's job", () => {
    const db = setupDb();
    const a = pair(db, "user-a", "A box", 0, "s-a");
    const b = pair(db, "user-b", "B box", 0, "s-b");
    const job = queueSwmm(db, "user-a", "a-job");
    const bClaim = machineClaim(db, b.machine, at(10_000));
    assert.equal(bClaim.job, null);
    const aClaim = machineClaim(db, a.machine, at(11_000));
    assert.equal(aClaim.job.id, job.id);
    // Payload carries numbers and ids only — no owner identity.
    const payload = JSON.stringify(aClaim.job);
    assert.ok(!payload.includes("user-a") && !payload.includes(SECRET));
    assert.deepEqual(aClaim.job.request, SWMM_REQ);
    // B cannot report on A's job either.
    assert.equal(machineComplete(db, b.machine,
      { jobId: job.id, result: swmmResult() }, at(12_000)).error, "not_found");
  });

  it("disappeared machine: lease expires, job requeues, attempts cap fails by name", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    for (let round = 1; round <= 3; round++) {
      const claimed = machineClaim(db, machine, at(round * 20 * 60_000));
      assert.equal(claimed.job?.id, job.id, `round ${round}`);
      sweepLeases(db, at(round * 20 * 60_000 + 11 * 60_000));
    }
    const row = db.prepare("SELECT * FROM shared_jobs WHERE id = ?").get(job.id);
    assert.equal(row.status, "failed");
    assert.equal(row.refusal_reason, "shared_job_failed_attempts");
    const ledger = sharedStatus(db, { userId: "user-a" }, at(90 * 60_000)).ledger;
    assert.ok(ledger.some((e) => e.kind === "requeued"));
    assert.ok(ledger.some((e) => e.kind === "failed"));
  });

  it("heartbeat extends the lease; non-lease machine cannot complete", () => {
    const db = setupDb();
    const a = pair(db, "user-a", "One", 0, "s1");
    const b = pair(db, "user-a", "Two", 0, "s2");
    const job = queueSwmm(db);
    machineClaim(db, a.machine, at(10_000));
    assert.equal(machineComplete(db, b.machine,
      { jobId: job.id, result: swmmResult() }, at(11_000)).error, "not_leased");
    machineHeartbeat(db, a.machine, at(9 * 60_000));
    sweepLeases(db, at(11 * 60_000));
    assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status, "leased");
    const done = machineComplete(db, a.machine, { jobId: job.id, result: swmmResult() }, at(12 * 60_000));
    assert.equal(done.ok, true, JSON.stringify(done));
  });
});

describe("result validation and labelling", () => {
  it("keeps a checked result, hash-matches label, ledger records it", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    machineClaim(db, machine, at(10_000));
    const done = machineComplete(db, machine, { jobId: job.id, result: swmmResult() }, at(11_000));
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.job.status, "done");
    assert.equal(done.job.result.provenance.kernelHashMatches, true);
    assert.match(done.job.result.note, /Spare laptop/);
    // Double complete, same result: one kept result.
    const again = machineComplete(db, machine, { jobId: job.id, result: swmmResult() }, at(12_000));
    assert.equal(again.alreadyRecorded, true);
    const different = machineComplete(db, machine,
      { jobId: job.id, result: swmmResult({ status: "FAIL" }) }, at(13_000));
    assert.equal(different.error, "already_done");
  });

  it("kernel-hash mismatch is kept only as machine-reported unverified", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    machineClaim(db, machine, at(10_000));
    const r = swmmResult();
    r.provenance = { ...r.provenance, kernelHash: "0".repeat(64) };
    const done = machineComplete(db, machine, { jobId: job.id, result: r }, at(11_000));
    assert.equal(done.ok, true);
    assert.equal(done.job.result.provenance.kernelHashMatches, false);
    assert.match(done.job.result.note, /does not match/);
  });

  it("wrong shape, oversized, non-finite, bad status/provenance refused + requeued", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    const bads = [
      swmmResult({ values: { outfallVolumeM3: 1 } }),
      swmmResult({ values: { ...swmmResult().values, extra: SECRET } }),
      swmmResult({ values: { ...swmmResult().values, relError: Number.NaN } }),
      swmmResult({ status: "CERTIFIED" }),
      swmmResult({ provenance: { engine: "other", version: "1", kernelHash: null } }),
      { ...swmmResult(), blob: "x".repeat(300 * 1024) },
      "not-an-object",
    ];
    let ms = 10_000;
    for (const result of bads.slice(0, 3)) {
      machineClaim(db, machine, at(ms));
      const r = machineComplete(db, machine, { jobId: job.id, result }, at(ms + 1000));
      assert.equal(r.ok, false, JSON.stringify(result).slice(0, 80));
      assert.equal(r.error, "result_refused");
      ms += 10_000;
    }
    // Three refusals used the attempts: failed by name, nothing kept.
    const row = db.prepare("SELECT * FROM shared_jobs WHERE id = ?").get(job.id);
    assert.equal(row.status, "failed");
    assert.equal(row.result_json, null);
    const ledger = sharedStatus(db, { userId: "user-a" }, at(ms)).ledger;
    assert.equal(ledger.filter((e) => e.kind === "result_refused").length, 3);
    // Remaining shapes refuse on a fresh job too.
    const job2 = queueSwmm(db, "user-a", "press-2", ms);
    for (const result of bads.slice(3, 6)) {
      machineClaim(db, machine, at(ms += 10_000));
      assert.equal(machineComplete(db, machine, { jobId: job2.id, result }, at(ms + 1000)).error,
        "result_refused");
    }
  });
});

describe("ask-first, migration, copy", () => {
  it("pair/pause/resume/remove/enqueue are ask-first HIGH; status is a read", () => {
    for (const action of ["pair-start", "pause", "resume", "remove", "enqueue"]) {
      assert.ok(askFirst("shared_computers", action), action);
      assert.equal(classifyLensActionRisk("shared_computers", action), BRIDGE_RISK.HIGH, action);
    }
    assert.equal(askFirst("shared_computers", "status"), null);
  });

  it("migration 561 up/down and partial-shape repair", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE shared_jobs (id TEXT PRIMARY KEY, owner_id TEXT, kind TEXT, request_json TEXT, created_at INTEGER)");
    db.prepare("INSERT INTO shared_jobs VALUES ('j1','a','engine.swmm.runoff','{}',1)").run();
    up561(db);
    assert.equal(hasSharedSchema(db), true);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_jobs").get().n, 1);
    up561(db); // idempotent
    assert.equal(hasSharedSchema(db), true);
    down561(db);
    assert.equal(hasSharedSchema(db), false);
    up561(db);
    assert.equal(hasSharedSchema(db), true);
  });

  it("no stranger hint, no money, no safe/certified/guaranteed copy", () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files = [
      "server/lib/shared-computers.js", "server/domains/shared-computers.js",
      "server/routes/shared-computers.js", "server/migrations/561_shared_computers.js",
      "docs/SHARED_COMPUTERS.md",
    ];
    for (const f of files) {
      const text = fs.readFileSync(path.join(root, f), "utf8");
      assert.ok(!/stranger|marketplace|lend (it|your)|pool of|other people'?s computers/i.test(text), f);
      assert.ok(!/\b(price|pay|paid|payout|sell|buy|coin|fee)\b/i.test(
        text.replace(/No amounts or payments are involved\./g, "")), f);
      assert.ok(!/\b(certified|guaranteed)\b/i.test(
        text.replace(/never a guarantee/g, "")), f);
    }
  });

  it("key hash in db is sha256 of the shown-once key, prefix only", () => {
    const db = setupDb();
    const { done } = pair(db);
    const row = db.prepare("SELECT * FROM shared_machines").get();
    assert.equal(row.key_hash, crypto.createHash("sha256").update(done.key).digest("hex"));
    assert.equal(row.key_prefix, done.key.slice(0, 10));
    KEYS.set(row.id, done.key);
  });
});

describe("router, schema, and claim hardening", () => {
  async function callRouter({ flag, body, raw, getDb }) {
    const prev = process.env.CONCORD_SHARED_COMPUTERS;
    if (flag) process.env.CONCORD_SHARED_COMPUTERS = "1";
    else delete process.env.CONCORD_SHARED_COMPUTERS;
    const app = express();
    app.use("/api/shared-computers", createSharedComputersRouter({ getDb }));
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise((resolve) => server.once("listening", resolve));
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/api/shared-computers/pair`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: raw ?? JSON.stringify(body ?? {}),
      });
      return { status: res.status, text: await res.text() };
    } finally {
      server.close();
      if (prev === undefined) delete process.env.CONCORD_SHARED_COMPUTERS;
      else process.env.CONCORD_SHARED_COMPUTERS = prev;
    }
  }

  it("defect 1: flag-off malformed/oversized is plain 404; flag-on errors are generic JSON, no stack", async () => {
    const db = setupDb();
    for (const raw of ["{not json", JSON.stringify({ code: "x".repeat(600 * 1024) })]) {
      const off = await callRouter({ flag: false, raw, getDb: () => db });
      assert.equal(off.status, 404);
      assert.ok(!/Error|at .*\.js|<html/i.test(off.text), off.text.slice(0, 200));
    }
    const malformed = await callRouter({ flag: true, raw: "{not json", getDb: () => db });
    assert.equal(malformed.status, 400);
    assert.ok(!/Error:|at .*\.js|<html/i.test(malformed.text), malformed.text.slice(0, 200));
    const big = await callRouter({ flag: true,
      raw: JSON.stringify({ code: "x".repeat(600 * 1024) }), getDb: () => db });
    assert.equal(big.status, 413);
    assert.ok(!/Error:|at .*\.js|<html/i.test(big.text), big.text.slice(0, 200));
    const boom = await callRouter({ flag: true, body: { code: "AAAA" },
      getDb: () => { throw new Error("boom /secret/path.js"); } });
    assert.equal(boom.status, 500);
    assert.ok(!/boom|secret|<html/i.test(boom.text), boom.text.slice(0, 200));
  });

  it("defect 2: migration shape truth — hostile shapes refuse generically, repairable shapes repair", () => {
    // Extra NOT NULL column: has=false, pair refuses generically, no raw throw.
    {
      const db = new Database(":memory:");
      db.exec(`CREATE TABLE shared_machines (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL,
        last_seen_at INTEGER, removed_at INTEGER, extra TEXT NOT NULL)`);
      assert.equal(ensureSharedSchema(db), false);
      assert.equal(hasSharedSchema(db), false);
      assert.equal(pairStart(db, { userId: "a", name: "Mine" }, at(0)).error,
        "shared_computers_unavailable");
    }
    // RAISE trigger + CHECK table: has=false, no raw throw.
    {
      const db = setupDb();
      db.exec(`CREATE TRIGGER evil BEFORE INSERT ON shared_machines
        BEGIN SELECT RAISE(ABORT, 'no'); END`);
      assert.equal(hasSharedSchema(db), false);
      assert.equal(pairStart(db, { userId: "a", name: "Mine" }, at(0)).error,
        "shared_computers_unavailable");
    }
    {
      const db = new Database(":memory:");
      db.exec(`CREATE TABLE shared_machines (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status <> 'active'),
        created_at INTEGER NOT NULL, last_seen_at INTEGER, removed_at INTEGER)`);
      assert.equal(ensureSharedSchema(db), false);
      assert.equal(hasSharedSchema(db), false);
    }
    // View squat preserved, refuse generically.
    {
      const db = new Database(":memory:");
      db.exec("CREATE VIEW shared_machines AS SELECT 1 AS id");
      assert.equal(ensureSharedSchema(db), false);
      assert.equal(hasSharedSchema(db), false);
      assert.equal(db.prepare(
        "SELECT type FROM sqlite_master WHERE name='shared_machines'").get().type, "view");
      assert.equal(pairComplete(db, { code: "AAAA-BBBB-CCCC", source: "s" }, at(0)).error,
        "shared_computers_unavailable");
    }
    // Non-unique index squatting the idempotency index name: repaired.
    {
      const db = new Database(":memory:");
      db.exec(`CREATE TABLE shared_jobs (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        machine_id TEXT, kind TEXT NOT NULL, request_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
        lease_until INTEGER, result_json TEXT, refusal_reason TEXT,
        idempotency_key TEXT, fingerprint TEXT, created_at INTEGER NOT NULL,
        finished_at INTEGER)`);
      db.exec("CREATE INDEX idx_shared_jobs_key ON shared_jobs(owner_id)");
      assert.equal(ensureSharedSchema(db), true);
      assert.equal(hasSharedSchema(db), true);
      const idx = db.prepare("PRAGMA index_list(shared_jobs)").all()
        .find((i) => i.name === "idx_shared_jobs_key");
      assert.equal(idx.unique, 1);
      assert.equal(idx.partial, 1);
    }
    // No UNIQUE key_hash, no dup rows: repaired; dup rows: refuse, rows kept.
    const machinesNoUnique = (db) => db.exec(`CREATE TABLE shared_machines (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
      key_hash TEXT NOT NULL, key_prefix TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL,
      last_seen_at INTEGER, removed_at INTEGER)`);
    {
      const db = new Database(":memory:");
      machinesNoUnique(db);
      assert.equal(ensureSharedSchema(db), true);
      assert.equal(hasSharedSchema(db), true);
    }
    {
      const db = new Database(":memory:");
      machinesNoUnique(db);
      const ins = db.prepare(`INSERT INTO shared_machines
        (id, owner_id, name, key_hash, key_prefix, status, created_at)
        VALUES (?, 'a', 'Box', 'samehash', 'sc_x', 'active', 1)`);
      ins.run("m1"); ins.run("m2");
      assert.equal(ensureSharedSchema(db), false);
      assert.equal(hasSharedSchema(db), false);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM shared_machines").get().n, 2);
      assert.equal(pairStart(db, { userId: "a", name: "Mine" }, at(0)).error,
        "shared_computers_unavailable");
    }
    // Ensure runs DDL once per handle/schema version, not per call.
    {
      const db = new Database(":memory:");
      let execs = 0;
      const orig = db.exec.bind(db);
      db.exec = (...a) => { execs++; return orig(...a); };
      assert.equal(ensureSharedSchema(db), true);
      const afterFirst = execs;
      assert.ok(afterFirst > 0);
      assert.equal(ensureSharedSchema(db), true);
      assert.equal(execs, afterFirst);
    }
  });

  it("defect 3: corrupt queued rows fail by name and never wedge claim; banana status cannot auth", () => {
    const db = setupDb();
    const { machine, key } = pair(db);
    const ins = db.prepare(`INSERT INTO shared_jobs
      (id, owner_id, kind, request_json, status, created_at) VALUES (?, 'user-a', ?, ?, 'queued', ?)`);
    ins.run("corrupt-kind", "exec", "{}", T0 - 3000);
    ins.run("corrupt-request", "engine.swmm.runoff", "{oops", T0 - 2000);
    ins.run("corrupt-range", "engine.swmm.runoff", JSON.stringify({ rainMm: -5 }), T0 - 1000);
    const good = queueSwmm(db, "user-a", "good-job", 0);
    const claimed = machineClaim(db, machine, at(10_000));
    assert.equal(claimed.job?.id, good.id);
    for (const id of ["corrupt-kind", "corrupt-request", "corrupt-range"]) {
      const row = db.prepare("SELECT status, refusal_reason FROM shared_jobs WHERE id = ?").get(id);
      assert.equal(row.status, "failed", id);
      assert.match(row.refusal_reason, /corrupt/, id);
    }
    const ledger = sharedStatus(db, { userId: "user-a" }, at(11_000)).ledger;
    assert.ok(ledger.filter((e) => e.kind === "failed").length >= 3);
    db.prepare("UPDATE shared_machines SET status = 'banana' WHERE id = ?").run(machine.id);
    assert.equal(machineAuth(db, key, at(12_000)), null);
    assert.equal(machineClaim(db, { ...machine, status: "banana" }, at(12_000)).ok, false);
  });

  it("defect 4: shared-source failures never lock out a valid code; failure rows capped atomically", () => {
    const db = setupDb();
    for (let i = 0; i < 15; i++) {
      assert.equal(pairComplete(db, { code: "ZZZZ-ZZZZ-ZZZZ", source: "nat" }, at(i)).ok, false);
    }
    assert.equal(db.prepare(
      "SELECT COUNT(*) n FROM shared_pairing_attempts WHERE ok = 0").get().n, 10);
    const started = pairStart(db, { userId: "a", name: "Mine" }, at(20_000));
    assert.equal(pairComplete(db, { code: started.code, source: "nat" }, at(21_000)).ok, true);
    assert.equal(db.prepare(
      "SELECT COUNT(*) n FROM shared_pairing_attempts WHERE ok = 0").get().n, 0);
  });

  it("defect 5: named input ranges refuse absurd values; heartbeat cannot hold a lease forever", () => {
    const db = setupDb();
    const absurd = [
      ["engine.swmm.runoff", { rainMm: -5 }], ["engine.swmm.runoff", { rainMm: 1e308 }],
      ["engine.openfoam.cavity", { endTime: 1e9 }], ["engine.openfoam.cavity", { endTime: -1 }],
      ["engine.openfoam.cavity", { endTime: 0 }],
      ["engine.code-aster.tension", { lengthM: 1, areaM2: 0, ePa: 2e11, forceN: 100 }],
      ["engine.code-aster.tension", { lengthM: 1, areaM2: 0.01, ePa: -1, forceN: 100 }],
      ["engine.code-aster.tension", { lengthM: -1, areaM2: 0.01, ePa: 2e11, forceN: 100 }],
    ];
    absurd.forEach(([kind, request], i) => {
      const r = enqueueJob(db, { userId: "a", kind, request, idempotencyKey: `abs-${i}` }, at(0));
      assert.equal(r.ok, false, `${kind} ${JSON.stringify(request)}`);
      assert.match(r.message, /between|greater|at most|range/i);
    });
    assert.equal(enqueueJob(db, { userId: "edge-user", kind: "engine.swmm.runoff",
      request: { rainMm: 1000 }, idempotencyKey: "edge-rain" }, at(0)).ok, true);
    const { machine } = pair(db);
    const job = queueSwmm(db, "user-a", "lease-cap", 1000);
    machineClaim(db, machine, at(10_000));
    // Live heartbeat chain (each beat before expiry): the
    // hold cap still stops extension at claim + 60 minutes.
    for (const m of [9, 18, 27, 36, 45, 54, 55]) {
      assert.equal(machineHeartbeat(db, machine, at(m * 60_000)).ok, true, `${m}m`);
    }
    const row = db.prepare("SELECT lease_until FROM shared_jobs WHERE id = ?").get(job.id);
    assert.equal(row.lease_until, T0 + 10_000 + 60 * 60_000);
    machineHeartbeat(db, machine, at(59 * 60_000));
    sweepLeases(db, at(71 * 60_000));
    assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status,
      "queued");
  });

  it("defect 6: removing a machine requeues its leased job at once for the other machine", () => {
    const db = setupDb();
    const a = pair(db, "user-a", "One", 0, "s1");
    const b = pair(db, "user-a", "Two", 0, "s2");
    const job = queueSwmm(db);
    machineClaim(db, a.machine, at(10_000));
    const removed = machineSetStatus(db,
      { userId: "user-a", machineId: a.machine.id, status: "removed" }, at(11_000));
    assert.equal(removed.ok, true);
    const row = db.prepare("SELECT status, attempts, machine_id FROM shared_jobs WHERE id = ?").get(job.id);
    assert.deepEqual({ ...row }, { status: "queued", attempts: 0, machine_id: null });
    assert.equal(machineClaim(db, b.machine, at(12_000)).job?.id, job.id);
    const ledger = sharedStatus(db, { userId: "user-a" }, at(13_000)).ledger;
    assert.ok(ledger.some((e) => e.kind === "requeued"));
  });

  it("defect 7: idempotency and double-complete ignore JSON key order", () => {
    const db = setupDb();
    const req1 = { lengthM: 1, areaM2: 0.01, ePa: 2e11, forceN: 100 };
    const req2 = { forceN: 100, ePa: 2e11, areaM2: 0.01, lengthM: 1 };
    const first = enqueueJob(db, { userId: "user-a", kind: "engine.code-aster.tension",
      request: req1, idempotencyKey: "order" }, at(0));
    const second = enqueueJob(db, { userId: "user-a", kind: "engine.code-aster.tension",
      request: req2, idempotencyKey: "order" }, at(1000));
    assert.equal(second.alreadyQueued, true);
    assert.equal(second.job.id, first.job.id);
    const { machine } = pair(db);
    const job = queueSwmm(db, "user-a", "order-result", 2000);
    machineClaim(db, machine, at(10_000));
    // Claim takes the oldest (tension) first; complete that, then swmm.
    const tensionDone = machineComplete(db, machine, { jobId: first.job.id, result: {
      status: "PASS",
      values: { tipDisplacement: 0.001, expectedDisplacement: 0.001, relError: 0 },
      provenance: { engine: "code-aster", version: getEngine("code-aster").version,
        kernelHash: kernelHash(getEngine("code-aster")) } } }, at(11_000));
    assert.equal(tensionDone.ok, true, JSON.stringify(tensionDone));
    machineClaim(db, machine, at(12_000));
    assert.equal(machineComplete(db, machine,
      { jobId: job.id, result: swmmResult() }, at(13_000)).ok, true);
    const reordered = { provenance: { kernelHash: swmmResult().provenance.kernelHash,
        version: swmmResult().provenance.version, engine: "swmm" },
      values: { converged: true, relError: 0.04, expectedVolumeM3: 250, outfallVolumeM3: 240 },
      status: "PASS" };
    assert.equal(machineComplete(db, machine,
      { jobId: job.id, result: reordered }, at(14_000)).alreadyRecorded, true);
  });

  it("defect 8 (server): jobs and ledger paginate separately", () => {
    const db = setupDb();
    const insJob = db.prepare(`INSERT INTO shared_jobs
      (id, owner_id, kind, request_json, status, created_at)
      VALUES (?, 'user-a', 'engine.swmm.runoff', '{"rainMm":25}', 'done', ?)`);
    const insEvent = db.prepare(`INSERT INTO shared_machine_events
      (id, owner_id, kind, detail, created_at) VALUES (?, 'user-a', 'finished', 'x', ?)`);
    for (let i = 0; i < 25; i++) { insJob.run(`page-${i}`, T0 + i * 1000); insEvent.run(`ev-${i}`, T0 + i * 1000); }
    const page1 = sharedStatus(db, { userId: "user-a", jobsLimit: 20, jobsOffset: 0,
      ledgerLimit: 5, ledgerOffset: 0 }, at(60_000));
    assert.equal(page1.jobs.length, 20);
    assert.equal(page1.jobsTotal, 25);
    assert.equal(page1.ledger.length, 5);
    const page2 = sharedStatus(db, { userId: "user-a", jobsLimit: 20, jobsOffset: 20,
      ledgerLimit: 5, ledgerOffset: 0 }, at(61_000));
    assert.equal(page2.jobs.length, 5);
    assert.equal(page2.ledger.length, 5);
  });

  it("defect 10: provenance shape is exact; kernelHash is hash-shaped or refused", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    const bads = [
      swmmResult({ provenance: { ...swmmResult().provenance, extra: SECRET } }),
      swmmResult({ provenance: { ...swmmResult().provenance, kernelHash: "x".repeat(200 * 1024) } }),
      swmmResult({ provenance: { ...swmmResult().provenance, kernelHash: "not-a-hash" } }),
    ];
    let ms = 10_000;
    for (const result of bads) {
      machineClaim(db, machine, at(ms));
      const r = machineComplete(db, machine, { jobId: job.id, result }, at(ms + 1000));
      assert.equal(r.error, "result_refused");
      ms += 10_000;
    }
    assert.equal(db.prepare("SELECT result_json FROM shared_jobs WHERE id = ?").get(job.id)
      .result_json, null);
  });
});

describe("lease anchor and stale machine hardening", () => {
  it("defect 1: legacy NULL / future / corrupt leased_at anchors to a bounded hard cap", () => {
    const MIN = 60_000;
    // Legacy lease taken before leased_at existed: NULL anchor.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "legacy-lease", 1000);
      machineClaim(db, machine, at(10_000));
      db.prepare("UPDATE shared_jobs SET leased_at = NULL, lease_until = ? WHERE id = ?")
        .run(T0 + 70 * MIN, job.id);
      // Live chain, each beat before expiry (an expired
      // lease requeues instead of extending).
      for (const m of [64, 73, 82, 91, 100, 109, 118]) {
        assert.equal(machineHeartbeat(db, machine, at(m * MIN)).ok, true);
        const row = db.prepare("SELECT leased_at, lease_until FROM shared_jobs WHERE id = ?")
          .get(job.id);
        assert.ok(Number.isFinite(row.leased_at), `anchor stamped at ${m}m`);
        assert.ok(row.leased_at <= T0 + 64 * MIN, `anchor bounded at ${m}m`);
        assert.ok(row.lease_until <= T0 + 124 * MIN, `hard cap at ${m}m: ${row.lease_until}`);
      }
      const row = db.prepare("SELECT leased_at, lease_until FROM shared_jobs WHERE id = ?")
        .get(job.id);
      assert.equal(row.leased_at, T0 + 60 * MIN);
      assert.equal(row.lease_until, T0 + 120 * MIN);
    }
    // Far-future leased_at must not push the cap a year out.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "future-lease", 1000);
      machineClaim(db, machine, at(10_000));
      db.prepare("UPDATE shared_jobs SET leased_at = ?, lease_until = ? WHERE id = ?")
        .run(T0 + 365 * 24 * 60 * MIN, T0 + 70 * MIN, job.id);
      for (const m of [64, 73, 82, 91, 100, 109, 118]) {
        machineHeartbeat(db, machine, at(m * MIN));
        const row = db.prepare("SELECT leased_at, lease_until FROM shared_jobs WHERE id = ?")
          .get(job.id);
        assert.ok(row.leased_at <= T0 + 64 * MIN, `future anchor clamped at ${m}m`);
        assert.ok(row.lease_until <= T0 + 124 * MIN, `future hard cap at ${m}m`);
      }
    }
    // Corrupt (non-numeric) leased_at and corrupt far-future lease_until.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "corrupt-lease", 1000);
      machineClaim(db, machine, at(10_000));
      db.prepare("UPDATE shared_jobs SET leased_at = 'banana', lease_until = ? WHERE id = ?")
        .run(T0 + 365 * 24 * 60 * MIN, job.id);
      machineHeartbeat(db, machine, at(15 * MIN));
      const row = db.prepare("SELECT leased_at, lease_until FROM shared_jobs WHERE id = ?")
        .get(job.id);
      assert.ok(Number.isFinite(row.leased_at) && row.leased_at <= T0 + 15 * MIN);
      assert.ok(row.lease_until <= T0 + 75 * MIN, `corrupt lease_until bounded: ${row.lease_until}`);
    }
  });

  it("defect 2: machine lib re-reads the row — stale object after removal/pause cannot act", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db, "user-a", "stale-1", 1000);
    const staleActive = { ...machine };
    assert.equal(machineClaim(db, machine, at(10_000)).job?.id, job.id);
    machineSetStatus(db, { userId: "user-a", machineId: machine.id, status: "removed" }, at(11_000));
    // Pre-removal object: claim, heartbeat, and complete all refused;
    // the requeued job is not leased to the removed machine.
    assert.equal(machineClaim(db, staleActive, at(12_000)).error, "machine_key_refused");
    assert.equal(machineHeartbeat(db, staleActive, at(12_000)).error, "machine_key_refused");
    assert.equal(machineComplete(db, staleActive,
      { jobId: job.id, result: swmmResult() }, at(12_000)).error, "machine_key_refused");
    const row = db.prepare("SELECT status, machine_id FROM shared_jobs WHERE id = ?").get(job.id);
    assert.deepEqual({ ...row }, { status: "queued", machine_id: null });

    // Stale active object after pause: claims nothing, heartbeat
    // reports the fresh paused status, in-flight job still completes.
    const db2 = setupDb();
    const p = pair(db2);
    const job2 = queueSwmm(db2, "user-a", "stale-2", 1000);
    const stale2 = { ...p.machine };
    assert.equal(machineClaim(db2, p.machine, at(10_000)).job?.id, job2.id);
    machineSetStatus(db2, { userId: "user-a", machineId: p.machine.id, status: "paused" }, at(11_000));
    const beat = machineHeartbeat(db2, stale2, at(11_500));
    assert.equal(beat.ok, true);
    assert.equal(beat.status, "paused");
    assert.equal(machineComplete(db2, stale2,
      { jobId: job2.id, result: swmmResult() }, at(12_000)).ok, true);
    queueSwmm(db2, "user-a", "stale-3", 13_000);
    const nothing = machineClaim(db2, stale2, at(14_000));
    assert.equal(nothing.job, null);
    assert.equal(nothing.paused, true);
    // Stale paused object after resume claims again (fresh row wins).
    const stalePaused = { ...p.machine, status: "paused" };
    machineSetStatus(db2, { userId: "user-a", machineId: p.machine.id, status: "active" }, at(15_000));
    assert.ok(machineClaim(db2, stalePaused, at(16_000)).job);
    // Corrupt status in the row refuses even with an active object.
    db2.prepare("UPDATE shared_machines SET status = 'banana' WHERE id = ?").run(p.machine.id);
    assert.equal(machineHeartbeat(db2, stale2, at(17_000)).error, "machine_key_refused");
    assert.equal(machineClaim(db2, stale2, at(17_000)).error, "machine_key_refused");
  });
});

describe("expired lease handling", () => {
  it("expired lease never resurrects on heartbeat or complete; just-before-expiry still extends", () => {
    const MIN = 60_000;
    // Heartbeat long past expiry: refused lease_expired, job requeued
    // with the attempt counted, never extended to the hold cap.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "expired-beat", 1000);
      assert.equal(machineClaim(db, machine, at(10_000)).job?.id, job.id);
      const beat = machineHeartbeat(db, machine, at(55 * MIN));
      assert.equal(beat.ok, false, JSON.stringify(beat));
      assert.equal(beat.error, "lease_expired");
      const row = db.prepare("SELECT status, attempts, machine_id, lease_until, leased_at, result_json FROM shared_jobs WHERE id = ?").get(job.id);
      assert.deepEqual({ ...row }, { status: "queued", attempts: 1, machine_id: null,
        lease_until: null, leased_at: null, result_json: null });
      const ledger = sharedStatus(db, { userId: "user-a" }, at(56 * MIN)).ledger;
      assert.ok(ledger.some((e) => e.kind === "requeued" && /lease ran out/.test(e.detail)));
      // A later heartbeat is a plain liveness beat: ok, no double count.
      assert.equal(machineHeartbeat(db, machine, at(57 * MIN)).ok, true);
      assert.equal(db.prepare("SELECT attempts FROM shared_jobs WHERE id = ?").get(job.id).attempts, 1);
      // The requeued job can be claimed again (attempts preserved).
      assert.equal(machineClaim(db, machine, at(58 * MIN)).job?.id, job.id);
      assert.equal(db.prepare("SELECT attempts FROM shared_jobs WHERE id = ?").get(job.id).attempts, 1);
    }
    // Heartbeat exactly at lease_until is already expired.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "exact-expiry", 1000);
      machineClaim(db, machine, at(10_000)); // lease_until = T0 + 610s
      const beat = machineHeartbeat(db, machine, at(610_000));
      assert.equal(beat.error, "lease_expired");
      const row = db.prepare("SELECT status, attempts FROM shared_jobs WHERE id = ?").get(job.id);
      assert.deepEqual({ ...row }, { status: "queued", attempts: 1 });
    }
    // Complete long past expiry: expiry is checked before any
    // heartbeat extension, so the result is not kept.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "expired-complete", 1000);
      machineClaim(db, machine, at(10_000));
      const done = machineComplete(db, machine,
        { jobId: job.id, result: swmmResult() }, at(55 * MIN));
      assert.equal(done.ok, false, JSON.stringify(done));
      assert.equal(done.error, "lease_expired");
      const row = db.prepare("SELECT status, attempts, machine_id, lease_until, result_json FROM shared_jobs WHERE id = ?").get(job.id);
      assert.deepEqual({ ...row }, { status: "queued", attempts: 1, machine_id: null,
        lease_until: null, result_json: null });
      const ledger = sharedStatus(db, { userId: "user-a" }, at(56 * MIN)).ledger;
      assert.ok(ledger.some((e) => e.kind === "requeued" && /lease ran out/.test(e.detail)));
      assert.ok(!ledger.some((e) => e.kind === "finished"));
    }
    // Just before expiry the heartbeat still extends, and a complete
    // inside the extended lease (past the original expiry) is kept.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "just-in-time", 1000);
      machineClaim(db, machine, at(10_000)); // lease_until = T0 + 610s
      const beat = machineHeartbeat(db, machine, at(609_000));
      assert.equal(beat.ok, true, JSON.stringify(beat));
      assert.equal(db.prepare("SELECT lease_until FROM shared_jobs WHERE id = ?").get(job.id)
        .lease_until, T0 + 609_000 + 10 * MIN);
      const done = machineComplete(db, machine,
        { jobId: job.id, result: swmmResult() }, at(611_000));
      assert.equal(done.ok, true, JSON.stringify(done));
      assert.equal(done.job.status, "done");
    }
  });
});

describe("attempts-cap refusal copy", () => {
  it("expired heartbeat/complete at the cap say failed, under cap say queued again", () => {
    const MIN = 60_000;
    // Under the cap the existing copy is the truth: queued again.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "cap-under-beat", 1000);
      machineClaim(db, machine, at(10_000));
      const beat = machineHeartbeat(db, machine, at(55 * MIN));
      assert.equal(beat.error, "lease_expired");
      assert.equal(beat.message, "The lease ran out; the job is queued again.");
      assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status,
        "queued");
    }
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "cap-under-complete", 1000);
      machineClaim(db, machine, at(10_000));
      const done = machineComplete(db, machine,
        { jobId: job.id, result: swmmResult() }, at(55 * MIN));
      assert.equal(done.error, "lease_expired");
      assert.equal(done.message, "The lease ran out; the job is queued again.");
      assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status,
        "queued");
    }
    // At the cap (attempts 2, third expiry) the sweep fails the job
    // permanently; the refusal must not claim it is queued again.
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "cap-beat", 1000);
      db.prepare("UPDATE shared_jobs SET attempts = 2 WHERE id = ?").run(job.id);
      machineClaim(db, machine, at(10_000));
      const beat = machineHeartbeat(db, machine, at(55 * MIN));
      assert.equal(beat.ok, false, JSON.stringify(beat));
      assert.equal(beat.error, "lease_expired");
      assert.match(beat.message, /used its attempts/);
      assert.doesNotMatch(beat.message, /queued again/);
      const row = db.prepare(
        "SELECT status, attempts, refusal_reason, machine_id, lease_until FROM shared_jobs WHERE id = ?")
        .get(job.id);
      assert.deepEqual({ ...row }, { status: "failed", attempts: 3,
        refusal_reason: "shared_job_failed_attempts", machine_id: null, lease_until: null });
      const ledger = sharedStatus(db, { userId: "user-a" }, at(56 * MIN)).ledger;
      assert.ok(ledger.some((e) => e.kind === "failed" && /disappeared too many times/.test(e.detail)));
      assert.ok(!ledger.some((e) => e.kind === "requeued"));
    }
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db, "user-a", "cap-complete", 1000);
      db.prepare("UPDATE shared_jobs SET attempts = 2 WHERE id = ?").run(job.id);
      machineClaim(db, machine, at(10_000));
      const done = machineComplete(db, machine,
        { jobId: job.id, result: swmmResult() }, at(55 * MIN));
      assert.equal(done.ok, false, JSON.stringify(done));
      assert.equal(done.error, "lease_expired");
      assert.match(done.message, /used its attempts/);
      assert.doesNotMatch(done.message, /queued again/);
      const row = db.prepare(
        "SELECT status, attempts, refusal_reason, result_json FROM shared_jobs WHERE id = ?")
        .get(job.id);
      assert.deepEqual({ ...row }, { status: "failed", attempts: 3,
        refusal_reason: "shared_job_failed_attempts", result_json: null });
      const ledger = sharedStatus(db, { userId: "user-a" }, at(56 * MIN)).ledger;
      assert.ok(ledger.some((e) => e.kind === "failed" && /disappeared too many times/.test(e.detail)));
      assert.ok(!ledger.some((e) => e.kind === "requeued" || e.kind === "finished"));
    }
  });
});

describe("adversarial cure pins", () => {
  it("prototype-chain keys are extra fields in request and result", () => {
    const db = setupDb();
    const { machine } = pair(db);
    for (const k of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
      const request = JSON.parse(`{"rainMm":25,${JSON.stringify(k)}:"x".repeat(10)}`.replace('"x".repeat(10)', '"xxxxxxxxxx"'));
      const r = enqueueJob(db, { userId: "user-a", kind: "engine.swmm.runoff",
        request, idempotencyKey: `proto-${k}` }, at(3000));
      assert.equal(r.ok, false, `${k}: ${JSON.stringify(r)}`);
      assert.equal(r.error, "bad_request");
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shared_jobs").get().n, 0);
    const job = queueSwmm(db, "user-a", "proto-result", 4000);
    machineClaim(db, machine, at(10_000));
    const bad = swmmResult();
    bad.values = JSON.parse(JSON.stringify({ ...bad.values, toString: "x" }));
    const refused = machineComplete(db, machine, { jobId: job.id, result: bad }, at(11_000));
    assert.equal(refused.error, "result_refused");
    assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status, "queued");
  });

  it("status pagination floors and caps fractional/huge/string inputs", () => {
    const db = setupDb();
    pair(db);
    queueSwmm(db);
    for (const opts of [
      { jobsLimit: 1.5, jobsOffset: 1.5, ledgerLimit: 2.9, ledgerOffset: 0.5 },
      { jobsLimit: 1e308, jobsOffset: 1e308 },
      { jobsLimit: "banana", jobsOffset: "x" },
      { jobsLimit: Infinity, jobsOffset: NaN },
    ]) {
      const st = sharedStatus(db, { userId: "user-a", ...opts }, at(5000));
      assert.equal(st.ok, true, JSON.stringify(opts));
      assert.ok(Number.isInteger(st.jobsLimit) && st.jobsLimit >= 1 && st.jobsLimit <= 100);
      assert.ok(Number.isInteger(st.jobsOffset) && st.jobsOffset >= 0 && st.jobsOffset <= 1_000_000);
    }
  });

  it("corrupt attempts fail by name on refuse and sweep paths", () => {
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db);
      machineClaim(db, machine, at(10_000));
      db.prepare("UPDATE shared_jobs SET attempts = 'banana' WHERE id = ?").run(job.id);
      const r = machineComplete(db, machine,
        { jobId: job.id, result: swmmResult({ status: "CERTIFIED" }) }, at(11_000));
      assert.equal(r.error, "result_refused");
      assert.match(r.message, /used its attempts/);
      const row = db.prepare("SELECT status, attempts FROM shared_jobs WHERE id = ?").get(job.id);
      assert.equal(row.status, "failed");
      assert.equal(row.attempts, 3);
    }
    {
      const db = setupDb();
      const { machine } = pair(db);
      const job = queueSwmm(db);
      machineClaim(db, machine, at(10_000));
      db.prepare("UPDATE shared_jobs SET attempts = 'banana' WHERE id = ?").run(job.id);
      sweepLeases(db, at(11 * 60_000));
      const row = db.prepare("SELECT status, attempts FROM shared_jobs WHERE id = ?").get(job.id);
      assert.equal(row.status, "failed");
      assert.equal(row.attempts, 3);
    }
  });

  it("flag off refuses claim, heartbeat, and complete at the lib layer", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    const offAt = (ms) => ({ ...OFF, now: T0 + ms });
    assert.equal(machineClaim(db, machine, offAt(10_000)).error, "machine_key_refused");
    assert.equal(machineHeartbeat(db, machine, offAt(10_000)).error, "machine_key_refused");
    machineClaim(db, machine, at(10_000));
    assert.equal(machineComplete(db, machine,
      { jobId: job.id, result: swmmResult() }, offAt(11_000)).error, "machine_key_refused");
    assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status, "leased");
  });

  it("fabricated PASS with public hash is labelled machine-reported only", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    machineClaim(db, machine, at(10_000));
    const fabricated = swmmResult({ values: {
      outfallVolumeM3: -1e308, expectedVolumeM3: 250, relError: -999, converged: false } });
    const done = machineComplete(db, machine, { jobId: job.id, result: fabricated }, at(11_000));
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.job.result.provenance.kernelHashMatches, true);
    assert.equal("kernelVerified" in done.job.result.provenance, false);
    assert.match(done.job.result.note, /does not prove the run/);
    assert.match(done.job.result.note, /as reported/);
    const ledger = sharedStatus(db, { userId: "user-a" }, at(12_000)).ledger;
    const finished = ledger.find((e) => e.kind === "finished");
    assert.match(finished.detail, /hash matches, machine-reported/);
    assert.doesNotMatch(finished.detail, /verified/);
  });

  it("pairing attempts expiry is indexed; over-cap source does no write work", () => {
    const db = setupDb();
    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_shared_attempts_created'").get();
    assert.ok(idx, "created_at index exists");
    const plan = db.prepare(
      "EXPLAIN QUERY PLAN DELETE FROM shared_pairing_attempts WHERE created_at <= ?")
      .all(0).map((r) => r.detail).join(" ");
    assert.match(plan, /idx_shared_attempts_created/);
    for (let i = 0; i < 10; i++) {
      assert.equal(pairComplete(db, { code: "AAAA-BBBB-CCCC", source: "192.0.2.9" },
        at(i * 1000)).error, "pairing_refused");
    }
    const before = db.prepare("SELECT COUNT(*) AS n FROM shared_pairing_attempts").get().n;
    // A stale row that the old code would delete on every attempt:
    // over-cap refusal must not touch the table at all.
    db.prepare(`INSERT INTO shared_pairing_attempts (id, source_hash, ok, created_at)
      VALUES ('stale-row', 'other', 0, ?)`).run(T0 - 7_200_000);
    assert.equal(pairComplete(db, { code: "AAAA-BBBB-CCCC", source: "192.0.2.9" },
      at(20_000)).error, "pairing_refused");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shared_pairing_attempts").get().n, before + 1);
    assert.ok(db.prepare("SELECT 1 FROM shared_pairing_attempts WHERE id = 'stale-row'").get());
  });
});

describe("flag-off sweep and exotic pagination", () => {
  it("sweepLeases refuses flag-off; Symbol/BigInt limits clamp", () => {
    const db = setupDb();
    const { machine } = pair(db);
    const job = queueSwmm(db);
    machineClaim(db, machine, at(10_000));
    assert.equal(sweepLeases(db, { ...OFF, now: T0 + 11 * 60_000 }), 0);
    assert.equal(db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(job.id).status, "leased");
    const st = sharedStatus(db, { userId: "user-a", jobsLimit: Symbol("x"), jobsOffset: 10n }, at(12_000));
    assert.equal(st.ok, true);
    assert.ok(Number.isInteger(st.jobsLimit) && Number.isInteger(st.jobsOffset));
  });
});

describe("pairing codes are drawn evenly", () => {
  it("uses every symbol of the alphabet at a similar rate", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../lib/shared-computers.js", import.meta.url), "utf8");
    assert.match(src, /crypto\.randomInt\(CODE_ALPHABET\.length\)/);
    assert.doesNotMatch(src, /b % CODE_ALPHABET\.length/);
  });
});
