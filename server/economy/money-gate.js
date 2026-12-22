// economy/money-gate.js
// Money-off hard gate — the single config source for whether paid
// purchases may settle.
//
// Founder ruling (standing): money stays OFF until the lens walk is done
// and every surface is usable and trustworthy; money switches on only by
// Ramaj's explicit ruling. Before this module, "money off" was config
// (Stripe unconfigured, earned-only cash-out), NOT a purchase-path gate:
// a paid purchase settled whenever the buyer had a balance. This gate
// closes that hole at the settle paths themselves.
//
// THE SWITCH: CONCORD_MONEY_LIVE
//   - Default OFF. Unset, empty, "0", "true", "yes" — all OFF.
//   - The ONLY value that turns money on is the exact string "1":
//         CONCORD_MONEY_LIVE=1
//   - Do not set it in production without Ramaj's money-on ruling.
//   - Tests whose subject is settlement math may set it in test setup.
//
// Price-0 (free) listings are ALWAYS allowed, money on or off: they move
// no ledger value (clone + license scopes only) and are the safe launch
// shape. Only a positive amount is gated.
//
// This module changes NO fee figure. It exports the current divergent
// fee/rail figures as brief data (FEE_RAIL_BRIEF) for Ramaj's canonical
// ruling — see ~/workspace/conkay-build/FEE-RAIL-BRIEF.md. No ruling is
// made here; figures imported from fees.js stay single-sourced there,
// and divergent literals carry their file:line citation.

import {
  COIN_FEE_RATE,
  MARKETPLACE_FEE_RATE,
  FEES,
  FEE_SPLIT,
  MIN_WITHDRAW_COINS,
} from "./fees.js";

/**
 * Is money live? Default OFF; only CONCORD_MONEY_LIVE === "1" (exact
 * string) turns it on.
 * @param {object} [env] — defaults to process.env; injectable for tests.
 * @returns {boolean}
 */
export function moneyLive(env = process.env) {
  return env?.CONCORD_MONEY_LIVE === "1";
}

/**
 * Gate a purchase settlement by amount.
 *   - amount <= 0 (price-0 / free): always allowed.
 *   - amount > 0 while money is off: refused { ok:false, error:"money_off" }
 *     — callers must return this BEFORE writing any ledger/purchase rows.
 *   - amount > 0 while money is on: allowed.
 * Non-finite / non-numeric amounts pass this gate untouched so the
 * existing validators (validateAmount etc.) keep owning those refusals
 * with their established error shapes.
 * @param {number} amount — purchase price in Concord Coin.
 * @param {object} [env] — defaults to process.env; injectable for tests.
 * @returns {{ ok: true, moneyLive: boolean, free: boolean }
 *          | { ok: false, error: "money_off", amount: number, message: string }}
 */
export function assertPaidPurchaseAllowed(amount, env = process.env) {
  const live = moneyLive(env);
  if (!(typeof amount === "number" && Number.isFinite(amount) && amount > 0)) {
    return { ok: true, moneyLive: live, free: true };
  }
  if (!live) {
    return {
      ok: false,
      error: "money_off",
      amount,
      message:
        "Paid purchases are not live yet. Free (price-0) listings still work; " +
        "money switches on only by founder ruling (CONCORD_MONEY_LIVE=1).",
    };
  }
  return { ok: true, moneyLive: true, free: false };
}

/**
 * Fee/rail brief data: every figure currently in code, with citations,
 * and the options awaiting Ramaj's canonical ruling. DATA ONLY — nothing
 * here is applied, and no figure is changed by this module. Values that
 * live in fees.js are imported (single source); divergent figures that
 * live elsewhere are literals pinned to their citation.
 */
