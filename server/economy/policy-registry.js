// economy/policy-registry.js
// Versioned economic policy registry — the SINGLE source for every ruled
// fee / royalty / allocation / withdrawal / deposit / no-P2P / routing
// parameter (owner rulings 2026-12-26; governing doc
// economics-distribution-week-20261226/16-FINAL-ECONOMIC-DOCUMENT.md §3 +
// amendments A–K, parameters 15-PARAMETER-SPEC.md).
//
// Rules of this module:
//  - No other module restates a ruled figure as a literal; import from here
//    (fees.js re-exports the fee schedule derived from this registry).
//  - POLICY_VERSION is recorded on transactions/allocations wherever the
//    writer allows (ledger metadata.policyVersion), so any historical row
//    can be priced against the policy that governed it.
//  - A parameter change is a NEW version here, never an in-place edit of a
//    version that has settled transactions.
//  - Money stays OFF (money-gate.js); this registry prices, it does not
//    enable. The deposit figure is a CANDIDATE slot only — not approved,
//    never settled at (counsel classification + modeling still owed).

export const POLICY_VERSION = "economy-policy-2026-12-26-v1";

const freeze = (o) => Object.freeze(o);

export const ALLOCATION_STAGES = freeze([
  freeze({
    id: "bootstrap",
    treasury: 0.50, operating: 0.25, payroll: 0.25,
    enterAtReserveMonths: 0,
  }),
  freeze({
    id: "growth",
    treasury: 0.35, operating: 0.325, payroll: 0.325,
    enterAtReserveMonths: 6,
  }),
  freeze({
    id: "mature",
    treasury: 0.20, operating: 0.40, payroll: 0.40,
    enterAtReserveMonths: 12,
    // Hysteresis: once mature, revert one stage only below 9 months.
    revertBelowReserveMonths: 9,
  }),
]);

