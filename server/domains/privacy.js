// server/domains/privacy.js
//
// Privacy lens backend — consent & data-privacy management (OneTrust / Apple
// Privacy parity). The original four macros (dataInventory, consentAudit,
// impactAssessment, breachResponse) operate on artifact.data; the macros added
// below operate on real per-user state stored in globalThis._concordSTATE so a
// user can actually exercise the controls (DSAR, per-lens sharing, access log,
// data export, cookie banner config, retention policy, federation flow map).
//
// Default retention windows (days) per data category. 0 = keep forever.
// Exported so server/emergent/privacy-retention-sweep.js (the heartbeat that
// actually ENFORCES this config — see that file for the honest scope of what
// it can and can't act on) has a single source of truth instead of a second,
// driftable copy.
export const RETENTION_CATEGORIES = [
  { category: "chat_history", defaultDays: 365 },
  { category: "world_activity", defaultDays: 180 },
  { category: "access_logs", defaultDays: 90 },
  { category: "dsar_records", defaultDays: 730 },
  { category: "search_queries", defaultDays: 30 },
  { category: "drafts", defaultDays: 0 },
];

// The three enforcement actions a user can attach to a retention category.
export const RETENTION_ACTIONS = ["delete", "anonymize", "archive"];

// ───────────────────────────────────────────────────────────────────────────
// Module-scope substrate helpers. These used to live inside
// registerPrivacyActions(), but the Wave-4 gap-closure ("privacy access log
// is nearly empty because almost nothing calls recordAccess") needs a
// recorder callable directly from server.js's runMacro() hot path, before
// registerPrivacyActions() has necessarily run in that module instance's
// call order. Hoisting them to module scope also means there is now exactly
// ONE implementation the `recordAccess` macro and the runMacro chokepoint
// both call — no drift between "the macro version" and "the hot-path
// version" of what an access event looks like.
// ───────────────────────────────────────────────────────────────────────────

/** Lazily provision the per-domain state container. */
function privacyState() {
  const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
  if (!STATE.privacyLens) {
    STATE.privacyLens = {
      dsars: new Map(),        // userId -> Map<dsarId, request>
      lensSharing: new Map(),  // userId -> Map<lensId, { read, share }>
      accessLog: new Map(),    // userId -> Array<accessEvent>
      cookieConfig: new Map(), // userId -> bannerConfig
      retention: new Map(),    // userId -> Map<category, { windowDays, action }>
      flows: new Map(),        // userId -> Map<flowId, dataFlow>
      dpo: new Map(),          // userId -> { inventory: [], consents: [] }
    };
  }
  return STATE.privacyLens;
}

/** Persist the global STATE if the host wired a debounced saver. */
function save() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}

/** Resolve the calling user's id from ctx, defaulting to a shared bucket. */
function uidOf(ctx) {
  return (ctx && (ctx.userId || (ctx.actor && ctx.actor.userId))) || "anon";
}

/** Per-user Map accessor that auto-creates the bucket. */
function userMap(parent, uid) {
  if (!parent.has(uid)) parent.set(uid, new Map());
  return parent.get(uid);
}