export const FEE_RAIL_BRIEF = Object.freeze({
  status: "awaiting_founder_ruling",
  moneyLiveSwitch: "CONCORD_MONEY_LIVE=1 (exact string; default off)",

  // ── Rail A: economy ledger rail (fees.js) ──────────────────────────
  // executeMarketplacePurchase (transfer.js) + purchaseListing
  // (marketplace-service.js) + creative purchaseArtifact (same rates
  // restated in lib/creative-marketplace-constants.js:423-430).
  economyRail: Object.freeze({
    source: "server/economy/fees.js",
    coinFeeRate: COIN_FEE_RATE, // fees.js:9 — 2% on transfer/withdrawal/royalty/emergent
    marketplaceFeeRate: MARKETPLACE_FEE_RATE, // fees.js:10 — 4%
    marketplaceTotalRate: MARKETPLACE_FEE_RATE + COIN_FEE_RATE, // 6% combined (fees.js:92)
    tokenPurchaseRate: FEES.TOKEN_PURCHASE, // fees.js:21 — 1.46%, pre-deposit-pricing legacy
    transferRate: FEES.TRANSFER,
    withdrawalRate: FEES.WITHDRAWAL,
    royaltyPayoutRate: FEES.ROYALTY_PAYOUT, // 2%
    emergentTransferRate: FEES.EMERGENT_TRANSFER,
    musicDistributionRate: FEES.musicDistribution, // 4%
    artDistributionRate: FEES.artDistribution, // 4%
    feeSplit: FEE_SPLIT, // fees.js:35-39 — 80/10/10 treasury/operating/payroll
    minWithdrawCoins: MIN_WITHDRAW_COINS, // fees.js:15 — 15 CC floor
    withdrawalHoldHours: 48, // economy/withdrawals.js:25, earned-only
    royaltyCascade: Object.freeze({
      source: "server/economy/royalty-cascade.js:30-34",
      initialRate: 0.21, // 21% gen-0, halving per generation
      halving: 2,
      floor: 0.0005, // 0.05%
      maxDepth: 50,
      maxRoyaltyPoolRate: 0.30, // royalty-cascade.js:321-322 cap
      concordRate: 0.30, // Concord-produced content
      concordPassthroughRate: 0.70,
    }),
  }),

  // ── Rail B: DTU macro rail (server.js purchaseWithRoyalties) ──────
  macroRail: Object.freeze({
    source: "server/server.js purchaseWithRoyalties (register ~50238)",
    platformFeeRate: 0.05, // server.js:50309 — flat 5%, no coin fee on top
    creatorPoolRate: 0.95, // server.js:50310
    royaltyRates: Object.freeze({
      source: "server/server.js:49652-49659 ROYALTY_RATES",
      derivative: 0.15,
      adaptation: 0.10,
      reference: 0.05,
      extension: 0.08,
      maxTotal: 0.30,
      depthDecay: 0.5, // halving per depth, walk capped depth<5 (server.js:49999)
      minRate: 0.005, // rates below 0.5% dropped (server.js:49988)
    }),
  }),

  // ── Divergences Ramaj must rule on ────────────────────────────────
  divergences: Object.freeze([
    "Marketplace take: 6% total on economy rail (4% + 2% coin, fees.js:9-10) vs flat 5% on macro rail (server.js:50309). Same purchase, different platform cut depending on entry point.",
    "Royalty formula: 21% halving to 0.05% floor, depth 50 (royalty-cascade.js:32-34) vs citation-type rates 15/10/5/8% halving by depth, depth<5, 0.5% floor (server.js:49652-49659).",
    "Royalty payout fee: 2% in fees.js ROYALTY_PAYOUT vs 0 bps in micro-cc.js FEE_RATES_BPS.ROYALTY_PAYOUT (economy/micro-cc.js:65).",
    "Token purchase fee: 1.46% legacy (fees.js:21) vs locked deposit pricing (Stripe 2.9%+30c + 10c gross-up, no coin fee on the way in; docs/COIN_MONEY_SPEC.md D1) — gross-up not yet landed in code.",
    "Cash-out hold: code enforces 48h (withdrawals.js:25) vs locked 14-day hold (docs/COIN_MONEY_SPEC.md D3).",
    "Historical figures (1.46% per leg / 5.46% marketplace / 10 CC minimum) vs code today (2% / 6% / 15 CC): docs/COIN_MONEY_SPEC.md records these as founder-locked 2026-12-10 (D0/D5/D8); this seat's memory had no confirmation on record — Ramaj to confirm the record, figures unchanged either way here.",
  ]),

  // ── Options for Ramaj (no ruling made here) ───────────────────────
  options: Object.freeze([
    Object.freeze({
      id: "A",
      name: "Economy rail canonical (6% + 21% cascade)",
      summary:
        "Retire the macro rail's 5%/citation rates; purchaseWithRoyalties settles through executeMarketplacePurchase + royalty-cascade like every other path.",
      pros: [
        "One settle path, one ledger shape, one fee figure to explain",
        "Cascade depth 50 + 0.05% floor matches the perpetual-attribution pitch",
        "Creative-marketplace constants already restate these exact rates",
      ],
      cons: [
        "Platform take rises 5% -> 6% on DTU sales; creator pool shrinks",
        "Citation-type differentiation (derivative vs reference) is lost",
        "server.js purchase path needs rewiring, not just a rate tweak",
      ],
    }),
    Object.freeze({
      id: "B",
      name: "Macro rail canonical (5% flat + citation rates)",
      summary:
        "Keep purchaseWithRoyalties math; change fees.js marketplace total to 5% and royalty-cascade to citation-type rates.",
      pros: [
        "Lower platform take is creator-friendlier marketing",
        "Citation-type rates reward derivative work over mere reference",
        "DTU purchase path (the visible one) needs no rewiring",
      ],
      cons: [
        "Breaks the COIN_MONEY_SPEC framing in fees.js (2% coin fee on every leg)",
        "Every economy-rail consumer (creative, routes, creator-economy) re-prices",
        "Depth<5 + 0.5% floor quietly ends 'perpetual' royalties",
      ],
    }),
    Object.freeze({
      id: "C",
      name: "Hybrid: 6% take, citation-type royalty rates",
      summary:
        "Economy rail fees stay; royalty-cascade adopts 15/10/5/8% by citation type with halving, keeping depth 50 / 0.05% floor.",
      pros: [
        "Keeps coin-fee spec and perpetual cascade; adds citation differentiation",
        "Only royalty-cascade changes; settle paths already converge on it",
      ],
      cons: [
        "New combined math nobody has run live; needs its own pins/proof",
        "Gen-0 derivative royalty drops 21% -> 15% for existing lineage expectations",
      ],
    }),
    Object.freeze({
      id: "D",
      name: "Restore historical figures (1.46% / 5.46% / 10 CC)",
      summary:
        "Revert fees.js to the pre-#3195 figures despite docs/COIN_MONEY_SPEC.md recording 2%/6%/15 CC as founder-locked 2026-12-10.",
      pros: [
        "Matches figures in older pitch/spec material still circulating",
        "Lower fees across every leg",
      ],
      cons: [
        "Directly contradicts the locked spec doc (D0/D5/D8) and fees.js header — only if Ramaj says that lock never happened",
        "15 CC minimum covers Connect payout cost at 2% (fees.js:12-14); 10 CC may lose money per cash-out",
        "Reopens deposit pricing: locked D1 gross-up assumes no coin fee on the way in",
      ],
    }),
  ]),
});
