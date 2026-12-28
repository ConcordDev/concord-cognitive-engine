// economy/royalty-cascade.js
// Citation lineage registry + DTU-rail royalty distribution.
// Pricing/settlement is THE royalty engine (royalty-engine.js, ruled
// 2026-12-26): gen n = max(21%/2^n, 0.05%) of NET after the 6%
// marketplace fee, n=0 directly cited, pool cap 30% of net, seller
// floor 70% of net. This module owns lineage storage only; it does
// not restate cascade math. Stored lineage `generation` is distance
// (1 = direct citation, legacy schema CHECK >= 1); the ruled royalty
// generation is distance - 1.

import { randomUUID } from "crypto";
import { publish as publishRuntimeEvent } from "../lib/runtime/event-bus.js";
import { generateTxId } from "./ledger.js";
import { ECONOMIC_POLICY } from "./policy-registry.js";
import {
  quoteRoyalties, ensureRoyaltyTables, royaltyRateForGeneration,
} from "./royalty-engine.js";
import { settleTransaction } from "./transaction-engine.js";
import { PLATFORM_ACCOUNT_ID } from "./fees.js";
import { assertMoneyMovementAllowed } from "./money-gate.js";
import { canCiteDtu, canCiteSpecificDtu } from "../lib/consent.js";
import {
  grantEarnedStorage,
  countTriggersSinceLastGrant,
  STORAGE_EARN_PER_ROYALTY_BATCH_BYTES,
  ROYALTY_BATCH_SIZE,
  STORAGE_REASONS,
} from "../lib/storage-quota.js";

