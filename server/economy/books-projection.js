// server/economy/books-projection.js
//
// Phase 2b-3 — canonical ledger events -> Day Book journal entries.
//
// ONE SOURCE OF TRUTH: the economy ledger is the record; the Day
// Book entry is a projection of it (deduped by stable sourceId),
// never an independent economy total. Lenses are views.
//
// User-perspective double-entry, integer cents, always balanced:
//   sale             Dr 1020 Concord Balance (proceeds)
//                    Dr 6400 Marketplace Fees, Dr 6410 Royalty Expense
//                    Cr 4000 Sales Revenue (gross)
//   royalty_received Dr 1020 / Cr 4100 Royalty Income
//   royalty_paid     Dr 6410 / Cr 1020 (standalone distribution)
//   refund_given     Dr 4010 Sales Returns / Cr 1020
//   refund_received  Dr 1020 / Cr 4010
//   withdrawal       Dr 1000 Cash (net) + Dr 6420 Cash-out Fees
//                    Cr 1020 (gross)
//   tip_received     Dr 1020 / Cr 4020 Tip Income
//   tip_given        Dr 6450 Tips Given / Cr 1020
//   escrow_hold      Dr 1030 Escrow Receivable / Cr 1020
//   escrow_release   Dr 1020 / Cr 4100 (bounty claim income)
//   escrow_refund    Dr 1020 / Cr 1030 (own hold returned — never
//                    4010 sales returns)
//   payer relief     Dr 6470 Content Purchases (6460 Bounty
//                    Expense for bounties) / Cr 1030 — the payer's
//                    escrow loop closes when escrow releases to
//                    the payee (Audit 1 D6); matched to the payer's
//                    own hold token-first (metadata id / ref
//                    entity), escrowPayerId stamp as fallback only
//                    when no token-matched hold exists, capped at
//                    the hold's unrefunded remainder (Audit 2
//                    D6-residual: stamp-first matching was order-
//                    dependent across concurrent escrows; Audit 3
//                    D6-residual-2: person-id keys — creatorId,
//                    buyerId, sellerId, userId, payerId, payeeId
//                    etc. — are not entity tokens, and relief
//                    takes the most-specific token match, so a
//                    shared non-entity token cannot consume the
//                    wrong concurrent hold either).
//   purchase         Dr 6470 Content Purchases / Cr 1020
//   expense          Dr 6400 / Cr 1020 (standalone fee leg)
//
// Groups that cannot be classified are skipped with a reason —
// never guessed into the books.
import { POLICY_VERSION } from "./policy-registry.js";

export const PROJECTION_ACCOUNTS = [
  { code: "1000", name: "Cash", category: "asset" },
  { code: "1020", name: "Concord Balance", category: "asset" },
  { code: "1030", name: "Escrow Receivable", category: "asset" },
  { code: "4000", name: "Sales Revenue", category: "revenue" },
  { code: "4010", name: "Sales Returns", category: "revenue" },
  { code: "4020", name: "Tip Income", category: "revenue" },
  { code: "4100", name: "Royalty Income", category: "revenue" },
  { code: "6400", name: "Marketplace Fees", category: "expense" },
  { code: "6410", name: "Royalty Expense", category: "expense" },
  { code: "6420", name: "Cash-out Fees", category: "expense" },
  { code: "6450", name: "Tips Given", category: "expense" },
  { code: "6460", name: "Bounty Expense", category: "expense" },
  { code: "6470", name: "Content Purchases", category: "expense" },
];

const cents = (d) => Math.round((Number(d) || 0) * 100);
const line = (accountCode, debitCents, creditCents, memo) =>
  ({ accountCode, debitCents, creditCents, memo });

