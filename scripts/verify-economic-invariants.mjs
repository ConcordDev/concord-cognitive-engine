#!/usr/bin/env node
// scripts/verify-economic-invariants.mjs
//
// Drift gate for the ruled economic constants. The single source is
// server/economy/policy-registry.js (ECONOMIC_POLICY); this gate imports
// that registry and fails if any pinned value has drifted, plus checks
// the derived seller-floor identities. It reads no other source file:
// modules that price from the registry inherit these values, so pinning
// restated copies elsewhere would only pin stale duplicates.
//
// Usage: node scripts/verify-economic-invariants.mjs [--json] [--ci]

import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const ci = args.includes("--ci");

let policy = {};
try {
  const registry = await import(
    pathToFileURL(path.join(ROOT, "server", "economy", "policy-registry.js")).href
  );
  policy = registry.ECONOMIC_POLICY ?? {};
} catch {
  policy = {};
}

// Each invariant: name, actual (from the registry), expected (ruled).
const inv = [
  ["MARKETPLACE_FEE_RATE", policy.marketplace?.rate, 0.04],
  ["CASH_OUT_FEE_RATE", policy.cashOut?.rate, 0.02],
  ["CASH_OUT_FEE_CAP", policy.cashOut?.feeCap, 25],
  ["CASH_OUT_MINIMUM", policy.cashOut?.minimum, 15],
  ["WITHDRAWAL_HOLD_HOURS", policy.cashOut?.holdHours, 336],
  ["FRAUD_RESERVE_SHARE", policy.allocation?.setAside?.fraudReserve, 0.10],
  ["TAX_SHARE", policy.allocation?.setAside?.tax, 0.25],
  ["INITIAL_ROYALTY_RATE", policy.royalty?.initialRate, 0.21],
  ["ROYALTY_HALVING", policy.royalty?.halvingDivisor, 2],
  ["ROYALTY_FLOOR", policy.royalty?.floorRate, 0.0005],
  ["MAX_CASCADE_DEPTH", policy.royalty?.maxDepth, 50],
  ["ROYALTY_POOL_CAP_RATE", policy.royalty?.poolCapRate, 0.30],
  ["SELLER_FLOOR_RATE", policy.royalty?.sellerFloorRate, 0.70],
  ["EMERGENT_POOL_TO_CITED_HUMANS_RATE", policy.royalty?.emergentPoolToCitedHumansRate, 1],
  ["NO_P2P_ENABLED", policy.noP2P?.enabled, false],
  ["DEPOSIT_SETTLE_AT_CANDIDATE", policy.depositCandidate?.settleAtCandidate, false],
];

const results = inv.map(([name, actual, expected]) => ({
  name,
  actual: actual ?? null,
  expected,
  ok: typeof expected === "boolean"
    ? actual === expected
    : typeof actual === "number" && Math.abs(actual - expected) < 1e-9,
}));

// Derived identities (defense-in-depth on the registry values). Royalties
// price on net proceeds after the marketplace fee, so the seller floor
// is a share of net, and of gross it is (1 - fee) * floor.
const get = (n) => results.find((r) => r.name === n)?.actual;
const sellerFloorOfNet = 1 - (get("ROYALTY_POOL_CAP_RATE") ?? 1);
const sellerFloorOfGross = (1 - (get("MARKETPLACE_FEE_RATE") ?? 1)) * (get("SELLER_FLOOR_RATE") ?? 0);
const derived = [
  {
    name: "seller keeps ≥ 70% of net (1 − 30% royalty pool cap)",
    ok: sellerFloorOfNet >= 0.70 - 1e-9,
    detail: `= ${(sellerFloorOfNet * 100).toFixed(2)}%`,
  },
  {
    name: "seller keeps ≥ 67.20% of gross at the cap (96% net × 70% floor)",
    ok: sellerFloorOfGross >= 0.672 - 1e-9,
    detail: `= ${(sellerFloorOfGross * 100).toFixed(2)}%`,
  },
];

const allOk = results.every((r) => r.ok) && derived.every((d) => d.ok);

if (asJson) {
  console.log(JSON.stringify({ ok: allOk, invariants: results, derived }, null, 2));
} else {
  console.log("\n=== Economic Invariants Gate (policy registry) ===");
  for (const r of results) {
    console.log(`  ${r.ok ? "✓" : "✗"} ${r.name.padEnd(36)} ${r.actual} ${r.ok ? "" : `(expected ${r.expected})`}`);
  }
  console.log("  ── derived identities ──");
  for (const d of derived) console.log(`  ${d.ok ? "✓" : "✗"} ${d.name}  ${d.detail}`);
  console.log(`\n  ${allOk ? "✓ all economic invariants hold" : "✗ ECONOMIC INVARIANT DRIFT — governance approval required"}\n`);
}

if (ci && !allOk) {
  console.error("[economic-invariants] FAIL: a constitutional economic constant has drifted.");
  process.exit(1);
}
