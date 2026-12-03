// FIX-disputes-003 pin — the filer can withdraw their own dispute
// from My Disputes: PUT /api/disputes/:id/withdraw moves an open case
// to "withdrawn" (a status added to DISPUTE_STATUSES for this), only
// for the reporter, and refuses already-closed cases. Before the fix
// no withdraw route existed at all and dead cases persisted in the
// totals. The CasesPanel contract is asserted at the end.

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import createDisputeRouter from "../routes/disputes.js";
import { LEGAL_CONSTANTS } from "../lib/legal-liability-constants.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function mockDb() {
  const disputes = [
    { id: "d_open", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx1", description: "filed by mistake", evidence_json: "[]", status: "open", resolution: null, opened_at: new Date(Date.now() - 3600e3).toISOString().replace("T", " ").replace("Z", ""), resolved_at: null },
    { id: "d_done", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx2", description: "already resolved", evidence_json: "[]", status: "resolved", resolution: "refund", opened_at: "2026-11-30 10:00:00", resolved_at: "2026-11-30 12:00:00" },
    { id: "d_closed", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx3", description: "seeded with the literal closed status", evidence_json: "[]", status: "closed", resolution: null, opened_at: "2026-11-30 10:00:00", resolved_at: null },
    { id: "d_dismissed", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx4", description: "dismissed case", evidence_json: "[]", status: "dismissed", resolution: null, opened_at: "2026-11-30 10:00:00", resolved_at: null },
    { id: "d_withdrawn", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx5", description: "already withdrawn", evidence_json: "[]", status: "withdrawn", resolution: "Withdrawn by the reporter", opened_at: "2026-11-30 10:00:00", resolved_at: null },
    { id: "d_review", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx6", description: "active, under review", evidence_json: "[]", status: "under_review", resolution: null, opened_at: new Date(Date.now() - 3600e3).toISOString().replace("T", " ").replace("Z", ""), resolved_at: null },
  ];
  return {
    disputes,
    prepare(sql) {
      const s = String(sql);
      if (s.includes("UPDATE disputes SET")) {
        return {
          run(...args) {
            const row = disputes.find((d) => d.id === args[args.length - 1]);
            if (row) { row.status = args[0]; if (args.length > 4) row.resolution = args[3]; }
            return { changes: row ? 1 : 0 };
          },
        };
      }
      if (s.includes("FROM disputes")) {
        return {
          get(id) { return disputes.find((d) => d.id === id) || null; },
          // Faithful to the real lib: getDisputes filters by status when
          // the query carries one. The first version of this mock ignored
          // the filter, so the router's auto-escalation (which runs at
          // router creation over status='open') saw resolved rows as open
          // and escalated them — closed cases then withdrew. That artefact
          // is what the desk's GB-1649 probe caught.
          all(...params) {
            if (s.includes("status = ?")) return disputes.filter((d) => d.status === params[0]);
            return disputes.slice();
          },
        };
      }
      return { run() {}, get() { return null; }, all() { return []; } };
    },
  };
}

function makeApp(db, userId) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: userId, role: "member" }; next(); });
  app.use("/api/disputes", createDisputeRouter({
    db,
    requireAuth: () => (_req, _res, next) => next(),
    adminOnly: (_req, res) => res.status(403).json({ ok: false, error: "forbidden" }),
  }));
  return app;
}

async function put(app, id) {
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/disputes/${id}/withdraw`, { method: "PUT" });
    return { status: res.status, json: await res.json() };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

describe("FIX-disputes-003 withdraw", () => {
  let db;
  beforeEach(() => { db = mockDb(); });

  it("the reporter withdraws their own open dispute", async () => {
    const r = await put(makeApp(db, "user_buyer"), "d_open");
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(db.disputes.find((d) => d.id === "d_open").status, "withdrawn");
  });

  it("a non-reporter cannot withdraw someone else's dispute", async () => {
    const r = await put(makeApp(db, "user_seller"), "d_open");
    assert.equal(r.status, 403);
    assert.equal(db.disputes.find((d) => d.id === "d_open").status, "open");
  });

  it("an already-closed dispute refuses withdrawal", async () => {
    const r = await put(makeApp(db, "user_buyer"), "d_done");
    assert.equal(r.status, 400);
    assert.equal(db.disputes.find((d) => d.id === "d_done").status, "resolved");
  });

  it("a dispute seeded 'closed' refuses withdrawal (GB-1649: the blocklist missed it)", async () => {
    const r = await put(makeApp(db, "user_buyer"), "d_closed");
    assert.equal(r.status, 400);
    assert.equal(db.disputes.find((d) => d.id === "d_closed").status, "closed");
  });

  it("dismissed and already-withdrawn disputes refuse withdrawal", async () => {
    for (const id of ["d_dismissed", "d_withdrawn"]) {
      const r = await put(makeApp(db, "user_buyer"), id);
      assert.equal(r.status, 400, id);
    }
  });

  it("an active under-review dispute can still be withdrawn", async () => {
    const r = await put(makeApp(db, "user_buyer"), "d_review");
    assert.equal(r.status, 200);
    assert.equal(db.disputes.find((d) => d.id === "d_review").status, "withdrawn");
  });

  it("'withdrawn' is a valid dispute status", () => {
    assert.ok(LEGAL_CONSTANTS.DISPUTE_STATUSES.includes("withdrawn"));
  });

  it("CasesPanel mounts a withdraw control for the filer", () => {
    const src = fs.readFileSync(path.join(here, "..", "..", "concord-frontend", "components", "disputes", "CasesPanel.tsx"), "utf8");
    assert.ok(src.includes("/withdraw"), "the panel calls the withdraw route");
    assert.ok(src.includes("WithdrawPanel"), "the withdraw panel exists");
    assert.ok(src.includes("'withdrawn'"), "the panel knows the withdrawn status");
  });
});

// GB-1649 real-database leg: the mock above cannot enforce the table
// CHECK, which is how the withdraw shipped broken on real databases —
// migration 020's disputes CHECK never admitted 'withdrawn', so the
// UPDATE failed and the route answered 500. Against a real
// better-sqlite3 database built with migration 020's own table SQL:
// before migration 521 the withdraw fails; after it, the withdraw
// persists 'withdrawn' and a resolved case still refuses.
describe("FIX-disputes-003 withdraw on a real database (migration 521)", () => {
  it("withdraw works only once the CHECK admits 'withdrawn'", async () => {
    const Database = (await import("better-sqlite3")).default;
    const { up } = await import("../migrations/521_dispute_status_withdrawn.js");
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE disputes (
      id TEXT PRIMARY KEY, dispute_type TEXT NOT NULL, reporter_id TEXT NOT NULL,
      reported_content_id TEXT, reported_user_id TEXT, description TEXT NOT NULL,
      evidence_json TEXT DEFAULT '[]',
      status TEXT DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'mediation', 'resolved', 'escalated', 'dismissed')),
      resolution TEXT, opened_at TEXT NOT NULL DEFAULT (datetime('now')), resolved_at TEXT
    );
    CREATE TABLE dispute_metadata (dispute_id TEXT, amount REAL, buyer_id TEXT, seller_id TEXT, original_type TEXT);`);
    const seed = db.prepare("INSERT INTO disputes (id, dispute_type, reporter_id, reported_user_id, description, status) VALUES (?, 'quality', 'user_buyer', 'user_seller', 'x', ?)");
    seed.run("r_open", "open");
    seed.run("r_done", "resolved");
    const app = makeApp(db, "user_buyer");
    const before = await put(app, "r_open");
    assert.equal(before.status, 500, "pre-migration the CHECK rejects 'withdrawn'");
    up(db);
    const after = await put(app, "r_open");
    assert.equal(after.status, 200);
    assert.equal(db.prepare("SELECT status FROM disputes WHERE id='r_open'").get().status, "withdrawn");
    const closed = await put(app, "r_done");
    assert.equal(closed.status, 400);
    db.close();
  });
});
