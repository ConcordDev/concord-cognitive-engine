// The nightly tool checker reads its expectations from content/contracts/overrides. These rules
// accept an honest "can't tell" and still catch a wrong or made-up answer, in both directions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalInvariant } from "../lib/invariant-eval.js";

const sheet = (name) => JSON.parse(readFileSync(new URL(`../../content/contracts/overrides/${name}.json`, import.meta.url), "utf8"));
const holds = (name, result) => sheet(name).invariants.every((rule) => evalInvariant(rule, {}, { ok: true, result }).value === true);

test("a balance point may be missing only when nothing was weighed", () => {
  const wb = (grossWeight, cg) => ({ grossWeight, cg, totalMoment: 0, stations: [], summary: "" });
  assert.equal(holds("aviation.calculate-wb", wb(0, null)), true);
  assert.equal(holds("aviation.calculate-wb", wb(1850, 39.7)), true);
  assert.equal(holds("aviation.calculate-wb", wb(1850, null)), false);
});

test("a limits check may be undecided only when it says it couldn't check, and never as ok", () => {
  const check = (more) => ({ grossWeight: 1850, cg: 39, issues: [], message: "", canCheck: true, withinEnvelope: true, overallSeverity: "ok", ...more });
  assert.equal(holds("aviation.validate-wb", check()), true);
  assert.equal(holds("aviation.validate-wb", check({ withinEnvelope: null, canCheck: false, overallSeverity: "warning" })), true);
  assert.equal(holds("aviation.validate-wb", check({ withinEnvelope: null, canCheck: false })), false);
  assert.equal(holds("aviation.validate-wb", check({ withinEnvelope: null, overallSeverity: "warning" })), false);
});

test("retired staking offers no pool and no return", () => {
  assert.equal(holds("staking.list_pools", { retired: true, pools: [] }), true);
  assert.equal(holds("staking.list_pools", { retired: true, pools: [{ id: "core", previewAprPct: 9, minStake: 1 }] }), false);
  assert.equal(holds("staking.apr_history", { retired: true, series: [], points: 0, currentAprPct: 0 }), true);
  assert.equal(holds("staking.apr_history", { retired: true, series: [], points: 0, currentAprPct: 7 }), false);
});
