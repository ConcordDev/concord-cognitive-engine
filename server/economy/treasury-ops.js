// economy/treasury-ops.js
// Phase 3-1 — treasury / reserve / allocation / disbursement (operable).
// Governing: doc 16 §3 + amendments E/G, 15-PARAMETER-SPEC reserve spec.
//
// Invariants:
//  - Reserve = Concord-owned segregated cash ONLY. Creator liabilities,
//    creator Connect balances, coin outstanding liability and unsettled
//    processor funds are named exclusions, never counted.
//  - Burn = trailing-3-month average of RECONCILED actual outflows.
//    Until 3 reconciled months exist the $700/mo figure is used and
//    labelled stale everywhere it surfaces — never presented as actual.
//  - Allocation applies only to distributable fee profit (fees −
//    processor costs − Concord-borne refunds/chargebacks − fraud-reserve
//    contribution), staged by reserve months with hysteresis from the
//    policy registry, idempotent + bounded (fee-split.js, 2a A2).
//  - Disbursement: admin request + distinct admin approval (two-person),
//    receipt reference required above the policy threshold, execution
//    money-gated (money OFF refuses), bounded by the source account
//    balance, every step in the immutable treasury audit log.
//  - Money OFF: nothing here enables payments. Allocation moves only
//    internal Concord accounts and is bounded by fees actually held.

import { randomUUID } from "crypto";
import { recordTransactionBatch, generateTxId, notReversedPredicate } from "./ledger.js";
import { getBalance, CREDIT_ROW_PREDICATE } from "./balances.js";
import { distributeFee, ensureFeeDistributionPeriodColumns } from "./fee-split.js";
import { moneyLive } from "./money-gate.js";
import {
  TREASURY_ACCOUNT_ID, OPERATING_ACCOUNT_ID, PAYROLL_ACCOUNT_ID, PLATFORM_ACCOUNT_ID,
} from "./fees.js";
import {
  ECONOMIC_POLICY, POLICY_VERSION, allocationStageForReserveMonths,
} from "./policy-registry.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const isAdmin = (actor) => Boolean(actor && actor.id && actor.role === "admin");
const DISBURSEMENT_SOURCES = new Set([TREASURY_ACCOUNT_ID, OPERATING_ACCOUNT_ID, PAYROLL_ACCOUNT_ID]);

