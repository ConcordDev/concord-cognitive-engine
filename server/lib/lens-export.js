// server/lib/lens-export.js
//
// Q79: the shared top-bar Export must download the lens's REAL data.
//
// The generic artifact store (STATE.lensArtifacts, read by lens.list)
// is only half of what a lens holds: many lenses keep their records in
// per-domain state (Calendar's events live in STATE.calendarLens), so
// an artifacts-only export is hollow — an honest empty notice when the
// store is empty, a misleading partial bundle when it is not. And the
// store can contain dispatcher scaffolding rows (type "domain_action",
// minted by a legacy path) that are invocation plumbing, never user
// data; exporting them produced the "Copy of undefined" garbage rows.
//
// This module is the export-side fix, deliberately separate from
// lens.list (which other surfaces render from and whose contract does
// not change):
//   - collectLensExport merges (a) artifacts obtained through the
//     canonical lens.list macro — so the ownership/visibility rules are
//     reused, never duplicated — with scaffolding types filtered out,
//     and (b) rows from the domain's registered export provider.
//   - A domain adopts state-backed export by registering a provider:
//     registerLensExportProvider(domain, (ctx) => rows). A provider
//     receives the caller's ctx and MUST scope rows to that caller.
//     Rows are export-shaped: { id, title, type, createdAt, updatedAt,
//     data }.
//   - The generic state leg below (exportCallerLensState) reads the
//     caller's raw state-bag records. When a provider's rows are the
//     lens's SANITIZED export basis (names/contacts/bodies/values
//     withheld), raw state rows riding beside them would silently undo
//     that basis in the same download (inheritance pilot AUDIT-2). Such
//     a provider registers the seam in the third argument:
//       { excludeStateLeg: true }        — provider rows are the whole
//                                          state export; no raw leg.
//       { sanitizeStateRow: (row, ctx) => row | null }
//                                        — redact each state row, or
//                                          return null to drop it.
//     A throwing sanitizer fails CLOSED: state rows are dropped and the
//     failure is reported as stateSanitizerError, never exported raw.
//     Providers that register neither keep the raw takeout leg exactly
//     as before — the seam is opt-in per lens.
//   - The result reports its provenance (sources + stateBacked) so the
//     UI can be honest about what an export does and does not include.

import { dtuMatchesDomain } from "./art-dtu-filter.js";
import { dtuListedOwner } from "./dtu-list-source.js";

const SCAFFOLDING_TYPES = new Set(["domain_action"]);

/**
 * Lenses verified to keep NO caller store anywhere (GB-1538 premise,
 * 2026-11-14): lattice presents brain/corpus data and has no domain
 * store or panel bag; narrative-walk's beats are an authored catalog.
 * (frontier left this set under FIX-frontier-003: the engine shell
 * now keeps a per-user run log — server/domains/frontier.js.)
 * For these lenses an empty export means the caller has nothing here —
 * the export must not claim panel records were excluded (the menu's
 * state-backed notice is the honest one). The set is named and closed:
 * a domain joins it only on a verified no-store premise.
 */
const NO_STORE_DOMAINS = new Set(["lattice", "narrative-walk", "ledger"]);

export function isNoStoreDomain(domain) {
  return NO_STORE_DOMAINS.has(domain);
}

/** A DTU may ride in this lens's export only when it is this domain, or untagged and not another lens's exhaust. */
export function dtuBelongsInLensExport(dtu, domain, callerId) {
  if (!dtu || typeof dtu !== "object") return false;
  // GB-1536 §4 follow-up (B8 D6 pointer, 2026-11-14): owner resolution
  // is the canonical dtuListedOwner chain (author‖ownerId‖userId‖
  // createdBy‖authorId‖creator_id) plus meta.ownerId — the same
  // resolution the artifacts leg (exportScoped) applies. The old
  // three-field chain misread author-stamped rows as ownerless, and
  // ownerless rows then RODE a personal export; under the office's
  // ownerless call (CB-0594) they FALL here too — a personal export
  // carries only the caller's own rows.
  const owner = dtuListedOwner(dtu) || dtu.meta?.ownerId || null;
  if (!owner || !callerId) return false;
  if (owner === "system") return false;
  if (String(owner) !== String(callerId)) return false;
  const tagged = String(dtu.domain || dtu.meta?.lens || dtu.machine?.kind || dtu.kind || "").trim();
  if (tagged) return dtuMatchesDomain(dtu, domain);
  const title = String(dtu.title || "");
  if (title.startsWith("Lens:")) return false;
  if (/chat context/i.test(title) && String(domain) !== "chat") return false;
  return true;
}

