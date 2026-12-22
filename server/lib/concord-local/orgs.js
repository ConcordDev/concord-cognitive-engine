// Concord Local org / cohort identity — the people model classroom
// and packs were missing. An org (school, SAE team, company) has
// members with roles owner > admin > teacher > member, cohorts
// (classes/teams) inside it, and optional policy caps that can only
// RESTRICT Concord Local further (merged most-restrictive-wins with
// instance policy in bindings; an org can never loosen instance caps).
//
// Privilege rules, enforced here and re-enforced on hydrate:
//   - Only owner/admin manage members; admin cannot grant owner,
//     remove/demote the owner, or promote anyone to owner.
//   - The owner is always a member with role owner (hydrate repairs
//     a snapshot that says otherwise by refusing the record).
//   - Cohort members must be org members; removing an org member
//     removes them from every cohort.
//   - Teachers create cohorts and manage cohort membership; members
//     can only view orgs/cohorts they belong to. Non-members read
//     orgs as not-found (existence is not leaked).
//   - No self-join: membership is granted by owner/admin naming a
//     userId. (Invite links/SSO are a design-partner feature, not
//     faked here.)
//
// Persistence mirrors bindings/packs: STATE.concordLocalOrgs
// (server.js serialize/hydrate allowlist), sanitized on hydrate.

import crypto from "node:crypto";
import { GRANT_MODES } from "./policy.js";

export const ORG_ROLES = Object.freeze(["member", "teacher", "admin", "owner"]);
const roleRank = (r) => ORG_ROLES.indexOf(r);
export const ORG_LIMITS = Object.freeze({
  maxOrgs: 2000,
  maxMembersPerOrg: 2000,
  maxCohortsPerOrg: 500,
});

const fail = (status, code, error) => ({ ok: false, status, code, error });
const nowMs = (now) => (typeof now === "number" && Number.isFinite(now) ? now : Date.now());
const iso = (ms) => new Date(ms).toISOString();
const ANON_IDS = new Set(["anon", "anonymous", "guest"]);
const realUserId = (userId) => {
  if (userId == null) return null;
  const s = String(userId);
  return !s || ANON_IDS.has(s.toLowerCase()) ? null : s;
};
const cleanName = (name, max = 120) => {
  if (typeof name !== "string") return null;
  // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
  const trimmed = name.trim().replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ");
  return trimmed ? trimmed.slice(0, max) : null;
};

/** Restrict-only caps; anything unrecognized restricts or drops. */
export function sanitizeOrgCaps(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const caps = {};
  if (raw.maxGrantMode !== undefined) {
    caps.maxGrantMode = GRANT_MODES.includes(raw.maxGrantMode) ? raw.maxGrantMode : "read";
  }
  if (raw.execAllowed !== undefined) caps.execAllowed = raw.execAllowed === true;
  if (raw.pairingAllowed !== undefined) caps.pairingAllowed = raw.pairingAllowed === true;
  return caps;
}

// ── Store ────────────────────────────────────────────────────────────
const orgs = new Map();
let hydratedFrom = null;

function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalOrgs)) return;
  if (hydratedFrom === s.concordLocalOrgs) return;
  hydratedFrom = s.concordLocalOrgs;
  hydrateOrgs(s.concordLocalOrgs);
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    s.concordLocalOrgs = serializeOrgs();
    hydratedFrom = s.concordLocalOrgs;
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort — in-memory map stays authoritative */ }
}
export function serializeOrgs() {
  return [...orgs.values()].map((o) => JSON.parse(JSON.stringify(o)));
}

/** Validate one persisted org (untrusted snapshot input). */
export function sanitizeOrgRecord(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const id = typeof rec.id === "string" && rec.id ? rec.id.slice(0, 80) : null;
  const ownerId = realUserId(rec.ownerId);
  const name = cleanName(rec.name);
  if (!id || !ownerId || !name) return null;
  const members = {};
  const rawMembers = rec.members && typeof rec.members === "object" && !Array.isArray(rec.members)
    ? rec.members : {};
  for (const [uid, m] of Object.entries(rawMembers).slice(0, ORG_LIMITS.maxMembersPerOrg)) {
    const memberId = realUserId(uid);
    if (!memberId || !m || typeof m !== "object") continue;
    if (!ORG_ROLES.includes(m.role)) continue;
    // Exactly one owner: the record's ownerId. A snapshot minting a
    // second owner is refused for that member, not honoured.
    if (m.role === "owner" && memberId !== ownerId) continue;
    members[memberId] = {
      role: m.role,
      addedAt: typeof m.addedAt === "string" ? m.addedAt : null,
      addedBy: realUserId(m.addedBy),
    };
  }
  if (members[ownerId]?.role !== "owner") return null; // owner must be owner-member
  const cohorts = {};
  const rawCohorts = rec.cohorts && typeof rec.cohorts === "object" && !Array.isArray(rec.cohorts)
    ? rec.cohorts : {};
  for (const [cid, c] of Object.entries(rawCohorts).slice(0, ORG_LIMITS.maxCohortsPerOrg)) {
    if (!c || typeof c !== "object") continue;
    const cohortId = typeof cid === "string" && cid ? cid.slice(0, 80) : null;
    const cohortName = cleanName(c.name);
    if (!cohortId || !cohortName) continue;
    const memberIds = [...new Set((Array.isArray(c.memberIds) ? c.memberIds : [])
      .map(realUserId).filter((uid) => uid && members[uid]))];
    cohorts[cohortId] = {
      id: cohortId,
      name: cohortName,
      createdBy: realUserId(c.createdBy),
      createdAt: typeof c.createdAt === "string" ? c.createdAt : null,
      memberIds,
    };
  }
  return {
    id,
    name,
    ownerId,
    members,
    cohorts,
    policyCaps: sanitizeOrgCaps(rec.policyCaps),
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
  };
}
export function hydrateOrgs(records) {
  let landed = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const clean = sanitizeOrgRecord(rec);
    if (!clean || orgs.size >= ORG_LIMITS.maxOrgs) continue;
    if (!orgs.has(clean.id)) { orgs.set(clean.id, clean); landed += 1; }
  }
  return landed;
}

