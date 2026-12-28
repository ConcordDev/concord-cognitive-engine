// server/lib/guardian/store.js
//
// Guardian persistence + rules (B2/B3/B4/B6): clients, engagements,
// findings, files, reports, and the tamper-evident audit log.
//
// Separation rule: every read/write is scoped by owner_user_id (and rows
// carry client_id), so guessing another operator's ids returns not_found
// for engagements, findings, files, and reports alike. There is no admin
// bypass here — the operator who owns the engagement is the only reader.
//
// State machine (server-enforced, persisted — survives restart):
//   scoped → authorized → scanning → verifying → reported → closed
//   verifying → scanning (more testing), reported → verifying (re-verify),
//   any non-closed → closed. Everything else is refused.

import crypto from "node:crypto";
import { GUARDIAN_SCHEMA } from "../../migrations/578_guardian.js";
import { validateScope } from "./scope-guard.js";
import { SEVERITIES, CATEGORIES, buildReportData, renderReport } from "./report.js";

export const ENGAGEMENT_STATES = Object.freeze(
  ["scoped", "authorized", "scanning", "verifying", "reported", "closed"],
);
export const ALLOWED_TRANSITIONS = Object.freeze({
  scoped: ["authorized", "closed"],
  authorized: ["scanning", "closed"],
  scanning: ["verifying", "closed"],
  verifying: ["scanning", "reported", "closed"],
  reported: ["verifying", "closed"],
  closed: [],
});
export const FINDING_STATUSES = Object.freeze(
  ["unverified", "verified", "refuted", "fixed", "accepted_risk"],
);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_EVIDENCE_BYTES = 64 * 1024;

export function ensureGuardianSchema(db) {
  db.exec(GUARDIAN_SCHEMA);
  // Auditor fix 8 anchor columns on engagements created by an earlier
  // 578 shape (CREATE TABLE IF NOT EXISTS does not add columns).
  const cols = db.prepare("PRAGMA table_info(guardian_engagements)").all().map((c) => c.name);
  if (!cols.includes("audit_head_hash")) {
    db.exec("ALTER TABLE guardian_engagements ADD COLUMN audit_head_hash TEXT NOT NULL DEFAULT 'genesis'");
  }
  if (!cols.includes("audit_entry_count")) {
    db.exec("ALTER TABLE guardian_engagements ADD COLUMN audit_entry_count INTEGER NOT NULL DEFAULT 0");
    // Backfill anchors for pre-existing chains so verification has a head.
    const engs = db.prepare("SELECT id FROM guardian_engagements").all();
    for (const { id: engId } of engs) {
      const rows = db.prepare(
        "SELECT entry_hash FROM guardian_audit_log WHERE engagement_id = ? ORDER BY created_at ASC, rowid ASC",
      ).all(engId);
      if (rows.length) {
        db.prepare("UPDATE guardian_engagements SET audit_head_hash = ?, audit_entry_count = ? WHERE id = ?")
          .run(rows[rows.length - 1].entry_hash, rows.length, engId);
      }
    }
  }
}

/**
 * Auditor fix 6: closed is terminal and every mutation is state-gated.
 * Returns a fail object, or null when the mutation may proceed.
 */
function requireState(engagement, allowed) {
  if (engagement.state === "closed") {
    return fail("engagement_closed", { state: engagement.state });
  }
  if (!allowed.includes(engagement.state)) {
    return fail("state_not_allowed_for_mutation", { state: engagement.state, allowed });
  }
  return null;
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}
function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}
function fail(reason, extra = {}) {
  return { ok: false, reason, ...extra };
}
function cleanText(value, max) {
  if (value == null) return null;
  const text = String(value).slice(0, max);
  return text.length ? text : null;
}

// ── Audit log (hash-chained, append-only) ────────────────────────────────

