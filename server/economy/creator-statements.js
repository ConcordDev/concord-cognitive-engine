// server/economy/creator-statements.js
//
// Phase 2b-2 — creator statements, records export, shop export,
// account-closure export (amendment B + exit principle).
//
// ONE SOURCE OF TRUTH: every figure derives from the canonical
// records — economy_ledger legs, royalty_allocations,
// economy_withdrawals. Purchases/listings appear only as shop
// records, never as statement totals (lenses are views, not
// independent economy totals).
//
// Statement chain (integer cents): gross sales -> marketplace fee ->
// royalties paid -> seller proceeds (net payable for the period);
// seller balance (current, labelled); cash-out gross/fee/net;
// taxes shown SEPARATELY, never blended into net payable and never
// invented — Concord records no tax leg on CC sales, so the tax
// line states that basis honestly.
//
// Exports are read-only. Tax identifiers and emails are excluded
// by key-pattern scrub (tax/ssn/tin/ein/vat/national-insurance and
// email/gmail key families, camelCase/separator/concatenated
// variants incl. concatenated ssn/tin/ein and mail-address
// spellings; JSON-string columns parsed and scrubbed recursively
// to bounded depth, fail-closed, never raw). Account
// closure export deletes nothing: financial history is retained,
// identity tombstoning is a separate act, and a positive outstanding
// balance stays payable to the creator (or escheats) — never
// Concord revenue.
import { getBalance } from "./balances.js";
import { earnedWithdrawableBalance } from "./withdrawals.js";
import { POLICY_VERSION } from "./policy-registry.js";

const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);

function tableExists(db, name) {
  try {
    return !!db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
    ).get(name);
  } catch { return false; }
}

function rows(db, sql, ...args) {
  try { return db.prepare(sql).all(...args); } catch { return []; }
}

function periodClause(from, to, column = "created_at") {
  const clauses = [];
  const args = [];
  if (from) { clauses.push(`${column} >= ?`); args.push(from); }
  if (to) { clauses.push(`${column} <= ?`); args.push(to); }
  return { sql: clauses.length ? ` AND ${clauses.join(" AND ")}` : "", args };
}

// Export scrub (Audit 1 D5, Audit 2 D5-residual, Audit 3
// D5-residual-2): tax identifiers and customer emails never
// export. This is a key-PATTERN denylist, stated as such in the
// export basis — it covers the tax/ssn/tin/ein/vat/
// national-insurance and email/gmail key families under
// camelCase, separator and concatenated spellings (tax_id_number,
// tax_number, federal_tax_number, tax_registration_number,
// tax_code, identifier_tax, vat_id, vat_number,
// national_insurance_number, ssn_last4, ein_number,
// taxpayerIdentificationNumber, taxIdentifier, ssn_encrypted,
// payeeTin, buyerEmail, customer_email, gmail_address, and the
// fully concatenated ssnnumber/ssnlast4/tinnumber/einnumber/
// mailaddress shapes), while innocent keys (listing, settings,
// title, maintenance, tax_rate, vat_rate, tax_amount_cents,
// email_notifications_enabled, national_insurance_rate) survive:
// ssn/tin/ein match as whole tokens or in anchored concatenated
// patterns (identifier suffix required, so listing/settings —
// "tin" inside a longer innocent word — never match), tax/vat
// need an identifier word beside them, national-insurance needs
// both words, and notification/rate flags carry no identifier.
const SCRUB_MAX_DEPTH = 16;
// Sensitive-pattern rules over already-tokenized key tokens.
// national_insurance_rate exactly (joined form, camelCase
// included) is an innocent rate and never sensitive.
function hasSensitiveExportPattern(tokens) {
  const joined = tokens.join("");
  const has = (...ts) => ts.some((t) => tokens.includes(t));
  if (joined === "nationalinsurancerate") return false;
  if (has("ssn", "tin", "ein")) return true;
  // Fully concatenated ssn/tin/ein/mail spellings with no
  // separator or camel hump (ssnnumber, ssnlast4, tinnumber,
  // einnumber, mailaddress). Anchored per token: the identifier
  // suffix must end the token, so innocent listing/settings
  // ("tin" inside a longer word, no identifier suffix) survive.
  for (const t of tokens) {
    if (/^[a-z]*?(?:ssn|tin|ein)(?:number|no|num|id|last4|lastfour|encrypted|identifier|identification|code|registration)s?$/.test(t)) return true;
    if (/^(?:number|no|num|id|identifier|identification)(?:ssn|tin|ein)s?$/.test(t)) return true;
    if (/^[a-z]*?mailaddr(?:ess)?(?:es|s)?$/.test(t)) return true;
  }
  if (joined.includes("taxid") || joined.includes("taxpayer")
      || joined.includes("socialsecurity")
      || joined.includes("identifiertax")) return true;
  // tax/vat + identifier word, either order (tax_number,
  // identifier_tax, vat_registration_number), plus concatenated
  // spellings with no separator or camel hump (taxnumber, vatid).
  const idWords = ["id", "number", "no", "num", "code",
    "registration", "identifier", "identification"];
  if (has("tax", "vat") && idWords.some((w) => tokens.includes(w))) return true;
  if (/tax(number|code|registration|identifier|no|num)/.test(joined)) return true;
  if (/vat(id|number|no|num|code|registration)/.test(joined)) return true;
  if ((has("national") && has("insurance"))
      || joined.includes("nationalinsurance")
      || joined.includes("socialinsurance")
      || ((has("ni") || has("sin")) && idWords.some((w) => tokens.includes(w)))) return true;
  if (joined.includes("email") || joined.includes("gmail")
      || joined.includes("googlemail") || has("mail")) return true;
  return false;
}

