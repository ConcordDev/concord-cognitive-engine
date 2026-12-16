// server/lib/collab-acl.js
//
// The collab-room kind's adoption of the platform ACL (artifact-acl.js) —
// the Collab migration build (FIX-collab-001, Lead determination at fleet
// log 38,193: Collab's admission and levels migrate onto the one platform
// model; the domain-local membership rows do not satisfy the ruling).
//
// The pattern is the dtu kind's (lib/dtu-acl.js): the domain registers an
// owner resolver for its kind at wiring time, and admission resolves
// through the model's levelFor — owner via the resolver, everyone else
// via an active grant in artifact_grants.
//
// Level mapping: the platform vocabulary is view / edit. Collab's local
// tiers are view < comment < edit; comment maps to a view grant, with the
// discussion capability itself carried on the membership row (see
// roomAccess in domains/collab.js). Comment is neither escalated to edit
// nor dropped — its fate is a founder question (queue item 30), not a
// build input.
//
// Every entry point here fails soft: no db, no table, or a model error
// yields null / { ok: false } and the caller falls back to the membership
// row, so a partial boot behaves exactly as the rooms did before the
// migration existed.

import { createArtifactAcl, registerArtifactOwnerResolver } from "./artifact-acl.js";

export const COLLAB_ROOM_ACL_KIND = "collab-room";

export function defaultCollabAclDb() {
  return globalThis._concordSTATE?.db || globalThis._concordDB || null;
}

let _acl = null;
let _aclDb = null;
/** The artifact-acl manager bound to `db` (cached per handle), or null. */
export function getCollabAcl(db) {
  if (!db) return null;
  if (_acl && _aclDb === db) return _acl;
  try {
    _acl = createArtifactAcl(db, {});
    _aclDb = db;
  } catch {
    return null;
  }
  return _acl;
}

/** Collab tier -> platform level. edit stays edit; view and comment are view. */
export function collabTierToAclLevel(tier) {
  return tier === "edit" ? "edit" : "view";
}

let _installed = false;
/**
 * Register the collab-room kind's owner resolver. The domain passes its
 * own room finder (roomId -> ownerId | null) so this lib never reaches
 * into domain state. Idempotent.
 */
export function installCollabAclWiring(ownerLookup) {
  if (_installed) return;
  if (typeof ownerLookup !== "function") return;
  _installed = true;
  registerArtifactOwnerResolver(COLLAB_ROOM_ACL_KIND, (id) => {
    try {
      return ownerLookup(id) || null;
    } catch {
      return null;
    }
  });
}

/** The caller's effective platform level on a room: owner | edit | view | null. */
export function collabRoomLevel(roomId, userId, db) {
  if (!userId || userId === "anon") return null;
  const acl = getCollabAcl(db || defaultCollabAclDb());
  if (!acl) return null;
  try {
    return acl.levelFor(COLLAB_ROOM_ACL_KIND, roomId, userId);
  } catch {
    return null;
  }
}

/**
 * Whether the platform ACL can answer at all on this db (the
 * artifact_grants table exists). Distinguishes "the platform answered
 * with absence" (no grant — admission denied) from "the platform is
 * unavailable" (partial boot — the caller falls back to the row).
 */
export function collabAclAvailable(db) {
  const handle = db || defaultCollabAclDb();
  if (!handle || typeof handle.prepare !== "function") return false;
  try {
    return !!handle
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='artifact_grants'")
      .get();
  } catch {
    return false;
  }
}

/**
 * Whether any grant row (active or revoked) has ever existed for this
 * member on this room. The lazy-adoption gate: a pre-migration accepted
 * row with no grant history is adopted once; a grant that existed and
 * was revoked is never resurrected by adoption.
 */
export function collabRoomGrantEverExisted(roomId, userId, db) {
  const handle = db || defaultCollabAclDb();
  if (!handle || typeof handle.prepare !== "function") return false;
  try {
    return !!handle
      .prepare(
        "SELECT 1 FROM artifact_grants WHERE artifact_kind = ? AND artifact_id = ? AND grantee_id = ? LIMIT 1",
      )
      .get(COLLAB_ROOM_ACL_KIND, roomId, userId);
  } catch {
    return false;
  }
}

/** Issue (or re-level) the platform grant for an accepted member. Owner-issued. */
export function grantCollabRoom(roomId, ownerId, granteeId, tier, db) {
  const acl = getCollabAcl(db || defaultCollabAclDb());
  if (!acl || !ownerId || !granteeId) return { ok: false, error: "unavailable" };
  try {
    return acl.grant({
      kind: COLLAB_ROOM_ACL_KIND,
      id: roomId,
      granteeId,
      level: collabTierToAclLevel(tier),
      byUserId: ownerId,
    });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** Revoke a member's platform grant (decline, removal). Owner-issued. */
export function revokeCollabRoom(roomId, ownerId, granteeId, db) {
  const acl = getCollabAcl(db || defaultCollabAclDb());
  if (!acl || !ownerId || !granteeId) return { ok: false, error: "unavailable" };
  try {
    return acl.revoke({
      kind: COLLAB_ROOM_ACL_KIND,
      id: roomId,
      granteeId,
      byUserId: ownerId,
    });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
