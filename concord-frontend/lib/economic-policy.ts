/**
 * Display mirror of server/economy/policy-registry.js (policy
 * economy-policy-2027-01-01-v3). The server registry
 * is the single source and settlement truth; these constants exist so
 * frontend quotes equal settlement before/without a server payload.
 * Pinned against the registry by
 * server/tests/economy/phase2a-audit1-repass.test.js (stray-rate grep).
 * A parameter change is a new policy version on the server first.
 */
export const ECONOMIC_POLICY_MIRROR = {
  policyVersion: 'economy-policy-2027-01-01-v3',
  marketplaceRate: 0.04, // 4% flat total, every rail; creator keeps 96%
  creatorShareRate: 0.96,
  transferRate: 0, // typed circulation 0%; plain P2P disabled at launch
  royaltyRate: 0.02, // coin fee, taken when a royalty is credited
  cashOutRate: 0.02, // 2% of earned cash-out…
  cashOutFeeCap: 25, // …capped at $25
  minWithdrawCoins: 15, // 15-coin external withdrawal minimum
  holdHours: 336, // 14 days
  // Royalty cascade on NET proceeds (after the 4% marketplace fee):
  // generation 0 = 21% of net, halving per generation, 0.05% floor,
  // pool capped at 30% of net, seller keeps at least 70% of net.
  royalty: {
    initialRate: 0.21,
    halvingDivisor: 2,
    floorRate: 0.0005,
    maxDepth: 50,
    poolCapRate: 0.3,
    sellerFloorRate: 0.7,
  },
} as const;

/**
 * Marketplace sale quote in integer cents — the same math settlement
 * uses server-side (policy-registry marketplaceFeeCents): fee rounds
 * to the nearest cent, net is the exact remainder, so a quoted net
 * always equals the settled net before royalties. Quote surfaces
 * compute from this, never from a restated percentage.
 */
export function marketplaceQuoteCents(price: number): { grossCents: number; feeCents: number; netCents: number } {
  const grossCents = Math.round(price * 100);
  const feeCents = Math.round(grossCents * ECONOMIC_POLICY_MIRROR.marketplaceRate);
  return { grossCents, feeCents, netCents: grossCents - feeCents };
}
