// economy/policy-registry.js
// Versioned economic policy registry: the single source for every fee,
// royalty, allocation and withdrawal parameter.
//
// Rules of this module:
//  - No other module restates one of these figures as a literal; import from here
//    (fees.js re-exports the fee schedule derived from this registry).
//  - POLICY_VERSION is recorded on transactions/allocations wherever the
//    writer allows (ledger metadata.policyVersion), so any historical row
//    can be priced against the policy that governed it.
//  - A parameter change is a NEW version here, never an in-place edit of a
//    version that has settled transactions.
//  - Money stays OFF (money-gate.js); this registry prices, it does not
//    enable. Coin deposits settle at `deposit`, never at depositCandidate.

export const POLICY_VERSION = "economy-policy-2027-01-01-v3";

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

  // Marketplace: 4% flat total, same act = same charge on every rail.
  marketplace: freeze({ rate: 0.04 }),

  // Cash-out of EARNED funds only: 1% capped $25, 15-coin minimum,
  // 14-day hold.
  cashOut: freeze({
    rate: 0.01,
    feeCap: 25,
    minimum: 15,
    holdHours: 336, // 14 days
    earnedOnly: true,
  }),

  // Royalty cascade on NET proceeds (after the 4% marketplace fee).
  royalty: freeze({
    initialRate: 0.21,          // generation 0 = directly cited creator(s)
    halvingDivisor: 2,
    floorRate: 0.0005,          // 0.05% of net, never reaches zero
    maxDepth: 50,
    poolCapRate: 0.30,          // pool <= 30% of net; cap binds pro-rata
    sellerFloorRate: 0.70,      // seller retains >= 70% of net
    citationWeightSharing: true, // equal default, recorded immutable
    emergentPoolToCitedHumansRate: 1.0,
    microAccrualThreshold: 1,   // >= $1 credits balance; never expires
    payoutFeeRate: 0.02,        // charged when a royalty reaches a balance
    rounding: "integer_cents_largest_remainder_to_seller",
    refundReversal: "accrued_first_then_future_earnings",
    invalidRecipient: "escrow_pending_claim_never_concord_revenue",
  }),

  // On an emergent sale the seller share credits the emergent seller
  // account. Named here so the destination is explicit on every quote.
  emergentSellerFloor: freeze({
    destination: "seller_account",
  }),

  // Allocation applies ONLY to distributable fee profit (fee revenue −
  // processor costs − Concord-borne refunds/chargebacks − fraud-reserve
  // contribution), never to gross fees and never to creator funds.
  // Before the staged split, two shares of that profit are set aside:
  // the fraud reserve (on top of any one-off contribution already
  // declared) and money held back for tax. The stages divide the rest.
  allocation: freeze({
    basis: "distributable_fee_profit_only",
    setAside: freeze({ fraudReserve: 0.10, tax: 0.25 }),
    stages: ALLOCATION_STAGES,
  }),

  // Coin deposit: the buyer gets every coin they asked for. The card is
  // charged enough on top to leave the coins' full value plus the service
  // fee after standard card processing. Priced by depositChargeCents().
  deposit: freeze({
    processorRate: 0.029,
    processorFixedCents: 30,
    serviceFeeCents: 10,
  }),

  // An earlier deposit proposal. No settlement path may price at it.
  depositCandidate: freeze({
    status: "not_active",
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

  // Treasury operations. Reserve is Concord-owned segregated cash only;
  // burn is reconciled actuals over the window, or a labelled placeholder
  // until they exist. Disbursement above the threshold needs a receipt
  // reference, and requester != approver, both admin.
  treasury: freeze({
    burnWindowMonths: 3,
    staleBurnMonthlyCents: 70000,
    staleBurnLabel: "stale_placeholder_until_reconciled_actuals",
    disbursementReceiptThresholdCents: 100000,
    twoPersonRule: true,
    reserveBasis: "concord_owned_segregated_cash_only",
    excludedFromReserve: freeze([
      "creator_liabilities", "creator_connect_balances",
      "coin_outstanding_liability", "unsettled_processor_funds",
    ]),
  }),

  // Risk controls. Velocity limits refuse movement for review; they never
  // price anything.
  risk: freeze({
    velocity: freeze({
      withdrawal: freeze({ windowHours: 24, maxCount: 5, maxAmountCents: 500000 }),
      deposit: freeze({ windowHours: 24, maxCount: 10, maxAmountCents: 1000000 }),
    }),
    fraudReserveBasis: "contribution_from_distributable_fee_profit_only",
  }),

  // Compute/API routing:
  // org/agent routing 5%, BYOK 0%, individuals never charged for compute.
  routing: freeze({
    orgAgentRate: 0.05,
    byokRate: 0,
    individualRate: 0,
    phase: 4,
  }),

  // Commercial: Box contract cash, customer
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
 * The part of the policy a customer needs to see. Unauthenticated
 * endpoints serve this and never the registry itself, whose other slots
 * are for the server only. Add a field here deliberately.
 */
export const PUBLIC_ECONOMIC_POLICY = freeze({
  version: POLICY_VERSION,
  marketplace: ECONOMIC_POLICY.marketplace,
  cashOut: ECONOMIC_POLICY.cashOut,
  deposit: ECONOMIC_POLICY.deposit,
  royalty: freeze(Object.fromEntries([
    "initialRate", "halvingDivisor", "floorRate", "maxDepth", "poolCapRate",
    "sellerFloorRate", "microAccrualThreshold", "payoutFeeRate",
  ].map((key) => [key, ECONOMIC_POLICY.royalty[key]]))),
});

/**
 * Allocation stage for a reserve position, with hysteresis.
 * Promotion: bootstrap -> growth at 6 reserve-months, growth -> mature at
 * 12. Revert: mature drops one stage below 9 months (not at 12 — the
 * 9-month floor is the revert trigger); growth drops below its
 * 6-month entry. Without a current stage, the entry thresholds decide.
 * Reserve = Concord-owned segregated cash only (creator liabilities /
 * Connect balances / coin liability / unsettled funds are NOT reserves);
 * burn = trailing-3-month reconciled actuals. This function prices the
 * stage; treasury-ops.js computes the reserve position.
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

/**
 * What the card is charged for a coin deposit, in integer cents:
 * ceil((coins + service fee + fixed) / (1 - processor rate)). Worked in
 * thousandths so no amount is ever a cent out from floating point.
 */
export function depositChargeCents(coinCents) {
  const cents = Number(coinCents);
  if (!Number.isInteger(cents) || cents <= 0) throw new Error(`invalid_amount:${coinCents}`);
  const { processorRate, processorFixedCents, serviceFeeCents } = ECONOMIC_POLICY.deposit;
  const keptPerThousand = 1000 - Math.round(processorRate * 1000);
  return Math.ceil(((cents + serviceFeeCents + processorFixedCents) * 1000) / keptPerThousand);
}

/** Cash-out fee in integer cents: 1% of amount, capped at $25. */
export function cashOutFeeCents(amountCents) {
  const cents = Math.round(Number(amountCents));
  if (!Number.isFinite(cents) || cents < 0) throw new Error(`invalid_amount:${amountCents}`);
  const capCents = Math.round(ECONOMIC_POLICY.cashOut.feeCap * 100);
  return Math.min(capCents, Math.round(cents * ECONOMIC_POLICY.cashOut.rate));
}

/** Royalty payout fee in integer cents, on the amount being credited. */
export function royaltyPayoutFeeCents(amountCents) {
  const cents = Math.round(Number(amountCents));
  if (!Number.isFinite(cents) || cents < 0) throw new Error(`invalid_amount:${amountCents}`);
  return Math.round(cents * ECONOMIC_POLICY.royalty.payoutFeeRate);
}

/** Marketplace fee in integer cents: 4% flat total. */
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
