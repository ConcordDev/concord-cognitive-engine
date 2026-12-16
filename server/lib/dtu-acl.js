/**
 * DTU-kind wiring for the platform artifact ACL (ACL surfacing build).
 *
 * #1789 shipped the model (lib/artifact-acl.js) lib-resident: kinds
 * adopt it by registering an owner resolver, and surfaces call the
 * manager's grant/revoke/levelFor. Whiteboard adopted it for boards;
 * this module adopts it for the platform's own kind — the DTU — and
 * installs the grant consultations the two central DTU gates expose:
 *
 *   - lib/dtu-read-access.js (ctxMayReadDtu): a live view/edit grant
 *     opens a private DTU to its grantee on every by-id read path.
 *   - lib/dtu-ownership.js (dtuMutationDenial): a live edit grant
 *     allows updates (never deletes) by the grantee.
 *   - lib/media-dtu.js (canAccessMediaDTU): the media byte routes
 *     (/api/media/:id/stream, blob download) gate there, not through
 *     the read gate — a live grant admits the grantee to a private
 *     media DTU's bytes, and revoke closes the stream URL again.
 *
 * Ownership resolution agrees with the platform's own answers: the
 * canonical dtus table's creator_id, falling back to owner_user_id
 * (the auctions.js idiom), then the substrate record's owner fields
 * (author || ownerId || userId || createdBy — dtu-read-access's own
 * owner order). An id that resolves nowhere is not found: nothing can
 * be granted on it (the model fails closed).
 */
import { createArtifactAcl, registerArtifactOwnerResolver } from "./artifact-acl.js";
import { setDtuGrantReadHook } from "./dtu-read-access.js";
import { setDtuGrantEditHook } from "./dtu-ownership.js";
import { setMediaGrantHook } from "./media-dtu.js";

export const DTU_ACL_KIND = "dtu";

export function defaultAclDb() {
  return globalThis._concordSTATE?.db || globalThis._concordDB || null;
}

let _acl = null;
let _aclDb = null;
/** The artifact-acl manager bound to `db` (cached per handle), or null. */
export function getDtuAcl(db) {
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

function substrateDtu(dtuId) {
  const store = globalThis._concordSTATE?.dtus || globalThis.STATE?.dtus || null;
  if (!store || typeof store.get !== "function") return null;
  try {
    return store.get(dtuId) || null;
  } catch {
    return null;
  }
}

/** Who owns this DTU, per the canonical table, then the substrate. */
// Prepared statements for the canonical-table lookups, cached per db
// handle (GB-1690): the grant hook consults the owner resolver once
// per scanned DTU, and preparing a statement per call multiplied
// across every large scan. Same queries, same order — SQL canonical
// first, substrate fallback — with the prepare cost paid once.
const _dtuStmtsByDb = new WeakMap();
function dtuStmts(handle) {
  let entry = _dtuStmtsByDb.get(handle);
  if (entry !== undefined) return entry;
  try {
    entry = {
      byCreator: handle.prepare("SELECT creator_id FROM dtus WHERE id = ?"),
      byOwner: handle.prepare("SELECT owner_user_id FROM dtus WHERE id = ?"),
      byTitle: handle.prepare("SELECT title FROM dtus WHERE id = ?"),
    };
  } catch {
    entry = null; // no canonical table in this context
  }
  _dtuStmtsByDb.set(handle, entry);
  return entry;
}

export function resolveDtuOwnerId(dtuId, db) {
  if (typeof dtuId !== "string" || !dtuId) return null;
  const handle = db || defaultAclDb();
  if (handle) {
    const s = dtuStmts(handle);
    if (s) {
      try {
        const byCreator = s.byCreator.get(dtuId);
        if (byCreator?.creator_id) return byCreator.creator_id;
        const byOwner = s.byOwner.get(dtuId);
        if (byOwner?.owner_user_id) return byOwner.owner_user_id;
      } catch { /* fall through to the substrate */ }
    }
  }
  const d = substrateDtu(dtuId);
  if (d) return d.author || d.ownerId || d.userId || d.createdBy || null;
  return null;
}

/** A DTU's display title, canonical table first, substrate fallback. */
export function resolveDtuTitle(dtuId, db) {
  const handle = db || defaultAclDb();
  if (handle) {
    const s = dtuStmts(handle);
    if (s) {
      try {
        const row = s.byTitle.get(dtuId);
        if (row?.title) return row.title;
      } catch { /* fall through to the substrate */ }
    }
  }
  const d = substrateDtu(dtuId);
  return d?.title || d?.core?.title || null;
}

/** The caller's effective ACL level on a DTU: owner | edit | view | null. */
export function dtuGrantLevel(dtuId, userId, db) {
  if (!userId || userId === "anon") return null;
  const acl = getDtuAcl(db || defaultAclDb());
  if (!acl) return null;
  try {
    return acl.levelFor(DTU_ACL_KIND, dtuId, userId);
  } catch {
    return null;
  }
}

let _installed = false;
/**
 * Register the dtu kind's owner resolver and install the grant hooks
 * into the central DTU gates. Idempotent; called from the dtus
 * domain's registration (the whiteboard resolver registers the same
 * way, inside its domain).
 */
export function installDtuAclWiring() {
  if (_installed) return;
  _installed = true;
  registerArtifactOwnerResolver(DTU_ACL_KIND, (id) => resolveDtuOwnerId(id));
  setDtuGrantReadHook((dtuId, viewerId) => dtuGrantLevel(dtuId, viewerId));
  setDtuGrantEditHook((dtuId, userId) => dtuGrantLevel(dtuId, userId));
  setMediaGrantHook((dtuId, userId) => dtuGrantLevel(dtuId, userId));
}
