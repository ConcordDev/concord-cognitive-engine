// Phase 3 Audit 1 repass pins — D6 (controls wired into production
// withdrawal/deposit paths; burn/fraud/risk/tax-lifecycle/W-9 routes
// with admin/self auth) + D8 reversal-of-compensating-leg guard.
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up570 } from "../../migrations/570_recon_fraud_velocity.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import { getBalance } from "../../economy/balances.js";
import { executeReversal } from "../../economy/transfer.js";
import { requestWithdrawal } from "../../economy/withdrawals.js";
import { createCheckoutSession } from "../../economy/stripe.js";
import { placeRiskHold } from "../../economy/recon-worker.js";
import { registerEconomyRoutes } from "../../economy/routes.js";

const ADMIN = { id: "admin1", role: "admin" };
let db, prevMoney, prevDeposits, prevKey;
function row(id, type, from, to, amount, net, ref, meta = {}, created = "datetime('now')") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,${created},?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
function freshDb() {
  const d = new Database(":memory:");
  up002(d); up567(d); up569(d); up570(d); up571(d);
  d.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
  return d;
}
beforeEach(() => {
  prevMoney = process.env.CONCORD_MONEY_LIVE;
  prevDeposits = process.env.CONCORD_DEPOSITS_LIVE;
  prevKey = process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_DEPOSITS_LIVE;
  db = freshDb();
});
afterEach(() => {
  db.close();
  if (prevMoney === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prevMoney;
  if (prevDeposits === undefined) delete process.env.CONCORD_DEPOSITS_LIVE;
  else process.env.CONCORD_DEPOSITS_LIVE = prevDeposits;
  if (prevKey === undefined) delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  else process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = prevKey;
});

describe("phase3 audit1 D6/D8 wiring", () => {
  it("D6: risk hold + velocity stop the production withdrawal request path", () => {
    row("earn1", "MARKETPLACE_PURCHASE", null, "seller", 500, 500, "sale:earn",
      { role: "credit" }, "datetime('now','-15 days')");
    assert.equal(placeRiskHold(db, { actor: ADMIN, userId: "seller", reason: "chargeback_review" }).ok, true);
    const held = requestWithdrawal(db, { userId: "seller", amount: 100 });
    assert.equal(held.ok, false);
    assert.equal(held.error, "risk_hold");
    // Velocity: 5 recent withdrawals block the next request in production.
    row("earn2", "MARKETPLACE_PURCHASE", null, "seller2", 5000, 5000, "sale:earn2",
      { role: "credit" }, "datetime('now','-15 days')");
    for (let i = 0; i < 5; i++) {
      db.prepare(`INSERT INTO economy_withdrawals (id,user_id,amount,fee,net,status,created_at)
        VALUES (?,?,?,?,?,'complete',datetime('now'))`).run(`wd${i}`, "seller2", 100, 1, 99);
    }
    const vel = requestWithdrawal(db, { userId: "seller2", amount: 100 });
    assert.equal(vel.ok, false);
    assert.equal(vel.error, "velocity_limit_exceeded");
    // Control: unheld, under-velocity earned withdrawal still requests.
    row("earn3", "MARKETPLACE_PURCHASE", null, "seller3", 500, 500, "sale:earn3",
      { role: "credit" }, "datetime('now','-15 days')");
    assert.equal(requestWithdrawal(db, { userId: "seller3", amount: 100 }).ok, true);
  });

  it("D6: deposit control wired into checkout; money-off refusal ordering preserved", async () => {
    assert.equal(placeRiskHold(db, { actor: ADMIN, userId: "buyer", reason: "review" }).ok, true);
    // Money OFF first: gate refusal, control never reached as the error.
    const off = await createCheckoutSession(db, { userId: "buyer", tokens: 100 });
    assert.equal(off.ok, false);
    assert.equal(off.error, "money_off");
    // Money on (test only): risk hold refuses before any Stripe session.
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_DEPOSITS_LIVE = "1";
    const held = await createCheckoutSession(db, { userId: "buyer", tokens: 100 });
    assert.equal(held.ok, false);
    assert.equal(held.error, "risk_hold");
    // Velocity: deposit ledger volume over the window blocks checkout.
    for (let i = 0; i < 10; i++) {
      row(`dep${i}`, "TOKEN_PURCHASE", null, "buyer2", 10, 10, `dep:${i}`, {});
    }
    const vel = await createCheckoutSession(db, { userId: "buyer2", tokens: 100 });
    assert.equal(vel.ok, false);
    assert.equal(vel.error, "velocity_limit_exceeded");
  });

  it("D8: reversing a compensating REVERSAL leg is refused, balances stay netted", () => {
    row("orig1", "MARKETPLACE_PURCHASE", null, "alice", 100, 100, "sale:x", { role: "credit" });
    assert.equal(executeReversal(db, { originalTxId: "orig1", reason: "test" }).ok, true);
    assert.equal(getBalance(db, "alice").balance, 0);
    const leg = db.prepare(
      "SELECT id FROM economy_ledger WHERE type='REVERSAL' AND json_extract(metadata_json,'$.originalTxId')='orig1'",
    ).get();
    assert.ok(leg);
    const unnet = executeReversal(db, { originalTxId: leg.id, reason: "un-reverse" });
    assert.equal(unnet.ok, false);
    assert.equal(unnet.error, "compensating_leg_not_reversible");
    assert.equal(getBalance(db, "alice").balance, 0);
  });
});

describe("phase3 audit1 D6 routes", () => {
  let server, base, rdb;
  before(async () => {
    rdb = freshDb();
    db = rdb;
    row("fee1", "FEE", null, "__PLATFORM__", 1000, 1000, "fee:x", { role: "fee" });
    row("c1", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
    process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "test-envelope-key-not-a-real-secret";
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const u = req.headers["x-test-user"];
      if (u) req.user = { id: String(u), role: String(req.headers["x-test-role"] || "member") };
      next();
    });
    registerEconomyRoutes(app, rdb, { structuredLog: () => {} });
    await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    rdb?.close();
    delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
  });
  const call = async (method, path, { user = null, role = "member", body = null } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(user ? { "x-test-user": user, "x-test-role": role } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };

  it("burn + fraud + risk-hold routes are admin-only and operable", async () => {
    const denied = await call("POST", "/api/economy/admin/treasury/burn-actuals",
      { user: "seller", body: { month: "2026-11", outflowCents: 90000, reconciled: true } });
    assert.equal(denied.status, 403);
    const burn = await call("POST", "/api/economy/admin/treasury/burn-actuals",
      { user: "admin1", role: "admin", body: { month: "2026-11", outflowCents: 90000, reconciled: true, source: "bank" } });
    assert.equal(burn.body.ok, true, JSON.stringify(burn.body));
    const fraud = await call("POST", "/api/economy/admin/fraud-reserve/contribute",
      { user: "admin1", role: "admin", body: { amountCents: 10000, sourceTxId: "fraud:route" } });
    assert.equal(fraud.body.ok, true, JSON.stringify(fraud.body));
    assert.equal(fraud.body.balanceCents, 10000);
    const hold = await call("POST", "/api/economy/admin/risk-holds",
      { user: "admin1", role: "admin", body: { userId: "seller", reason: "review" } });
    assert.equal(hold.body.ok, true, JSON.stringify(hold.body));
    const release = await call("POST", `/api/economy/admin/risk-holds/${hold.body.id}/release`,
      { user: "admin1", role: "admin", body: {} });
    assert.equal(release.body.ok, true);
    const velocity = await call("GET", "/api/economy/admin/risk/velocity?userId=seller&action=withdrawal&amountCents=10000",
      { user: "admin1", role: "admin" });
    assert.equal(velocity.body.ok, true, JSON.stringify(velocity.body));
  });

  it("tax lifecycle + W-9 + grant-list routes are self-scoped", async () => {
    const year = new Date().getUTCFullYear();
    const obligation = {
      responsibleParty: "concord", arrangement: "concord_pays_creator",
      determinedBy: "counsel_memo_test", basis: "concord_pays_creator",
    };
    // Issuance is admin (issuer) act; a member cannot generate.
    const memberGen = await call("POST", "/api/economy/admin/tax-center/documents",
      { user: "seller", body: { ownerId: "seller", taxYear: year, formType: "1099-NEC", ledgerTxIds: ["c1"], obligation } });
    assert.equal(memberGen.status, 403);
    const gen = await call("POST", "/api/economy/admin/tax-center/documents",
      { user: "admin1", role: "admin", body: { ownerId: "seller", taxYear: year, formType: "1099-NEC", ledgerTxIds: ["c1"], obligation } });
    assert.equal(gen.body.ok, true, JSON.stringify(gen.body));
    const docId = gen.body.document.id;
    // Another user cannot deliver seller's document.
    const foreign = await call("POST", `/api/economy/tax-center/documents/${docId}/deliver`,
      { user: "mallory", body: {} });
    assert.equal(foreign.body.ok, false);
    assert.equal((await call("POST", `/api/economy/tax-center/documents/${docId}/deliver`,
      { user: "seller", body: {} })).body.ok, true);
    assert.equal((await call("POST", `/api/economy/tax-center/documents/${docId}/acknowledge`,
      { user: "seller", body: {} })).body.ok, true);
    const corr = await call("POST", `/api/economy/admin/tax-center/documents/${docId}/correct`,
      { user: "admin1", role: "admin", body: { ownerId: "seller", reason: "fix", ledgerTxIds: ["c1"], obligation } });
    assert.equal(corr.body.ok, true, JSON.stringify(corr.body));
    // W-9: Stripe arrangement refused, Concord-payer collected, status masked.
    const w9no = await call("POST", "/api/economy/tax-center/w9",
      { user: "seller", body: { arrangement: "marketplace_connect", taxId: "123-45-6789" } });
    assert.equal(w9no.body.ok, false);
    const w9 = await call("POST", "/api/economy/tax-center/w9",
      { user: "seller", body: { arrangement: "concord_pays_creator", taxId: "123-45-6789", legalName: "Seller" } });
    assert.equal(w9.body.ok, true, JSON.stringify(w9.body));
    const status = await call("GET", "/api/economy/tax-center/w9/status", { user: "seller" });
    assert.equal(status.body.mask, "***-**-6789");
    assert.ok(!JSON.stringify(status.body).includes("123-45-6789"));
    // Grant list route (owner discovers grants).
    await call("POST", "/api/economy/tax-center/accountant-access",
      { user: "seller", body: { accountantId: "acct1", expiresAt: "2027-04-15T00:00:00Z" } });
    const grants = await call("GET", "/api/economy/tax-center/accountant-access", { user: "seller" });
    assert.equal(grants.body.ok, true, JSON.stringify(grants.body));
    assert.ok(grants.body.grants.some((g) => g.accountantId === "acct1"));
  });
});
