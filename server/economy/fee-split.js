// economy/fee-split.js
// Allocation of DISTRIBUTABLE FEE PROFIT (fee revenue minus processor costs, Concord-borne refunds/
// chargebacks and the fraud-reserve contribution): never gross fees,
// never creator funds. Staged by reserve position (policy-registry):
//   bootstrap 50/25/25 (treasury/operating/payroll)
//   growth    35/32.5/32.5 at 6 reserve-months
//   mature    20/40/40 at 12 reserve-months, revert one stage below 9.
// Two shares come off the declared profit before that split: 10% to the
// fraud reserve and 25% held back for tax (policy-registry setAside).
// The retired 80/10/10 gross-fee split is dead: a caller that hands this
// module a gross feeAmount without declaring the distributable-profit
// basis is refused, so no sale path can allocate money Concord has not
// yet earned net of costs. Sale paths therefore do NOT call this at
// settlement; fees accrue in the platform account until the
// treasury reconciliation declares distributable profit and allocates it
// with the policy version recorded on every row.

import { randomUUID } from "crypto";
import { recordTransactionBatch, generateTxId } from "./ledger.js";
import { getBalance } from "./balances.js";
import {
  PLATFORM_ACCOUNT_ID,
  TREASURY_ACCOUNT_ID,
  OPERATING_ACCOUNT_ID,
  PAYROLL_ACCOUNT_ID,
  FRAUD_RESERVE_ACCOUNT_ID,
  TAX_ACCOUNT_ID,
} from "./fees.js";
import {
  ECONOMIC_POLICY,
  POLICY_VERSION,
  allocationStageForReserveMonths,
} from "./policy-registry.js";

function uid(prefix = "fsd") {
  return `${prefix}_` + randomUUID().replace(/-/g, "").slice(0, 16);
}

/**
 * R1 (Phase 3 Audit 2): fee_distributions period attribution columns
 * (migration 572). Ensured at runtime too so minimal builds that
 * create the table by hand still record period + inputs. Returns true
 * when the columns are available.
 */
