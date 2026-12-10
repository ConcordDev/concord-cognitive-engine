// server/domains/disputes.js
//
// Dispute Resolution Center backend — an online dispute resolution (ODR)
// platform modeled on eBay/PayPal Resolution Center.
//
// Pure-math AI helpers (assessDispute / timelineTrack / settlementCalc /
// evidenceStrength) plus a SHARED case store keyed by case id (claimant +
// respondent + assigned mediator can read/act). Persisted via
// STATE.disputesLens → lens-state-persistence. Every handler is wrapped in
// try/catch and returns { ok, result?, error? } — never throws.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { isAdmin } from "../lib/lens-authz.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerDisputesActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /* ---------------------------------------------------------------- */
  /*  State substrate — shared Map<caseId, case>, party access         */
  /* ---------------------------------------------------------------- */

  function migrateLegacyDisputesState(s) {
    if (!(s.casesById instanceof Map)) s.casesById = new Map();
    // Legacy shape: cases: Map<userId, case[]>. Fold into the shared store.
    if (s.cases instanceof Map) {
      for (const [, list] of s.cases) {
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          if (c?.id && !s.casesById.has(c.id)) s.casesById.set(c.id, c);
        }
      }
      s.cases = undefined;
    }
    if (typeof s.seq !== "number") {
      let n = 1;
      if (s.seq instanceof Map) {
        for (const v of s.seq.values()) n = Math.max(n, Number(v) || 1);
      } else if (Number.isFinite(Number(s.seq))) {
        n = Math.max(1, Number(s.seq));
      }
      s.seq = n;
    }
  }

  function getDisputesState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.disputesLens) {
      STATE.disputesLens = {
        casesById: new Map(), // caseId -> case (shared; party-gated access)
        seq: 1,
      };
    }
    migrateLegacyDisputesState(STATE.disputesLens);
    return STATE.disputesLens;
  }

  function saveState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  function actId(ctx) {
    return ctx?.actor?.userId || ctx?.userId || "anon";
  }

  // NT-disputes-export_nothing-215: cases live in a case-id-keyed
  // shared Map, which the generic panel-state export never reads
  // (it only descends per-user buckets), so the lens export reported
  // nothing over standing cases. Register a caller-scoped provider:
  // the caller's party cases, presented through publicCase so party
  // ids stay opaque exactly as the lens surfaces them.
  registerLensExportProvider("disputes", (ctx) => {
    const s = getDisputesState();
    if (!s) return [];
    const userId = actId(ctx);
    if (!userId || userId === "anon") return [];
    return casesForUser(s, userId).map((c) => ({
      id: c.id,
      type: "dispute-case",
      title: c.title || `Case ${c.caseNumber}`,
      createdAt: c.openedAt || null,
      updatedAt: c.updatedAt || c.openedAt || null,
      data: publicCase(s, ctx, c, userId),
    }));
  });

  function nextSeq(s) {
    const n = s.seq || 1;
    s.seq = n + 1;
    return n;
  }

  function newCaseId() {
    // Opaque id — never embeds a user uuid (INC-SWEEP F5 companion).
    return `dispute_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function isParty(c, userId) {
    if (!c || !userId) return false;
    return c.claimantId === userId
      || (c.respondentId && c.respondentId === userId)
      || (c.mediatorId && c.mediatorId === userId);
  }

  /** Role on the case for this authenticated caller — never from request body. */
  function partyRole(c, userId) {
    if (!c || !userId) return null;
    if (c.claimantId === userId) return "claimant";
    if (c.respondentId && c.respondentId === userId) return "respondent";
    if (c.mediatorId && c.mediatorId === userId) return "mediator";
    return null;
  }

  function ensurePublicIds(s) {
    if (!(s.publicIds instanceof Map)) s.publicIds = new Map(); // opaque -> userId
    if (!(s.userPublicIds instanceof Map)) s.userPublicIds = new Map(); // userId -> opaque
  }

  function publicId(s, userId) {
    if (!userId) return null;
    ensurePublicIds(s);
    if (s.userPublicIds.has(userId)) return s.userPublicIds.get(userId);
    const id = `u_${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
    s.publicIds.set(id, userId);
    s.userPublicIds.set(userId, id);
    return id;
  }

  function resolveUserRef(s, ref) {
    if (!ref) return null;
    ensurePublicIds(s);
    if (s.publicIds.has(ref)) return s.publicIds.get(ref);
    return String(ref); // allow raw id on input (new-case form); responses stay opaque
  }

  function dbOf(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || null;
  }

  function displayName(ctx, userId, fallback = null) {
    if (!userId || userId === "system") return fallback || (userId === "system" ? "System" : null);
    const actor = ctx?.actor;
    if (actor && (actor.userId === userId || actor.id === userId)) {
      const fromActor = String(actor.displayName || actor.username || "").trim();
      if (fromActor && fromActor !== userId) return fromActor.slice(0, 80);
    }
    try {
      const idn = lookupUserIdentity(dbOf(ctx), userId);
      const fromDb = String(idn.displayName || idn.username || "").trim();
      if (fromDb && fromDb !== userId) return fromDb.slice(0, 80);
    } catch { /* no users table */ }
    if (fallback && fallback !== userId) return fallback;
    return "User";
  }

  function findCase(s, userId, caseId) {
    if (!caseId) return null;
    const c = s.casesById.get(String(caseId));
    if (!c) return null;
    if (!isParty(c, userId)) return null;
    return c;
  }

  // Parties see their cases. An admin may close a case they are not a party to.
  function findCaseForResolve(s, ctx, caseId) {
    if (!caseId) return null;
    const c = s.casesById.get(String(caseId));
    if (!c) return null;
    if (isParty(c, actId(ctx)) || isAdmin(ctx)) return c;
    return null;
  }

  const EVIDENCE_URL_MAX = 2048;
  function evidenceUrl(raw) {
    if (raw == null || String(raw).trim() === "") return { ok: true, url: null };
    const url = String(raw).trim();
    if (url.length > EVIDENCE_URL_MAX) {
      return { ok: false, error: `evidence url too long (max ${EVIDENCE_URL_MAX})` };
    }
    let parsed;
    try { parsed = new URL(url); } catch {
      return { ok: false, error: "evidence url must be http or https" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "evidence url must be http or https" };
    }
    return { ok: true, url: parsed.href };
  }

  // Closing a two-party case is a mediator/admin act, or the claimant
  // withdrawing their own claim. Negotiated settlement is the offer path
  // (the other party accepts). A member cannot rule on the other party.
  function closeAuthority(c, ctx, userId, outcomeType) {
    if (isAdmin(ctx)) return { ok: true, resolvedRole: "admin" };
    const roleOnCase = partyRole(c, userId);
    if (roleOnCase === "mediator") return { ok: true, resolvedRole: "mediator" };
    if (roleOnCase === "claimant" && outcomeType === "dismissed") {
      return { ok: true, resolvedRole: "member" };
    }
    return {
      ok: false,
      error: "only a mediator or admin can close this dispute; the claimant may withdraw it",
    };
  }

  function casesForUser(s, userId) {
    const out = [];
    for (const c of s.casesById.values()) {
      if (isParty(c, userId)) out.push(c);
    }
    return out;
  }

  const nowIso = () => new Date().toISOString();

  /* ---------------------------------------------------------------- */
  /*  Lifecycle config                                                 */
  /* ---------------------------------------------------------------- */

  const STATUS_FLOW = ["open", "under_review", "mediation", "escalated", "resolved", "dismissed"];
  // SLA deadline (in hours) per stage — auto-escalate when breached.
  const SLA_HOURS = {
    open: 48,
    under_review: 96,
    mediation: 168,
    escalated: 240,
  };
  const VALID_TYPES = [
    "not_as_described", "unauthorized_purchase", "non_delivery",
    "quality", "fraudulent_listing", "copyright", "derivative_claim", "other",
  ];

  function presentOutcome(s, ctx, outcome, viewerId) {
    if (!outcome) return null;
    const { resolvedBy, ...rest } = outcome;
    return {
      ...rest,
      resolvedById: resolvedBy ? publicId(s, resolvedBy) : null,
      resolvedByName: resolvedBy ? displayName(ctx, resolvedBy) : null,
      resolvedByMe: resolvedBy === viewerId,
    };
  }

  function publicCase(s, ctx, c, viewerId) {
    return {
      id: c.id,
      caseNumber: c.caseNumber,
      title: c.title,
      dispute_type: c.disputeType,
      status: c.status,
      disputeAmount: c.disputeAmount,
      claimantId: publicId(s, c.claimantId),
      claimantName: displayName(ctx, c.claimantId),
      claimantIsMe: c.claimantId === viewerId,
      respondentId: c.respondentId ? publicId(s, c.respondentId) : null,
      respondentName: c.respondentId ? displayName(ctx, c.respondentId) : null,
      respondentIsMe: c.respondentId === viewerId,
      mediatorId: c.mediatorId ? publicId(s, c.mediatorId) : null,
      mediatorName: c.mediatorName || (c.mediatorId ? displayName(ctx, c.mediatorId) : null),
      // Flag-only: ODR has no wallet/ledger hold path. Never claim funds are held.
      escrowFrozen: c.escrowFrozen,
      escrowRequested: !!c.escrowFrozen,
      escrowFundsHeld: false,
      escrowAmount: c.escrowAmount,
      evidenceCount: c.evidence.length,
      messageCount: c.messages.length,
      offerCount: c.offers.length,
      slaDeadline: c.slaDeadline,
      slaBreached: c.slaDeadline ? new Date(c.slaDeadline).getTime() < Date.now() : false,
      outcome: presentOutcome(s, ctx, c.outcome, viewerId),
      myRole: partyRole(c, viewerId),
      openedAt: c.openedAt,
      updatedAt: c.updatedAt,
      resolvedAt: c.resolvedAt,
    };
  }

  function presentMessage(s, ctx, m, viewerId) {
    return {
      id: m.id,
      role: m.role,
      authorId: publicId(s, m.authorId),
      authorName: displayName(ctx, m.authorId),
      authorIsMe: m.authorId === viewerId,
      body: m.body,
      postedAt: m.postedAt,
    };
  }

  function presentOffer(s, ctx, o, viewerId) {
    const { fromId, respondedBy, ...rest } = o;
    return {
      ...rest,
      fromId: fromId ? publicId(s, fromId) : null,
      fromName: fromId ? displayName(ctx, fromId) : null,
      fromMe: fromId === viewerId,
      respondedById: respondedBy ? publicId(s, respondedBy) : null,
    };
  }

  function presentEvidence(s, ctx, e, viewerId) {
    const { uploadedBy, ...rest } = e;
    return {
      ...rest,
      uploadedById: uploadedBy ? publicId(s, uploadedBy) : null,
      uploadedByName: uploadedBy ? displayName(ctx, uploadedBy) : null,
      uploadedByMe: uploadedBy === viewerId,
    };
  }

  function presentHistory(s, ctx, h) {
    const actorRaw = h.actor;
    if (!actorRaw || actorRaw === "system") {
      return { ...h, actor: "System", actorId: null };
    }
    return {
      ...h,
      actor: displayName(ctx, actorRaw),
      actorId: publicId(s, actorRaw),
    };
  }

  function setStageSla(c) {
    const hrs = SLA_HOURS[c.status];
    c.slaDeadline = hrs ? new Date(Date.now() + hrs * 3600000).toISOString() : null;
  }

  /* ================================================================ */
  /*  AI helpers (pure compute) — preserved from original              */
  /* ================================================================ */

  registerLensAction("disputes", "assessDispute", (ctx, artifact, _params) => {
    try {
      const data = artifact?.data || {};
      const parties = data.parties || [];
      const amount = parseFloat(data.disputeAmount) || 0;
      const category = (data.category || "general").toLowerCase();
      const complexity = parties.length > 2 ? "multi-party" : "bilateral";
      const tier = amount > 100000 ? "high-value" : amount > 10000 ? "medium-value" : "low-value";
      const methods = [
        { method: "Negotiation", cost: "Low", timeWeeks: 2, binding: false, suitable: true },
        { method: "Mediation", cost: "Medium", timeWeeks: 6, binding: false, suitable: amount < 100000 },
        { method: "Arbitration", cost: "High", timeWeeks: 12, binding: true, suitable: true },
        { method: "Litigation", cost: "Very High", timeWeeks: 52, binding: true, suitable: amount > 50000 },
      ];
      return { ok: true, result: { parties: parties.length, complexity, valueTier: tier, disputeAmount: amount, category, recommendedMethods: methods.filter((m) => m.suitable), preferredMethod: amount < 10000 ? "Negotiation" : amount < 50000 ? "Mediation" : "Arbitration" } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "timelineTrack", (ctx, artifact, _params) => {
    try {
      const events = artifact?.data?.events || [];
      const sorted = events.map((e) => ({ ...e, date: new Date(e.date) })).sort((a, b) => a.date.getTime() - b.date.getTime());
      const daysElapsed = sorted.length >= 2 ? Math.ceil((sorted[sorted.length - 1].date.getTime() - sorted[0].date.getTime()) / 86400000) : 0;
      return { ok: true, result: { events: sorted.map((e) => ({ date: e.date.toISOString().split("T")[0], event: e.description || e.event, party: e.party || "both" })), totalEvents: events.length, daysElapsed, status: daysElapsed > 180 ? "protracted" : daysElapsed > 90 ? "extended" : "active", deadlines: events.filter((e) => e.deadline).map((e) => ({ event: e.description, deadline: e.deadline })) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "settlementCalc", (ctx, artifact, _params) => {
    try {
      const data = artifact?.data || {};
      const claimed = parseFloat(data.claimedAmount) || 0;
      const offered = parseFloat(data.offerAmount) || 0;
      const legalCosts = parseFloat(data.legalCosts) || 0;
      const winProbability = parseFloat(data.winProbability) || 0.5;
      const expectedValue = claimed * winProbability;
      const netAfterCosts = expectedValue - legalCosts;
      const settlementZone = { min: Math.round(expectedValue * 0.6), max: Math.round(expectedValue * 1.1), midpoint: Math.round(expectedValue * 0.85) };
      return { ok: true, result: { claimed, offered, legalCosts, winProbability: Math.round(winProbability * 100), expectedValue: Math.round(expectedValue), netAfterCosts: Math.round(netAfterCosts), settlementZone, recommendation: offered >= settlementZone.min ? "Offer is within settlement zone — consider accepting" : "Offer is below expected value — negotiate higher" } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "evidenceStrength", (ctx, artifact, _params) => {
    try {
      const evidence = artifact?.data?.evidence || [];
      if (evidence.length === 0) return { ok: true, result: { message: "Add evidence items to assess strength." } };
      const weights = { document: 3, witness: 2, photo: 2.5, video: 3, expert: 3.5, digital: 2, physical: 2.5, correspondence: 2, receipt: 3, screenshot: 2.5, file: 2 };
      const scored = evidence.map((e) => {
        const type = (e.type || "document").toLowerCase();
        const weight = weights[type] || 2;
        const reliability = parseFloat(e.reliability) || 0.7;
        return { item: e.name || e.description || e.label, type, weight, reliability: Math.round(reliability * 100), score: Math.round(weight * reliability * 100) / 100 };
      }).sort((a, b) => b.score - a.score);
      const avgScore = scored.reduce((sum, e) => sum + e.score, 0) / scored.length;
      return { ok: true, result: { evidence: scored, totalPieces: scored.length, avgStrength: Math.round(avgScore * 100) / 100, strongestEvidence: scored[0]?.item, caseStrength: avgScore > 2 ? "strong" : avgScore > 1.5 ? "moderate" : "weak" } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Case lifecycle                                                   */
  /* ================================================================ */

  // Open a new dispute case. Optionally freeze escrow on creation.
  registerLensAction("disputes", "case-open", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const title = String(params.title || "").trim();
      if (!title) return { ok: false, error: "title required" };
      if (title.length > 120) return { ok: false, error: "title too long (max 120)" };
      const disputeType = String(params.disputeType || "other");
      if (!VALID_TYPES.includes(disputeType)) return { ok: false, error: "invalid disputeType" };
      const disputeAmount = Math.max(0, parseFloat(params.disputeAmount) || 0);
      const description = String(params.description || "").trim();
      const respondentRef = params.respondentId ? String(params.respondentId).trim() : null;
      const respondentId = respondentRef ? resolveUserRef(s, respondentRef) : null;
      if (respondentId && respondentId === userId) {
        return { ok: false, error: "respondent must differ from claimant" };
      }
      const caseNumber = nextSeq(s);
      const c = {
        id: newCaseId(),
        caseNumber,
        title,
        disputeType,
        disputeAmount,
        description,
        status: "open",
        claimantId: userId,
        respondentId: respondentId || null,
        mediatorId: null,
        evidence: [],
        messages: [],
        offers: [],
        history: [{ at: nowIso(), event: "case_opened", actor: userId }],
        escrowFrozen: false,
        escrowAmount: 0,
        outcome: null,
        slaDeadline: null,
        openedAt: nowIso(),
        updatedAt: nowIso(),
        resolvedAt: null,
      };
      setStageSla(c);
      if (params.freezeEscrow && disputeAmount > 0) {
        c.escrowFrozen = true;
        c.escrowAmount = disputeAmount;
        c.history.push({ at: nowIso(), event: "escrow_requested", actor: userId, amount: disputeAmount });
      }
      s.casesById.set(c.id, c);
      saveState();
      return { ok: true, result: { case: publicCase(s, ctx, c, userId) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List all cases for the user, with optional status filter + summary stats.
  registerLensAction("disputes", "case-list", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const all = casesForUser(s, userId);
      let list = all.slice();
      const statusFilter = params.status ? String(params.status) : null;
      if (statusFilter && statusFilter !== "all") {
        list = list.filter((c) => c.status === statusFilter);
      }
      list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      const stats = {
        total: all.length,
        open: all.filter((c) => c.status === "open").length,
        active: all.filter((c) => !["resolved", "dismissed", "withdrawn"].includes(c.status)).length,
        escalated: all.filter((c) => c.status === "escalated").length,
        resolved: all.filter((c) => c.status === "resolved").length,
        slaBreached: all.filter((c) => c.slaDeadline && new Date(c.slaDeadline).getTime() < Date.now() && !["resolved", "dismissed"].includes(c.status)).length,
        escrowHeld: all.filter((c) => c.escrowFrozen).reduce((sum, c) => sum + c.escrowAmount, 0),
      };
      return { ok: true, result: { cases: list.map((c) => publicCase(s, ctx, c, userId)), stats } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "case-withdraw", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = s.casesById.get(String(params.id || params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (c.claimantId !== userId) return { ok: false, error: "only the filer can withdraw" };
      if (!["open", "under_review", "mediation", "escalated"].includes(c.status)) return { ok: false, error: "case already closed" }; // GB-1649: active-only allowlist, as in the REST withdraw
      c.status = "withdrawn";
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "withdrawn", actor: userId });
      saveState();
      return { ok: true, result: { case: publicCase(s, ctx, c, userId) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Full detail for a single case — evidence, messages, offers, history.
  registerLensAction("disputes", "case-detail", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      return {
        ok: true,
        result: {
          case: publicCase(s, ctx, c, userId),
          description: c.description,
          evidence: c.evidence.map((e) => presentEvidence(s, ctx, e, userId)),
          messages: c.messages.map((m) => presentMessage(s, ctx, m, userId)),
          offers: c.offers.map((o) => presentOffer(s, ctx, o, userId)),
          history: c.history.map((h) => presentHistory(s, ctx, h)),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Advance the case to the next lifecycle stage (or any explicit stage).
  registerLensAction("disputes", "case-advance", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (["resolved", "dismissed"].includes(c.status)) {
        return { ok: false, error: "case already closed" };
      }
      const OPEN_FLOW = ["open", "under_review", "mediation", "escalated"];
      let target = params.toStatus ? String(params.toStatus) : null;
      if (target === "resolved" || target === "dismissed") {
        return { ok: false, error: "cannot advance a case to resolved or dismissed" };
      }
      if (!target) {
        const idx = OPEN_FLOW.indexOf(c.status);
        if (idx < 0 || idx >= OPEN_FLOW.length - 1) {
          return { ok: false, error: "no further non-closing stage" };
        }
        target = OPEN_FLOW[idx + 1];
      }
      if (!OPEN_FLOW.includes(target)) return { ok: false, error: "invalid target status" };
      const prev = c.status;
      c.status = target;
      setStageSla(c);
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "status_changed", actor: userId, from: prev, to: target });
      saveState();
      return { ok: true, result: { case: publicCase(s, ctx, c, userId) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Evidence upload + attachment per dispute                */
  /* ================================================================ */

  registerLensAction("disputes", "evidence-add", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const label = String(params.label || "").trim();
      if (!label) return { ok: false, error: "label required" };
      const kind = String(params.kind || "document");
      const ALLOWED = ["document", "screenshot", "photo", "video", "receipt", "correspondence", "file", "witness", "expert"];
      if (!ALLOWED.includes(kind)) return { ok: false, error: "invalid evidence kind" };
      const urlGate = evidenceUrl(params.url);
      if (!urlGate.ok) return urlGate;
      const item = {
        id: `ev_${c.id}_${c.evidence.length + 1}`,
        label,
        kind,
        url: urlGate.url,
        note: params.note ? String(params.note).slice(0, 500) : "",
        reliability: Math.min(1, Math.max(0, parseFloat(params.reliability) || 0.7)),
        uploadedBy: userId,
        uploadedAt: nowIso(),
      };
      c.evidence.push(item);
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "evidence_added", actor: userId, label });
      saveState();
      return {
        ok: true,
        result: {
          evidence: c.evidence.map((e) => presentEvidence(s, ctx, e, userId)),
          added: presentEvidence(s, ctx, item, userId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "evidence-remove", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const evId = String(params.evidenceId || "");
      const before = c.evidence.length;
      c.evidence = c.evidence.filter((e) => e.id !== evId);
      if (c.evidence.length === before) return { ok: false, error: "evidence not found" };
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "evidence_removed", actor: userId });
      saveState();
      return {
        ok: true,
        result: { evidence: c.evidence.map((e) => presentEvidence(s, ctx, e, userId)) },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Two-party messaging thread                              */
  /* ================================================================ */

  registerLensAction("disputes", "message-post", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const body = String(params.body || "").trim();
      if (!body) return { ok: false, error: "message body required" };
      if (body.length > 2000) return { ok: false, error: "message too long (max 2000)" };
      const role = partyRole(c, userId);
      if (!role) return { ok: false, error: "case not found" };
      const msg = {
        id: `msg_${c.id}_${c.messages.length + 1}`,
        role,
        authorId: userId,
        body,
        postedAt: nowIso(),
      };
      c.messages.push(msg);
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "message_posted", actor: userId, role });
      saveState();
      return {
        ok: true,
        result: {
          messages: c.messages.map((m) => presentMessage(s, ctx, m, userId)),
          posted: presentMessage(s, ctx, msg, userId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "message-list", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const byRole = c.messages.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc; }, {});
      return {
        ok: true,
        result: {
          messages: c.messages.map((m) => presentMessage(s, ctx, m, userId)),
          total: c.messages.length,
          byRole,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Mediator assignment + neutral-party workflow            */
  /* ================================================================ */

  registerLensAction("disputes", "mediator-assign", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const mediatorRef = String(params.mediatorId || "").trim();
      if (!mediatorRef) return { ok: false, error: "mediatorId required" };
      const mediatorId = resolveUserRef(s, mediatorRef);
      if (mediatorId === c.claimantId || mediatorId === c.respondentId) {
        return { ok: false, error: "mediator must be a neutral third party" };
      }
      c.mediatorId = mediatorId;
      c.mediatorName = params.mediatorName ? String(params.mediatorName).trim() : displayName(ctx, mediatorId);
      // Assignment moves a stalled case into the mediation stage.
      if (c.status === "open" || c.status === "under_review") {
        c.status = "mediation";
        setStageSla(c);
      }
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "mediator_assigned", actor: userId, mediatorId });
      saveState();
      return {
        ok: true,
        result: {
          case: publicCase(s, ctx, c, userId),
          mediatorId: publicId(s, mediatorId),
          mediatorName: c.mediatorName,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "mediator-unassign", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (!c.mediatorId) return { ok: false, error: "no mediator assigned" };
      const prev = c.mediatorId;
      c.mediatorId = null;
      c.mediatorName = null;
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "mediator_unassigned", actor: userId, previous: prev });
      saveState();
      return { ok: true, result: { case: publicCase(s, ctx, c, userId) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Settlement offer / counter-offer exchange               */
  /* ================================================================ */

  registerLensAction("disputes", "offer-make", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (["resolved", "dismissed"].includes(c.status)) {
        return { ok: false, error: "case is closed" };
      }
      const amount = parseFloat(params.amount);
      if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "valid amount required" };
      const fromRole = partyRole(c, userId);
      if (!fromRole) return { ok: false, error: "case not found" };
      // Supersede any prior pending offers — only one is live at a time.
      c.offers.forEach((o) => { if (o.status === "pending") o.status = "superseded"; });
      const offer = {
        id: `offer_${c.id}_${c.offers.length + 1}`,
        fromRole,
        fromId: userId,
        amount,
        terms: params.terms ? String(params.terms).slice(0, 1000) : "",
        isCounter: c.offers.length > 0,
        status: "pending",
        madeAt: nowIso(),
        respondedAt: null,
      };
      c.offers.push(offer);
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: offer.isCounter ? "counter_offer_made" : "offer_made", actor: userId, amount });
      saveState();
      return {
        ok: true,
        result: {
          offers: c.offers.map((o) => presentOffer(s, ctx, o, userId)),
          made: presentOffer(s, ctx, offer, userId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "offer-respond", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      const offer = c.offers.find((o) => o.id === String(params.offerId || ""));
      if (!offer) return { ok: false, error: "offer not found" };
      if (offer.status !== "pending") return { ok: false, error: "offer is no longer pending" };
      const decision = String(params.decision || "");
      if (!["accept", "reject"].includes(decision)) return { ok: false, error: "decision must be accept or reject" };
      const role = partyRole(c, userId);
      if (role !== "claimant" && role !== "respondent") {
        return { ok: false, error: "only the other party can respond to an offer" };
      }
      if (offer.fromId === userId) return { ok: false, error: "cannot respond to your own offer" };
      offer.status = decision === "accept" ? "accepted" : "rejected";
      offer.respondedAt = nowIso();
      offer.respondedBy = userId;
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: `offer_${offer.status}`, actor: userId, amount: offer.amount });
      // Accepting an offer resolves the case as a negotiated settlement.
      if (decision === "accept") {
        c.status = "resolved";
        c.resolvedAt = nowIso();
        c.slaDeadline = null;
        c.outcome = {
          type: "negotiated_settlement",
          settlementAmount: offer.amount,
          terms: offer.terms,
          resolvedBy: userId,
          resolvedAt: nowIso(),
        };
        // Release escrow alongside the agreed settlement.
        if (c.escrowFrozen) {
          c.escrowFrozen = false;
          c.history.push({ at: nowIso(), event: "escrow_released", actor: userId, amount: offer.amount });
        }
        c.history.push({ at: nowIso(), event: "case_resolved", actor: userId, via: "offer_accepted" });
      }
      saveState();
      return {
        ok: true,
        result: {
          offers: c.offers.map((o) => presentOffer(s, ctx, o, userId)),
          case: publicCase(s, ctx, c, userId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: SLA timers — auto-escalate stalled stages               */
  /* ================================================================ */

  registerLensAction("disputes", "sla-check", (ctx, _artifact, _params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const list = casesForUser(s, userId);
      const now = Date.now();
      const escalated = [];
      const watch = [];
      for (const c of list) {
        if (["resolved", "dismissed", "escalated"].includes(c.status)) continue;
        if (!c.slaDeadline) continue;
        const deadlineMs = new Date(c.slaDeadline).getTime();
        const hoursLeft = Math.round((deadlineMs - now) / 3600000);
        if (deadlineMs < now) {
          // SLA breached — auto-escalate.
          const prev = c.status;
          c.status = "escalated";
          setStageSla(c);
          c.updatedAt = nowIso();
          c.history.push({ at: nowIso(), event: "sla_breach_escalation", actor: "system", from: prev });
          escalated.push({ caseId: c.id, title: c.title, from: prev });
        } else if (hoursLeft <= 24) {
          watch.push({ caseId: c.id, title: c.title, status: c.status, hoursLeft });
        }
      }
      if (escalated.length) saveState();
      return { ok: true, result: { escalated, escalatedCount: escalated.length, nearingDeadline: watch, checkedAt: nowIso() } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Resolution outcome record + searchable case archive     */
  /* ================================================================ */

  registerLensAction("disputes", "case-resolve", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCaseForResolve(s, ctx, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (["resolved", "dismissed"].includes(c.status)) return { ok: false, error: "case already closed" };
      const outcomeType = String(params.outcomeType || "");
      const VALID = ["full_refund", "partial_refund", "no_refund", "replacement", "negotiated_settlement", "dismissed"];
      if (!VALID.includes(outcomeType)) return { ok: false, error: "invalid outcomeType" };
      let refundAmount = 0;
      if (outcomeType === "full_refund") refundAmount = c.disputeAmount;
      else if (outcomeType === "partial_refund") {
        const pct = Math.min(100, Math.max(1, parseFloat(params.refundPercent) || 50));
        refundAmount = Math.round(c.disputeAmount * pct / 100);
      } else if (outcomeType === "negotiated_settlement") {
        refundAmount = Math.max(0, parseFloat(params.settlementAmount) || 0);
      }
      const auth = closeAuthority(c, ctx, userId, outcomeType);
      if (!auth.ok) return auth;
      c.outcome = {
        type: outcomeType,
        refundAmount,
        rationale: params.rationale ? String(params.rationale).slice(0, 1000) : "",
        resolvedBy: userId,
        resolvedRole: auth.resolvedRole,
        resolvedAt: nowIso(),
      };
      c.status = outcomeType === "dismissed" || outcomeType === "no_refund" ? "dismissed" : "resolved";
      c.resolvedAt = nowIso();
      c.slaDeadline = null;
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "case_resolved", actor: userId, outcomeType, refundAmount });
      // Settle escrow on resolution.
      if (c.escrowFrozen) {
        c.escrowFrozen = false;
        c.history.push({ at: nowIso(), event: "escrow_settled", actor: userId, refundAmount });
      }
      saveState();
      return {
        ok: true,
        result: {
          case: publicCase(s, ctx, c, userId),
          outcome: presentOutcome(s, ctx, c.outcome, userId),
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Searchable archive of closed cases with aggregate outcome analytics.
  registerLensAction("disputes", "archive-search", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const all = casesForUser(s, userId);
      let closed = all.filter((c) => ["resolved", "dismissed"].includes(c.status));
      const q = String(params.query || "").trim().toLowerCase();
      if (q) {
        closed = closed.filter((c) =>
          c.title.toLowerCase().includes(q)
          || c.description.toLowerCase().includes(q)
          || c.disputeType.includes(q)
          || (c.outcome?.type || "").includes(q));
      }
      if (params.disputeType && params.disputeType !== "all") {
        closed = closed.filter((c) => c.disputeType === String(params.disputeType));
      }
      if (params.outcomeType && params.outcomeType !== "all") {
        closed = closed.filter((c) => c.outcome?.type === String(params.outcomeType));
      }
      closed.sort((a, b) => new Date(b.resolvedAt || 0).getTime() - new Date(a.resolvedAt || 0).getTime());
      const totalRefunded = closed.reduce((sum, c) => sum + (c.outcome?.refundAmount || 0), 0);
      const outcomeBreakdown = closed.reduce((acc, c) => {
        const t = c.outcome?.type || "unknown";
        acc[t] = (acc[t] || 0) + 1;
        return acc;
      }, {});
      const durations = closed
        .filter((c) => c.openedAt && c.resolvedAt)
        .map((c) => (new Date(c.resolvedAt).getTime() - new Date(c.openedAt).getTime()) / 86400000);
      const avgResolutionDays = durations.length
        ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10
        : 0;
      return {
        ok: true,
        result: {
          cases: closed.map((c) => publicCase(s, ctx, c, userId)),
          total: closed.length,
          totalRefunded,
          outcomeBreakdown,
          avgResolutionDays,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ================================================================ */
  /*  Feature: Escrow / hold integration                               */
  /* ================================================================ */

  registerLensAction("disputes", "escrow-freeze", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (c.escrowFrozen) return { ok: false, error: "escrow already frozen" };
      if (["resolved", "dismissed"].includes(c.status)) return { ok: false, error: "case is closed" };
      const amount = parseFloat(params.amount);
      const freezeAmount = Number.isFinite(amount) && amount > 0 ? amount : c.disputeAmount;
      if (freezeAmount <= 0) return { ok: false, error: "no funds to freeze" };
      c.escrowFrozen = true;
      c.escrowAmount = freezeAmount;
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "escrow_requested", actor: userId, amount: freezeAmount });
      saveState();
      return {
        ok: true,
        result: {
          case: publicCase(s, ctx, c, userId),
          escrowAmount: freezeAmount,
          escrowRequested: true,
          escrowFundsHeld: false,
          note: "Escrow requested on the case record only — no wallet funds were held.",
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("disputes", "escrow-release", (ctx, _artifact, params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const c = findCase(s, userId, String(params.caseId || ""));
      if (!c) return { ok: false, error: "case not found" };
      if (!c.escrowFrozen) return { ok: false, error: "no escrow frozen on this case" };
      const releaseTo = String(params.releaseTo || "claimant");
      if (!["claimant", "respondent", "split"].includes(releaseTo)) {
        return { ok: false, error: "releaseTo must be claimant, respondent, or split" };
      }
      const released = c.escrowAmount;
      c.escrowFrozen = false;
      c.updatedAt = nowIso();
      c.history.push({ at: nowIso(), event: "escrow_request_cleared", actor: userId, amount: released, releaseTo });
      saveState();
      return {
        ok: true,
        result: {
          case: publicCase(s, ctx, c, userId),
          released,
          releaseTo,
          escrowRequested: false,
          escrowFundsHeld: false,
          note: "Escrow request cleared — no wallet funds moved.",
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Aggregate escrow ledger across all open cases.
  registerLensAction("disputes", "escrow-status", (ctx, _artifact, _params = {}) => {
    try {
      const s = getDisputesState();
      if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = actId(ctx);
      const all = casesForUser(s, userId);
      const frozen = all.filter((c) => c.escrowFrozen);
      const holds = frozen.map((c) => ({
        caseId: c.id,
        title: c.title,
        amount: c.escrowAmount,
        status: c.status,
        fundsHeld: false,
        requested: true,
        frozenSince: (c.history.find((h) => h.event === "escrow_requested" || h.event === "escrow_frozen") || {}).at || c.openedAt,
      }));
      const totalRequested = holds.reduce((sum, h) => sum + h.amount, 0);
      return {
        ok: true,
        result: {
          holds,
          totalRequested,
          // Honest: no ledger hold exists for ODR escrow flags.
          totalHeld: 0,
          activeHolds: holds.length,
          fundsActuallyHeld: false,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}
