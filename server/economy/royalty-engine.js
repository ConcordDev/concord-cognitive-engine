// economy/royalty-engine.js
// THE royalty engine (parameters: policy-registry.js).
//
// Every rail quotes and settles royalties through here — the DTU
// lineage cascade, the creative-marketplace derivative cascade, the
// server macro rail, and emergent/Concord-produced content. There is
// no second cascade. Royalties are paid as earned coin, so the coin fee
// applies when one is credited; it is booked as its own FEE row.
//
// Spec:
//  - Base = net proceeds after the 4% marketplace fee.
//  - Generation n rate = max(21% / 2^n, 0.05%) of net, n=0 is the
//    directly cited creator(s), max depth 50.
//  - Pool cap 30% of net, seller floor 70% of net, enforced together;
//    when the cap binds, generations scale pro-rata (halving
//    proportions preserved).
//  - Same-generation cited humans share that generation's rate by
//    citation weight (equal default; weights recorded at citation
//    registration and immutable).
//  - Emergent pool 100% to cited humans.
//  - Micro-royalties accrue per creator, credit balance at >= $1,
//    never expire. The payout fee is taken once, on the amount
//    credited, so small shares are not lost to rounding. The 15-coin minimum is external
//    withdrawal only (withdrawals.js).
//  - Integer cents, largest-remainder allocation, remainder to seller.
//  - Refund/chargeback reverses accrued/unpaid first, then future
//    earnings; cash already paid is never clawed back except fraud.
//  - Invalid/expired recipient share accrues to escrow pending claim
//    / escheatment — never silently to Concord revenue.
//
// Money stays OFF (money-gate.js) — callers gate settlement; this
// module prices and, when called by a gated settlement path, writes
// the royalty legs. Rollback is compensating entries only.

import { randomUUID } from "crypto";
import {
  ECONOMIC_POLICY, POLICY_VERSION, royaltyRateForGeneration,
  marketplaceFeeCents, royaltyPayoutFeeCents,
} from "./policy-registry.js";
import { recordTransactionBatch, generateTxId } from "./ledger.js";
import { PLATFORM_ACCOUNT_ID } from "./fees.js";
import { getBalance } from "./balances.js";

export { royaltyRateForGeneration };

export const ROYALTY_ACCRUAL_ACCOUNT_ID = "__ROYALTY_ACCRUAL__";
export const ROYALTY_ESCROW_ACCOUNT_ID = "__ROYALTY_ESCROW__";
export const MICRO_ACCRUAL_THRESHOLD_CENTS =
  Math.round(ECONOMIC_POLICY.royalty.microAccrualThreshold * 100);

const R = ECONOMIC_POLICY.royalty;

function uid(prefix) {
  return `${prefix}_` + randomUUID().replace(/-/g, "").slice(0, 16);
}
function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}
const cents = (dollars) => Math.round(Number(dollars) * 100);
const dollars = (c) => c / 100;

function isHumanRecipient(id) {
  if (!id || typeof id !== "string") return false;
  if (id === PLATFORM_ACCOUNT_ID || id === "__CONCORD__" || id === "system") return false;
  if (id.startsWith("ent_") || id.startsWith("__")) return false;
  return true;
}

/**
 * Quote a royalty cascade in integer cents. Pure — no DB, no writes.
 * Quote amounts are the settlement amounts on every rail.
 *
 * @param {object} opts
 * @param {number} [opts.gross] gross sale price (dollars)
 * @param {number} [opts.grossCents]
 * @param {number} [opts.netCents] net after marketplace fee, if known
 * @param {string} [opts.sellerId] excluded from recipients
 * @param {string} [opts.buyerId] excluded from recipients
 * @param {boolean} [opts.emergent] emergent/Concord-produced content:
 *   pool goes 100% to cited humans (non-human recipients filtered)
 * @param {Array} opts.recipients [{recipientId, contentId, generation,
 *   weight?, valid?}] generation 0 = directly cited
 */
