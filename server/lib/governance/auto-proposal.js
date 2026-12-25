// server/lib/governance/auto-proposal.js
//
// Phase 3 + Phase 8: Auto-proposal pipeline.
//
// When a detector finding is severe enough to warrant governance review,
// route it through this module instead of acting unilaterally. Critical
// invariant violations, architectural-drift / scaling-pressure warnings,
// and other Reflex-Cortex outputs all flow through here.
//
// Emits a `kind: "auto_proposal"` DTU per proposal so the full chain can be
// reviewed (detector → finding → proposal → decision).
//
// Who decides: a person. An owner or admin approves or rejects it in Ops
// Telemetry (reflex.recent_proposals, reflex.decide_proposal). One that nobody
// decides before it expires is closed as `expired`. A decision is a record:
// approving one spends nothing, deploys nothing and changes no code.

import crypto from "node:crypto";
import { DETERMINISTIC, recordMaker } from "../dtu-write-guard.js";

const PROPOSAL_KIND_DEFAULTS = {
  invariant_violation:    { severity: "critical", quorum: 5,  duration_ms: 1000 * 60 * 60 * 24 * 3 },
  architectural_drift:    { severity: "high",     quorum: 3,  duration_ms: 1000 * 60 * 60 * 24 * 7 },
  scaling_pressure:       { severity: "critical", quorum: 5,  duration_ms: 1000 * 60 * 60 * 24 * 1 },
  dependency_entropy:     { severity: "high",     quorum: 3,  duration_ms: 1000 * 60 * 60 * 24 * 5 },
  unsafe_expansion:       { severity: "critical", quorum: 5,  duration_ms: 1000 * 60 * 60 * 24 * 2 },
  reflex_warning:         { severity: "high",     quorum: 3,  duration_ms: 1000 * 60 * 60 * 24 * 5 },
};

const REJECTION_HOLDS_MS = 30 * 24 * 60 * 60 * 1000;

/** `council_proposals` (migrations 315 and 550), or a table of our own on a build without it. */
function proposalTable(db, { create = false } = {}) {
  if (db.prepare("PRAGMA table_info(council_proposals)").all().some((c) => c.name === "expires_at")) return "council_proposals";
  if (create) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS auto_proposals (
        id TEXT PRIMARY KEY, kind TEXT, title TEXT, body TEXT, severity TEXT, suggested_action TEXT, expires_at TEXT,
        status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT, decision_note TEXT
      )
    `);
  }
  return "auto_proposals";
}

/** Close every open proposal whose time is up. Returns how many. */
export function expireProposals(db, now = Date.now()) {
  if (!db) return { ok: false, reason: "no_db" };
  try {
    const at = new Date(now).toISOString();
    const r = db.prepare(`UPDATE ${proposalTable(db, { create: true })} SET status = 'expired', decided_at = ? WHERE status = 'open' AND expires_at <= ?`).run(at, at);
    return { ok: true, expired: r.changes };
  } catch (e) { return { ok: false, reason: String(e?.message || e) }; }
}

/** The review queue: open ones first, then the latest decided. */
export function listProposals(db, { limit = 20 } = {}) {
  const table = proposalTable(db, { create: true });
  return {
    open: db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE status = 'open'`).get().n,
    proposals: db.prepare(`
      SELECT id, kind, severity, title AS summary, body, suggested_action, status, created_at, expires_at, decided_by, decided_at, decision_note
        FROM ${table} ORDER BY status = 'open' DESC, created_at DESC LIMIT ?
    `).all(limit),
  };
}

/** Record a person's decision on an open proposal. It is only a record: nothing runs. */
export function decideProposal(db, { id, decision, note = "", by } = {}, now = Date.now()) {
  if (!["approved", "rejected"].includes(decision)) return { ok: false, reason: "invalid_decision" };
  if (!id || !by) return { ok: false, reason: "missing_inputs" };
  expireProposals(db, now);
  const table = proposalTable(db, { create: true });
  const r = db.prepare(`UPDATE ${table} SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'open'`)
    .run(decision, String(by), new Date(now).toISOString(), String(note || "").slice(0, 500), String(id));
  if (r.changes) return { ok: true, id, status: decision };
  const row = db.prepare(`SELECT status FROM ${table} WHERE id = ?`).get(String(id));
  return { ok: false, reason: row ? `already_${row.status}` : "not_found" };
}

/**
 * Post a council proposal derived from a detector finding (or Reflex output).
 *
 * @param {object} params
 * @param {object} params.db                  better-sqlite3 instance (optional)
 * @param {string} params.kind                proposal kind (see PROPOSAL_KIND_DEFAULTS)
 * @param {string} params.title               short human title
 * @param {string} params.body                long-form rationale
 * @param {object} [params.evidence]          detector finding + metadata
 * @param {string} [params.suggestedAction]   optional fixHint from the detector
 * @returns {{ ok: boolean, proposalId: string, dtuId: string, kind: string }}
 */
