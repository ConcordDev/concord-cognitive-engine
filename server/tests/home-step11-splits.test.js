// Home step 11 (dossier 16, 17, 18): real splits that always add up, bill splits share the one balance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";
import { computeOwed } from "../domains/household.js";

test("split math sums to the total in every mode", () => {
  assert.deepEqual(computeOwed(90, ["A", "B"], "shares", { A: 2, B: 1 }).owed, { A: 60, B: 30 });
  assert.deepEqual(computeOwed(100, ["A", "B", "C"], "equal").owed, { A: 33.34, B: 33.33, C: 33.33 });
  const ex = computeOwed(100, ["A", "B", "C"], "exact", { A: 50, B: 30, C: 20 });
  assert.equal(ex.ok, true);
  assert.equal(computeOwed(100, ["A", "B"], "exact", { A: 50, B: 40 }).ok, false);
  assert.equal(computeOwed(100, ["A", "B"], "percent", { A: 60, B: 30 }).ok, false);
  assert.deepEqual(computeOwed(100, ["A", "B"], "percent", { A: 70, B: 30 }).owed, { A: 70, B: 30 });
});

test("$90 split 2:1 settles A +$60 paid... B pays A $30", async () => {
  const ctx = await depthCtx("home-s11a");
  const r = await lensRun("household", "expense-add", { params: { description: "TEST groceries", amount: 90, paidBy: "TEST A", splitAmong: ["TEST A", "TEST B"], splitMode: "shares", splits: { "TEST A": 2, "TEST B": 1 } } }, ctx);
  assert.equal(r.ok, true);
  const b = await lensRun("household", "expense-balances", { params: {} }, ctx);
  const by = Object.fromEntries(b.result.balances.map((x) => [x.person, x.net]));
  assert.equal(by["TEST A"], 30);
  assert.equal(by["TEST B"], -30);
  assert.deepEqual(b.result.transfers, [{ from: "TEST B", to: "TEST A", amount: 30 }]);
});

test("a bill's split is added once to the same balances", async () => {
  const ctx = await depthCtx("home-s11b");
  const args = { description: "TEST rent", amount: 1200, paidBy: "TEST A", splitAmong: ["TEST A", "TEST B"], sourceId: "bill-1" };
  await lensRun("household", "expense-add", { params: args }, ctx);
  const again = await lensRun("household", "expense-add", { params: args }, ctx);
  assert.equal(again.result.existing, true);
  const l = await lensRun("household", "expense-list", { params: {} }, ctx);
  assert.equal(l.result.count, 1);
});