function isSensitiveExportKey(key) {
  const tokens = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  // Innocent flags/rates carry no identifier (Audit 3
  // D5-residual-2 over-scrub), but the spare is exact flag
  // shapes only (Audit 4 D5-residual-3): *_notifications or
  // *_notifications_enabled whose prefix is itself innocent
  // (a bare email/gmail token immediately before the suffix is
  // the flag's channel, email_notifications_enabled), plus
  // national_insurance_rate exactly. Email/gmail anywhere else
  // (notification_email, email_notification) and concatenated
  // spellings (ssnnumber_notifications, einnumber_rate) refuse
  // the spare and fall through to the sensitive rules.
  //
  // The prefix-innocence check strips flag layers ITERATIVELY
  // (Audit 5 D5-residual-4): tokenize once, then walk an end
  // index left past each trailing *_notifications(_enabled)
  // layer and its bare email/gmail channel token, if any. That
  // reaches the same innermost core the old one-level-at-a-time
  // recursion evaluated, in linear time and constant stack — a
  // pathological key (x + "_notifications" x5000 planted in
  // free-form metadata) scrubs without throwing instead of
  // overflowing the stack out of the export. If the innermost
  // core is innocent the flag is spared; if it is sensitive the
  // full key falls through to the sensitive rules, as before.
  let end = tokens.length;
  let strippedFlag = false;
  while (end > 0) {
    const suffix = tokens[end - 1] === "notifications" ? 1
      : (end >= 2 && tokens[end - 1] === "enabled"
        && tokens[end - 2] === "notifications") ? 2 : 0;
    if (!suffix) break;
    strippedFlag = true;
    end -= suffix;
    if (end > 0 && (tokens[end - 1] === "email"
        || tokens[end - 1] === "gmail")) end -= 1;
  }
  if (strippedFlag
      && !hasSensitiveExportPattern(tokens.slice(0, end))) return false;
  return hasSensitiveExportPattern(tokens);
}

export function scrubTaxIds(value, depth = 0) {
  // Bounded recursion, fail-closed: nesting beyond the bound is
  // omitted with a named marker, never exported raw.
  if (depth > SCRUB_MAX_DEPTH) {
    return "[omitted: nested beyond export scrub depth]";
  }
  if (Array.isArray(value)) return value.map((v) => scrubTaxIds(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSensitiveExportKey(k)) continue;
      out[k] = scrubTaxIds(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string") {
    // JSON-string columns (metadata_json from SELECT * purchases /
    // listings) export parsed-and-scrubbed, never raw (D5).
    // Double-encoded strings (a JSON string containing stringified
    // JSON, starting with a quote) recurse the same way, bounded
    // by SCRUB_MAX_DEPTH above (Audit 2 D5-residual).
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")
        || trimmed.startsWith('"')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object") {
          return scrubTaxIds(parsed, depth + 1);
        }
        if (typeof parsed === "string") return scrubTaxIds(parsed, depth + 1);
      } catch { /* not JSON: honest plain string below */ }
    }
  }
  return value;
}