// Link tokens a hold leg and its release leg both carry: metadata
// entity ids (commissionRequestId, bountyId, houseCommissionId,
// auctionId, buyOrderId...) and ref_id entity segments
// (escrow_hold:req1 / escrow_release:req1, auction_hold:auc1:bid1 /
// auction_settle:auc1, bounty_escrow:bnt1 / bounty_claim:bnt1:x).
// Person-id keys are NOT entity tokens (Audit 3 D6-residual-2):
// creatorId/buyerId/sellerId/userId/payerId/payeeId/posterId/
// clientId and kin name a person shared across concurrent
// escrows, so matching on them reintroduces order-dependent
// relief. A key is a person id when its stem's last word is a
// person role (escrowPayerId, buyerUserId, commissionCreatorId);
// entity stems (commissionRequestId, houseCommissionId,
// solutionDtuId) keep matching. batchId is shared, also excluded.
const PERSON_ID_ROLES = new Set([
  "creator", "buyer", "seller", "user", "payer", "payee", "poster",
  "client", "claimer", "recipient", "author", "owner", "customer",
  "vendor", "bidder", "winner", "holder", "member", "sender",
  "receiver", "participant",
]);
function isPersonIdKey(key) {
  const stem = String(key).replace(/[_-]?id$/i, "");
  const words = stem
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return PERSON_ID_ROLES.has(words[words.length - 1]);
}
function legTokens(row, meta) {
  const tokens = new Set();
  for (const [k, v] of Object.entries(meta || {})) {
    if (/id$/i.test(k) && k !== "batchId" && !isPersonIdKey(k)
        && typeof v === "string" && v.length >= 2) tokens.add(v);
  }
  if (row.ref_id) {
    const segments = row.ref_id.split(":").slice(1).filter(Boolean);
    for (const s of segments) if (s.length >= 2) tokens.add(s);
    if (segments.length > 1) tokens.add(segments.join(":"));
  }
  return tokens;
}

function groupKey(row, meta) {
  let ref = row.ref_id || null;
  if (ref) ref = ref.replace(/:royalties$/, "");
  if (ref) return ref;
  if (meta.purchaseId) return `purchase:${meta.purchaseId}`;
  if (meta.batchId) return `batch:${meta.batchId}`;
  return `row:${row.id}`;
}

/**
 * Project canonical ledger events for one user into journal-entry
 * proposals. Read-only. Returns { entries, skipped }.
 */