/**
 * Library membership for the dtus lens's export (MST-W1-23): the dtus
 * lens is the caller's DTU library, so its export is the caller's own
 * DTUs across every origin lens — real mints tag their ORIGIN lens in
 * meta.lens, never "dtus", so the domain-matched test above is
 * structurally empty over a full library. Same owner chain as
 * dtuBelongsInLensExport (canonical dtuListedOwner plus meta.ownerId);
 * system rows never ride a personal takeout.
 */
export function dtuBelongsInLibraryExport(dtu, callerId) {
  if (!dtu || typeof dtu !== "object") return false;
  const owner = dtuListedOwner(dtu) || dtu.meta?.ownerId || null;
  if (!owner || !callerId) return false;
  if (owner === "system") return false;
  return String(owner) === String(callerId);
}

const providers = new Map(); // domain -> { provider, excludeStateLeg, sanitizeStateRow }

export function registerLensExportProvider(domain, provider, options = {}) {
  if (!domain || typeof provider !== "function") return false;
  providers.set(domain, {
    provider,
    excludeStateLeg: options?.excludeStateLeg === true,
    sanitizeStateRow: typeof options?.sanitizeStateRow === "function" ? options.sanitizeStateRow : null,
  });
  return true;
}

export function hasLensExportProvider(domain) {
  return providers.has(domain);
}

export function _clearLensExportProvidersForTests() {
  providers.clear();
}

/** Keys that are indexes, caches, or shared rooms — never a user's records. */
const STRUCTURAL_STATE_KEYS = new Set([
  "seq", "seqs", "cache", "sharecache", "timers", "votes", "sharedvotes",
  "sharedboards", "voicerooms", "voicepeers", "overlayprefs", "participants",
]);

function exportActorId(ctx) {
  const id = ctx?.actor?.userId || ctx?.actor?.id || ctx?.userId || null;
  return id ? String(id) : null;
}

/**
 * Short bags whose key is not `<domain>Lens`. The records inside are still
 * caller-scoped by exportCallerLensState.
 */
const LENS_BAG_ALIASES = {
  creativewriting: "writingLens",
  construction: "conLens",
  insurance: "insLens",
  telecommunications: "telecom",
};

/**
 * Find `STATE.<domain>Lens` for "film-studios" / "filmStudiosLens" alike.
 * When that bag is absent, use a known alias (writingLens, conLens) or the
 * root maps named `<domain><CamelRest>` (sentinelCases). Returns null when
 * this domain keeps no such store.
 */
export function lensStateBag(state, domain) {
  if (!state || typeof state !== "object" || !domain) return null;
  const want = String(domain).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!want) return null;
  if (state instanceof Map) return null;
  for (const key of Object.keys(state)) {
    if (!/lens$/i.test(key)) continue;
    const stem = key.slice(0, -4).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (stem === want) return state[key];
  }
  const alias = LENS_BAG_ALIASES[want];
  if (alias && state[alias] && typeof state[alias] === "object") return state[alias];
  const prefixed = {};
  for (const key of Object.keys(state)) {
    if (typeof state[key] === "function") continue;
    const flat = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (flat === want) {
      const value = state[key];
      // A namesake object (cognitiveReplay) is the bag. A namesake Map
      // stays in the prefixed set so only the caller's bucket is read.
      if (value && typeof value === "object" && !(value instanceof Map) && !Array.isArray(value)) {
        return value;
      }
      prefixed[key] = value;
      continue;
    }
    if (key.length > want.length && key.toLowerCase().startsWith(want)) {
      const boundary = key[want.length];
      if (boundary === boundary.toUpperCase() && boundary !== boundary.toLowerCase()) {
        prefixed[key] = state[key];
      }
    }
  }
  return Object.keys(prefixed).length ? prefixed : null;
}

