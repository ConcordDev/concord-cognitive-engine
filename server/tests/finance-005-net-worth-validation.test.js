// FIX-finance-005 — net-worth-snapshot must refuse junk in words instead of
// silently clamping negatives to 0 and recording all-empty $0 snapshots.
// Hermetic: the finance domain reads STATE from globalThis._concordSTATE and
// registers through the injected registerLensAction.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerFinanceActions from "../domains/finance.js";

function freshHandlers() {
  const handlers = new Map();
  globalThis._concordSTATE = {};
  registerFinanceActions((domain, action, fn) => handlers.set(`${domain}:${action}`, fn));
  return handlers;
}
const ctx = { actor: { userId: "pin-user" } };

test("a negative field is refused in words and nothing is recorded", () => {
  const h = freshHandlers();
  const snap = h.get("finance:net-worth-snapshot");
  const res = snap(ctx, null, { cash: -5, date: "2026-12-01" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "Cash can't be negative.");
  const hist = h.get("finance:net-worth-history")(ctx, null, {});
  assert.equal((hist.result?.snapshots || []).length, 0);
});

test("a negative liabilities field is refused in words", () => {
  const h = freshHandlers();
  const res = h.get("finance:net-worth-snapshot")(ctx, null, { cash: 10, liabilities: -1, date: "2026-12-01" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "Liabilities can't be negative.");
});

test("an all-empty submit is refused instead of recording a $0 snapshot", () => {
  const h = freshHandlers();
  const snap = h.get("finance:net-worth-snapshot");
  const res = snap(ctx, null, { date: "2026-12-01" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "Enter at least one value to record a snapshot.");
  const res2 = snap(ctx, null, { cash: 0, investments: 0, date: "2026-12-01" });
  assert.equal(res2.ok, false);
});

test("a valid snapshot records with the same total math as before", () => {
  const h = freshHandlers();
  const res = h.get("finance:net-worth-snapshot")(ctx, null, { cash: 100, liabilities: 30, date: "2026-12-01" });
  assert.equal(res.ok, true);
  assert.equal(res.result.snapshot.total, 70);
  assert.equal(res.result.snapshot.cash, 100);
});

test("a single non-zero field is enough to record", () => {
  const h = freshHandlers();
  const res = h.get("finance:net-worth-snapshot")(ctx, null, { crypto: 5, date: "2026-12-01" });
  assert.equal(res.ok, true);
  assert.equal(res.result.snapshot.total, 5);
});
