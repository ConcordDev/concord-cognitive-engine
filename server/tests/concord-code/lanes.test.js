// CC-PL-09 pins: the lane runtime. Every "model" here is a MOCK: a test flips the
// cockpit run's status the way a finished, failed or silent run would. Nothing in
// this file calls a model or runs member code.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb } from "./_db.js";
import { openTicket, appendEvent, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { claimTicket, sweepExpired, TTL_SEC } from "../../lib/concord-code/claims.js";
import { createRun } from "../../lib/cockpit/run-store.js";
import { pumpOnce } from "../../lib/cockpit/pump.js";
import {
  laneTick, lanePumpHook, settleBatch, formBatches, dispatch, reconcile, recordProposedPatch, SURFACE, BATCH_STATUS,
} from "../../lib/concord-code/lanes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ON = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const T0 = 1_800_000_000;
const OK_REPORT = (batchId, patchHash, total = 4) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash, total, passed: total, failed: 0, receiptId: "rcpt_x" });

async function db() {
  const d = await ccDb();
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(d);
  return d;
}
function ticket(d, id, { user = "u1", group = null, tier = "MID", files = ["lib/cart.js"] } = {}) {
  const r = openTicket(d, { userId: user, ticket: { id, title: `fix ${id}`, root_cause_group: group, repo_kind: "concord", repo_id: "P1", suspected_area: files, repro: "1. open cart", tier } });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const runs = (d, status = null) => d.prepare(`SELECT id, status, lens_context FROM cockpit_runs WHERE surface = ? ${status ? "AND status = ?" : ""}`).all(...[SURFACE, status].filter(Boolean));
const setRun = (d, id, status, updatedAt = null) => d.prepare("UPDATE cockpit_runs SET status = ?, updated_at = COALESCE(?, updated_at) WHERE id = ?").run(status, updatedAt, id);
const kinds = (d, id) => listEvents(d, id, "u1").map((e) => e.kind);
const ticketOfRun = (r) => JSON.parse(r.lens_context).ccTicketId;
const HASH = "sha256:" + "c".repeat(64);
// The mock model finishes a run the way a real lane will: it records its patch, then the run is done.
const finishWithPatch = (d, r) => {
  assert.equal(recordProposedPatch(d, { ticketId: ticketOfRun(r), userId: "u1", runId: r.id, patchHash: HASH, files: ["lib/cart.js"] }).ok, true);
  setRun(d, r.id, "done");
};

describe("ledger and claims fixes the lanes need", () => {
  test("a claim_failed bump to attempts survives the next ledger event", async () => {
    const d = await db();
    ticket(d, "T1");
    claimTicket(d, { ticketId: "T1", userId: "u1", workerId: "w", now: T0 });
    sweepExpired(d, { now: T0 + TTL_SEC });
    assert.equal(getTicket(d, "T1", "u1").attempts, 1);
    appendEvent(d, { ticketId: "T1", userId: "u1", kind: "update", data: { note: "later" } });
    assert.equal(getTicket(d, "T1", "u1").attempts, 1, "the refold must not reset attempts to 0");
  });
  test("the ledger records a `failure` event (escalate.js counts it)", async () => {
    const d = await db();
    ticket(d, "T1");
    assert.equal(appendEvent(d, { ticketId: "T1", userId: "u1", kind: "failure", data: { run_id: "r" } }).ok, true);
  });
});

describe("cockpit pump hooks", () => {
  test("hooks run every tick, before due runs; a throwing hook never stops the pump", async () => {
    const d = await db();
    const seen = [];
    const n = await pumpOnce({
      db: d, owner: "t", makeDeps: () => ({}),
      hooks: [() => { throw new Error("boom"); }, async () => { throw new Error("async boom"); }, ({ now }) => seen.push(now)],
    });
    assert.equal(n, 0);
    assert.equal(seen.length, 1);
    assert.ok(Number.isInteger(seen[0]));
  });
});

describe("lane runtime (CC-PL-09), mock model", () => {
  test("off unless CONCORD_CODE_PIPELINE and CONCORD_CODE_LANES are both on", async () => {
    const d = await db();
    ticket(d, "T1");
    for (const env of [{}, { CONCORD_CODE_PIPELINE: "1" }, { CONCORD_CODE_LANES: "1" }]) {
      assert.equal(laneTick(d, { createRun, env, now: T0 }).skipped, "disabled");
    }
    assert.equal(runs(d).length, 0);
    assert.equal(getTicket(d, "T1", "u1").batch_id, null);
  });

  test("12 tickets in 3 batches complete; the pool is never exceeded; each batch stays held until all its tickets are FPV and the device suite passes", async () => {
    const d = await db();
    const groups = ["cart-math", "tax-round", "coupon-cap"];
    for (let i = 0; i < 12; i++) ticket(d, `T${String(i).padStart(2, "0")}`, { group: groups[i % 3], tier: i % 2 ? "MID" : "CHEAP" });
    const env = { ...ON, CONCORD_CODE_POOL_CHEAP: "2", CONCORD_CODE_POOL_MID: "1" };
    let maxActive = { CHEAP: 0, MID: 0 };
    let now = T0;
    for (let tick = 0; tick < 40; tick++) {
      laneTick(d, { createRun, env, now });
      for (const tier of ["CHEAP", "MID"]) {
        const n = d.prepare("SELECT COUNT(*) n FROM cockpit_runs WHERE status = 'planned' AND json_extract(budget_json, '$.ccTier') = ?").get(tier).n;
        maxActive[tier] = Math.max(maxActive[tier], n);
      }
      // The mock model finishes one planned run per tick, with a recorded patch.
      const r = runs(d, "planned")[0];
      if (r) finishWithPatch(d, r);
      now += 15;
    }
    assert.deepEqual(maxActive, { CHEAP: 2, MID: 1 });
    const all = d.prepare("SELECT id, status, batch_id FROM cc_tickets ORDER BY id").all();
    assert.equal(all.length, 12);
    assert.ok(all.every((t) => t.status === "FIXED_PENDING_VERIFY"), JSON.stringify(all));
    assert.equal(runs(d).length, 12, "exactly one run per ticket");
    assert.equal(d.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 0, "every claim released");
    const batches = d.prepare("SELECT id, status FROM cc_batches ORDER BY id").all();
    assert.equal(batches.length, 3);
    assert.ok(batches.every((b) => b.status === BATCH_STATUS.HELD), "nothing leaves hold without a suite");
    for (const b of batches) {
      assert.equal(settleBatch(d, { userId: "u1", batchId: b.id, patchHash: "sha256:p", report: null, now }).status, BATCH_STATUS.HELD);
      const s = settleBatch(d, { userId: "u1", batchId: b.id, patchHash: "sha256:p", report: OK_REPORT(b.id, "sha256:p"), now });
      assert.equal(s.status, BATCH_STATUS.READY);
    }
    assert.equal(d.prepare("SELECT COUNT(*) n FROM cc_tickets WHERE status = 'VERIFIED'").get().n, 0, "a passing suite verifies nothing");
  });

  test("a batch with one ticket still in flight stays held even with a passing report", async () => {
    const d = await db();
    ticket(d, "A1", { group: "g" });
    ticket(d, "A2", { group: "g" });
    const { batches: [b] } = formBatches(d, { userId: "u1", now: T0 });
    appendEvent(d, { ticketId: "A1", userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } });
    const s = settleBatch(d, { userId: "u1", batchId: b.id, patchHash: "h", report: OK_REPORT(b.id, "h", 2), now: T0 });
    assert.deepEqual([s.status, s.why, s.pending], [BATCH_STATUS.HELD, "tickets_pending", ["A2"]]);
  });

  test("the suite gate: no device run, a server run, or another patch keeps the batch held; a failed suite returns every ticket to the lanes", async () => {
    const d = await db();
    ticket(d, "B1", { group: "g" });
    ticket(d, "B2", { group: "g" });
    const { batches: [b] } = formBatches(d, { userId: "u1", now: T0 });
    for (const id of ["B1", "B2"]) appendEvent(d, { ticketId: id, userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } });
    const held = (report, patchHash = "h") => settleBatch(d, { userId: "u1", batchId: b.id, patchHash, report, now: T0 }).why;
    assert.equal(held({ ...OK_REPORT(b.id, "h", 2), execution: "EXECUTED" }), "not_device_executed");
    assert.equal(held(OK_REPORT(b.id, "h", 2), ""), "patch_mismatch", "a hash the server did not supply never passes");
    assert.equal(held(OK_REPORT(b.id, "other", 2)), "patch_mismatch");
    const s = settleBatch(d, { userId: "u1", batchId: b.id, patchHash: "h", report: { ...OK_REPORT(b.id, "h", 2), passed: 1, failed: 1 }, now: T0 });
    assert.deepEqual([s.status, s.verdict], [BATCH_STATUS.RETURNED, "suite_failed"]);
    for (const id of ["B1", "B2"]) {
      const t = getTicket(d, id, "u1");
      assert.equal(t.status, "OPEN");
      assert.equal(t.batch_id, null);
      assert.equal(t.tier, "STRONG", "a kick-back escalates one tier at once (MID -> STRONG)");
    }
    assert.equal(formBatches(d, { userId: "u1", now: T0 + 1 }).batches.length, 1, "returned tickets are re-batched");
  });

  test("a silent run is never heartbeated: the claim fails loudly at the TTL and the ticket is re-queued with attempts+1", async () => {
    const d = await db();
    ticket(d, "S1");
    laneTick(d, { createRun, env: ON, now: T0 });
    const [r] = runs(d);
    assert.ok(r, "a run started");
    // Progress keeps the claim alive.
    setRun(d, r.id, "running", T0 + 30);
    assert.deepEqual(reconcile(d, { now: T0 + 30 }).beat, ["S1"]);
    // Then the run goes quiet: no lease, no progress.
    let failedAt = null;
    for (let t = T0 + 45; t <= T0 + 400; t += 15) {
      const out = laneTick(d, { createRun: () => ({ ok: false, reason: "test_no_new_runs" }), env: ON, now: t });
      if (out.swept.length) { failedAt = t; break; }
    }
    assert.ok(failedAt && failedAt - (T0 + 30) >= TTL_SEC && failedAt - (T0 + 30) <= TTL_SEC + 15, `failed at ${failedAt}`);
    assert.ok(kinds(d, "S1").includes("claim_failed"));
    const t = getTicket(d, "S1", "u1");
    assert.equal(t.status, "OPEN");
    assert.equal(t.attempts, 1);
  });

  test("a failed run records `failure`; two at a tier escalate; two at STRONG reach NEEDS_HUMAN and stop dispatch", async () => {
    const d = await db();
    ticket(d, "F1", { tier: "MID" });
    const failOnce = (now) => {
      laneTick(d, { createRun, env: ON, now });
      const live = runs(d).filter((r) => !["failed", "done"].includes(r.status));
      assert.equal(live.length, 1, `one live run at ${now}`);
      setRun(d, live[0].id, "failed");
      laneTick(d, { createRun: () => ({ ok: false, reason: "test_hold" }), env: ON, now: now + 1 });
    };
    failOnce(T0);
    assert.equal(getTicket(d, "F1", "u1").tier, "MID");
    failOnce(T0 + 100);
    assert.equal(getTicket(d, "F1", "u1").tier, "STRONG");
    failOnce(T0 + 200);
    failOnce(T0 + 300);
    const t = getTicket(d, "F1", "u1");
    assert.equal(t.status, "NEEDS_HUMAN");
    assert.equal(kinds(d, "F1").filter((k) => k === "failure").length, 4);
    const before = runs(d).length;
    laneTick(d, { createRun, env: ON, now: T0 + 400 });
    assert.equal(runs(d).length, before, "NEEDS_HUMAN is not dispatched");
  });

  test("a run that ends done without recording a patch is a failure, never FIXED", async () => {
    const d = await db();
    ticket(d, "N1", { tier: "MID" });
    laneTick(d, { createRun, env: ON, now: T0 });
    const [r] = runs(d, "planned");
    setRun(d, r.id, "done");
    const out = laneTick(d, { createRun: () => ({ ok: false, reason: "test_hold" }), env: ON, now: T0 + 1 });
    const t = getTicket(d, "N1", "u1");
    assert.notEqual(t.status, "FIXED_PENDING_VERIFY");
    assert.equal(t.status, "OPEN");
    const failure = listEvents(d, "N1", "u1").filter((e) => e.kind === "failure").at(-1);
    assert.equal(failure.data.run_reason, "done_without_patch");
    assert.equal(d.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 0, "claim released");
    assert.ok(JSON.stringify(out).includes("done_without_patch"));
  });

  test("a patch recorded by a different run does not count", async () => {
    const d = await db();
    ticket(d, "N2", { tier: "MID" });
    laneTick(d, { createRun, env: ON, now: T0 });
    const [r] = runs(d, "planned");
    assert.equal(recordProposedPatch(d, { ticketId: "N2", userId: "u1", runId: "some_other_run", patchHash: HASH, files: ["lib/cart.js"] }).ok, true);
    setRun(d, r.id, "done");
    laneTick(d, { createRun: () => ({ ok: false, reason: "test_hold" }), env: ON, now: T0 + 1 });
    assert.equal(getTicket(d, "N2", "u1").status, "OPEN");
  });

  test("done with this run's patch moves the ticket to FIXED_PENDING_VERIFY and records the hash", async () => {
    const d = await db();
    ticket(d, "N3", { tier: "MID" });
    laneTick(d, { createRun, env: ON, now: T0 });
    const [r] = runs(d, "planned");
    finishWithPatch(d, r);
    laneTick(d, { createRun: () => ({ ok: false, reason: "test_hold" }), env: ON, now: T0 + 1 });
    assert.equal(getTicket(d, "N3", "u1").status, "FIXED_PENDING_VERIFY");
    const st = listEvents(d, "N3", "u1").filter((e) => e.kind === "status").at(-1);
    assert.equal(st.data.patch_hash, HASH);
  });

  test("recordProposedPatch refuses a bad hash, no files, or another member's ticket", async () => {
    const d = await db();
    ticket(d, "N4");
    assert.equal(recordProposedPatch(d, { ticketId: "N4", userId: "u1", runId: "r", patchHash: "nope", files: ["a.js"] }).reason, "bad_patch_hash");
    assert.equal(recordProposedPatch(d, { ticketId: "N4", userId: "u1", runId: "r", patchHash: HASH, files: [] }).reason, "no_files");
    assert.equal(recordProposedPatch(d, { ticketId: "N4", userId: "u2", runId: "r", patchHash: HASH, files: ["a.js"] }).reason, "not_owner");
  });

  test("a run that cannot be created releases its claim and queues the ticket (never a silent hold)", async () => {
    const d = await db();
    ticket(d, "Q1");
    formBatches(d, { userId: "u1", now: T0 });
    const out = dispatch(d, { userId: "u1", workerId: "w", createRun: () => ({ ok: false, reason: "no_table" }), now: T0, env: ON });
    assert.deepEqual(out.queued.map((q) => q.reason), ["run:no_table"]);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 0);
    assert.deepEqual(kinds(d, "Q1").slice(-2), ["claimed", "released"]);
  });

  test("another member's tickets are never claimed, batched with, or run as you", async () => {
    const d = await db();
    ticket(d, "U1", { user: "u1", group: "g" });
    ticket(d, "U2", { user: "u2", group: "g" });
    laneTick(d, { createRun, env: ON, now: T0 });
    const byUser = d.prepare("SELECT user_id, COUNT(*) n FROM cockpit_runs GROUP BY user_id ORDER BY user_id").all();
    assert.deepEqual(byUser, [{ user_id: "u1", n: 1 }, { user_id: "u2", n: 1 }]);
    const batches = d.prepare("SELECT user_id, COUNT(*) n FROM cc_batches GROUP BY user_id ORDER BY user_id").all();
    assert.deepEqual(batches, [{ user_id: "u1", n: 1 }, { user_id: "u2", n: 1 }]);
    assert.equal(settleBatch(d, { userId: "u2", batchId: getTicket(d, "U1", "u1").batch_id, patchHash: "h", report: null }).reason, "not_found");
  });

  test("lanePumpHook drives a tick from the pump", async () => {
    const d = await db();
    ticket(d, "P1");
    await pumpOnce({ db: d, owner: "t", makeDeps: () => ({}), hooks: [lanePumpHook({ createRun, env: ON })] });
    assert.equal(runs(d).length, 1);
    assert.match(runs(d)[0].lens_context, /"ccTicketId":"P1"/);
  });
});