function isExportRecord(value) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value) || value instanceof Map || value instanceof Set) return false;
  return typeof value.id === "string" || typeof value.id === "number"
    || typeof value.title === "string" || typeof value.name === "string";
}

function plainRecord(rec) {
  const data = {};
  for (const [key, value] of Object.entries(rec)) {
    if (typeof value === "function") continue;
    if (value instanceof Map || value instanceof Set) continue;
    data[key] = value;
  }
  return data;
}

function rowFromRecord(rec, type) {
  const data = plainRecord(rec);
  return {
    // FIX-sub-worlds-008: records keyed by world_id (sub-worlds store
    // worlds) carry no `id` — without the fallback the state leg exported
    // them with id null, which collectLensExport's dedup cannot match
    // against the provider's rows, so the same world rode twice. The
    // fallback gives the row its real id, and the dedup then drops the
    // state-leg copy when the provider already carries the world.
    id: rec.id ?? rec.world_id ?? null,
    type: typeof type === "string" && type ? type : "record",
    title: (typeof rec.title === "string" && rec.title)
      || (typeof rec.name === "string" && rec.name)
      || (typeof rec.label === "string" && rec.label)
      || (typeof rec.latex === "string" && rec.latex)
      || (typeof rec.expression === "string" && rec.expression)
      || (typeof rec.thesis === "string" && rec.thesis)
      || (typeof rec.task === "string" && rec.task)
      || (typeof rec.word === "string" && rec.word)
      || (rec.id != null ? String(rec.id) : type),
    createdAt: rec.createdAt ?? rec.created_at ?? null,
    updatedAt: rec.updatedAt ?? rec.updated_at ?? rec.createdAt ?? rec.created_at ?? null,
    data,
  };
}

function recordsInBucket(bucket) {
  if (Array.isArray(bucket)) return bucket.filter(isExportRecord);
  if (bucket instanceof Map) return [...bucket.values()].filter(isExportRecord);
  if (isExportRecord(bucket)) return [bucket];
  // Gate 2 exporter family (CB-0808): a Map persisted and revived as a
  // plain object ({ id: record }) is the same collection in another
  // shape — its values are the records.
  if (bucket && typeof bucket === "object") return Object.values(bucket).filter(isExportRecord);
  return [];
}

/** A plain object whose values are records and which holds no list or
 * Map fields is a revived id-keyed Map (a caller's bucket persisted as
 * `{ serviceId: service }`), not a bucket object of named sub-lists. */
function isRecordCollection(value) {
  if (!value || typeof value !== "object" || value instanceof Map || Array.isArray(value)) return false;
  if (isExportRecord(value)) return false;
  const vals = Object.values(value);
  return vals.some((v) => isExportRecord(v))
    && !vals.some((v) => Array.isArray(v) || v instanceof Map);
}

/**
 * Panel records stored on `STATE.<domain>Lens` (per-user Map or owned
 * array). Only the caller's bucket is read. A map that is NOT keyed by
 * the caller — shared boards, rooms, other people's rows — contributes
 * nothing.
 */
