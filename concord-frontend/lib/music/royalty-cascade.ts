// ============================================================================
// Royalty Cascade — System Invariant
//
// Ruled 2026-12-26 (server economy/royalty-engine.js is the source of
// truth; this is its display mirror so quote = settlement): 6%
// marketplace fee, generation n = max(21%/2^n, 0.05%) of NET, pool
// cap 30% of net, seller floor 70% of net, cap binds pro-rata.
//
// Universal constraints are fair. Special terms are political.
// Concord doesn't do political.
// ============================================================================

import type { LineageEdge, RoyaltyDistribution, RoyaltyCascadeResult } from './types';

// ---- System Constants (Invariants) ----

/** Generation-0 royalty rate (directly cited creator). */
const BASE_ROYALTY_RATE = 0.21; // 21% of net

/** Rate halves at each derivative depth. */
const HALVING_FACTOR = 0.5;

/** Royalty floor rate; generations run to depth 50. */
const ROYALTY_FLOOR = 0.0005; // 0.05% of net

/** Ruled marketplace fee. */
const PLATFORM_FEE_RATE = 0.06; // 6% flat total

/** Royalty pool cap / seller floor, of net. */
const POOL_CAP_RATE = 0.30;

// ---- Cascade Computation ----

interface AncestorInfo {
  userId: string;
  userName: string;
  artifactId: string;
  artifactTitle: string;
  depth: number;
  weight?: number; // citation weight, equal default
}

/**
 * Compute the royalty cascade for a sale.
 *
 * @param salePrice - Gross sale price
 * @param sellerId - The seller (direct creator) who made the sale
 * @param lineage - Ordered lineage edges from direct parent to root ancestor
 * @param ancestorLookup - Map of artifactId -> { userId, userName, artifactTitle }
 * @returns Complete royalty distribution breakdown
 *
 * Example with real numbers:
 * - Artist A publishes a beat
 * - Producer B buys Create ($25), remixes, publishes at $10
 * - Listener C buys B's remix for $10
 *
 *   salePrice = $10
 *   lineage = [{ derivativeArtifactId: B, sourceArtifactId: A, depth: 1 }]
 *
 *   $10.00 sale
 *   -$0.60 marketplace fee (6%)
 *   $9.40 net
 *   -$1.97 to Artist A (21% of net, generation 0)
 *   =$7.43 to Producer B (remainder)
 */
