// server/domains/inheritance.js
//
// NEW DOMAIN FILE — estate-planning surface for the inheritance lens.
//
// The death-derivatives heir-slot market (inheritance.open_listing /
// claim_slot / list_open) is registered inline in server.js and DB-backed.
// This file adds the general estate-planning primitives the lens was
// missing (per docs/lens-specs/inheritance.md):
//   - Beneficiary designation builder (name heirs + split % + contingency)
//   - Will / directive document authoring with versioning
//   - Asset inventory
//   - Executor assignment + multi-party consent workflow
//   - Revoke / amend an already-locked heir slot
//   - Probate / resolution timeline view
//   - Heir notification + acceptance flow
//
// Persistent per-user data lives in globalThis._concordSTATE Maps keyed
// by userId. Handlers never throw — every path is wrapped in try/catch
// and returns { ok, result? , error? }.
//
// Track D (CURATION): `intestacy-lookup` below reads a small, authored,
// cited reference table of real state intestate-succession statutes
// (content/intestacy-reference.json via server/lib/intestacy-reference.js)
// — mirroring the healthcare.protocolMatch / content/healthcare-protocols.json
// pattern. See that lib file's header for the full honesty rationale.

import { getIntestacyForState, listIntestacyStateSummaries } from "../lib/intestacy-reference.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { lookupUserIdentity } from "../lib/user-identity.js";

// Executor contact masking + consent truth, shared by the legacy macros,
// the Estate Box and the export provider. "Confirmed in my record" is the
// owner's own note (boxStatus) — it is NOT the other person's consent.
// New consent is recorded only by respond_executor_consent from the
// invited executor themselves (actor == executorUserId; respondedAt set).
// Older box records that stored consentStatus "accepted" from owner
// assertion alone (boxStatus present, no respondedAt) read as no consent
// recorded. Named residual (AUDIT-2): a seeded legacy record with
// consentStatus "accepted", no respondedAt and no boxStatus still reads
// accepted — indistinguishable from real pre-box consent, so it stands
// as legacy truth; no current write path can manufacture it.
function maskContactValue(c) {
  const s = String(c ?? "").trim().slice(0, 200);
  if (!s) return null;
  if (s.includes("@")) { const [a, b] = s.split("@"); return `${a.slice(0, 1)}•••@${b}`; }
  const digits = s.replace(/\D/g, "");
  return digits.length >= 4 ? `•••${digits.slice(-2)}` : "•••";
}
function effectiveConsent(x) {
  if (!x) return null;
  if (x.respondedAt) return x.consentStatus || null;
  if (x.boxStatus) return null;
  return x.consentStatus || null;
}
function publicLegacyExecutor(x) {
  const { contact, ...rest } = x;
  return {
    ...rest,
    consentStatus: effectiveConsent(x),
    contactMasked: maskContactValue(contact),
    hasContact: !!String(contact ?? "").trim(),
  };
}

function inheritanceExportRows(ctx) {
  const userId = actorId(ctx);
  if (!userId) return [];
  const estate = globalThis._concordSTATE?.inheritanceEstates?.get(userId);
  if (!estate) return [];
  // Same basis as the Estate Box export: box documents/missing/wishes/
  // review count as data, and beneficiary/executor names, contacts and
  // wishes text are withheld.
  const has =
    (estate.beneficiaries || []).length
    || (estate.assets || []).length
    || (estate.wills || []).length
    || (estate.executors || []).length
    || (estate.locks || []).length
    || (estate.documents || []).length
    || (estate.missingSlots || []).length
    || (estate.wishes || []).length
    || estate.review?.date;
  if (!has) return [];
  return [{
    id: `estate_${userId}`,
    type: "estate",
    title: "Estate",
    createdAt: estate.createdAt || null,
    updatedAt: estate.updatedAt || null,
    data: {
      beneficiaries: (estate.beneficiaries || []).map((b) => ({ relationship: b.relationship, contingent: !!b.contingent, acceptanceStatus: b.acceptanceStatus || null })),
      assets: (estate.assets || []).map((a) => ({ label: a.label, category: a.category, location: a.location || "" })),
      wills: (estate.wills || []).map((w) => ({ version: w.version, title: w.title, kind: w.kind, status: w.status, authoredAt: w.authoredAt })),
      executors: (estate.executors || []).map((x) => ({ role: x.role, status: x.boxStatus || null, consentStatus: effectiveConsent(x) })),
      documents: (estate.documents || []).map((d) => ({ name: d.name, state: d.state, source: d.source, signedDate: d.signedDate || null, storageLocation: d.storageLocation || null })),
      missing: (estate.missingSlots || []).map((m) => ({ name: m.name })),
      wishes: {
        versions: (estate.wishes || []).map((w) => ({ version: w.version, title: w.title, status: w.status, recordedAt: w.recordedAt })),
        latestVersion: (estate.wishes || []).length ? estate.wishes[estate.wishes.length - 1].version : null,
      },
      review: estate.review?.date
        ? { date: estate.review.date, reminderStatus: estate.review.reminderStatus || "record-only" }
        : { date: null, reminderStatus: "none" },
    },
  }];
}

function estateState() {
  const g = globalThis;
  if (!g._concordSTATE) g._concordSTATE = {};
  const S = g._concordSTATE;
  if (!S.inheritanceEstates) S.inheritanceEstates = new Map();   // userId -> estate record
  if (!S.inheritanceNotices) S.inheritanceNotices = new Map();   // heirUserId -> notice[]
  return S;
}

