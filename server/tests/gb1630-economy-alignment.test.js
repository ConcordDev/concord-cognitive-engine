// gb1630-economy-alignment.test.js — GB-1630 (founder ruling, 2026-12-02):
// the Pro/Teams subscription tiers are retired, the live fee path serves
// the one public model (ruled 2027-01-01: 4% marketplace flat), royalties
// run through the royalty cascade, and the withdrawal minimum is 15 coins.
// Source-level pin, in the style of the other B2 pins: GB1630_ROOT points
// at a tree holding the files at repo-relative paths (default: repo root).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.GB1630_ROOT
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const serverJs = read("server/server.js");

describe("GB-1630 — fee path serves the one public model", () => {
  it("/api/economy/fees serves FEES + the ruled policy registry", () => {
    assert.match(serverJs, /fees: FEES, policy: PUBLIC_ECONOMIC_POLICY, policyVersion: POLICY_VERSION/);
  });
  // The legacy /api/economic/marketplace/buy body was retired (#3165); the
  // live sale path is /api/economy/marketplace-purchase → executeMarketplacePurchase.
  it("the marketplace buy settles through the canonical engine at the registry fee", () => {
    // transfer.js is an adapter: executeMarketplacePurchase hands the sale
    // to settleTransaction, which prices the fee from the policy registry
    // (marketplaceFeeCents), never a restated rate.
    assert.match(read("server/economy/transfer.js"), /type: "marketplace", payerId: buyerId, payeeId: sellerId, amount,/);
    assert.match(read("server/economy/transaction-engine.js"), /feeCents = marketplaceFeeCents\(grossCents\)/);
    assert.match(read("server/economy/policy-registry.js"), /marketplace: freeze\(\{ rate: 0\.04 \}\)/);
    assert.match(serverJs, /error: 'route_retired'/);
  });
  it("royalties run through the royalty cascade, not a local wheel", () => {
    assert.match(read("server/economy/marketplace-service.js"), /distributeRoyalties\(db, \{/);
    assert.doesNotMatch(serverJs, /processRoyaltyWheel/);
    assert.doesNotMatch(serverJs, /ROYALTY_DECAY: \[/);
  });
});

describe("GB-1630 — subscription tiers retired", () => {
  it("no Pro/Teams tier definitions or Stripe price IDs remain in server.js", () => {
    assert.doesNotMatch(serverJs, /price: 1200/);
    assert.doesNotMatch(serverJs, /price: 2900/);
    assert.doesNotMatch(serverJs, /STRIPE_PRICES/);
  });
  it("the subscribe route is gone", () => {
    assert.doesNotMatch(serverJs, /app\.post\('\/api\/economic\/subscribe'/);
  });
  it("the retired 70/20/10 split constants are gone", () => {
    assert.doesNotMatch(serverJs, /CREATOR_SHARE: 0\.70/);
    assert.doesNotMatch(serverJs, /ROYALTY_SHARE: 0\.20/);
    assert.doesNotMatch(serverJs, /TREASURY_SHARE: 0\.10/);
  });
  it("the billing workbench offers no subscription tiers", () => {
    const bw = read("concord-frontend/components/billing/BillingWorkbench.tsx");
    assert.doesNotMatch(bw, /subscribeMutation/);
    assert.doesNotMatch(bw, /name="Pro"/);
    assert.doesNotMatch(bw, /name="Teams"/);
  });
});

describe("Ruled 2026-12-26 — withdrawal minimum is $5 everywhere", () => {
  // server.js's own withdraw handler was removed (#3160); the live route is
  // economy/routes.js, which reads the floor from economy/stripe.js.
  it("server.js has no withdraw handler of its own", () => {
    assert.doesNotMatch(serverJs, /app\.post\(['"]\/api\/economy\/withdraw['"]/);
    assert.match(read("server/economy/routes.js"), /amount < MIN_WITHDRAW_TOKENS/);
  });
  it("fees.js locks the floor at the ruled $5 and config can only raise it", () => {
    const fees = read("server/economy/fees.js");
    assert.match(fees, /MIN_WITHDRAW_COINS = ECONOMIC_POLICY\.cashOut\.minimum/);
    assert.match(fees, /Math\.max\(MIN_WITHDRAW_COINS, Number\(process\.env\.MIN_WITHDRAW_TOKENS\) \|\| 0\)/);
  });
  it("stripe.js reads the floor from fees.js", () => {
    assert.match(read("server/economy/stripe.js"), /MIN_WITHDRAW_TOKENS = minWithdrawCoins\(\)/);
  });
  it("creator-dashboard reads the floor from fees.js", () => {
    assert.match(read("server/lib/creator-dashboard.js"), /minWithdraw = minWithdrawCoins\(\)/);
  });
  it("the wallet withdraw flow shows the mirrored minimum", () => {
    assert.match(read("concord-frontend/components/wallet/WithdrawFlow.tsx"), /const MIN_WITHDRAWAL = ECONOMIC_POLICY_MIRROR\.minWithdrawCoins/);
  });
});

describe("GB-1630 — the invariants gate no longer pins the retired split", () => {
  it("verify-economic-invariants.mjs has no share rows", () => {
    const inv = read("scripts/verify-economic-invariants.mjs");
    assert.doesNotMatch(inv, /\["CREATOR_SHARE"/);
    assert.doesNotMatch(inv, /\["TREASURY_SHARE"/);
    assert.match(inv, /\["MARKETPLACE_FEE_RATE", policy\.marketplace\?\.rate, 0\.04\]/);
    assert.match(inv, /policy-registry\.js/);
  });
});
