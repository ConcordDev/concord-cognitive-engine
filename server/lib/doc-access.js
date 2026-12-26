// server/lib/doc-access.js
//
// Who may open a live document. The live-editing layer (yjs-realtime.js)
// relays bytes for any (scope, docId) pair and knows nothing about who owns
// them, so knowing an id used to be enough to read or change the document.
// This is the one place that answers "may this account see or change it?",
// for the socket events, for joining the document's room, and for the collab
// actions themselves.
//
// Every rule fails closed: an unknown scope, a missing document or a missing
// account is no access.

export const DOC_TIER_RANK = Object.freeze({ view: 1, comment: 2, edit: 3 });

function mapGet(map, key) {
  return map && typeof map.get === "function" ? map.get(key) : undefined;
}

/**
 * What an account that is not listed on the document gets.
 *
 * Every document used to be stored with defaultTier "edit" at creation, so
 * that stored value does not show that the owner chose to open the document
 * to everyone. It counts only once the owner has set it (openChosen). "view"
 * and "comment" were only ever written by the owner, so those stand.
 */
export function docOpenTier(doc) {
  const tier = doc?.defaultTier;
  if (!(tier in DOC_TIER_RANK)) return null;
  if (tier === "edit" && doc.openChosen !== true) return null;
  return tier;
}

/** The account's tier on a collab document: "view" | "comment" | "edit" | null. */
export function collabDocTier(doc, userId) {
  if (!doc) return null;
  if (userId && doc.ownerId === userId) return "edit";
  const listed = userId && Object.hasOwn(doc.permissions || {}, userId) ? doc.permissions[userId] : null;
  return listed in DOC_TIER_RANK ? listed : docOpenTier(doc);
}

function workspaceRoomExists(db, id) {
  try { return !!db?.prepare("SELECT 1 FROM workspace_rooms WHERE id = ?").get(id); } catch { return false; }
}

// The collab domain owns the room membership rules (platform grants, the SQL
// read-back); it hands them over here instead of this file repeating them.
let _collabRoomTier = null;
export function setCollabRoomTierResolver(fn) {
  _collabRoomTier = typeof fn === "function" ? fn : null;
}

const asLevel = (tier) => (tier === "edit" ? "edit" : tier ? "view" : null);

function lawContractLevel(state, contractId, userId) {
  const contracts = state?.lawLens?.contracts;
  if (!contracts || typeof contracts.values !== "function") return null;
  if ((mapGet(contracts, userId) || []).some((c) => c?.id === contractId)) return "edit";
  // Someone the owner added to the contract's linked discussion document.
  for (const [ownerId, list] of contracts) {
    const contract = (list || []).find((c) => c?.id === contractId);
    if (!contract) continue;
    const linked = mapGet(state?.collabLens?.documents, contract.collabDocId);
    // Only the contract owner's own linked document can open the contract.
    return linked && linked.ownerId === ownerId ? asLevel(collabDocTier(linked, userId)) : null;
  }
  return null;
}

/**
 * "edit", "view" or null for a live document.
 * @param {{ state: object, db?: object, scope: string, docId: string, userId?: string }} q
 */
export function liveDocLevel({ state, db, scope, docId, userId }) {
  if (!userId || userId === "anon" || !scope || !docId) return null;
  const id = String(docId);
  switch (String(scope)) {
    case "collab:doc":
      return asLevel(collabDocTier(mapGet(state?.collabLens?.documents, id), userId));
    case "code:liveshare": {
      const session = mapGet(state?.codeLens?.liveSessions, id.toUpperCase());
      if (!session || session.status !== "open") return null;
      return session.participants?.some((p) => p.userId === userId) ? "edit" : null;
    }
    case "law:contract":
      return lawContractLevel(state, id, userId);
    case "workspace:room":
      // Shared rooms are open to any signed-in account that has the room's
      // id (see workspace-rooms.js), but the room has to exist.
      return workspaceRoomExists(db, id) ? "edit" : null;
    default:
      return null;
  }
}

const DOC_ROOM = /^(collab:doc|code:liveshare|law:contract):(.+)$/;

/**
 * Whether an account may listen on a document's realtime room. Rooms this
 * file has no rule for return true: the caller's other checks decide.
 */
export function docRoomAllowed({ state, db, room, userId }) {
  const doc = DOC_ROOM.exec(room);
  if (doc) return liveDocLevel({ state, db, scope: doc[1], docId: doc[2], userId }) !== null;
  const collabRoom = /^collab:room:(.+)$/.exec(room);
  if (collabRoom) return !!(userId && _collabRoomTier?.(collabRoom[1], userId));
  return true;
}

/**
 * Take sockets out of a room when their account no longer has access, so a
 * removed person stops receiving the document straight away.
 */
export function dropSocketsWithoutAccess(io, room, allowed) {
  const ids = io?.sockets?.adapter?.rooms?.get?.(room);
  if (!ids) return 0;
  let dropped = 0;
  for (const sid of [...ids]) {
    const socket = io.sockets.sockets?.get?.(sid);
    if (!socket || allowed(socket.data?.userId)) continue;
    socket.leave(room);
    dropped += 1;
  }
  return dropped;
}