function blankEstate(userId) {
  return {
    userId,
    beneficiaries: [],   // { id, name, relationship, sharePct, contingent, contingentOn }
    assets: [],          // { id, label, category, valueCc, location, notes }
    wills: [],           // { version, title, body, status, authoredAt }
    executors: [],       // { id, name, role, consentStatus, invitedAt, respondedAt }
    locks: [],           // { id, listingId, npcName, priceCc, status, lockedAt, amendedAt }
    documents: [], missingSlots: [], wishes: [], boxEvents: [],
    review: { date: null, calendarEventId: null, reminderStatus: "none" },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function getEstate(userId) {
  const S = estateState();
  let e = S.inheritanceEstates.get(userId);
  if (!e) {
    e = blankEstate(userId);
    S.inheritanceEstates.set(userId, e);
  }
  return e;
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// Fail-CLOSED money guard. Returns true when `v` is NOT a usable CC amount so
// the caller can reject BEFORE the value lands in a value column (asset value,
// escrow price). The old `Math.max(0, Number(v) || 0)` pattern was fail-OPEN:
// Number(Infinity)||0 === Infinity and Number(1e308) is a finite absurdity that
// `Math.max(0, …)` happily passes through into estate-value / escrow sums.
// MAX_CC bounds a single CC amount at 1e6 (one million) — the same ceiling the
// sibling economy lenses (bounties.create) reject above.
const MAX_CC = 1e6;
function badCc(v) {
  if (v === undefined || v === null) return false; // omitted → caller defaults to 0
  const n = Number(v);
  return !Number.isFinite(n) || n < 0 || n > MAX_CC;
}

function sharePctValue(v) {
  if (v === undefined || v === null || v === "") return { sharePct: 0 };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return { error: "Share must be a number from 0 to 100." };
  }
  return { sharePct: n };
}

function actorId(ctx) {
  return ctx?.actor?.userId || ctx?.userId || null;
}

const HEIR_USER_ID = /^[A-Za-z0-9_.:@+-]{1,80}$/;
function normalizeHeirUserId(raw, { required }) {
  const s = String(raw ?? "").trim();
  if (!s) return required ? { error: "missing_heir" } : { heirUserId: null };
  if (!HEIR_USER_ID.test(s)) {
    return {
      error: "invalid_heir_user_id",
      message: "Heir user ID can only use letters, numbers, and . _ : @ + - (up to 80 characters).",
    };
  }
  return { heirUserId: s };
}

function pushNotice(heirUserId, notice) {
  if (!heirUserId) return;
  const S = estateState();
  const arr = S.inheritanceNotices.get(heirUserId) || [];
  arr.unshift(notice);
  S.inheritanceNotices.set(heirUserId, arr.slice(0, 100));
}

import { saveAfterWrites } from "../lib/lens-save-on-write.js";
export default function registerInheritanceActions(registerLensAction) {
  // AUDIT-2: the provider row is the sanitized export basis (no names,
  // contacts, wishes/will bodies, shares or values). Opt out of the
  // generic collector's raw state leg so inheritanceEstates/
  // inheritanceNotices records never ride beside it in the same
  // download — the shell Export and the box export tell one truth.
  registerLensExportProvider("inheritance", inheritanceExportRows, { excludeStateLeg: true });
  registerLensAction = saveAfterWrites(registerLensAction); // persist STATE after a successful write (lib/lens-save-on-write.js)
  // ── Estate overview ───────────────────────────────────────────────
  registerLensAction("inheritance", "estate_overview", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const totalShare = e.beneficiaries.reduce((a, b) => a + (Number(b.sharePct) || 0), 0);
      const totalAssetValue = e.assets.reduce((a, x) => a + (Number(x.valueCc) || 0), 0);
      const activeWill = e.wills.find((w) => w.status === "active") || e.wills[e.wills.length - 1] || null;
      return {
        ok: true,
        result: {
          beneficiaryCount: e.beneficiaries.length,
          assetCount: e.assets.length,
          willCount: e.wills.length,
          executorCount: e.executors.length,
          lockCount: e.locks.length,
          totalSharePct: totalShare,
          shareBalanced: totalShare === 100,
          totalAssetValueCc: totalAssetValue,
          activeWillVersion: activeWill ? activeWill.version : null,
          executorsConsented: e.executors.filter((x) => effectiveConsent(x) === "accepted").length,
          updatedAt: e.updatedAt,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Beneficiary designation builder ───────────────────────────────
  registerLensAction("inheritance", "add_beneficiary", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const name = String(params.name || "").trim();
      if (!name) return { ok: false, error: "missing_name" };
      const share = sharePctValue(params.sharePct);
      if (share.error) return { ok: false, error: "invalid_input", field: "sharePct", message: share.error };
      const sharePct = share.sharePct;
      const heir = normalizeHeirUserId(params.heirUserId, { required: false });
      if (heir.error) return { ok: false, error: heir.error, message: heir.message };
      // FIX-inheritance-002: the format check alone accepted any
      // well-formed string as an heir — a designation for a user who
      // does not exist was stored and shown. When a user store is
      // reachable, the id must resolve to an account (the same
      // lookupUserIdentity standard philosophy uses); without a store
      // the existence leg cannot be judged and does not block.
      if (heir.heirUserId) {
        const db = ctx?.db || globalThis._concordSTATE?.db || null;
        if (db) {
          const ident = lookupUserIdentity(db, heir.heirUserId);
          if (!ident.username && !ident.displayName) {
            return { ok: false, error: "user_not_found", message: "No account found for that heir user ID — check the ID and try again." };
          }
        }
      }
      const e = getEstate(userId);
      const ben = {
        id: uid("ben"),
        name,
        relationship: String(params.relationship || "unspecified").trim(),
        sharePct,
        contingent: !!params.contingent,
        contingentOn: params.contingentOn ? String(params.contingentOn).trim() : null,
        heirUserId: heir.heirUserId,
        addedAt: Date.now(),
      };
      e.beneficiaries.push(ben);
      e.updatedAt = Date.now();
      return { ok: true, result: { beneficiary: ben, beneficiaries: e.beneficiaries } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "update_beneficiary", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const ben = e.beneficiaries.find((b) => b.id === params.beneficiaryId);
      if (!ben) return { ok: false, error: "beneficiary_not_found" };
      if (params.name !== undefined) ben.name = String(params.name).trim() || ben.name;
      if (params.relationship !== undefined) ben.relationship = String(params.relationship).trim();
      if (params.sharePct !== undefined) {
        const share = sharePctValue(params.sharePct);
        if (share.error) return { ok: false, error: "invalid_input", field: "sharePct", message: share.error };
        ben.sharePct = share.sharePct;
      }
      if (params.contingent !== undefined) ben.contingent = !!params.contingent;
      if (params.contingentOn !== undefined) ben.contingentOn = params.contingentOn ? String(params.contingentOn).trim() : null;
      e.updatedAt = Date.now();
      return { ok: true, result: { beneficiary: ben, beneficiaries: e.beneficiaries } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "remove_beneficiary", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const before = e.beneficiaries.length;
      e.beneficiaries = e.beneficiaries.filter((b) => b.id !== params.beneficiaryId);
      if (e.beneficiaries.length === before) return { ok: false, error: "beneficiary_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { beneficiaries: e.beneficiaries } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_beneficiaries", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const totalShare = e.beneficiaries.reduce((a, b) => a + (Number(b.sharePct) || 0), 0);
      return {
        ok: true,
        result: {
          beneficiaries: e.beneficiaries,
          totalSharePct: totalShare,
          balanced: totalShare === 100,
          remainderPct: Math.max(0, 100 - totalShare),
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Will / directive document authoring with versioning ───────────
  registerLensAction("inheritance", "author_will", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const body = String(params.body || "").trim();
      if (!body) return { ok: false, error: "missing_body" };
      const e = getEstate(userId);
      const version = e.wills.length + 1;
      // Prior active will becomes superseded.
      for (const w of e.wills) if (w.status === "active") w.status = "superseded";
      const will = {
        version,
        title: String(params.title || `Will v${version}`).trim(),
        body,
        kind: String(params.kind || "will").trim(),   // will | living_directive | power_of_attorney
        status: "active",
        authoredAt: Date.now(),
      };
      e.wills.push(will);
      e.updatedAt = Date.now();
      return { ok: true, result: { will, version, totalVersions: e.wills.length } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_will_versions", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      return {
        ok: true,
        result: {
          versions: e.wills.filter((w) => w.status !== "deleted").map((w) => ({ ...w, bodyPreview: w.body.slice(0, 160) })),
          activeVersion: (e.wills.find((w) => w.status === "active") || {}).version || null,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "get_will_version", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const will = e.wills.find((w) => w.version === Number(params.version));
      if (!will || will.status === "deleted") return { ok: false, error: "version_not_found" };
      return { ok: true, result: { will } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "restore_will_version", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const src = e.wills.find((w) => w.version === Number(params.version));
      if (!src || src.status === "deleted") return { ok: false, error: "version_not_found" };
      const version = e.wills.length + 1;
      for (const w of e.wills) if (w.status === "active") w.status = "superseded";
      const will = {
        version,
        title: `${src.title} (restored)`,
        body: src.body,
        kind: src.kind,
        status: "active",
        authoredAt: Date.now(),
        restoredFrom: src.version,
      };
      e.wills.push(will);
      e.updatedAt = Date.now();
      return { ok: true, result: { will } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // Delete a non-active will version. The ACTIVE version cannot be
  // deleted (author a new will first — deleting it would leave the
  // estate with a superseded will silently in force). Deleted versions
  // are tombstoned, not spliced: version numbers are assigned as
  // wills.length + 1, so removing a slot would let a later author_will
  // reuse a number that restore/get already handed out.
  registerLensAction("inheritance", "delete_will_version", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const will = e.wills.find((w) => w.version === Number(params.version));
      if (!will || will.status === "deleted") return { ok: false, error: "version_not_found" };
      if (will.status === "active") return { ok: false, error: "cannot_delete_active_version" };
      will.status = "deleted";
      will.deletedAt = Date.now();
      e.updatedAt = Date.now();
      return { ok: true, result: { deleted: will.version } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Asset inventory ───────────────────────────────────────────────
  registerLensAction("inheritance", "add_asset", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const label = String(params.label || "").trim();
      if (!label) return { ok: false, error: "missing_label" };
      if (badCc(params.valueCc)) return { ok: false, error: "invalid numeric field: valueCc" };
      const e = getEstate(userId);
      const asset = {
        id: uid("ast"),
        label,
        category: String(params.category || "other").trim(),   // property | recipe | currency | artifact | other
        valueCc: Math.max(0, Number(params.valueCc) || 0),
        location: String(params.location || "").trim(),
        notes: String(params.notes || "").trim(),
        assignedTo: params.assignedTo ? String(params.assignedTo) : null,
        addedAt: Date.now(),
      };
      e.assets.push(asset);
      e.updatedAt = Date.now();
      return { ok: true, result: { asset, assets: e.assets } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "remove_asset", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const before = e.assets.length;
      e.assets = e.assets.filter((a) => a.id !== params.assetId);
      if (e.assets.length === before) return { ok: false, error: "asset_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { assets: e.assets } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_assets", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const byCategory = {};
      for (const a of e.assets) {
        byCategory[a.category] = byCategory[a.category] || { count: 0, valueCc: 0 };
        byCategory[a.category].count += 1;
        byCategory[a.category].valueCc += Number(a.valueCc) || 0;
      }
      return {
        ok: true,
        result: {
          assets: e.assets,
          totalValueCc: e.assets.reduce((a, x) => a + (Number(x.valueCc) || 0), 0),
          byCategory,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Executor assignment + multi-party consent workflow ────────────
  registerLensAction("inheritance", "assign_executor", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const name = String(params.name || "").trim();
      if (!name) return { ok: false, error: "missing_name" };
      const e = getEstate(userId);
      const exec = {
        id: uid("exe"),
        name,
        role: String(params.role || "executor").trim(),   // executor | co_executor | trustee | witness
        executorUserId: params.executorUserId ? String(params.executorUserId) : null,
        consentStatus: "pending",   // pending | accepted | declined
        invitedAt: Date.now(),
        respondedAt: null,
      };
      e.executors.push(exec);
      e.updatedAt = Date.now();
      if (exec.executorUserId) {
        pushNotice(exec.executorUserId, {
          id: uid("ntc"),
          kind: "executor_invite",
          fromUserId: userId,
          executorId: exec.id,
          message: `You have been invited as ${exec.role} of an estate.`,
          status: "unread",
          createdAt: Date.now(),
        });
      }
      return { ok: true, result: { executor: publicLegacyExecutor(exec), executors: e.executors.map(publicLegacyExecutor) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "respond_executor_consent", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const decision = String(params.decision || "").trim();
      if (!["accepted", "declined"].includes(decision)) return { ok: false, error: "bad_decision" };
      // AUDIT-2: consent is the invited executor's own act. Only the
      // actor named as executorUserId may respond — the estate owner
      // and strangers holding the ids are refused, and an executor
      // with no invited user id has nobody who can consent (the
      // owner's note stays boxStatus, never consent).
      const ownerId = params.estateUserId ? String(params.estateUserId) : userId;
      const e = estateState().inheritanceEstates.get(ownerId);
      const exec = (e?.executors || []).find((x) => x.id === params.executorId);
      if (!exec) return { ok: false, error: "executor_not_found" };
      if (!exec.executorUserId || String(exec.executorUserId) !== String(userId)) {
        return {
          ok: false,
          error: "not_invited_executor",
          message: "Only the invited executor can record their own consent.",
        };
      }
      exec.consentStatus = decision;
      exec.respondedAt = Date.now();
      e.updatedAt = Date.now();
      const allConsented = e.executors.length > 0
        && e.executors.every((x) => effectiveConsent(x) === "accepted");
      return { ok: true, result: { executor: publicLegacyExecutor(exec), allExecutorsConsented: allConsented } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_executors", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      return {
        ok: true,
        result: {
          executors: e.executors.map(publicLegacyExecutor),
          consentSummary: {
            pending: e.executors.filter((x) => effectiveConsent(x) === "pending").length,
            accepted: e.executors.filter((x) => effectiveConsent(x) === "accepted").length,
            declined: e.executors.filter((x) => effectiveConsent(x) === "declined").length,
          },
          fullyConsented: e.executors.length > 0
            && e.executors.every((x) => effectiveConsent(x) === "accepted"),
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "remove_executor", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const before = e.executors.length;
      e.executors = e.executors.filter((x) => x.id !== params.executorId);
      if (e.executors.length === before) return { ok: false, error: "executor_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { executors: e.executors.map(publicLegacyExecutor) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Revoke / amend an already-locked heir slot ────────────────────
  // Locks are tracked locally as estate-side bookkeeping for the heir
  // slots the player has claimed in the death-derivatives market.
  registerLensAction("inheritance", "track_lock", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      if (badCc(params.priceCc)) return { ok: false, error: "invalid numeric field: priceCc" };
      const e = getEstate(userId);
      const lock = {
        id: uid("lck"),
        listingId: params.listingId != null ? Number(params.listingId) : null,
        npcName: String(params.npcName || "unknown NPC").trim(),
        priceCc: Math.max(0, Number(params.priceCc) || 0),
        status: "locked",   // locked | amended | revoked | resolved
        lockedAt: Date.now(),
        amendedAt: null,
      };
      e.locks.push(lock);
      e.updatedAt = Date.now();
      return { ok: true, result: { lock, locks: e.locks } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "amend_lock", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const lock = e.locks.find((l) => l.id === params.lockId);
      if (!lock) return { ok: false, error: "lock_not_found" };
      if (lock.status === "revoked" || lock.status === "resolved") {
        return { ok: false, error: "lock_not_amendable" };
      }
      if (badCc(params.priceCc)) return { ok: false, error: "invalid numeric field: priceCc" };
      if (params.priceCc !== undefined) lock.priceCc = Math.max(0, Number(params.priceCc) || 0);
      if (params.npcName !== undefined) lock.npcName = String(params.npcName).trim() || lock.npcName;
      lock.status = "amended";
      lock.amendedAt = Date.now();
      e.updatedAt = Date.now();
      return { ok: true, result: { lock } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "revoke_lock", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const lock = e.locks.find((l) => l.id === params.lockId);
      if (!lock) return { ok: false, error: "lock_not_found" };
      if (lock.status === "resolved") return { ok: false, error: "lock_already_resolved" };
      if (lock.status === "revoked") return { ok: false, error: "lock_already_revoked" };
      lock.status = "revoked";
      lock.amendedAt = Date.now();
      e.updatedAt = Date.now();
      return { ok: true, result: { lock, refundedCc: lock.priceCc } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_locks", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const escrowedCc = e.locks
        .filter((l) => l.status === "locked" || l.status === "amended")
        .reduce((a, l) => a + (Number(l.priceCc) || 0), 0);
      return { ok: true, result: { locks: e.locks, escrowedCc } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Probate / resolution timeline ─────────────────────────────────
  registerLensAction("inheritance", "probate_timeline", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = getEstate(userId);
      const events = [];
      for (const w of e.wills) {
        events.push({
          id: `will-${w.version}`,
          time: w.authoredAt,
          label: `${w.title} authored`,
          kind: "will",
          tone: w.status === "active" ? "good" : "default",
        });
      }
      for (const x of e.executors) {
        events.push({
          id: `exec-${x.id}`,
          time: x.invitedAt,
          label: effectiveConsent(x)
            ? `Executor ${x.name} invited (${effectiveConsent(x)})`
            : `Executor ${x.name} recorded (${x.boxStatus === "confirmed" ? "confirmed in owner record" : "needs a check"})`,
          kind: "executor",
          tone: effectiveConsent(x) === "accepted" ? "good"
            : effectiveConsent(x) === "declined" ? "bad" : "warn",
        });
      }
      for (const l of e.locks) {
        events.push({
          id: `lock-${l.id}`,
          time: l.lockedAt,
          label: `Heir slot for ${l.npcName} — ${l.status}`,
          kind: "lock",
          tone: l.status === "revoked" ? "bad"
            : l.status === "resolved" ? "good"
              : l.status === "amended" ? "warn" : "info",
        });
      }
      events.sort((a, b) => a.time - b.time);
      const pendingTransfers = e.locks.filter((l) => l.status === "locked" || l.status === "amended").length;
      return {
        ok: true,
        result: {
          events,
          pendingTransfers,
          resolvedTransfers: e.locks.filter((l) => l.status === "resolved").length,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Heir notification + acceptance flow ───────────────────────────
  registerLensAction("inheritance", "notify_heir", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const heir = normalizeHeirUserId(params.heirUserId, { required: true });
      if (heir.error) return { ok: false, error: heir.error, message: heir.message };
      const heirUserId = heir.heirUserId;
      const e = getEstate(userId);
      const ben = params.beneficiaryId
        ? e.beneficiaries.find((b) => b.id === params.beneficiaryId)
        : null;
      const notice = {
        id: uid("ntc"),
        kind: "inheritance_designation",
        fromUserId: userId,
        beneficiaryId: ben ? ben.id : null,
        sharePct: ben ? ben.sharePct : (Number(params.sharePct) || null),
        message: String(params.message
          || `You have been designated as a beneficiary${ben ? ` (${ben.sharePct}% share)` : ""}.`).trim(),
        status: "unread",
        acceptance: "pending",   // pending | accepted | declined
        createdAt: Date.now(),
      };
      pushNotice(heirUserId, notice);
      return { ok: true, result: { notice } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "list_notices", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const S = estateState();
      const notices = S.inheritanceNotices.get(userId) || [];
      return {
        ok: true,
        result: {
          notices,
          unreadCount: notices.filter((n) => n.status === "unread").length,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "respond_notice", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const decision = String(params.decision || "").trim();
      if (!["accepted", "declined"].includes(decision)) return { ok: false, error: "bad_decision" };
      const S = estateState();
      const notices = S.inheritanceNotices.get(userId) || [];
      const notice = notices.find((n) => n.id === params.noticeId);
      if (!notice) return { ok: false, error: "notice_not_found" };
      notice.status = "read";
      notice.acceptance = decision;
      notice.respondedAt = Date.now();
      // Reflect acceptance back onto the estate owner's beneficiary record.
      if (notice.fromUserId && notice.beneficiaryId) {
        const owner = getEstate(notice.fromUserId);
        const ben = owner.beneficiaries.find((b) => b.id === notice.beneficiaryId);
        if (ben) {
          ben.acceptanceStatus = decision;
          owner.updatedAt = Date.now();
        }
      }
      return { ok: true, result: { notice } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Real-world reference: state intestacy shares (Track D, CURATION) ──
  // Authored, cited summary of real state statutes for a small representative
  // subset of states — see server/lib/intestacy-reference.js header. Never
  // fabricates a table for an uncovered state; honestly reports it's out of
  // the reference set instead.
  const INTESTACY_DISCLAIMER =
    "This is a simplified, paraphrased summary of a real published statute for " +
    "educational reference only — it is NOT legal advice. It does not capture " +
    "every scenario (adopted children, half-relatives, disclaimers, advancements, " +
    "putative spouses, and more) and statutes are amended over time. Verify the " +
    "current statute and consult a licensed estate-planning attorney before " +
    "relying on this for an actual estate.";

  registerLensAction("inheritance", "intestacy-lookup", (_ctx, _artifact, params = {}) => {
    try {
      const state = String(params.state || params.stateCode || "").trim();
      const summaries = listIntestacyStateSummaries();
      if (!state) {
        return {
          ok: true,
          result: {
            covered: false,
            message: "No state supplied.",
            statesCovered: summaries,
            representativeSubset: true,
            disclaimer: INTESTACY_DISCLAIMER,
          },
        };
      }
      const entry = getIntestacyForState(state);
      if (!entry) {
        return {
          ok: true,
          result: {
            covered: false,
            state,
            message: `"${state}" is not in this reference set. This is a representative subset of US states, not full 50-state coverage.`,
            statesCovered: summaries,
            representativeSubset: true,
            disclaimer: INTESTACY_DISCLAIMER,
          },
        };
      }
      return {
        ok: true,
        result: {
          covered: true,
          state: entry.state,
          stateCode: entry.stateCode,
          propertyRegime: entry.propertyRegime,
          citation: entry.citation,
          source: entry.source,
          summary: entry.summary,
          scenarios: entry.scenarios,
          representativeSubset: true,
          disclaimer: entry.disclaimer || INTESTACY_DISCLAIMER,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "intestacy-states-list", (_ctx, _artifact, _params = {}) => {
    try {
      const statesCovered = listIntestacyStateSummaries();
      return {
        ok: true,
        result: {
          statesCovered,
          total: statesCovered.length,
          representativeSubset: true,
          message: "Representative subset of US states, not full 50-state coverage.",
          disclaimer: INTESTACY_DISCLAIMER,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  // ── Estate Box (approved look 2026-12-22) ─────────────────────────
  // Record only: no values/prices/payment/transfer/advice. Amount-like
  // fields are never read into box records. Recording wishes or
  // executors here has no legal effect: it is not a will or probate
  // filing, appoints nobody, and transfers nothing. "Signed" is a
  // user-recorded date/source, never a verified signature. "Stored
  // safely" is a user-stated place, never Concord custody.
  const BOX_LANES = ["gathered", "needs_check", "signed", "stored"];
  const BOX_TRANSITIONS = {
    gathered: ["needs_check", "signed", "stored"],
    needs_check: ["gathered", "signed", "stored"],
    signed: ["stored", "needs_check"],
    stored: ["needs_check", "gathered"],
  };
  const BOX_NOTE = "Your own record. This is not legal advice. Nothing moves or is paid here. Recording wishes or executors here is not a will, appoints nobody, and transfers nothing.";
  const clean = (v, max = 200) => String(v ?? "").trim().slice(0, max);
  function ensureBox(e) {
    if (!Array.isArray(e.documents)) e.documents = [];
    if (!Array.isArray(e.missingSlots)) e.missingSlots = [];
    if (!Array.isArray(e.wishes)) e.wishes = [];
    if (!Array.isArray(e.boxEvents)) e.boxEvents = [];
    if (!e.review || typeof e.review !== "object") e.review = { date: null, calendarEventId: null, reminderStatus: "none" };
    return e;
  }
  function boxEvent(e, kind, label) {
    e.boxEvents.push({ id: uid("evt"), kind, label, time: Date.now() });
    e.boxEvents = e.boxEvents.slice(-200);
  }
  const publicDocument = (d) => ({
    id: d.id, name: d.name, state: d.state, source: d.source,
    signedDate: d.signedDate || null,
    signedBasis: d.state === "signed" || d.signedDate ? "user-recorded" : null,
    storageLocation: d.storageLocation || null,
    storageBasis: d.storageLocation ? "user-stated place, not Concord custody" : null,
    notes: d.notes || "", addedAt: d.addedAt, updatedAt: d.updatedAt,
  });
  const publicAsset = (a) => ({
    id: a.id, label: a.label, category: a.category || "other",
    location: a.location || "", notes: a.notes || "", addedAt: a.addedAt || null,
  });
  const publicExecutor = (x) => ({
    id: x.id, name: x.name, role: x.role || "executor",
    status: x.boxStatus || (effectiveConsent(x) === "accepted" ? "confirmed" : "needs_check"),
    consentStatus: effectiveConsent(x),
    contactMasked: maskContactValue(x.contact),
    hasContact: !!clean(x.contact),
    addedAt: x.invitedAt || x.addedAt || null,
  });
  function boxOverview(e) {
    ensureBox(e);
    const laneCounts = { gathered: 0, needs_check: 0, signed: 0, stored: 0 };
    for (const d of e.documents) if (laneCounts[d.state] !== undefined) laneCounts[d.state] += 1;
    const assetsByCategory = {};
    for (const a of e.assets) {
      const c = a.category || "other";
      assetsByCategory[c] = assetsByCategory[c] || { count: 0 };
      assetsByCategory[c].count += 1;
    }
    const executors = e.executors.map(publicExecutor);
    const wishesMeta = e.wishes.map((w) => ({
      version: w.version, title: w.title, status: w.status, recordedAt: w.recordedAt,
    }));
    const legacyWills = e.wills.filter((w) => w.status !== "deleted").map((w) => ({
      version: w.version, title: w.title, kind: w.kind, status: w.status, recordedAt: w.authoredAt, legacy: true,
    }));
    const timeline = [...e.boxEvents];
    for (const w of legacyWills) timeline.push({ id: `legacy-will-${w.version}`, kind: "wishes", label: `${w.title} recorded (earlier record, version ${w.version})`, time: w.recordedAt });
    timeline.sort((a, b) => a.time - b.time);
    return {
      moneyOff: true,
      legalEffect: "none",
      honestyNote: BOX_NOTE,
      documents: e.documents.map(publicDocument),
      documentTotal: e.documents.length,
      laneCounts,
      missing: e.missingSlots.map((m) => ({ id: m.id, name: m.name, addedAt: m.addedAt })),
      missingCountsInLanes: false,
      assets: e.assets.map(publicAsset),
      assetTotal: e.assets.length,
      assetsByCategory,
      assetsAggregateBasis: "Asset counts are a different aggregate from document counts. Counts only — no values recorded here.",
      executors,
      executorCounts: {
        total: executors.length,
        confirmed: executors.filter((x) => x.status === "confirmed").length,
        needsCheck: executors.filter((x) => x.status !== "confirmed").length,
      },
      beneficiaries: e.beneficiaries.map((b) => ({
        id: b.id, name: b.name, relationship: b.relationship,
        acceptanceStatus: b.acceptanceStatus || null, addedAt: b.addedAt || null,
      })),
      beneficiaryTotal: e.beneficiaries.length,
      wishes: {
        versions: wishesMeta,
        latestVersion: wishesMeta.length ? wishesMeta[wishesMeta.length - 1].version : null,
        legacyVersions: legacyWills,
        stampBasis: "A new version is stamped only when you record it.",
      },
      review: { date: e.review.date, calendarEventId: e.review.calendarEventId, reminderStatus: e.review.reminderStatus },
      timeline,
      sealedEnvelopeSummary: e.sealedEnvelopeSummary || null,
      updatedAt: e.updatedAt,
    };
  }
  function validDate(v) {
    const s = clean(v, 20);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    // Round-trip: Date.UTC rolls 2026-02-31 into March; refuse it.
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : null;
  }
  const badSuppliedDate = (v) => v !== undefined && clean(v, 20) !== "" && !validDate(v);
  const BAD_DATE = { ok: false, error: "bad_date", message: "That is not a real calendar date. Check the day and month, then try again — nothing was changed." };
  function laneRequirements(state, params, doc = {}) {
    if (state === "signed" && !validDate(params.signedDate || doc.signedDate)) {
      return "To mark signed and recorded, add the date you recorded it signed. Concord does not verify signatures.";
    }
    if (state === "stored" && !clean(params.storageLocation || doc.storageLocation)) {
      return "To mark stored safely, say where you keep it, in your words. Concord does not hold it.";
    }
    return null;
  }

  registerLensAction("inheritance", "box_overview", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      return { ok: true, result: boxOverview(getEstate(userId)) };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_add_document", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const name = clean(params.name);
      if (!name) return { ok: false, error: "missing_name", message: "Give the document a plain name." };
      if (badSuppliedDate(params.signedDate)) return { ...BAD_DATE };
      const state = BOX_LANES.includes(params.state) ? params.state : "gathered";
      const req = laneRequirements(state, params);
      if (req) return { ok: false, error: "missing_record_detail", message: req };
      const e = ensureBox(getEstate(userId));
      const doc = {
        id: uid("doc"), name, state,
        source: clean(params.source, 80) || "Recorded by you",
        signedDate: validDate(params.signedDate),
        storageLocation: clean(params.storageLocation) || null,
        notes: clean(params.notes, 500),
        addedAt: Date.now(), updatedAt: Date.now(),
      };
      e.documents.push(doc);
      if (params.missingId) e.missingSlots = e.missingSlots.filter((m) => m.id !== params.missingId);
      boxEvent(e, "document", `${name} added to your box`);
      e.updatedAt = Date.now();
      return { ok: true, result: { document: publicDocument(doc), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_update_document", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const doc = e.documents.find((d) => d.id === params.documentId);
      if (!doc) return { ok: false, error: "document_not_found" };
      if (badSuppliedDate(params.signedDate)) return { ...BAD_DATE };
      // Validate the would-be next state BEFORE mutating: a refused
      // update changes nothing (the UI promises exactly that).
      const next = { ...doc };
      if (params.name !== undefined) next.name = clean(params.name) || doc.name;
      if (params.source !== undefined) next.source = clean(params.source, 80) || doc.source;
      if (params.notes !== undefined) next.notes = clean(params.notes, 500);
      if (params.signedDate !== undefined) next.signedDate = validDate(params.signedDate);
      if (params.storageLocation !== undefined) next.storageLocation = clean(params.storageLocation) || null;
      const req = laneRequirements(doc.state, {}, next);
      if (req) return { ok: false, error: "missing_record_detail", message: req };
      Object.assign(doc, next);
      doc.updatedAt = Date.now();
      e.updatedAt = Date.now();
      return { ok: true, result: { document: publicDocument(doc), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_move_document", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const doc = e.documents.find((d) => d.id === params.documentId);
      if (!doc) return { ok: false, error: "document_not_found" };
      const to = String(params.toState || "");
      if (!BOX_LANES.includes(to)) return { ok: false, error: "bad_state" };
      if (to === doc.state) return { ok: false, error: "already_in_state", message: "That document is already in this lane — one document, one state." };
      if (!BOX_TRANSITIONS[doc.state].includes(to)) return { ok: false, error: "invalid_transition", message: `A document cannot move straight from ${doc.state} to ${to}.` };
      if (badSuppliedDate(params.signedDate)) return { ...BAD_DATE };
      const req = laneRequirements(to, params, doc);
      if (req) return { ok: false, error: "missing_record_detail", message: req };
      if (validDate(params.signedDate)) doc.signedDate = validDate(params.signedDate);
      if (clean(params.storageLocation)) doc.storageLocation = clean(params.storageLocation);
      doc.state = to;
      doc.updatedAt = Date.now();
      const laneLabel = { gathered: "Gathered", needs_check: "Needs a check", signed: "Signed and recorded", stored: "Stored safely" }[to];
      boxEvent(e, "document", `${doc.name} moved to ${laneLabel}`);
      e.updatedAt = Date.now();
      return { ok: true, result: { document: publicDocument(doc), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_remove_document", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const before = e.documents.length;
      e.documents = e.documents.filter((d) => d.id !== params.documentId);
      if (e.documents.length === before) return { ok: false, error: "document_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_add_missing", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const name = clean(params.name);
      if (!name) return { ok: false, error: "missing_name" };
      const e = ensureBox(getEstate(userId));
      if (e.missingSlots.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
        return { ok: false, error: "already_missing", message: "That missing item is already on your list." };
      }
      const item = { id: uid("mis"), name, addedAt: Date.now() };
      e.missingSlots.push(item);
      e.updatedAt = Date.now();
      return { ok: true, result: { missingItem: item, overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_remove_missing", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const before = e.missingSlots.length;
      e.missingSlots = e.missingSlots.filter((m) => m.id !== params.missingId);
      if (e.missingSlots.length === before) return { ok: false, error: "missing_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_add_asset_record", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const label = clean(params.label);
      if (!label) return { ok: false, error: "missing_label" };
      const e = ensureBox(getEstate(userId));
      // value/valueCc/price/amount params are deliberately never read.
      const asset = {
        id: uid("ast"), label,
        category: clean(params.category, 80) || "Keepsakes",
        valueCc: 0,
        location: clean(params.location), notes: clean(params.notes, 500),
        assignedTo: null, addedAt: Date.now(),
      };
      e.assets.push(asset);
      boxEvent(e, "asset", `${label} added to assets at a glance (count only, no value)`);
      e.updatedAt = Date.now();
      return { ok: true, result: { asset: publicAsset(asset), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_update_asset_record", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const asset = e.assets.find((a) => a.id === params.assetId);
      if (!asset) return { ok: false, error: "asset_not_found" };
      if (params.label !== undefined) asset.label = clean(params.label) || asset.label;
      if (params.category !== undefined) asset.category = clean(params.category, 80) || asset.category;
      if (params.location !== undefined) asset.location = clean(params.location);
      if (params.notes !== undefined) asset.notes = clean(params.notes, 500);
      e.updatedAt = Date.now();
      return { ok: true, result: { asset: publicAsset(asset), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_remove_asset_record", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const before = e.assets.length;
      e.assets = e.assets.filter((a) => a.id !== params.assetId);
      if (e.assets.length === before) return { ok: false, error: "asset_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_add_executor", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const name = clean(params.name);
      if (!name) return { ok: false, error: "missing_name" };
      const e = ensureBox(getEstate(userId));
      const exec = {
        id: uid("exe"), name,
        role: clean(params.role, 40) || "executor",
        contact: clean(params.contact),
        boxStatus: params.status === "confirmed" ? "confirmed" : "needs_check",
        // Owner assertion is not the other person's consent.
        consentStatus: null,
        executorUserId: null, invitedAt: Date.now(), respondedAt: null,
      };
      e.executors.push(exec);
      boxEvent(e, "executor", `${exec.role === "backup" ? "Backup executor" : "Executor"} recorded (${exec.boxStatus === "confirmed" ? "confirmed in your record" : "needs a check"})`);
      e.updatedAt = Date.now();
      return { ok: true, result: { executor: publicExecutor(exec), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_update_executor", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const exec = e.executors.find((x) => x.id === params.executorId);
      if (!exec) return { ok: false, error: "executor_not_found" };
      if (params.name !== undefined) exec.name = clean(params.name) || exec.name;
      if (params.role !== undefined) exec.role = clean(params.role, 40) || exec.role;
      if (params.contact !== undefined) exec.contact = clean(params.contact);
      if (params.status !== undefined) {
        exec.boxStatus = params.status === "confirmed" ? "confirmed" : "needs_check";
        // Never write consent from the owner's note; clear any legacy
        // owner-asserted value that no consent response backs.
        if (!exec.respondedAt) exec.consentStatus = null;
      }
      e.updatedAt = Date.now();
      return { ok: true, result: { executor: publicExecutor(exec), overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_remove_executor", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const before = e.executors.length;
      e.executors = e.executors.filter((x) => x.id !== params.executorId);
      if (e.executors.length === before) return { ok: false, error: "executor_not_found" };
      e.updatedAt = Date.now();
      return { ok: true, result: { overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_record_wishes", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const body = String(params.body || "").trim().slice(0, 20000);
      if (!body) return { ok: false, error: "missing_body", message: "Write your wishes first — a version is stamped only when you record it." };
      const e = ensureBox(getEstate(userId));
      for (const w of e.wishes) if (w.status === "recorded") w.status = "superseded";
      const version = e.wishes.length + 1;
      const wishes = {
        version, title: clean(params.title) || "My wishes", body,
        status: "recorded", recordedAt: Date.now(),
      };
      e.wishes.push(wishes);
      boxEvent(e, "wishes", `Wishes recorded — Version ${version}`);
      e.updatedAt = Date.now();
      return { ok: true, result: { version, recordedAt: wishes.recordedAt, overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_get_wishes", (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const wishes = e.wishes.find((w) => w.version === Number(params.version));
      if (!wishes) return { ok: false, error: "version_not_found" };
      return { ok: true, result: { wishes: { version: wishes.version, title: wishes.title, body: wishes.body, status: wishes.status, recordedAt: wishes.recordedAt } } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_schedule_review", async (ctx, _a, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const date = validDate(params.date);
      if (!date) return { ok: false, error: "bad_date", message: "Choose a real calendar date for your review — nothing was changed." };
      const e = ensureBox(getEstate(userId));
      const prior = e.review || { date: null, calendarEventId: null, reminderStatus: "none" };
      if (prior.date === date && prior.calendarEventId) {
        return { ok: true, result: { review: prior, deduped: true, overview: boxOverview(e) } };
      }
      const actions = globalThis.__concordLensActions;
      const callCal = async (name, calParams) => {
        const fn = actions?.get?.(`calendar.${name}`);
        if (typeof fn !== "function") return null;
        try { return await fn(ctx, { id: null, data: {}, meta: {} }, calParams); }
        catch { return null; }
      };
      const eventParams = {
        title: "Review my estate box",
        description: "A gentle review of your own estate record in Concord. Not legal advice; nothing moves or is paid.",
        start: `${date}T09:00:00.000Z`, end: `${date}T09:00:00.000Z`, allDay: true,
      };
      let calendarEventId = null;
      let reminderStatus = "record-only";
      let movedExisting = false;
      if (prior.calendarEventId && prior.date !== date) {
        // Date change: MOVE the existing Calendar event. Creating a
        // second one would orphan the first as a stale reminder.
        const upd = await callCal("events-update", { id: prior.calendarEventId, ...eventParams });
        if (upd?.ok) {
          calendarEventId = prior.calendarEventId;
          reminderStatus = "calendar-confirmed";
          movedExisting = true;
        } else {
          // Update unavailable/refused: remove the old event first, and
          // only then create the new one. If the old event cannot be
          // removed, refuse and change nothing rather than orphan it.
          const del = await callCal("events-delete", { id: prior.calendarEventId });
          if (!del?.ok) {
            return { ok: false, error: "reminder_move_failed", message: "Your existing Calendar reminder could not be moved, so nothing was changed. Your review date and reminder are as they were." };
          }
          const created = await callCal("events-create", eventParams);
          if (created?.ok && created.result?.event?.id) {
            calendarEventId = created.result.event.id;
            reminderStatus = "calendar-confirmed";
            movedExisting = true;
          }
        }
      } else {
        const created = await callCal("events-create", eventParams);
        if (created?.ok && created.result?.event?.id) {
          calendarEventId = created.result.event.id;
          reminderStatus = "calendar-confirmed";
        }
      }
      e.review = { date, calendarEventId, reminderStatus, setAt: Date.now() };
      boxEvent(e, "review", reminderStatus === "calendar-confirmed"
        ? (movedExisting
          ? `Review reminder moved in Calendar to ${date}`
          : `Review reminder added to Calendar for ${date}`)
        : `Review date recorded for ${date} (no Calendar reminder confirmed)`);
      e.updatedAt = Date.now();
      return { ok: true, result: { review: e.review, deduped: false, movedExisting, overview: boxOverview(e) } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "box_export", (ctx) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const e = ensureBox(getEstate(userId));
      const o = boxOverview(e);
      const payload = {
        provenance: {
          exportedAt: new Date().toISOString(),
          source: "Concord Inheritance — Estate Box, your own record",
          basis: "Documents/assets/executors/wishes metadata as recorded by you. No values, no private contacts, no wishes text. Not legal advice; nothing moves or is paid.",
          documentTotal: o.documentTotal, laneCounts: o.laneCounts,
          missingSeparateFromLanes: o.missing.length,
          assetTotal: o.assetTotal,
        },
        documents: o.documents, missing: o.missing,
        assets: o.assets, assetsByCategory: o.assetsByCategory,
        executors: o.executors.map((x) => ({ role: x.role, status: x.status })),
        beneficiaries: o.beneficiaries.map((b) => ({ relationship: b.relationship, acceptanceStatus: b.acceptanceStatus })),
        wishes: o.wishes, review: o.review, timeline: o.timeline,
      };
      const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = [["type", "name", "state_or_category", "source_or_status", "date"]];
      for (const d of o.documents) rows.push(["document", d.name, d.state, d.source, d.signedDate || ""]);
      for (const m of o.missing) rows.push(["missing", m.name, "not yet added", "", ""]);
      for (const a of o.assets) rows.push(["asset", a.label, a.category, a.location, ""]);
      for (const x of o.executors) rows.push(["executor", x.role, x.status, "name/contact withheld", ""]);
      if (o.wishes.latestVersion) rows.push(["wishes", `Version ${o.wishes.latestVersion}`, "recorded", "text withheld", ""]);
      if (o.review.date) rows.push(["review", o.review.date, o.review.reminderStatus, "", o.review.date]);
      return {
        ok: true,
        result: {
          filenameBase: "estate-box-record",
          json: JSON.stringify(payload, null, 2),
          csv: rows.map((r) => r.map(esc).join(",")).join("\n"),
          provenance: payload.provenance,
        },
      };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
}