// ── Views / membership checks ────────────────────────────────────────
function orgView(org, uid) {
  const myRole = org.members[uid]?.role ?? null;
  return {
    id: org.id,
    name: org.name,
    ownerId: org.ownerId,
    myRole,
    memberCount: Object.keys(org.members).length,
    members: Object.entries(org.members).map(([userId, m]) => ({ userId, role: m.role, addedAt: m.addedAt })),
    cohorts: Object.values(org.cohorts).map((c) => ({
      id: c.id, name: c.name, createdBy: c.createdBy, createdAt: c.createdAt,
      memberIds: [...c.memberIds], memberCount: c.memberIds.length,
      amMember: c.memberIds.includes(uid),
    })),
    policyCaps: { ...org.policyCaps },
    createdAt: org.createdAt,
  };
}
function findOrgForMember(orgId, uid) {
  hydrate();
  const org = orgs.get(String(orgId || ""));
  return org && org.members[uid] ? org : null;
}
export function orgRoleOf(orgId, userId) {
  const uid = realUserId(userId);
  if (!uid) return null;
  hydrate();
  return orgs.get(String(orgId || ""))?.members[uid]?.role ?? null;
}
export function isOrgMember(orgId, userId) {
  return orgRoleOf(orgId, userId) !== null;
}
export function isCohortMember(orgId, cohortId, userId) {
  const uid = realUserId(userId);
  if (!uid) return false;
  hydrate();
  const cohort = orgs.get(String(orgId || ""))?.cohorts[String(cohortId || "")];
  return Boolean(cohort && cohort.memberIds.includes(uid));
}
export function cohortInOrg(orgId, cohortId) {
  hydrate();
  return Boolean(orgs.get(String(orgId || ""))?.cohorts[String(cohortId || "")]);
}
/** Teacher-or-above in the org (classroom/pack publishing gate). */
export function canTeachInOrg(orgId, userId) {
  const role = orgRoleOf(orgId, userId);
  return role !== null && roleRank(role) >= roleRank("teacher");
}

/**
 * Most-restrictive policy caps across every org the user belongs to.
 * Merged with instance policy by the caller (bindings); caps only
 * ever narrow.
 */
export function orgPolicyCapsForUser(userId) {
  const uid = realUserId(userId);
  if (!uid) return {};
  hydrate();
  const caps = {};
  for (const org of orgs.values()) {
    if (!org.members[uid]) continue;
    const c = org.policyCaps || {};
    if (c.maxGrantMode && (!caps.maxGrantMode
      || GRANT_MODES.indexOf(c.maxGrantMode) < GRANT_MODES.indexOf(caps.maxGrantMode))) {
      caps.maxGrantMode = c.maxGrantMode;
    }
    if (c.execAllowed === false) caps.execAllowed = false;
    if (c.pairingAllowed === false) caps.pairingAllowed = false;
  }
  return caps;
}

// ── CRUD ─────────────────────────────────────────────────────────────
export function createOrg({ userId, name, policyCaps, now } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to create an org.");
  const clean = cleanName(name);
  if (!clean) return fail(400, "invalid_name", "org name is required");
  hydrate();
  if (orgs.size >= ORG_LIMITS.maxOrgs) return fail(409, "org_store_full", "The org store is full; nothing was created.");
  const t = iso(nowMs(now));
  const org = {
    id: `org_${crypto.randomBytes(12).toString("hex")}`,
    name: clean,
    ownerId: uid,
    members: { [uid]: { role: "owner", addedAt: t, addedBy: uid } },
    cohorts: {},
    policyCaps: sanitizeOrgCaps(policyCaps),
    createdAt: t,
  };
  orgs.set(org.id, org);
  persist();
  return { ok: true, org: orgView(org, uid) };
}