export function exportCallerLensState(state, domain, ctx, limit = 1000) {
  const userId = exportActorId(ctx);
  if (!userId) return [];
  const bag = lensStateBag(state, domain);
  if (!bag || typeof bag !== "object") return [];
  const cap = Number.isFinite(limit) && limit > 0 ? limit : 1000;
  const rows = [];

  const take = (type, bucket) => {
    for (const rec of recordsInBucket(bucket)) {
      if (rows.length >= cap) return;
      rows.push(rowFromRecord(rec, type));
    }
  };

  // GB-1538 / FIX-math-007: some stores key a per-user bucket OBJECT
  // whose fields are the record lists (mathCAS: userId -> { history:
  // [entries] }) — one level deeper than a bucket of records. Descend
  // exactly one level: array and Map fields become record lists under
  // their field name. A bucket that IS a record keeps the single-record
  // path above (recordsInBucket), and a bucket whose fields hold no
  // record lists (workspace panel state, policy maps) yields nothing.
  const takeBucket = (type, bucket) => {
    if (!bucket || typeof bucket !== "object" || bucket instanceof Map || Array.isArray(bucket) || isExportRecord(bucket) || isRecordCollection(bucket)) {
      take(type, bucket);
      return;
    }
    for (const [subKey, subVal] of Object.entries(bucket)) {
      if (rows.length >= cap) return;
      // A descended field can itself be a revived Map: a plain object
      // of records where the live shape was Map<id, record>. Its
      // values are the list.
      const isPlainCollection = !!subVal && typeof subVal === "object" && !Array.isArray(subVal) && !(subVal instanceof Map);
      if (!Array.isArray(subVal) && !(subVal instanceof Map) && !isPlainCollection) continue;
      // The descended lists hold the store's own entry shape — math
      // history entries carry no id/title/name, so the record test in
      // recordsInBucket would refuse the very rows this descent exists
      // to reach. Any plain object in a descended list is a row; its
      // fields ride in data, and rowFromRecord shapes the envelope.
      const items = subVal instanceof Map ? [...subVal.values()] : Array.isArray(subVal) ? subVal : Object.values(subVal);
      for (const item of items) {
        if (rows.length >= cap) return;
        if (!item || typeof item !== "object" || Array.isArray(item) || item instanceof Map || item instanceof Set) continue;
        rows.push(rowFromRecord(item, subKey));
      }
    }
  };

  if (bag instanceof Map) {
    takeBucket("record", bag.get(userId));
    return rows;
  }

  for (const [key, value] of Object.entries(bag)) {
    if (rows.length >= cap) break;
    if (STRUCTURAL_STATE_KEYS.has(String(key).toLowerCase())) continue;
    if (value instanceof Map) {
      takeBucket(key, value.get(userId));
      continue;
    }
    if (Array.isArray(value)) {
      for (const rec of value) {
        if (rows.length >= cap) break;
        if (!isExportRecord(rec)) continue;
        const owner = rec.ownerId || rec.userId || rec.user_id || null;
        if (owner == null || String(owner) !== userId) continue;
        rows.push(rowFromRecord(rec, key));
      }
      continue;
    }
    if (value && typeof value === "object") {
      // Gate 2 exporter family (CB-0808): a sub-store persisted and
      // revived as a plain object is a userId-keyed Map in another
      // shape ({ userId: bucket }) — persistence does not preserve
      // Maps, and the panel stores (goalsLens, metaLens, ecoLens,
      // schemaLens, …) revive exactly like this. Read ONLY the
      // caller's bucket, the same discipline as value.get(userId) on
      // the live Map; a neighbour's bucket never rides. (The domains
      // defend their own accessors against this revival — goals.js §9
      // names it — the exporter read the raw store and skipped every
      // revived bucket whole, which is why persisted panels exported
      // nothing.)
      takeBucket(key, value[userId]);
    }
  }
  return rows;
}

function normalizeRow(row, domain) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id ?? null,
    domain,
    type: typeof row.type === "string" ? row.type : "record",
    title: typeof row.title === "string" ? row.title : (typeof row.name === "string" ? row.name : ""),
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? row.createdAt ?? null,
    data: row.data && typeof row.data === "object" ? row.data : row,
  };
}

/**
 * @param {object} deps
 * @param {(domain: string, action: string, input: object, ctx: object) => Promise<object>} deps.runMacro
 * @param {string} deps.domain
 * @param {object} deps.ctx - the caller's macro context (actor scoping rides on it)
 * @param {number} [deps.limit]
 */
