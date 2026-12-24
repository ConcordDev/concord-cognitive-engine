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

function inheritanceExportRows(ctx) {
  const userId = actorId(ctx);
  if (!userId) return [];
  const estate = globalThis._concordSTATE?.inheritanceEstates?.get(userId);
  if (!estate) return [];
  const has =
    (estate.beneficiaries || []).length
    || (estate.assets || []).length
    || (estate.wills || []).length
    || (estate.executors || []).length
    || (estate.locks || []).length;
  if (!has) return [];
  return [{
    id: `estate_${userId}`,
    type: "estate",
    title: "Estate",
    createdAt: estate.createdAt || null,
    updatedAt: estate.updatedAt || null,
    data: {
      beneficiaries: estate.beneficiaries || [],
      assets: estate.assets || [],
      wills: estate.wills || [],
      executors: estate.executors || [],
      locks: estate.locks || [],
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
  registerLensExportProvider("inheritance", inheritanceExportRows);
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
          executorsConsented: e.executors.filter((x) => x.consentStatus === "accepted").length,
          // Metadata-only summary sent from the Sealed Envelope record;
          // sealed wishes content, names, and contacts never transfer.
          sealedEnvelopeSummary: e.sealedEnvelopeSummary || null,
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
      return { ok: true, result: { executor: exec, executors: e.executors } };
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });

  registerLensAction("inheritance", "respond_executor_consent", (ctx, _artifact, params = {}) => {
    try {
      const userId = actorId(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const decision = String(params.decision || "").trim();
      if (!["accepted", "declined"].includes(decision)) return { ok: false, error: "bad_decision" };
      // The consenting party may be the estate owner (self-managed) or an invited executor user.
      const ownerId = params.estateUserId ? String(params.estateUserId) : userId;
      const e = getEstate(ownerId);
      const exec = e.executors.find((x) => x.id === params.executorId);
      if (!exec) return { ok: false, error: "executor_not_found" };
      exec.consentStatus = decision;
      exec.respondedAt = Date.now();
      e.updatedAt = Date.now();
      const allConsented = e.executors.length > 0
        && e.executors.every((x) => x.consentStatus === "accepted");
      return { ok: true, result: { executor: exec, allExecutorsConsented: allConsented } };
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
          executors: e.executors,
          consentSummary: {
            pending: e.executors.filter((x) => x.consentStatus === "pending").length,
            accepted: e.executors.filter((x) => x.consentStatus === "accepted").length,
            declined: e.executors.filter((x) => x.consentStatus === "declined").length,
          },
          fullyConsented: e.executors.length > 0
            && e.executors.every((x) => x.consentStatus === "accepted"),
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
      return { ok: true, result: { executors: e.executors } };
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
          label: `Executor ${x.name} invited (${x.consentStatus})`,
          kind: "executor",
          tone: x.consentStatus === "accepted" ? "good"
            : x.consentStatus === "declined" ? "bad" : "warn",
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
}
