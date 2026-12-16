// CC-PL-10 pins, on an injected clock: a worker that stops heartbeating is
// failed at 120 s (+/- one pump tick) and re-queued, the claim_failed event is
// written, attempts goes up by one, and two pumps never both hold a ticket.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { ccDb, CC_FALLBACK_DDL } from "./_db.js";
import { claimTicket, heartbeat, releaseClaim, sweepExpired, getClaim, HEARTBEAT_SEC, TTL_SEC } from "../../lib/concord-code/claims.js";

const T0 = 1_800_000_000;
const TICK = 15; // the cockpit pump tick, in seconds

function seed(db, id = "CC-1", { user = "u1", status = "OPEN" } = {}) {
  db.prepare("INSERT INTO cc_tickets (id, user_id, title, status) VALUES (?, ?, 'T', ?)").run(id, user, status);
}
const events = (db, id) => db.prepare("SELECT kind, data_json, at FROM cc_ticket_events WHERE ticket_id = ? ORDER BY seq").all(id)
  .map((e) => ({ kind: e.kind, at: e.at, ...JSON.parse(e.data_json) }));
const attempts = (db, id) => db.prepare("SELECT attempts FROM cc_tickets WHERE id = ?").get(id).attempts;

describe("claims (CC-PL-10)", () => {
  test("constants match the plan", () => {
    assert.equal(HEARTBEAT_SEC, 30);
    assert.equal(TTL_SEC, 120);
  });

  test("a silent worker is failed at 120 s +/- one tick, loudly, and the ticket is re-queued", async () => {
    const db = await ccDb();
    seed(db);
    assert.equal(claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w1", runId: "run_a", now: T0 }).ok, true);
    const seen = [];
    let failedAt = null;
    for (let t = T0 + TICK; t <= T0 + 300; t += TICK) {
      const f = sweepExpired(db, { now: t, onFailed: (x) => seen.push(x) });
      if (f.length) { failedAt = t; break; }
    }
    assert.ok(failedAt !== null, "the claim was failed");
    assert.ok(failedAt - T0 >= TTL_SEC && failedAt - T0 <= TTL_SEC + TICK, `failed at +${failedAt - T0}s`);
    assert.equal(seen.length, 1);
    assert.deepEqual({ ...seen[0] }, { ticketId: "CC-1", userId: "u1", workerId: "w1", runId: "run_a", silentForSec: failedAt - T0, why: "no_heartbeat" });
    assert.equal(getClaim(db, "CC-1"), null, "claim removed, so the ticket is queued again");
    assert.equal(attempts(db, "CC-1"), 1);
    const ev = events(db, "CC-1");
    assert.deepEqual(ev.map((e) => e.kind), ["claimed", "claim_failed"]);
    assert.equal(ev[1].worker_id, "w1");
    assert.equal(ev[1].silent_for_sec, failedAt - T0);
    // The dead worker's late heartbeat is refused; another worker can take the ticket.
    assert.deepEqual(heartbeat(db, { ticketId: "CC-1", workerId: "w1", now: failedAt + 1 }), { ok: false, reason: "claim_lost" });
    assert.equal(claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w2", now: failedAt + 1 }).ok, true);
  });

  test("the exact boundary: alive at 119 s, failed at 120 s", async () => {
    const db = await ccDb();
    seed(db);
    claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w1", now: T0 });
    assert.equal(sweepExpired(db, { now: T0 + TTL_SEC - 1 }).length, 0);
    assert.equal(sweepExpired(db, { now: T0 + TTL_SEC }).length, 1);
  });

  test("a worker that heartbeats every 30 s keeps its claim for 10 minutes", async () => {
    const db = await ccDb();
    seed(db);
    claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w1", now: T0 });
    for (let t = T0; t <= T0 + 600; t += TICK) {
      if ((t - T0) % HEARTBEAT_SEC === 0 && t > T0) assert.equal(heartbeat(db, { ticketId: "CC-1", workerId: "w1", now: t }).ok, true);
      assert.equal(sweepExpired(db, { now: t }).length, 0, `swept at +${t - T0}`);
    }
    assert.equal(attempts(db, "CC-1"), 0);
  });

  test("two pumps on two connections never both hold a ticket", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-claims-"));
    const file = path.join(dir, "cc.db");
    const a = new Database(file);
    const b = new Database(file);
    try {
      a.pragma("journal_mode = WAL");
      a.exec(CC_FALLBACK_DDL);
      for (let i = 0; i < 20; i++) seed(a, `CC-${i}`);
      const won = { A: [], B: [] };
      for (let i = 0; i < 20; i++) {
        // Alternate who goes first; both try every ticket at the same instant.
        const order = i % 2 ? [["A", a], ["B", b]] : [["B", b], ["A", a]];
        for (const [name, db] of order) if (claimTicket(db, { ticketId: `CC-${i}`, userId: "u1", workerId: `pump-${name}`, now: T0 }).ok) won[name].push(i);
      }
      assert.equal(won.A.length + won.B.length, 20, "every ticket claimed exactly once");
      assert.equal(new Set([...won.A, ...won.B]).size, 20);
      assert.equal(a.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 20);
      assert.equal(b.prepare("SELECT COUNT(*) n FROM cc_ticket_events WHERE kind='claimed'").get().n, 20);
      // Two sweeps at once fail each expired claim once.
      const fa = sweepExpired(a, { now: T0 + TTL_SEC });
      const fb = sweepExpired(b, { now: T0 + TTL_SEC });
      assert.equal(fa.length + fb.length, 20);
      assert.equal(a.prepare("SELECT SUM(attempts) n FROM cc_tickets").get().n, 20);
    } finally {
      a.close(); b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("claiming over an expired claim fails the old one first; a live claim is refused", async () => {
    const db = await ccDb();
    seed(db);
    claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w1", now: T0 });
    assert.deepEqual(claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w2", now: T0 + 60 }), { ok: false, reason: "claimed", holder: "w1" });
    assert.equal(claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w1", now: T0 + 60 }).reason, "already_yours");
    const r = claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w2", now: T0 + TTL_SEC });
    assert.equal(r.ok, true);
    assert.equal(r.tookOver.workerId, "w1");
    assert.equal(r.tookOver.why, "expired_on_takeover");
    assert.deepEqual(events(db, "CC-1").map((e) => e.kind), ["claimed", "claim_failed", "claimed"]);
    assert.equal(attempts(db, "CC-1"), 1);
  });

  test("ownership and status are checked; release writes an event", async () => {
    const db = await ccDb();
    seed(db, "CC-1");
    seed(db, "CC-2", { status: "VERIFIED" });
    seed(db, "CC-3", { status: "NEEDS_HUMAN" });
    seed(db, "CC-4", { status: "REOPENED" });
    assert.equal(claimTicket(db, { ticketId: "CC-1", userId: "u2", workerId: "w", now: T0 }).reason, "not_owner");
    assert.equal(claimTicket(db, { ticketId: "CC-2", userId: "u1", workerId: "w", now: T0 }).reason, "not_claimable");
    assert.equal(claimTicket(db, { ticketId: "CC-3", userId: "u1", workerId: "w", now: T0 }).reason, "not_claimable");
    assert.equal(claimTicket(db, { ticketId: "CC-4", userId: "u1", workerId: "w", now: T0 }).ok, true);
    assert.equal(claimTicket(db, { ticketId: "nope", userId: "u1", workerId: "w", now: T0 }).reason, "not_found");
    assert.equal(claimTicket(db, { ticketId: "CC-1", userId: "u1" }).reason, "invalid_input");
    assert.equal(releaseClaim(db, { ticketId: "CC-4", workerId: "other", now: T0 + 5 }).reason, "claim_lost");
    assert.deepEqual(releaseClaim(db, { ticketId: "CC-4", workerId: "w", outcome: "fixed", now: T0 + 5 }), { ok: true });
    assert.deepEqual(events(db, "CC-4").map((e) => [e.kind, e.outcome]), [["claimed", undefined], ["released", "fixed"]]);
    assert.equal(attempts(db, "CC-4"), 0, "a clean release is not a failure");
  });

  test("a throwing listener never stops the sweep", async () => {
    const db = await ccDb();
    seed(db, "CC-1"); seed(db, "CC-2");
    claimTicket(db, { ticketId: "CC-1", userId: "u1", workerId: "w", now: T0 });
    claimTicket(db, { ticketId: "CC-2", userId: "u1", workerId: "w", now: T0 });
    assert.equal(sweepExpired(db, { now: T0 + TTL_SEC, onFailed: () => { throw new Error("ui down"); } }).length, 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 0);
  });

});
