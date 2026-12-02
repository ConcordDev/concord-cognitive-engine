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
    { id: "d_open", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx1", description: "filed by mistake", evidence_json: "[]", status: "open", resolution: null, opened_at: "2026-12-01 10:00:00", resolved_at: null },
    { id: "d_done", dispute_type: "quality", reporter_id: "user_buyer", reported_user_id: "user_seller", reported_content_id: "tx2", description: "already resolved", evidence_json: "[]", status: "resolved", resolution: "refund", opened_at: "2026-11-30 10:00:00", resolved_at: "2026-11-30 12:00:00" },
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
          all() { return disputes.slice(); },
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
