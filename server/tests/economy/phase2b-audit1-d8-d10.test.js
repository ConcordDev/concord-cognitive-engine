// tests/economy/phase2b-audit1-d8-d10.test.js
// Phase 2b Audit 1 D8 + D9 + D10 pins.
// D8: resident earnings idempotent replay must not double-count
// earnings_cc. D9: amountCents obeys the $1M cap and strict integer
// type (no Number() coercion of true/"100"). D10: audit-log-list
// total is the filtered count on the same basis as entries;
// archivedCount stated separately.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { quoteTransaction } from "../../economy/transaction-engine.js";
import { recordResidentEarnings } from "../../lib/ai-residents.js";
import registerAccountingActions from "../../domains/accounting.js";

const ACTIONS = new Map();
registerAccountingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));

let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db);
  db.exec(`
    CREATE TABLE ai_residents (npc_id TEXT PRIMARY KEY,
      owner_user_id TEXT, earnings_cc REAL DEFAULT 0);
    INSERT INTO ai_residents VALUES ('npc1','owner',0);
    INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('seed1','TOKEN_PURCHASE',NULL,'payer',1000,0,1000,'complete','{}',datetime('now'),'seed:payer');
  `);
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

describe("phase2b audit1 D8: resident replay no double count", () => {
  it("same refId replay credits owner once and earnings_cc once", () => {
    const first = recordResidentEarnings(db, "npc1", 100,
      { payerId: "payer", refId: "resident:1" });
    assert.equal(first.ok, true, JSON.stringify(first));
    const replay = recordResidentEarnings(db, "npc1", 100,
      { payerId: "payer", refId: "resident:1" });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(
      db.prepare("SELECT earnings_cc AS e FROM ai_residents WHERE npc_id='npc1'").get().e,
      96);
  });
});

describe("phase2b audit1 D9: amountCents cap + strict type", () => {
  const spec = (amountCents) => ({
    type: "marketplace", payerId: "payer", payeeId: "owner", amountCents,
  });
  it("cap applies in cents: $2M refused, $1M allowed", () => {
    assert.throws(() => quoteTransaction(spec(200_000_000)),
      /amount_exceeds_maximum/);
    assert.throws(() => quoteTransaction(spec(100_000_001)),
      /amount_exceeds_maximum/);
    assert.equal(quoteTransaction(spec(100_000_000)).grossCents, 100_000_000);
  });
  it("non-number / non-integer amountCents refused, never coerced", () => {
    for (const bad of [true, "100", 10.5, NaN, Infinity, -1, {}, []]) {
      assert.throws(() => quoteTransaction(spec(bad)), /invalid_amount/,
        `amountCents ${String(bad)} must refuse`);
    }
    assert.equal(quoteTransaction(spec(100)).grossCents, 100);
  });
});

describe("phase2b audit1 D10: audit-log total basis", () => {
  it("total = filtered count on entries basis; archivedCount separate", () => {
    const ctx = { actor: { userId: "aud-d10" }, userId: "aud-d10", db };
    const run = (name, params = {}) =>
      ACTIONS.get(`accounting.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
    run("coa-list");
    for (let i = 0; i < 3; i++) {
      const r = run("je-post", {
        date: "2026-01-05",
        lines: [
          { accountId: "acct_1000", debit: 1, credit: 0 },
          { accountId: "acct_4000", debit: 0, credit: 1 },
        ],
      });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const all = run("audit-log-list", { limit: 500 }).result;
    assert.ok(all.entries.length >= 3);
    assert.equal(all.total, all.entries.length);
    assert.equal(all.archivedCount, 0);

    const bogus = run("audit-log-list", { action: "no-such-action" }).result;
    assert.equal(bogus.entries.length, 0);
    assert.equal(bogus.total, 0, "filtered total must not report unfiltered count");

    const action = all.entries[0].action;
    const filtered = run("audit-log-list", { action, limit: 500 }).result;
    assert.equal(filtered.total, filtered.entries.length);
    assert.ok(filtered.entries.every((e) => e.action === action));
  });
});
