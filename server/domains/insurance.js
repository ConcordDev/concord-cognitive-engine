// server/domains/insurance.js
//
// insurance lens — two surfaces on one domain:
//   • /lenses/insurance       — real-world policy/claim/agency-management
//                               workbench (policy-list, coverageGap, FNOL…).
//   • /lenses/death-insurance — sparks-only inheritance pacts
//                               (pact-write/list/revoke/claim/notifications…).
//
// REGISTRATION (saved-class fix): this file used to register through the
// legacy `registerLensAction(domain, action, (ctx, artifact, params))`
// convention AND was NEVER imported by server.js — so every `insurance.*`
// macro it defines (both lenses' entire backends) was invisible to runMacro
// and to POST /api/lens/run → every call hit unknown_macro. It is now wired
// through the canonical `register` (MACROS) registry —
// `registerInsuranceActions(register)` in server.js — so the macros are
// reachable both via POST /api/lens/run AND via runMacro (which the contract
// engine + macro-assassin drive).
//
// To keep the file's verified handler bodies byte-for-byte identical we adapt
// the canonical 2-arg `(ctx, input)` signature back to the legacy
// `(ctx, artifact, params)` shape via the `registerLensAction` shim below:
//   • `params` is the input (so `lensRun('insurance','pact-write', {...})`
//     reads the same fields it always did);
//   • `artifact` is `input.artifact` when the caller passes one (the
//     real-world analytical macros — coverageGap/lossRatioReport/… — are
//     invoked as `callMacro(name, { artifact })`), else a virtual artifact
//     wrapping the input. Identical to what `/api/lens/run` would have built.
//
// Persistence is STATE-backed (globalThis._concordSTATE) keyed by
// ctx.actor.userId, surviving restart via the debounced state-saver and
// staying per-user. Handlers return a `{ ok, result }` envelope (the
// dispatcher's `_unwrapLensEnvelope` strips the `result` layer so the
// frontend reads `r.data.result.<field>`).
//
// Fail-CLOSED numeric guard: every macro that WRITES from a numeric input
// (premium / coverage / payout / sparks) calls `badNumericField` BEFORE the
// write, rejecting NaN/Infinity/1e308/negative instead of clamping them to a
// silently-accepted row (the macro-assassin's V2 vector probes exactly this).

// Reject a poisoned numeric input (NaN/Infinity/1e308/negative) BEFORE writing.
// An absent/null field is fine (the macro uses its default). Returns null when
// clean, else the offending key. Copied from server/domains/literary.js.
function badNumericField(input, keys) {
  for (const k of keys) {
    if (input == null || input[k] === undefined || input[k] === null) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e9) return k;
  }
  return null;
}

// Omitted enum → fallback. A supplied value outside the allowlist → undefined.
function pickEnum(value, allowed, fallback) {
  if (value == null || value === "") return fallback;
  return allowed.includes(value) ? value : undefined;
}

const POLICY_KINDS = ["auto", "home", "health", "life", "umbrella", "renters", "pet", "travel", "business"];
const CLAIM_KINDS = ["collision", "comprehensive", "property", "health", "life", "liability", "other"];
const REMINDER_KINDS = ["renewal", "payment", "inspection", "review", "general"];
const ASSET_KINDS = ["vehicle", "property", "valuable", "electronics", "jewelry", "other"];

