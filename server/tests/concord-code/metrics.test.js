// CC-MET-01 pins: a fixture ledger folds to exact numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeMetrics } from "../../lib/concord-code/metrics.js";

const M = 60_000, H = 60 * M;
const st = (ticketId, at, status) => ({ ticketId, at, kind: "status", data: { status } });
const use = (ticketId, at, tier, tokensIn, tokensOut) => ({ ticketId, at, kind: "usage", data: { tier, tokensIn, tokensOut } });
const run = (ticketId, at, durationMs, execution = "DEVICE_EXECUTED") => ({ ticketId, at, kind: "receipt", data: { execution, durationMs } });

// 10 hours of activity, 4 tickets.
const FIXTURE = [
  st("A", 0, "OPEN"), use("A", 1 * M, "CHEAP", 20_000, 2_000), st("A", 10 * M, "FIXED_PENDING_VERIFY"), run("A", 12 * M, 90_000), st("A", 40 * M, "VERIFIED"),
  st("B", 0, "OPEN"), use("B", 5 * M, "STRONG", 100_000, 10_000), st("B", 1 * H, "FIXED_PENDING_VERIFY"), st("B", 2 * H, "REOPENED"),
  use("B", 2 * H + M, "STRONG", 50_000, 5_000), st("B", 3 * H, "FIXED_PENDING_VERIFY"), run("B", 3 * H + M, 30_000), st("B", 5 * H, "VERIFIED"),
  st("C", 0, "OPEN"), use("C", 2 * M, "MID", 40_000, 4_000), st("C", 6 * H, "FIXED_PENDING_VERIFY"), run("C", 6 * H, 60_000, "UNVERIFIED"),
  st("D", 0, "OPEN"), st("D", 1 * H, "NEEDS_HUMAN"), st("D", 10 * H, "OPEN"),
  { ticketId: "D", at: 9 * H, kind: "claimed", data: {} },
];
const PRICES = { CHEAP: { inPerM: 0.1, outPerM: 0.4 }, MID: { inPerM: 1, outPerM: 4 }, STRONG: { inPerM: 3, outPerM: 15 } };

test("fixture ledger → exact numbers", () => {
  const m = computeMetrics(FIXTURE, { prices: PRICES });
  assert.equal(m.verified, 2);
  assert.equal(m.fpv, 3);
  assert.equal(m.reopenRate, 0.3333); // B of {A, B, C}
  assert.equal(m.spanMs, 10 * H);
  assert.deepEqual(m.throughputPer5h, { verified: 1, fpv: 1.5 });
  // A: 40m − 10m = 30m. B: 5h − 3h (last FPV before VERIFIED) = 2h.
  assert.deepEqual(m.lagMs, { median: 30 * M, p90: 2 * H, n: 2 });
  assert.deepEqual(m.tokens.byTier, { CHEAP: { in: 20_000, out: 2_000 }, STRONG: { in: 150_000, out: 15_000 }, MID: { in: 40_000, out: 4_000 } });
  assert.equal(m.tokens.total, 231_000);
  // CHEAP 0.002 + 0.0008 = 0.0028; STRONG 0.45 + 0.225 = 0.675; MID 0.04 + 0.016 = 0.056 → 0.7338 / 2.
  assert.deepEqual(m.costPerVerified, { usd: 0.3669, unpricedTiers: [], reason: null });
  // Only DEVICE_EXECUTED runs count: 90 s + 30 s.
  assert.equal(m.deviceMinutes, 2);
});

test("a tier without a price makes cost null and says which, rather than guessing", () => {
  const m = computeMetrics(FIXTURE, { prices: { CHEAP: PRICES.CHEAP } });
  assert.deepEqual(m.costPerVerified, { usd: null, unpricedTiers: ["MID", "STRONG"], reason: "unpriced_tiers" });
});

test("event order in the input does not matter; empty input is all nulls, not zeros pretending", () => {
  assert.deepEqual(computeMetrics([...FIXTURE].reverse(), { prices: PRICES }), computeMetrics(FIXTURE, { prices: PRICES }));
  const e = computeMetrics([]);
  assert.equal(e.verified, 0);
  assert.equal(e.reopenRate, null);
  assert.deepEqual(e.throughputPer5h, { verified: null, fpv: null });
  assert.deepEqual(e.lagMs, { median: null, p90: null, n: 0 });
  assert.equal(e.costPerVerified.reason, "no_verified_fixes");
});

test("a VERIFIED with no FPV before it adds no lag sample; malformed events are skipped", () => {
  const m = computeMetrics([st("X", 0, "VERIFIED"), st("X", 1, "FIXED_PENDING_VERIFY"), { ticketId: "Y", kind: "status" }, null, { at: 5, kind: "status", data: { status: "VERIFIED" } }]);
  assert.equal(m.verified, 1);
  assert.equal(m.lagMs.n, 0);
});