export function listOrgs({ userId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see your orgs.");
  hydrate();
  return {
    ok: true,
    orgs: [...orgs.values()].filter((o) => o.members[uid]).map((o) => orgView(o, uid)),
  };
}

export function getOrg({ userId, orgId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see orgs.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  return { ok: true, org: orgView(org, uid) };
}

export function setOrgPolicyCaps({ userId, orgId, policyCaps } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to change org policy.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  if (roleRank(org.members[uid].role) < roleRank("admin")) {
    return fail(403, "admin_required", "Only the org owner/admin can change org policy caps.");
  }
  org.policyCaps = sanitizeOrgCaps(policyCaps);
  persist();
  return { ok: true, org: orgView(org, uid) };
}

/** Add or re-role a member. Admin cannot mint/remove owner. */
export function setOrgMember({ userId, orgId, memberId, role, now } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to manage org members.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  const actorRole = org.members[uid].role;
  if (roleRank(actorRole) < roleRank("admin")) {
    return fail(403, "admin_required", "Only the org owner/admin can manage members.");
  }
  const target = realUserId(memberId);
  if (!target) return fail(400, "invalid_member", "memberId must name a user");
  if (!ORG_ROLES.includes(role)) return fail(400, "invalid_role", `role must be one of ${ORG_ROLES.join("|")}`);
  if (role === "owner") {
    return fail(403, "owner_role_immutable", "The owner role cannot be granted; org ownership does not transfer through member management.");
  }
  if (target === org.ownerId) {
    return fail(403, "owner_role_immutable", "The org owner's role cannot be changed by member management.");
  }
  if (!org.members[target] && Object.keys(org.members).length >= ORG_LIMITS.maxMembersPerOrg) {
    return fail(409, "org_member_cap", "This org is at its member cap.");
  }
  org.members[target] = {
    role,
    addedAt: org.members[target]?.addedAt ?? iso(nowMs(now)),
    addedBy: uid,
  };
  persist();
  return { ok: true, org: orgView(org, uid) };
}

export function removeOrgMember({ userId, orgId, memberId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to manage org members.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  if (roleRank(org.members[uid].role) < roleRank("admin")) {
    return fail(403, "admin_required", "Only the org owner/admin can manage members.");
  }
  const target = realUserId(memberId);
  if (!target || !org.members[target]) return fail(404, "member_not_found", "No such member in this org.");
  if (target === org.ownerId) return fail(403, "owner_role_immutable", "The org owner cannot be removed.");
  delete org.members[target];
  for (const cohort of Object.values(org.cohorts)) {
    cohort.memberIds = cohort.memberIds.filter((id) => id !== target);
  }
  persist();
  return { ok: true, org: orgView(org, uid) };
}

export function createCohort({ userId, orgId, name, memberIds, now } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to create a cohort.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  if (roleRank(org.members[uid].role) < roleRank("teacher")) {
    return fail(403, "teacher_required", "Only org teachers/admins can create cohorts.");
  }
  const clean = cleanName(name);
  if (!clean) return fail(400, "invalid_name", "cohort name is required");
  if (Object.keys(org.cohorts).length >= ORG_LIMITS.maxCohortsPerOrg) {
    return fail(409, "cohort_cap", "This org is at its cohort cap.");
  }
  const requested = Array.isArray(memberIds) ? memberIds.map(realUserId).filter(Boolean) : [];
  const outsiders = requested.filter((id) => !org.members[id]);
  if (outsiders.length) {
    return fail(400, "cohort_member_not_in_org", "Cohort members must already be org members; add them to the org first.");
  }
  const cohort = {
    id: `coh_${crypto.randomBytes(12).toString("hex")}`,
    name: clean,
    createdBy: uid,
    createdAt: iso(nowMs(now)),
    memberIds: [...new Set(requested)],
  };
  org.cohorts[cohort.id] = cohort;
  persist();
  return { ok: true, org: orgView(org, uid), cohort: { ...cohort, memberIds: [...cohort.memberIds] } };
}

export function setCohortMembers({ userId, orgId, cohortId, memberIds } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to manage cohort members.");
  const org = findOrgForMember(orgId, uid);
  if (!org) return fail(404, "org_not_found", "No such org for your account.");
  if (roleRank(org.members[uid].role) < roleRank("teacher")) {
    return fail(403, "teacher_required", "Only org teachers/admins can manage cohort membership.");
  }
  const cohort = org.cohorts[String(cohortId || "")];
  if (!cohort) return fail(404, "cohort_not_found", "No such cohort in this org.");
  if (!Array.isArray(memberIds)) return fail(400, "invalid_members", "memberIds must be an array of user ids");
  const requested = [...new Set(memberIds.map(realUserId).filter(Boolean))];
  if (requested.some((id) => !org.members[id])) {
    return fail(400, "cohort_member_not_in_org", "Cohort members must already be org members; add them to the org first.");
  }
  cohort.memberIds = requested;
  persist();
  return { ok: true, org: orgView(org, uid), cohort: { ...cohort, memberIds: [...cohort.memberIds] } };
}

/** Test seam. */
export function _resetOrgsForTests() {
  orgs.clear();
  hydratedFrom = null;
}
