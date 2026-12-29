/**
 * By-id DTU read gate.
 *
 * This is the private/user-scoped half of `userVisibleDTUs` in server.js
 * (the filter GET /api/dtus already applies). By-id reads must use the same
 * predicate: a DTU with privacy private/followers-only, scope "user", or
 * visibility "private" is readable only by its owner.
 *
 * Not `canViewDtu` (lib/federation.js). That helper also denies legacy
 * unscoped DTUs the anonymous list still returns, and it grants an
 * admin/owner/founder/sovereign bypass the list does not. Wiring it here
 * would change what public and null-visibility DTUs return.
 *
 * Followers-only matches the list: owner-only. There is no followers-graph
 * check on the list, so by-id reads do not invent one.
 *
 * Server-internal callers (ctx.internal / actor.internal, the makeInternalCtx
 * stamp) bypass this gate. An HTTP request never carries that stamp.
 */
import { isQuarantined } from "./dtu-quarantine.js";

// DTU kinds that hold a user's own work and are private unless marked otherwise.
const PRIVATE_BY_DEFAULT_KINDS = new Set(["code_snippet", "code_snapshot_bundle"]);

export function privateDtuHiddenFrom(d, viewerId) {
  if (!d || typeof d !== "object") return true;
  // meta.hidden rows (seed-trimmed corpus, chat-input captures) are
  // hidden from every surface this gate guards, owner included.
  // Server-internal callers bypass the gate by stamp, not by viewer.
  if (d.meta && typeof d.meta === "object" && d.meta.hidden === true) return true;
  const isPrivate =
    // quarantine:* rows are never public or listed (owner-only).
    isQuarantined(d) ||
    // A user-sourced row with no visibility set is private.
    ((d.visibility == null || d.visibility === "") && typeof d.source === "string" && (d.source === "user" || d.source.startsWith("user:"))) ||
    // A saved code snippet / snapshot with no visibility is private too
    // (rows saved before code.js stamped visibility "private", GB-1536).
    ((d.visibility == null || d.visibility === "") && PRIVATE_BY_DEFAULT_KINDS.has(d.machine?.kind)) ||
    d.privacy === "private" ||
    d.privacy === "followers-only" ||
    d.scope === "user" ||
    d.visibility === "private" ||
    // meta.visibility is the lens-side convention; honour it when no
    // top-level visibility overrides it.
    ((d.visibility == null || d.visibility === "") && d.meta?.visibility === "private");
  if (!isPrivate) return false;
  // creator_id last, as dtuListedOwner reads it: older code-lens rows carry only that.
  const owner = d.author || d.ownerId || d.userId || d.createdBy || d.creator_id;
  // FIX-platform-001: viewerId may carry every id form the session
  // stamps (see viewerIdFormsFromCtx). A row is the viewer's own when
  // its owner matches ANY form — create stamps ownerId from
  // actor.userId while list reads resolve actor.id first, and for
  // accounts whose two forms differ (e.g. username-id accounts) the
  // single-form compare hid the owner's own rows from every list.
  const forms = (Array.isArray(viewerId) ? viewerId : [viewerId]).filter((v) => v && v !== "anon");
  if (!forms.length) return true;
  return !forms.includes(owner);
}

/**
 * Viewer id for a macro ctx or an Express req.
 * Prefers actor.id (what dtu.list uses). Falls back to a real actor.userId
 * so owner-scoped callers that only stamp userId can still read their own
 * DTUs. The makeCtx anonymous placeholder "anon" is not a viewer.
 */
export function viewerIdFromCtx(ctx) {
  if (!ctx) return null;
  const actor = ctx.actor || null;
  const id = actor?.id || actor?.odId || ctx.user?.id || null;
  if (id) return id;
  const uid = actor?.userId || ctx.user?.userId;
  if (uid && uid !== "anon") return uid;
  return null;
}

/**
 * FIX-platform-001: every distinct id form the session stamps for the
 * viewer (actor.id / odId / userId and the ctx.user mirrors), in
 * viewerIdFromCtx's preference order. Owner checks in the list paths
 * compare against the whole set: dtu.create stamps ownerId from
 * `actor.userId || actor.id` — the opposite preference — so a viewer
 * whose forms differ would otherwise never match their own rows.
 */
