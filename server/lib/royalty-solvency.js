// server/lib/royalty-solvency.js
//
// F4 — royalty-cascade solvency sim (executable form of the constitutional
// economy invariant).
//
// Ruled 2026-12-26 (royalty-engine.js): generation n = max(21%/2^n,
// 0.05%) of NET after the 6% marketplace fee, pool cap 30% of net,
// seller floor 70% of net. This sim quotes the real engine and
// proves the floor at any depth to 50.
//
// Pure, never throws, no DB.

import { calculateGenerationalRate, DEFAULT_INITIAL_RATE, MAX_CASCADE_DEPTH, ROYALTY_FLOOR } from "../economy/royalty-cascade.js";
import { quoteRoyalties } from "../economy/royalty-engine.js";
import { ECONOMIC_POLICY } from "../economy/policy-registry.js";

export const MAX_ROYALTY_RATE = ECONOMIC_POLICY.royalty.poolCapRate;
export const FEE_RATE = ECONOMIC_POLICY.marketplace.rate;

/**
 * Simulate the payout split for a sale whose content sits atop `depth` ancestors.
 * @param {object} [opts]
 * @param {number} [opts.depth]            number of ancestor generations (1..MAX_CASCADE_DEPTH)
 * @param {number} [opts.initialRate]      cascade initial rate (default DEFAULT_INITIAL_RATE)
 * @param {number} [opts.transactionAmount]
 * @returns {{depth:number, uncappedPoolRate:number, cappedPoolRate:number, capBinds:boolean, feeRate:number, sellerKeepsRate:number, sellerKeepsAmount:number, royaltyAmount:number, solvent:boolean}}
 */
export function simulateCascadeSolvency({ depth = 1, initialRate = DEFAULT_INITIAL_RATE, transactionAmount = 100 } = {}) {
  const d = Math.max(0, Math.min(Math.floor(depth), MAX_CASCADE_DEPTH));
  let uncapped = 0;
  for (let g = 0; g < d; g++) uncapped += calculateGenerationalRate(g, initialRate);
  uncapped = Math.round(uncapped * 1e6) / 1e6;
  const capped = Math.min(uncapped, MAX_ROYALTY_RATE);
  // Quote the real engine at the ruled initial rate; a custom
  // initialRate is preview-only arithmetic on the same shape.
  const quote = initialRate === DEFAULT_INITIAL_RATE
    ? quoteRoyalties({
        gross: transactionAmount, sellerId: "__sim_seller__",
        recipients: Array.from({ length: d }, (_, g) => ({
          recipientId: `__sim_${g}__`, contentId: `sim_${g}`, generation: g,
        })),
      })
    : null;
  const netRate = 1 - FEE_RATE;
  const sellerKeepsRate = quote
    ? Math.round((quote.sellerCents / quote.grossCents) * 1e6) / 1e6
    : Math.round(netRate * (1 - capped) * 1e6) / 1e6;
  return {
    depth: d,
    uncappedPoolRate: uncapped,
    cappedPoolRate: capped,
    capBinds: uncapped > MAX_ROYALTY_RATE,
    feeRate: FEE_RATE,
    sellerKeepsRate,
    sellerKeepsAmount: quote ? quote.seller
      : Math.round(transactionAmount * sellerKeepsRate * 100) / 100,
    royaltyAmount: quote ? quote.pool
      : Math.round(transactionAmount * netRate * capped * 100) / 100,
    solvent: sellerKeepsRate >= netRate * ECONOMIC_POLICY.royalty.sellerFloorRate - 1e-9,
  };
}

/**
 * Sweep depths 1..maxDepth and report the worst case + the asymptote. The
 * unit-econ summary: at no depth may the seller keep less than the floor, and
 * the cap must never be exceeded.
 * @returns {{ok:boolean, maxDepth:number, worstSellerKeepsRate:number, asymptotePoolRate:number, capEverBinds:boolean, alwaysSolvent:boolean, floorSellerKeepsRate:number}}
 */
export function royaltySolvencyReport({ maxDepth = MAX_CASCADE_DEPTH, initialRate = DEFAULT_INITIAL_RATE } = {}) {
  let worst = Infinity;
  let capEverBinds = false;
  let deepest = null;
  for (let d = 1; d <= maxDepth; d++) {
    const s = simulateCascadeSolvency({ depth: d, initialRate });
    if (s.sellerKeepsRate < worst) worst = s.sellerKeepsRate;
    if (s.capBinds) capEverBinds = true;
    deepest = s;
  }
  // Contractual seller floor: 70% of net (94% of gross) = 65.8% of gross.
  const floorSellerKeepsRate = Math.round(
    (1 - FEE_RATE) * ECONOMIC_POLICY.royalty.sellerFloorRate * 1e6) / 1e6;
  return {
    ok: true,
    maxDepth,
    worstSellerKeepsRate: worst === Infinity ? null : worst,
    asymptotePoolRate: deepest ? deepest.cappedPoolRate : 0,
    capEverBinds,
    alwaysSolvent: worst >= floorSellerKeepsRate,
    floorSellerKeepsRate,
  };
}

export default royaltySolvencyReport;