export async function collectLensExport({ runMacro, domain, ctx, limit = 1000 }) {
  if (!domain) return { ok: false, error: "domain required" };
  if (typeof runMacro !== "function") return { ok: false, error: "run_macro_unavailable" };

  const listed = await runMacro("lens", "list", { domain, limit }, ctx);
  if (!listed || listed.ok === false) {
    return { ok: false, error: listed?.error || "lens_list_failed" };
  }
  const callerId = ctx?.actor?.userId || ctx?.actor?.id || null;
  const isActivityMint = (a) => {
    const from = a?.meta?.createdFrom;
    if (from === "dtu-auto-sync" || from === "integrity-repair") return true;
    if (typeof a?.id === "string" && a.id.startsWith("dtu_lens_")) return true;
    if (typeof a?.title === "string" && a.title.startsWith("Lens:")) return true;
    return false;
  };
  // Owner-scoped export contract (lens-export ruling, 2026-11-14 —
  // FIX-research-001 / FIX-export-011): a per-lens export is the
  // caller's own takeout, so this leg is scoped to caller-owned rows
  // via the canonical dtuListedOwner chain (plus meta.ownerId, where
  // artifacts stamp it). System rows never ride a personal export,
  // and another owner's row never rides, public or published — the
  // 2026-11-09 hotfix's blanket keep of "genuine non-activity public
  // catalog rows" is retired: it is what dumped 999 system feed
  // articles into a research export that should have carried the
  // user's references or nothing. The caller's own records ride at
  // any visibility. OWNERLESS ROWS FALL (office call, 2026-11-14,
  // B5's reading governs): the contract is the caller's own records,
  // and an ownerless row is not the caller's — the public catalog
  // stays browsable in-app; it is not a takeout. The activity-mint
  // filter below still applies on top (a caller-owned activity
  // mirror rides; anyone else's is already gone by this filter).
  const exportScoped = (a) => {
    const owner = dtuListedOwner(a) || a?.meta?.ownerId || null;
    if (!owner || owner === "system") return false;
    return !!(callerId && String(owner) === String(callerId));
  };
  const artifacts = (Array.isArray(listed.artifacts) ? listed.artifacts : [])
    .filter((a) => a && !SCAFFOLDING_TYPES.has(a.type))
    .filter(exportScoped)
    .filter((a) => {
      if (!isActivityMint(a)) return true;
      return !!(callerId && a.ownerId && a.ownerId === callerId && a.ownerId !== "system" && a.ownerId !== "anon");
    });

  let providerRows = [];
  let providerError = null;
  const providerEntry = providers.get(domain);
  const provider = providerEntry?.provider || null;
  if (provider) {
    try {
      const raw = await provider(ctx);
      providerRows = (Array.isArray(raw) ? raw : [])
        .map((r) => normalizeRow(r, domain))
        .filter(Boolean);
    } catch (err) {
      // A failing provider must not take the artifact export down with
      // it — but the failure is reported, never silently swallowed.
      providerError = err?.message || "export_provider_failed";
    }
  }

  // ── A4 Leg A: the caller's own canonical DTUs in this domain ──────
  // Work a user saves inside a lens (SaveAsDtuButton / recordKeep →
  // dtu.create) is a canonical DTU: it is neither a lens artifact nor a
  // provider row, so a two-source export told the user "this lens has
  // no saved data" over their own saved work (Transfer F9 + its ↓.dtu
  // recurrences). The canonical list macro already owns the visibility
  // rules (mine = the caller's own, any scope; domain via
  // dtuMatchesDomain) — reuse them, never duplicate them. A failing
  // dtu leg degrades to the two-source behaviour and is REPORTED in
  // sources, never silently swallowed.
  let dtuRows = [];
  let dtuError = null;
  try {
    // MST-W1-23: the dtus lens is the caller's DTU LIBRARY — its content
    // is the caller's own DTUs across every origin lens. Real mints tag
    // their origin lens (meta.lens), never "dtus", so a domain-filtered
    // list is structurally empty over a full library (the lens-dtus
    // export ERROR: a library full of DTUs exported nothing). The
    // library leg lists mine unfiltered and applies the owner-only
    // membership test; every other lens keeps the domain-matched leg.
    const isLibrary = domain === "dtus";
    const mine = await runMacro("dtu", "list", isLibrary ? { mine: true, limit } : { domain, mine: true, limit }, ctx);
    const list = Array.isArray(mine?.dtus) ? mine.dtus : (Array.isArray(mine?.items) ? mine.items : []);
    const seen = new Set([...artifacts, ...providerRows].map((r) => r?.id).filter(Boolean));
    dtuRows = list
      .filter((d) => d && d.id && !seen.has(d.id) && (isLibrary ? dtuBelongsInLibraryExport(d, callerId) : dtuBelongsInLensExport(d, domain, callerId)))
      .map((d) => normalizeRow({
        id: d.id,
        type: "dtu",
        title: typeof d.title === "string" ? d.title : "",
        createdAt: d.createdAt ?? null,
        data: {
          title: typeof d.title === "string" ? d.title : "",
          tags: Array.isArray(d.tags) ? d.tags : [],
          summary: (typeof d.human?.summary === "string" && d.human.summary)
            || (typeof d.cretiHuman === "string" ? d.cretiHuman : ""),
          content: typeof d.content === "string" ? d.content : "",
          // meditation-001 leg 2: the lenses' own mints keep the user's
          // payload in meta (the meditation journal at meta.session.journal,
          // a cooking recipe at meta.cook.recipe). An owner's takeout of
          // their own DTU carries meta with it, or that text is silently
          // missing from their export.
          ...(d.meta && typeof d.meta === "object" && !Array.isArray(d.meta) ? { meta: d.meta } : {}),
        },
      }, domain))
      .filter(Boolean);
  } catch (err) {
    dtuError = err?.message || "dtu_list_failed";
  }

  // Panel records that live in STATE.<domain>Lens rather than the
  // artifact store. Caller-scoped. Deduped against provider rows so a
  // domain that already registers a provider is not exported twice.
  // Provider seam (AUDIT-2): excludeStateLeg drops this raw leg whole
  // (provider rows are the sanitized basis); sanitizeStateRow redacts
  // or drops each row. A throwing sanitizer fails closed — the raw
  // rows are dropped and stateSanitizerError reports why.
  const seen = new Set(
    [...artifacts, ...providerRows, ...dtuRows].map((r) => r?.id).filter((id) => id != null),
  );
  let stateRows = [];
  let stateSanitizerError = null;
  if (!providerEntry?.excludeStateLeg) {
    stateRows = exportCallerLensState(globalThis._concordSTATE, domain, ctx, limit)
      .map((r) => normalizeRow(r, domain))
      .filter((r) => r && (r.id == null || !seen.has(r.id)));
    if (providerEntry?.sanitizeStateRow) {
      try {
        const sanitized = [];
        for (const row of stateRows) {
          const out = await providerEntry.sanitizeStateRow(row, ctx);
          if (out == null) continue;
          const normalized = normalizeRow(out, domain);
          if (normalized) sanitized.push(normalized);
        }
        stateRows = sanitized;
      } catch (err) {
        stateRows = [];
        stateSanitizerError = err?.message || "state_sanitizer_failed";
      }
    }
  }

  const rows = [...artifacts, ...providerRows, ...stateRows, ...dtuRows];
  return {
    ok: true,
    domain,
    artifacts: rows,
    total: rows.length,
    sources: {
      artifacts: artifacts.length,
      stateRecords: providerRows.length + stateRows.length,
      ownDtus: dtuRows.length,
    },
    stateBacked: Boolean(provider) || lensStateBag(globalThis._concordSTATE, domain) != null || NO_STORE_DOMAINS.has(domain),
    ...(providerError ? { providerError } : {}),
    ...(dtuError ? { dtuError } : {}),
    ...(stateSanitizerError ? { stateSanitizerError } : {}),
  };
}