const now = () => Date.now();
const rid = (p) => `${p}_${now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const clean = (v, max = 2000) => String(v == null ? "" : v).trim().slice(0, max);

/**
 * The privacy slice of a portable account export. Reads only this user's
 * buckets — does not create empty ones — so a download for A never picks
 * up B's DSARs, sharing toggles, or access log.
 */
export function privacyExportForUser(uid) {
  if (!uid) return null;
  const s = privacyState();
  const dsars = [...(s.dsars.get(uid)?.values() || [])];
  const lensSharing = [...(s.lensSharing.get(uid)?.entries() || [])]
    .map(([lensId, v]) => ({ lensId, ...v }));
  const accessLog = s.accessLog.get(uid) || [];
  const retention = [...(s.retention.get(uid)?.entries() || [])]
    .map(([category, v]) => ({ category, ...v }));
  const flows = [...(s.flows.get(uid)?.values() || [])];
  const cookieConfig = s.cookieConfig.get(uid) || null;
  return {
    spec: "concord-privacy-export/v1",
    userId: uid,
    generatedAt: now(),
    sections: { dsars, lensSharing, accessLog, retention, flows, cookieConfig },
  };
}

// Bound on the per-user access-log array. O(1) unshift + length-clamp on
// every append; this is the "capped ring buffer" — never an unbounded
// array, never a synchronous DB write on this hot path.
const ACCESS_LOG_MAX_EVENTS_PER_USER = 500;

/**
 * Append one access-log event for `userId`. Single shared implementation —
 * called by BOTH the `recordAccess` lens macro (explicit, human/caller-
 * supplied fields, source defaults "manual") and the runMacro() hot-path
 * recorder in server.js (source "lens-action", ~:11166, right next to
 * `_macroTelemetry.recordInvocation`).
 *
 * Cost/safety, matching the telemetry recorder it sits beside: O(1) —
 * one Map lookup + array unshift + length clamp, no DB write, wrapped so it
 * can NEVER throw into the caller (a broken recorder must never break a
 * live macro dispatch). Bounded: capped at ACCESS_LOG_MAX_EVENTS_PER_USER
 * per user (ring-buffer semantics — oldest entries fall off the end); the
 * privacy-retention-sweep heartbeat separately time-bounds these by the
 * user's declared `access_logs` retention policy.
 *
 * HONESTY: the `source` field on the produced event says how the event was
 * captured. The hot-path caller MUST pass source: "lens-action" — this
 * records ONLY "a lens macro was invoked by this user", not a general
 * "every backend data touch" claim. Do not relabel a lens-action-sourced
 * event as a broader access claim downstream (see the privacy lens's
 * "Privacy Activity Log" copy — it must describe this scope honestly).
 *
 * @param {string|null|undefined} userId
 * @param {object} [opts]
 * @param {string} [opts.actor] who/what performed the access (default "system")
 * @param {string} [opts.actorKind] e.g. "lens" | "agent" | "user"
 * @param {string} [opts.lensId] the domain/lens the access happened through
 * @param {string} [opts.domain] alias for lensId (matches runMacro's arg name)
 * @param {string} [opts.macro] the macro/action name invoked, if known
 * @param {string} [opts.dataCategory] coarse category label
 * @param {string} [opts.operation] "read" | "write" | "share" | "delete" (default "read")
 * @param {string} [opts.source] "manual" | "lens-action" (default "lens-action")
 * @returns {object|null} the recorded event, or null if recording failed
 */
export function appendAccessEvent(userId, opts = {}) {
  try {
    const uid = userId || "anon";
    const s = privacyState();
    if (!s.accessLog.has(uid)) s.accessLog.set(uid, []);
    const log = s.accessLog.get(uid);
    const event = {
      id: rid("acc"),
      at: now(),
      actor: clean(opts.actor || "system", 64),
      actorKind: clean(opts.actorKind || "lens", 24),
      lensId: clean(opts.lensId ?? opts.domain ?? "", 48),
      macro: clean(opts.macro ?? opts.name ?? "", 64),
      dataCategory: clean(opts.dataCategory || "general", 48),
      operation: clean(opts.operation || "read", 24),
      source: clean(opts.source || "lens-action", 24),
    };
    log.unshift(event);
    if (log.length > ACCESS_LOG_MAX_EVENTS_PER_USER) log.length = ACCESS_LOG_MAX_EVENTS_PER_USER;
    return event;
  } catch (_e) {
    return null;
  }
}

import { guardAnonWrites } from "../lib/lens-authz.js";
import { checkText } from "../lib/bounds.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { advisory } from "../lib/lens-inputs.js";
import { measuredPercent } from "../lib/measured-rate.js";

export default function registerPrivacyActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("privacy", "dataInventory", advisory("checklist heuristic; not a legal GDPR/CCPA assessment", (ctx, artifact, _params) => { const items = artifact.data?.dataItems || []; if (items.length === 0) return { ok: true, result: { message: "Add data items to inventory." } }; const byCategory = {}; const sensitive = items.filter(i => i.sensitive || i.pii); for (const i of items) { const c = i.category || "other"; byCategory[c] = (byCategory[c] || 0) + 1; } return { ok: true, result: { totalItems: items.length, sensitiveItems: sensitive.length, categories: byCategory, riskLevel: sensitive.length > items.length * 0.5 ? "high" : sensitive.length > 0 ? "moderate" : "low", gdprRelevant: sensitive.length > 0, recommendations: sensitive.length > 0 ? ["Implement encryption at rest", "Review access controls", "Document data processing purposes", "Ensure deletion capability"] : ["Continue monitoring data collection"] } }; }));
  registerLensAction("privacy", "consentAudit", advisory("checklist heuristic; not a legal GDPR/CCPA assessment", (ctx, artifact, _params) => { const consents = artifact.data?.consents || []; const active = consents.filter(c => c.status === "active" || c.granted); const expired = consents.filter(c => c.expiry && new Date(c.expiry) < new Date()); const withdrawn = consents.filter(c => c.status === "withdrawn"); const consentRate = measuredPercent(consents.length, consents.length > 0 ? Math.round((active.length / consents.length) * 100) : null); return { ok: true, result: { totalConsents: consents.length, active: active.length, expired: expired.length, withdrawn: withdrawn.length, complianceRate: consentRate.value, reason: consentRate.reason, issues: expired.map(c => ({ user: c.user || c.subject, expiredOn: c.expiry })), action: consents.length === 0 ? "No consents recorded" : expired.length > 0 ? "Re-consent required for expired records" : "All consents current" } }; }));
  registerLensAction("privacy", "impactAssessment", advisory("checklist heuristic; not a legal GDPR/CCPA assessment", (ctx, artifact, _params) => { const data = artifact.data || {}; const dataTypes = data.dataTypes || []; const purposes = data.purposes || []; const hasMinors = data.involvesMinors || false; const crossBorder = data.crossBorderTransfer || false; const riskFactors = [dataTypes.length > 5 ? "large-data-scope" : null, hasMinors ? "involves-minors" : null, crossBorder ? "cross-border-transfer" : null, dataTypes.some(d => (d.type||d).toLowerCase().includes("health") || (d.type||d).toLowerCase().includes("biometric")) ? "special-category-data" : null].filter(Boolean); return { ok: true, result: { dataTypesCount: dataTypes.length, purposes: purposes.length, riskFactors, riskLevel: riskFactors.length >= 3 ? "high" : riskFactors.length >= 1 ? "moderate" : "low", dpiaRequired: riskFactors.length >= 2, mitigations: riskFactors.map(r => ({ risk: r, mitigation: r === "involves-minors" ? "Implement parental consent" : r === "cross-border-transfer" ? "Ensure adequacy decision or SCCs" : r === "special-category-data" ? "Explicit consent required" : "Review data minimization" })) } }; }));
  registerLensAction("privacy", "breachResponse", (ctx, artifact, _params) => { const data = artifact.data || {}; const severity = (data.severity || "medium").toLowerCase(); const affected = parseInt(data.affectedUsers) || 0; const dataTypes = data.compromisedData || []; const timeline = { immediate: ["Contain the breach", "Preserve evidence", "Assess scope"], within24h: ["Notify DPO", "Document findings", "Begin remediation"], within72h: ["Notify supervisory authority (GDPR)", "Prepare user notification", "Implement fixes"], within30d: ["Full incident report", "Policy review", "Staff retraining"] }; return { ok: true, result: { severity, affectedUsers: affected, compromisedDataTypes: dataTypes, notificationRequired: affected > 0 && severity !== "low", regulatoryDeadline: "72 hours (GDPR)", timeline, priorityActions: timeline.immediate } }; });

  // ───────────────────────────────────────────────────────────────────────────
  // Per-user privacy substrate — DSAR, per-lens toggles, access log, export,
  // cookie banner, retention policy, federation flow map. The shared helpers
  // (privacyState/save/uidOf/userMap/now/rid/clean/appendAccessEvent) now
  // live at module scope above — see the comment there for why.
  // ───────────────────────────────────────────────────────────────────────────

  // The lenses a user can grant/revoke per-lens data access for. Kept as a
  // stable list so the UI can render a complete toggle grid.
  const SHAREABLE_LENSES = [
    "chat", "world", "music", "code", "marketplace", "atlas", "healthcare",
    "crypto", "message", "accounting", "research", "legal",
  ];

  // ── DSAR — data subject access request handler ────────────────────────────
  // Submit / list / advance access, export, deletion or rectification requests.
  registerLensAction("privacy", "dsarSubmit", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const kind = clean(params?.kind || "access", 32).toLowerCase();
      const valid = ["access", "export", "deletion", "rectification"];
      if (!valid.includes(kind)) {
        return { ok: false, error: `kind must be one of ${valid.join(", ")}` };
      }
      // Blank-that-saves: a DSAR with an empty note is not a request worth
      // queueing — refuse rather than persist note:"".
      // GB-1539 (FIX-privacy-005): the note is NOTE class (5,000) — over
      // that it refuses with the limit named instead of truncating
      // silently at 1,000.
      const badNote = checkText("note", params?.note, "note");
      if (badNote) return badNote;
      const note = clean(params?.note, 5000);
      if (!note) {
        return { ok: false, error: "note required" };
      }
      const s = privacyState();
      const bucket = userMap(s.dsars, uid);
      const submittedAt = now(); // read once: the due date is exactly 30 days after it
      const req = {
        id: rid("dsar"),
        kind,
        note,
        status: "received",
        submittedAt,
        // GDPR: controller must respond within one month.
        dueAt: submittedAt + 30 * 24 * 3600 * 1000,
        history: [{ status: "received", at: submittedAt }],
        resolvedAt: null,
      };
      bucket.set(req.id, req);
      save();
      return { ok: true, result: { request: req, totalRequests: bucket.size } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "dsarList", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const bucket = userMap(s.dsars, uid);
      const requests = [...bucket.values()].sort((a, b) => b.submittedAt - a.submittedAt);
      const open = requests.filter(r => r.status !== "completed" && r.status !== "rejected");
      const overdue = open.filter(r => r.dueAt < now());
      return {
        ok: true,
        result: {
          requests,
          totalRequests: requests.length,
          openCount: open.length,
          overdueCount: overdue.length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "dsarAdvance", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const dsarId = clean(params?.dsarId, 64);
      const next = clean(params?.status || "", 32).toLowerCase();
      const flow = ["received", "in_review", "completed", "rejected"];
      if (!flow.includes(next)) {
        return { ok: false, error: `status must be one of ${flow.join(", ")}` };
      }
      const s = privacyState();
      const bucket = userMap(s.dsars, uid);
      const req = bucket.get(dsarId);
      if (!req) return { ok: false, error: "request not found" };
      req.status = next;
      req.history.push({ status: next, at: now() });
      if (next === "completed" || next === "rejected") req.resolvedAt = now();
      save();
      return { ok: true, result: { request: req } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── DSAR delete (FIX-privacy-004) ───────────────────────────────────────
  // A filed request could be advanced but never removed, so test and
  // mistaken requests lived forever as leftovers. Owner-scoped like
  // every other DSAR action: a caller can only delete their own.
  registerLensAction("privacy", "dsarDelete", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const dsarId = clean(params?.dsarId, 64);
      if (!dsarId) return { ok: false, error: "dsarId required" };
      const s = privacyState();
      const bucket = userMap(s.dsars, uid);
      if (!bucket.has(dsarId)) return { ok: false, error: "request not found" };
      bucket.delete(dsarId);
      save();
      return { ok: true, result: { deleted: dsarId, totalRequests: bucket.size } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── DPO studio working sets (FIX-privacy-001) ───────────────────────────
  // The DPO Inventory / Consent tools held their rows in browser memory
  // only — a create showed instantly, then vanished on tab switch and
  // reload, silently, against the tools' own presentation as a register
  // and a catalog. The working sets now persist per user, like every
  // other privacy control in this domain.
  function dpoBucket(s, uid) {
    if (!s.dpo.has(uid)) s.dpo.set(uid, { inventory: [], consents: [] });
    return s.dpo.get(uid);
  }
  registerLensAction("privacy", "dpoGet", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const b = dpoBucket(s, uid);
      return { ok: true, result: { inventory: b.inventory, consents: b.consents } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  registerLensAction("privacy", "dpoSet", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const which = clean(params?.which, 16);
      if (which !== "inventory" && which !== "consents") {
        return { ok: false, error: "which must be inventory or consents" };
      }
      const items = Array.isArray(params?.items) ? params.items : null;
      if (!items) return { ok: false, error: "items must be an array" };
      if (items.length > 200) return { ok: false, error: "too many items (max 200)" };
      const cleaned = [];
      for (const it of items) {
        if (which === "inventory") {
          const category = clean(it?.category, 64);
          if (!category) return { ok: false, error: "every inventory item needs a category" };
          cleaned.push({ category, sensitive: !!it?.sensitive });
        } else {
          const subject = clean(it?.subject, 64);
          if (!subject) return { ok: false, error: "every consent record needs a subject" };
          const status = ["active", "withdrawn", "pending"].includes(it?.status) ? it.status : "active";
          cleaned.push({ subject, status, expiry: clean(it?.expiry, 16) });
        }
      }
      const s = privacyState();
      const b = dpoBucket(s, uid);
      b[which] = cleaned;
      save();
      return { ok: true, result: { which, items: cleaned, total: cleaned.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Per-lens data-sharing toggles ─────────────────────────────────────────
  registerLensAction("privacy", "lensSharingGet", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const bucket = userMap(s.lensSharing, uid);
      const lenses = SHAREABLE_LENSES.map((lensId) => {
        const v = bucket.get(lensId) || { read: true, share: false };
        return { lensId, read: !!v.read, share: !!v.share };
      });
      return {
        ok: true,
        result: {
          lenses,
          readEnabled: lenses.filter(l => l.read).length,
          shareEnabled: lenses.filter(l => l.share).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "lensSharingSet", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const lensId = clean(params?.lensId, 48);
      if (!SHAREABLE_LENSES.includes(lensId)) {
        return { ok: false, error: "unknown lensId" };
      }
      const s = privacyState();
      const bucket = userMap(s.lensSharing, uid);
      const cur = bucket.get(lensId) || { read: true, share: false };
      const next = {
        read: params?.read === undefined ? cur.read : !!params.read,
        share: params?.share === undefined ? cur.share : !!params.share,
      };
      // Sharing implies read — can't share what you can't read.
      if (next.share) next.read = true;
      next.updatedAt = now();
      bucket.set(lensId, next);
      save();
      return { ok: true, result: { lensId, ...next } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Privacy activity log ──────────────────────────────────────────────────
  // recordAccess is also callable by other subsystems to append an event;
  // accessLog returns the recent timeline for the UI. Both this macro AND
  // the runMacro() hot-path recorder (server.js, next to
  // _macroTelemetry.recordInvocation) go through the single shared
  // appendAccessEvent() implementation above — no drift between the two.
  registerLensAction("privacy", "recordAccess", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const event = appendAccessEvent(uid, {
        actor: params?.actor,
        actorKind: params?.actorKind,
        lensId: params?.lensId,
        dataCategory: params?.dataCategory,
        operation: params?.operation,
        // Explicit macro call — distinct from the automatic hot-path
        // "lens-action" default so the two provenances stay distinguishable.
        source: "manual",
      });
      if (!event) return { ok: false, error: "failed to record access event" };
      const log = privacyState().accessLog.get(uid) || [];
      save();
      return { ok: true, result: { event, logSize: log.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "accessLog", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const limit = Math.min(Math.max(parseInt(params?.limit) || 50, 1), 200);
      const s = privacyState();
      const log = s.accessLog.get(uid) || [];
      const events = log.slice(0, limit);
      const byActor = {};
      const byOperation = {};
      for (const e of log) {
        byActor[e.actor] = (byActor[e.actor] || 0) + 1;
        byOperation[e.operation] = (byOperation[e.operation] || 0) + 1;
      }
      return {
        ok: true,
        result: { events, totalEvents: log.length, byActor, byOperation },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Data export — "download my data" bundle ───────────────────────────────
  registerLensAction("privacy", "dataExport", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const bundle = privacyExportForUser(uid);
      const sections = bundle?.sections || {};
      const dsars = sections.dsars || [];
      const lensSharing = sections.lensSharing || [];
      const accessLog = sections.accessLog || [];
      const retention = sections.retention || [];
      const flows = sections.flows || [];
      const counts = {
        dsars: dsars.length,
        lensSharing: lensSharing.length,
        accessLog: accessLog.length,
        retention: retention.length,
        flows: flows.length,
      };
      const totalRecords = Object.values(counts).reduce((a, b) => a + b, 0);
      return {
        ok: true,
        result: {
          bundle,
          counts,
          totalRecords,
          // Size estimate so the UI can show a download weight before serializing.
          estimatedBytes: JSON.stringify(bundle).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Cookie / tracker consent banner config ───────────────────────────────
  registerLensAction("privacy", "cookieConfigGet", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const cfg = s.cookieConfig.get(uid) || {
        bannerEnabled: true,
        position: "bottom",
        defaultState: "opt_in",
        categories: {
          essential: { enabled: true, locked: true },
          functional: { enabled: false, locked: false },
          analytics: { enabled: false, locked: false },
          advertising: { enabled: false, locked: false },
        },
        consentString: null,
        updatedAt: null,
      };
      return { ok: true, result: { config: cfg } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "cookieConfigSet", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const positions = ["top", "bottom", "modal"];
      const states = ["opt_in", "opt_out"];
      const incoming = params?.config || params || {};
      const incomingCats = incoming.categories || {};
      const cats = {};
      for (const c of ["essential", "functional", "analytics", "advertising"]) {
        const locked = c === "essential";
        const enabled = locked ? true : !!incomingCats[c]?.enabled;
        cats[c] = { enabled, locked };
      }
      // A reproducible consent string encodes the four-category decision.
      const consentString = ["essential", "functional", "analytics", "advertising"]
        .map(c => cats[c].enabled ? "1" : "0").join("");
      const cfg = {
        bannerEnabled: incoming.bannerEnabled === undefined ? true : !!incoming.bannerEnabled,
        position: positions.includes(incoming.position) ? incoming.position : "bottom",
        defaultState: states.includes(incoming.defaultState) ? incoming.defaultState : "opt_in",
        categories: cats,
        consentString,
        updatedAt: now(),
      };
      s.cookieConfig.set(uid, cfg);
      save();
      return { ok: true, result: { config: cfg } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Retention policy editor ───────────────────────────────────────────────
  registerLensAction("privacy", "retentionGet", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const bucket = userMap(s.retention, uid);
      const policies = RETENTION_CATEGORIES.map(({ category, defaultDays }) => {
        const v = bucket.get(category);
        return {
          category,
          windowDays: v ? v.windowDays : defaultDays,
          action: v ? v.action : "delete",
          isDefault: !v,
        };
      });
      return { ok: true, result: { policies } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "retentionSet", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const category = clean(params?.category, 48);
      if (!RETENTION_CATEGORIES.some(c => c.category === category)) {
        return { ok: false, error: "unknown retention category" };
      }
      const action = RETENTION_ACTIONS.includes(params?.action) ? params.action : "delete";
      // FIX-privacy-002: an out-of-range or non-numeric window is REFUSED
      // in words — the old silent clamp to 3650 mangled typed values
      // (a typed 400 could land as the 3650 max with no sign anything
      // had been overridden).
      const windowDays = Number(params?.windowDays);
      if (!Number.isFinite(windowDays) || !Number.isInteger(windowDays) || windowDays < 0 || windowDays > 3650) {
        return { ok: false, error: "windowDays must be a whole number of days between 0 and 3650" };
      }
      const s = privacyState();
      const bucket = userMap(s.retention, uid);
      const policy = { windowDays, action, updatedAt: now() };
      bucket.set(category, policy);
      save();
      return { ok: true, result: { category, ...policy } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Observability for the retention-sweep heartbeat
  // (server/emergent/privacy-retention-sweep.js). Lets the retention-policy
  // UI honestly show "last swept: <time>, N records actioned" instead of the
  // config being a write-only register nobody can verify is enforced.
  // ENFORCED_CATEGORIES / DECLARED_ONLY_CATEGORIES are duplicated (not
  // imported) from the sweep module deliberately — this macro must stay
  // readable/callable even if the sweep module fails to load, and the split
  // is a stable, documented fact about the data model (which categories have
  // a real per-user store this domain owns), not sweep implementation detail.
  const ENFORCEABLE_CATEGORIES = ["access_logs", "dsar_records"];
  const DECLARED_ONLY_CATEGORIES = RETENTION_CATEGORIES
    .map(c => c.category)
    .filter(c => !ENFORCEABLE_CATEGORIES.includes(c));
  registerLensAction("privacy", "retentionSweepStatus", (_ctx, _artifact, _params) => {
    try {
      const s = privacyState();
      const sweep = s.retentionSweep || null;
      return {
        ok: true,
        result: {
          hasRun: !!sweep,
          lastRunAt: sweep?.lastRunAt || null,
          totalRuns: sweep?.totalRuns || 0,
          lastActioned: sweep?.lastActioned || 0,
          totalActionedAllTime: sweep?.totalActionedAllTime || 0,
          byCategory: sweep?.byCategory || {},
          enforcedCategories: ENFORCEABLE_CATEGORIES,
          declaredOnlyCategories: DECLARED_ONLY_CATEGORIES,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Third-party data-flow map (federation) ───────────────────────────────
  registerLensAction("privacy", "flowRegister", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const destination = clean(params?.destination, 96);
      if (!destination) return { ok: false, error: "destination required" };
      const s = privacyState();
      const bucket = userMap(s.flows, uid);
      const flow = {
        id: rid("flow"),
        destination,
        destinationKind: clean(params?.destinationKind || "federation_peer", 32),
        dataCategory: clean(params?.dataCategory || "shadow_dtu", 48),
        direction: params?.direction === "inbound" ? "inbound" : "outbound",
        purpose: clean(params?.purpose || "knowledge federation", 240),
        active: params?.active === undefined ? true : !!params.active,
        registeredAt: now(),
      };
      bucket.set(flow.id, flow);
      save();
      return { ok: true, result: { flow, totalFlows: bucket.size } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "flowMap", (ctx, _artifact, _params) => {
    try {
      const uid = uidOf(ctx);
      const s = privacyState();
      const bucket = userMap(s.flows, uid);
      const flows = [...bucket.values()].sort((a, b) => b.registeredAt - a.registeredAt);
      const outbound = flows.filter(f => f.direction === "outbound" && f.active);
      const inbound = flows.filter(f => f.direction === "inbound" && f.active);
      // Node/edge graph the frontend MapView / TreeDiagram can render directly.
      const nodes = [{ id: "you", label: "Your data", kind: "self" }];
      const edges = [];
      for (const f of flows) {
        const nodeId = `dest_${f.id}`;
        nodes.push({ id: nodeId, label: f.destination, kind: f.destinationKind });
        edges.push({
          from: f.direction === "outbound" ? "you" : nodeId,
          to: f.direction === "outbound" ? nodeId : "you",
          label: f.dataCategory,
          active: f.active,
        });
      }
      return {
        ok: true,
        result: {
          flows,
          graph: { nodes, edges },
          outboundCount: outbound.length,
          inboundCount: inbound.length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("privacy", "flowToggle", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const flowId = clean(params?.flowId, 64);
      const s = privacyState();
      const bucket = userMap(s.flows, uid);
      const flow = bucket.get(flowId);
      if (!flow) return { ok: false, error: "flow not found" };
      flow.active = params?.active === undefined ? !flow.active : !!params.active;
      flow.updatedAt = now();
      save();
      return { ok: true, result: { flow } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // flowDelete (FIX-privacy-004) — remove one of the caller's own flows;
  // flows could be registered and toggled but never removed.
  registerLensAction("privacy", "flowDelete", (ctx, _artifact, params) => {
    try {
      const uid = uidOf(ctx);
      const flowId = clean(params?.flowId, 64);
      if (!flowId) return { ok: false, error: "flowId required" };
      const s = privacyState();
      const bucket = userMap(s.flows, uid);
      if (!bucket.has(flowId)) return { ok: false, error: "flow not found" };
      bucket.delete(flowId);
      save();
      return { ok: true, result: { deleted: flowId, totalFlows: bucket.size } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Header export provider (FIX-privacy-008) — the lens header's
  // JSON/CSV export reads the generic artifact store plus registered
  // providers; every privacy record lives in this domain's per-user
  // STATE buckets, so without a provider the header export reported
  // "no saved lens items" while the lens was full of the caller's own
  // records. Scoped to the calling user, read-only (no buckets created).
  registerLensExportProvider("privacy", (ctx) => {
    const uid = uidOf(ctx);
    const s = privacyState();
    const rows = [];
    const dsars = s.dsars.get(uid);
    if (dsars) {
      for (const r of dsars.values()) {
        rows.push({ id: r.id, type: "dsar_request", title: `${r.kind} request`, createdAt: r.submittedAt, updatedAt: r.resolvedAt || r.submittedAt, data: r });
      }
    }
    const flows = s.flows.get(uid);
    if (flows) {
      for (const f of flows.values()) {
        rows.push({ id: f.id, type: "data_flow", title: f.destination, createdAt: f.registeredAt, updatedAt: f.updatedAt || f.registeredAt, data: f });
      }
    }
    const retention = s.retention.get(uid);
    if (retention) {
      for (const [category, v] of retention.entries()) {
        rows.push({ id: `retention_${category}`, type: "retention_policy", title: category, createdAt: v.updatedAt, updatedAt: v.updatedAt, data: { category, ...v } });
      }
    }
    const sharing = s.lensSharing.get(uid);
    if (sharing) {
      for (const [lensId, v] of sharing.entries()) {
        rows.push({ id: `sharing_${lensId}`, type: "lens_sharing", title: lensId, createdAt: v.updatedAt, updatedAt: v.updatedAt, data: { lensId, ...v } });
      }
    }
    const dpo = s.dpo.get(uid);
    if (dpo) {
      dpo.inventory.forEach((it, i) => rows.push({ id: `dpo_inventory_${i}`, type: "data_inventory_item", title: it.category, createdAt: null, updatedAt: null, data: it }));
      dpo.consents.forEach((it, i) => rows.push({ id: `dpo_consent_${i}`, type: "consent_record", title: it.subject, createdAt: null, updatedAt: null, data: it }));
    }
    return rows;
  });
}