export function quoteRoyalties(opts = {}) {
  const grossCents = opts.grossCents != null
    ? Math.round(Number(opts.grossCents))
    : cents(opts.gross ?? 0);
  if (!Number.isFinite(grossCents) || grossCents < 0) {
    throw new Error(`invalid_amount:${opts.gross ?? opts.grossCents}`);
  }
  // netCents override is validated (Audit 1 A9): a net above gross
  // would quote a negative fee and mint seller proceeds.
  if (opts.netCents != null) {
    const net = Number(opts.netCents);
    if (!Number.isFinite(net) || net < 0 || net > grossCents) {
      throw new Error(`invalid_net_cents:${opts.netCents}`);
    }
  }
  const feeCents = opts.netCents != null
    ? grossCents - Math.round(Number(opts.netCents))
    : marketplaceFeeCents(grossCents);
  const netCents = grossCents - feeCents;

  const seen = new Set();
  const recipients = [];
  for (const r of opts.recipients || []) {
    const generation = Number(r.generation);
    if (!Number.isInteger(generation) || generation < 0 || generation > R.maxDepth) continue;
    const recipientId = r.recipientId ?? r.creatorId ?? null;
    if (recipientId && (recipientId === opts.sellerId || recipientId === opts.buyerId)) continue;
    if (opts.emergent && !isHumanRecipient(recipientId)) continue;
    const weight = Number(r.weight ?? r.citationWeight ?? 1);
    const key = `${recipientId}|${r.contentId ?? ""}|${generation}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recipients.push({
      recipientId,
      contentId: r.contentId ?? r.recipientArtifactId ?? null,
      generation,
      weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      // Invalid/expired/missing/non-human recipient: escrow, never
      // Concord revenue, never paid direct. One decision point (A9):
      // ent_* emergents, __* system accounts (incl. __ESCROW__),
      // platform/Concord/system and missing ids all escrow here;
      // emergent quotes filter non-humans out before this.
      escrow: r.valid === false || !isHumanRecipient(recipientId),
      rate: royaltyRateForGeneration(generation),
    });
  }

  // Generation rate applies ONCE per generation present; same-generation
  // recipients share it by citation weight.
  const byGeneration = new Map();
  for (const r of recipients) {
    if (!byGeneration.has(r.generation)) {
      byGeneration.set(r.generation, { rate: r.rate, totalWeight: 0 });
    }
    byGeneration.get(r.generation).totalWeight += r.weight;
  }
  const sumRates = [...byGeneration.values()].reduce((s, g) => s + g.rate, 0);
  const cappedRate = Math.min(sumRates, R.poolCapRate);
  const scale = sumRates > 0 ? cappedRate / sumRates : 0;
  // Floor the pool so the seller floor (70% of net) can never breach
  // by a rounding cent; the fractional remainder stays with the seller.
  const poolCents = Math.floor(netCents * cappedRate + 1e-9);

  for (const r of recipients) {
    const gen = byGeneration.get(r.generation);
    r.effectiveRate = gen.rate * scale * (r.weight / gen.totalWeight);
    r.exactCents = netCents * r.effectiveRate;
    r.amountCents = Math.floor(r.exactCents + 1e-9);
  }
  // Largest-remainder: distribute the pool's remaining cents to the
  // largest fractional remainders (deterministic tie-break).
  let remainder = poolCents - recipients.reduce((s, r) => s + r.amountCents, 0);
  const byRemainder = [...recipients].sort((a, b) =>
    ((b.exactCents - Math.floor(b.exactCents)) - (a.exactCents - Math.floor(a.exactCents))) ||
    (a.generation - b.generation) || (b.weight - a.weight) ||
    String(a.recipientId).localeCompare(String(b.recipientId)));
  for (const r of byRemainder) {
    if (remainder <= 0) break;
    r.amountCents += 1;
    remainder -= 1;
  }

  const allocations = recipients
    .filter(r => r.amountCents > 0)
    .sort((a, b) => (a.generation - b.generation) ||
      String(a.recipientId).localeCompare(String(b.recipientId)))
    .map(r => ({
      recipientId: r.recipientId,
      contentId: r.contentId,
      recipientArtifactId: r.contentId,
      generation: r.generation,
      weight: r.weight,
      rate: r.rate,
      effectiveRate: r.effectiveRate,
      amountCents: r.amountCents,
      amount: dollars(r.amountCents),
      escrow: r.escrow,
    }));

  const allocatedCents = allocations.reduce((s, a) => s + a.amountCents, 0);
  return {
    grossCents, feeCents, netCents,
    gross: dollars(grossCents), fee: dollars(feeCents), net: dollars(netCents),
    poolCents: allocatedCents,
    pool: dollars(allocatedCents),
    sellerCents: netCents - allocatedCents,
    seller: dollars(netCents - allocatedCents),
    capBinds: sumRates > R.poolCapRate,
    concordRoyaltyCents: 0, // Concord is never a royalty recipient
    allocations,
    policyVersion: POLICY_VERSION,
  };
}

// ── Durable accrual / escrow / offset state ─────────────────────────
// Append-only migration 564 creates these in production; ensure here
// too so minimal/test DBs that never ran it still settle correctly
// (same idiom as other economy modules). Citation-weight columns are
// added to the lineage tables when they exist; weights are written
// once at registration and never updated.
export function ensureRoyaltyTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS royalty_accruals (
      recipient_id TEXT PRIMARY KEY,
      accrued_cents INTEGER NOT NULL DEFAULT 0 CHECK(accrued_cents >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS royalty_allocations (
      id TEXT PRIMARY KEY,
      source_tx_id TEXT,
      content_id TEXT,
      recipient_id TEXT,
      recipient_content_id TEXT,
      generation INTEGER NOT NULL,
      citation_weight REAL NOT NULL DEFAULT 1,
      rate REAL NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      credited_cents INTEGER NOT NULL DEFAULT 0,
      accrued_cents INTEGER NOT NULL DEFAULT 0,
      escrow_cents INTEGER NOT NULL DEFAULT 0,
      offset_cents INTEGER NOT NULL DEFAULT 0,
      reversed_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      seller_id TEXT,
      ledger_entry_id TEXT,
      policy_version TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_royalty_alloc_source
      ON royalty_allocations(source_tx_id);
    CREATE INDEX IF NOT EXISTS idx_royalty_alloc_recipient
      ON royalty_allocations(recipient_id, status);
    CREATE TABLE IF NOT EXISTS royalty_offsets (
      recipient_id TEXT NOT NULL,
      beneficiary_id TEXT NOT NULL,
      offset_cents INTEGER NOT NULL DEFAULT 0 CHECK(offset_cents >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (recipient_id, beneficiary_id)
    );
  `);
  try {
    const allocCols = db.prepare("PRAGMA table_info(royalty_allocations)").all();
    if (allocCols.length && !allocCols.some(c => c.name === "claimed_to")) {
      db.exec("ALTER TABLE royalty_allocations ADD COLUMN claimed_to TEXT");
    }
  } catch { /* minimal builds */ }
  for (const table of ["royalty_lineage", "creative_artifact_derivatives"]) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all();
      if (cols.length && !cols.some(c => c.name === "citation_weight")) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN citation_weight REAL NOT NULL DEFAULT 1`);
      }
    } catch { /* table absent on minimal builds */ }
  }
}

export function getRoyaltyAccrual(db, recipientId) {
  ensureRoyaltyTables(db);
  const row = db.prepare(
    "SELECT accrued_cents FROM royalty_accruals WHERE recipient_id = ?").get(recipientId);
  const accruedCents = row?.accrued_cents ?? 0;
  return { recipientId, accruedCents, accrued: dollars(accruedCents), neverExpires: true };
}

export function getRoyaltyOffset(db, recipientId) {
  ensureRoyaltyTables(db);
  const row = db.prepare(
    "SELECT COALESCE(SUM(offset_cents),0) AS c FROM royalty_offsets WHERE recipient_id = ?")
    .get(recipientId);
  return { recipientId, offsetCents: row.c, offset: dollars(row.c) };
}

function accrualCents(db, recipientId) {
  return db.prepare("SELECT accrued_cents FROM royalty_accruals WHERE recipient_id = ?")
    .get(recipientId)?.accrued_cents ?? 0;
}
// Funded-balance guard (Audit 1 A1): accrual/escrow STATE can exceed
// the holding account only via legacy/stranded rows; releasing state
// the account does not hold would mint. Releases/reversals/claims are
// bounded by the account's ledger balance plus this settle's pending
// entries; unfunded state stays put (honest), never negative account.
function availableCents(db, accountId, pendingEntries = []) {
  let available = Math.round(getBalance(db, accountId).balance * 100);
  for (const e of pendingEntries) {
    if (e.to === accountId) available += Math.round(e.net * 100);
    if (e.from === accountId) available -= Math.round(e.amount * 100);
  }
  return Math.max(0, available);
}
// Mark prior accrued allocations credited up to the funded release,
// FIFO, partial row honest (credited part moves, rest stays accrued).
function releaseAccruedAllocations(db, recipientId, releasedCents) {
  let left = releasedCents;
  if (left <= 0) return;
  const rows = db.prepare(
    `SELECT id, accrued_cents, escrow_cents FROM royalty_allocations
     WHERE (recipient_id = ? OR claimed_to = ?) AND accrued_cents > 0
     ORDER BY created_at, id`).all(recipientId, recipientId);
  for (const row of rows) {
    if (left <= 0) break;
    const move = Math.min(left, row.accrued_cents);
    db.prepare(
      `UPDATE royalty_allocations
       SET credited_cents = credited_cents + ?, accrued_cents = accrued_cents - ?,
           status = CASE WHEN escrow_cents > 0 THEN 'escrow'
                         WHEN accrued_cents - ? <= 0 THEN 'credited' ELSE 'accrued' END
       WHERE id = ?`).run(move, move, move, row.id);
    left -= move;
  }
}

// The payout fee as its own row, credited to the platform account. The
// royalty row's net is already reduced by it, so the pair conserves.
function payoutFeeEntry(entry, feeCents) {
  return {
    id: generateTxId(), type: "FEE",
    from: null, to: PLATFORM_ACCOUNT_ID,
    amount: dollars(feeCents), fee: 0, net: dollars(feeCents),
    status: "complete", refId: entry.refId,
    metadata: { ...entry.metadata, role: "fee", sourceType: "ROYALTY_PAYOUT" },
    requestId: entry.requestId, ip: entry.ip,
  };
}

function setAccrual(db, recipientId, valueCents) {
  db.prepare(`
    INSERT INTO royalty_accruals (recipient_id, accrued_cents, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(recipient_id) DO UPDATE SET accrued_cents = excluded.accrued_cents,
      updated_at = excluded.updated_at
  `).run(recipientId, Math.max(0, valueCents), nowISO());
}

/**
 * Settle quoted allocations. Caller is a gated settlement path and
 * owns the surrounding sale (buyer debit, seller net credit, fee).
 *
 * Topology: the royalty pool leaves the seller's net. With
 * debitSeller=true the ledger rows debit the seller (who was credited
 * the full net); with debitSeller=false the seller credit was already
 * reduced by the pool (creative rail), so rows are from:null credits.
 * Either way credits sum to the pool and the sale conserves.
 *
 * Per allocation, in order: future-earnings offset repayment first,
 * escrow for invalid recipients, micro-accrual below $1 (pool held in
 * the accrual account, never expires), balance credit at >= $1
 * cumulative (releasing prior accrual). The payout fee comes off the
 * credited amount only, never off accrued, escrowed or offset cents.
 *
 * ledgerMode "external": state still updates, but the caller writes
 * the payment legs itself (music settleMusic); returned payouts carry
 * paymentTarget + amountCents for every leg, summing to the pool.
 */
function settleRoyaltyAllocationsInner(db, {
  allocations, sellerId, sourceTxId = null, contentId = null,
  refId = null, role = "royalty", debitSeller = true,
  ledgerMode = "write", requestId = null, ip = null,
} = {}) {
  ensureRoyaltyTables(db);
  const allocs = (allocations || []).filter(a => a.amountCents > 0);
  if (sourceTxId) {
    const prior = db.prepare(
      "SELECT COUNT(*) AS n FROM royalty_allocations WHERE source_tx_id = ?")
      .get(sourceTxId);
    if (prior.n > 0) {
      return { ok: true, idempotent: true, totalRoyalties: 0, payouts: [] };
    }
  }
  const batchId = generateTxId();
  const royaltyRefId = refId || `royalty:${sourceTxId || batchId}:${contentId || ""}`;
  const entries = [];
  const payouts = [];
  const from = debitSeller ? (sellerId || PLATFORM_ACCOUNT_ID) : null;

  const pushEntry = ({ to, amountCents, feeCents = 0, entryRole, allocation, extra = {} }) => {
    if (amountCents <= 0) return null;
    const entry = {
      id: generateTxId(),
      type: "ROYALTY_PAYOUT",
      from: extra.from !== undefined ? extra.from : from,
      to,
      amount: dollars(amountCents),
      fee: dollars(feeCents),
      net: dollars(amountCents - feeCents),
      status: "complete",
      refId: royaltyRefId,
      metadata: {
        batchId, role: entryRole, contentId: allocation?.contentId ?? contentId,
        generation: allocation?.generation, rate: allocation?.rate,
        sourceTxId, recipientId: allocation?.recipientId ?? to,
        ...extra.metadata,
      },
      requestId, ip,
    };
    entries.push(entry);
    if (feeCents > 0) entries.push(payoutFeeEntry(entry, feeCents));
    return entry;
  };

  // Aggregate per recipient first: the $1 threshold is cumulative.
  const byRecipient = new Map();
  for (const a of allocs) {
    const key = a.escrow ? `escrow:${a.recipientId}` : a.recipientId;
    if (!byRecipient.has(key)) byRecipient.set(key, []);
    byRecipient.get(key).push(a);
  }

  for (const group of byRecipient.values()) {
    for (const a of group) {
      let remaining = a.amountCents;
      const parts = { credited: 0, accrued: 0, escrow: 0, offset: 0 };
      let payoutFeeCents = 0; // on this allocation's own credited cents
      let releaseFeeCents = 0; // on earlier accrual released with it
      const legs = [];

      if (a.escrow) {
        parts.escrow = remaining;
        legs.push({ target: ROYALTY_ESCROW_ACCOUNT_ID, amountCents: remaining, kind: "escrow" });
        pushEntry({ to: ROYALTY_ESCROW_ACCOUNT_ID, amountCents: remaining, entryRole: "royalty_escrow", allocation: a });
        remaining = 0;
      } else {
        // Future-earnings offset: repay whoever bore a prior refund.
        const offsets = db.prepare(
          `SELECT beneficiary_id, offset_cents FROM royalty_offsets
           WHERE recipient_id = ? AND offset_cents > 0 ORDER BY beneficiary_id`)
          .all(a.recipientId);
        for (const off of offsets) {
          if (remaining <= 0) break;
          const applied = Math.min(remaining, off.offset_cents);
          db.prepare(
            `UPDATE royalty_offsets SET offset_cents = offset_cents - ?, updated_at = ?
             WHERE recipient_id = ? AND beneficiary_id = ?`)
            .run(applied, nowISO(), a.recipientId, off.beneficiary_id);
          parts.offset += applied;
          remaining -= applied;
          legs.push({ target: off.beneficiary_id, amountCents: applied, kind: "offset_repayment" });
          pushEntry({
            to: off.beneficiary_id, amountCents: applied,
            entryRole: "royalty_offset_repayment", allocation: a,
          });
        }
        if (remaining > 0) {
          const priorAccrued = accrualCents(db, a.recipientId);
          if (priorAccrued + remaining >= MICRO_ACCRUAL_THRESHOLD_CENTS) {
            parts.credited = remaining;
            payoutFeeCents = royaltyPayoutFeeCents(remaining);
            legs.push({ target: a.recipientId, amountCents: remaining - payoutFeeCents, kind: "credited" });
            if (payoutFeeCents > 0) {
              legs.push({ target: PLATFORM_ACCOUNT_ID, amountCents: payoutFeeCents, kind: "payout_fee" });
            }
            pushEntry({
              to: a.recipientId, amountCents: remaining, feeCents: payoutFeeCents,
              entryRole: role, allocation: a,
            });
            if (priorAccrued > 0) {
              // Release the accrual: debit the accrual account, credit
              // the creator — bounded by what the account actually
              // holds (A1: release cannot mint from empty). Unfunded
              // remainder stays accrued. Earned stamp = caller role.
              const released = Math.min(priorAccrued,
                availableCents(db, ROYALTY_ACCRUAL_ACCOUNT_ID, entries));
              if (released > 0) {
                // One fee on everything credited now, split across its rows.
                releaseFeeCents = royaltyPayoutFeeCents(remaining + released) - payoutFeeCents;
                legs.push({ target: a.recipientId, amountCents: released - releaseFeeCents, kind: "accrual_release", fromAccrual: true });
                pushEntry({
                  to: a.recipientId, amountCents: released, feeCents: releaseFeeCents, entryRole: role,
                  allocation: a,
                  extra: { from: ROYALTY_ACCRUAL_ACCOUNT_ID, metadata: { accrualRelease: true } },
                });
                releaseAccruedAllocations(db, a.recipientId, released);
              }
              setAccrual(db, a.recipientId, priorAccrued - released);
            }
          } else {
            parts.accrued = remaining;
            legs.push({ target: ROYALTY_ACCRUAL_ACCOUNT_ID, amountCents: remaining, kind: "accrued" });
            pushEntry({
              to: ROYALTY_ACCRUAL_ACCOUNT_ID, amountCents: remaining,
              entryRole: "royalty_accrual", allocation: a,
            });
            setAccrual(db, a.recipientId, priorAccrued + remaining);
          }
          remaining = 0;
        }
      }

      const status = parts.escrow ? "escrow"
        : parts.accrued ? "accrued"
        : parts.credited ? "credited" : "offset_applied";
      const allocId = uid("ral");
      db.prepare(`
        INSERT INTO royalty_allocations
          (id, source_tx_id, content_id, recipient_id, recipient_content_id,
           generation, citation_weight, rate, amount_cents, credited_cents,
           accrued_cents, escrow_cents, offset_cents, status, seller_id,
           policy_version, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        allocId, sourceTxId, contentId, a.recipientId, a.contentId,
        a.generation, a.weight ?? 1, a.rate, a.amountCents,
        parts.credited, parts.accrued, parts.escrow, parts.offset,
        status, sellerId ?? null, POLICY_VERSION, nowISO(),
      );
      payouts.push({
        ...a,
        allocationId: allocId,
        status,
        creditedCents: parts.credited,
        accruedCents: parts.accrued,
        escrowCents: parts.escrow,
        offsetCents: parts.offset,
        payoutFeeCents,
        releaseFeeCents,
        fee: dollars(payoutFeeCents),
        net: dollars(a.amountCents - payoutFeeCents),
        legs,
        // Primary payment target for external-ledger callers.
        paymentTarget: legs.find(l => !l.fromAccrual)?.target ?? a.recipientId,
      });
    }
  }

  let results = [];
  if (ledgerMode === "write" && entries.length) {
    results = recordTransactionBatch(db, entries);
  } else if (ledgerMode === "external") {
    // Caller writes the sale legs (music settleMusic); accrual-release
    // legs debit the accrual account and are not part of the sale
    // price, so the engine writes those itself.
    const releases = entries.filter(e => e.metadata?.accrualRelease);
    if (releases.length) results = recordTransactionBatch(db, releases);
  }
  const totalCents = allocs.reduce((s, a) => s + a.amountCents, 0);
  return {
    ok: true,
    batchId,
    totalRoyalties: dollars(totalCents),
    totalRoyaltyCents: totalCents,
    creditedCents: payouts.reduce((s, p) => s + p.creditedCents, 0),
    accruedCents: payouts.reduce((s, p) => s + p.accruedCents, 0),
    escrowCents: payouts.reduce((s, p) => s + p.escrowCents, 0),
    offsetCents: payouts.reduce((s, p) => s + p.offsetCents, 0),
    payoutFeeCents: payouts.reduce((s, p) => s + p.payoutFeeCents + p.releaseFeeCents, 0),
    payouts,
    entries,
    transactionCount: results.length,
    policyVersion: POLICY_VERSION,
  };
}

