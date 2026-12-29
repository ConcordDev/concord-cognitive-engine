// Sidecar list decisions and the paginated response shape.
// The Rust DTU sidecar caches SQLite on a ~2.5s refresh and has no write
// API, so a DTU created a second ago is missing from a q= search
// (_source: "dtu-sidecar", total: 0). Fall back to the in-process store
// for that miss. Do not treat an unknown index time as always stale —
// that would disable the sidecar for an unqueried anonymous list after
// every write. Owner vaults (mine), tag filters, and signed-in searches
// are different: an empty mine or a tag the sidecar cannot apply is not
// proof the vault is empty.

export const SIDECAR_REFRESH_MS = 3000;

/** Page size when GET /api/dtus omits limit. Explicit limits still clamp to MAX_LIST_LIMIT. */
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 5000;

export function resolveListLimit(raw) {
  if (raw == null || raw === "") return DEFAULT_LIST_LIMIT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_LIST_LIMIT;
  return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.trunc(n)));
}

/** Same owner chain as privateDtuHiddenFrom, plus authorId from the paginated route. */
export function dtuListedOwner(d) {
  if (!d || typeof d !== "object") return null;
  // GB-1536: creator_id is the LAST fallback — the code lens stamped its
  // snippet/snapshot owner only there, so without it every DTU list /
  // visibility / export path treated a saved snippet as ownerless.
  return d.author || d.ownerId || d.userId || d.createdBy || d.authorId || d.creator_id || null;
}

/** Comma-separated or array tag filter. Empty means no tag constraint. */
export function tagFilterTerms(raw) {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  }
  const s = String(raw || "").trim();
  if (!s) return [];
  return s.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
}

/**
 * Kinds that are bookkeeping, not something a person saved.
 * chat_output and chat_mega are automatic replies. user_forged is a
 * person asking to keep a message, so it stays listed.
 */
export const LIST_HIDDEN_KINDS = new Set([
  "shadow",
  "pattern_shadow",
  "repair_record",
  "royalty_record",
  "session_context",
  "linguistic_map",
  "audit_trail",
  "system_metric",
  "repair_dtu",
  "client_error",
  "chat_output",
  "chat_mega",
  // Lens exhaust: the provenance pointer a lens artifact create/update/
  // run/export emits (server.js _lensEmitDTU). Bookkeeping, not
  // something a person saved — the export mirror and the integrity
  // check already treat it that way. It stays in the store, linked
  // from its artifact and reachable via dtu.search; it just stops
  // masquerading as a user record in vault/corpus lists, where one
  // artifact's lifecycle otherwise reads as many records (FIX-science-003).
  "lens_exhaust",
]);

/** True when a vault or corpus list should omit this row. */
export function dtuExcludedFromUserList(d) {
  if (!d || typeof d !== "object") return true;
  if (d.meta && typeof d.meta === "object" && d.meta.hidden === true) return true;
  if (String(d.tier || "").toLowerCase() === "shadow") return true;
  const tags = Array.isArray(d.tags) ? d.tags : [];
  if (tags.some((t) => String(t).trim().toLowerCase() === "shadow")) return true;
  const kind = String(d.machine?.kind || "").toLowerCase();
  return LIST_HIDDEN_KINDS.has(kind);
}

/** OR match, case-insensitive, against d.tags. */
export function dtuMatchesTagFilter(d, terms) {
  if (!terms || terms.length === 0) return true;
  const have = new Set((Array.isArray(d?.tags) ? d.tags : []).map((t) => String(t).trim().toLowerCase()));
  return terms.some((t) => have.has(t));
}

export function noteDtuWrite(now = Date.now()) {
  globalThis._dtuLastWriteAt = now;
  return now;
}

/**
 * FIX-platform-001-sidecar-merge: union several per-viewer-form sidecar
 * list bodies into one body with the single-call shape. The sidecar
 * compares ownership against ONE viewer string, so a viewer whose rows
 * are stamped under several id forms (create stamps actor.userId; other
 * paths stamp the account id) is served once per form and the results
 * are merged here: dedup by id (first form's copy wins), newest first
 * (the in-process comparator), total = the distinct row count, and
 * consolidatedVisible only when every per-form body carries it (the
 * merged body must not claim an exemption a partial body lacked).
 */
export function mergeSidecarListBodies(bodies) {
  const seen = new Set();
  const dtus = [];
  let consolidatedVisible = bodies.length > 0;
  for (const body of bodies) {
    if (!body || body.ok !== true || !Array.isArray(body.dtus)) return { ok: false, error: "sidecar_form_call_failed" };
    if (body.consolidatedVisible !== true) consolidatedVisible = false;
    for (const d of body.dtus) {
      if (!d || !d.id || seen.has(d.id)) continue;
      seen.add(d.id);
      dtus.push(d);
    }
  }
  dtus.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return { ok: true, dtus, total: dtus.length, consolidatedVisible };
}