function appendAudit(db, { engagementId, clientId, ownerUserId, actorUserId, action, detail = {} }) {
  // Auditor fix 8: append is transactional (BEGIN IMMEDIATE via
  // .immediate()) and anchored: the engagement row carries the chain head
  // hash + entry count, updated in the same transaction as the insert.
  // Two writers cannot fork the chain off the same prev_hash, and tail
  // truncation breaks verification against the anchor even though the
  // remaining entries are internally consistent.
  const append = db.transaction(() => {
    const anchor = db.prepare(
      "SELECT audit_head_hash, audit_entry_count FROM guardian_engagements WHERE id = ?",
    ).get(engagementId);
    const prevHash = anchor?.audit_head_hash || "genesis";
    const createdAt = Date.now();
    const detailJson = JSON.stringify(detail ?? {});
    const entryHash = sha256([prevHash, engagementId, actorUserId, action, detailJson, createdAt].join("|"));
    db.prepare(`INSERT INTO guardian_audit_log
      (id, engagement_id, client_id, owner_user_id, actor_user_id, action, detail_json, prev_hash, entry_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id("ga"), engagementId, clientId, ownerUserId, actorUserId, action, detailJson, prevHash, entryHash, createdAt);
    db.prepare("UPDATE guardian_engagements SET audit_head_hash = ?, audit_entry_count = ? WHERE id = ?")
      .run(entryHash, (anchor?.audit_entry_count || 0) + 1, engagementId);
    return entryHash;
  });
  return append.immediate();
}

export function verifyAuditChain(db, ownerUserId, engagementId) {
  const eng = getEngagement(db, ownerUserId, engagementId);
  if (!eng.ok) return eng;
  const rows = db.prepare(
    "SELECT * FROM guardian_audit_log WHERE engagement_id = ? AND owner_user_id = ? ORDER BY created_at ASC, rowid ASC",
  ).all(engagementId, ownerUserId);
  let prevHash = "genesis";
  for (const row of rows) {
    if (row.prev_hash !== prevHash) return fail("chain_broken", { entries: rows.length, at: row.id });
    const expected = sha256([row.prev_hash, row.engagement_id, row.actor_user_id, row.action, row.detail_json, row.created_at].join("|"));
    if (expected !== row.entry_hash) return fail("chain_broken", { entries: rows.length, at: row.id });
    prevHash = row.entry_hash;
  }
  const anchor = db.prepare(
    "SELECT audit_head_hash, audit_entry_count FROM guardian_engagements WHERE id = ? AND owner_user_id = ?",
  ).get(engagementId, ownerUserId);
  if (anchor && (anchor.audit_entry_count !== rows.length || anchor.audit_head_hash !== prevHash)) {
    return fail("chain_broken", {
      entries: rows.length, anchoredEntries: anchor.audit_entry_count,
      headHash: prevHash, anchoredHeadHash: anchor.audit_head_hash,
    });
  }
  return { ok: true, entries: rows.length, headHash: prevHash };
}

export function listAuditLog(db, ownerUserId, engagementId, { limit = 200 } = {}) {
  const eng = getEngagement(db, ownerUserId, engagementId);
  if (!eng.ok) return eng;
  const rows = db.prepare(
    "SELECT id, action, detail_json, entry_hash, actor_user_id, created_at FROM guardian_audit_log WHERE engagement_id = ? AND owner_user_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?",
  ).all(engagementId, ownerUserId, Math.min(1000, Math.max(1, Number(limit) || 200)));
  return {
    ok: true,
    entries: rows.map((r) => ({
      id: r.id, action: r.action, detail: safeParse(r.detail_json),
      entryHash: r.entry_hash, actorUserId: r.actor_user_id, createdAt: r.created_at,
    })),
  };
}

function safeParse(json) {
  try { return JSON.parse(json || "{}"); } catch { return {}; }
}

// ── Clients & engagements ────────────────────────────────────────────────

export function createClient(db, ownerUserId, { name, contactLabel } = {}) {
  ensureGuardianSchema(db);
  if (!ownerUserId) return fail("owner_required");
  const cleanName = cleanText(name, 200);
  if (!cleanName) return fail("name_required");
  const now = Date.now();
  const client = { id: id("gc"), ownerUserId, name: cleanName, contactLabel: cleanText(contactLabel, 200), createdAt: now };
  db.prepare("INSERT INTO guardian_clients (id, owner_user_id, name, contact_label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(client.id, ownerUserId, client.name, client.contactLabel, now, now);
  return { ok: true, client };
}

export function listClients(db, ownerUserId) {
  ensureGuardianSchema(db);
  const rows = db.prepare("SELECT * FROM guardian_clients WHERE owner_user_id = ? ORDER BY created_at ASC").all(ownerUserId);
  return { ok: true, clients: rows.map(rowToClient) };
}
function rowToClient(r) {
  return { id: r.id, ownerUserId: r.owner_user_id, name: r.name, contactLabel: r.contact_label, createdAt: r.created_at };
}

export function createEngagement(db, ownerUserId, { clientId, title, scope, windowStart, windowEnd } = {}) {
  ensureGuardianSchema(db);
  if (!ownerUserId) return fail("owner_required");
  const client = db.prepare("SELECT * FROM guardian_clients WHERE id = ? AND owner_user_id = ?").get(clientId, ownerUserId);
  if (!client) return fail("client_not_found");
  const cleanTitle = cleanText(title, 300);
  if (!cleanTitle) return fail("title_required");
  const scopeCheck = validateScope(scope);
  if (!scopeCheck.ok) return fail(scopeCheck.reason);
  const ws = windowStart == null ? null : Number(windowStart);
  const we = windowEnd == null ? null : Number(windowEnd);
  if ((ws != null && !Number.isFinite(ws)) || (we != null && !Number.isFinite(we))) return fail("window_invalid");
  if (ws != null && we != null && we <= ws) return fail("window_invalid");
  if ((scope.kind || "external") === "external" && (ws == null || we == null)) return fail("window_required_for_external");
  const now = Date.now();
  const engId = id("ge");
  db.transaction(() => {
    db.prepare(`INSERT INTO guardian_engagements
      (id, client_id, owner_user_id, title, state, scope_json, window_start, window_end, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'scoped', ?, ?, ?, ?, ?)`)
      .run(engId, clientId, ownerUserId, cleanTitle, JSON.stringify(scope), ws, we, now, now);
    appendAudit(db, {
      engagementId: engId, clientId, ownerUserId, actorUserId: ownerUserId,
      action: "engagement_created", detail: { title: cleanTitle, scopeKind: scope.kind || "external", hosts: scope.hosts || [] },
    });
  }).immediate();
  return getEngagement(db, ownerUserId, engId);
}

function rowToEngagement(r) {
  return {
    id: r.id, clientId: r.client_id, ownerUserId: r.owner_user_id, title: r.title,
    state: r.state, scope: safeParse(r.scope_json),
    agreement: r.agreement_json ? safeParse(r.agreement_json) : null,
    proof: r.proof_json ? normalizeProof(safeParse(r.proof_json)) : null,
    stopSwitch: !!r.stop_switch,
    windowStart: r.window_start, windowEnd: r.window_end,
    createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
  };
}

export function getEngagement(db, ownerUserId, engagementId) {
  ensureGuardianSchema(db);
  const row = db.prepare("SELECT * FROM guardian_engagements WHERE id = ? AND owner_user_id = ?").get(engagementId, ownerUserId);
  if (!row) return fail("engagement_not_found");
  return { ok: true, engagement: rowToEngagement(row) };
}

export function listEngagements(db, ownerUserId, { clientId } = {}) {
  ensureGuardianSchema(db);
  const rows = clientId
    ? db.prepare("SELECT * FROM guardian_engagements WHERE owner_user_id = ? AND client_id = ? ORDER BY created_at ASC").all(ownerUserId, clientId)
    : db.prepare("SELECT * FROM guardian_engagements WHERE owner_user_id = ? ORDER BY created_at ASC").all(ownerUserId);
  return { ok: true, engagements: rows.map(rowToEngagement) };
}

function updateEngagement(db, ownerUserId, engagementId, fields) {
  const sets = Object.keys(fields).map((k) => `${k} = ?`).join(", ");
  db.prepare(`UPDATE guardian_engagements SET ${sets}, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
    .run(...Object.values(fields), Date.now(), engagementId, ownerUserId);
}

/** Per-host proof shape; legacy single-host proofs are folded in. */
export function normalizeProof(proof) {
  if (!proof || typeof proof !== "object") return { hosts: {}, pending: {} };
  if (proof.hosts || proof.pending) {
    return { hosts: proof.hosts || {}, pending: proof.pending || {} };
  }
  const hosts = {};
  if (proof.host) {
    hosts[String(proof.host).toLowerCase()] = {
      method: proof.method, tokenSha256: proof.tokenSha256 || null,
      verifiedAt: proof.verifiedAt || null, detail: proof.detail || null,
    };
  }
  return { hosts, pending: {} };
}

/** Every scoped external host has its own recorded proof of control. */
export function proofComplete(engagement) {
  const scope = engagement.scope || {};
  if ((scope.kind || "external") === "local") return { ok: true, missingHosts: [] };
  const proven = normalizeProof(engagement.proof).hosts;
  const missingHosts = (scope.hosts || [])
    .filter((h) => !proven[String(h).toLowerCase()]?.verifiedAt);
  return { ok: missingHosts.length === 0, missingHosts };
}

/** Record the signed agreement. Stores signer + document hash, not the document. */
export function recordAgreement(db, ownerUserId, engagementId, { signedBy, signedAt, documentSha256, method } = {}) {
  if (!db.inTransaction) return db.transaction(() => recordAgreement(db, ownerUserId, engagementId, { signedBy, signedAt, documentSha256, method })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scoped"]);
  if (gate) return gate;
  if (!cleanText(signedBy, 200)) return fail("signed_by_required");
  if (!/^[0-9a-f]{64}$/i.test(String(documentSha256 || ""))) return fail("document_sha256_required");
  const signedAtMs = signedAt ? Date.parse(signedAt) : NaN;
  if (!Number.isFinite(signedAtMs)) return fail("signed_at_required");
  const agreement = {
    signedBy: cleanText(signedBy, 200), signedAt: new Date(signedAtMs).toISOString(),
    documentSha256: String(documentSha256).toLowerCase(), method: cleanText(method, 60) || "signed_document",
  };
  updateEngagement(db, ownerUserId, engagementId, { agreement_json: JSON.stringify(agreement) });
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "agreement_recorded", detail: { signedBy: agreement.signedBy, documentSha256: agreement.documentSha256 },
  });
  return getEngagement(db, ownerUserId, engagementId);
}

const PROOF_TOKEN_TTL_MS = 72 * 3600_000;

/**
 * Auditor fix 5: issue a proof-of-control token bound to ONE engagement
 * and ONE scoped host. Only the token hash + expiry are stored; the raw
 * token is returned once. A token minted for another engagement or host,
 * an expired token, or a token that was never issued proves nothing.
 */
export function issueProof(db, ownerUserId, engagementId, { host, ttlMs } = {}) {
  if (!db.inTransaction) return db.transaction(() => issueProof(db, ownerUserId, engagementId, { host, ttlMs })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scoped", "authorized"]);
  if (gate) return gate;
  const scope = got.engagement.scope;
  if ((scope.kind || "external") === "local") return fail("local_scope_no_proof_needed");
  const hosts = (scope.hosts || []).map((h) => String(h));
  const target = host ? hosts.find((h) => h.toLowerCase() === String(host).toLowerCase()) : null;
  if (!target) return fail("proof_host_out_of_scope", { hosts });
  const token = crypto.randomBytes(24).toString("base64url");
  const ttl = Math.min(7 * 24 * 3600_000, Math.max(60_000, Number(ttlMs) || PROOF_TOKEN_TTL_MS));
  const expiresAt = Date.now() + ttl;
  const proof = normalizeProof(got.engagement.proof);
  proof.pending[target.toLowerCase()] = {
    tokenSha256: sha256(token), issuedAt: Date.now(), expiresAt,
  };
  updateEngagement(db, ownerUserId, engagementId, { proof_json: JSON.stringify(proof) });
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "proof_token_issued", detail: { host: target, expiresAt },
  });
  return { ok: true, token, host: target, expiresAt };
}

/**
 * Check a presented proof token against the pending hash/expiry for this
 * engagement+host WITHOUT consuming it — callers run this (and the scope
 * check) before any DNS/HTTP fetch, so a bad token causes no egress.
 */
export function validatePendingProof(db, ownerUserId, engagementId, { host, token } = {}) {
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scoped", "authorized"]);
  if (gate) return gate;
  // Fix2: the stop switch halts proof verification too. This gate runs
  // before any DNS/HTTP fetch in proof_verify, so a stopped engagement
  // causes zero egress — not a fetch followed by a refusal.
  if (got.engagement.stopSwitch) return fail("stop_switch_on");
  const scope = got.engagement.scope;
  const hosts = (scope.hosts || []).map((h) => String(h));
  const target = host ? hosts.find((h) => h.toLowerCase() === String(host).toLowerCase()) : null;
  if (!target) return fail("proof_host_out_of_scope", { hosts });
  if (!token) return fail("proof_token_required");
  const pending = normalizeProof(got.engagement.proof).pending[target.toLowerCase()];
  if (!pending) return fail("proof_token_not_issued");
  if (pending.expiresAt != null && pending.expiresAt < Date.now()) return fail("proof_token_expired");
  const presented = Buffer.from(sha256(token));
  const expected = Buffer.from(String(pending.tokenSha256 || ""));
  if (presented.length !== expected.length || !crypto.timingSafeEqual(presented, expected)) {
    return fail("proof_token_mismatch");
  }
  return { ok: true, host: target, engagement: got.engagement };
}

/**
 * Record a proof-of-control result for one host. The token must be the
 * live pending token issued for this engagement+host; it is consumed on
 * success. Only its hash is retained — the DB is not a credential store.
 */
export function recordProof(db, ownerUserId, engagementId, { method, host, token, verified, detail } = {}) {
  if (!db.inTransaction) return db.transaction(() => recordProof(db, ownerUserId, engagementId, { method, host, token, verified, detail })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scoped", "authorized"]);
  if (gate) return gate;
  // Fix2: refuse recording while stopped (covers the stop switch being
  // flipped mid-fetch). The pending token is not consumed, so proof can
  // complete once the switch is released.
  if (got.engagement.stopSwitch) return fail("stop_switch_on");
  if (!["dns_txt", "http_token", "local_possession"].includes(method)) return fail("proof_method_invalid");
  if (verified !== true) return fail("proof_not_verified");
  const scope = got.engagement.scope;
  const proof = normalizeProof(got.engagement.proof);
  if ((scope.kind || "external") === "local") {
    if (method !== "local_possession") return fail("proof_method_invalid_for_local_scope");
    proof.hosts._local = {
      method, tokenSha256: null, verifiedAt: new Date().toISOString(), detail: cleanText(detail, 500),
    };
  } else {
    if (method === "local_possession") return fail("proof_method_invalid_for_external_scope");
    const check = validatePendingProof(db, ownerUserId, engagementId, { host, token });
    if (!check.ok) return check;
    delete proof.pending[check.host.toLowerCase()];
    proof.hosts[check.host.toLowerCase()] = {
      method, tokenSha256: sha256(token),
      verifiedAt: new Date().toISOString(), detail: cleanText(detail, 500),
    };
    host = check.host;
  }
  updateEngagement(db, ownerUserId, engagementId, { proof_json: JSON.stringify(proof) });
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "proof_of_control_recorded", detail: { method, host: host || null },
  });
  return getEngagement(db, ownerUserId, engagementId);
}