export function viewerIdFormsFromCtx(ctx) {
  if (!ctx) return [];
  const actor = ctx.actor || null;
  const raw = [actor?.id, actor?.odId, ctx.user?.id, actor?.userId, ctx.user?.userId];
  const out = [];
  for (const v of raw) {
    if (v && v !== "anon" && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * FIX-platform-001-remainder2: complete a ctx form set from a user store
 * (a Map keyed by username whose rows carry id + username — the STATE.users
 * shape). The list surfaces complete the set from the account DB inside
 * server.js; surfaces that only hold STATE (the emergent macros) complete
 * it here, so a viewer whose ctx stamps one form still matches rows
 * stamped under their other form. Returns a new array; the input set is
 * not mutated. A form that resolves to no account row passes through
 * unchanged — completion is best-effort, never inventive.
 */
export function completeViewerFormsFromUsers(forms, users) {
  const out = Array.isArray(forms) ? [...forms] : [];
  if (!out.length || !users) return out;
  let acct = null;
  try {
    if (typeof users.get === "function") acct = users.get(out[0]) || null;
    if (!acct && typeof users.values === "function") {
      for (const u of users.values()) {
        if (u && (u.id === out[0] || u.username === out[0])) { acct = u; break; }
      }
    }
  } catch { /* best-effort */ }
  if (acct) {
    if (acct.id && !out.includes(acct.id)) out.push(acct.id);
    if (acct.username && !out.includes(acct.username)) out.push(acct.username);
  }
  return out;
}

// ── Platform-ACL grant consultation (ACL surfacing build) ─────────────
// The artifact-acl model's grants live behind a database handle this
// module deliberately does not own. The ACL wiring (lib/dtu-acl.js)
// installs a hook — (dtuId, viewerId) -> "view" | "edit" | "owner" |
// null — and a private DTU hidden by the predicate below becomes
// readable by an account holding a live grant on it. No hook
// installed (unit contexts, partial boots) means behaviour is
// byte-identical to before the surfacing existed.
let _grantReadHook = null;
export function setDtuGrantReadHook(fn) {
  _grantReadHook = typeof fn === "function" ? fn : null;
}

function authMode() {
  const raw = String(process.env.AUTH_MODE || "").toLowerCase().trim();
  if (raw === "public" || raw === "apikey" || raw === "jwt" || raw === "hybrid") return raw;
  if (raw) return "hybrid";
  const legacy = String(process.env.AUTH_ENABLED || "true").toLowerCase() === "true";
  return legacy ? "hybrid" : "public";
}

/** True when this caller may receive the DTU's content. */
export function ctxMayReadDtu(ctx, dtu) {
  if (ctx?.internal === true || ctx?.actor?.internal === true) return true;
  // Boot normalization stamps ownerless oracle answers (and other
  // non-public system rows) visibility "internal". Lists already drop
  // those. By-id reads must too, or the id is still a public oracle.
  // A server-internal caller above is exempt; an HTTP request is not.
  // Public system content (news, genesis, summaries) stays visibility
  // "public" and is unaffected.
  if (dtu?.visibility === "internal") return false;
  // AUTH_MODE=public is the solo notebook. dtu.create stamps those rows
  // ownerId "anon" and visibility private, and viewerIdFromCtx refuses to
  // treat "anon" as a viewer so hybrid anonymous reads stay closed. In
  // public mode that same anon is the owner, and a create that get cannot
  // read back is a phantom success. A row owned by a real user id stays
  // owner-only even in public mode.
  if (authMode() === "public") {
    const owner = dtu?.author || dtu?.ownerId || dtu?.userId || dtu?.createdBy || null;
    if (!owner || owner === "anon" || owner === "anonymous") return true;
  }
  if (!privateDtuHiddenFrom(dtu, viewerIdFromCtx(ctx))) return true;
  // The DTU is private and this viewer is not its owner. A live
  // platform-ACL grant (view or edit) is the one other way in; the
  // internal-visibility refusal above is NOT overridden by a grant.
  if (_grantReadHook && dtu?.id) {
    const viewerId = viewerIdFromCtx(ctx);
    if (viewerId) {
      try {
        const level = _grantReadHook(String(dtu.id), viewerId);
        if (level === "view" || level === "edit" || level === "owner") return true;
      } catch { /* a failing grant lookup fails closed */ }
    }
  }
  return false;
}

/**
 * Rebuild a DTU-shaped object from a dtu_store row so the private predicate
 * can run on sqlite-backed reads (export, attachments). `scope` is NOT copied
 * from the column: it defaults to 'global' and would disagree with a missing
 * in-memory scope. Visibility / privacy / owner are filled only when the
 * stored object lacks them.
 */
/**
 * Ids that are not a person. Stamping one of these as ownerId makes the
 * chat consent filter treat the DTU as world-readable (`anon` / `system` /
 * `founder`) or leaves it ownerless (`anonymous`).
 */
const NOT_AN_OWNER = new Set(["anon", "anonymous", "system", "founder"]);

/** A real requesting user, or null when the id is missing or a placeholder. */
export function realDtuOwnerId(userId) {
  if (typeof userId !== "string") return null;
  const id = userId.trim();
  if (!id || NOT_AN_OWNER.has(id)) return null;
  return id;
}

/**
 * Owner + private stamp for a DTU that captures someone's prompt.
 * Null when there is no real user — callers must not persist in that case
 * if the row would otherwise be anonymous-readable.
 */
export function privateOwnerStamp(userId) {
  const owner = realDtuOwnerId(userId);
  if (!owner) return null;
  return {
    ownerId: owner,
    author: owner,
    userId: owner,
    createdBy: owner,
    visibility: "private",
    privacy: "private",
    scope: "user",
  };
}

/**
 * Mark `dtu` private. A real user id also becomes the owner. An existing
 * non-global scope (for example forge `local`) is left alone so list-scope
 * tests keep their contract. Returns false when no real owner was applied.
 */
export function applyPrivateOwner(dtu, userId) {
  if (!dtu || typeof dtu !== "object") return false;
  dtu.visibility = "private";
  dtu.privacy = "private";
  if (!dtu.scope || dtu.scope === "global") dtu.scope = "user";
  const owner = realDtuOwnerId(userId);
  if (!owner) return false;
  dtu.ownerId = owner;
  dtu.author = owner;
  dtu.userId = owner;
  dtu.createdBy = owner;
  return true;
}

export function dtuFromStoreRow(row) {
  if (!row || typeof row !== "object") return null;
  let obj = null;
  if (typeof row.data === "string") {
    try { obj = JSON.parse(row.data); } catch { obj = null; }
  } else if (row.data && typeof row.data === "object") {
    obj = row.data;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) obj = {};
  if (obj.visibility == null && row.visibility) obj.visibility = row.visibility;
  if (obj.privacy == null && row.privacy) obj.privacy = row.privacy;
  if (!obj.ownerId && !obj.author && !obj.userId && !obj.createdBy && row.owner_user_id) {
    obj.ownerId = row.owner_user_id;
  }
  return obj;
}