export function sidecarListTotal(body) {
  const items = Array.isArray(body?.dtus) ? body.dtus : [];
  const reported = Number(body?.total);
  if (Number.isFinite(reported) && reported > 0) return reported;
  if (items.length > 0) return items.length;
  return Number.isFinite(reported) ? reported : items.length;
}

/**
 * The sidecar counts and pages before Node applies domain/kind.
 * A filtered total is valid only when this body is the entire candidate
 * set: offset 0 and every reported row is present. A partial page cannot
 * be recounted.
 */
export function sidecarCandidatePageIsComplete(body, offset = 0) {
  const start = Number(offset);
  if (!Number.isFinite(start) || start !== 0) return false;
  const rows = Array.isArray(body?.dtus) ? body.dtus.length : 0;
  return rows >= sidecarListTotal(body);
}

/**
 * True when the sidecar body must be ignored and STATE.dtus used instead.
 * Empty hits with a query are a stale cache, not an empty vault.
 * An unqueried anonymous list does not fall back — that would disable the
 * sidecar after every write. mine/tag/signed-in search do fall back,
 * because the sidecar drops a brand-new private row and has no tag param.
 */
/**
 * True when this sidecar body may be missing visible megas/hypers.
 * #1542 exempted tier mega/hyper from the system-source filter in
 * userVisibleDTUs (they inherit source/creatorType "system" from the members
 * they absorb). A sidecar binary built before that hides every one of them,
 * so GET /api/dtus?tier=mega returned 0 whenever the sidecar served the list
 * (and the in-memory path, used under event-loop lag, returned them). A
 * sidecar with the same exemption marks its list bodies consolidatedVisible.
 * Only lists that can contain megas/hypers (tier any/mega/hyper, not mine)
 * are affected.
 */
export function sidecarMayHideConsolidated(body, tier = "") {
  if (body && body.consolidatedVisible === true) return false;
  const t = String(tier || "").toLowerCase();
  return t === "any" || t === "mega" || t === "hyper";
}

export function shouldFallbackFromSidecarList(body, {
  q = "",
  tag = "",
  mine = false,
  viewer = "",
  lastWriteAt = 0,
  now = Date.now(),
  tier = "",
} = {}) {
  const query = String(q || "").trim();
  const tagSet = String(tag || "").trim();
  const mineOnly = mine === true || mine === "true";
  // An owner vault (mine) holds no ownerless system megas, so an old sidecar
  // loses nothing there.
  if (!mineOnly && sidecarMayHideConsolidated(body, tier)) return true;
  const viewerId = viewer && viewer !== "anon" ? String(viewer) : "";
  const items = Array.isArray(body?.dtus) ? body.dtus : [];
  const wrote = Number(lastWriteAt) || 0;
  const indexedThrough = Number(body?.indexedThrough);
  const indexStale = () => {
    if (!wrote) return false;
    if (Number.isFinite(indexedThrough) && indexedThrough < wrote) return true;
    if (!Number.isFinite(indexedThrough) && (now - wrote) < SIDECAR_REFRESH_MS) return true;
    return false;
  };

  if (tagSet) return true;
  if (mineOnly && items.length === 0) return true;
  // Sidecar q= searches title/tags/creti and hides a private row when the
  // viewer was dropped. A signed-in search has to see the owner's content.
  if (query && viewerId) return true;
  if (query) {
    if (items.length === 0) return true;
    if (indexStale()) return true;
    return false;
  }
  if (!mineOnly && !viewerId) return false;
  if (indexStale()) return true;
  // Owner already has cached rows, but a create from the last few seconds
  // is newer than every indexed createdAt.
  if (mineOnly && wrote && (now - wrote) < SIDECAR_REFRESH_MS) {
    let newest = 0;
    for (const d of items) {
      const t = Date.parse(d?.createdAt || d?.updatedAt || "");
      if (Number.isFinite(t) && t > newest) newest = t;
    }
    if (newest < wrote) return true;
  }
  return false;
}

export function dtuSearchHaystack(d) {
  const creti = typeof d?.creti === "string" ? d.creti : "";
  const parts = [
    d?.id,
    d?.title,
    d?.content,
    creti,
    d?.cretiHuman,
    d?.human?.summary,
    d?.summary,
    ...(Array.isArray(d?.tags) ? d.tags : []),
  ];
  return parts.filter((x) => typeof x === "string" && x).join(" ").toLowerCase();
}

export function dtuMatchesQuery(d, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  return dtuSearchHaystack(d).includes(q);
}

export function shapePaginatedBody(result) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const pagination = result?.pagination && typeof result.pagination === "object" ? result.pagination : {};
  const reported = Number(pagination.total);
  const total = Number.isFinite(reported) && reported > 0 ? reported : (items.length > 0 && (!Number.isFinite(reported) || reported === 0) ? items.length : (Number.isFinite(reported) ? reported : items.length));
  return {
    ok: true,
    ...result,
    items,
    dtus: items,
    total,
    hasMore: Boolean(pagination.hasNext),
    pagination: { ...pagination, total },
  };
}
