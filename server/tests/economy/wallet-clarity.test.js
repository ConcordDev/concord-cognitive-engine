/**
 * Wallet send clarity.
 *
 * Recipient resolution is validation in front of the existing transfer:
 * @username and email become an active user id; a raw id still passes
 * through. Unknown handles and unknown emails share one body, and the
 * email address is never returned.
 *
 * Test credit mints only when NODE_ENV says development or test. Nobody can
 * mint it anywhere else, including a flagged test account, and including by
 * naming another user or an amount in the body.
 *
 * Run: node --test server/tests/economy/wallet-clarity.test.js
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";

import { registerEconomyRoutes } from "../../economy/routes.js";
import { getBalance } from "../../economy/balances.js";
import { executePurchase } from "../../economy/transfer.js";
import { TEST_CREDIT_DAILY_GRANTS, TEST_CREDIT_GROSS, resolveTransferRecipient } from "../../economy/wallet-clarity.js";

// Settlement subject: transfers/test-credit must move here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF,
// Phase 1 slice 5 gates every movement path money-off). Plain TRANSFER
// is additionally refused as P2P by slice 9 — see that slice for how
// these fixtures were re-typed.
process.env.CONCORD_MONEY_LIVE = "1";

const HIDDEN_EMAIL = "hidden-inbox@example.com";

function createDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      is_active INTEGER NOT NULL DEFAULT 1,
      display_name TEXT,
      is_test_account INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE economy_ledger (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      from_user_id TEXT,
      to_user_id TEXT,
      amount REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 0,
      net REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}',
      request_id TEXT,
      ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      ref_id TEXT
    );
    CREATE TABLE treasury (
      id TEXT PRIMARY KEY,
      total_usd REAL NOT NULL DEFAULT 0,
      total_coins REAL NOT NULL DEFAULT 0,
      updated_at TEXT
    );
    CREATE TABLE treasury_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      amount REAL NOT NULL,
      usd_before REAL NOT NULL,
      usd_after REAL NOT NULL,
      coins_before REAL NOT NULL,
      coins_after REAL NOT NULL,
      ref_id TEXT,
      metadata_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO treasury (id, total_usd, total_coins, updated_at)
      VALUES ('treasury_main', 0, 0, datetime('now'));
  `);
  const insert = db.prepare(`
    INSERT INTO users (id, username, email, password_hash, role, is_active, display_name, is_test_account)
    VALUES (@id, @username, @email, 'x', @role, @isActive, @displayName, @isTest)
  `);
  const people = [
    { id: "user_ada", username: "ada", email: HIDDEN_EMAIL, role: "member", isActive: 1, displayName: "Ada Lovelace", isTest: 0 },
    { id: "user_sender", username: "sender", email: "sender@example.com", role: "member", isActive: 1, displayName: "Sender", isTest: 0 },
    { id: "user_gone", username: "gone", email: "gone@example.com", role: "member", isActive: 0, displayName: "Gone", isTest: 0 },
    { id: "user_member", username: "member", email: "member@example.com", role: "member", isActive: 1, displayName: "Member", isTest: 0 },
    { id: "user_role_test", username: "roletest", email: "roletest@example.com", role: "test", isActive: 1, displayName: "Role Test", isTest: 0 },
    { id: "user_flagged", username: "flagged", email: "flagged@example.com", role: "member", isActive: 1, displayName: "Flagged", isTest: 1 },
    { id: "user_capped", username: "capped", email: "capped@example.com", role: "member", isActive: 1, displayName: "Capped", isTest: 0 },
  ];
  for (const person of people) insert.run(person);
  return db;
}

function ledgerCount(db) {
  return db.prepare("SELECT COUNT(*) AS c FROM economy_ledger").get().c;
}

function creditedTo(db, userId) {
  return db.prepare(
    "SELECT COUNT(*) AS c FROM economy_ledger WHERE to_user_id = ?",
  ).get(userId).c;
}

async function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function hit(base, path, { method = "GET", user, role, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(user ? { "x-test-user": user } : {}),
      ...(role ? { "x-test-role": role } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

describe("wallet clarity", { concurrency: false }, () => {
  let db;
  let server;
  let base;
  const priorEnv = process.env.NODE_ENV;

  before(async () => {
    db = createDb();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.headers["x-test-user"];
      if (typeof id === "string" && id) {
        const role = req.headers["x-test-role"];
        req.user = { id, role: typeof role === "string" ? role : "member" };
      }
      next();
    });
    registerEconomyRoutes(app, db, { structuredLog() {} });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    process.env.NODE_ENV = priorEnv;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it("@username resolves to the display name and does not return the email", async () => {
    process.env.NODE_ENV = "test";
    const { status, json } = await hit(base, "/api/economy/resolve-recipient?q=%40Ada", { user: "user_sender" });
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.deepEqual(Object.keys(json.user).sort(), ["avatarUrl", "displayName", "id", "username"]);
    assert.equal(json.user.username, "ada");
    assert.equal(json.user.avatarUrl, null);
    assert.equal(json.user.id, "user_ada");
    assert.equal(json.user.displayName, "Ada Lovelace");
    assert.equal(JSON.stringify(json).includes(HIDDEN_EMAIL), false);
    assert.equal("email" in json.user, false);
  });

  it("an email resolves to the same public card, with the address omitted", async () => {
    const { status, json } = await hit(
      base,
      `/api/economy/resolve-recipient?q=${encodeURIComponent(HIDDEN_EMAIL)}`,
      { user: "user_sender" },
    );
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.user.id, "user_ada");
    assert.equal(json.user.displayName, "Ada Lovelace");
    assert.deepEqual(Object.keys(json.user).sort(), ["avatarUrl", "displayName", "id", "username"]);
    assert.equal(json.user.username, "ada");
    assert.equal(json.user.avatarUrl, null);
    assert.equal(JSON.stringify(json).includes(HIDDEN_EMAIL), false);
  });

  it("unknown @username and unknown email return the same error", async () => {
    const byHandle = await hit(base, "/api/economy/resolve-recipient?q=%40nobody", { user: "user_sender" });
    const byEmail = await hit(
      base,
      "/api/economy/resolve-recipient?q=nobody%40example.com",
      { user: "user_sender" },
    );
    const unknown = { ok: false, error: "unknown_user" };
    assert.equal(byHandle.status, 200);
    assert.equal(byEmail.status, 200);
    assert.deepEqual(byHandle.json, unknown);
    assert.deepEqual(byEmail.json, unknown);
  });

  it("an inactive account is the same unknown-user error", async () => {
    const { status, json } = await hit(base, "/api/economy/resolve-recipient?q=%40gone", { user: "user_sender" });
    assert.equal(status, 200);
    assert.deepEqual(json, { ok: false, error: "unknown_user" });
  });

  it("resolve requires a signed-in caller", async () => {
    const { status, json } = await hit(base, "/api/economy/resolve-recipient?q=%40ada");
    assert.equal(status, 401);
    assert.equal(json.ok, false);
  });

  it("transfer to an unknown email does not write the ledger", async () => {
    process.env.NODE_ENV = "test";
    const before = ledgerCount(db);
    const { status, json } = await hit(base, "/api/economy/transfer", {
      method: "POST",
      user: "user_sender",
      body: { to: "nobody@example.com", amount: 10 },
    });
    assert.equal(status, 400);
    assert.deepEqual(json, { ok: false, error: "unknown_user" });
    assert.equal(ledgerCount(db), before);
  });

  it("@username transfer resolves then refuses no-P2P (slice 9), no credit", async () => {
    executePurchase(db, { userId: "user_sender", amount: 100, metadata: { source: "seed" } });
    const { status, json } = await hit(base, "/api/economy/transfer", {
      method: "POST",
      user: "user_sender",
      body: { to: "@ada", amount: 10 },
    });
    assert.equal(status, 400);
    assert.equal(json.ok, false);
    assert.equal(json.error, "p2p_disabled");
    assert.equal(getBalance(db, "user_ada").balance, 0);
    assert.equal(creditedTo(db, "@ada"), 0);
    assert.equal(JSON.stringify(json).includes(HIDDEN_EMAIL), false);
  });

  it("raw user id transfer refuses no-P2P without lookup rewrite (slice 9)", async () => {
    const { status, json } = await hit(base, "/api/economy/transfer", {
      method: "POST",
      user: "user_sender",
      body: { to: "legacy_bob", amount: 10 },
    });
    assert.equal(status, 400);
    assert.equal(json.ok, false);
    assert.equal(json.error, "p2p_disabled");
    assert.equal(getBalance(db, "legacy_bob").balance, 0);
  });

  it("production refuses test credit for a normal account, ignoring body targets", async () => {
    process.env.NODE_ENV = "production";
    const before = ledgerCount(db);
    const { status, json } = await hit(base, "/api/economy/test-credit", {
      method: "POST",
      user: "user_member",
      role: "test",
      body: { user_id: "user_flagged", amount: 1_000_000 },
    });
    assert.equal(status, 403);
    assert.deepEqual(json, { ok: false, error: "test_credit_unavailable" });
    assert.equal(ledgerCount(db), before);
    assert.equal(getBalance(db, "user_member").balance, 0);
    assert.equal(getBalance(db, "user_flagged").balance, 0);

    const probe = await hit(base, "/api/economy/test-credit", { user: "user_member", role: "test" });
    assert.equal(probe.status, 200);
    assert.deepEqual(probe.json, { ok: true, available: false, gross: null, separate: false });
  });

  it("a live server gives test accounts test credit in its own table, never the main ledger", async () => {
    const before = ledgerCount(db);
    const grants = {};
    for (const env of ["production", "staging", undefined]) {
      if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env;
      for (const user of ["user_role_test", "user_flagged"]) {
        grants[user] = (grants[user] || 0) + 1;
        const { status, json } = await hit(base, "/api/economy/test-credit", { method: "POST", user, role: "test", body: {} });
        assert.equal(status, 200, `${env} ${user}`);
        assert.equal(json.separate, true);
        assert.equal(json.treasuryMinted, false);
        assert.equal(json.testBalance, grants[user] * TEST_CREDIT_GROSS);
        const probe = await hit(base, "/api/economy/test-credit", { user });
        assert.equal(probe.json.available, true);
        assert.equal(probe.json.separate, true);
        assert.equal(getBalance(db, user).balance, 0, "test credit is never part of a real balance");
      }
    }
    assert.equal(ledgerCount(db), before, "nothing is written to the main ledger");
    const treasury = db.prepare("SELECT name FROM sqlite_master WHERE name = 'treasury'").get();
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'test_credit_ledger'").get());
    void treasury;
  });

  it("non-production allows a normal account to grant test credit to itself only", async () => {
    process.env.NODE_ENV = "test";
    const { status, json } = await hit(base, "/api/economy/test-credit", {
      method: "POST",
      user: "user_member",
      body: { user_id: "user_ada", amount: 1_000_000 },
    });
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.net, 100);
    assert.equal(getBalance(db, "user_member").balance, 100);
    assert.equal(getBalance(db, "user_ada").balance, 0); // no P2P credit earlier (slice 9)
  });

  it("test credit stops after the daily grant cap", async () => {
    process.env.NODE_ENV = "test";
    for (let i = 0; i < TEST_CREDIT_DAILY_GRANTS; i++) {
      const granted = await hit(base, "/api/economy/test-credit", {
        method: "POST",
        user: "user_capped",
        body: {},
      });
      assert.equal(granted.status, 200, `grant ${i + 1} should succeed`);
    }
    const blocked = await hit(base, "/api/economy/test-credit", {
      method: "POST",
      user: "user_capped",
      body: {},
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error, "test_credit_cap");
    assert.equal(getBalance(db, "user_capped").balance, 1000);
  });

  it("resolve returns avatarUrl when a users.avatar_url column exists", () => {
    const mini = new Database(":memory:");
    mini.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT, email TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        display_name TEXT, avatar_url TEXT
      );
      INSERT INTO users VALUES ('u1', 'pic', 'pic@example.com', 1, 'Pic', 'https://cdn.example.com/pic.png');
    `);
    const resolved = resolveTransferRecipient(mini, "@pic");
    assert.deepEqual(resolved, {
      ok: true,
      user: {
        id: "u1",
        username: "pic",
        displayName: "Pic",
        avatarUrl: "https://cdn.example.com/pic.png",
      },
    });
    mini.close();
  });

  it("ledger-summary requires a signed-in caller", async () => {
    const { status, json } = await hit(base, "/api/economy/ledger-summary");
    assert.equal(status, 401);
    assert.deepEqual(json, { ok: false, error: "unauthorized" });
  });

  it("ledger-summary splits settled vs on-hold earnings and quotes the fee schedule", async () => {
    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, is_active, display_name, is_test_account)
      VALUES ('user_earner', 'earner', 'earner@example.com', 'x', 'member', 1, 'Earner', 0)
    `).run();
    db.exec(`
      CREATE TABLE IF NOT EXISTS economy_withdrawals (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, amount REAL NOT NULL,
        fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL,
        created_at TEXT, updated_at TEXT
      );
      INSERT INTO economy_withdrawals (id, user_id, amount, net, status)
        VALUES ('wd_claimed', 'user_earner', 20, 19.6, 'pending');
    `);

    const stamp = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600_000)
      .toISOString().replace("T", " ").slice(0, 19);
    const insert = db.prepare(`
      INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
      VALUES (@id, @type, @from, 'user_earner', @amount, 0, @net, 'complete', @meta, @createdAt)
    `);
    const rows = [
      // Settled sale (seller credit row, 15 days old) and a pending sale (1h old).
      { id: "ls_sale_settled", type: "MARKETPLACE_PURCHASE", from: null, amount: 94, net: 94, meta: '{"role":"credit"}', createdAt: stamp(15 * 24) },
      { id: "ls_sale_pending", type: "MARKETPLACE_PURCHASE", from: null, amount: 47, net: 47, meta: '{"role":"credit"}', createdAt: stamp(1) },
      // The buyer debit half of the settled sale: never double-counted.
      { id: "ls_sale_debit_half", type: "MARKETPLACE_PURCHASE", from: "user_sender", amount: 100, net: 94, meta: '{"role":"debit"}', createdAt: stamp(15 * 24) },
      // Settled royalty (16 days) and pending royalty (10h, earliest on hold).
      { id: "ls_royalty_settled", type: "ROYALTY_PAYOUT", from: null, amount: 19.6, net: 19.6, meta: '{"role":"royalty"}', createdAt: stamp(16 * 24) },
      { id: "ls_royalty_pending", type: "ROYALTY_PAYOUT", from: null, amount: 9.8, net: 9.8, meta: '{"role":"creative_royalty_cascade"}', createdAt: stamp(10) },
      // Unstamped royalty claim: credits the balance, never counts as earned.
      { id: "ls_royalty_forged", type: "ROYALTY_PAYOUT", from: null, amount: 500, net: 500, meta: '{"role":"credit"}', createdAt: stamp(16 * 24) },
    ];
    for (const row of rows) insert.run(row);

    const { status, json } = await hit(base, "/api/economy/ledger-summary", { user: "user_earner" });
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    // Balance counts every real credit, on-hold included: 94+47+19.6+9.8+500.
    assert.equal(json.balance, 670.4);
    assert.equal(json.totalCredits, 670.4);
    assert.equal(json.totalDebits, 0);
    assert.equal(json.available, 670.4);
    // Settled earned = 94 + 19.6; the 20 pending withdrawal claims headroom.
    assert.equal(json.earnedSettled, 113.6);
    assert.equal(json.claimed, 20);
    assert.equal(json.eligibleCashOut, 93.6);
    // On hold = pending sale 47 + pending royalty 9.8.
    assert.equal(json.onHold, 56.8);
    const expectedRelease = new Date(
      Date.parse(`${rows[4].createdAt.replace(" ", "T")}Z`) + 14 * 24 * 3600_000,
    ).toISOString();
    assert.equal(json.nextReleaseAt, expectedRelease);
    assert.deepEqual(json.earnings, {
      sales: 141,
      royalties: 29.4,
      tips: 0,
      total: 170.4,
      pending: 56.8,
      available: 113.6,
    });
    assert.deepEqual(json.fees, {
      transferRate: 0,
      withdrawalRate: 0.01,
      marketplaceRate: 0.04,
      marketplaceTotalRate: 0.04,
      royaltyRate: 0.02,
      minWithdrawCoins: 15,
      holdHours: 336,
      pegUsd: 1,
    });
  });

  it("ledger-summary for an account with no earnings releases nothing", async () => {
    const { status, json } = await hit(base, "/api/economy/ledger-summary", { user: "user_gone" });
    assert.equal(status, 200);
    assert.equal(json.balance, 0);
    assert.equal(json.onHold, 0);
    assert.equal(json.nextReleaseAt, null);
    assert.equal(json.eligibleCashOut, 0);
    assert.deepEqual(json.earnings, {
      sales: 0, royalties: 0, tips: 0, total: 0, pending: 0, available: 0,
    });
  });
});