export const ECONOMIC_POLICY = freeze({
  version: POLICY_VERSION,
  ruledAt: "2026-12-26",
  governing: "16-FINAL-ECONOMIC-DOCUMENT.md §3 + amendments A-K; 15-PARAMETER-SPEC.md",

  // Marketplace: 6% flat total, same act = same charge on every rail.
  marketplace: freeze({ rate: 0.06 }),

  // Cash-out of EARNED funds only: 1% capped $25, $5 minimum, 48h hold.
  cashOut: freeze({
    rate: 0.01,
    feeCap: 25,
    minimum: 5,
    holdHours: 48,
    earnedOnly: true,
  }),

  // Royalty cascade on NET proceeds (after the 6% marketplace fee).
  royalty: freeze({
    initialRate: 0.21,          // generation 0 = directly cited creator(s)
    halvingDivisor: 2,
    floorRate: 0.0005,          // 0.05% of net, never reaches zero
    maxDepth: 50,
    poolCapRate: 0.30,          // pool <= 30% of net; cap binds pro-rata
    sellerFloorRate: 0.70,      // seller retains >= 70% of net
    citationWeightSharing: true, // equal default, recorded immutable
    emergentPoolToCitedHumansRate: 1.0, // Concord keeps only the 6%
    microAccrualThreshold: 1,   // >= $1 credits balance; never expires
    payoutFeeRate: 0,
    rounding: "integer_cents_largest_remainder_to_seller",
    refundReversal: "accrued_first_then_future_earnings",
    invalidRecipient: "escrow_pending_claim_never_concord_revenue",
  }),

  // Emergent seller floor — EXPLICIT POLICY SLOT, PENDING RULING
  // (Phase 2b). On an emergent/Concord-produced sale the royalty pool
  // is 100% cited humans and Concord keeps only the 6% marketplace
  // fee; the seller floor (70% of net when the pool cap binds, more
  // when it does not) currently credits the emergent seller account
  // (ent_*/__* creator). Whether that floor is Concord revenue, a
  // commons account, or expands the cited-human pool is the owner's
  // ruling, still owed. Behaviour is UNCHANGED until he rules: the
  // canonical engine stamps this slot on emergent quotes/settlements
  // so the destination is named, never implicit.
  emergentSellerFloor: freeze({
    status: "pending_ruling",
    destination: "seller_account_current_behaviour",
    options: freeze([
      "concord_revenue",
      "commons_account",
      "expand_cited_human_pool",
      "seller_account_current_behaviour",
    ]),
    decisionOwedFrom: "owner",
  }),

  // Allocation applies ONLY to distributable fee profit (fee revenue −
  // processor costs − Concord-borne refunds/chargebacks − fraud-reserve
  // contribution), never to gross fees and never to creator funds.
  allocation: freeze({
    basis: "distributable_fee_profit_only",
    stages: ALLOCATION_STAGES,
  }),

  // Deposit fee: CANDIDATE ONLY. Not an approved parameter; no settlement
  // path may price at it. The legacy 1.46% token-purchase rate stays in
  // fees.js labelled legacy until counsel classification + card/debit/ACH/
  // refund/chargeback modeling lands and the owner rules.
  depositCandidate: freeze({
    status: "candidate_not_approved",
    rate: 0.035,
    fixedFee: 0.30,
    settleAtCandidate: false,
  }),

  // No peer-to-peer transfers at launch, enforced at the backend service
  // layer (transfer.js classifyTransfer / executeTransfer), not UI hiding.
  noP2P: freeze({
    enabled: false,
    permittedCirculation: freeze([
      "marketplace_service_settlement",
      "royalty_allocation",
      "typed_tips_for_work",
      "refunds_clawbacks",
      "earned_cash_out",
    ]),
  }),

  // Treasury operations (Phase 3-1). Reserve = Concord-owned segregated
  // cash only; burn = trailing-3-month reconciled actuals. The $700/mo
  // figure is a STALE placeholder, labelled as such wherever used, until
  // reconciled actuals replace it. Disbursement above the approval
  // threshold requires a receipt reference; every disbursement is
  // two-person (requester != approver, both admin).
  treasury: freeze({
    burnWindowMonths: 3,
    staleBurnMonthlyCents: 70000,
    staleBurnLabel: "stale_placeholder_700_until_reconciled_actuals",
    disbursementReceiptThresholdCents: 100000,
    twoPersonRule: true,
    reserveBasis: "concord_owned_segregated_cash_only",
    excludedFromReserve: freeze([
      "creator_liabilities", "creator_connect_balances",
      "coin_outstanding_liability", "unsettled_processor_funds",
    ]),
  }),

  // Risk controls (Phase 3-2). Velocity limits are operational defaults
  // (not founder-ruled economics): they refuse movement for review, they
  // never price anything. Deposit stays the candidate slot above.
  risk: freeze({
    status: "operational_defaults_not_ruled_economics",
    velocity: freeze({
      withdrawal: freeze({ windowHours: 24, maxCount: 5, maxAmountCents: 500000 }),
      deposit: freeze({ windowHours: 24, maxCount: 10, maxAmountCents: 1000000 }),
    }),
    fraudReserveBasis: "contribution_from_distributable_fee_profit_only",
  }),

  // Compute/API routing (Phase 4 build; policy slot recorded now):
  // org/agent routing 5%, BYOK 0%, individuals never charged for compute.
  routing: freeze({
    orgAgentRate: 0.05,
    byokRate: 0,
    individualRate: 0,
    phase: 4,
  }),

  // Commercial (Phase 4, doc 16 §2.2/§I): Box contract cash, customer
  // owns hardware + data. No Concord subscription for individuals or
  // the business OS — maintenance is an optional scoped service
  // agreement, custom development quoted separately.
  commercial: freeze({
    box: freeze({
      installCents: 50000,
      personalizedNodeCents: 100000,
      hardwareOwner: "customer",
      hardwareInTotal: false, // excluded/pass-through, named on quote
      appointmentCents: 50000,
      appointmentMaxMinutes: 240,
      maintenanceMonthlyCents: 20000,
      maintenanceIncludedMinutesPerMonth: 120,
      maintenanceBankCapMinutes: 240,
      maintenanceMaxActiveRequests: 2,
      milestoneSplit: freeze([0.5, 0.5]),
      warrantyDays: 90,
      warrantyScope: "defects_only",
      concordSubscription: false,
    }),
    enterprise: freeze({
      segments: freeze(["department", "enterprise", "school"]),
      tiers: freeze(["local_first", "hybrid", "private_compute"]),
      concordSubscription: false,
    }),
  }),
});