function parseMeta(row) {
  let metadata = {};
  try { metadata = JSON.parse(row.metadata_json || "{}"); } catch { /* honest empty */ }
  const { metadata_json, ...rest } = row;
  return scrubTaxIds({ ...rest, metadata });
}

/**
 * Creator statement for a period (default: all time).
 * Sales = canonical MARKETPLACE_PURCHASE debit legs paying this
 * seller (covers marketplace/service/commission release/auction
 * release/creative/macro — one canonical shape since 2b-1).
 */
export function creatorStatement(db, userId, { from = null, to = null } = {}) {
  const p = periodClause(from, to);
  const sales = rows(db, `
    SELECT id, from_user_id, to_user_id, amount, fee, net, ref_id,
           metadata_json, created_at
    FROM economy_ledger
    WHERE type = 'MARKETPLACE_PURCHASE' AND to_user_id = ?
      AND from_user_id IS NOT NULL AND status = 'complete'
      AND json_extract(metadata_json, '$.role') = 'debit'${p.sql}
    ORDER BY created_at, id`, userId, ...p.args);

  // Royalties allocated in the period (allocation-date basis,
  // stated separately). The statement chain's royalties-paid total
  // is sale-linked below so period lines sum to period totals on
  // one basis (Audit 1 D3): a sale's royalty expense belongs to
  // the sale's period even if the allocation row is dated outside.
  const royAllocatedInPeriod = tableExists(db, "royalty_allocations")
    ? rows(db, `
        SELECT COALESCE(SUM(amount_cents),0) AS cents
        FROM royalty_allocations WHERE seller_id = ?${p.sql}`,
        userId, ...p.args)[0]?.cents || 0
    : 0;
  // Royalties received (credited + accrued + escrow states stated).
  const royRecvRows = tableExists(db, "royalty_allocations")
    ? rows(db, `
        SELECT COALESCE(SUM(credited_cents),0) AS credited,
               COALESCE(SUM(accrued_cents),0) AS accrued,
               COALESCE(SUM(escrow_cents),0) AS escrow,
               COALESCE(SUM(amount_cents),0) AS total
        FROM royalty_allocations WHERE recipient_id = ?${p.sql}`,
        userId, ...p.args)[0]
    : null;

  const withdrawals = tableExists(db, "economy_withdrawals")
    ? rows(db, `
        SELECT id, amount, fee, net, status, created_at, processed_at
        FROM economy_withdrawals
        WHERE user_id = ? AND status = 'complete'${p.sql}
        ORDER BY created_at`, userId, ...p.args)
    : [];

  const grossSalesCents = sales.reduce((s, r) => s + cents(r.amount), 0);
  const marketplaceFeeCents = sales.reduce((s, r) => s + cents(r.fee), 0);
  const balance = getBalance(db, userId);
  let earnedEligibleCents = 0;
  try {
    earnedEligibleCents = cents(earnedWithdrawableBalance(db, userId).eligible);
  } catch { /* minimal build: honest 0 with basis below */ }

  // Per-line royalties link allocations to the sale by every key
  // both sides actually carry (Audit 1 D3): allocation
  // source_tx_id has historically been the sale ref_id (engine
  // default, lens wiring), the purchaseId (creative rail:
  // refId creative:<purchaseId>), the batchId (marketplace
  // service), or the debit leg id (creator-economy routes). The
  // sale leg carries all of them: ref_id, metadata.purchaseId,
  // metadata.batchId, and its own id.
  const royBySource = new Map();
  if (tableExists(db, "royalty_allocations")) {
    for (const r of rows(db, `
      SELECT source_tx_id, COALESCE(SUM(amount_cents),0) AS cents
      FROM royalty_allocations WHERE seller_id = ?
      GROUP BY source_tx_id`, userId)) {
      if (r.source_tx_id) royBySource.set(r.source_tx_id, r.cents);
    }
  }
  const lines = sales.map((r) => {
    const meta = parseMeta(r).metadata || {};
    const keys = [...new Set([r.ref_id, meta.purchaseId, meta.batchId, r.id]
      .filter((k) => typeof k === "string" && k))];
    const lineRoyalties = keys.reduce(
      (s, k) => s + (royBySource.get(k) || 0), 0);
    return {
      date: r.created_at,
      refId: r.ref_id,
      payerId: r.from_user_id,
      grossCents: cents(r.amount),
      feeCents: cents(r.fee),
      royaltiesCents: lineRoyalties,
      netProceedsCents: cents(r.net) - lineRoyalties,
      contentId: meta.contentId || meta.artifactId || meta.dtuId || null,
      canonicalType: meta.canonicalType || null,
    };
  });
  // Sale-linked royalties total: lines sum to totals by construction.
  const royPaid = lines.reduce((s, l) => s + l.royaltiesCents, 0);
  const sellerProceedsCents = grossSalesCents - marketplaceFeeCents - royPaid;

  // Refunds (Audit 1 D4): canonical REFUND debit legs in period.
  // Escrow hold returns (hold_refund / commission / bounty escrow
  // refunds from __ESCROW__) are the user's own held funds coming
  // back, not sale refunds, and never enter here.
  const refundRows = rows(db, `
    SELECT id, from_user_id, to_user_id, amount, ref_id,
           metadata_json, created_at
    FROM economy_ledger
    WHERE type = 'REFUND' AND status = 'complete'
      AND (from_user_id = ? OR to_user_id = ?)
      AND json_extract(metadata_json, '$.role') = 'debit'${p.sql}
    ORDER BY created_at, id`, userId, userId, ...p.args);
  const refundLines = [];
  for (const r of refundRows) {
    const meta = parseMeta(r).metadata || {};
    const escrowReturn = r.from_user_id === "__ESCROW__"
      || meta.phase === "hold_refund"
      || (meta.phase === "refund"
        && ["commission", "bounty", "marketplace"].includes(meta.canonicalType));
    if (escrowReturn) continue;
    const given = r.from_user_id === userId;
    refundLines.push({
      date: r.created_at,
      refId: r.ref_id,
      direction: given ? "given" : "received",
      counterpartyId: given ? r.to_user_id : r.from_user_id,
      amountCents: cents(r.amount),
      originalRefId: meta.originalRefId || null,
    });
  }
  const refundsGivenCents = refundLines
    .filter((l) => l.direction === "given")
    .reduce((s, l) => s + l.amountCents, 0);
  const refundsReceivedCents = refundLines
    .filter((l) => l.direction === "received")
    .reduce((s, l) => s + l.amountCents, 0);

  return {
    ok: true,
    userId,
    period: { from, to },
    generatedAt: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
    basis:
      "Derived from canonical economy_ledger sale legs, royalty_allocations " +
      "and economy_withdrawals only. Seller balance and earned-eligible are " +
      "current (not period-scoped); all other totals are period-scoped. " +
      "Royalties paid are sale-linked (a sale's royalty expense belongs to " +
      "the sale's period; allocation-date activity is stated separately as " +
      "royaltiesAllocatedInPeriodCents). Net payable is seller proceeds " +
      "minus refunds given; refunds received are purchase-side and stated " +
      "separately, never blended into creator proceeds. Escrow hold " +
      "returns are not sale refunds.",
    totals: {
      grossSalesCents,
      marketplaceFeeCents,
      royaltiesPaidCents: royPaid,
      royaltiesAllocatedInPeriodCents: royAllocatedInPeriod,
      sellerProceedsCents,
      refundsGivenCents,
      refundsReceivedCents,
      royaltiesReceivedCents: royRecvRows?.total || 0,
      royaltiesCreditedCents: royRecvRows?.credited || 0,
      royaltiesAccruedCents: royRecvRows?.accrued || 0,
      royaltiesEscrowCents: royRecvRows?.escrow || 0,
      cashOutGrossCents: withdrawals.reduce((s, w) => s + cents(w.amount), 0),
      cashOutFeeCents: withdrawals.reduce((s, w) => s + cents(w.fee), 0),
      cashOutNetCents: withdrawals.reduce((s, w) => s + cents(w.net), 0),
    },
    sellerBalanceCents: cents(balance.balance),
    earnedEligibleCents,
    taxes: {
      amountCents: 0,
      status: "not_collected_by_concord_on_cc_sales",
      basis:
        "No tax leg is recorded in the canonical ledger for Concord Coin " +
        "sales. Taxes are shown separately, never blended into net " +
        "payable, and never estimated here; creators remain responsible " +
        "for their own tax reporting from these records.",
    },
    netPayableCents: sellerProceedsCents - refundsGivenCents,
    lines,
    refundLines,
    withdrawals: withdrawals.map((w) => ({
      id: w.id, date: w.processed_at || w.created_at, status: w.status,
      grossCents: cents(w.amount), feeCents: cents(w.fee), netCents: cents(w.net),
    })),
  };
}

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function statementToCsv(statement) {
  const out = [];
  out.push(["date", "kind", "ref_id", "counterparty_id", "gross_cents",
    "fee_cents", "royalties_cents", "net_proceeds_cents",
    "content_id"].join(","));
  for (const l of statement.lines) {
    out.push([l.date, "sale", l.refId, l.payerId, l.grossCents, l.feeCents,
      l.royaltiesCents, l.netProceedsCents, l.contentId].map(csvCell).join(","));
  }
  // Refund rows (Audit 1 D4): given reduces net payable (negative
  // net), received is purchase-side and stated separately.
  for (const l of statement.refundLines || []) {
    out.push([l.date, `refund_${l.direction}`, l.refId, l.counterpartyId,
      l.amountCents, 0, 0,
      l.direction === "given" ? -l.amountCents : l.amountCents,
      l.originalRefId].map(csvCell).join(","));
  }
  out.push("");
  out.push("summary_cents,value");
  const t = statement.totals;
  const summary = [
    ["gross_sales_cents", t.grossSalesCents],
    ["marketplace_fee_cents", t.marketplaceFeeCents],
    ["royalties_paid_cents", t.royaltiesPaidCents],
    ["seller_proceeds_cents", t.sellerProceedsCents],
    ["refunds_given_cents", t.refundsGivenCents ?? 0],
    ["refunds_received_cents", t.refundsReceivedCents ?? 0],
    ["royalties_received_cents", t.royaltiesReceivedCents],
    ["seller_balance_cents_current", statement.sellerBalanceCents],
    ["cash_out_gross_cents", t.cashOutGrossCents],
    ["cash_out_fee_cents", t.cashOutFeeCents],
    ["cash_out_net_cents", t.cashOutNetCents],
    ["taxes_separate_cents", statement.taxes.amountCents],
    ["net_payable_cents", statement.netPayableCents],
  ];
  for (const [k, v] of summary) out.push(`${k},${v}`);
  out.push(`policy_version,${csvCell(statement.policyVersion)}`);
  return out.join("\n") + "\n";
}

