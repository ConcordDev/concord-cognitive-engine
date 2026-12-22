// Home step 5 (dossier 17 format, 31): ranges on money/weight, and warranty days in whole local days.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./depth/_harness.js";
import { numericBoundErrors } from "../lib/domain-logic.js";

test("numeric bounds", () => {
  assert.equal(numericBoundErrors("household", { amount: -1 }).length, 1);
  assert.equal(numericBoundErrors("household", { amount: 99999999999 }).length, 1);
  assert.equal(numericBoundErrors("household", { amount: 1200, weight: 12 }).length, 0);
  assert.equal(numericBoundErrors("music", { amount: -1 }).length, 0);
});

test("household create refuses a negative or absurd amount with a message", async () => {
  const { runMacro } = await load();
  const ctx = { actor: { userId: "home-s5", role: "member" }, userId: "home-s5", macro: { run: async (_d, name) => (name === "bridge.lensScope" ? { ok: true, allowed: true } : { ok: false }) } };
  for (const amount of [-1, 99999999999]) {
    const r = await runMacro("lens", "create", { domain: "household", type: "BudgetEntry", title: "Rent", data: { name: "Rent", amount } }, ctx);
    assert.equal(r.ok, false);
    assert.match(String(r.errors?.[0]), /amount must be between/);
  }
  const ok = await runMacro("lens", "create", { domain: "household", type: "BudgetEntry", title: "Rent", data: { name: "Rent", amount: 1200 } }, ctx);
  assert.equal(ok.ok, true);
});

test("warranty days use whole local days: 2026-12-17 to 2027-01-10 is 24", async () => {
  const ctx = await (await import("./depth/_harness.js")).depthCtx("home-s5");
  const add = await lensRun("home-improvement", "inventory-add", { params: { name: "TEST dishwasher", warrantyExpires: "2027-01-10", purchasePrice: 899 } }, ctx);
  assert.equal(add.ok, true);
  const list = await lensRun("home-improvement", "inventory-list", { params: { today: "2026-12-17" } }, ctx);
  const a = list.result.assets.find((x) => x.name === "TEST dishwasher");
  assert.equal(a.daysToExpiry, 24);
  assert.equal(a.warrantyStatus, "expiring");
  const later = await lensRun("home-improvement", "inventory-list", { params: { today: "2027-01-11" } }, ctx);
  assert.equal(later.result.assets.find((x) => x.name === "TEST dishwasher").warrantyStatus, "expired");
});