/**
 * Allocation stage for a reserve position, with hysteresis.
 * Promotion: bootstrap -> growth at 6 reserve-months, growth -> mature at
 * 12. Revert: mature drops one stage below 9 months (not at 12 — the
 * 9-month floor is the ruled revert trigger); growth drops below its
 * 6-month entry. Without a current stage, the entry thresholds decide.
 * Reserve = Concord-owned segregated cash only (creator liabilities /
 * Connect balances / coin liability / unsettled funds are NOT reserves);
 * burn = trailing-3-month reconciled actuals. This function prices the
 * stage; Phase 3 computes the reserve position itself.
 */
export function allocationStageForReserveMonths(reserveMonths, currentStageId = null) {
  const months = Number(reserveMonths);
  if (!Number.isFinite(months) || months < 0) {
    throw new Error(`invalid_reserve_months:${reserveMonths}`);
  }
  const [bootstrap, growth, mature] = ALLOCATION_STAGES;
  if (currentStageId === "mature") {
    if (months >= mature.revertBelowReserveMonths) return mature;
    return months >= growth.enterAtReserveMonths ? growth : bootstrap;
  }
  if (months >= mature.enterAtReserveMonths) return mature;
  if (months >= growth.enterAtReserveMonths) return growth;
  return bootstrap;
}

/** Generation-n royalty rate against net proceeds: max(21%/2^n, 0.05%). */
export function royaltyRateForGeneration(generation) {
  const n = Number(generation);
  if (!Number.isInteger(n) || n < 0) return 0;
  if (n > ECONOMIC_POLICY.royalty.maxDepth) return 0;
  return Math.max(
    ECONOMIC_POLICY.royalty.initialRate / Math.pow(ECONOMIC_POLICY.royalty.halvingDivisor, n),
    ECONOMIC_POLICY.royalty.floorRate,
  );
}

/** Cash-out fee in integer cents: 1% of amount, capped at $25. */
export function cashOutFeeCents(amountCents) {
  const cents = Math.round(Number(amountCents));
  if (!Number.isFinite(cents) || cents < 0) throw new Error(`invalid_amount:${amountCents}`);
  const capCents = Math.round(ECONOMIC_POLICY.cashOut.feeCap * 100);
  return Math.min(capCents, Math.round(cents * ECONOMIC_POLICY.cashOut.rate));
}

/** Marketplace fee in integer cents: 6% flat total. */
export function marketplaceFeeCents(grossCents) {
  const cents = Math.round(Number(grossCents));
  if (!Number.isFinite(cents) || cents < 0) throw new Error(`invalid_amount:${grossCents}`);
  return Math.round(cents * ECONOMIC_POLICY.marketplace.rate);
}

/** Marketplace sale quote — the amounts every rail must settle at. */
export function quoteMarketplaceSale(gross) {
  const grossCents = Math.round(Number(gross) * 100);
  if (!Number.isFinite(grossCents) || grossCents < 0) {
    throw new Error(`invalid_amount:${gross}`);
  }
  const feeCents = marketplaceFeeCents(grossCents);
  return {
    gross: grossCents / 100,
    fee: feeCents / 100,
    net: (grossCents - feeCents) / 100,
    rate: ECONOMIC_POLICY.marketplace.rate,
    policyVersion: POLICY_VERSION,
  };
}

/** Stamp helper: metadata fragment every writer merges into ledger rows. */
export function policyStamp() {
  return { policyVersion: POLICY_VERSION };
}