function uid(prefix = "roy") {
  return `${prefix}_` + randomUUID().replace(/-/g, "").slice(0, 16);
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

// Derived from the policy registry — never restated literals.
// Concord has NO royalty keep (ruled 2026-12-26): emergent pool is
// 100% to cited humans, Concord takes only the 6% marketplace fee.
const CONCORD_ROYALTY_RATE = 0;
const CONCORD_PASSTHROUGH_RATE = ECONOMIC_POLICY.royalty.emergentPoolToCitedHumansRate;
const ROYALTY_FLOOR = ECONOMIC_POLICY.royalty.floorRate;
const DEFAULT_INITIAL_RATE = ECONOMIC_POLICY.royalty.initialRate;
const MAX_CASCADE_DEPTH = ECONOMIC_POLICY.royalty.maxDepth;
const CONCORD_SYSTEM_ID = "__CONCORD__"; // System account for Concord-produced content

/**
 * Calculate the royalty rate for a given generation.
 * royalty(n) = max(initialRate / 2^n, 0.0005)
 *
 * @param {number} generation — 0-indexed generation (0 = original source)
 * @param {number} [initialRate=0.21] — base rate for gen 0
 * @returns {number} royalty rate as decimal
 */
export function calculateGenerationalRate(generation, initialRate = DEFAULT_INITIAL_RATE) {
  if (initialRate !== DEFAULT_INITIAL_RATE) {
    // Preview-only custom initial rate (routes royalty calculator);
    // settlement always prices from the registry via the engine.
    if (!Number.isInteger(generation) || generation < 0 || generation > MAX_CASCADE_DEPTH) return 0;
    return Math.max(initialRate / Math.pow(2, generation), ROYALTY_FLOOR);
  }
  return royaltyRateForGeneration(generation);
}

/**
 * Register a citation/derivation in the royalty lineage.
 * When content B cites or derives from content A, record that relationship
 * so royalties flow back to A's creator on any transaction involving B.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.childId — the new/derivative content ID
 * @param {string} opts.parentId — the cited/source content ID
 * @param {string} opts.creatorId — creator of the child content
 * @param {string} opts.parentCreatorId — creator of the parent content
 * @param {number} [opts.generation=1] — stored distance (1 = direct
 *   citation = ruled generation 0)
 * @param {number} [opts.citationWeight=1] — same-generation sharing
 *   weight, recorded at registration and immutable thereafter
 */
export function registerCitation(db, { childId, parentId, creatorId, parentCreatorId, parentDtu, hasPurchasedLicense, generation = 1, citationWeight = 1 }) {
  const weight = Number(citationWeight);
  if (!Number.isFinite(weight) || weight <= 0) {
    return { ok: false, error: "invalid_citation_weight" };
  }
  if (!childId || !parentId) return { ok: false, error: "missing_content_ids" };
  if (childId === parentId) return { ok: false, error: "self_citation_not_allowed" };
  if (!creatorId || !parentCreatorId) return { ok: false, error: "missing_creator_ids" };

  // Citation gate, three paths:
  //   1. Parent is public / published / global-scoped (DTU-aware check)
  //   2. Parent creator toggled allow_citation globally
  //   3. Caller holds a purchased usage/remix license on the parent —
  //      selling usage rights IS consenting to citation by that buyer.
  //      Otherwise buyers would pay for remix rights and then find
  //      their derivatives stranded out of the royalty cascade.
  let cited = false;
  if (hasPurchasedLicense === true) {
    cited = true;
  } else if (parentDtu) {
    cited = canCiteSpecificDtu(db, parentDtu);
  } else {
    cited = canCiteDtu(db, parentCreatorId);
  }
  if (!cited) {
    return { ok: false, error: "citation_consent_not_granted" };
  }

  // Check for cycles — prevent A→B→C→A
  if (wouldCreateCycle(db, childId, parentId)) {
    return { ok: false, error: "citation_cycle_detected" };
  }

  // Phase AA1 — detect cross-world citation. Read parent + child world_id;
  // if they differ, the cascade is a real cross-world hop and we stamp
  // the lineage row's metadata. Observability-only — never block citation
  // on the lookup failing.
  let parentWorldId = null;
  let childWorldId = null;
  let crossWorldHop = false;
  try {
    const colCheck = db.prepare(
      `SELECT name FROM pragma_table_info('dtus') WHERE name = 'world_id'`,
    ).get();
    if (colCheck) {
      const pRow = db.prepare(`SELECT world_id FROM dtus WHERE id = ?`).get(parentId);
      const cRow = db.prepare(`SELECT world_id FROM dtus WHERE id = ?`).get(childId);
      parentWorldId = pRow?.world_id ?? null;
      childWorldId = cRow?.world_id ?? null;
      if (parentWorldId && childWorldId && parentWorldId !== childWorldId) {
        crossWorldHop = true;
      }
    }
  } catch { /* world_id read is observability-only — never block citation */ }

  const id = uid("lin");
  try {
    ensureRoyaltyTables(db);
    const _insertResult = db.prepare(`
      INSERT OR IGNORE INTO royalty_lineage (id, child_id, parent_id, generation, creator_id, parent_creator, citation_weight, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, childId, parentId, generation, creatorId, parentCreatorId, weight, nowISO());
    // Citation weight is immutable: a duplicate registration returns
    // the recorded weight, never the newly attempted one.
    const recorded = db.prepare(
      "SELECT citation_weight FROM royalty_lineage WHERE child_id = ? AND parent_id = ?")
      .get(childId, parentId);
    const recordedWeight = recorded?.citation_weight ?? weight;
    // INSERT OR IGNORE silently no-ops on a duplicate (child_id, parent_id)
    // pair rather than throwing — the pre-existing code never checked
    // .changes and always returned {ok:true} either way, which was fine
    // for the caller's contract (idempotent success either way) but would
    // have made a naive "publish on every registerCitation success" wrong:
    // it would fire once per attempt, not once per REAL new citation,
    // spamming a notification on every repeat call. _isNewCitation is
    // that distinction, checked before this wave publishes anything.
    const _isNewCitation = _insertResult.changes > 0;

    // Phase AA1 — emit a cross-world hop realtime event when applicable.
    // The cross-world feed surfacing reads this; the heatmap aggregates.
    if (crossWorldHop) {
      try {
        globalThis._concordRealtimeEmit?.("royalty:cross-world", {
          lineageId: id, parentId, childId,
          parentWorldId, childWorldId,
          generation, creatorId, parentCreatorId,
        });
      } catch { /* emit best-effort */ }
    }

    // Layer 3 signal: a citation is the strongest "the parent's content
    // proved useful" signal we have. If the parent was generated by a
    // brain interaction (production_brain_interaction_id stored on the
    // DTU), mark that interaction as positive so the daily refresh
    // weights it accordingly. Lazy-import + try/catch so this is
    // strictly additive — never blocks citation registration.
    try {
      const parentInteractionId = _resolveBrainInteractionForDtu(db, parentId);
      if (parentInteractionId) {
        import("../lib/brain-training/outcome-signals.js")
          .then(({ emitOutcomeSignal }) => {
            try {
              emitOutcomeSignal(db, parentInteractionId, "positive", {
                source: "citation_registered",
                childId, parentId, generation,
              });
            } catch { /* swallow */ }
          })
          .catch(() => { /* module may not be loaded yet */ });
      }
    } catch { /* signal emission must not affect citation outcome */ }

    // Layer 14 signal: feed the citation into the Understanding loop —
    // every active understanding of the parent gets a confirm-evidence
    // beat. Lazy-import + try/catch so this is strictly additive; the
    // citation registration must succeed regardless of the hook.
    try {
      import("../lib/understanding-consumers.js")
        .then(({ noteCitationAsEvidence }) => {
          try {
            noteCitationAsEvidence(db, { parentId, childId, lineageId: id });
          } catch { /* swallow */ }
        })
        .catch(() => { /* module may not be loaded yet */ });
    } catch { /* understanding hook must not affect citation outcome */ }

    // Concord Runtime — a citation is the "someone built on your work"
    // signal, distinct from and often earlier than any royalty.paid event
    // (a citation can sit uncompensated for a long time before any sale
    // ever triggers a payout, or forever if nothing downstream ever
    // sells). Checked before this wave: zero notification of any kind
    // existed for this. Gated on _isNewCitation so a repeat/duplicate
    // registerCitation call (INSERT OR IGNORE's real, intended behavior)
    // never re-notifies for the same (child, parent) pair.
    if (_isNewCitation) {
      try {
        publishRuntimeEvent("dtu.cited", { parentCreatorId, childId, parentId, generation });
      } catch { /* event-bus publish is best-effort — never affects a real citation registration */ }
    }

    return { ok: true, lineageId: id, childId, parentId, generation, royaltyGeneration: Math.max(0, generation - 1), citationWeight: recordedWeight, existing: !_isNewCitation };
  } catch (err) {
    if (err.message?.includes("UNIQUE")) return { ok: true, existing: true };
    console.error("[economy] citation_registration_failed:", err.message);
    return { ok: false, error: "citation_registration_failed" };
  }
}

/**
 * Look up the brain_interaction id that produced a DTU, if any. The
 * DTU schema may not expose this column on every row — return null
 * gracefully when the lookup fails.
 *
 * Convention: when a DTU is created from a brain reply, callers store
 * the interaction id in the DTU's metadata (body_json.brainInteractionId
 * or a top-level production_brain_interaction_id column). This helper
 * checks both.
 */
function _resolveBrainInteractionForDtu(db, dtuId) {
  if (!db || !dtuId) return null;
  try {
    // Top-level column path (preferred when migration adds it).
    const colCheck = db.prepare(
      `SELECT name FROM pragma_table_info('dtus') WHERE name = 'production_brain_interaction_id'`,
    ).get();
    if (colCheck) {
      const row = db.prepare(
        `SELECT production_brain_interaction_id AS id FROM dtus WHERE id = ?`,
      ).get(dtuId);
      if (row?.id) return row.id;
    }
    // Body-json fallback path.
    const row = db.prepare(`SELECT body_json FROM dtus WHERE id = ?`).get(dtuId);
    if (row?.body_json) {
      try {
        const parsed = JSON.parse(row.body_json);
        return parsed?.brainInteractionId || parsed?.production_brain_interaction_id || null;
      } catch { return null; }
    }
  } catch { return null; }
  return null;
}

/**
 * Get the complete ancestor chain for a piece of content.
 * Returns all ancestors with their generation distance.
 *
 * Phase 2 perf fix (May 2026): single recursive CTE replaces N round-trips.
 * The MIN(generation) GROUP BY preserves BFS-shortest-path dedup semantics
 * of the prior queue-based implementation. Pinned by
 * tests/royalty-cascade-parity.test.js.
 */
export function getAncestorChain(db, contentId, maxDepth = MAX_CASCADE_DEPTH) {
  // BFS over lineage edges: shortest distance wins (direct citation =
  // distance 1 = ruled generation 0). Each ancestor carries the
  // citation weight recorded on the edge that cites it.
  ensureRoyaltyTables(db);
  const best = new Map(); // contentId -> {creatorId, distance, weight}
  const queue = [{ id: contentId, distance: 0 }];
  const stmt = db.prepare(
    `SELECT parent_id, parent_creator, generation, citation_weight
     FROM royalty_lineage WHERE child_id = ?`);
  while (queue.length) {
    const current = queue.shift();
    if (current.distance > maxDepth) continue;
    let parents = [];
    try { parents = stmt.all(current.id); } catch { parents = []; }
    for (const parent of parents) {
      const distance = current.distance + Math.max(1, parent.generation || 1);
      if (distance - 1 > maxDepth) continue;
      const existing = best.get(parent.parent_id);
      if (existing && existing.distance <= distance) continue;
      best.set(parent.parent_id, {
        creatorId: parent.parent_creator,
        distance,
        weight: Number(parent.citation_weight) > 0 ? Number(parent.citation_weight) : 1,
      });
      queue.push({ id: parent.parent_id, distance });
    }
  }
  best.delete(contentId);
  return [...best.entries()]
    .map(([ancestorId, a]) => ({
      contentId: ancestorId,
      creatorId: a.creatorId,
      generation: a.distance - 1,
      distance: a.distance,
      weight: a.weight,
      citationWeight: a.weight,
      rate: calculateGenerationalRate(a.distance - 1),
    }))
    .sort((x, y) => (x.generation - y.generation) ||
      String(x.contentId).localeCompare(String(y.contentId)));
}

/**
 * Distribute royalties for a marketplace sale through THE royalty
 * engine (royalty-engine.js). transactionAmount is the GROSS sale
 * price; the engine bases the cascade on net after the 6% fee.
 * The seller was credited the full net by the purchase path, so the
 * pool debits the seller. Micro-allocations accrue, invalid
 * recipients escrow, offsets repay — all inside the engine.
 */
export function distributeRoyalties(db, { contentId, transactionAmount, sourceTxId, buyerId, sellerId, refId, requestId, ip, emergent = false }) {
  // Money-off gate (slice 5): royalty distribution is settlement money;
  // standalone callers (e.g. oracle with a default transactionAmount)
  // must not pay out while off. Post-purchase callers already settled
  // through a gated purchase, so this only fires money-off.
  const movement = assertMoneyMovementAllowed("royalty_distribution");
  if (!movement.ok) return movement;
  if (!contentId || !transactionAmount || transactionAmount <= 0) {
    return { ok: false, error: "invalid_royalty_params" };
  }
  ensureRoyaltyTables(db);

  // Idempotency: a sourceTxId distributes once (allocations table is
  // the engine record; royalty_payouts is the legacy history record).
  if (sourceTxId) {
    try {
      const priorAlloc = db.prepare(
        "SELECT COUNT(*) AS n FROM royalty_allocations WHERE source_tx_id = ?").get(sourceTxId);
      const priorPayout = db.prepare(
        "SELECT COUNT(*) AS n FROM royalty_payouts WHERE source_tx_id = ?").get(sourceTxId);
      if ((priorAlloc?.n ?? 0) > 0 || (priorPayout?.n ?? 0) > 0) {
        return { ok: true, idempotent: true, totalRoyalties: 0, payouts: [], message: "already_distributed" };
      }
    } catch { /* tables may not exist on minimal builds — proceed */ }
  }

  const ancestors = getAncestorChain(db, contentId);
  if (ancestors.length === 0) {
    return { ok: true, totalRoyalties: 0, payouts: [], message: "no_ancestors" };
  }

  const quote = quoteRoyalties({
    gross: transactionAmount,
    sellerId, buyerId, emergent,
    recipients: ancestors.map(a => ({
      recipientId: a.creatorId, contentId: a.contentId,
      generation: a.generation, weight: a.weight,
    })),
  });
  if (quote.allocations.length === 0) {
    return { ok: true, totalRoyalties: 0, payouts: [], message: "no_payable_royalties", quote };
  }

  // Cross-world observability stamp (Phase AA1), best-effort.
  let childWorldId = null;
  const ancestorWorldIds = new Map();
  try {
    const colCheck = db.prepare(
      `SELECT name FROM pragma_table_info('dtus') WHERE name = 'world_id'`).get();
    if (colCheck) {
      const sel = db.prepare(`SELECT world_id FROM dtus WHERE id = ?`);
      childWorldId = sel.get(contentId)?.world_id ?? null;
      for (const a of quote.allocations) {
        if (!ancestorWorldIds.has(a.contentId)) {
          ancestorWorldIds.set(a.contentId, sel.get(a.contentId)?.world_id ?? null);
        }
      }
    }
  } catch { /* observability only */ }

  const royaltyRefId = refId || `royalty:${sourceTxId}:${contentId}`;
  let settled;
  try {
    settled = db.transaction(() => {
      // Canonical royalty settlement (Phase 2b-1): pool debits the
      // seller (who holds the sale net) through the single engine
      // entry; balance-checked, conserved, policy-stamped.
      const canonical = settleTransaction(db, {
        type: "royalty",
        payerId: sellerId || PLATFORM_ACCOUNT_ID,
        systemPayer: !sellerId,
        amountCents: quote.poolCents,
        allocations: quote.allocations,
        refId: royaltyRefId,
        royaltyRefId,
        sourceTxId: sourceTxId || royaltyRefId,
        contentId,
        royaltyRole: "royalty",
        metadata: { rail: "royalty_cascade" },
        requestId, ip,
      });
      if (!canonical.ok) throw new Error(canonical.error || "royalty_settlement_failed");
      const result = canonical.royaltySettlement;
      // History records (royalty_payouts) for every allocation —
      // credited, accrued, escrowed, or offset-applied alike.
      try {
        const stmt = db.prepare(`
          INSERT INTO royalty_payouts (id, transaction_id, content_id, recipient_id, amount, generation, royalty_rate, source_tx_id, ledger_entry_id, metadata_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const payout of result.payouts) {
          const parentWorld = ancestorWorldIds.get(payout.contentId) ?? null;
          stmt.run(
            uid("rpy"), result.batchId, payout.contentId, payout.recipientId,
            payout.amount, payout.generation, payout.rate,
            sourceTxId || royaltyRefId, payout.allocationId,
            JSON.stringify({
              status: payout.status,
              crossWorldHop: !!(childWorldId && parentWorld && parentWorld !== childWorldId),
              parentWorldId: parentWorld, childWorldId,
            }),
            nowISO(),
          );
        }
      } catch { /* history table optional on minimal builds */ }

      // Earned-storage hook (best-effort, idempotent via grant_key).
      try {
        const recipientIds = [...new Set(result.payouts.map(p => p.recipientId))];
        for (const recipientId of recipientIds) {
          if (!recipientId) continue;
          const totalReceived = db.prepare(
            `SELECT COUNT(*) AS n FROM royalty_payouts WHERE recipient_id = ?`
          ).get(recipientId)?.n || 0;
          const grantsAlreadyMade = countTriggersSinceLastGrant(db, recipientId, STORAGE_REASONS.EARNED_ROYALTY);
          const targetGrants = Math.floor(totalReceived / ROYALTY_BATCH_SIZE);
          for (let g = grantsAlreadyMade + 1; g <= targetGrants; g++) {
            grantEarnedStorage(
              db, recipientId, STORAGE_REASONS.EARNED_ROYALTY,
              STORAGE_EARN_PER_ROYALTY_BATCH_BYTES,
              `royalty_batch:${recipientId}:${g}`,
            );
          }
        }
      } catch (e) {
        try { console.warn("[royalty-cascade] storage grant failed", e?.message); } catch { /* ignore */ }
      }
      return result;
    })();
  } catch (err) {
    console.error("[economy] royalty_distribution_failed:", err.message);
    return { ok: false, error: "royalty_distribution_failed" };
  }

  for (const payout of settled.payouts) {
    try {
      publishRuntimeEvent("royalty.paid", {
        recipientId: payout.recipientId,
        contentId: payout.contentId,
        generation: payout.generation,
        amount: payout.amount,
        status: payout.status,
      });
    } catch { /* best-effort */ }
  }

  return {
    ok: true,
    batchId: settled.batchId,
    totalRoyalties: settled.totalRoyalties,
    quote,
    payouts: settled.payouts.map(p => ({
      recipientId: p.recipientId,
      contentId: p.contentId,
      generation: p.generation,
      rate: p.rate,
      amount: p.amount,
      fee: 0,
      net: p.amount,
      status: p.status,
      creditedCents: p.creditedCents,
      accruedCents: p.accruedCents,
      escrowCents: p.escrowCents,
      offsetCents: p.offsetCents,
      ledgerEntryId: p.allocationId,
    })),
    transactionCount: settled.transactionCount,
  };
}