export function projectLedgerEvents(db, userId, { from = null, to = null } = {}) {
  const clauses = ["status = 'complete'", "(from_user_id = ? OR to_user_id = ?)"];
  const args = [userId, userId];
  if (from) { clauses.push("created_at >= ?"); args.push(from); }
  if (to) { clauses.push("created_at <= ?"); args.push(to); }
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT id, type, from_user_id, to_user_id, amount, fee, net,
             metadata_json, created_at, ref_id
      FROM economy_ledger WHERE ${clauses.join(" AND ")}
      ORDER BY created_at, id`).all(...args);
  } catch { return { entries: [], skipped: [{ group: null, reason: "economy_ledger unavailable" }] }; }

  // Royalty allocations paid by this seller, keyed by source sale ref,
  // so the sale entry carries its royalty expense leg.
  const royBySource = new Map();
  try {
    for (const r of db.prepare(`
      SELECT source_tx_id, COALESCE(SUM(amount_cents),0) AS cents
      FROM royalty_allocations WHERE seller_id = ? GROUP BY source_tx_id`).all(userId)) {
      royBySource.set(r.source_tx_id, r.cents);
    }
  } catch { /* allocations table absent on minimal builds */ }

  const groups = new Map();
  for (const row of rows) {
    let meta = {};
    try { meta = JSON.parse(row.metadata_json || "{}"); } catch { /* honest empty */ }
    const key = groupKey(row, meta);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ row, meta });
  }

  const entries = [];
  const skipped = [];
  const holds = []; // payer escrow holds, for D6 relief matching
  const escrowRefunds = []; // own-hold returns; decrement remainders
  const push = (group, kind, date, memo, lines) => {
    const clean = lines.filter((l) => l.debitCents > 0 || l.creditCents > 0);
    const td = clean.reduce((s, l) => s + l.debitCents, 0);
    const tc = clean.reduce((s, l) => s + l.creditCents, 0);
    if (clean.length < 2 || td !== tc || td === 0) {
      skipped.push({ group, reason: `unbalanced or empty projection for ${kind}` });
      return;
    }
    entries.push({
      source: "economy-ledger",
      sourceId: `economy:${group}:${kind}`,
      date: String(date || "").slice(0, 10),
      memo, kind, lines: clean,
      policyVersion: POLICY_VERSION,
    });
  };

  for (const [group, legs] of groups) {
    const debitLeg = legs.find((l) => l.meta.role === "debit")
      || legs.find((l) => l.row.from_user_id && l.row.to_user_id);
    const debit = debitLeg?.row;
    const date = (debit || legs[0].row).created_at;
    const types = new Set(legs.map((l) => l.row.type));
    const canonicalType = legs.map((l) => l.meta.canonicalType).find(Boolean) || null;
    const phase = legs.map((l) => l.meta.phase).find(Boolean) || null;

    // Sale where user is seller: debit leg pays user.
    if (types.has("MARKETPLACE_PURCHASE") && debit?.to_user_id === userId
        && debit.from_user_id && debit.from_user_id !== "__ESCROW__") {
      const gross = cents(debit.amount);
      const fee = cents(debit.fee);
      // Link allocations by every key both sides carry (Audit 1
      // D3): source_tx_id may be the sale ref, purchaseId
      // (creative rail), batchId, or debit leg id.
      const royKeys = [...new Set([group, debit.ref_id,
        debitLeg?.meta?.purchaseId, debitLeg?.meta?.batchId, debit.id]
        .filter((k) => typeof k === "string" && k))];
      const royalties = royKeys.reduce(
        (s, k) => s + (royBySource.get(k) || 0), 0);
      const proceeds = gross - fee - royalties;
      push(group, "sale", date, `Concord sale ${group}`, [
        line("1020", proceeds, 0, "Seller proceeds"),
        line("6400", fee, 0, "Marketplace fee 4%"),
        line("6410", royalties, 0, "Royalties paid"),
        line("4000", 0, gross, "Gross sale"),
      ]);
      continue;
    }
    // Escrow release to seller is the sale (auction/buy-order/
    // commission). The seller never held the escrow receivable —
    // that is the payer's 1030, relieved on the payer's books
    // (D6) — so the payee books revenue like a direct sale.
    if (types.has("MARKETPLACE_PURCHASE") && debit?.to_user_id === userId
        && debit.from_user_id === "__ESCROW__") {
      const gross = cents(debit.amount);
      const fee = cents(debit.fee);
      const royKeys = [...new Set([group, debit.ref_id,
        debitLeg?.meta?.purchaseId, debitLeg?.meta?.batchId, debit.id]
        .filter((k) => typeof k === "string" && k))];
      const royalties = royKeys.reduce(
        (s, k) => s + (royBySource.get(k) || 0), 0);
      push(group, "sale", date, `Concord escrow release sale ${group}`, [
        line("1020", gross - fee - royalties, 0, "Seller proceeds"),
        line("6400", fee, 0, "Marketplace fee 4%"),
        line("6410", royalties, 0, "Royalties paid"),
        line("4000", 0, gross, "Gross sale"),
      ]);
      continue;
    }
    // Purchase where user is buyer.
    if (types.has("MARKETPLACE_PURCHASE") && debit?.from_user_id === userId) {
      const gross = cents(debit.amount);
      push(group, "purchase", date, `Concord purchase ${group}`, [
        line("6470", gross, 0, "Content purchase"),
        line("1020", 0, gross, "Paid from Concord balance"),
      ]);
      continue;
    }
    // Withdrawal.
    if (types.has("WITHDRAWAL") && debit?.from_user_id === userId) {
      const gross = cents(debit.amount);
      const fee = cents(debit.fee);
      push(group, "withdrawal", date, `Concord cash-out ${group}`, [
        line("1000", gross - fee, 0, "Cash received"),
        line("6420", fee, 0, "Cash-out fee 2%"),
        line("1020", 0, gross, "Concord balance withdrawn"),
      ]);
      continue;
    }
    // Refund. An escrow-origin refund is the user's own hold
    // coming back: Cr 1030 Escrow Receivable, never invented
    // 4010 sales returns (Audit 1 D6).
    if (types.has("REFUND") && debit) {
      const amount = cents(debit.amount);
      if (debit.from_user_id === "__ESCROW__" && debit.to_user_id === userId) {
        push(group, "escrow_refund", date, `Concord escrow hold returned ${group}`, [
          line("1020", amount, 0, "Hold returned to Concord balance"),
          line("1030", 0, amount, "Escrow receivable relieved"),
        ]);
        // The refunded hold's remainder must decrement (Audit 2
        // D6-residual) so it cannot fund a later payer relief.
        // Applied chronologically with releases below, not here:
        // a release dated before the refund still relieves first.
        escrowRefunds.push({
          tokens: legTokens(debit, debitLeg?.meta),
          amountCents: amount, date: debit.created_at, id: debit.id,
        });
      } else if (debit.from_user_id === userId) {
        push(group, "refund_given", date, `Concord refund given ${group}`, [
          line("4010", amount, 0, "Sales returns"),
          line("1020", 0, amount, "Refunded from Concord balance"),
        ]);
      } else if (debit.to_user_id === userId) {
        push(group, "refund_received", date, `Concord refund received ${group}`, [
          line("1020", amount, 0, "Refund to Concord balance"),
          line("4010", 0, amount, "Purchase reversal"),
        ]);
      }
      continue;
    }
    // Royalty received (credited rows to user).
    const royaltyCredits = legs.filter((l) =>
      l.row.type === "ROYALTY_PAYOUT" && l.row.to_user_id === userId
      && ["royalty", "creative_royalty_cascade"].includes(l.meta.role));
    if (royaltyCredits.length) {
      const amount = royaltyCredits.reduce((s, l) => s + cents(l.row.net), 0);
      // If this group already booked as the user's sale, royalty
      // credits to the seller would double-count; seller royalty
      // expense is on the sale entry. Recipients book income here.
      push(group, "royalty_received", date, `Concord royalties ${group}`, [
        line("1020", amount, 0, "Royalties credited"),
        line("4100", 0, amount, "Royalty income"),
      ]);
      continue;
    }
    // Standalone royalty paid (debit legs from user, no sale group).
    const royaltyDebits = legs.filter((l) =>
      l.row.type === "ROYALTY_PAYOUT" && l.row.from_user_id === userId
      && l.meta.role === "debit");
    if (royaltyDebits.length) {
      const amount = royaltyDebits.reduce((s, l) => s + cents(l.row.amount), 0);
      push(group, "royalty_paid", date, `Concord royalties paid ${group}`, [
        line("6410", amount, 0, "Royalty expense"),
        line("1020", 0, amount, "Paid from Concord balance"),
      ]);
      continue;
    }
    // Tip (typed circulation, work-linked).
    if (canonicalType === "tip" && debit) {
      const amount = cents(debit.amount);
      if (debit.to_user_id === userId) {
        push(group, "tip_received", date, `Concord tip ${group}`, [
          line("1020", amount, 0, "Tip credited"),
          line("4020", 0, amount, "Tip income"),
        ]);
      } else if (debit.from_user_id === userId) {
        push(group, "tip_given", date, `Concord tip given ${group}`, [
          line("6450", amount, 0, "Tips given"),
          line("1020", 0, amount, "Paid from Concord balance"),
        ]);
      }
      continue;
    }
    // Escrow holds / claims (bounty, commission, auction hold).
    if ((types.has("BOUNTY_ESCROW") || phase === "hold" || phase === "escrow")
        && debit?.from_user_id === userId) {
      const amount = cents(debit.amount);
      push(group, "escrow_hold", date, `Concord escrow hold ${group}`, [
        line("1030", amount, 0, "Escrow receivable"),
        line("1020", 0, amount, "Held from Concord balance"),
      ]);
      holds.push({
        tokens: legTokens(debit, debitLeg?.meta),
        remainingCents: amount,
        canonicalType,
        group,
      });
      continue;
    }
    if (types.has("BOUNTY_CLAIM") && debit?.to_user_id === userId) {
      const amount = cents(debit.amount);
      push(group, "escrow_release", date, `Concord bounty claim ${group}`, [
        line("1020", amount, 0, "Bounty credited"),
        line("4100", 0, amount, "Bounty income"),
      ]);
      continue;
    }
    // Standalone fee/expense leg charged to user.
    const feeLeg = legs.find((l) => l.row.type === "FEE" && l.row.from_user_id === userId);
    if (feeLeg) {
      const amount = cents(feeLeg.row.amount);
      push(group, "expense", date, `Concord fee ${group}`, [
        line("6400", amount, 0, "Platform fee"),
        line("1020", 0, amount, "Charged to Concord balance"),
      ]);
      continue;
    }
    // Seed/deposit credits and other system legs are not book
    // income/expense for the user; classify honestly as skipped.
    skipped.push({
      group,
      reason: `unclassified ledger group (${[...types].join(",") || "unknown"}) — not guessed into the books`,
    });
  }

  // Payer-side escrow relief (Audit 1 D6, Audit 2 D6-residual,
  // Audit 3 D6-residual-2): release/claim legs pay the payee from
  // pooled escrow and never name the payer in from/to, so the
  // payer's projection looks at escrow-out legs and matches them
  // to the payer's own holds. Matching is TOKEN-FIRST (metadata
  // entity id / ref entity both legs carry; person-id keys are
  // not entity tokens — see legTokens) and MOST-SPECIFIC: only
  // holds matching the most tokens are candidates, so a shared
  // non-entity token (creatorId, campaignId) beside the entity id
  // cannot consume a concurrent hold that matches fewer tokens.
  // The escrowPayerId stamp alone matches any of the payer's
  // holds, so stamp-first first-fit consumed the wrong concurrent
  // escrow and stranded the later release — correctness depended
  // on which escrow opened first. The stamp is fallback only when
  // NO token-matched hold exists; a most-specific token-matched
  // hold with insufficient remainder is named skipped, never
  // silently re-attributed to a less-specific or another hold.
  // A release stamped to a
  // DIFFERENT payer is never this user's relief, token or not.
  // Own-hold refunds decrement remainders in chronological order
  // interleaved with releases, so a refunded hold cannot fund a
  // later relief. The pass runs even with no in-scope holds: a
  // period-scoped release whose funding hold predates `from` must
  // be named in skipped, not silent (import calls all-time; the
  // period contract still owes the reason).
  {
    const relClauses = ["status = 'complete'", "from_user_id = '__ESCROW__'",
      "type IN ('MARKETPLACE_PURCHASE','BOUNTY_CLAIM')",
      "json_extract(metadata_json, '$.role') = 'debit'"];
    const relArgs = [];
    if (from) { relClauses.push("created_at >= ?"); relArgs.push(from); }
    if (to) { relClauses.push("created_at <= ?"); relArgs.push(to); }
    let releaseRows = [];
    try {
      releaseRows = db.prepare(`
        SELECT id, type, from_user_id, to_user_id, amount, fee, net,
               metadata_json, created_at, ref_id
        FROM economy_ledger WHERE ${relClauses.join(" AND ")}
        ORDER BY created_at, id`).all(...relArgs);
    } catch { releaseRows = []; }
    const events = [
      ...escrowRefunds.map((r) => ({ kind: "refund", ...r })),
      ...releaseRows.map((row) => {
        let meta = {};
        try { meta = JSON.parse(row.metadata_json || "{}"); } catch { /* honest empty */ }
        return { kind: "release", row, meta, date: row.created_at, id: row.id };
      }),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date))
      || String(a.id).localeCompare(String(b.id)));
    // Most-specific token match: score = tokens shared with the
    // hold; only top-scoring holds are candidates (Audit 3
    // D6-residual-2). Stable in hold order among equals.
    const tokenMatched = (tokens) => {
      const scored = holds
        .map((h) => ({ h, score: [...tokens].filter((t) => h.tokens.has(t)).length }))
        .filter((x) => x.score > 0);
      if (!scored.length) return [];
      const top = Math.max(...scored.map((x) => x.score));
      return scored.filter((x) => x.score === top).map((x) => x.h);
    };
    for (const ev of events) {
      if (ev.kind === "refund") {
        let left = ev.amountCents;
        const matched = tokenMatched(ev.tokens);
        // No token: exact-remainder hold first, else first hold
        // that covers it — pool remainder is what stamp-fallback
        // relief draws on, and it must shrink by the refund.
        const ordered = matched.length ? matched
          : [holds.find((h) => h.remainingCents === left)
            || holds.find((h) => h.remainingCents >= left)].filter(Boolean);
        for (const h of ordered) {
          const take = Math.min(h.remainingCents, left);
          h.remainingCents -= take;
          left -= take;
          if (left <= 0) break;
        }
        continue;
      }
      const { row, meta } = ev;
      if (meta.escrowPayerId && meta.escrowPayerId !== userId) continue;
      const gross = cents(row.amount);
      const tokens = legTokens(row, meta);
      const stamped = meta.escrowPayerId === userId;
      const matched = tokenMatched(tokens);
      let hold = matched.find((h) => h.remainingCents >= gross);
      if (!hold && matched.length === 0 && stamped) {
        hold = holds.find((h) => h.remainingCents >= gross);
      }
      if (!hold) {
        if (stamped || matched.length) {
          skipped.push({
            group: groupKey(row, meta),
            reason: "escrow release stamped to this payer exceeds their "
              + "recorded unrefunded holds in scope"
              + (from ? " — the funding hold may predate the period start "
                + "(hold predates `from`); widen the period or project "
                + "all-time" : "")
              + " — not guessed into the books",
          });
        }
        continue;
      }
      hold.remainingCents -= gross;
      const isBounty = row.type === "BOUNTY_CLAIM" || meta.canonicalType === "bounty";
      const group = groupKey(row, meta);
      push(group, isBounty ? "bounty_expense" : "purchase", row.created_at,
        `Concord escrow released ${group}`, [
          line(isBounty ? "6460" : "6470", gross, 0,
            isBounty ? "Bounty paid from escrow" : "Purchase paid from escrow"),
          line("1030", 0, gross, "Escrow receivable relieved"),
        ]);
      // Distinct sourceId from any payee-side entry for the group.
      const entry = entries[entries.length - 1];
      if (entry && entry.sourceId === `economy:${group}:${isBounty ? "bounty_expense" : "purchase"}`) {
        entry.sourceId = `economy:${group}:payer_relief`;
      }
    }
  }

  entries.sort((a, b) => a.date.localeCompare(b.date) || a.sourceId.localeCompare(b.sourceId));
  return { entries, skipped };
}