export function postAutoProposal({ db, kind, title, body, evidence = {}, suggestedAction = null }) {
  if (process.env.CONCORD_AUTO_GOVERNANCE === "0") {
    return { ok: false, reason: "auto_governance_disabled" };
  }
  const proposalId = `prop:${crypto.randomUUID().slice(0, 12)}`;
  const dtuId = `dtu:auto:${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const defaults = PROPOSAL_KIND_DEFAULTS[kind] || PROPOSAL_KIND_DEFAULTS.reflex_warning;

  const proposal = {
    id: proposalId,
    kind,
    title: String(title || `Auto-proposal: ${kind}`).slice(0, 160),
    body: String(body || "").slice(0, 4000),
    severity: defaults.severity,
    quorum: defaults.quorum,
    expires_at: new Date(Date.now() + defaults.duration_ms).toISOString(),
    suggested_action: suggestedAction,
    evidence_json: JSON.stringify(evidence).slice(0, 8000),
    status: "open",
    sovereign_override: false,
    auto_generated: true,
    created_at: now,
  };

  if (db) {
    try {
      const table = proposalTable(db, { create: true });
      // One open proposal per finding, and a rejected one stays rejected for a while.
      const same = db.prepare(`
        SELECT id, status FROM ${table}
         WHERE title = ? AND COALESCE(kind, ?) = ?
           AND ((status = 'open' AND expires_at > ?) OR (status = 'rejected' AND decided_at > ?))
         ORDER BY created_at DESC LIMIT 1
      `).get(proposal.title, kind, kind, now, new Date(Date.now() - REJECTION_HOLDS_MS).toISOString());
      if (same?.status === "rejected") return { ok: false, reason: "already_rejected", proposalId: same.id };
      if (same) return { ok: true, proposalId: same.id, dtuId: null, kind, duplicate: true };
      db.prepare(`
        INSERT INTO ${table} (id, kind, title, body, severity, suggested_action, expires_at, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
      `).run(proposal.id, kind, proposal.title, proposal.body, proposal.severity, proposal.suggested_action, proposal.expires_at, now);
    } catch (_e) { /* persistence is best-effort */ }
  }

  // Always log a DTU so the chain is auditable even without a table.
  // The same finding re-posted by a later sweep updates nothing and adds no
  // second "Untitled" auto_proposal DTU: one row per kind + title.
  if (db) {
    try {
      const dup = db.prepare(`
        SELECT id FROM dtus
         WHERE type = 'auto_proposal' AND creator_id = 'system'
           AND json_extract(data, '$.proposal.kind') = ?
           AND json_extract(data, '$.proposal.title') = ?
         LIMIT 1
      `).get(proposal.kind, proposal.title);
      if (dup?.id) return { ok: true, proposalId, dtuId: dup.id, kind, proposal };
    } catch (_e) { /* dedupe best-effort */ }
  }
  // Always log a DTU so the chain is auditable even without a table.
  if (db) {
    try {
      const dtuColExists = db.prepare(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='dtus'`,
      ).get();
      if (dtuColExists) {
        db.prepare(`
          INSERT INTO dtus (id, type, title, creator_id, data,
            created_at, updated_at)
          VALUES (?, 'auto_proposal', ?, 'system', ?, ?, ?)
        `).run(
          dtuId,
          proposal.title,
          JSON.stringify({ proposal, evidence }),
          proposal.created_at, proposal.created_at,
        );
        recordMaker(db, dtuId, DETERMINISTIC, proposal.body || proposal.title);
      }
    } catch (_e) { /* DTU logging best-effort — schema may not have kind column */ }
  }

  return { ok: true, proposalId, dtuId, kind, proposal };
}

/**
 * Translate a detector finding into a proposal kind string.
 *
 * @param {{detector: string, id: string, severity: string, fixHint?: string}} f
 */
export function findingToProposalKind(f) {
  if (f.detector === "invariant-guardian") return "invariant_violation";
  if (f.detector === "architectural-hub") return "architectural_drift";
  if (f.detector === "predictive-growth") return "scaling_pressure";
  if (f.detector === "secret-leak") return "invariant_violation";
  return "reflex_warning";
}

/**
 * Bulk-post: take a Findings array (already filtered to severity >= high),
 * deduplicate by location + id, and post one proposal per unique finding.
 */
export function bulkPostFromFindings(db, findings) {
  const out = [];
  const seen = new Set();
  for (const f of findings || []) {
    const key = `${f.detector}|${f.id}|${f.location || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = findingToProposalKind(f);
    const r = postAutoProposal({
      db,
      kind,
      title: `[${f.detector}] ${f.message}`.slice(0, 160),
      body: `Detector: ${f.detector}\nFinding ID: ${f.id}\nLocation: ${f.location || "n/a"}\nSeverity: ${f.severity}\n\nMessage: ${f.message}\n\nFix hint: ${f.fixHint || "(none)"}`,
      evidence: f,
      suggestedAction: f.fixHint || null,
    });
    if (r.ok) out.push(r);
  }
  return { ok: true, posted: out.length, proposals: out };
}
