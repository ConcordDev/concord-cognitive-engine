// economy-fees-route.test.js
// FIX-billing-015: GET /api/economy/fees must carry the REAL fee schedule the
// Billing dashboard renders — the per-leg FEES table AND the FEE_SPLIT over
// collected fees. Before the fix the response had no feeSplit field at all,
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
import { FEES, FEE_SPLIT, PLATFORM_ACCOUNT_ID } from "../economy/fees.js";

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
    assert.equal(body.fees.MARKETPLACE_PURCHASE, 0.04);
    assert.equal(body.fees.TRANSFER, 0.02);
    assert.equal(body.fees.ROYALTY_PAYOUT, 0.02);
    assert.equal(body.platformAccount, PLATFORM_ACCOUNT_ID);
  });

  it("returns the FEE_SPLIT over collected fees (the billing-015 fix)", async () => {
    const res = await fetch(`${base}/api/economy/fees`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.feeSplit, "feeSplit must be present — its absence dashed the dashboard");
    assert.deepEqual(body.feeSplit, FEE_SPLIT);
    assert.equal(body.feeSplit.TREASURY, 0.8);
    assert.equal(body.feeSplit.OPERATING_COSTS, 0.1);
    assert.equal(body.feeSplit.PAYROLL, 0.1);
    const total = body.feeSplit.TREASURY + body.feeSplit.OPERATING_COSTS + body.feeSplit.PAYROLL;
    assert.ok(Math.abs(total - 1) < 1e-9, "the split must sum to the whole fee");
  });
});