export function ensureFeeDistributionPeriodColumns(db) {
  try {
    const table = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fee_distributions'").get();
    if (!table) return false;
    const existing = new Set(
      db.prepare("PRAGMA table_info(fee_distributions)").all().map((c) => c.name));
    for (const [name, type] of [
      ["period_from", "TEXT"], ["period_to", "TEXT"],
      ["distributable_cents", "INTEGER"], ["profit_inputs_json", "TEXT"],
    ]) {
      if (!existing.has(name)) db.exec(`ALTER TABLE fee_distributions ADD COLUMN ${name} ${type}`);
    }
    return true;
  } catch { return false; }
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

/**
 * What a recorded allocation set aside, read back from its own ledger rows
 * (the ledger is the record; fee_distributions has no column for these).
 * Zero for allocations made before the set-asides existed.
 */
function setAsideFor(db, sourceTxId) {
  const sum = (account, role) => (db.prepare(`
    SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger
    WHERE type = 'FEE' AND status = 'complete' AND from_user_id = ? AND to_user_id = ?
      AND json_extract(metadata_json, '$.role') = ?
      AND json_extract(metadata_json, '$.sourceTxId') = ?
  `).get(PLATFORM_ACCOUNT_ID, account, role, sourceTxId)?.cents || 0) / 100;
  return {
    fraudReserve: sum(FRAUD_RESERVE_ACCOUNT_ID, "fee_split_fraud_reserve"),
    tax: sum(TAX_ACCOUNT_ID, "fee_split_tax"),
  };
}

/**
 * Allocate declared distributable fee profit: the fraud-reserve and tax
 * shares first, then what is left across the staged split.
 *
 * @param {object} db
 * @param {object} opts
 * @param {number} opts.distributableFeeProfit — profit basis (required;
 *   gross fees are refused: pass feeAmount alone and this returns
 *   { ok:false, error:"allocation_basis_required" })
 * @param {number} [opts.reserveMonths=0] — Concord-owned segregated
 *   reserve / trailing-3-month burn; selects the allocation stage
 * @param {string} [opts.currentStageId] — for <9mo revert hysteresis
 * @param {string} opts.sourceTxId — the reconciliation/allocation source
 * @param {string} [opts.refId]
 * @param {string} [opts.requestId]
 * @param {string} [opts.ip]
 * @returns {{ ok: boolean, distribution?: object, stage?: object, policyVersion?: string }}
 */
export function distributeFee(db, {
  feeAmount, distributableFeeProfit, reserveMonths = 0, currentStageId = null,
  sourceTxId, refId, requestId, ip,
  allocationPeriod = null, allocationDistributableCents = null, allocationInputs = null,
} = {}) {
  if (distributableFeeProfit === undefined || distributableFeeProfit === null) {
    return {
      ok: false,
      error: "allocation_basis_required",
      detail: "Allocation applies only to distributable fee profit (fees − processor costs − Concord-borne refunds/chargebacks − fraud-reserve contribution), never to gross fees.",
      ...(feeAmount !== undefined ? { grossFeeAmount: feeAmount } : {}),
    };
  }
  const profit = distributableFeeProfit;
  if (!(typeof profit === "number" && Number.isFinite(profit) && profit > 0)) {
    return { ok: false, error: "invalid_distributable_fee_profit" };
  }
  // Idempotency key is mandatory (Audit 1 A2): without a sourceTxId a
  // replay cannot be recognised, so allocation refuses rather than
  // risk allocating the same profit twice.
  if (!sourceTxId || typeof sourceTxId !== "string") {
    return { ok: false, error: "missing_source_tx_id" };
  }

  let stage;
  try {
    stage = allocationStageForReserveMonths(reserveMonths, currentStageId);
  } catch {
    return { ok: false, error: "invalid_reserve_months" };
  }

  // Integer cents; payroll takes the remainder so the five shares always
  // reconcile exactly to the declared profit.
  const { setAside } = ECONOMIC_POLICY.allocation;
  const profitCents = Math.round(profit * 100);
  const fraudReserveCents = Math.round(profitCents * setAside.fraudReserve);
  const taxCents = Math.round(profitCents * setAside.tax);
  const stagedCents = profitCents - fraudReserveCents - taxCents;
  const treasuryCents = Math.round(stagedCents * stage.treasury);
  const operatingCents = Math.round(stagedCents * stage.operating);
  const payrollCents = stagedCents - treasuryCents - operatingCents;
  const fraudReserveAmount = fraudReserveCents / 100;
  const taxAmount = taxCents / 100;
  const treasuryAmount = treasuryCents / 100;
  const operatingAmount = operatingCents / 100;
  const payrollAmount = payrollCents / 100;

  const batchId = generateTxId();

  const doDistribute = db.transaction(() => {
    // Idempotent by sourceTxId (A2): a replay returns the recorded
    // distribution and writes nothing. Unique index (migration 565)
    // backs this at the schema level where the table exists.
    try {
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_fee_dist_source_unique
        ON fee_distributions(source_tx_id)`);
    } catch { /* legacy duplicate rows: check-first below still guards */ }
    const prior = db.prepare(
      "SELECT * FROM fee_distributions WHERE source_tx_id = ?").get(sourceTxId);
    if (prior) {
      return {
        idempotent: true,
        distribution: {
          totalFee: prior.total_fee,
          distributableFeeProfit: prior.total_fee,
          treasury: prior.reserves_amount,
          operating: prior.operating_amount,
          payroll: prior.payroll_amount,
          ...setAsideFor(db, sourceTxId),
        },
      };
    }
    // Bounded by the platform fee balance (A2): declared profit the
    // platform does not hold is refused — allocation can never mint
    // or drive __PLATFORM__ negative. Creator funds are never in this
    // account; only collected fees are.
    const platformBalanceCents =
      Math.round(getBalance(db, PLATFORM_ACCOUNT_ID).balance * 100);
    if (profitCents > platformBalanceCents) {
      return {
        refused: true,
        error: "allocation_exceeds_platform_balance",
        platformBalance: platformBalanceCents / 100,
        distributableFeeProfit: profitCents / 100,
      };
    }
    const entries = [];
    const legs = [
      [FRAUD_RESERVE_ACCOUNT_ID, fraudReserveAmount, "fee_split_fraud_reserve", setAside.fraudReserve],
      [TAX_ACCOUNT_ID, taxAmount, "fee_split_tax", setAside.tax],
      [TREASURY_ACCOUNT_ID, treasuryAmount, "fee_split_treasury", stage.treasury],
      [OPERATING_ACCOUNT_ID, operatingAmount, "fee_split_operating", stage.operating],
      [PAYROLL_ACCOUNT_ID, payrollAmount, "fee_split_payroll", stage.payroll],
    ];
    for (const [to, amount, role, splitRate] of legs) {
      if (amount <= 0) continue;
      entries.push({
        id: generateTxId(),
        type: "FEE",
        from: PLATFORM_ACCOUNT_ID,
        to,
        amount,
        fee: 0,
        net: amount,
        status: "complete",
        refId: refId || `fee_allocation:${sourceTxId}`,
        metadata: {
          batchId, role, sourceTxId, splitRate,
          allocationStage: stage.id,
          allocationBasis: "distributable_fee_profit",
          reserveMonths,
          policyVersion: POLICY_VERSION,
        },
        requestId,
        ip,
      });
    }

    const results = recordTransactionBatch(db, entries);

    if (ensureFeeDistributionPeriodColumns(db)) {
      db.prepare(`
        INSERT INTO fee_distributions (id, source_tx_id, total_fee, reserves_amount, operating_amount, payroll_amount, created_at,
          period_from, period_to, distributable_cents, profit_inputs_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(uid("fsd"), sourceTxId, profitCents / 100, treasuryAmount, operatingAmount, payrollAmount, nowISO(),
        allocationPeriod?.from ?? null, allocationPeriod?.to ?? null,
        allocationDistributableCents,
        allocationInputs ? JSON.stringify(allocationInputs) : null);
    } else {
      db.prepare(`
        INSERT INTO fee_distributions (id, source_tx_id, total_fee, reserves_amount, operating_amount, payroll_amount, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(uid("fsd"), sourceTxId, profitCents / 100, treasuryAmount, operatingAmount, payrollAmount, nowISO());
    }

    return results;
  });

  try {
    const outcome = doDistribute();
    if (outcome?.refused) {
      return {
        ok: false, error: outcome.error,
        platformBalance: outcome.platformBalance,
        distributableFeeProfit: outcome.distributableFeeProfit,
        policyVersion: POLICY_VERSION,
      };
    }
    if (outcome?.idempotent) {
      return {
        ok: true, idempotent: true, policyVersion: POLICY_VERSION,
        stage: { id: stage.id, treasury: stage.treasury, operating: stage.operating, payroll: stage.payroll },
        distribution: outcome.distribution,
        transactions: [],
      };
    }
    const results = outcome;
    return {
      ok: true,
      batchId,
      policyVersion: POLICY_VERSION,
      stage: { id: stage.id, treasury: stage.treasury, operating: stage.operating, payroll: stage.payroll },
      distribution: {
        totalFee: profitCents / 100,
        distributableFeeProfit: profitCents / 100,
        treasury: treasuryAmount,
        operating: operatingAmount,
        payroll: payrollAmount,
        fraudReserve: fraudReserveAmount,
        tax: taxAmount,
      },
      transactions: results,
    };
  } catch (err) {
    console.error("[economy] fee_distribution_failed:", err.message);
    return { ok: false, error: "fee_distribution_failed" };
  }
}

/**
 * Get the current balance of each fee split account.
 */
export function getFeeSplitBalances(db) {
  const getAccountBalance = (accountId) => {
    const credits = db.prepare(`
      SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) as total_cents
      FROM economy_ledger WHERE to_user_id = ? AND status = 'complete'
    `).get(accountId)?.total_cents || 0;

    const debits = db.prepare(`
      SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) as total_cents
      FROM economy_ledger WHERE from_user_id = ? AND status = 'complete'
    `).get(accountId)?.total_cents || 0;

    return (credits - debits) / 100;
  };

  return {
    treasury: getAccountBalance(TREASURY_ACCOUNT_ID),
    operating: getAccountBalance(OPERATING_ACCOUNT_ID),
    payroll: getAccountBalance(PAYROLL_ACCOUNT_ID),
    fraudReserve: getAccountBalance(FRAUD_RESERVE_ACCOUNT_ID),
    tax: getAccountBalance(TAX_ACCOUNT_ID),
    platform: getAccountBalance(PLATFORM_ACCOUNT_ID),
  };
}

/**
 * Get fee distribution history.
 */
export function getFeeDistributions(db, { limit = 50, offset = 0 } = {}) {
  const items = db.prepare(`
    SELECT * FROM fee_distributions ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(limit, offset).map((row) => ({ ...row, ...setAsideFor(db, row.source_tx_id) }));

  const total = db.prepare("SELECT COUNT(*) as c FROM fee_distributions").get()?.c || 0;

  const totalDistributed = db.prepare(`
    SELECT COALESCE(SUM(total_fee), 0) as total FROM fee_distributions
  `).get()?.total || 0;

  return {
    items,
    total,
    totalDistributed: Math.round(totalDistributed * 100) / 100,
    limit,
    offset,
  };
}