/** Complete records export for the account owner (exit principle). */
export function completeRecordsExport(db, userId) {
  const ledger = rows(db, `
    SELECT * FROM economy_ledger
    WHERE from_user_id = ? OR to_user_id = ?
    ORDER BY created_at, id`, userId, userId).map(parseMeta);
  const withdrawals = tableExists(db, "economy_withdrawals")
    ? rows(db, "SELECT * FROM economy_withdrawals WHERE user_id = ? ORDER BY created_at", userId)
    : [];
  const royaltiesPaid = tableExists(db, "royalty_allocations")
    ? rows(db, "SELECT * FROM royalty_allocations WHERE seller_id = ? ORDER BY created_at", userId)
    : [];
  const royaltiesReceived = tableExists(db, "royalty_allocations")
    ? rows(db, "SELECT * FROM royalty_allocations WHERE recipient_id = ? ORDER BY created_at", userId)
    : [];
  const purchasesAsSeller = tableExists(db, "purchases")
    ? rows(db, "SELECT * FROM purchases WHERE seller_id = ? ORDER BY created_at", userId)
    : [];
  const purchasesAsBuyer = tableExists(db, "purchases")
    ? rows(db, "SELECT * FROM purchases WHERE buyer_id = ? ORDER BY created_at", userId)
    : [];
  const absentSources = ["economy_withdrawals", "royalty_allocations", "purchases"]
    .filter((t) => !tableExists(db, t));
  return scrubTaxIds({
    ok: true,
    userId,
    generatedAt: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
    basis:
      "Complete canonical records for this account. Tax identifiers and " +
      "emails are excluded by key-pattern scrub (tax/ssn/tin/ein/vat/" +
      "national-insurance and email/gmail key families, incl. camelCase, " +
      "separator and concatenated variants, incl. concatenated ssn/tin/ein " +
      "and mail-address spellings; JSON-string columns parsed " +
      "and scrubbed recursively to bounded depth, never raw). Absent " +
      "sources (minimal builds) are named, not faked.",
    absentSources,
    statement: creatorStatement(db, userId, {}),
    ledger,
    withdrawals,
    royaltiesPaid,
    royaltiesReceived,
    purchasesAsSeller,
    purchasesAsBuyer,
  });
}

