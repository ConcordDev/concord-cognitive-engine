// economy-fees-route.test.js
// FIX-billing-015: GET /api/economy/fees must carry the REAL fee schedule the
// Billing dashboard renders — the FEES table AND the ruled policy
// (2026-12-26). Before the fix the response had no split field at all,
// and the dashboard's four share fields (creatorShare/royaltyShare/
// platformFee/treasuryShare) existed nowhere in the response or the fee
// model, so the panel rendered dashes for constants that are defined in code.
//
// Run: node --test server/tests/economy-fees-route.test.js

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";
import { registerEconomyRoutes } from "../economy/routes.js";
import { FEES, PLATFORM_ACCOUNT_ID } from "../economy/fees.js";
import { PUBLIC_ECONOMIC_POLICY, POLICY_VERSION } from "../economy/policy-registry.js";

let server;
let base;
let db;

before(async () => {
  db = new Database(":memory:");
  const app = express();
  app.use(express.json());
  registerEconomyRoutes(app, db, { structuredLog: () => {} });
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (db) db.close();
});

describe("GET /api/economy/fees", () => {
  it("returns the per-leg FEES table verbatim", async () => {
    const res = await fetch(`${base}/api/economy/fees`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.fees, FEES);
    assert.equal(body.fees.MARKETPLACE_PURCHASE, 0.06);
    assert.equal(body.fees.TRANSFER, 0);
    assert.equal(body.fees.ROYALTY_PAYOUT, 0.02);
    assert.equal(body.fees.WITHDRAWAL, 0.01);
    assert.equal(body.platformAccount, PLATFORM_ACCOUNT_ID);
  });

  it("returns the ruled policy with allocation stages (billing-015 shape)", async () => {
    const res = await fetch(`${base}/api/economy/fees`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.policy, "policy must be present — its absence dashed the dashboard");
    assert.equal(body.policyVersion, POLICY_VERSION);
    assert.deepEqual(body.policy, JSON.parse(JSON.stringify(PUBLIC_ECONOMIC_POLICY)));
    // Signed-out visitors get customer-facing terms only.
    assert.deepEqual(Object.keys(body.policy).sort(), ["allocation", "cashOut", "marketplace", "royalty", "version"]);
    assert.ok(Object.values(body.policy.royalty).every((v) => typeof v === "number"));
    const stages = body.policy.allocation.stages;
    assert.deepEqual(stages.map((s) => s.id), ["bootstrap", "growth", "mature"]);
    for (const s of stages) {
      assert.ok(Math.abs(s.treasury + s.operating + s.payroll - 1) < 1e-9);
    }
    assert.equal(body.policy.cashOut.minimum, 5);
    assert.equal(body.policy.cashOut.feeCap, 25);
  });
});
