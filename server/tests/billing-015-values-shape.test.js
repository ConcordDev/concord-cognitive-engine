// FIX-billing-015 pin (all four legs; leg 1, the fees leg, unsequenced
// when PR #2621 / GB-1630 landed the fees.js model on /api/economy/fees)
// — the billing dashboard's value cells dashed forever because the four
// endpoints it reads answer in different shapes than the page expects.
// Pristine behaviour: /api/economy/status returns `circulation` but no
// `circulatingSupply`; /api/economics/current returns compute economics
// with no gmv / royaltiesPaid anywhere; the dashboard renders bare
// dashes for figures the economy model does not track (total supply,
// pending hold) instead of naming their absence, and a real zero GMV
// would dash too (`|| '—'`). The fees leg's pristine shape: server.js's
// /api/economy/fees served a retired ECONOMIC_CONFIG schedule with no
// feeSplit and none of the TRANSFER / ROYALTY_PAYOUT / distribution
// keys the page reads, so every fee cell except Marketplace dashed.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = fs.readFileSync(path.join(here, "..", "server.js"), "utf8");
const routesJs = fs.readFileSync(path.join(here, "..", "economy", "routes.js"), "utf8");
const feesJs = fs.readFileSync(path.join(here, "..", "economy", "fees.js"), "utf8");
const dash = fs.readFileSync(
  path.join(here, "..", "..", "concord-frontend", "components", "billing", "EconomyDashboard.tsx"),
  "utf8"
);

describe("FIX-billing-015 values shape (legs 2-4)", () => {
  it("status serves the circulating figure in the page's vocabulary", () => {
    assert.ok(serverJs.includes("circulatingSupply: totalBalance"),
      "/api/economy/status additively returns circulatingSupply from the same computed figure");
  });

  it("economics/current merges ledger marketplace figures for the window", () => {
    const idx = serverJs.indexOf('app.get("/api/economics/current"');
    assert.ok(idx >= 0);
    const window = serverJs.slice(idx, idx + 2600);
    assert.ok(window.includes("MARKETPLACE_PURCHASE") && window.includes("out.gmv"),
      "GMV aggregates MARKETPLACE_PURCHASE ledger rows");
    assert.ok(window.includes("ROYALTY_PAYOUT") && window.includes("out.royaltiesPaid"),
      "royalties paid aggregates ROYALTY_PAYOUT ledger rows");
  });

  it("the dashboard names absent figures instead of dashing them", () => {
    assert.ok(dash.includes("uncapped · 1:1 backed"), "total supply names the uncapped 1:1 model");
    assert.ok(dash.includes("'not tracked'"), "pending hold / unavailable figures name their absence");
    assert.ok(dash.includes("c.gmv != null"), "a real zero GMV renders as 0, not a dash");
  });
});

describe("FIX-billing-015 fees leg (leg 1, against the landed GB-1630 endpoint)", () => {
  it("both /api/economy/fees implementations serve the fees.js model, not the retired schedule", () => {
    const payload = "fees: FEES, feeSplit: FEE_SPLIT, platformAccount: PLATFORM_ACCOUNT_ID";
    assert.ok(serverJs.includes(payload), "server.js serves fees + feeSplit from fees.js");
    assert.ok(routesJs.includes(payload), "economy/routes.js serves the identical payload");
    const idx = serverJs.indexOf('app.get("/api/economy/fees"');
    assert.ok(idx >= 0);
    const window = serverJs.slice(idx, idx + 400);
    assert.ok(!window.includes("ECONOMIC_CONFIG"), "the retired ECONOMIC_CONFIG schedule is gone from the handler");
  });

  it("the served model carries every key the dashboard's fee cells read", () => {
    for (const key of ["TOKEN_PURCHASE", "TRANSFER", "WITHDRAWAL", "MARKETPLACE_PURCHASE", "ROYALTY_PAYOUT", "musicDistribution", "artDistribution"]) {
      assert.ok(feesJs.includes(`${key}:`), `fees.js serves ${key}`);
      assert.ok(dash.includes(`feeRates.${key}`) || key === "TOKEN_PURCHASE" || key === "WITHDRAWAL" || key === "artDistribution",
        `the dashboard reads ${key} (or it is served for other consumers)`);
    }
    for (const key of ["TREASURY", "OPERATING_COSTS", "PAYROLL"]) {
      assert.ok(feesJs.includes(`${key}:`), `fees.js serves the ${key} split`);
      assert.ok(dash.includes(`split.${key}`), `the dashboard reads split.${key}`);
    }
    // The cells B4 found dashed, named one by one:
    assert.ok(dash.includes("feeRates.TRANSFER"), "coin movement cell reads TRANSFER");
    assert.ok(dash.includes("feeRates.ROYALTY_PAYOUT"), "royalty payout cell reads ROYALTY_PAYOUT");
    assert.ok(dash.includes("feeRates.musicDistribution"), "distribution cell reads musicDistribution");
  });

  it("the stack preserves the GB-1630 withdrawal minimum of 10 CC", () => {
    // The live withdraw route is economy/routes.js, which reads the floor from
    // economy/stripe.js (server.js's own shadowing handler was removed).
    const stripeJs = fs.readFileSync(path.join(here, "..", "economy", "stripe.js"), "utf8");
    assert.ok(stripeJs.includes('Number(process.env.MIN_WITHDRAW_TOKENS) || 10'),
      "the withdrawal floor on this tree is the ruled 10, not the retired 20");
    assert.ok(routesJs.includes("amount < MIN_WITHDRAW_TOKENS"), "the live route enforces it");
  });
});