/** Shop export: products / customers / orders / records (exit). */
export function shopExport(db, userId) {
  const products = [];
  if (tableExists(db, "marketplace_economy_listings")) {
    for (const r of rows(db,
      "SELECT * FROM marketplace_economy_listings WHERE seller_id = ? ORDER BY created_at", userId)) {
      products.push({ source: "marketplace_economy_listings", ...r });
    }
  }
  if (tableExists(db, "marketplace_listings")) {
    for (const r of rows(db,
      "SELECT * FROM marketplace_listings WHERE owner_user_id = ? ORDER BY created_at", userId)) {
      products.push({ source: "marketplace_listings", ...r });
    }
  }
  if (tableExists(db, "creative_artifacts")) {
    for (const r of rows(db,
      `SELECT id, creator_id, type, title, description, license_type,
              marketplace_status, price, purchase_count, created_at
       FROM creative_artifacts WHERE creator_id = ? ORDER BY created_at`, userId)) {
      products.push({ source: "creative_artifacts", ...r });
    }
  }

  const orders = tableExists(db, "purchases")
    ? rows(db, "SELECT * FROM purchases WHERE seller_id = ? ORDER BY created_at", userId)
    : [];
  const ledgerSales = rows(db, `
    SELECT id, from_user_id AS buyer_id, amount, fee, net, ref_id, created_at
    FROM economy_ledger
    WHERE type = 'MARKETPLACE_PURCHASE' AND to_user_id = ?
      AND from_user_id IS NOT NULL AND status = 'complete'
      AND json_extract(metadata_json, '$.role') = 'debit'
    ORDER BY created_at`, userId);

  const customerIds = new Set([
    ...orders.map((o) => o.buyer_id),
    ...ledgerSales.map((o) => o.buyer_id),
  ].filter(Boolean));
  const customers = [...customerIds].map((customerId) => {
    let username = null;
    if (tableExists(db, "users")) {
      username = rows(db, "SELECT username FROM users WHERE id = ?", customerId)[0]?.username || null;
    }
    // Customer email is never exported (privacy basis stated below).
    return { customerId, username };
  });

  return scrubTaxIds({
    ok: true,
    userId,
    generatedAt: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
    exitPrinciple:
      "Exit principle: a creator can take their shop with them — products, " +
      "customers (ids/usernames only, never emails), orders and complete " +
      "records export in full, so leaving Concord never strands the business.",
    products,
    customers,
    orders,
    ledgerSales,
    records: {
      statement: creatorStatement(db, userId, {}),
      completeRecords: completeRecordsExport(db, userId),
    },
  });
}