/**
 * Refund/chargeback royalty reversal for one settled sale.
 * Accrued/unpaid (micro-accrual + escrow) reverses first as
 * compensating entries back to the seller/beneficiary who bears the
 * refund; credited-to-balance amounts become a future-earnings offset
 * (cash already paid is never clawed back except fraud, which writes
 * a compensating debit). Settled history is never rewritten.
 */
function reverseRoyaltiesInner(db, {
  sourceTxId, fraction = 1, reason = "refund", fraud = false,
  beneficiaryId = null, requestId = null, ip = null,
} = {}) {
  ensureRoyaltyTables(db);
  if (!sourceTxId) return { ok: false, error: "missing_source_tx_id" };
  const rows = db.prepare(
    "SELECT * FROM royalty_allocations WHERE source_tx_id = ? ORDER BY generation, recipient_id")
    .all(sourceTxId);
  if (!rows.length) return { ok: true, totalReversedCents: 0, allocations: [] };

  const batchId = generateTxId();
  const entries = [];
  let accruedReversedCents = 0, escrowReversedCents = 0;
  let offsetCents = 0, clawedCents = 0;
  const out = [];

  for (const row of rows) {
    const reversible = row.amount_cents - row.reversed_cents - row.offset_cents;
    if (reversible <= 0) continue;
    const target = Math.min(reversible, Math.floor(row.amount_cents * fraction));
    if (target <= 0) continue;
    const beneficiary = beneficiaryId || row.seller_id || PLATFORM_ACCOUNT_ID;
    let remaining = target;

    const compensate = (fromAccount, amountCents, entryRole) => {
      entries.push({
        id: generateTxId(), type: "REVERSAL",
        from: fromAccount, to: beneficiary,
        amount: dollars(amountCents), fee: 0, net: dollars(amountCents),
        status: "complete", refId: `royalty_reversal:${sourceTxId}`,
        metadata: {
          batchId, role: entryRole, sourceTxId, reason,
          recipientId: row.recipient_id, allocationId: row.id,
        },
        requestId, ip,
      });
    };

    // 1. Accrued/unpaid first — compensating entry bounded by what
    // the accrual account holds (A1); any unfunded part falls through
    // to the offset bucket instead of minting to the beneficiary.
    const holder = row.claimed_to || row.recipient_id;
    const fromAccrued = Math.min(remaining, row.accrued_cents);
    let unfunded = 0;
    if (fromAccrued > 0) {
      setAccrual(db, holder,
        Math.max(0, accrualCents(db, holder) - fromAccrued));
      const funded = Math.min(fromAccrued,
        availableCents(db, ROYALTY_ACCRUAL_ACCOUNT_ID, entries));
      if (funded > 0) compensate(ROYALTY_ACCRUAL_ACCOUNT_ID, funded, "royalty_refund_reversal");
      accruedReversedCents += funded;
      unfunded += fromAccrued - funded;
      remaining -= fromAccrued;
    }
    // 2. Escrowed share returns to the refund bearer, not Concord.
    const fromEscrow = Math.min(remaining, row.escrow_cents);
    if (fromEscrow > 0) {
      const funded = Math.min(fromEscrow,
        availableCents(db, ROYALTY_ESCROW_ACCOUNT_ID, entries));
      if (funded > 0) compensate(ROYALTY_ESCROW_ACCOUNT_ID, funded, "royalty_refund_reversal");
      escrowReversedCents += funded;
      unfunded += fromEscrow - funded;
      remaining -= fromEscrow;
    }
    // 3. Credited (plus any unfunded accrued/escrow): future-earnings
    // offset (fraud: compensating debit).
    const fromCreditedState = Math.min(remaining, row.credited_cents);
    const fromCredited = fromCreditedState + unfunded;
    if (fromCredited > 0) {
      if (fraud) {
        compensate(row.recipient_id, fromCredited, "royalty_fraud_clawback");
        clawedCents += fromCredited;
      } else {
        db.prepare(`
          INSERT INTO royalty_offsets (recipient_id, beneficiary_id, offset_cents, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(recipient_id, beneficiary_id)
          DO UPDATE SET offset_cents = offset_cents + excluded.offset_cents,
            updated_at = excluded.updated_at
        `).run(holder, beneficiary, fromCredited, nowISO());
        offsetCents += fromCredited;
      }
      remaining -= fromCreditedState;
    }

    const reversedNow = target - remaining;
    db.prepare(
      `UPDATE royalty_allocations
       SET reversed_cents = reversed_cents + ?,
           accrued_cents = accrued_cents - ?,
           escrow_cents = escrow_cents - ?,
           credited_cents = credited_cents - ?,
           status = CASE WHEN reversed_cents + ? >= amount_cents - offset_cents
                         THEN 'reversed' ELSE status END
       WHERE id = ?`)
      .run(reversedNow, fromAccrued, fromEscrow, fromCreditedState, reversedNow, row.id);
    out.push({
      allocationId: row.id, recipientId: row.recipient_id,
      reversedCents: reversedNow, accruedReversedCents: fromAccrued,
      escrowReversedCents: fromEscrow, offsetCents: fraud ? 0 : fromCredited,
      clawedCents: fraud ? fromCredited : 0,
    });
  }

  if (entries.length) recordTransactionBatch(db, entries);
  return {
    ok: true,
    accruedReversedCents, escrowReversedCents, offsetCents, clawedCents,
    totalReversedCents: accruedReversedCents + escrowReversedCents + offsetCents + clawedCents,
    allocations: out,
    policyVersion: POLICY_VERSION,
  };
}