export function setStopSwitch(db, ownerUserId, engagementId, on) {
  if (!db.inTransaction) return db.transaction(() => setStopSwitch(db, ownerUserId, engagementId, on)).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement,
    ["scoped", "authorized", "scanning", "verifying", "reported"]);
  if (gate) return gate;
  updateEngagement(db, ownerUserId, engagementId, { stop_switch: on ? 1 : 0 });
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: on ? "stop_switch_on" : "stop_switch_off", detail: {},
  });
  return getEngagement(db, ownerUserId, engagementId);
}

export function transitionEngagement(db, ownerUserId, engagementId, toState, { now = Date.now() } = {}) {
  if (!db.inTransaction) return db.transaction(() => transitionEngagement(db, ownerUserId, engagementId, toState, { now })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const eng = got.engagement;
  if (!ENGAGEMENT_STATES.includes(toState)) return fail("state_invalid");
  if (!(ALLOWED_TRANSITIONS[eng.state] || []).includes(toState)) {
    return fail("transition_not_allowed", { from: eng.state, to: toState });
  }
  if (toState === "authorized") {
    if (!eng.agreement) return fail("agreement_required");
    const proof = proofComplete(eng);
    if (!proof.ok) return fail("proof_of_control_required", { missingHosts: proof.missingHosts });
    if (eng.windowEnd != null && eng.windowEnd <= now) return fail("window_already_ended");
  }
  if (toState === "scanning") {
    if (eng.stopSwitch) return fail("stop_switch_on");
    if ((eng.scope.kind || "external") === "external") {
      if (eng.windowStart != null && now < eng.windowStart) return fail("before_window");
      if (eng.windowEnd != null && now > eng.windowEnd) return fail("after_window");
    }
  }
  if (toState === "reported") {
    const count = db.prepare("SELECT COUNT(*) AS n FROM guardian_reports WHERE engagement_id = ? AND owner_user_id = ?")
      .get(engagementId, ownerUserId).n;
    if (!count) return fail("report_required_before_reported");
  }
  const fields = { state: toState };
  if (toState === "closed") fields.closed_at = now;
  updateEngagement(db, ownerUserId, engagementId, fields);
  appendAudit(db, {
    engagementId, clientId: eng.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "state_transition", detail: { from: eng.state, to: toState },
  });
  return getEngagement(db, ownerUserId, engagementId);
}

// ── Findings ─────────────────────────────────────────────────────────────

function rowToFinding(r) {
  return {
    id: r.id, engagementId: r.engagement_id, clientId: r.client_id, ownerUserId: r.owner_user_id,
    title: r.title, severity: r.severity, category: r.category, status: r.status,
    repro: r.repro, evidence: r.evidence_json ? safeParse(r.evidence_json) : null,
    evidenceSha256: r.evidence_sha256, fixGuidance: r.fix_guidance,
    detectorId: r.detector_id, location: r.location,
    verifiedBy: r.verified_by, verifiedAt: r.verified_at,
    verificationMethod: r.verification_method, statusNote: r.status_note,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function addFinding(db, ownerUserId, engagementId, input = {}) {
  if (!db.inTransaction) return db.transaction(() => addFinding(db, ownerUserId, engagementId, input)).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scanning", "verifying"]);
  if (gate) return gate;
  const title = cleanText(input.title, 500);
  if (!title) return fail("title_required");
  if (!SEVERITIES.includes(input.severity)) return fail("severity_invalid");
  if (!CATEGORIES.includes(input.category)) return fail("category_invalid");
  let evidenceJson = null;
  if (input.evidence != null) {
    evidenceJson = JSON.stringify(input.evidence);
    if (evidenceJson.length > MAX_EVIDENCE_BYTES) return fail("evidence_too_large");
  }
  const dedupeKey = sha256([input.detectorId || "", input.location || "", title].join("|"));
  const existing = db.prepare("SELECT * FROM guardian_findings WHERE engagement_id = ? AND dedupe_key = ?")
    .get(engagementId, dedupeKey);
  if (existing) return { ok: true, finding: rowToFinding(existing), deduped: true };
  const now = Date.now();
  const findingId = id("gf");
  db.prepare(`INSERT INTO guardian_findings
    (id, engagement_id, client_id, owner_user_id, title, severity, category, status, repro,
     evidence_json, evidence_sha256, fix_guidance, detector_id, location, dedupe_key, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(findingId, engagementId, got.engagement.clientId, ownerUserId, title, input.severity,
      input.category, cleanText(input.repro, 8000), evidenceJson,
      evidenceJson ? sha256(evidenceJson) : null, cleanText(input.fixGuidance, 8000),
      cleanText(input.detectorId, 200), cleanText(input.location, 1000), dedupeKey, now, now);
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "finding_added", detail: { findingId, severity: input.severity, category: input.category, title },
  });
  const row = db.prepare("SELECT * FROM guardian_findings WHERE id = ? AND owner_user_id = ?").get(findingId, ownerUserId);
  return { ok: true, finding: rowToFinding(row), deduped: false };
}

export function listFindings(db, ownerUserId, engagementId, { status } = {}) {
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const rows = status
    ? db.prepare("SELECT * FROM guardian_findings WHERE engagement_id = ? AND owner_user_id = ? AND status = ? ORDER BY created_at ASC").all(engagementId, ownerUserId, status)
    : db.prepare("SELECT * FROM guardian_findings WHERE engagement_id = ? AND owner_user_id = ? ORDER BY created_at ASC").all(engagementId, ownerUserId);
  return { ok: true, findings: rows.map(rowToFinding) };
}

function getFindingRow(db, ownerUserId, findingId) {
  return db.prepare("SELECT * FROM guardian_findings WHERE id = ? AND owner_user_id = ?").get(findingId, ownerUserId);
}

/**
 * Verification gate: a finding becomes `verified` only with repro steps on
 * record and evidence whose stored hash still matches its content. This is
 * the same discipline as lib/verify-gate: unreproduced claims do not get
 * promoted.
 */
function findingEngagementGate(db, ownerUserId, row) {
  const got = getEngagement(db, ownerUserId, row.engagement_id);
  if (!got.ok) return got;
  return requireState(got.engagement, ["scanning", "verifying", "reported"]);
}

/**
 * Evidence gate (auditor fix 9 + fix2): non-empty evidence on record whose
 * stored SHA-256 still matches its raw content. Checked on first verify,
 * before the already-verified/fixed shortcut, before marking fixed, and
 * again at report generation — evidence tampered with (or removed) after
 * verification must not ride the verified status into a client report.
 */
function evidenceGate(row) {
  if (!row.evidence_json || !row.evidence_sha256
      || ["{}", "[]", "null", '""'].includes(String(row.evidence_json).trim())) {
    return fail("evidence_required_to_verify", { findingId: row.id });
  }
  if (sha256(row.evidence_json) !== row.evidence_sha256) {
    return fail("evidence_hash_mismatch", { findingId: row.id });
  }
  return null;
}

export function verifyFinding(db, ownerUserId, findingId, { method } = {}) {
  if (!db.inTransaction) return db.transaction(() => verifyFinding(db, ownerUserId, findingId, { method })).immediate();
  ensureGuardianSchema(db);
  const row = getFindingRow(db, ownerUserId, findingId);
  if (!row) return fail("finding_not_found");
  const gate = findingEngagementGate(db, ownerUserId, row);
  if (gate) return gate;
  if (row.status === "verified" || row.status === "fixed") {
    // Fix2: hash-check evidence BEFORE the idempotent shortcut, so a
    // finding whose evidence was tampered with after verification does
    // not keep returning ok on re-verify.
    const evidence = evidenceGate(row);
    if (evidence) return evidence;
    return { ok: true, finding: rowToFinding(row) };
  }
  if (!row.repro || !String(row.repro).trim()) return fail("repro_required_to_verify");
  if (!cleanText(method, 100)) return fail("verification_method_required");
  // Auditor fix 9: verified requires evidence on record, hash-intact.
  // Repro steps alone are a claim, not a reproduction.
  const evidence = evidenceGate(row);
  if (evidence) return evidence;
  const now = Date.now();
  db.prepare(`UPDATE guardian_findings SET status = 'verified', verified_by = ?, verified_at = ?,
    verification_method = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
    .run(ownerUserId, now, cleanText(method, 100), now, findingId, ownerUserId);
  appendAudit(db, {
    engagementId: row.engagement_id, clientId: row.client_id, ownerUserId, actorUserId: ownerUserId,
    action: "finding_verified", detail: { findingId, method: cleanText(method, 100) },
  });
  return { ok: true, finding: rowToFinding(getFindingRow(db, ownerUserId, findingId)) };
}

export function setFindingStatus(db, ownerUserId, findingId, status, { note } = {}) {
  if (!db.inTransaction) return db.transaction(() => setFindingStatus(db, ownerUserId, findingId, status, { note })).immediate();
  ensureGuardianSchema(db);
  const row = getFindingRow(db, ownerUserId, findingId);
  if (!row) return fail("finding_not_found");
  const gate = findingEngagementGate(db, ownerUserId, row);
  if (gate) return gate;
  if (!FINDING_STATUSES.includes(status)) return fail("status_invalid");
  if (status === "verified") return verifyFinding(db, ownerUserId, findingId, { method: note || "manual_repro" });
  if (status === "fixed") {
    if (row.status !== "verified") return fail("only_verified_findings_can_be_fixed");
    if (!cleanText(note, 2000)) return fail("retest_note_required");
    // Fix2: evidence must still be hash-intact to carry the finding to
    // fixed (and from there into a report).
    const evidence = evidenceGate(row);
    if (evidence) return evidence;
  }
  if (status === "accepted_risk" && !cleanText(note, 2000)) return fail("acceptance_note_required");
  const now = Date.now();
  db.prepare("UPDATE guardian_findings SET status = ?, status_note = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
    .run(status, cleanText(note, 2000), now, findingId, ownerUserId);
  appendAudit(db, {
    engagementId: row.engagement_id, clientId: row.client_id, ownerUserId, actorUserId: ownerUserId,
    action: "finding_status", detail: { findingId, from: row.status, to: status },
  });
  return { ok: true, finding: rowToFinding(getFindingRow(db, ownerUserId, findingId)) };
}

// ── Files & reports ──────────────────────────────────────────────────────

export function addFile(db, ownerUserId, engagementId, { name, content, kind } = {}) {
  if (!db.inTransaction) return db.transaction(() => addFile(db, ownerUserId, engagementId, { name, content, kind })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  const gate = requireState(got.engagement, ["scanning", "verifying", "reported"]);
  if (gate) return gate;
  const cleanName = cleanText(name, 300);
  if (!cleanName) return fail("name_required");
  const text = String(content ?? "");
  const size = Buffer.byteLength(text, "utf8");
  if (size > MAX_FILE_BYTES) return fail("file_too_large", { maxBytes: MAX_FILE_BYTES });
  const fileId = id("gfile");
  const digest = sha256(text);
  db.prepare(`INSERT INTO guardian_files
    (id, engagement_id, client_id, owner_user_id, name, kind, sha256, size_bytes, content, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fileId, engagementId, got.engagement.clientId, ownerUserId, cleanName,
      cleanText(kind, 60) || "evidence", digest, size, text, Date.now());
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "file_added", detail: { fileId, name: cleanName, sha256: digest, sizeBytes: size },
  });
  return { ok: true, file: { id: fileId, engagementId, clientId: got.engagement.clientId, name: cleanName, sha256: digest, sizeBytes: size } };
}

export function getFile(db, ownerUserId, fileId) {
  ensureGuardianSchema(db);
  const row = db.prepare("SELECT * FROM guardian_files WHERE id = ? AND owner_user_id = ?").get(fileId, ownerUserId);
  if (!row) return fail("file_not_found");
  return {
    ok: true,
    file: {
      id: row.id, engagementId: row.engagement_id, clientId: row.client_id, name: row.name,
      kind: row.kind, sha256: row.sha256, sizeBytes: row.size_bytes, content: row.content,
      createdAt: row.created_at,
    },
  };
}

export function generateReport(db, ownerUserId, engagementId, { format = "md" } = {}) {
  if (!db.inTransaction) return db.transaction(() => generateReport(db, ownerUserId, engagementId, { format })).immediate();
  const got = getEngagement(db, ownerUserId, engagementId);
  if (!got.ok) return got;
  if (!["html", "md", "json"].includes(format)) return fail("format_invalid");
  const gate = requireState(got.engagement, ["verifying", "reported"]);
  if (gate) {
    return gate.reason === "engagement_closed"
      ? gate : fail("report_requires_verifying_state", { state: got.engagement.state });
  }
  const clientRow = db.prepare("SELECT * FROM guardian_clients WHERE id = ? AND owner_user_id = ?")
    .get(got.engagement.clientId, ownerUserId);
  // Fix2: recheck evidence hashes at report generation. Verification
  // checked them once, but the raw evidence_json is what the hash covers
  // (listFindings returns it parsed), so re-read the included rows raw.
  // A tampered/removed evidence record refuses the whole report — no
  // report row is persisted — rather than shipping or silently dropping
  // a verified finding.
  const includedRows = db.prepare(
    `SELECT id, evidence_json, evidence_sha256 FROM guardian_findings
     WHERE engagement_id = ? AND owner_user_id = ? AND status IN ('verified', 'fixed')
     ORDER BY created_at ASC`,
  ).all(engagementId, ownerUserId);
  for (const row of includedRows) {
    const evidence = evidenceGate(row);
    if (evidence) return evidence;
  }
  const findings = listFindings(db, ownerUserId, engagementId).findings;
  const data = buildReportData({
    engagement: got.engagement,
    client: clientRow ? rowToClient(clientRow) : null,
    findings,
  });
  const content = renderReport(format, data);
  const reportId = id("gr");
  const digest = sha256(content);
  db.prepare(`INSERT INTO guardian_reports
    (id, engagement_id, client_id, owner_user_id, format, content, sha256, finding_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(reportId, engagementId, got.engagement.clientId, ownerUserId, format, content, digest,
      data.findings.length, Date.now());
  appendAudit(db, {
    engagementId, clientId: got.engagement.clientId, ownerUserId, actorUserId: ownerUserId,
    action: "report_generated", detail: { reportId, format, findingCount: data.findings.length, sha256: digest },
  });
  return {
    ok: true,
    report: {
      id: reportId, engagementId, clientId: got.engagement.clientId, format,
      content, sha256: digest, findingCount: data.findings.length,
    },
  };
}

export function getReport(db, ownerUserId, reportId) {
  ensureGuardianSchema(db);
  const row = db.prepare("SELECT * FROM guardian_reports WHERE id = ? AND owner_user_id = ?").get(reportId, ownerUserId);
  if (!row) return fail("report_not_found");
  return {
    ok: true,
    report: {
      id: row.id, engagementId: row.engagement_id, clientId: row.client_id, format: row.format,
      content: row.content, sha256: row.sha256, findingCount: row.finding_count, createdAt: row.created_at,
    },
  };
}