export function computeRoyaltyCascade(
  salePrice: number,
  sellerId: string,
  lineage: LineageEdge[],
  ancestorLookup: Map<string, AncestorInfo>,
): RoyaltyCascadeResult {
  // Integer cents throughout, largest-remainder allocation — the same
  // arithmetic as the server engine, so this quote equals settlement
  // to the cent (Audit 1 A9; per-ancestor flooring drifted).
  const grossCents = Math.round(salePrice * 100);
  const feeCents = Math.round(grossCents * PLATFORM_FEE_RATE);
  const netCents = grossCents - feeCents;

  const rateFor = (g: number) => Math.max(BASE_ROYALTY_RATE / Math.pow(2, g), ROYALTY_FLOOR);
  interface Recipient {
    edge: LineageEdge; ancestor: AncestorInfo; generation: number;
    weight: number; rate: number; exactCents: number; amountCents: number;
  }
  const recipients: Recipient[] = [];
  const seen = new Set<string>();
  for (const edge of [...lineage].sort((a, b) => a.depth - b.depth)) {
    const generation = edge.depth - 1;
    if (generation < 0 || generation > 50) continue;
    const ancestor = ancestorLookup.get(edge.sourceArtifactId);
    if (!ancestor || (sellerId && ancestor.userId === sellerId)) continue;
    const key = `${ancestor.userId}|${edge.sourceArtifactId}|${generation}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const weight = Number(edge.weight ?? ancestor.weight ?? 1);
    recipients.push({
      edge, ancestor, generation,
      weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      rate: rateFor(generation), exactCents: 0, amountCents: 0,
    });
  }
  // Generation rate once per generation, shared by citation weight;
  // pool cap 30% of net binds pro-rata.
  const byGeneration = new Map<number, { rate: number; totalWeight: number }>();
  for (const r of recipients) {
    const gen = byGeneration.get(r.generation) ?? { rate: r.rate, totalWeight: 0 };
    gen.totalWeight += r.weight;
    byGeneration.set(r.generation, gen);
  }
  const sumRates = [...byGeneration.values()].reduce((sum, g) => sum + g.rate, 0);
  const cappedRate = Math.min(sumRates, POOL_CAP_RATE);
  const scale = sumRates > 0 ? cappedRate / sumRates : 0;
  const poolCents = Math.floor(netCents * cappedRate + 1e-9);
  for (const r of recipients) {
    const gen = byGeneration.get(r.generation)!;
    r.rate = gen.rate * scale * (r.weight / gen.totalWeight);
    r.exactCents = netCents * r.rate;
    r.amountCents = Math.floor(r.exactCents + 1e-9);
  }
  // Largest-remainder: remaining pool cents to largest fractions.
  let remainder = poolCents - recipients.reduce((sum, r) => sum + r.amountCents, 0);
  const byRemainder = [...recipients].sort((a, b) =>
    ((b.exactCents - Math.floor(b.exactCents)) - (a.exactCents - Math.floor(a.exactCents))) ||
    (a.generation - b.generation) || (b.weight - a.weight) ||
    a.ancestor.userId.localeCompare(b.ancestor.userId));
  for (const r of byRemainder) {
    if (remainder <= 0) break;
    r.amountCents += 1;
    remainder -= 1;
  }
  const distributions: RoyaltyDistribution[] = recipients
    .filter((r) => r.amountCents > 0)
    .map((r) => ({
      recipientId: r.ancestor.userId,
      recipientName: r.ancestor.userName,
      artifactId: r.ancestor.artifactId,
      artifactTitle: r.ancestor.artifactTitle,
      depth: r.edge.depth,
      rate: r.rate,
      amount: r.amountCents / 100,
    }));
  const allocatedCents = distributions.reduce((sum, d) => sum + Math.round(d.amount * 100), 0);
  return {
    grossRevenue: grossCents / 100,
    platformFee: feeCents / 100,
    platformFeeRate: PLATFORM_FEE_RATE,
    netRevenue: netCents / 100,
    distributions,
    creatorNet: (netCents - allocatedCents) / 100,
  };
}

/**
 * Build lineage chain by traversing parent references.
 * Returns ordered edges from direct parent to root ancestor.
 */
export function buildLineageChain(
  artifactId: string,
  getParent: (id: string) => { parentId: string; licenseId: string } | null,
  maxDepth: number = 10,
): LineageEdge[] {
  const edges: LineageEdge[] = [];
  let currentId = artifactId;
  let depth = 1;

  while (depth <= maxDepth) {
    const parent = getParent(currentId);
    if (!parent) break;

    edges.push({
      derivativeArtifactId: currentId,
      sourceArtifactId: parent.parentId,
      licenseId: parent.licenseId,
      depth,
    });

    currentId = parent.parentId;
    depth++;
  }

  return edges;
}

/**
 * Preview what a creator would earn if they published a derivative at a given price.
 * Used in the remix disclosure UI before publish.
 */
export function previewRoyaltyObligations(
  proposedPrice: number,
  lineage: LineageEdge[],
  ancestorLookup: Map<string, AncestorInfo>,
): {
  breakdown: RoyaltyCascadeResult;
  obligations: { name: string; title: string; rate: string; amount: string }[];
} {
  const breakdown = computeRoyaltyCascade(proposedPrice, '', lineage, ancestorLookup);

  const obligations = breakdown.distributions.map(d => ({
    name: d.recipientName,
    title: d.artifactTitle,
    rate: `${(d.rate * 100).toFixed(1)}%`,
    amount: `$${d.amount.toFixed(2)}`,
  }));

  return { breakdown, obligations };
}

// ---- Exported Constants ----

export const ROYALTY_CONSTANTS = {
  BASE_RATE: BASE_ROYALTY_RATE,
  HALVING_FACTOR,
  ROYALTY_FLOOR,
  PLATFORM_FEE_RATE,
} as const;