/**
 * Claim escrowed royalties once a recipient is valid again: escrow
 * account debits, claimant credits (or accrues if still micro, with
 * allocation state saying accrued so refunds reverse it first).
 * Authorization: authenticated recipient self-claim, or caller-verified
 * admin/system actor — see contract inside. No production caller yet.
 * Escheatment after the claim window is a Phase 3 policy process;
 * escrow never becomes Concord revenue here.
 */
function claimRoyaltyEscrowInner(db, { recipientId, claimTo = null, actorId = null, authorized = false } = {}) {
  ensureRoyaltyTables(db);
  const target = claimTo || recipientId;
  if (!recipientId || !target) return { ok: false, error: "missing_recipient" };
  // Authorization contract (Audit 1 A5): no production caller yet, and
  // none may wire this without authentication. The claimant must be
  // the authenticated recipient (actorId === recipientId, claiming to
  // self), or a caller-verified admin/system actor (authorized:true
  // with the admin's actorId recorded on the ledger row) claiming to
  // a named target. Anything else refuses and escrow stays put.
  const selfClaim = actorId && actorId === recipientId && target === recipientId;
  const adminClaim = authorized === true && typeof actorId === "string" && actorId.length > 0;
  if (!selfClaim && !adminClaim) {
    return { ok: false, error: "escrow_claim_unauthorized" };
  }
  if (!isHumanRecipient(target)) {
    return { ok: false, error: "invalid_claim_target" };
  }
  const rows = db.prepare(
    `SELECT * FROM royalty_allocations
     WHERE recipient_id = ? AND escrow_cents > 0 ORDER BY created_at, id`).all(recipientId);
  const escrowed = rows.reduce((s, r) => s + r.escrow_cents, 0);
  if (escrowed <= 0) return { ok: true, claimedCents: 0 };
  // Bounded by what the escrow account holds (A1): unfunded escrow
  // state stays escrowed rather than minting to the claimant.
  const total = Math.min(escrowed, availableCents(db, ROYALTY_ESCROW_ACCOUNT_ID));
  if (total <= 0) return { ok: true, claimedCents: 0, unfundedEscrowCents: escrowed };
  const priorAccrued = accrualCents(db, target);
  const creditNow = priorAccrued + total >= MICRO_ACCRUAL_THRESHOLD_CENTS;
  // The fee follows the credit: a claim that only accrues is charged later.
  const claimFeeCents = creditNow ? royaltyPayoutFeeCents(total) : 0;
  let releaseFeeCents = 0;
  const entries = [{
    id: generateTxId(), type: "ROYALTY_PAYOUT",
    from: ROYALTY_ESCROW_ACCOUNT_ID,
    to: creditNow ? target : ROYALTY_ACCRUAL_ACCOUNT_ID,
    amount: dollars(total), fee: dollars(claimFeeCents), net: dollars(total - claimFeeCents),
    status: "complete", refId: `royalty_escrow_claim:${recipientId}`,
    metadata: {
      role: creditNow ? "royalty" : "royalty_accrual", recipientId,
      escrowClaim: true, claimTo: target, claimActorId: actorId,
      claimAuthorized: adminClaim && !selfClaim,
    },
  }];
  if (claimFeeCents > 0) entries.push(payoutFeeEntry(entries[0], claimFeeCents));
  if (creditNow && priorAccrued > 0) {
    const released = Math.min(priorAccrued,
      availableCents(db, ROYALTY_ACCRUAL_ACCOUNT_ID, entries));
    if (released > 0) {
      releaseFeeCents = royaltyPayoutFeeCents(total + released) - claimFeeCents;
      const release = {
        id: generateTxId(), type: "ROYALTY_PAYOUT",
        from: ROYALTY_ACCRUAL_ACCOUNT_ID, to: target,
        amount: dollars(released), fee: dollars(releaseFeeCents), net: dollars(released - releaseFeeCents),
        status: "complete", refId: `royalty_escrow_claim:${recipientId}`,
        metadata: { role: "royalty", recipientId, accrualRelease: true },
      };
      entries.push(release);
      if (releaseFeeCents > 0) entries.push(payoutFeeEntry(release, releaseFeeCents));
      releaseAccruedAllocations(db, target, released);
    }
    setAccrual(db, target, priorAccrued - released);
  } else if (!creditNow) {
    setAccrual(db, target, priorAccrued + total);
  }
  recordTransactionBatch(db, entries);
  // State honesty (A5): a micro claim ACCRUES — rows move escrow ->
  // accrued (not credited), so a later refund reverses the claimed
  // accrual first. Only a >= $1 claim credits. FIFO per row; any
  // unfunded remainder stays escrowed.
  let left = total;
  for (const row of rows) {
    if (left <= 0) break;
    const move = Math.min(left, row.escrow_cents);
    const escrowLeft = row.escrow_cents - move;
    db.prepare(
      `UPDATE royalty_allocations
       SET escrow_cents = ?,
           credited_cents = credited_cents + ?,
           accrued_cents = accrued_cents + ?,
           claimed_to = ?,
           status = ?
       WHERE id = ?`).run(
      escrowLeft,
      creditNow ? move : 0,
      creditNow ? 0 : move,
      target,
      escrowLeft > 0 ? "escrow" : (creditNow ? "credited" : "accrued"),
      row.id);
    left -= move;
  }
  return {
    ok: true, claimedCents: total, credited: creditNow,
    payoutFeeCents: claimFeeCents + releaseFeeCents,
    accruedCents: creditNow ? 0 : total,
    ...(total < escrowed ? { unfundedEscrowCents: escrowed - total } : {}),
  };
}

// ── Transactional entry points (Audit 1 A1) ─────────────────────────
// Every settle/reverse/claim runs as ONE db.transaction (a savepoint
// when the caller already holds a transaction — creative, macro/music
// outer settle). A throw anywhere rolls back allocation/accrual/offset
// state AND ledger rows together, so a failed settle leaves nothing
// and a retry with the same sourceTxId settles exactly once.
export function settleRoyaltyAllocations(db, opts = {}) {
  ensureRoyaltyTables(db);
  return db.transaction(() => settleRoyaltyAllocationsInner(db, opts))();
}
export function reverseRoyalties(db, opts = {}) {
  ensureRoyaltyTables(db);
  return db.transaction(() => reverseRoyaltiesInner(db, opts))();
}
export function claimRoyaltyEscrow(db, opts = {}) {
  ensureRoyaltyTables(db);
  return db.transaction(() => claimRoyaltyEscrowInner(db, opts))();
}