/**
 * Get royalty history for a creator.
 */
export function getCreatorRoyalties(db, creatorId, { limit = 50, offset = 0 } = {}) {
  const items = db.prepare(`
    SELECT * FROM royalty_payouts
    WHERE recipient_id = ?
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(creatorId, limit, offset);

  const total = db.prepare(
    "SELECT COUNT(*) as c FROM royalty_payouts WHERE recipient_id = ?"
  ).get(creatorId)?.c || 0;

  const totalEarned = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) as total FROM royalty_payouts WHERE recipient_id = ?"
  ).get(creatorId)?.total || 0;

  return { items, total, totalEarned: Math.round(totalEarned * 100) / 100, limit, offset };
}

/**
 * Get royalty payouts for a specific content item.
 */
export function getContentRoyalties(db, contentId, { limit = 50 } = {}) {
  return db.prepare(`
    SELECT * FROM royalty_payouts
    WHERE content_id = ?
    ORDER BY created_at DESC LIMIT ?
  `).all(contentId, limit);
}

/**
 * Get all descendants of a content item (items that cite it).
 *
 * Phase 2 perf fix: symmetric CTE shape to getAncestorChain, walking
 * parent_id → child_id instead.
 */
export function getDescendants(db, contentId, maxDepth = MAX_CASCADE_DEPTH) {
  const rows = db.prepare(`
    WITH RECURSIVE chain(content_id, creator_id, generation) AS (
      SELECT child_id, creator_id, generation
        FROM royalty_lineage WHERE parent_id = ?
      UNION ALL
      SELECT rl.child_id, rl.creator_id, c.generation + rl.generation
        FROM royalty_lineage rl JOIN chain c ON rl.parent_id = c.content_id
       WHERE c.generation + rl.generation <= ?
    )
    SELECT content_id, creator_id, MIN(generation) AS generation
      FROM chain
     WHERE content_id != ?
     GROUP BY content_id
     ORDER BY generation ASC, content_id ASC
  `).all(contentId, maxDepth, contentId);

  return rows.map(r => ({
    contentId: r.content_id,
    creatorId: r.creator_id,
    generation: r.generation,
  }));
}

/**
 * Check if adding a citation from childId → parentId would create a cycle.
 *
 * Phase 2 perf fix: single recursive CTE with LIMIT 1 short-circuit.
 * Walks UP from parentId looking for childId — if reachable, the citation
 * would close a cycle.
 */
function wouldCreateCycle(db, childId, parentId) {
  // Self-cycle: parent === child means citation creates a 1-step cycle.
  if (childId === parentId) return true;
  const hit = db.prepare(`
    WITH RECURSIVE up(id, depth) AS (
      SELECT CAST(? AS TEXT), 0
      UNION
      SELECT rl.parent_id, up.depth + 1
        FROM royalty_lineage rl JOIN up ON rl.child_id = up.id
       WHERE up.depth < ?
    )
    SELECT 1 AS hit FROM up WHERE id = ? LIMIT 1
  `).get(parentId, MAX_CASCADE_DEPTH, childId);
  return !!hit;
}

export {
  CONCORD_ROYALTY_RATE,
  CONCORD_PASSTHROUGH_RATE,
  ROYALTY_FLOOR,
  DEFAULT_INITIAL_RATE,
  MAX_CASCADE_DEPTH,
  CONCORD_SYSTEM_ID,
};