// ── Policy Folder recorded-only helpers (2026-12-23) ──────────────────
// Empty means unrecorded: no invented dates, kinds, amounts or status.
// Status is derived from the recorded period at read time, so an expired
// recorded period can never read "active" and a future start is
// distinguished from a gap in the records. A user-recorded
// lapsed/cancelled/pending state is kept as their record (userStatus).
function todayStr() { return new Date().toISOString().slice(0, 10); }
function daysUntilDate(dateStr, today = todayStr()) {
  if (!isRealDateStr(dateStr) || !isRealDateStr(today)) return null;
  return Math.round((Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}
function derivePolicyStatus(policy, today = todayStr()) {
  const user = policy?.userStatus
    || (["lapsed", "cancelled", "pending"].includes(policy?.status) ? policy.status : null);
  if (user) return user;
  const eff = isRealDateStr(policy?.effectiveDate) ? policy.effectiveDate : null;
  const renRaw = policy?.renewalDate || policy?.expiryDate;
  const ren = isRealDateStr(renRaw) ? renRaw : null;
  if (!eff && !ren) return "dates_unrecorded";
  if (ren && ren < today) return "expired";
  if (eff && eff > today) return "not_yet_started";
  return "active";
}
function withDerivedPolicy(policy) {
  return {
    ...policy,
    kind: policy.kind ?? null,
    annualPremium: policy.annualPremium ?? null,
    deductible: policy.deductible ?? null,
    liabilityLimit: policy.liabilityLimit ?? null,
    effectiveDate: policy.effectiveDate ?? null,
    renewalDate: policy.renewalDate ?? null,
    status: derivePolicyStatus(policy),
    statusBasis: "Derived from the recorded dates; not a coverage determination.",
    daysUntilRenewal: daysUntilDate(policy.renewalDate),
  };
}
const CLAIM_CHECKLIST_KEYS = ["incidentRecorded", "documentsGathered", "sentToInsurer", "decisionRecorded"];
function normalizeChecklist(raw, incidentDate) {
  const out = {
    incidentRecorded: Boolean(incidentDate),
    documentsGathered: false, sentToInsurer: false, decisionRecorded: false,
  };
  if (raw && typeof raw === "object") {
    for (const k of CLAIM_CHECKLIST_KEYS) if (typeof raw[k] === "boolean") out[k] = raw[k];
  }
  return out;
}

// Snapshot bounds for inheritPacts and insAms. Creates reject before the
// row is stored. Premium totals and payout splits are not rewritten;
// installment history only drops the oldest rows past INSTALLMENT_CAP.
export const PACT_CAP = 200;
export const INSTALLMENT_CAP = 240;
export const AMS_LIST_CAP = 200;
export const STATEMENT_LINE_CAP = 200;
export const FNOL_TIMELINE_CAP = 200;

import { sourceOf } from "../lib/handoff/source.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { PREMIUM_EVERY, addMonths, claimItems, documentRow, dropFiles, isRealDate as isRealDateStr, policyExtras, registerFolderActions } from "../lib/insurance-folder.js";
import { envelopeLine, registerEnvelopeActions } from "../lib/sealed-envelope.js";
export default function registerInsuranceActions(register) {
  register = guardAnonWrites(register); // anonymous callers can read, not write (lib/lens-authz.js)
  // Legacy-convention shim: adapt canonical register(ctx, input) → the
  // verified (ctx, artifact, params) handler bodies below, unchanged.
  const registerLensAction = (domain, action, handler, ...extra) =>
    register(domain, action, (ctx, input = {}, params) => {
      const inp = input && typeof input === "object" ? input : {};
      // Every dispatcher (/api/lens/run, the in-process test/MCP runners, and
      // the value-assertion harness) hands us a ready artifact envelope as arg1
      // — { id, domain, type, data, meta } (live/test/MCP) or { domain, data }
      // (harness) — with the caller's body under `.data`, plus the flat body as
      // arg2. The verified handlers below read `artifact.data?.X` (and some
      // merge `params`), so pass that envelope THROUGH, not re-wrapped, and fold
      // the flat-body arg2 INTO `.data` so a caller that supplies the body only
      // in arg2 (e.g. the *-domain-parity tests' `fn(ctx, {data:{}}, params)`)
      // is still seen. (The prior shim always wrapped as `{ data: inp }`,
      // double-nesting the body under artifact.data.data, so every
      // `artifact.data?.X` read came back undefined and each handler silently
      // fell to its defaults — e.g. riskScore returned 3×3=9 for any input.)
      const base = inp.artifact && typeof inp.artifact === "object"
        ? inp.artifact
        : (inp.data && typeof inp.data === "object"
            ? inp
            : { id: null, domain, type: "domain_action", data: inp, meta: {} });
      const p = params && typeof params === "object" ? params : {};
      const data = { ...(base.data && typeof base.data === "object" ? base.data : {}), ...p };
      return handler(ctx, { ...base, data }, data);
    }, ...extra);

  registerLensAction("insurance", "coverageGap", (ctx, artifact, _params) => {
    // Recorded-period language only: a type counts as currently recorded
    // only when a policy of that type has a recorded period that includes
    // today. This never states the user IS covered for any event.
    const data = artifact.data || {};
    const policies = Array.isArray(data.policies) ? data.policies
      : (data.type || data.kind ? [data] : []);
    const catalogTypes = ["health", "auto", "home", "life", "liability", "umbrella"];
    const today = todayStr();
    const recordedCurrentTypes = [...new Set(policies
      .filter((p) => derivePolicyStatus(p, today) === "active")
      .map((p) => String(p.kind || p.type || "").toLowerCase())
      .filter((t) => catalogTypes.includes(t)))];
    const typesWithNoCurrentRecord = catalogTypes.filter((t) => !recordedCurrentTypes.includes(t));
    const expiringSoon = policies
      .map((p) => ({ ...p, daysUntilRenewal: daysUntilDate(p.renewalDate || p.expiryDate, today) }))
      .filter((p) => p.daysUntilRenewal != null && p.daysUntilRenewal >= 0 && p.daysUntilRenewal <= 30);
    return { ok: true, result: {
      recordedCurrentTypes,
      typesWithNoCurrentRecord,
      noCurrentRecordCount: typesWithNoCurrentRecord.length,
      expiringSoon, totalPolicies: policies.length, today,
      note: "No cover recorded here — check your documents. This shows what you have recorded. It is not advice and not a coverage determination.",
    } };
  });

  registerLensAction("insurance", "commissionSummary", (ctx, artifact, _params) => {
  try {
    const policies = artifact.data?.policies || [artifact.data];
    let totalPremium = 0;
    let totalCommission = 0;
    const byTier = {};

    for (const policy of policies) {
      const premium = parseFloat(policy.premium) || 0;
      const rate = parseFloat(policy.commissionRate || policy.rate) || 0;
      const tier = policy.tier || policy.type || "standard";
      const commission = Math.round(premium * (rate / 100) * 100) / 100;

      totalPremium += premium;
      totalCommission += commission;

      if (!byTier[tier]) byTier[tier] = { count: 0, premium: 0, commission: 0 };
      byTier[tier].count++;
      byTier[tier].premium += premium;
      byTier[tier].commission += commission;
    }

    const tiers = Object.entries(byTier).map(([name, data]) => ({
      tier: name,
      policyCount: data.count,
      totalPremium: Math.round(data.premium * 100) / 100,
      totalCommission: Math.round(data.commission * 100) / 100,
      avgRate: data.premium > 0 ? Math.round((data.commission / data.premium) * 10000) / 100 : 0,
    }));

    return {
      ok: true,
      result: {
        agent: artifact.title,
        totalPolicies: policies.length,
        totalPremium: Math.round(totalPremium * 100) / 100,
        totalCommission: Math.round(totalCommission * 100) / 100,
        effectiveRate: totalPremium > 0 ? Math.round((totalCommission / totalPremium) * 10000) / 100 : 0,
        byTier: tiers,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "lossRatioReport", (ctx, artifact, _params) => {
    const policies = artifact.data?.policies || [];
    const claims = artifact.data?.claims || [];

    const premiumsCollected = policies.reduce((s, p) => s + (parseFloat(p.premium) || 0), 0);
    const claimsPaid = claims
      .filter(c => c.status === "paid" || c.status === "closed")
      .reduce((s, c) => s + (parseFloat(c.amount) || parseFloat(c.paidAmount) || 0), 0);
    const totalClaims = claims.length;

    const lossRatio = premiumsCollected > 0 ? Math.round((claimsPaid / premiumsCollected) * 10000) / 100 : 0;
    const frequency = policies.length > 0 ? Math.round((totalClaims / policies.length) * 1000) / 1000 : 0;
    const severity = totalClaims > 0 ? Math.round((claimsPaid / totalClaims) * 100) / 100 : 0;

    let assessment = "profitable";
    if (lossRatio > 100) assessment = "unprofitable";
    else if (lossRatio > 75) assessment = "marginal";
    else if (lossRatio > 60) assessment = "acceptable";

    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        premiumsCollected: Math.round(premiumsCollected * 100) / 100,
        claimsPaid: Math.round(claimsPaid * 100) / 100,
        lossRatio,
        claimFrequency: frequency,
        averageSeverity: severity,
        totalPolicies: policies.length,
        totalClaims,
        assessment,
      },
    };
  });

  registerLensAction("insurance", "renewalAlert", (ctx, artifact, _params) => {
  try {
    const policies = artifact.data?.policies || [artifact.data];
    const now = new Date();
    const msPerDay = 86400000;
    const buckets = { within30: [], within60: [], within90: [], current: [] };

    for (const policy of policies) {
      const expiry = policy.expiryDate || policy.renewalDate || policy.endDate;
      if (!expiry) continue;
      const expiryDate = new Date(expiry);
      const daysUntil = Math.ceil((expiryDate - now) / msPerDay);
      if (daysUntil < 0) continue; // already expired

      const entry = {
        policyNumber: policy.policyNumber || policy.id,
        holder: policy.holder || policy.insuredName || "",
        type: policy.type || "general",
        expiryDate: expiryDate.toISOString().split("T")[0],
        daysUntilRenewal: daysUntil,
        premium: parseFloat(policy.premium) || 0,
      };

      if (daysUntil <= 30) buckets.within30.push(entry);
      else if (daysUntil <= 60) buckets.within60.push(entry);
      else if (daysUntil <= 90) buckets.within90.push(entry);
      else buckets.current.push(entry);
    }

    // Sort each bucket by soonest first
    for (const key of Object.keys(buckets)) buckets[key].sort((a, b) => a.daysUntilRenewal - b.daysUntilRenewal);

    const urgent = buckets.within30;
    const totalUpcoming = buckets.within30.length + buckets.within60.length + buckets.within90.length;
    const premiumAtRisk = [...buckets.within30, ...buckets.within60, ...buckets.within90]
      .reduce((s, p) => s + p.premium, 0);

    return {
      ok: true,
      result: {
        checkedAt: now.toISOString(),
        totalPolicies: policies.length,
        totalUpcomingRenewals: totalUpcoming,
        premiumAtRisk: Math.round(premiumAtRisk * 100) / 100,
        within30Days: buckets.within30,
        within60Days: buckets.within60,
        within90Days: buckets.within90,
        urgentCount: urgent.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "premiumHistory", (ctx, artifact, _params) => {
    const renewals = artifact.data?.renewalHistory || [];
    if (renewals.length < 2) return { ok: true, result: { history: renewals, trend: 'insufficient_data' } };
    const sorted = [...renewals].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    let totalChange = 0;
    const changes = [];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].premium || 0;
      const curr = sorted[i].premium || 0;
      const change = prev > 0 ? ((curr - prev) / prev) * 100 : 0;
      totalChange += change;
      changes.push({ period: sorted[i].date, previousPremium: prev, currentPremium: curr, changePercent: Math.round(change * 10) / 10 });
    }
    const avgChange = changes.length > 0 ? Math.round((totalChange / changes.length) * 10) / 10 : 0;
    return { ok: true, result: { policyNumber: artifact.data?.policyNumber, history: changes, averageChangePercent: avgChange, trend: avgChange > 2 ? 'increasing' : avgChange < -2 ? 'decreasing' : 'stable' } };
  });

  registerLensAction("insurance", "claimStatus", (ctx, artifact, _params) => {
    const claims = artifact.data?.claims || [artifact.data];
    const now = new Date();
    const byStatus = {};
    const aging = { under30: 0, between30_60: 0, between60_90: 0, over90: 0 };
    claims.forEach(c => {
      const status = c.status || 'unknown';
      byStatus[status] = (byStatus[status] || 0) + 1;
      if (c.dateOfLoss) {
        const age = (now - new Date(c.dateOfLoss)) / (1000 * 60 * 60 * 24);
        if (age <= 30) aging.under30++;
        else if (age <= 60) aging.between30_60++;
        else if (age <= 90) aging.between60_90++;
        else aging.over90++;
      }
    });
    const totalAmount = claims.reduce((s, c) => s + (c.amount || 0), 0);
    return { ok: true, result: { byStatus, aging, totalClaims: claims.length, totalAmount, openClaims: claims.filter(c => !['closed', 'paid', 'denied'].includes(c.status)).length } };
  });

  registerLensAction("insurance", "riskScore", (ctx, artifact, params) => {
  try {
    // Fail-CLOSED: reject a poisoned numeric (NaN/Infinity/1e308/negative)
    // BEFORE the score multiply, rather than emitting a null/Infinity score the
    // panel would render as a blank or "Infinity%" risk card. Probability/impact
    // arrive in either `artifact.data` (peeled body) or `params` (flat body).
    const badNum = badNumericField(artifact.data || {}, ["probability", "impact"])
      || badNumericField(params, ["probability", "impact"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const probability = artifact.data?.probability || params.probability || 3;
    const impact = artifact.data?.impact || params.impact || 3;
    const score = probability * impact;
    const maxScore = 25;
    const normalizedScore = Math.round((score / maxScore) * 100);
    const mitigations = artifact.data?.mitigations || [];
    const mitigatedScore = Math.max(1, score - mitigations.length);
    // The risk's human label. `artifact.title` is the legacy source, but the
    // dispatch peel collapses a sole-key `{ artifact: { title, data } }` body to
    // `artifact.data`, dropping the title — so the InsuranceActionPanel's risk
    // card rendered a blank `risk`. Read it from `data.risk`/`params.risk`
    // (which survive the peel) first, falling back to the legacy title.
    const risk = artifact.data?.risk || params.risk || artifact.title || "Unnamed risk";
    return {
      ok: true,
      result: {
        risk,
        probability,
        impact,
        rawScore: score,
        normalizedScore,
        mitigations: mitigations.length,
        mitigatedScore,
        level: score >= 15 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low',
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Parity-sprint macros ──

  function getInsState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.insLens) STATE.insLens = {};
    const s = STATE.insLens;
    for (const k of [
      "policies", "claims", "documents", "payments", "agents",
      "reminders", "beneficiaries", "assets", "clients", "producerCompliance", "settings",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveInsState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  // ── Clients (persisted CRM entity) ───────────────────────────────────
  // Closes the "no persisted Client entity" gap (docs/lens-specs/insurance-
  // capability-map.md): an insured's contact record was never persisted —
  // policies/claims/certificates only ever took free-text carrier/
  // description/certificateHolder fields with no reusable per-client record
  // backing them, so nothing autocompleted and nothing aggregated a
  // client's book (their linked policies) across documents. This mirrors
  // plumbing's clientAdd/clientList/resolveClientRef (server/domains/
  // plumbing.js) and landscaping's client-add/client-list — the exact
  // precedent this gap's capability-map entry names — adapted to this
  // file's hyphenated macro-naming + STATE-backed (globalThis._concordSTATE)
  // Map convention. A small, additive pair plus an OPTIONAL `clientId`
  // wired into policy-add / claim-file / certificate-issue (the macros
  // that already take insured-identifying free-text fields, below):
  // passing `clientId` resolves the saved client's name onto the document;
  // omitting it preserves the original free-text behavior byte-for-byte.
  function resolveClientRef(state, userId, params) {
    const clientId = String(params.clientId || "").trim().slice(0, 64) || null;
    if (!clientId) return { clientId: null, client: null };
    const found = (state.clients.get(userId) || []).find((c) => c.id === clientId);
    if (!found) return { error: "client_not_found" };
    return { clientId: found.id, client: found };
  }

  registerLensAction("insurance", "client-add", (ctx, _artifact, params = {}) => {
    try {
      const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId || "anon";
      const name = String(params.name || "").trim().slice(0, 120);
      if (!name) return { ok: false, error: "name required" };
      if (!state.clients.has(userId)) state.clients.set(userId, []);
      const riskProfile = ["low", "standard", "elevated", "high"].includes(String(params.riskProfile || "").toLowerCase())
        ? String(params.riskProfile).toLowerCase() : "standard";
      // FIX-insurance-002: a supplied dob must be a real calendar date,
      // the same rule policy-create applies to its dates — free text
      // ('whenever') was previously stored and rendered as the birth date.
      const dobRaw = String(params.dob || "").trim();
      if (dobRaw) {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(dobRaw) ? new Date(`${dobRaw}T00:00:00Z`) : null;
        if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dobRaw) {
          return { ok: false, error: "dob must be a real date (YYYY-MM-DD)" };
        }
      }
      const client = {
        id: `cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        phone: String(params.phone || "").trim().slice(0, 40) || null,
        email: String(params.email || "").trim().slice(0, 120) || null,
        address: String(params.address || "").trim().slice(0, 200) || null,
        dob: dobRaw || null,
        riskProfile,
        referralSource: String(params.referralSource || "").trim().slice(0, 120) || null,
        notes: String(params.notes || "").trim().slice(0, 400) || null,
        createdAt: new Date().toISOString(),
      };
      state.clients.get(userId).push(client);
      saveInsState();
      return { ok: true, result: { client } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // client-list — filterable by a substring `query`; enriches each client
  // with real cross-document history (linked policy count / active policy
  // count / claim count / total active annual premium) joined on clientId
  // against the policies + claims stores above, the same way plumbing's
  // clientList aggregates against dispatch + invoices.
  registerLensAction("insurance", "client-list", (ctx, _artifact, params = {}) => {
    try {
      const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId || "anon";
      const clients = state.clients.get(userId) || [];
      const policies = state.policies.get(userId) || [];
      const claims = state.claims.get(userId) || [];
      const query = String(params.query || "").trim().slice(0, 80).toLowerCase();
      const filtered = query ? clients.filter((c) => c.name.toLowerCase().includes(query)) : clients;
      const enriched = filtered.map((c) => {
        const clientPolicies = policies.filter((p) => p.clientId === c.id);
        const clientClaims = claims.filter((cl) => cl.clientId === c.id);
        const activePolicies = clientPolicies.filter((p) => derivePolicyStatus(p) === "active");
        return {
          ...c,
          policyCount: clientPolicies.length,
          activePolicyCount: activePolicies.length,
          claimCount: clientClaims.length,
          totalAnnualPremium: Math.round(activePolicies.reduce((sum, p) => sum + (p.annualPremium == null ? 0 : Number(p.annualPremium) || 0), 0) * 100) / 100,
          recordedPremiumCount: activePolicies.filter((p) => p.annualPremium != null).length,
        };
      });
      return { ok: true, result: { clients: enriched, count: enriched.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // client-delete — the governed exit F6 found absent. Deleting a client
  // detaches its linked policies/claims rather than deleting or orphaning
  // them: the records keep their stamped names (insuredName on the policy,
  // claimantName on the claim) and lose only the live link, and the receipt
  // names how many records were detached.
  registerLensAction("insurance", "client-delete", (ctx, _artifact, params = {}) => {
    try {
      const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
      const userId = ctx?.actor?.userId || ctx?.userId || "anon";
      const id = String(params.id || params.clientId || "").trim();
      const arr = state.clients.get(userId) || [];
      const i = arr.findIndex((c) => c.id === id);
      if (i < 0) return { ok: false, error: "client_not_found" };
      const [removed] = arr.splice(i, 1);
      let detachedPolicies = 0;
      let detachedClaims = 0;
      for (const p of state.policies.get(userId) || []) {
        if (p.clientId === removed.id) { p.clientId = null; detachedPolicies++; }
      }
      for (const cl of state.claims.get(userId) || []) {
        if (cl.clientId === removed.id) { cl.clientId = null; detachedClaims++; }
      }
      saveInsState();
      return { ok: true, result: { deleted: removed.id, detachedPolicies, detachedClaims } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("insurance", "policy-list", (ctx, _artifact, _params = {}) => {
    const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return { ok: true, result: { policies: (state.policies.get(userId) || []).map(withDerivedPolicy), today: todayStr() } };
  });

  registerLensAction("insurance", "policy-add", (ctx, _artifact, params = {}) => {
  try {
    const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const carrier = String(params.carrier || "").trim();
    const policyNumber = String(params.policyNumber || "").trim();
    if (!carrier || !policyNumber) return { ok: false, error: "carrier and policyNumber required" };
    // FIX-insurance-006: policy/claim text sailed in unbounded (300+
    // chars accepted whole). The domain's own conventions govern:
    // names at 120 (client-add), identifiers at 64. Refuse by name
    // over the limit instead of storing silently.
    if (carrier.length > 120) return { ok: false, error: "carrier must be 120 characters or fewer" };
    if (policyNumber.length > 64) return { ok: false, error: "policyNumber must be 64 characters or fewer" };
    if (params.insuredName != null && String(params.insuredName).trim().length > 120) return { ok: false, error: "insuredName must be 120 characters or fewer" };
    // Dates, when supplied, must be real calendar dates, and the
    // renewal may not precede the start.
    if (params.effectiveDate != null && params.effectiveDate !== "" && !isRealDateStr(params.effectiveDate)) return { ok: false, error: "effectiveDate must be a real date (YYYY-MM-DD)" };
    if (params.renewalDate != null && params.renewalDate !== "" && !isRealDateStr(params.renewalDate)) return { ok: false, error: "renewalDate must be a real date (YYYY-MM-DD)" };
    if (params.effectiveDate && params.renewalDate && String(params.renewalDate) < String(params.effectiveDate)) return { ok: false, error: "renewalDate must not be before effectiveDate" };
    const badNum = badNumericField(params, ["annualPremium", "deductible", "liabilityLimit"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    // Optional clientId resolution (persisted Client/CRM entity, above) —
    // looks up a saved client's name and stamps it onto the policy as
    // `insuredName`; omitting clientId preserves the original behavior
    // byte-for-byte (no insured-name field was ever written before this).
    const ref = resolveClientRef(state, userId, params);
    if (ref.error) return { ok: false, error: ref.error };
    const kind = pickEnum(params.kind, POLICY_KINDS, null);
    if (kind === undefined) return { ok: false, error: "invalid kind" };
    const extras = policyExtras(params);
    if (extras.error) return { ok: false, error: extras.error };
    if (!state.policies.has(userId)) state.policies.set(userId, []);
    const policy = {
      id: `pol_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      carrier, policyNumber,
      kind,
      // Empty means unrecorded — never an invented amount, date or kind.
      annualPremium: params.annualPremium == null || params.annualPremium === "" ? null : Number(params.annualPremium),
      deductible: params.deductible == null || params.deductible === "" ? null : Number(params.deductible),
      liabilityLimit: params.liabilityLimit == null || params.liabilityLimit === "" ? null : Number(params.liabilityLimit),
      effectiveDate: params.effectiveDate || null,
      renewalDate: params.renewalDate || null,
      userStatus: null, documents: 0,
      clientId: ref.clientId,
      insuredName: ref.client ? ref.client.name : (String(params.insuredName || "").trim() || null),
      ...extras.changes,
      createdAt: new Date().toISOString(),
    };
    policy.status = derivePolicyStatus(policy);
    state.policies.get(userId).push(policy);
    saveInsState();
    return { ok: true, result: { policy: withDerivedPolicy(policy) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "claim-list", (ctx, _artifact, _params = {}) => {
    const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const all = state.claims.get(userId) || [];
    const policies = state.policies.get(userId) || [];
    const clients = state.clients.get(userId) || [];
    const enriched = all.map(c => ({
      ...c,
      // The link made visible (F4): claims filed before the link was stamped
      // still surface their policy number + claimant by joining the stores.
      policyNumber: c.policyNumber || (c.policyId ? (policies.find(p => p.id === c.policyId)?.policyNumber ?? null) : null),
      claimantName: c.claimantName || (c.clientId ? (clients.find(x => x.id === c.clientId)?.name ?? null) : null),
      daysSinceSubmit: c.submittedDate ? Math.floor((Date.now() - new Date(c.submittedDate).getTime()) / 86400000) : null,
      checklist: normalizeChecklist(c.checklist, c.incidentDate),
    }));
    return { ok: true, result: { claims: [...enriched].reverse() } };
  });

  registerLensAction("insurance", "claim-file", (ctx, _artifact, params = {}) => {
  try {
    const state = getInsState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const carrier = String(params.carrier || "").trim();
    const description = String(params.description || "").trim();
    if (!carrier || !description) return { ok: false, error: "carrier and description required" };
    // FIX-insurance-006: same unbounded-text leg on the claim form —
    // carrier at the domain's 120 name limit, description at the
    // platform's 5,000 description limit (INPUT_LIMITS), refused by name.
    if (carrier.length > 120) return { ok: false, error: "carrier must be 120 characters or fewer" };
    if (description.length > 5000) return { ok: false, error: "description must be 5,000 characters or fewer" };
    const badNum = badNumericField(params, ["claimAmount", "payoutAmount"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    for (const f of ["incidentDate", "submittedDate"]) {
      if (params[f] != null && params[f] !== "" && !isRealDateStr(params[f])) {
        return { ok: false, error: `${f} must be a real date (YYYY-MM-DD)` };
      }
    }
    const claimStatus = pickEnum(params.status,
      ["recorded", "submitted", "under_review", "approved", "denied", "paid", "closed"], "recorded");
    if (claimStatus === undefined) return { ok: false, error: "invalid status" };
    // Optional clientId resolution (persisted Client/CRM entity, above) —
    // stamps the claim with the saved client it belongs to; omitting
    // clientId preserves the original behavior byte-for-byte (no clientId
    // field was ever written before this).
    const ref = resolveClientRef(state, userId, params);
    if (ref.error) return { ok: false, error: ref.error };
    const kind = pickEnum(params.kind, CLAIM_KINDS, null);
    if (kind === undefined) return { ok: false, error: "invalid kind" };
    // Optional policy link (F4): a claim filed against a policy inherits the
    // policy's number + carrier, and — when no claimant was named separately
    // — the policy's insured as its claimant. An unknown policy id is
    // refused: a claim may not float free on a fabricated link.
    let policy = null;
    const rawPolicyId = String(params.policyId || "").trim();
    if (rawPolicyId) {
      policy = (state.policies.get(userId) || []).find((p) => p.id === rawPolicyId) || null;
      if (!policy) return { ok: false, error: "policy_not_found" };
    }
    let clientId = ref.clientId;
    let claimantName = ref.client ? ref.client.name : null;
    if (!clientId && policy && policy.clientId) {
      const pc = (state.clients.get(userId) || []).find((c) => c.id === policy.clientId);
      if (pc) { clientId = pc.id; claimantName = claimantName || pc.name; }
    }
    const lost = claimItems(params.items ?? [], state.assets.get(userId) || []);
    if (lost.error) return { ok: false, error: lost.error };
    if (!state.claims.has(userId)) state.claims.set(userId, []);
    const claim = {
      id: `clm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      policyId: policy ? policy.id : "",
      policyNumber: policy ? policy.policyNumber : null,
      carrier: policy ? policy.carrier : carrier, description,
      kind,
      // Recorded only: creating this record does not file anything with
      // an insurer. Dates/amounts the user did not state stay unrecorded;
      // a status beyond "recorded" is the user's own record of fact.
      incidentDate: params.incidentDate || null,
      submittedDate: params.submittedDate || null,
      status: claimStatus,
      statusSource: claimStatus === "recorded" ? "record_created_here" : "user_recorded",
      claimAmount: params.claimAmount == null || params.claimAmount === "" ? null : Number(params.claimAmount),
      payoutAmount: params.payoutAmount == null || params.payoutAmount === "" ? null : Number(params.payoutAmount),
      checklist: normalizeChecklist(params.checklist, params.incidentDate || null),
      outcomeNote: String(params.outcomeNote || "").trim().slice(0, 500) || null,
      documents: 0,
      claimNumber: String(params.claimNumber ?? "").trim().slice(0, 64) || null,
      items: lost.items,
      clientId,
      claimantName,
    };
    state.claims.get(userId).push(claim);
    saveInsState();
    return { ok: true, result: { claim } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Insurance premium quotes require live carrier broker APIs (Insurify,
  // The Zebra, Compare.com) which are paid + per-state-licensed. Per the
  // "everything must be real" directive, we no longer synthesize fake
  // quotes from a hardcoded carrier-rate table.
  registerLensAction("insurance", "quotes-compare", (_ctx, _artifact, params = {}) => {
    const kind = String(params.kind || "auto");
    const zip = String(params.zip || "").trim();
    if (!/^\d{5}$/.test(zip)) {
      return { ok: false, error: "invalid_input", message: "ZIP must be 5 digits." };
    }
    const coverage = ["minimum", "standard", "premium"].includes(params.coverage) ? params.coverage : "standard";
    return {
      ok: false,
      error: "Insurance quotes require a live carrier broker API. Set INSURIFY_API_KEY or ZEBRA_API_KEY to enable real quote comparison. Concord does not provide simulated premium quotes.",
      meta: { kind, zip, coverage },
    };
  });

  registerLensAction("insurance", "coverage-analyze", (_ctx, _artifact, _params) => {
    // Refused by design (Policy Folder, money off): the prior handler
    // invented a coverage score, recommended limits and a monthly cost
    // to fix. Concord shows what you have recorded; it does not advise,
    // price, or determine coverage. Use folder-summary / coverageGap for
    // recorded-period facts.
    return {
      ok: false,
      error: "coverage_advice_not_offered",
      message: "Concord does not score coverage or recommend limits or prices. This folder shows what you have recorded. It is not advice.",
    };
  });

  // ─── Insurance policy-wallet 2026 parity ────────────────────────────
  // Extends the policy/claim CRUD with documents, premium payments,
  // agents, reminders, beneficiaries, covered assets and ID cards.

  const insId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const insNow = () => new Date().toISOString();
  const insAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const insListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  function pushCapped(map, userId, row) {
    const arr = insListB(map, userId);
    if (arr.length >= AMS_LIST_CAP) return false;
    arr.push(row);
    return true;
  }
  const insNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const insClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const insDay = (v) => insClean(v, 10).slice(0, 10);
  const findPolicy = (s, userId, policyId) => (s.policies.get(userId) || []).find((p) => p.id === policyId) || null;
  const findClaim = (s, userId, claimId) => (s.claims.get(userId) || []).find((c) => c.id === claimId) || null;
  const INS_DAY = 86400000;

  function dueState(dateStr) {
    if (!dateStr) return "none";
    const days = daysUntilDate(dateStr);
    if (days === null) return "none";
    if (days < 0) return "overdue";
    if (days <= 30) return "due_soon";
    return "scheduled";
  }

  // ── Policy management (extend) ──────────────────────────────────────
  registerLensAction("insurance", "policy-update", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.id);
    if (!policy) return { ok: false, error: "policy not found" };
    // Empty string clears a field back to unrecorded (null); omitted
    // fields are untouched. Dates/kind/amounts validate, never clamp.
    for (const f of ["effectiveDate", "renewalDate"]) {
      if (params[f] != null && params[f] !== "" && !isRealDateStr(params[f])) {
        return { ok: false, error: `${f} must be a real date (YYYY-MM-DD)` };
      }
    }
    const nextEff = params.effectiveDate !== undefined ? (params.effectiveDate || null) : (policy.effectiveDate ?? null);
    const nextRen = params.renewalDate !== undefined ? (params.renewalDate || null) : (policy.renewalDate ?? null);
    if (nextEff && nextRen && nextRen < nextEff) return { ok: false, error: "renewalDate must not be before effectiveDate" };
    const badNum = badNumericField(params, ["annualPremium", "deductible", "liabilityLimit"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const extras = policyExtras(params);
    if (extras.error) return { ok: false, error: extras.error };
    // Everything is checked before anything is written, so a refused edit changes nothing.
    const next = { ...extras.changes, effectiveDate: nextEff, renewalDate: nextRen };
    if (params.kind !== undefined) {
      next.kind = pickEnum(params.kind, POLICY_KINDS, null);
      if (next.kind === undefined) return { ok: false, error: "invalid kind" };
    }
    if (params.carrier != null) {
      next.carrier = String(params.carrier).trim();
      if (!next.carrier || next.carrier.length > 120) return { ok: false, error: "carrier must be 1-120 characters" };
    }
    if (params.policyNumber != null) {
      next.policyNumber = String(params.policyNumber).trim();
      if (!next.policyNumber || next.policyNumber.length > 64) return { ok: false, error: "policyNumber must be 1-64 characters" };
    }
    if (params.insuredName !== undefined) next.insuredName = String(params.insuredName || "").trim().slice(0, 120) || null;
    for (const f of ["annualPremium", "deductible", "liabilityLimit"]) {
      if (params[f] !== undefined) next[f] = params[f] === "" || params[f] == null ? null : Number(params[f]);
    }
    if (params.status !== undefined) {
      // Only a user-recorded state can be set; "active"/"expired" are
      // derived from recorded dates and cannot be asserted by hand.
      if (params.status === "" || params.status === null || params.status === "recorded") next.userStatus = null;
      else if (["lapsed", "cancelled", "pending"].includes(params.status)) next.userStatus = params.status;
      else return { ok: false, error: "status is derived from recorded dates; record lapsed, cancelled or pending, or clear it" };
    }
    Object.assign(policy, next);
    policy.status = derivePolicyStatus(policy);
    policy.updatedAt = insNow();
    saveInsState();
    return { ok: true, result: { policy: withDerivedPolicy(policy) } };
  });

  registerLensAction("insurance", "policy-delete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.policies.get(insAid(ctx)) || [];
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "policy not found" };
    const userId = insAid(ctx);
    const [policy] = arr.splice(i, 1);
    const filesRemoved = dropFiles(s.documents.get(params.id), userId);
    for (const map of [s.documents, s.payments, s.beneficiaries]) map.delete(params.id);
    const reminders = s.reminders.get(userId) || [];
    const remindersKept = reminders.filter((rem) => rem.policyId !== params.id);
    if (remindersKept.length !== reminders.length) s.reminders.set(userId, remindersKept);
    // Claims and belongings are records of their own: they stay, without the link.
    for (const c of s.claims.get(userId) || []) {
      if (c.policyId === params.id) { c.policyId = ""; c.policyNumber = c.policyNumber || policy.policyNumber; }
    }
    for (const a of s.assets.get(userId) || []) if (a.policyId === params.id) a.policyId = null;
    if (policy.calendar?.eventId) {
      try { globalThis.__concordLensActions?.get?.("calendar.events-delete")?.(ctx, { data: {} }, { id: policy.calendar.eventId }); } catch { /* the policy is gone either way */ }
    }
    // Certificate-follows-policy (F6): a certificate is a rendering of its
    // policy, so the policy's certificates are removed with it — an orphaned
    // certificate of insurance for a policy that no longer exists is a
    // data-integrity incident in this class, not residue.
    let certificatesRemoved = 0;
    const ams = getAmsState();
    if (ams) {
      const certs = ams.certificates.get(insAid(ctx)) || [];
      const kept = certs.filter((c) => c.policyId !== params.id);
      certificatesRemoved = certs.length - kept.length;
      if (certificatesRemoved) ams.certificates.set(insAid(ctx), kept);
    }
    saveInsState();
    return { ok: true, result: { deleted: params.id, certificatesRemoved, filesRemoved, remindersRemoved: reminders.length - remindersKept.length } };
  });

  registerLensAction("insurance", "policy-detail", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const policy = findPolicy(s, userId, params.id);
    if (!policy) return { ok: false, error: "policy not found" };
    const payments = s.payments.get(policy.id) || [];
    return {
      ok: true,
      result: {
        policy: withDerivedPolicy(policy),
        documents: s.documents.get(policy.id) || [],
        payments,
        paidToDate: Math.round(payments.reduce((a, p) => a + insNum(p.amount), 0) * 100) / 100,
        claims: (s.claims.get(userId) || []).filter((c) => c.policyId === policy.id),
        renewalStatus: policy.renewalDate ? dueState(policy.renewalDate) : "none",
        daysUntilRenewal: daysUntilDate(policy.renewalDate),
      },
    };
  });

  // ── Policy documents ────────────────────────────────────────────────
  registerLensAction("insurance", "policy-document-add", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    const made = documentRow(params, insAid(ctx), "other", insId("doc"));
    if (made.error) return { ok: false, error: made.error };
    const doc = { ...made.doc, policyId: policy.id };
    insListB(s.documents, policy.id).push(doc);
    policy.documents = s.documents.get(policy.id).length;
    saveInsState();
    return { ok: true, result: { document: doc } };
  });

  registerLensAction("insurance", "policy-document-list", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findPolicy(s, insAid(ctx), params.policyId)) return { ok: false, error: "policy not found" };
    return { ok: true, result: { documents: (s.documents.get(String(params.policyId)) || []).slice().reverse() } };
  });

  // ── Claim documents (photos of damage, repair estimates, ...) ─────────
  // Same store and shape as policy documents, keyed by the claim's id —
  // claim ids (`clm_…`) and policy ids (`pol_…`) never collide in the
  // shared documents map. The claim's `documents` count is maintained on
  // every add, exactly like policy.documents.
  registerLensAction("insurance", "claim-document-add", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const claim = findClaim(s, insAid(ctx), params.claimId);
    if (!claim) return { ok: false, error: "claim not found" };
    const made = documentRow(params, insAid(ctx), "photo", insId("doc"));
    if (made.error) return { ok: false, error: made.error };
    const doc = { ...made.doc, claimId: claim.id };
    insListB(s.documents, claim.id).push(doc);
    claim.documents = s.documents.get(claim.id).length;
    saveInsState();
    return { ok: true, result: { document: doc } };
  });

  registerLensAction("insurance", "claim-document-list", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findClaim(s, insAid(ctx), params.claimId)) return { ok: false, error: "claim not found" };
    return { ok: true, result: { documents: (s.documents.get(String(params.claimId)) || []).slice().reverse() } };
  });

  // Document records can be removed by their owner; counts re-derive
  // from the remaining records, never from a stale counter alone.
  registerLensAction("insurance", "policy-document-delete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    const arr = s.documents.get(policy.id) || [];
    const i = arr.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "document not found" };
    dropFiles(arr.splice(i, 1), insAid(ctx));
    policy.documents = arr.length;
    saveInsState();
    return { ok: true, result: { deleted: params.id, documents: arr.length } };
  });

  registerLensAction("insurance", "claim-document-delete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const claim = findClaim(s, insAid(ctx), params.claimId);
    if (!claim) return { ok: false, error: "claim not found" };
    const arr = s.documents.get(claim.id) || [];
    const i = arr.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "document not found" };
    dropFiles(arr.splice(i, 1), insAid(ctx));
    claim.documents = arr.length;
    saveInsState();
    return { ok: true, result: { deleted: params.id, documents: arr.length } };
  });

  // ── Premium payments ────────────────────────────────────────────────
  registerLensAction("insurance", "payment-log", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    const badNum = badNumericField(params, ["amount"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const amount = insNum(params.amount);
    if (amount <= 0) return { ok: false, error: "amount must be > 0" };
    if (params.date != null && params.date !== "") {
      if (!isRealDateStr(params.date)) return { ok: false, error: "date must be a real date (YYYY-MM-DD)" };
      // One day of slack: "today" can be a day ahead of UTC.
      if (daysUntilDate(params.date) > 1) return { ok: false, error: "That date is in the future. Record a payment once it is made." };
    }
    const payment = {
      id: insId("pay"), policyId: policy.id,
      amount: Math.round(amount * 100) / 100,
      date: insDay(params.date) || insDay(insNow()),
      dateSource: params.date ? "user_stated" : "recorded_today",
      method: insClean(params.method, 40) || null,
      createdAt: insNow(),
    };
    insListB(s.payments, policy.id).push(payment);
    saveInsState();
    return { ok: true, result: { payment } };
  });

  registerLensAction("insurance", "payment-list", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findPolicy(s, insAid(ctx), params.policyId)) return { ok: false, error: "policy not found" };
    const payments = (s.payments.get(String(params.policyId)) || [])
      .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return {
      ok: true,
      result: { payments, totalPaid: Math.round(payments.reduce((a, p) => a + insNum(p.amount), 0) * 100) / 100 },
    };
  });

  registerLensAction("insurance", "premium-schedule", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    const asked = params.frequency || policy.premiumEvery;
    const freq = Object.hasOwn(PREMIUM_EVERY, asked || "") ? asked : null;
    const perYear = freq ? PREMIUM_EVERY[freq] : null;
    const payments = (s.payments.get(policy.id) || [])
      .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    // No recorded payments (or no stated frequency) → no next due date is
    // invented from the effective date. Installment arithmetic only from
    // a recorded annual premium at a frequency the user states.
    if (!payments.length || !freq) {
      return { ok: true, result: {
        frequency: freq, perYear,
        installment: freq && policy.annualPremium != null
          ? Math.round((policy.annualPremium / perYear) * 100) / 100 : null,
        annualPremium: policy.annualPremium ?? null,
        lastPaymentDate: payments[0]?.date || null,
        nextDueDate: null, nextDueStatus: "none",
        basis: !payments.length
          ? "No recorded payments — no due date is invented. Record a payment you already made to see an estimate."
          : "State a frequency to estimate the next date from your last recorded payment.",
      } };
    }
    const last = payments[0].date;
    const nextDue = addMonths(last, 12 / perYear);
    return { ok: true, result: {
      frequency: freq,
      installment: policy.annualPremium != null
        ? Math.round((policy.annualPremium / perYear) * 100) / 100 : null,
      perYear,
      annualPremium: policy.annualPremium ?? null,
      lastPaymentDate: last, nextDueDate: nextDue, nextDueStatus: dueState(nextDue),
      basis: `Estimate from your last recorded payment (${last}) at the ${freq} frequency you stated. Not a bill; Concord does not pay it.`,
    } };
  });

  // ── Claims (extend) ─────────────────────────────────────────────────
  registerLensAction("insurance", "claim-update", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const claim = findClaim(s, insAid(ctx), params.id);
    if (!claim) return { ok: false, error: "claim not found" };
    const badNum = badNumericField(params, ["payoutAmount", "claimAmount"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    for (const f of ["incidentDate", "submittedDate"]) {
      if (params[f] != null && params[f] !== "" && !isRealDateStr(params[f])) {
        return { ok: false, error: `${f} must be a real date (YYYY-MM-DD)` };
      }
    }
    let description = null;
    if (params.description != null) {
      description = String(params.description).trim();
      if (!description || description.length > 5000) return { ok: false, error: "description must be 1-5,000 characters" };
    }
    const lost = params.items === undefined ? null : claimItems(params.items, s.assets.get(insAid(ctx)) || []);
    if (lost?.error) return { ok: false, error: lost.error };
    if (params.status != null) {
      if (!["recorded", "submitted", "under_review", "approved", "denied", "paid", "closed"].includes(params.status)) {
        return { ok: false, error: "invalid status" };
      }
      // A status beyond "recorded" is the user's own record of fact;
      // Concord never predicts or asserts an insurer decision.
      claim.status = params.status;
      claim.statusSource = params.status === "recorded" ? "record_created_here" : "user_recorded";
    }
    // No auto-payout: claimAmount − deductible is a prediction, not a
    // payment. payoutAmount is stored only when the user records it.
    if (params.payoutAmount !== undefined) {
      claim.payoutAmount = params.payoutAmount === "" || params.payoutAmount == null
        ? null : Number(params.payoutAmount);
    }
    if (params.claimAmount !== undefined) {
      claim.claimAmount = params.claimAmount === "" || params.claimAmount == null
        ? null : Number(params.claimAmount);
    }
    if (params.incidentDate !== undefined) claim.incidentDate = params.incidentDate || null;
    if (params.submittedDate !== undefined) claim.submittedDate = params.submittedDate || null;
    if (params.checklist && typeof params.checklist === "object") {
      claim.checklist = normalizeChecklist(
        { ...normalizeChecklist(claim.checklist, claim.incidentDate), ...params.checklist },
        claim.incidentDate);
    } else {
      claim.checklist = normalizeChecklist(claim.checklist, claim.incidentDate);
    }
    if (params.outcomeNote !== undefined) {
      claim.outcomeNote = String(params.outcomeNote || "").trim().slice(0, 500) || null;
    }
    if (description) claim.description = description;
    if (lost) claim.items = lost.items;
    if (params.claimNumber !== undefined) claim.claimNumber = insClean(params.claimNumber, 64) || null;
    if (params.adjusterPhone !== undefined) claim.adjusterPhone = insClean(params.adjusterPhone, 40) || null;
    if (params.adjuster != null) claim.adjuster = insClean(params.adjuster, 120) || null;
    if (params.note != null) {
      claim.notes = claim.notes || [];
      const text = insClean(params.note, 300);
      if (text) claim.notes.push({ text, at: insNow() });
    }
    claim.updatedAt = insNow();
    saveInsState();
    return { ok: true, result: { claim } };
  });

  registerLensAction("insurance", "claim-detail", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const claim = findClaim(s, insAid(ctx), params.id);
    if (!claim) return { ok: false, error: "claim not found" };
    return {
      ok: true,
      result: {
        claim: {
          ...claim,
          daysSinceSubmit: claim.submittedDate
            ? Math.floor((Date.now() - new Date(claim.submittedDate).getTime()) / INS_DAY) : null,
          checklist: normalizeChecklist(claim.checklist, claim.incidentDate),
        },
      },
    };
  });

  registerLensAction("insurance", "claim-delete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.claims.get(insAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "claim not found" };
    const [claim] = arr.splice(i, 1);
    dropFiles(s.documents.get(params.id), insAid(ctx));
    s.documents.delete(params.id);
    // FIX-insurance-004 (mirror leg): a claim filed from an FNOL intake
    // carries fnolId, so deleting the claim must delete that FNOL too —
    // otherwise the FNOL survives as an orphan pointing at a deleted claim.
    let deletedFnol = null;
    const ams = getAmsState();
    if (ams && claim?.fnolId) {
      const fnols = ams.fnol.get(insAid(ctx)) || [];
      const fi = fnols.findIndex((f) => f.id === claim.fnolId);
      if (fi >= 0) {
        fnols.splice(fi, 1);
        deletedFnol = claim.fnolId;
      }
    }
    saveInsState();
    return { ok: true, result: { deleted: params.id, deletedFnol } };
  });

  // ── Agents / contacts ───────────────────────────────────────────────
  registerLensAction("insurance", "agent-add", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = insClean(params.name, 120);
    if (!name) return { ok: false, error: "name required" };
    const agent = {
      id: insId("agt"), name,
      agency: insClean(params.agency, 120) || null,
      phone: insClean(params.phone, 40) || null,
      email: insClean(params.email, 120) || null,
      role: insClean(params.role, 40).toLowerCase() || "agent",
      createdAt: insNow(),
    };
    insListB(s.agents, insAid(ctx)).push(agent);
    saveInsState();
    return { ok: true, result: { agent } };
  });

  registerLensAction("insurance", "agent-list", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { agents: s.agents.get(insAid(ctx)) || [] } };
  });

  // ── Producer compliance tracking ────────────────────────────────────
  // Closes the "producer compliance tracking" gap (docs/lens-specs/
  // insurance-capability-map.md): CE-credit progress, license renewal
  // dates, E&O insurance status, and carrier-appointment tracking — no
  // backend macro tracked any of this before. This codebase's "producer"
  // is the existing agent/broker roster above (agent-add/agent-list); we
  // do NOT invent a separate producer entity — every compliance record
  // attaches to a real `agentId` from that roster. Mirrors this session's
  // read-time-derived expiry pattern already built three times this arc
  // (plumbing.js techCertAdd/techCertList, masonry.js cert-add/cert-list,
  // landscaping.js cert-add/cert-list — per-record `expiryDate` +
  // `dueState` computed fresh on every list read, never stored), adapted
  // to this file's hyphenated macro naming + insLens Map convention. Four
  // categories, each with genuinely different fields (a CE-credit record
  // tracks progress toward a requirement; a license/E&O/appointment
  // record tracks a single expiring credential) rather than one
  // one-size-fits-all shape.
  const PRODUCER_COMPLIANCE_CATEGORIES = ["ce_credits", "license_renewal", "eo_insurance", "carrier_appointment"];

  function findProducerCompliance(s, userId, id) {
    return (s.producerCompliance.get(userId) || []).find((r) => r.id === id) || null;
  }

  registerLensAction("insurance", "producer-compliance-add", (ctx, _a, params = {}) => {
  try {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const agentId = insClean(params.agentId, 64);
    if (!agentId) return { ok: false, error: "agentId required" };
    const agent = (s.agents.get(userId) || []).find((a) => a.id === agentId);
    if (!agent) return { ok: false, error: "agent not found" };
    const category = insClean(params.category, 40).toLowerCase();
    if (!PRODUCER_COMPLIANCE_CATEGORIES.includes(category)) {
      return { ok: false, error: `unrecognized category: ${category || "(none)"}` };
    }
    const badNum = badNumericField(params, ["creditsCompleted", "creditsRequired"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };

    const record = {
      id: insId("pc"),
      agentId,
      category,
      notes: insClean(params.notes, 500) || null,
      createdAt: insNow(),
      updatedAt: insNow(),
    };

    if (category === "ce_credits") {
      const periodLabel = insClean(params.periodLabel, 80);
      if (!periodLabel) return { ok: false, error: "periodLabel required for ce_credits" };
      record.periodLabel = periodLabel;
      record.creditsCompleted = Math.max(0, insNum(params.creditsCompleted, 0));
      record.creditsRequired = Math.max(0, insNum(params.creditsRequired, 24));
      record.expiryDate = insDay(params.expiryDate) || null;
    } else if (category === "license_renewal") {
      const licenseNumber = insClean(params.licenseNumber, 80);
      if (!licenseNumber) return { ok: false, error: "licenseNumber required for license_renewal" };
      const state = insClean(params.state, 40);
      if (!state) return { ok: false, error: "state required for license_renewal" };
      const expiryDate = insDay(params.expiryDate);
      if (!expiryDate) return { ok: false, error: "expiryDate required for license_renewal" };
      record.licenseNumber = licenseNumber;
      record.state = state;
      record.expiryDate = expiryDate;
    } else if (category === "eo_insurance") {
      const carrier = insClean(params.carrier, 120);
      if (!carrier) return { ok: false, error: "carrier required for eo_insurance" };
      const policyNumber = insClean(params.policyNumber, 80);
      if (!policyNumber) return { ok: false, error: "policyNumber required for eo_insurance" };
      const expiryDate = insDay(params.expiryDate);
      if (!expiryDate) return { ok: false, error: "expiryDate required for eo_insurance" };
      record.carrier = carrier;
      record.policyNumber = policyNumber;
      record.expiryDate = expiryDate;
    } else if (category === "carrier_appointment") {
      const carrierName = insClean(params.carrierName, 120);
      if (!carrierName) return { ok: false, error: "carrierName required for carrier_appointment" };
      record.carrierName = carrierName;
      record.appointmentNumber = insClean(params.appointmentNumber, 80) || null;
      record.expiryDate = insDay(params.expiryDate) || null;
    }

    insListB(s.producerCompliance, userId).push(record);
    saveInsState();
    return { ok: true, result: { record } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "producer-compliance-list", (ctx, _a, params = {}) => {
  try {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const roster = s.agents.get(userId) || [];
    const agentFilter = params.agentId ? insClean(params.agentId, 64) : null;
    let records = s.producerCompliance.get(userId) || [];
    if (agentFilter) records = records.filter((r) => r.agentId === agentFilter);

    const enriched = records.map((r) => {
      // Live re-derivation, not a stored snapshot: an agent deleted after
      // the compliance record was created surfaces honestly as
      // `agentFound:false` rather than a stale name or a silent vanish.
      const agent = roster.find((a) => a.id === r.agentId) || null;
      const out = { ...r, agentName: agent ? agent.name : null, agentFound: !!agent };
      out.status = r.expiryDate ? dueState(r.expiryDate) : "none";
      if (r.category === "ce_credits") {
        const required = insNum(r.creditsRequired, 0);
        const completed = insNum(r.creditsCompleted, 0);
        // Divide-by-zero guard: a 0 (or unset) requirement can't compute a
        // ratio, so treat "any credits logged" as fully satisfied instead
        // of throwing/NaN-ing the percent.
        out.creditsPercent = required > 0
          ? Math.min(100, Math.round((completed / required) * 100))
          : (completed > 0 ? 100 : 0);
        out.creditsComplete = completed >= required;
      }
      return out;
    });

    const byCategory = {};
    let overdueCount = 0;
    let dueSoonCount = 0;
    for (const r of enriched) {
      byCategory[r.category] = (byCategory[r.category] || 0) + 1;
      if (r.status === "overdue") overdueCount++;
      if (r.status === "due_soon") dueSoonCount++;
    }

    return { ok: true, result: { records: enriched, overdueCount, dueSoonCount, byCategory } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "producer-compliance-update", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const id = insClean(params.id, 64);
    if (!id) return { ok: false, error: "id required" };
    const record = findProducerCompliance(s, userId, id);
    if (!record) return { ok: false, error: "not found" };
    const badNum = badNumericField(params, ["creditsCompleted", "creditsRequired"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };

    if (params.notes != null) record.notes = insClean(params.notes, 500) || null;

    if (record.category === "ce_credits") {
      if (params.periodLabel != null) {
        const periodLabel = insClean(params.periodLabel, 80);
        if (!periodLabel) return { ok: false, error: "periodLabel required for ce_credits" };
        record.periodLabel = periodLabel;
      }
      if (params.creditsCompleted != null) record.creditsCompleted = Math.max(0, insNum(params.creditsCompleted, record.creditsCompleted));
      if (params.creditsRequired != null) record.creditsRequired = Math.max(0, insNum(params.creditsRequired, record.creditsRequired));
      if (params.expiryDate != null) record.expiryDate = insDay(params.expiryDate) || null;
    } else if (record.category === "license_renewal") {
      if (params.licenseNumber != null) {
        const licenseNumber = insClean(params.licenseNumber, 80);
        if (!licenseNumber) return { ok: false, error: "licenseNumber required for license_renewal" };
        record.licenseNumber = licenseNumber;
      }
      if (params.state != null) {
        const state = insClean(params.state, 40);
        if (!state) return { ok: false, error: "state required for license_renewal" };
        record.state = state;
      }
      if (params.expiryDate != null) {
        const expiryDate = insDay(params.expiryDate);
        if (!expiryDate) return { ok: false, error: "expiryDate required for license_renewal" };
        record.expiryDate = expiryDate;
      }
    } else if (record.category === "eo_insurance") {
      if (params.carrier != null) {
        const carrier = insClean(params.carrier, 120);
        if (!carrier) return { ok: false, error: "carrier required for eo_insurance" };
        record.carrier = carrier;
      }
      if (params.policyNumber != null) {
        const policyNumber = insClean(params.policyNumber, 80);
        if (!policyNumber) return { ok: false, error: "policyNumber required for eo_insurance" };
        record.policyNumber = policyNumber;
      }
      if (params.expiryDate != null) {
        const expiryDate = insDay(params.expiryDate);
        if (!expiryDate) return { ok: false, error: "expiryDate required for eo_insurance" };
        record.expiryDate = expiryDate;
      }
    } else if (record.category === "carrier_appointment") {
      if (params.carrierName != null) {
        const carrierName = insClean(params.carrierName, 120);
        if (!carrierName) return { ok: false, error: "carrierName required for carrier_appointment" };
        record.carrierName = carrierName;
      }
      if (params.appointmentNumber != null) record.appointmentNumber = insClean(params.appointmentNumber, 80) || null;
      if (params.expiryDate != null) record.expiryDate = insDay(params.expiryDate) || null;
    }

    record.updatedAt = insNow();
    saveInsState();
    return { ok: true, result: { record } };
  });

  registerLensAction("insurance", "producer-compliance-remove", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.producerCompliance.get(insAid(ctx)) || [];
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "not found" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Reminders ───────────────────────────────────────────────────────
  registerLensAction("insurance", "reminder-create", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = insClean(params.title, 120);
    if (!title) return { ok: false, error: "title required" };
    if (params.policyId && !findPolicy(s, insAid(ctx), String(params.policyId))) return { ok: false, error: "policy not found" };
    const kind = pickEnum(params.kind, REMINDER_KINDS, "general");
    if (kind === undefined) return { ok: false, error: "invalid kind" };
    if (params.dueDate != null && params.dueDate !== "" && !isRealDateStr(params.dueDate)) {
      return { ok: false, error: "dueDate must be a real date (YYYY-MM-DD)" };
    }
    const rem = {
      id: insId("rem"), title,
      kind,
      policyId: params.policyId ? String(params.policyId) : null,
      dueDate: insDay(params.dueDate) || null,
      done: false, createdAt: insNow(),
    };
    insListB(s.reminders, insAid(ctx)).push(rem);
    saveInsState();
    return { ok: true, result: { reminder: rem } };
  });

  registerLensAction("insurance", "reminder-list", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const reminders = (s.reminders.get(insAid(ctx)) || [])
      .map((r) => ({ ...r, status: r.done ? "done" : dueState(r.dueDate) }))
      .sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    return {
      ok: true,
      result: {
        reminders,
        overdue: reminders.filter((r) => r.status === "overdue").length,
        dueSoon: reminders.filter((r) => r.status === "due_soon").length,
      },
    };
  });

  // FIX-insurance-004: reminders gain a delete (create/complete existed).
  registerLensAction("insurance", "reminder-delete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.reminders.get(insAid(ctx)) || [];
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "reminder not found" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("insurance", "reminder-complete", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rem = (s.reminders.get(insAid(ctx)) || []).find((r) => r.id === params.id);
    if (!rem) return { ok: false, error: "reminder not found" };
    const wantDone = params.reopen !== true;
    if (rem.done === wantDone) return { ok: true, unchanged: true, result: { reminder: rem } };
    rem.done = wantDone;
    saveInsState();
    return { ok: true, result: { reminder: rem } };
  });

  // ── Beneficiaries ───────────────────────────────────────────────────
  registerLensAction("insurance", "beneficiary-add", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    const name = insClean(params.name, 120);
    if (!name) return { ok: false, error: "beneficiary name required" };
    const share = params.sharePct == null || params.sharePct === "" ? null : Number(params.sharePct);
    if (share !== null && !(share >= 0 && share <= 100)) return { ok: false, error: "The share must be between 0 and 100" };
    const bene = {
      id: insId("ben"), policyId: policy.id, name,
      relationship: insClean(params.relationship, 60) || null,
      sharePct: share === null ? null : Math.round(share * 100) / 100,
      isPrimary: params.isPrimary !== false,
      createdAt: insNow(),
    };
    insListB(s.beneficiaries, policy.id).push(bene);
    saveInsState();
    return { ok: true, result: { beneficiary: bene } };
  });

  registerLensAction("insurance", "beneficiary-list", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findPolicy(s, insAid(ctx), params.policyId)) return { ok: false, error: "policy not found" };
    const beneficiaries = s.beneficiaries.get(String(params.policyId)) || [];
    const recorded = beneficiaries.filter((b) => b.sharePct != null);
    const totalShare = recorded.reduce((a, b) => a + insNum(b.sharePct), 0);
    return {
      ok: true,
      result: {
        beneficiaries, totalShare,
        sharesRecorded: recorded.length,
        balanced: beneficiaries.length > 0 && recorded.length === beneficiaries.length && Math.abs(totalShare - 100) < 0.05,
      },
    };
  });

  // ── Covered assets ──────────────────────────────────────────────────
  registerLensAction("insurance", "asset-add", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = insClean(params.name, 120);
    if (!name) return { ok: false, error: "asset name required" };
    const kind = pickEnum(
      params.kind == null || params.kind === "" ? "" : String(params.kind).toLowerCase(),
      ASSET_KINDS,
      "other",
    );
    if (kind === undefined) return { ok: false, error: "invalid kind" };
    const policyId = params.policyId ? String(params.policyId) : null;
    if (policyId && !findPolicy(s, insAid(ctx), policyId)) return { ok: false, error: "policy not found" };
    const badNum = badNumericField(params, ["value"]);
    if (badNum) return { ok: false, error: "The value must be an amount" };
    if (params.boughtOn != null && params.boughtOn !== "" && !isRealDateStr(params.boughtOn)) return { ok: false, error: "boughtOn must be a real date" };
    const asset = {
      id: insId("ast"), name,
      kind,
      value: params.value == null || params.value === "" ? null : Math.round(insNum(params.value) * 100) / 100,
      policyId,
      serialNumber: insClean(params.serialNumber, 60) || null,
      room: insClean(params.room, 60) || null,
      boughtOn: params.boughtOn || null, ...sourceOf(params.source),
      createdAt: insNow(),
    };
    insListB(s.assets, insAid(ctx)).push(asset);
    saveInsState();
    return { ok: true, result: { asset } };
  });

  registerLensAction("insurance", "asset-list", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const assets = s.assets.get(insAid(ctx)) || [];
    return {
      ok: true,
      result: { assets, totalValue: Math.round(assets.reduce((a, x) => a + (x.value == null ? 0 : insNum(x.value)), 0) * 100) / 100, valuesRecorded: assets.filter((x) => x.value != null).length },
    };
  });

  // ── ID card ─────────────────────────────────────────────────────────
  registerLensAction("insurance", "id-card", (ctx, _a, params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policy = findPolicy(s, insAid(ctx), params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    return {
      ok: true,
      result: {
        card: {
          carrier: policy.carrier,
          policyNumber: policy.policyNumber,
          kind: policy.kind,
          effectiveDate: policy.effectiveDate ?? null,
          renewalDate: policy.renewalDate ?? null,
          status: derivePolicyStatus(policy),
          deductible: policy.deductible ?? null,
          liabilityLimit: policy.liabilityLimit ?? null,
          insuredName: policy.insuredName ?? null,
          claimsPhone: policy.claimsPhone ?? null,
          website: policy.website ?? null,
        },
      },
    };
  });

  // ── Renewals + coverage summary ─────────────────────────────────────
  registerLensAction("insurance", "renewals-due", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = todayStr();
    const due = (s.policies.get(insAid(ctx)) || [])
      .filter((p) => isRealDateStr(p.renewalDate))
      .map((p) => ({
        id: p.id, carrier: p.carrier, kind: p.kind ?? null, policyNumber: p.policyNumber,
        renewalDate: p.renewalDate,
        daysUntil: daysUntilDate(p.renewalDate, today),
        status: dueState(p.renewalDate),
        policyStatus: derivePolicyStatus(p, today),
      }))
      .filter((p) => p.status === "overdue" || p.status === "due_soon")
      .sort((a, b) => String(a.renewalDate).localeCompare(String(b.renewalDate)));
    return { ok: true, result: { due, count: due.length, today, windowDays: 30 } };
  });

  registerLensAction("insurance", "coverage-summary", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const policies = (s.policies.get(insAid(ctx)) || []);
    const byKind = {};
    const byStatus = {};
    let totalPremium = 0;
    let recordedPremiumCount = 0;
    for (const p of policies) {
      const kindKey = p.kind || "not_recorded";
      byKind[kindKey] = (byKind[kindKey] || 0) + 1;
      const st = derivePolicyStatus(p);
      byStatus[st] = (byStatus[st] || 0) + 1;
      if (st === "active" && p.annualPremium != null) {
        totalPremium += insNum(p.annualPremium);
        recordedPremiumCount++;
      }
    }
    return {
      ok: true,
      result: {
        policies: policies.length,
        activePolicies: policies.filter((p) => derivePolicyStatus(p) === "active").length,
        // Sum of recorded annual premiums on currently-recorded policies
        // only — the user's records, never a quote or offer.
        totalAnnualPremium: Math.round(totalPremium * 100) / 100,
        recordedPremiumCount,
        byKind, byStatus,
        note: "This shows what you have recorded. It is not advice.",
      },
    };
  });

  // ── Policy Folder aggregate ─────────────────────────────────────────
  // One read for the folder surface: policies (derived status), every
  // document record with its named policy + source tag, policies with no
  // document record (missing, named), claims with checklists, reminders,
  // and renewals sorted by recorded date with a countdown computed from
  // the same date it displays. Counts state their basis.
  registerLensAction("insurance", "folder-summary", (ctx, _a, _params = {}) => {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const today = todayStr();
    const policies = (s.policies.get(userId) || []).map(withDerivedPolicy);
    const documents = [];
    const missingDocuments = [];
    for (const p of policies) {
      const docs = s.documents.get(p.id) || [];
      for (const d of docs) {
        documents.push({
          ...d, source: d.source || "recorded_here",
          policyId: p.id, policyNumber: p.policyNumber, carrier: p.carrier, kind: p.kind,
        });
      }
      if (!docs.length) {
        missingDocuments.push({
          policyId: p.id, policyNumber: p.policyNumber, carrier: p.carrier, kind: p.kind,
          label: `No document recorded for ${p.carrier} policy ${p.policyNumber}`,
        });
      }
    }
    documents.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const claims = (s.claims.get(userId) || []).map((c) => ({
      ...c,
      incidentDate: c.incidentDate ?? null,
      submittedDate: c.submittedDate ?? null,
      claimAmount: c.claimAmount ?? null,
      payoutAmount: c.payoutAmount ?? null,
      items: c.items || [],
      files: s.documents.get(c.id) || [],
      checklist: normalizeChecklist(c.checklist, c.incidentDate),
      policyNumber: c.policyNumber
        || (c.policyId ? (policies.find((p) => p.id === c.policyId)?.policyNumber ?? null) : null),
    })).reverse();
    const reminders = (s.reminders.get(userId) || [])
      .map((r) => ({ ...r, status: r.done ? "done" : dueState(r.dueDate), daysUntil: daysUntilDate(r.dueDate, today) }))
      .sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")));
    // The next instalment, only for policies with a recorded payment and a stated rhythm.
    for (const p of policies) {
      const lastPaid = (s.payments.get(p.id) || []).map((x) => String(x.date)).sort().at(-1);
      p.nextPayment = lastPaid && PREMIUM_EVERY[p.premiumEvery] ? addMonths(lastPaid, 12 / PREMIUM_EVERY[p.premiumEvery]) : null;
    }
    const renewals = policies
      .filter((p) => isRealDateStr(p.renewalDate))
      .map((p) => ({
        policyId: p.id, carrier: p.carrier, kind: p.kind, policyNumber: p.policyNumber,
        renewalDate: p.renewalDate, daysUntil: daysUntilDate(p.renewalDate, today),
        policyStatus: p.status,
        reminderRecorded: reminders.some((r) => !r.done && r.policyId === p.id && r.dueDate && (r.dueDate === p.renewalDate || (r.kind === "renewal" && r.dueDate < p.renewalDate))),
      }))
      .sort((a, b) => String(a.renewalDate).localeCompare(String(b.renewalDate)));
    const nextRenewal = renewals.find((r) => r.daysUntil >= 0) || null;
    const running = policies.filter((p) => p.status === "active");
    const priced = running.filter((p) => p.annualPremium != null);
    const paid = policies.flatMap((p) => (s.payments.get(p.id) || []).map((x) => ({ ...x, policyId: p.id })))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const beneficiaries = policies.flatMap((p) => (s.beneficiaries.get(p.id) || []).map((x) => ({ ...x, policyId: p.id })));
    const assets = (s.assets.get(userId) || []).map((x) => ({ ...x, files: s.documents.get(x.id) || [] }));
    const cents = (rows, k) => Math.round(rows.reduce((n, x) => n + insNum(x[k]), 0) * 100) / 100;
    return { ok: true, result: {
      today, policies, documents, missingDocuments, claims, reminders, renewals, nextRenewal,
      payments: paid, beneficiaries, assets,
      currency: s.settings.get(userId)?.currency || null,
      totals: {
        yearlyPremium: cents(priced, "annualPremium"), policiesRunning: running.length, policiesPriced: priced.length,
        paidThisYear: cents(paid.filter((x) => String(x.date).startsWith(today.slice(0, 4))), "amount"),
        belongings: cents(assets, "value"), belongingsUncovered: assets.filter((x) => !x.policyId).length,
      },
      counts: {
        policies: policies.length,
        types: new Set(policies.map((p) => p.kind || "not_recorded")).size,
        documents: documents.length,
        policiesMissingDocuments: missingDocuments.length,
        claims: claims.length,
        remindersOpen: reminders.filter((r) => !r.done).length,
        renewalsRecorded: renewals.length,
      },
      basis: "Counts are your recorded policies, document records, claim records and reminders in this folder.",
      note: "This shows what you have recorded. It is not advice. No cover recorded here — check your documents.",
    } };
  });

  registerFolderActions(registerLensAction, {
    getState: getInsState, save: saveInsState, uid: insAid, newId: insId, list: insListB, withStatus: withDerivedPolicy,
  });

  // ════════════════════════════════════════════════════════════════════
  // Inheritance-pact parity backlog (death-insurance lens)
  //
  // The /lenses/death-insurance lens writes sparks-denominated inheritance
  // pacts. The base write/revoke/list loop is SQLite-backed in server.js;
  // these macros add the feature-parity backlog — multi-beneficiary split,
  // renewal / auto-renew, recurring premium schedule, beneficiary
  // acceptance handshake, fired-payout history, and expiry/fire alerts.
  //
  // Currency: ⚡ Sparks ONLY. CC is insulated per the no-pay-to-win
  // invariant — no CC is read or written by any pact macro.
  //
  // State is STATE-backed (globalThis._concordSTATE) keyed by ctx.userId so
  // it survives restart via the debounced state-saver and stays per-user.
  // ════════════════════════════════════════════════════════════════════

  function getPactState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.inheritPacts) STATE.inheritPacts = {};
    const s = STATE.inheritPacts;
    // pacts: Map<userId, pact[]>  — pacts the user wrote
    // payouts: Map<userId, payout[]> — fired-payout history (insured side)
    if (!(s.pacts instanceof Map)) s.pacts = new Map();
    if (!(s.payouts instanceof Map)) s.payouts = new Map();
    return s;
  }
  const pactUid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const pactBucket = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const pactNow = () => Math.floor(Date.now() / 1000);
  const PACT_DAY = 86400;
  const PACT_NEW = "pct_";
  const pactId = () => PACT_NEW + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  const pactInt = (v, d = 0) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : d; };
  const pactStr = (v, max = 120) => String(v == null ? "" : v).trim().slice(0, max);

  // Normalise a free-form beneficiary list into [{userId, sharePct, accepted}]
  function normaliseBeneficiaries(raw, fallbackUserId) {
    let list = [];
    if (Array.isArray(raw) && raw.length) {
      list = raw
        .map((b) => ({
          userId: pactStr(b?.userId ?? b?.beneficiaryUserId ?? b, 80),
          sharePct: Math.max(0, Math.min(100, Number(b?.sharePct ?? b?.share ?? 0))),
        }))
        .filter((b) => b.userId);
    } else if (fallbackUserId) {
      list = [{ userId: pactStr(fallbackUserId, 80), sharePct: 100 }];
    }
    // De-dupe by userId (keep first); shares must be > 0 and sum to exactly 100 (refused otherwise, never rebalanced).
    const seen = new Set();
    list = list.filter((b) => (seen.has(b.userId) ? false : (seen.add(b.userId), true)));
    const total = list.reduce((a, b) => a + b.sharePct, 0);
    if (list.some((b) => !(b.sharePct > 0))) {
      return { error: "Each beneficiary share must be a number greater than 0." };
    }
    if (list.length && total !== 100) {
      return { error: "Beneficiary shares must add up to 100." };
    }
    return list.map((b) => ({ userId: b.userId, sharePct: b.sharePct, accepted: false, respondedAt: null }));
  }

  function pactStatus(p) {
    if (p.status === "revoked") return "revoked";
    if (p.status === "fired") return "fired";
    if (p.expiresAt && p.expiresAt < pactNow()) return "expired";
    return "active";
  }

  // ── #1 Write a pact (multi-beneficiary split + recurring premium) ────
  registerLensAction("insurance", "pact-write", (ctx, _a, params = {}) => {
  try {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    // Fail-CLOSED: reject poisoned numeric input (NaN/Infinity/1e308/negative)
    // BEFORE any write, rather than clamping it into a silently-accepted pact.
    const badNum = badNumericField(params, ["payoutSparks", "premiumSparks", "durationDays"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const payoutSparks = pactInt(params.payoutSparks);
    const premiumSparks = pactInt(params.premiumSparks);
    if (payoutSparks <= 0) return { ok: false, error: "payoutSparks must be > 0" };
    if (premiumSparks <= 0) return { ok: false, error: "premiumSparks must be > 0" };
    let durationDays = 30;
    if (params.durationDays != null && params.durationDays !== "") {
      durationDays = pactInt(params.durationDays, NaN);
      if (!Number.isFinite(durationDays) || durationDays < 1) {
        return { ok: false, error: "invalid_input", message: "Duration must be a whole number of days that is 1 or greater." };
      }
    }

    const beneficiaries = normaliseBeneficiaries(params.beneficiaries, params.beneficiaryUserId);
    if (beneficiaries && beneficiaries.error) return { ok: false, error: "invalid_input", message: beneficiaries.error };
    if (!beneficiaries.length) return { ok: false, error: "at least one beneficiary required" };
    // Suicide-pact prevention: insured cannot be a beneficiary of their own pact.
    // Checked BEFORE the users-table lookup below so the guard fires on its own
    // terms regardless of whether the insured's row resolves (it previously ran
    // after, so an unresolved insured surfaced as beneficiary_unresolved and the
    // self-pact rule was never the one that refused).
    if (beneficiaries.some((b) => b.userId === userId)) {
      return { ok: false, error: "self_pact_blocked: beneficiary cannot equal insured" };
    }
    if (typeof ctx?.db?.prepare === "function") {
      let userById = null;
      try { userById = ctx.db.prepare("SELECT id FROM users WHERE id = ?"); } catch { userById = null; }
      for (const b of beneficiaries) {
        let row = true;
        if (userById) {
          try { row = userById.get(b.userId); } catch { row = true; }
        }
        if (!row) return { ok: false, error: "beneficiary_unresolved" };
      }
    }

    const freq = ["upfront", "weekly", "monthly"].includes(params.premiumFrequency)
      ? params.premiumFrequency : "upfront";
    const now = pactNow();
    const intervalDays = freq === "weekly" ? 7 : freq === "monthly" ? 30 : 0;
    const pact = {
      id: pactId(),
      insuredUserId: userId,
      beneficiaries,
      payoutSparks,
      premiumSparks,
      premiumFrequency: freq,
      autoRenew: params.autoRenew === true,
      requireHandshake: params.requireHandshake !== false,
      writtenAt: now,
      durationDays,
      expiresAt: now + durationDays * PACT_DAY,
      // payout cannot fire within 24h of write — anti-abuse guard
      armsAt: now + PACT_DAY,
      status: "active",
      renewCount: 0,
      premiumPaidSparks: freq === "upfront" ? premiumSparks : 0,
      nextPremiumDueAt: freq === "upfront" ? null : now + intervalDays * PACT_DAY,
    };
    const written = pactBucket(s.pacts, userId);
    if (written.length >= PACT_CAP) return { ok: false, error: "pact_cap" };
    written.push(pact);
    saveInsState();
    return { ok: true, result: { pact } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── List pacts (written + beneficiary-of) ───────────────────────────
  registerLensAction("insurance", "pact-list", (ctx, _a, _params = {}) => {
  try {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    const decorate = (p) => ({ ...p, status: pactStatus(p), armed: pactNow() >= p.armsAt });

    const written = (s.pacts.get(userId) || []).map(decorate);
    const beneficiaryOf = [];
    for (const [insured, arr] of s.pacts) {
      if (insured === userId) continue;
      for (const p of arr) {
        const mine = p.beneficiaries.find((b) => b.userId === userId);
        if (!mine) continue;
        beneficiaryOf.push({
          ...decorate(p),
          myShare: { sharePct: mine.sharePct, accepted: mine.accepted, respondedAt: mine.respondedAt },
        });
      }
    }
    return {
      ok: true,
      result: {
        written: written.slice().reverse(),
        beneficiaryOf: beneficiaryOf.slice().reverse(),
        count: written.length + beneficiaryOf.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Revoke a pact (insured only) ────────────────────────────────────
  registerLensAction("insurance", "pact-revoke", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pact = (s.pacts.get(pactUid(ctx)) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    if (pactStatus(pact) !== "active") return { ok: false, error: "only active pacts can be revoked" };
    pact.status = "revoked";
    pact.revokedAt = pactNow();
    saveInsState();
    return { ok: true, result: { pactId: pact.id, status: "revoked" } };
  });

  // ── Remove a revoked pact (insured only) ────────────────────────────
  // FIX-death-insurance-007: a revoked pact is a dead record — revoke
  // already ended it and moved nothing further. Removing the record
  // moves no sparks; live/expired/fired pacts (a fired pact is the
  // record of an executed payout) cannot be removed.
  registerLensAction("insurance", "pact-remove", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const bucket = s.pacts.get(pactUid(ctx)) || [];
    const idx = bucket.findIndex((p) => p.id === params.pactId);
    if (idx < 0) return { ok: false, error: "pact not found" };
    if (pactStatus(bucket[idx]) !== "revoked") return { ok: false, error: "only revoked pacts can be removed" };
    const [removed] = bucket.splice(idx, 1);
    saveInsState();
    return { ok: true, result: { removed: true, pactId: removed.id } };
  });

  // ── #2 Renewal / auto-renew ─────────────────────────────────────────
  registerLensAction("insurance", "pact-renew", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pact = (s.pacts.get(pactUid(ctx)) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    const badNum = badNumericField(params, ["durationDays"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const st = pactStatus(pact);
    if (st === "revoked" || st === "fired") return { ok: false, error: `cannot renew a ${st} pact` };
    let extraDays = pact.durationDays;
    if (params.durationDays != null && params.durationDays !== "") {
      extraDays = pactInt(params.durationDays, NaN);
      if (!Number.isFinite(extraDays) || extraDays < 1) {
        return { ok: false, error: "invalid_input", message: "Renewal days must be a whole number that is 1 or greater." };
      }
    }
    const base = st === "expired" ? pactNow() : pact.expiresAt;
    pact.expiresAt = base + extraDays * PACT_DAY;
    pact.durationDays = extraDays;
    pact.status = "active";
    pact.renewCount = (pact.renewCount || 0) + 1;
    pact.lastRenewedAt = pactNow();
    if (params.autoRenew != null) pact.autoRenew = params.autoRenew === true;
    saveInsState();
    return { ok: true, result: { pact: { ...pact, status: pactStatus(pact) } } };
  });

  registerLensAction("insurance", "pact-set-auto-renew", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pact = (s.pacts.get(pactUid(ctx)) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    pact.autoRenew = params.autoRenew === true;
    saveInsState();
    return { ok: true, result: { pactId: pact.id, autoRenew: pact.autoRenew } };
  });

  // ── #3 Recurring premium payment schedule ───────────────────────────
  registerLensAction("insurance", "pact-pay-premium", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pact = (s.pacts.get(pactUid(ctx)) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    if (pact.premiumFrequency === "upfront") return { ok: false, error: "this pact has an upfront premium" };
    if (pactStatus(pact) !== "active") return { ok: false, error: "pact is not active" };
    pact.premiumPaidSparks = (pact.premiumPaidSparks || 0) + pact.premiumSparks;
    pact.premiumInstallments = pact.premiumInstallments || [];
    pact.premiumInstallments.push({ amountSparks: pact.premiumSparks, paidAt: pactNow() });
    if (pact.premiumInstallments.length > INSTALLMENT_CAP) {
      pact.premiumInstallments.splice(0, pact.premiumInstallments.length - INSTALLMENT_CAP);
    }
    const intervalDays = pact.premiumFrequency === "weekly" ? 7 : 30;
    pact.nextPremiumDueAt = pactNow() + intervalDays * PACT_DAY;
    saveInsState();
    return {
      ok: true,
      result: {
        pactId: pact.id,
        premiumPaidSparks: pact.premiumPaidSparks,
        nextPremiumDueAt: pact.nextPremiumDueAt,
        installments: pact.premiumInstallments.length,
      },
    };
  });

  registerLensAction("insurance", "pact-premium-schedule", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pact = (s.pacts.get(pactUid(ctx)) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    const intervalDays = pact.premiumFrequency === "weekly" ? 7
      : pact.premiumFrequency === "monthly" ? 30 : 0;
    const installments = pact.premiumInstallments || [];
    return {
      ok: true,
      result: {
        pactId: pact.id,
        premiumFrequency: pact.premiumFrequency,
        installmentSparks: pact.premiumSparks,
        intervalDays,
        premiumPaidSparks: pact.premiumPaidSparks || (pact.premiumFrequency === "upfront" ? pact.premiumSparks : 0),
        installments,
        nextPremiumDueAt: pact.nextPremiumDueAt,
        nextPremiumOverdue: pact.nextPremiumDueAt != null && pact.nextPremiumDueAt < pactNow(),
      },
    };
  });

  // ── #4 Beneficiary acceptance handshake ─────────────────────────────
  function findPactByIdAnyOwner(s, pactId) {
    for (const arr of s.pacts.values()) {
      const p = arr.find((x) => x.id === pactId);
      if (p) return p;
    }
    return null;
  }

  registerLensAction("insurance", "pact-respond", (ctx, _a, params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    const pact = findPactByIdAnyOwner(s, params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    const mine = pact.beneficiaries.find((b) => b.userId === userId);
    if (!mine) return { ok: false, error: "you are not a beneficiary of this pact" };
    const accept = params.accept !== false;
    mine.accepted = accept;
    mine.respondedAt = pactNow();
    saveInsState();
    return {
      ok: true,
      result: {
        pactId: pact.id,
        accepted: mine.accepted,
        allAccepted: pact.beneficiaries.every((b) => b.accepted),
      },
    };
  });

  // ── #5 Fired-payout history log ─────────────────────────────────────
  // Records a pact firing (insured fell in Concordia) and splits the
  // sparks payout across all (accepted, when handshake required)
  // beneficiaries by share percentage. Idempotent on pactId.
  registerLensAction("insurance", "pact-record-payout", (ctx, _a, params = {}) => {
  try {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    const pact = (s.pacts.get(userId) || []).find((p) => p.id === params.pactId);
    if (!pact) return { ok: false, error: "pact not found" };
    if (pact.status === "fired") return { ok: false, error: "pact already fired" };
    const st = pactStatus(pact);
    if (st === "revoked") return { ok: false, error: "cannot fire a revoked pact" };
    if (st === "expired") return { ok: false, error: "cannot fire an expired pact" };
    if (pactNow() < pact.armsAt) return { ok: false, error: "payout cannot fire within 24h of write" };

    const eligible = pact.beneficiaries.filter((b) => !pact.requireHandshake || b.accepted);
    if (!eligible.length) {
      return { ok: false, error: "no beneficiary has accepted the handshake" };
    }
    const eligibleShare = eligible.reduce((a, b) => a + b.sharePct, 0) || 1;
    let acc = 0;
    const splits = eligible.map((b, i) => {
      const sparks = i === eligible.length - 1
        ? pact.payoutSparks - acc
        : Math.round((b.sharePct / eligibleShare) * pact.payoutSparks);
      acc += sparks;
      return { userId: b.userId, sharePct: b.sharePct, sparks };
    });
    const payout = {
      id: pactId(),
      pactId: pact.id,
      cause: pactStr(params.cause, 80) || "fell in Concordia",
      firedAt: pactNow(),
      totalSparks: pact.payoutSparks,
      splits,
    };
    pact.status = "fired";
    pact.firedAt = payout.firedAt;
    pactBucket(s.payouts, userId).push(payout);
    saveInsState();
    return { ok: true, result: { payout } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "pact-payout-history", (ctx, _a, _params = {}) => {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    // Payouts from pacts the user wrote.
    const paidOut = (s.payouts.get(userId) || []).slice().reverse();
    // Payouts the user received a split from.
    const received = [];
    for (const [insured, arr] of s.payouts) {
      for (const po of arr) {
        const split = po.splits.find((sp) => sp.userId === userId);
        if (split) received.push({ ...po, insuredUserId: insured, mySparks: split.sparks, mySharePct: split.sharePct });
      }
    }
    return {
      ok: true,
      result: {
        paidOut,
        received: received.slice().reverse(),
        totalPaidOutSparks: paidOut.reduce((a, p) => a + p.totalSparks, 0),
        totalReceivedSparks: received.reduce((a, p) => a + p.mySparks, 0),
      },
    };
  });

  // ── #6 Expiry / fire / premium-due notifications ────────────────────
  registerLensAction("insurance", "pact-notifications", (ctx, _a, params = {}) => {
  try {
    const s = getPactState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pactUid(ctx);
    const badNum = badNumericField(params, ["windowDays"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const windowDays = Math.max(1, pactInt(params.windowDays, 7));
    const now = pactNow();
    const horizon = now + windowDays * PACT_DAY;
    const notes = [];

    const written = s.pacts.get(userId) || [];
    for (const p of written) {
      const st = pactStatus(p);
      if (st === "active" && p.expiresAt <= horizon) {
        notes.push({
          kind: "expiring", pactId: p.id, severity: p.expiresAt - now < PACT_DAY ? "high" : "medium",
          at: p.expiresAt, autoRenew: p.autoRenew,
          message: `Pact ${p.id} ${p.autoRenew ? "will auto-renew" : "expires"} ${new Date(p.expiresAt * 1000).toLocaleDateString()}`,
        });
      }
      for (const b of p.beneficiaries || []) {
        if (b.respondedAt && b.accepted === false) {
          notes.push({
            kind: "beneficiary_declined", pactId: p.id, severity: "medium", at: b.respondedAt,
            message: `A beneficiary declined pact ${p.id}.`,
          });
        }
      }
      if (st === "active" && p.premiumFrequency !== "upfront" && p.nextPremiumDueAt != null && p.nextPremiumDueAt < horizon) {
        notes.push({
          kind: "premium_due", pactId: p.id,
          severity: p.nextPremiumDueAt < now ? "high" : "medium",
          at: p.nextPremiumDueAt,
          message: `${p.premiumSparks} ⚡ ${p.premiumFrequency} premium ${p.nextPremiumDueAt < now ? "overdue" : "due"} on pact ${p.id}`,
        });
      }
      if (st === "active" && p.requireHandshake && p.beneficiaries.some((b) => !b.accepted)) {
        const pending = p.beneficiaries.filter((b) => !b.accepted).length;
        notes.push({
          kind: "handshake_pending", pactId: p.id, severity: "low", at: p.writtenAt,
          message: `${pending} beneficiar${pending === 1 ? "y" : "ies"} have not yet accepted pact ${p.id}`,
        });
      }
    }
    // Pacts where the caller is a beneficiary and has not responded.
    for (const [insured, arr] of s.pacts) {
      if (insured === userId) continue;
      for (const p of arr) {
        if (pactStatus(p) !== "active") continue;
        const mine = p.beneficiaries.find((b) => b.userId === userId);
        if (mine && !mine.accepted && mine.respondedAt == null) {
          notes.push({
            kind: "handshake_request", pactId: p.id, severity: "medium", at: p.writtenAt,
            message: `${insured} named you beneficiary of a ${p.payoutSparks} ⚡ pact — accept or decline`,
          });
        }
      }
    }
    // Payouts that fired in the window.
    for (const [insured, arr] of s.payouts) {
      for (const po of arr) {
        if (po.firedAt < now - windowDays * PACT_DAY) continue;
        if (insured === userId) {
          notes.push({ kind: "fired", pactId: po.pactId, severity: "high", at: po.firedAt,
            message: `Pact ${po.pactId} fired — ${po.totalSparks} ⚡ paid out` });
        }
        const split = po.splits.find((sp) => sp.userId === userId);
        if (split && insured !== userId) {
          notes.push({ kind: "payout_received", pactId: po.pactId, severity: "high", at: po.firedAt,
            message: `You inherited ${split.sparks} ⚡ from ${insured}` });
        }
      }
    }
    notes.sort((a, b) => b.at - a.at);
    return {
      ok: true,
      result: {
        notifications: notes,
        count: notes.length,
        unreadHigh: notes.filter((n) => n.severity === "high").length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ════════════════════════════════════════════════════════════════════
  // Feature-parity backlog — Applied Epic / EZLynx agency-management
  // gaps. All STATE-backed per ctx.userId; no synthetic data — every
  // value is real user input or computed from real input/platform state.
  // ════════════════════════════════════════════════════════════════════

  function getAmsState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.insAms) STATE.insAms = {};
    const s = STATE.insAms;
    for (const k of [
      "carriers", "renewalPipeline", "fnol", "statements",
      "certificates", "envelopes",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }

  // ── #1 Carrier rating / quote bridge ────────────────────────────────
  // The user maintains their OWN carrier roster + appointment terms.
  // Comparative rating against a carrier roster is a real computation;
  // it requires NO external API because the inputs are the user's own
  // appointed carriers and the prospect risk profile they enter.
  registerLensAction("insurance", "carrier-add", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = insClean(params.name, 120);
    if (!name) return { ok: false, error: "carrier name required" };
    const carrier = {
      id: insId("car"), name,
      amBestRating: insClean(params.amBestRating, 8) || null,
      naicNumber: insClean(params.naicNumber, 20) || null,
      appointed: params.appointed !== false,
      lines: Array.isArray(params.lines)
        ? params.lines.map((l) => insClean(l, 30).toLowerCase()).filter(Boolean).slice(0, 12)
        : [],
      baseCommissionPct: Math.max(0, Math.min(100, insNum(params.baseCommissionPct))),
      // user-provided relative rate index for their book (1.0 = market avg)
      rateIndex: params.rateIndex != null ? Math.max(0.1, insNum(params.rateIndex, 1)) : 1,
      claimsServiceScore: Math.max(0, Math.min(10, insNum(params.claimsServiceScore))),
      createdAt: insNow(),
    };
    if (!pushCapped(s.carriers, insAid(ctx), carrier)) return { ok: false, error: "carrier_cap" };
    saveInsState();
    return { ok: true, result: { carrier } };
  });

  registerLensAction("insurance", "carrier-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { carriers: s.carriers.get(insAid(ctx)) || [] } };
  });

  registerLensAction("insurance", "carrier-delete", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.carriers.get(insAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "carrier not found" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Comparative rate run: scores each appointed carrier that writes the
  // requested line against the prospect's own base premium estimate.
  registerLensAction("insurance", "carrier-rate", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const line = insClean(params.line, 30).toLowerCase();
    if (!line) return { ok: false, error: "line required (auto, home, life…)" };
    const badNum = badNumericField(params, ["basePremium", "riskFactor"]);
    if (badNum) return { ok: false, error: `invalid_${badNum}` };
    const basePremium = Math.max(0, insNum(params.basePremium));
    if (basePremium <= 0) return { ok: false, error: "basePremium must be > 0 — your underwriting estimate" };
    const riskFactor = Math.max(0.5, Math.min(3, insNum(params.riskFactor, 1)));
    const carriers = (s.carriers.get(insAid(ctx)) || [])
      .filter((c) => c.appointed && (c.lines.length === 0 || c.lines.includes(line)));
    if (!carriers.length) {
      return {
        ok: false,
        error: "No appointed carrier writes this line. Add carriers with carrier-add first.",
      };
    }
    const rows = carriers.map((c) => {
      const annualPremium = Math.round(basePremium * (c.rateIndex || 1) * riskFactor * 100) / 100;
      const commission = Math.round(annualPremium * ((c.baseCommissionPct || 0) / 100) * 100) / 100;
      // composite fit: price weight 0.6, service 0.25, rating present 0.15
      const priceScore = 100 - Math.min(100, ((c.rateIndex || 1) - 0.6) * 120);
      const serviceScore = (c.claimsServiceScore || 0) * 10;
      const ratingScore = c.amBestRating ? 100 : 50;
      const fitScore = Math.round(
        Math.max(0, priceScore) * 0.6 + serviceScore * 0.25 + ratingScore * 0.15,
      );
      return {
        carrierId: c.id, carrier: c.name, amBestRating: c.amBestRating,
        annualPremium, commission,
        commissionPct: c.baseCommissionPct || 0,
        claimsServiceScore: c.claimsServiceScore || 0,
        fitScore,
      };
    }).sort((a, b) => a.annualPremium - b.annualPremium);
    const cheapest = rows[0]?.annualPremium || 0;
    const dearest = rows[rows.length - 1]?.annualPremium || 0;
    const bestFit = [...rows].sort((a, b) => b.fitScore - a.fitScore)[0] || null;
    return {
      ok: true,
      result: {
        line, basePremium, riskFactor,
        quotes: rows,
        cheapest, spread: Math.round((dearest - cheapest) * 100) / 100,
        bestPrice: rows[0] || null,
        bestFit,
        carrierCount: rows.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── #2 Policy renewal automation ────────────────────────────────────
  // Builds a renewal pipeline from the user's real policies, generating
  // a renewal-quote shell + reminder schedule per upcoming expiry.
  registerLensAction("insurance", "renewal-pipeline-build", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const horizonDays = Math.max(1, Math.min(365, insNum(params.horizonDays, 90)));
    const horizon = Date.now() + horizonDays * INS_DAY;
    const policies = (ins.policies.get(userId) || []).filter((p) => derivePolicyStatus(p) === "active");
    const pipeline = [];
    for (const p of policies) {
      if (!p.renewalDate) continue;
      const t = new Date(p.renewalDate + "T00:00:00Z").getTime();
      if (isNaN(t) || t > horizon) continue;
      const daysUntil = Math.floor((t - Date.now()) / INS_DAY);
      // proposed renewal premium: carry the current premium; rate change
      // is applied only when the user supplies one (no fabricated uplift).
      const ratePct = insNum(params.defaultRateChangePct, 0);
      const proposedPremium = Math.round(p.annualPremium * (1 + ratePct / 100) * 100) / 100;
      pipeline.push({
        id: insId("rnw"),
        policyId: p.id, carrier: p.carrier, kind: p.kind,
        policyNumber: p.policyNumber,
        currentPremium: p.annualPremium,
        proposedPremium,
        rateChangePct: ratePct,
        renewalDate: p.renewalDate,
        daysUntil,
        stage: daysUntil < 0 ? "lapsed" : "to_quote",
        remarketing: false,
        reminders: [
          { at: insDay(new Date(t - 45 * INS_DAY).toISOString()), label: "Begin renewal review" },
          { at: insDay(new Date(t - 21 * INS_DAY).toISOString()), label: "Send renewal proposal" },
          { at: insDay(new Date(t - 7 * INS_DAY).toISOString()), label: "Confirm renewal / bind" },
        ],
        createdAt: insNow(),
      });
    }
    if (pipeline.length > AMS_LIST_CAP) {
      pipeline.sort((a, b) => a.daysUntil - b.daysUntil);
      pipeline.length = AMS_LIST_CAP;
    }
    s.renewalPipeline.set(userId, pipeline);
    saveInsState();
    return {
      ok: true,
      result: {
        pipeline: pipeline.sort((a, b) => a.daysUntil - b.daysUntil),
        count: pipeline.length,
        premiumAtRisk: Math.round(pipeline.reduce((a, r) => a + r.currentPremium, 0) * 100) / 100,
        lapsed: pipeline.filter((r) => r.stage === "lapsed").length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "renewal-pipeline-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // FIX-insurance-002: daysUntil/stage were frozen at build time, so a
    // row built 1 day out still read "renews in 1d" after its date had
    // passed. Recompute both at read with the build's own formula; a
    // past-due row that was never bound reads lapsed.
    const stored = s.renewalPipeline.get(insAid(ctx)) || [];
    let dirty = false;
    for (const r of stored) {
      const t = new Date(r.renewalDate + "T00:00:00Z").getTime();
      if (Number.isNaN(t)) continue;
      const daysUntil = Math.floor((t - Date.now()) / INS_DAY);
      if (daysUntil !== r.daysUntil) { r.daysUntil = daysUntil; dirty = true; }
      if (daysUntil < 0 && r.stage !== "bound" && r.stage !== "lapsed") { r.stage = "lapsed"; dirty = true; }
    }
    if (dirty) saveInsState();
    const pipeline = stored
      .slice().sort((a, b) => a.daysUntil - b.daysUntil);
    const byStage = {};
    for (const r of pipeline) byStage[r.stage] = (byStage[r.stage] || 0) + 1;
    return { ok: true, result: { pipeline, count: pipeline.length, byStage } };
  });

  registerLensAction("insurance", "renewal-advance", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.renewalPipeline.get(insAid(ctx)) || [];
    const item = arr.find((r) => r.id === params.id);
    if (!item) return { ok: false, error: "renewal item not found" };
    const stages = ["to_quote", "quoted", "proposed", "bound", "lapsed"];
    if (params.stage != null && stages.includes(params.stage)) {
      item.stage = params.stage;
    } else {
      const i = stages.indexOf(item.stage);
      item.stage = stages[Math.min(i + 1, 3)];
    }
    if (params.proposedPremium != null) {
      item.proposedPremium = Math.max(0, insNum(params.proposedPremium));
      item.rateChangePct = item.currentPremium > 0
        ? Math.round(((item.proposedPremium - item.currentPremium) / item.currentPremium) * 1000) / 10
        : 0;
    }
    if (params.remarketing != null) item.remarketing = params.remarketing === true;
    saveInsState();
    return { ok: true, result: { renewal: item } };
  });

  // ── #3 Claims FNOL intake + adjuster routing ────────────────────────
  registerLensAction("insurance", "fnol-intake", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const description = insClean(params.description, 600);
    if (!description) return { ok: false, error: "loss description required" };
    const lossType = insClean(params.lossType, 40).toLowerCase() || "other";
    const policy = params.policyId ? findPolicy(ins, userId, params.policyId) : null;
    const estLoss = Math.max(0, insNum(params.estimatedLoss));
    // Severity tier drives routing: catastrophic / large / standard / fast-track.
    const injuries = params.injuries === true;
    let severity = "standard";
    if (injuries || estLoss >= 100000) severity = "catastrophic";
    else if (estLoss >= 25000) severity = "large_loss";
    else if (estLoss > 0 && estLoss < 2500) severity = "fast_track";
    const queue = { catastrophic: "major_loss_unit", large_loss: "complex_claims",
      fast_track: "express_claims", standard: "general_claims" }[severity];
    // Adjuster assignment routes to a user-defined adjuster list if given.
    const pool = Array.isArray(params.adjusters)
      ? params.adjusters.map((x) => insClean(x, 80)).filter(Boolean) : [];
    const fnolList = ins.claims.get(userId) || [];
    const assigned = pool.length ? pool[fnolList.length % pool.length] : null;
    const fnol = {
      id: insId("fnol"),
      policyId: policy ? policy.id : (params.policyId ? String(params.policyId) : null),
      carrier: policy ? policy.carrier : insClean(params.carrier, 120) || null,
      description, lossType,
      lossDate: insDay(params.lossDate) || insDay(insNow()),
      reportedAt: insNow(),
      location: insClean(params.location, 200) || null,
      injuries,
      estimatedLoss: estLoss,
      severity, routedTo: queue,
      assignedAdjuster: assigned,
      reservesSet: 0,
      sla: { contactByHours: severity === "catastrophic" ? 4 : severity === "fast_track" ? 48 : 24 },
      status: "open",
      timeline: [{ at: insNow(), event: "FNOL received", actor: "intake" }],
    };
    if (assigned) fnol.timeline.push({ at: insNow(), event: `Routed to ${assigned} (${queue})`, actor: "router" });
    if (!pushCapped(s.fnol, userId, fnol)) return { ok: false, error: "fnol_cap" };
    // FIX-insurance-002: an FNOL *is* a claim, but intake wrote only to
    // the AMS store — the book (claim-list, client history, overview
    // counts) never saw it, so the two surfaces disagreed on the claim
    // count. File the linked claim in the book as well; fnol-list keeps
    // reading the AMS store, so nothing double-counts there.
    if (!ins.claims.has(userId)) ins.claims.set(userId, []);
    const bookClaim = {
      id: insId("clm"),
      policyId: fnol.policyId || "",
      policyNumber: policy ? policy.policyNumber : null,
      carrier: fnol.carrier,
      description,
      kind: "other",
      incidentDate: fnol.lossDate,
      submittedDate: insDay(insNow()),
      status: "submitted",
      claimAmount: estLoss,
      documents: 0,
      clientId: policy ? (policy.clientId ?? null) : null,
      claimantName: policy ? (policy.insuredName ?? null) : null,
      fnolId: fnol.id,
      source: "fnol",
    };
    ins.claims.get(userId).push(bookClaim);
    fnol.claimId = bookClaim.id;
    saveInsState();
    return { ok: true, result: { fnol } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "fnol-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const fnol = (s.fnol.get(insAid(ctx)) || []).slice().reverse();
    const byQueue = {};
    for (const f of fnol) byQueue[f.routedTo] = (byQueue[f.routedTo] || 0) + 1;
    return {
      ok: true,
      result: {
        fnol, count: fnol.length, byQueue,
        open: fnol.filter((f) => f.status === "open").length,
        totalReserves: Math.round(fnol.reduce((a, f) => a + insNum(f.reservesSet), 0) * 100) / 100,
      },
    };
  });

  registerLensAction("insurance", "fnol-update", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const fnol = (s.fnol.get(insAid(ctx)) || []).find((f) => f.id === params.id);
    if (!fnol) return { ok: false, error: "FNOL not found" };
    if (params.assignedAdjuster != null) {
      fnol.assignedAdjuster = insClean(params.assignedAdjuster, 80) || null;
      fnol.timeline.push({ at: insNow(), event: `Adjuster set: ${fnol.assignedAdjuster}`, actor: "router" });
    }
    if (params.reservesSet != null) {
      fnol.reservesSet = Math.max(0, insNum(params.reservesSet));
      fnol.timeline.push({ at: insNow(), event: `Reserves set to ${fnol.reservesSet}`, actor: "adjuster" });
    }
    if (params.status != null && ["open", "investigating", "estimating", "settled", "closed", "denied"].includes(params.status)) {
      fnol.status = params.status;
      fnol.timeline.push({ at: insNow(), event: `Status → ${params.status}`, actor: "adjuster" });
    }
    if (fnol.timeline.length > FNOL_TIMELINE_CAP) {
      fnol.timeline.splice(0, fnol.timeline.length - FNOL_TIMELINE_CAP);
    }
    saveInsState();
    return { ok: true, result: { fnol } };
  });

  // FIX-insurance-004: FNOL intakes gain a delete.
  registerLensAction("insurance", "fnol-delete", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.fnol.get(insAid(ctx)) || [];
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0) return { ok: false, error: "fnol not found" };
    const [fnol] = arr.splice(i, 1);
    // FIX-insurance-004: an FNOL intake files a linked book claim
    // (fnol.claimId), so deleting the FNOL must delete that claim too —
    // otherwise the claim survives as an orphan, still counted and listed
    // with its fnolId pointing at a deleted FNOL.
    let deletedClaim = null;
    const ins = getInsState();
    if (ins && fnol?.claimId) {
      const claims = ins.claims.get(insAid(ctx)) || [];
      const ci = claims.findIndex((c) => c.id === fnol.claimId);
      if (ci >= 0) {
        claims.splice(ci, 1);
        ins.documents.delete(fnol.claimId);
        deletedClaim = fnol.claimId;
      }
    }
    saveInsState();
    return { ok: true, result: { deleted: params.id, deletedClaim } };
  });

  // ── #4 Commission reconciliation against carrier statements ─────────
  registerLensAction("insurance", "statement-import", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const carrier = insClean(params.carrier, 120);
    if (!carrier) return { ok: false, error: "carrier required" };
    const lines = Array.isArray(params.lines) ? params.lines : [];
    if (!lines.length) return { ok: false, error: "statement lines required" };
    if (lines.length > STATEMENT_LINE_CAP) return { ok: false, error: "statement_line_cap" };
    const norm = lines.map((l) => ({
      policyNumber: insClean(l.policyNumber, 60),
      premium: Math.max(0, insNum(l.premium)),
      commission: Math.max(0, insNum(l.commission)),
    })).filter((l) => l.policyNumber);
    const statement = {
      id: insId("stmt"), carrier,
      period: insClean(params.period, 30) || insDay(insNow()).slice(0, 7),
      lines: norm,
      statedTotal: Math.round(norm.reduce((a, l) => a + l.commission, 0) * 100) / 100,
      importedAt: insNow(),
      reconciled: false,
    };
    if (!pushCapped(s.statements, insAid(ctx), statement)) return { ok: false, error: "statement_cap" };
    saveInsState();
    return { ok: true, result: { statement } };
  });

  // FIX-insurance-004: imported commission statements gain a delete.
  registerLensAction("insurance", "statement-delete", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.statements.get(insAid(ctx)) || [];
    const i = arr.findIndex((st) => st.id === params.id);
    if (i < 0) return { ok: false, error: "statement not found" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("insurance", "statement-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return {
      ok: true,
      result: { statements: (s.statements.get(insAid(ctx)) || []).slice().reverse() },
    };
  });

  // Reconcile a statement against the user's expected commission, computed
  // from their real policies (annualPremium × policy-level commission rate
  // supplied per policy or via params.expectedRatePct).
  registerLensAction("insurance", "statement-reconcile", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const statement = (s.statements.get(userId) || []).find((st) => st.id === params.statementId);
    if (!statement) return { ok: false, error: "statement not found" };
    const ratePct = Math.max(0, Math.min(100, insNum(params.expectedRatePct, 0)));
    const policies = ins.policies.get(userId) || [];
    const polByNumber = new Map(policies.map((p) => [p.policyNumber, p]));
    const matchedRows = [], unmatchedRows = [], discrepancyRows = [];
    let statedTotal = 0, expectedTotal = 0;
    for (const line of statement.lines) {
      const pol = polByNumber.get(line.policyNumber);
      if (!pol) {
        unmatchedRows.push({ ...line, reason: "no_policy_on_file" });
        continue;
      }
      // statedTotal/expectedTotal compare only matched lines — an unmatched
      // line has no expected counterpart so it would skew the net variance.
      statedTotal += line.commission;
      const expected = Math.round(
        (pol.annualPremium || line.premium) * (ratePct / 100) * 100,
      ) / 100;
      expectedTotal += expected;
      const variance = Math.round((line.commission - expected) * 100) / 100;
      const row = {
        policyNumber: line.policyNumber, carrier: statement.carrier,
        statedCommission: line.commission, expectedCommission: expected, variance,
      };
      matchedRows.push(row);
      if (Math.abs(variance) >= 0.01) discrepancyRows.push(row);
    }
    const summary = {
      ratePct,
      matched: matchedRows.length,
      unmatched: unmatchedRows.length,
      discrepancies: discrepancyRows.length,
      statedTotal: Math.round(statedTotal * 100) / 100,
      expectedTotal: Math.round(expectedTotal * 100) / 100,
      netVariance: Math.round((statedTotal - expectedTotal) * 100) / 100,
    };
    statement.reconciled = true;
    statement.reconciledAt = insNow();
    statement.reconciliation = summary;
    saveInsState();
    return {
      ok: true,
      result: {
        statementId: statement.id,
        ...summary,
        matchedRows, unmatchedRows, discrepancyRows,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── #5 Certificate of insurance / ACORD form export ─────────────────
  registerLensAction("insurance", "certificate-issue", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const policy = findPolicy(ins, userId, params.policyId);
    if (!policy) return { ok: false, error: "policy not found" };
    // Optional clientId resolution (persisted Client/CRM entity) — when
    // supplied, defaults certificateHolder/insuredName from the saved
    // client ONLY where the caller didn't already supply that specific
    // field explicitly. Omitting clientId preserves the original
    // certificateHolder-required / insuredName-optional behavior
    // byte-for-byte.
    const ref = resolveClientRef(ins, userId, params);
    if (ref.error) return { ok: false, error: ref.error };
    const holder = insClean(params.certificateHolder, 200) || (ref.client ? ref.client.name : "");
    if (!holder) return { ok: false, error: "certificateHolder required" };
    const form = ["ACORD_25", "ACORD_27", "ACORD_28"].includes(params.formType)
      ? params.formType : "ACORD_25";
    const cert = {
      id: insId("coi"),
      formType: form,
      policyId: policy.id, policyNumber: policy.policyNumber,
      carrier: policy.carrier, lineOfBusiness: policy.kind,
      insured: insClean(params.insuredName, 200) || (ref.client ? ref.client.name : null),
      certificateHolder: holder,
      clientId: ref.clientId,
      description: insClean(params.description, 400) || null,
      coverages: {
        effectiveDate: policy.effectiveDate,
        expiryDate: policy.renewalDate,
        eachOccurrence: policy.liabilityLimit ?? null,
        deductible: policy.deductible ?? null,
      },
      additionalInsured: params.additionalInsured === true,
      issuedAt: insNow(),
      revoked: false,
    };
    if (!pushCapped(s.certificates, userId, cert)) return { ok: false, error: "certificate_cap" };
    saveInsState();
    return { ok: true, result: { certificate: cert } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "certificate-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return {
      ok: true,
      result: { certificates: (s.certificates.get(insAid(ctx)) || []).slice().reverse() },
    };
  });

  // Render an ACORD-shaped plain-text form from a real certificate record.
  registerLensAction("insurance", "certificate-export", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cert = (s.certificates.get(insAid(ctx)) || []).find((c) => c.id === params.id);
    if (!cert) return { ok: false, error: "certificate not found" };
    const L = [];
    L.push(`${cert.formType.replace("_", " ")} — CERTIFICATE OF LIABILITY INSURANCE`);
    L.push(`Issued: ${cert.issuedAt}`);
    L.push("");
    L.push(`INSURED: ${cert.insured || "(not specified)"}`);
    L.push(`CARRIER: ${cert.carrier}`);
    L.push(`POLICY NUMBER: ${cert.policyNumber}`);
    L.push(`LINE OF BUSINESS: ${cert.lineOfBusiness}`);
    L.push(`POLICY EFFECTIVE: ${cert.coverages.effectiveDate}  EXPIRES: ${cert.coverages.expiryDate}`);
    if (cert.coverages.eachOccurrence != null) L.push(`EACH OCCURRENCE LIMIT: ${cert.coverages.eachOccurrence}`);
    if (cert.coverages.deductible != null) L.push(`DEDUCTIBLE: ${cert.coverages.deductible}`);
    L.push("");
    L.push(`CERTIFICATE HOLDER: ${cert.certificateHolder}`);
    if (cert.additionalInsured) L.push("CERTIFICATE HOLDER IS NAMED AS ADDITIONAL INSURED.");
    if (cert.description) L.push(`DESCRIPTION OF OPERATIONS: ${cert.description}`);
    L.push("");
    L.push("Should the above-described policy be cancelled before the expiration date,");
    L.push("notice will be delivered in accordance with the policy provisions.");
    return {
      ok: true,
      result: {
        certificateId: cert.id, formType: cert.formType,
        text: L.join("\n"),
        filename: `${cert.formType}_${cert.policyNumber}.txt`,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "certificate-revoke", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cert = (s.certificates.get(insAid(ctx)) || []).find((c) => c.id === params.id);
    if (!cert) return { ok: false, error: "certificate not found" };
    cert.revoked = true;
    cert.revokedAt = insNow();
    saveInsState();
    return { ok: true, result: { certificateId: cert.id, revoked: true } };
  });

  registerLensAction("insurance", "certificate-delete", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.certificates.get(insAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "certificate not found" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── #6 Producer / book-of-business performance leaderboard ──────────
  registerLensAction("insurance", "book-of-business", (ctx, _a, _params = {}) => {
  try {
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const policies = ins.policies.get(userId) || [];
    const claims = ins.claims.get(userId) || [];
    const active = policies.filter((p) => derivePolicyStatus(p) === "active");
    const writtenPremium = Math.round(active.reduce((a, p) => a + insNum(p.annualPremium), 0) * 100) / 100;
    const byKind = {};
    for (const p of active) {
      if (!byKind[p.kind]) byKind[p.kind] = { count: 0, premium: 0 };
      byKind[p.kind].count++;
      byKind[p.kind].premium += insNum(p.annualPremium);
    }
    const lines = Object.entries(byKind).map(([kind, v]) => ({
      kind, policies: v.count,
      premium: Math.round(v.premium * 100) / 100,
      sharePct: writtenPremium > 0 ? Math.round((v.premium / writtenPremium) * 1000) / 10 : 0,
    })).sort((a, b) => b.premium - a.premium);
    const paidClaims = claims.filter((c) => ["paid", "closed"].includes(c.status));
    const incurred = paidClaims.reduce((a, c) => a + (c.payoutAmount == null ? 0 : insNum(c.payoutAmount)), 0);
    return {
      ok: true,
      result: {
        totalPolicies: policies.length,
        activePolicies: active.length,
        writtenPremium,
        avgPremium: active.length ? Math.round((writtenPremium / active.length) * 100) / 100 : 0,
        lossRatio: writtenPremium > 0 ? Math.round((incurred / writtenPremium) * 1000) / 10 : 0,
        retentionRate: policies.length
          ? Math.round((active.length / policies.length) * 1000) / 10 : 0,
        lineMix: lines,
        topLine: lines[0] || null,
        openClaims: claims.filter((c) => !["paid", "closed", "denied"].includes(c.status)).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Producer leaderboard: ranks the user's own carriers by premium placed
  // and commission earned — a real book metric, no fabricated peers.
  registerLensAction("insurance", "producer-leaderboard", (ctx, _a, params = {}) => {
  try {
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const dim = ["carrier", "kind"].includes(params.dimension) ? params.dimension : "carrier";
    const policies = (ins.policies.get(userId) || []).filter((p) => derivePolicyStatus(p) === "active");
    const ratePct = Math.max(0, Math.min(100, insNum(params.commissionRatePct, 0)));
    const groups = {};
    for (const p of policies) {
      const key = dim === "carrier" ? p.carrier : p.kind;
      if (!groups[key]) groups[key] = { name: key, policies: 0, premium: 0 };
      groups[key].policies++;
      groups[key].premium += insNum(p.annualPremium);
    }
    const rows = Object.values(groups).map((g) => ({
      name: g.name, policies: g.policies,
      premium: Math.round(g.premium * 100) / 100,
      estCommission: Math.round(g.premium * (ratePct / 100) * 100) / 100,
    })).sort((a, b) => b.premium - a.premium)
      .map((r, i) => ({ rank: i + 1, ...r }));
    return {
      ok: true,
      result: {
        dimension: dim, leaderboard: rows,
        totalPremium: Math.round(rows.reduce((a, r) => a + r.premium, 0) * 100) / 100,
        totalEstCommission: Math.round(rows.reduce((a, r) => a + r.estCommission, 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── #7 Document e-signature + binder issuance ───────────────────────
  registerLensAction("insurance", "esign-create", (ctx, _a, params = {}) => {
  try {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ins = getInsState(); if (!ins) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const title = insClean(params.title, 160);
    if (!title) return { ok: false, error: "document title required" };
    const signers = (Array.isArray(params.signers) ? params.signers : [])
      .map((sg) => ({
        name: insClean(sg.name, 120),
        email: insClean(sg.email, 160) || null,
        role: insClean(sg.role, 40).toLowerCase() || "signer",
        // FIX-insurance-011: each signer gets a one-time signing token —
        // the signer-owned link. The displayed name is not authentication:
        // the creator's session used to complete signing for another signer
        // by typing the name shown on the envelope. The token is returned
        // only in the create response (the creator shares it with the
        // signer out of band); esign-list never returns it, and esign-sign
        // refuses without it.
        signToken: insId("sgn"),
        signed: false, signedAt: null,
      }))
      .filter((sg) => sg.name);
    if (!signers.length) return { ok: false, error: "at least one signer required" };
    const policy = params.policyId ? findPolicy(ins, userId, params.policyId) : null;
    const envelope = {
      id: insId("env"),
      title,
      docType: insClean(params.docType, 40).toLowerCase() || "application",
      policyId: policy ? policy.id : null,
      signers,
      // Signers are not emailed by Concord; they sign in this workspace.
      status: "awaiting_signatures",
      delivered: false,
      binderIssued: false,
      createdAt: insNow(),
      audit: [{ at: insNow(), event: "Envelope created; awaiting signatures (signers are not emailed)" }],
    };
    if (!pushCapped(s.envelopes, userId, envelope)) return { ok: false, error: "envelope_cap" };
    saveInsState();
    return { ok: true, result: { envelope } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("insurance", "esign-list", (ctx, _a, _params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // FIX-insurance-011: signing tokens are never listed — a session that
    // did not capture them at creation cannot sign for a signer.
    const envelopes = (s.envelopes.get(insAid(ctx)) || []).slice().reverse().map((e) => ({
      ...e,
      signers: e.signers.map(({ signToken: _t, ...sg }) => sg),
    }));
    return {
      ok: true,
      result: { envelopes },
    };
  });

  registerLensAction("insurance", "esign-sign", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const env = (s.envelopes.get(insAid(ctx)) || []).find((e) => e.id === params.id);
    if (!env) return { ok: false, error: "envelope not found" };
    if (env.status === "voided") return { ok: false, error: "envelope is voided" };
    const signerName = insClean(params.signerName, 120);
    const signer = env.signers.find((sg) => sg.name === signerName);
    if (!signer) return { ok: false, error: "signer not found on envelope" };
    if (signer.signed) return { ok: false, error: "signer has already signed" };
    // FIX-insurance-011: the typed name is not authentication — signing
    // requires the signer's own token, shared with them at creation.
    // Without it the creator's session cannot sign for another signer.
    const token = String(params.token || "");
    if (!token) return { ok: false, error: "signing_token_required" };
    if (token !== signer.signToken) return { ok: false, error: "invalid_signing_token" };
    signer.signed = true;
    signer.signedAt = insNow();
    env.audit.push({ at: insNow(), event: `${signer.name} signed` });
    if (env.signers.every((sg) => sg.signed)) {
      env.status = "completed";
      env.completedAt = insNow();
      env.audit.push({ at: insNow(), event: "All parties signed — envelope completed" });
    }
    saveInsState();
    return {
      ok: true,
      result: {
        envelopeId: env.id, status: env.status,
        signedCount: env.signers.filter((sg) => sg.signed).length,
        totalSigners: env.signers.length,
      },
    };
  });

  // Void: cancel an in-flight envelope. The "voided" status is the
  // domain's own designed terminal state (esign-sign already refuses
  // to sign a voided envelope; binder-issue requires "completed", so
  // a voided envelope can never issue a binder). A COMPLETED envelope
  // is the fully-signed record — it can be neither voided nor deleted.
  registerLensAction("insurance", "esign-void", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const env = (s.envelopes.get(insAid(ctx)) || []).find((e) => e.id === params.id);
    if (!env) return { ok: false, error: "envelope not found" };
    if (env.status === "voided") return { ok: false, error: "envelope is already voided" };
    if (env.status === "completed") return { ok: false, error: "a completed envelope cannot be voided" };
    env.status = "voided";
    env.voidedAt = insNow();
    env.audit.push({ at: insNow(), event: "Envelope voided by owner" });
    saveInsState();
    return { ok: true, result: { envelopeId: env.id, status: env.status } };
  });

  // Delete: removes a VOIDED envelope (the dead-letter cleanup). Any
  // other status is refused — void first, and completed envelopes are
  // the signed record and are never deletable.
  registerLensAction("insurance", "esign-delete", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.envelopes.get(insAid(ctx)) || [];
    const i = arr.findIndex((e) => e.id === params.id);
    if (i < 0) return { ok: false, error: "envelope not found" };
    if (arr[i].status !== "voided") return { ok: false, error: "only a voided envelope can be deleted" };
    arr.splice(i, 1);
    saveInsState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Binder: a temporary proof of coverage. Issuable only once an
  // application envelope is fully signed.
  registerLensAction("insurance", "binder-issue", (ctx, _a, params = {}) => {
    const s = getAmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const env = (s.envelopes.get(insAid(ctx)) || []).find((e) => e.id === params.envelopeId);
    if (!env) return { ok: false, error: "envelope not found" };
    if (env.status !== "completed") {
      return { ok: false, error: "all signers must sign before a binder can issue" };
    }
    if (env.binderIssued) return { ok: false, error: "binder already issued" };
    const termDays = Math.max(1, Math.min(90, insNum(params.termDays, 30)));
    const binder = {
      id: insId("bnd"),
      envelopeId: env.id,
      carrier: insClean(params.carrier, 120) || null,
      coverageSummary: insClean(params.coverageSummary, 400) || env.title,
      effectiveDate: insDay(params.effectiveDate) || insDay(insNow()),
      expiryDate: insDay(new Date(Date.now() + termDays * INS_DAY).toISOString()),
      termDays,
      issuedAt: insNow(),
    };
    env.binderIssued = true;
    env.binder = binder;
    env.audit.push({ at: insNow(), event: `Binder issued — ${termDays}-day term` });
    saveInsState();
    return { ok: true, result: { binder } };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("insurance", "insurance-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getInsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = insAid(ctx);
    const policies = s.policies.get(userId) || [];
    const claims = s.claims.get(userId) || [];
    let totalPremium = 0;
    for (const p of policies) if (derivePolicyStatus(p) === "active" && p.annualPremium != null) totalPremium += insNum(p.annualPremium);
    const reminders = s.reminders.get(userId) || [];
    return {
      ok: true,
      result: {
        activePolicies: policies.filter((p) => derivePolicyStatus(p) === "active").length,
        totalPolicies: policies.length,
        openClaims: claims.filter((c) => !["paid", "closed", "denied"].includes(c.status)).length,
        annualPremium: Math.round(totalPremium * 100) / 100,
        renewalsDue: policies.filter((p) => ["overdue", "due_soon"].includes(dueState(p.renewalDate))).length,
        openReminders: reminders.filter((r) => !r.done).length,
        coveredAssetValue: Math.round((s.assets.get(userId) || []).reduce((a, x) => a + (x.value == null ? 0 : insNum(x.value)), 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // The Sealed Envelope (Death Insurance).
  registerEnvelopeActions(register);
  register("insurance", "record-line", (ctx, _a, p = {}) => ({ ok: true, result: { text: envelopeLine(ctx, String(p.action || ""), p.input || {}) } }));
};