export function ensureTreasuryOpsTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS treasury_burn_actuals (
      id TEXT PRIMARY KEY, month TEXT NOT NULL,
      outflow_cents INTEGER NOT NULL CHECK(outflow_cents >= 0),
      reconciled INTEGER NOT NULL DEFAULT 0, source TEXT, recorded_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS treasury_reserve_snapshots (
      id TEXT PRIMARY KEY, ref_id TEXT UNIQUE, as_of TEXT,
      segregated_cash_cents INTEGER NOT NULL, excluded_json TEXT NOT NULL DEFAULT '{}',
      burn_monthly_cents INTEGER NOT NULL, burn_basis TEXT NOT NULL,
      reserve_months REAL, stage_id TEXT NOT NULL, policy_version TEXT NOT NULL,
      recorded_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS treasury_disbursements (
      id TEXT PRIMARY KEY, ref_id TEXT UNIQUE NOT NULL, from_account TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), purpose TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested'
        CHECK(status IN ('requested','approved','executed','rejected')),
      approved_by TEXT, approved_at TEXT, receipt_ref TEXT, ledger_tx_id TEXT,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS treasury_audit_log (
      id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
      action TEXT NOT NULL, actor TEXT, details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TRIGGER IF NOT EXISTS trg_treasury_audit_immutable_update
      BEFORE UPDATE ON treasury_audit_log
      BEGIN SELECT RAISE(ABORT, 'treasury_audit_log is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_treasury_audit_immutable_delete
      BEFORE DELETE ON treasury_audit_log
      BEGIN SELECT RAISE(ABORT, 'treasury_audit_log is immutable'); END;
  `);
}

export function treasuryAudit(db, { entity, entityId, action, actor = null, details = {} }) {
  ensureTreasuryOpsTables(db);
  db.prepare(`INSERT INTO treasury_audit_log (id, entity, entity_id, action, actor, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(uid("tal"), entity, entityId, action, actor, JSON.stringify(details), nowISO());
}

export function treasuryAuditTrail(db, { entity = null, entityId = null, limit = 200 } = {}) {
  ensureTreasuryOpsTables(db);
  const where = [], params = [];
  if (entity) { where.push("entity = ?"); params.push(entity); }
  if (entityId) { where.push("entity_id = ?"); params.push(entityId); }
  const rows = db.prepare(`SELECT * FROM treasury_audit_log
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY created_at ASC, rowid ASC LIMIT ?`).all(...params, limit);
  return rows.map((r) => ({ ...r, details: safeParse(r.details_json) }));
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

/** Record one month of actual operating outflow (admin; append-only,
 *  latest row per month wins, history preserved). */
export function recordBurnActual(db, { actor, month, outflowCents, reconciled = false, source = null } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  // D5: a burn actual is a COMPLETED month: valid calendar month,
  // strictly in the past. Future and partial current months are not
  // actuals and can never be recorded as reconciled (or at all).
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(String(month || ""));
  if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) {
    return { ok: false, error: "invalid_month" };
  }
  const currentMonth = new Date().toISOString().slice(0, 7);
  if (month >= currentMonth) return { ok: false, error: "month_not_completed", month, currentMonth };
  if (!Number.isInteger(outflowCents) || outflowCents < 0) return { ok: false, error: "invalid_outflow_cents" };
  ensureTreasuryOpsTables(db);
  const id = uid("burn");
  db.prepare(`INSERT INTO treasury_burn_actuals (id, month, outflow_cents, reconciled, source, recorded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, month, outflowCents, reconciled ? 1 : 0, source, actor.id, nowISO());
  treasuryAudit(db, { entity: "burn_actual", entityId: id, action: "recorded", actor: actor.id, details: { month, outflowCents, reconciled: !!reconciled, source } });
  return { ok: true, id };
}

/** Trailing-3-month reconciled burn; stale $700 labelled until then.
 *  D5: the window is the 3 consecutive completed months immediately
 *  preceding asOf's month (or the current month when asOf is omitted,
 *  so a partial current month never counts). Each window month's
 *  LATEST row must be reconciled — a later unreconciled correction
 *  breaks the window instead of being ignored. Future/non-consecutive
 *  months never form a trailing window. */
export function computeBurn(db, { asOf = null } = {}) {
  ensureTreasuryOpsTables(db);
  const windowMonths = ECONOMIC_POLICY.treasury.burnWindowMonths;
  const asOfMonth = asOf ? String(asOf).slice(0, 7) : new Date().toISOString().slice(0, 7);
  const [y, m] = asOfMonth.split("-").map(Number);
  const window = [];
  for (let i = windowMonths; i >= 1; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    window.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const latest = new Map();
  for (const month of window) {
    const row = db.prepare(`SELECT outflow_cents, reconciled FROM treasury_burn_actuals
      WHERE month = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(month);
    if (row) latest.set(month, row);
  }
  const reconciledWindow = window.filter((month) => latest.get(month)?.reconciled === 1);
  if (reconciledWindow.length < windowMonths) {
    return {
      burnMonthlyCents: ECONOMIC_POLICY.treasury.staleBurnMonthlyCents,
      stale: true,
      basis: ECONOMIC_POLICY.treasury.staleBurnLabel,
      reconciledMonths: reconciledWindow.length,
      windowMonths,
      window,
      missingOrUnreconciledMonths: window.filter((month) => !reconciledWindow.includes(month)),
    };
  }
  const months = window.map((month) => ({ month, outflowCents: latest.get(month).outflow_cents }));
  const total = months.reduce((sum, r) => sum + r.outflowCents, 0);
  return {
    burnMonthlyCents: Math.round(total / windowMonths),
    stale: false,
    basis: `trailing_${windowMonths}mo_reconciled_actuals`,
    reconciledMonths: months.length,
    windowMonths,
    months,
  };
}

/**
 * Reserve position. Only segregatedCashCents counts; excluded buckets
 * are echoed back named so a reader can see they were NOT counted.
 */
export function reservePosition(db, { segregatedCashCents, excluded = {}, currentStageId = null, asOf = null, actor = null, recordSnapshotRefId = null } = {}) {
  if (!Number.isInteger(segregatedCashCents) || segregatedCashCents < 0) {
    return { ok: false, error: "invalid_segregated_cash_cents" };
  }
  const burn = computeBurn(db, { asOf });
  const reserveMonths = burn.burnMonthlyCents > 0 ? segregatedCashCents / burn.burnMonthlyCents : 0;
  const stage = allocationStageForReserveMonths(reserveMonths, currentStageId);
  const position = {
    ok: true,
    reserveCents: segregatedCashCents,
    reserveBasis: ECONOMIC_POLICY.treasury.reserveBasis,
    excluded: {
      creatorLiabilitiesCents: excluded.creatorLiabilitiesCents ?? null,
      connectBalancesCents: excluded.connectBalancesCents ?? null,
      coinLiabilityCents: excluded.coinLiabilityCents ?? null,
      unsettledCents: excluded.unsettledCents ?? null,
      note: "excluded buckets are never reserves and were not counted",
    },
    burn,
    reserveMonths: Math.round(reserveMonths * 10000) / 10000,
    stage: { id: stage.id, treasury: stage.treasury, operating: stage.operating, payroll: stage.payroll },
    policyVersion: POLICY_VERSION,
  };
  if (recordSnapshotRefId) {
    if (!isAdmin(actor)) return { ok: false, error: "admin_required_to_record_snapshot" };
    ensureTreasuryOpsTables(db);
    const prior = db.prepare("SELECT * FROM treasury_reserve_snapshots WHERE ref_id = ?").get(recordSnapshotRefId);
    if (prior && (prior.segregated_cash_cents !== segregatedCashCents
      || (prior.as_of || null) !== (asOf || null)
      || prior.excluded_json !== JSON.stringify(position.excluded))) {
      // D8: idempotent replay must carry the same parameters.
      return { ok: false, error: "idempotent_param_mismatch", snapshotId: prior.id };
    }
    if (!prior) {
      const id = uid("rsv");
      db.prepare(`INSERT INTO treasury_reserve_snapshots
        (id, ref_id, as_of, segregated_cash_cents, excluded_json, burn_monthly_cents, burn_basis, reserve_months, stage_id, policy_version, recorded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, recordSnapshotRefId, asOf, segregatedCashCents, JSON.stringify(position.excluded),
          burn.burnMonthlyCents, burn.basis, position.reserveMonths, stage.id, POLICY_VERSION, actor.id, nowISO());
      treasuryAudit(db, { entity: "reserve_snapshot", entityId: id, action: "recorded", actor: actor.id, details: { segregatedCashCents, stage: stage.id, reserveMonths: position.reserveMonths } });
      position.snapshotId = id;
    } else {
      // Replay returns the STORED snapshot position, not a recomputation
      // under today's burn.
      position.snapshotId = prior.id;
      position.idempotent = true;
      position.reserveMonths = prior.reserve_months;
      position.burn = { ...position.burn, burnMonthlyCents: prior.burn_monthly_cents, basis: prior.burn_basis, stale: /stale/.test(prior.burn_basis) };
      const storedStage = ECONOMIC_POLICY.allocation.stages.find((st) => st.id === prior.stage_id);
      if (storedStage) position.stage = { id: storedStage.id, treasury: storedStage.treasury, operating: storedStage.operating, payroll: storedStage.payroll };
    }
  }
  return position;
}

/**
 * Distributable fee profit for a period: gross FEE revenue collected to
 * __PLATFORM__ (ledger-derived) minus declared processor costs,
 * Concord-borne refunds/chargebacks and fraud-reserve contribution.
 * Cost inputs are explicit declarations (processor reports), never
 * invented; negative distributable is reported honestly, allocatable 0.
 */
export function distributableFeeProfit(db, {
  from = null, to = null, processorCostsCents = 0,
  concordBorneRefundsCents = 0, concordBorneChargebacksCents = 0,
  fraudReserveContributionCents = 0,
} = {}) {
  for (const [k, v] of Object.entries({ processorCostsCents, concordBorneRefundsCents, concordBorneChargebacksCents, fraudReserveContributionCents })) {
    if (!Number.isInteger(v) || v < 0) return { ok: false, error: `invalid_${k}` };
  }
  // D1: gross is NET fees actually credited to the platform —
  // credit-row predicate (debit halves never credited the platform),
  // reversed originals excluded via status history, and compensating
  // REVERSAL legs netted when no history row marks the original
  // (legacy/other writers). Allocation can therefore never pay out
  // reversed or never-credited money.
  const notReversed = notReversedPredicate(db, "l");
  const where = ["l.type = 'FEE'", "l.to_user_id = ?", "l.status = 'complete'", CREDIT_ROW_PREDICATE];
  if (notReversed) where.push(notReversed);
  const params = [PLATFORM_ACCOUNT_ID];
  if (from) { where.push("l.created_at >= ?"); params.push(from); }
  if (to) { where.push("l.created_at < ?"); params.push(to); }
  const row = db.prepare(`SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger l WHERE ${where.join(" AND ")}`).get(...params);
  const compWhere = [
    "c.type = 'REVERSAL'", "c.status = 'complete'",
    "json_valid(c.metadata_json)", "json_extract(c.metadata_json, '$.role') IS 'reversal'",
    "o.type = 'FEE'", "(c.from_user_id = ? OR c.to_user_id = ?)",
  ];
  const compNotReversed = notReversedPredicate(db, "o");
  if (compNotReversed) compWhere.push(compNotReversed);
  const compParams = [PLATFORM_ACCOUNT_ID, PLATFORM_ACCOUNT_ID, PLATFORM_ACCOUNT_ID, PLATFORM_ACCOUNT_ID];
  if (from) { compWhere.push("c.created_at >= ?"); compParams.push(from); }
  if (to) { compWhere.push("c.created_at < ?"); compParams.push(to); }
  const comp = db.prepare(`SELECT COALESCE(SUM(CASE
      WHEN c.from_user_id = ? THEN -CAST(ROUND(c.amount * 100) AS INTEGER)
      WHEN c.to_user_id = ? THEN CAST(ROUND(c.net * 100) AS INTEGER) ELSE 0 END), 0) AS cents
    FROM economy_ledger c
    JOIN economy_ledger o ON o.id = json_extract(c.metadata_json, '$.originalTxId')
    WHERE ${compWhere.join(" AND ")}`).get(...compParams);
  const grossFeeCents = (row?.cents || 0) + (comp?.cents || 0);
  const distributableCents = grossFeeCents - processorCostsCents
    - concordBorneRefundsCents - concordBorneChargebacksCents - fraudReserveContributionCents;
  return {
    ok: true,
    grossFeeCents,
    processorCostsCents, concordBorneRefundsCents,
    concordBorneChargebacksCents, fraudReserveContributionCents,
    distributableCents,
    allocatableCents: Math.max(0, distributableCents),
    basis: "net_fees_credited_minus_processor_minus_concord_borne_refunds_chargebacks_minus_fraud_reserve_contribution",
    policyVersion: POLICY_VERSION,
  };
}

/** Allocate distributable profit at the reserve stage. Idempotent by
 *  sourceTxId and bounded by the platform balance (fee-split A2).
 *  R1 (Phase 3 Audit 2): cumulative allocation for a period is capped
 *  at that period's distributable — allocations record their period
 *  (fee_distributions period_from/period_to, migration 572), a new
 *  source id for the same period allocates only the unallocated
 *  remainder or refuses, and an overlapping-but-different period
 *  refuses rather than double-counting the overlap. Bounded-by-balance
 *  alone let a second June allocation drain July's profit cash.
 *  S1 (Phase 3 Audit 3): a legacy untagged allocation (pre-R1, no
 *  recorded period/inputs) cannot be attributed to any bounded
 *  period, so a new bounded allocation fails closed while one exists
 *  — it could already have allocated that period's profit. The
 *  all-time path counts legacy rows toward its cap and stays open.
 *  S3: replay already/cumulative report the whole period's recorded
 *  allocations, not just the replayed row. */
export function allocateDistributable(db, { actor, sourceTxId, segregatedCashCents = 0, currentStageId = null, asOf = null, ...profitInputs } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  if (!sourceTxId) return { ok: false, error: "missing_source_tx_id" };
  const period = { from: profitInputs.from ?? null, to: profitInputs.to ?? null };
  if ((period.from !== null && typeof period.from !== "string")
    || (period.to !== null && typeof period.to !== "string")
    || (period.from && period.to && period.from >= period.to)) {
    return { ok: false, error: "invalid_allocation_period", period };
  }
  const profit = distributableFeeProfit(db, profitInputs);
  if (!profit.ok) return profit;
  const canonicalInputs = {
    from: period.from, to: period.to,
    processorCostsCents: profitInputs.processorCostsCents ?? 0,
    concordBorneRefundsCents: profitInputs.concordBorneRefundsCents ?? 0,
    concordBorneChargebacksCents: profitInputs.concordBorneChargebacksCents ?? 0,
    fraudReserveContributionCents: profitInputs.fraudReserveContributionCents ?? 0,
  };
  // Cap check + distribution + audit in one transaction so two
  // allocations for the same period cannot both pass the cap.
  return db.transaction(() => {
    const hasPeriodColumns = ensureFeeDistributionPeriodColumns(db);
    let priorAlloc = null;
    let allocations = [];
    try {
      allocations = db.prepare("SELECT * FROM fee_distributions").all();
      priorAlloc = allocations.find((a) => a.source_tx_id === sourceTxId) || null;
    } catch { /* fee_distributions absent on minimal builds */ }
    const position = reservePosition(db, { segregatedCashCents, currentStageId, asOf });
    if (!position.ok) return position;
    // Amount this call distributes: a replay distributes its recorded
    // amount (idempotent no-op in fee-split); a new allocation
    // distributes only the period's unallocated remainder (below).
    let amountCents = null;
    let alreadyAllocatedCents = 0;
    let cumulativeAllocatedCents = null;
    // Tagged = period/inputs recorded by R1 allocateDistributable.
    // Anything else (null or malformed profit_inputs_json) is a legacy
    // untagged row whose period was never recorded.
    const isTagged = (a) => {
      if (!hasPeriodColumns || !a.profit_inputs_json) return false;
      const parsed = safeParse(a.profit_inputs_json);
      return Boolean(parsed) && typeof parsed === "object"
        && ("from" in parsed || "to" in parsed);
    };
    const periodOf = (a) => ({
      from: hasPeriodColumns ? (a.period_from ?? null) : null,
      to: hasPeriodColumns ? (a.period_to ?? null) : null,
    });
    const centsOf = (a) => Math.round(a.total_fee * 100);
    if (priorAlloc) {
      // D8/R1: replay must carry the same profit inputs (period
      // included); a recorded remainder allocation replays as itself,
      // never re-allocates the full period distributable.
      const recordedInputs = hasPeriodColumns && priorAlloc.profit_inputs_json
        ? safeParse(priorAlloc.profit_inputs_json, null) : null;
      const mismatch = recordedInputs
        ? JSON.stringify(recordedInputs) !== JSON.stringify(canonicalInputs)
        : Math.round(priorAlloc.total_fee * 100) !== profit.allocatableCents;
      if (mismatch) {
        return { ok: false, error: "idempotent_param_mismatch", sourceTxId, profit, period };
      }
      amountCents = centsOf(priorAlloc);
      // S3: already/cumulative describe the whole period as recorded
      // now (this row plus same-period allocations recorded before or
      // after it; legacy rows count toward all-time), so replaying
      // the first $60 after a $40 remainder reports already $40 /
      // cumulative $100, not 0 / $60.
      const seen = new Set();
      cumulativeAllocatedCents = 0;
      for (const a of allocations) {
        const p = periodOf(a);
        const samePeriod = p.from === period.from && p.to === period.to;
        const legacyAllTime = period.from === null && period.to === null && !isTagged(a);
        if (a !== priorAlloc && !samePeriod && !legacyAllTime) continue;
        const key = a.id ?? a.source_tx_id;
        if (seen.has(key)) continue;
        seen.add(key);
        cumulativeAllocatedCents += centsOf(a);
      }
      alreadyAllocatedCents = cumulativeAllocatedCents - amountCents;
    } else {
      // S1: fail closed — while any legacy untagged allocation
      // exists, a bounded period's cap cannot be proven (the legacy
      // row may already have allocated that period's profit, and a
      // second allocation would drain a later period's cash). The
      // all-time path counts legacy rows and remains the route.
      const legacy = allocations.filter((a) => !isTagged(a));
      if ((period.from !== null || period.to !== null) && legacy.length > 0) {
        return {
          ok: false, error: "allocation_legacy_untagged_allocations_exist",
          period,
          legacyUntaggedAllocationCount: legacy.length,
          legacyUntaggedAllocatedCents: legacy.reduce((sum, a) => sum + centsOf(a), 0),
          detail: "Legacy untagged allocations have no recorded period, so a bounded allocation cannot prove its cap; allocate all-time, which counts them.",
          profit, policyVersion: POLICY_VERSION,
        };
      }
      const tagged = allocations.filter(isTagged);
      const overlaps = (a) => {
        const aFrom = a.period_from ?? null, aTo = a.period_to ?? null;
        if (aFrom === period.from && aTo === period.to) return false;
        return (period.from === null || aTo === null || period.from < aTo)
          && (aFrom === null || period.to === null || aFrom < period.to);
      };
      const overlapping = tagged.find(overlaps);
      if (overlapping) {
        return {
          ok: false, error: "allocation_period_overlaps_prior_allocation",
          period, priorSourceTxId: overlapping.source_tx_id,
          priorPeriod: { from: overlapping.period_from ?? null, to: overlapping.period_to ?? null },
          profit, policyVersion: POLICY_VERSION,
        };
      }
      // Cumulative already allocated for THIS period. Legacy untagged
      // rows count toward the all-time period (bounded periods were
      // refused above while any exist — S1).
      alreadyAllocatedCents = allocations.reduce((sum, a) => {
        const p = periodOf(a);
        const samePeriod = p.from === period.from && p.to === period.to;
        const legacyAllTime = period.from === null && period.to === null && !isTagged(a);
        return samePeriod || legacyAllTime ? sum + centsOf(a) : sum;
      }, 0);
      const remainderCents = profit.allocatableCents - alreadyAllocatedCents;
      if (remainderCents <= 0) {
        if (alreadyAllocatedCents > 0) {
          return {
            ok: false, error: "allocation_exceeds_period_distributable",
            period, alreadyAllocatedCents,
            distributableCents: profit.allocatableCents,
            profit, policyVersion: POLICY_VERSION,
          };
        }
        return { ok: false, error: "no_distributable_profit", distributableCents: profit.distributableCents, policyVersion: POLICY_VERSION };
      }
      amountCents = remainderCents;
    }
    const remainderCents = amountCents;
    const result = distributeFee(db, {
      distributableFeeProfit: amountCents / 100,
      reserveMonths: position.reserveMonths,
      currentStageId,
      sourceTxId,
      allocationPeriod: period,
      allocationDistributableCents: profit.allocatableCents,
      allocationInputs: canonicalInputs,
    });
    if (result.ok && !result.idempotent) {
      treasuryAudit(db, { entity: "allocation", entityId: sourceTxId, action: "allocated", actor: actor.id,
        details: { distributableCents: profit.allocatableCents, allocatedCents: remainderCents, alreadyAllocatedCents, period, stage: position.stage.id, reserveMonths: position.reserveMonths, burnBasis: position.burn.basis } });
    }
    return {
      ...result, profit, reserve: position, period,
      alreadyAllocatedCents,
      cumulativeAllocatedCents: cumulativeAllocatedCents
        ?? (result.ok ? alreadyAllocatedCents + remainderCents : alreadyAllocatedCents),
      unallocatedRemainderCents: result.ok
        ? (priorAlloc
          ? Math.max(0, profit.allocatableCents - cumulativeAllocatedCents)
          : 0)
        : remainderCents,
    };
  })();
}

export function requestDisbursement(db, { actor, fromAccount, amountCents, purpose, refId } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  if (!DISBURSEMENT_SOURCES.has(fromAccount)) return { ok: false, error: "invalid_source_account" };
  if (!Number.isInteger(amountCents) || amountCents <= 0) return { ok: false, error: "invalid_amount_cents" };
  if (!purpose || !refId) return { ok: false, error: "purpose_and_ref_id_required" };
  ensureTreasuryOpsTables(db);
  const prior = db.prepare("SELECT * FROM treasury_disbursements WHERE ref_id = ?").get(refId);
  if (prior) {
    if (prior.from_account !== fromAccount || prior.amount_cents !== amountCents
      || prior.purpose !== purpose || prior.requested_by !== actor.id) {
      treasuryAudit(db, { entity: "disbursement", entityId: prior.id, action: "request_refused", actor: actor.id,
        details: { error: "idempotent_param_mismatch", refId, fromAccount, amountCents, purpose } });
      return { ok: false, error: "idempotent_param_mismatch", disbursement: prior };
    }
    return { ok: true, idempotent: true, disbursement: prior };
  }
  const id = uid("disb");
  db.prepare(`INSERT INTO treasury_disbursements
    (id, ref_id, from_account, amount_cents, purpose, requested_by, policy_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, refId, fromAccount, amountCents, purpose, actor.id, POLICY_VERSION, nowISO(), nowISO());
  treasuryAudit(db, { entity: "disbursement", entityId: id, action: "requested", actor: actor.id, details: { fromAccount, amountCents, purpose, refId } });
  return { ok: true, disbursement: db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(id) };
}

/** D8: failed disbursement attempts belong in the immutable trail too. */
function disbursementRefusal(db, { disbursementId, action, actor, error, details = {} }) {
  try {
    treasuryAudit(db, { entity: "disbursement", entityId: disbursementId || "unknown",
      action, actor: actor?.id || null, details: { error, ...details } });
  } catch { /* audit table unavailable: refusal still returned */ }
  return { ok: false, error, ...details };
}

export function approveDisbursement(db, { actor, disbursementId, receiptRef = null } = {}) {
  ensureTreasuryOpsTables(db);
  if (!isAdmin(actor)) return disbursementRefusal(db, { disbursementId, action: "approve_refused", actor, error: "admin_required" });
  const d = db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(disbursementId);
  if (!d) return disbursementRefusal(db, { disbursementId, action: "approve_refused", actor, error: "disbursement_not_found" });
  if (d.status !== "requested") return disbursementRefusal(db, { disbursementId, action: "approve_refused", actor, error: "disbursement_not_requested", details: { status: d.status } });
  if (ECONOMIC_POLICY.treasury.twoPersonRule && d.requested_by === actor.id) {
    return disbursementRefusal(db, { disbursementId, action: "approve_refused", actor, error: "two_person_rule" });
  }
  // D8: receipt at >= threshold, and split disbursements aggregate —
  // same requester + purpose + source, live (requested/approved/
  // executed) amounts sum toward the threshold so splitting under it
  // does not evade the receipt rule.
  const threshold = ECONOMIC_POLICY.treasury.disbursementReceiptThresholdCents;
  const aggregate = db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS cents
    FROM treasury_disbursements
    WHERE requested_by = ? AND purpose = ? AND from_account = ?
      AND status IN ('requested','approved','executed')`).get(d.requested_by, d.purpose, d.from_account);
  const aggregateCents = aggregate?.cents || d.amount_cents;
  if (aggregateCents >= threshold && !receiptRef && !d.receipt_ref) {
    return disbursementRefusal(db, { disbursementId, action: "approve_refused", actor,
      error: "receipt_required_at_or_above_threshold", details: { thresholdCents: threshold, aggregateCents } });
  }
  db.prepare(`UPDATE treasury_disbursements
    SET status = 'approved', approved_by = ?, approved_at = ?, receipt_ref = COALESCE(?, receipt_ref), updated_at = ?
    WHERE id = ?`).run(actor.id, nowISO(), receiptRef, nowISO(), disbursementId);
  treasuryAudit(db, { entity: "disbursement", entityId: disbursementId, action: "approved", actor: actor.id, details: { receiptRef: receiptRef || d.receipt_ref || null, thresholdCents: threshold } });
  return { ok: true, disbursement: db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(disbursementId) };
}

export function rejectDisbursement(db, { actor, disbursementId, reason = null } = {}) {
  ensureTreasuryOpsTables(db);
  if (!isAdmin(actor)) return disbursementRefusal(db, { disbursementId, action: "reject_refused", actor, error: "admin_required" });
  const d = db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(disbursementId);
  if (!d) return disbursementRefusal(db, { disbursementId, action: "reject_refused", actor, error: "disbursement_not_found" });
  if (d.status !== "requested") return disbursementRefusal(db, { disbursementId, action: "reject_refused", actor, error: "disbursement_not_requested", details: { status: d.status } });
  db.prepare("UPDATE treasury_disbursements SET status = 'rejected', updated_at = ? WHERE id = ?").run(nowISO(), disbursementId);
  treasuryAudit(db, { entity: "disbursement", entityId: disbursementId, action: "rejected", actor: actor.id, details: { reason } });
  return { ok: true };
}

/** Execute an approved disbursement: debit-only compensating-style ledger
 *  entry out of a Concord allocation account. Money OFF refuses; bounded
 *  by the source balance; idempotent once executed. */
export function executeDisbursement(db, { actor, disbursementId } = {}) {
  ensureTreasuryOpsTables(db);
  if (!isAdmin(actor)) return disbursementRefusal(db, { disbursementId, action: "execute_refused", actor, error: "admin_required" });
  const d = db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(disbursementId);
  if (!d) return disbursementRefusal(db, { disbursementId, action: "execute_refused", actor, error: "disbursement_not_found" });
  if (d.status === "executed") return { ok: true, idempotent: true, disbursement: d };
  if (d.status !== "approved") return disbursementRefusal(db, { disbursementId, action: "execute_refused", actor, error: "disbursement_not_approved", details: { status: d.status } });
  if (!moneyLive()) return disbursementRefusal(db, { disbursementId, action: "execute_refused", actor, error: "money_off" });
  const balanceCents = Math.round(getBalance(db, d.from_account).balance * 100);
  if (d.amount_cents > balanceCents) {
    return disbursementRefusal(db, { disbursementId, action: "execute_refused", actor,
      error: "disbursement_exceeds_source_balance", details: { balanceCents, amountCents: d.amount_cents } });
  }
  const txId = generateTxId();
  db.transaction(() => {
    recordTransactionBatch(db, [{
      id: txId, type: "ADJUSTMENT", from: d.from_account, to: null,
      amount: d.amount_cents / 100, fee: 0, net: d.amount_cents / 100,
      status: "complete", refId: `disbursement:${d.ref_id}`,
      metadata: { role: "treasury_disbursement", disbursementId: d.id, purpose: d.purpose, receiptRef: d.receipt_ref, requestedBy: d.requested_by, approvedBy: d.approved_by },
    }]);
    db.prepare("UPDATE treasury_disbursements SET status = 'executed', ledger_tx_id = ?, updated_at = ? WHERE id = ?")
      .run(txId, nowISO(), disbursementId);
    treasuryAudit(db, { entity: "disbursement", entityId: disbursementId, action: "executed", actor: actor.id, details: { ledgerTxId: txId, amountCents: d.amount_cents, fromAccount: d.from_account } });
  })();
  return { ok: true, disbursement: db.prepare("SELECT * FROM treasury_disbursements WHERE id = ?").get(disbursementId) };
}