/**
 * Account-closure export shape. Read-only: performs no deletion and
 * no closure. Financial history is retained (ledger rows are never
 * deleted); a positive outstanding balance remains payable to the
 * creator via earned cash-out, or escheats under applicable law —
 * never Concord revenue. A negative balance is shown honestly as a
 * receivable/offset.
 */
export function accountClosureExport(db, userId) {
  const statement = creatorStatement(db, userId, {});
  const pendingWithdrawals = tableExists(db, "economy_withdrawals")
    ? rows(db, `SELECT id, amount, fee, net, status, created_at
        FROM economy_withdrawals
        WHERE user_id = ? AND status IN ('pending','approved','processing')
        ORDER BY created_at`, userId)
    : [];
  const balanceCents = statement.sellerBalanceCents;
  return scrubTaxIds({
    ok: true,
    userId,
    generatedAt: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
    outstanding: {
      balanceCents,
      earnedEligibleCents: statement.earnedEligibleCents,
      royaltyAccruedCents: statement.totals.royaltiesAccruedCents,
      royaltyEscrowCents: statement.totals.royaltiesEscrowCents,
      pendingWithdrawals: pendingWithdrawals.map((w) => ({
        id: w.id, status: w.status, grossCents: cents(w.amount),
        feeCents: cents(w.fee), netCents: cents(w.net), createdAt: w.created_at,
      })),
    },
    handling: {
      financialHistory:
        "Retained: canonical ledger, royalty and withdrawal records are " +
        "never deleted on closure; identity is tombstoned separately.",
      positiveBalance:
        "Payable to the creator through earned cash-out before closure, " +
        "or held/escheated under applicable unclaimed-property law — " +
        "never Concord revenue.",
      negativeBalance:
        "Shown as a receivable and offset against future earnings; " +
        "closure does not erase it.",
      accruedRoyalties:
        "Accrued micro-royalties never expire and remain payable at the " +
        "$1 threshold or on closure settlement.",
    },
    records: completeRecordsExport(db, userId),
    shop: shopExport(db, userId),
  });
}
