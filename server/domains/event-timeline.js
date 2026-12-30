// server/domains/event-timeline.js
//
// Sprint 8 — macro surface for the unified event timeline.
//
// The original surface (recent + stats) is read-only and plugged into
// publicReadDomains so the lens can poll without bearer auth. The
// activity-feed-parity sprint adds an investigable read surface:
//   - search       — full-text search across channel + payload
//   - range        — events for an arbitrary [from, to] window
//   - detail       — single-event drill-in (full payload + linked entities)
//   - timeseries   — per-channel time-bucketed counts (for sparklines)
//   - channels     — distinct channels seen in a window (filter chips)
//   - exportEvents — filtered events serialised to CSV / JSON
//   - saved views  — per-user persisted filter presets
//
// The lib helpers (listRecent / stats) only cover the first two macros;
// everything else queries event_timeline_log directly through ctx.db.
// All handlers are try/catch wrapped and return { ok: boolean, ... };
// they never throw.

const EXPORT_MAX_ROWS = 5000;
const SEARCH_MAX_ROWS = 500;

// Per-user saved filter presets live on the shared runtime STATE, nested
// under STATE.eventTimelineLens (the "eventTimelineLens" entry in
// lib/lens-state-persistence.js#LENS_STATE_KEYS) rather than a flat
// STATE.eventTimelineViews field. This matters: server.js#_serializeState()
// only writes the explicit LENS_STATE_KEYS-listed STATE.<x>Lens buckets to
// disk (server/lib/lens-state-persistence.js#serializeLensState) — a flat
// ad hoc STATE key is invisible to that whitelist and silently drops on
// every restart even though persistState() below calls the same debounced
// save. Keep this nested shape; don't flatten it back.
function savedViewsMap() {
  const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
  if (!STATE.eventTimelineLens) STATE.eventTimelineLens = { views: new Map() };
  if (!STATE.eventTimelineLens.views) STATE.eventTimelineLens.views = new Map();
  return STATE.eventTimelineLens.views;
}

function persistState() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}

function userIdOf(ctx) {
  return viewerIdFromCtx(ctx) || ctx?.userId || "anon";
}
function viewerForms(ctx) {
  const forms = viewerIdFormsFromCtx(ctx);
  if (ctx?.userId && !isPlaceholderUserId(ctx.userId) && !forms.includes(String(ctx.userId))) {
    forms.push(String(ctx.userId));
  }
  return forms;
}

function safeParse(s) {
  if (s == null) return null;
  try { return JSON.parse(s); } catch { return null; }
}

// Flatten a payload object to a single lowercase search haystack.
function payloadHaystack(payloadJson) {
  if (!payloadJson) return "";
  return String(payloadJson).toLowerCase();
}

// ── on_this_day helpers ──────────────────────────────────────────────
//
// `dtus.created_at` is NOT a single consistent format across the codebase
// (confirmed by direct grep, not assumed): the canonical `dtu.create` path
// (`economy/dtu-pipeline.js#nowISO()`) writes a TEXT UTC datetime string
// with milliseconds ("YYYY-MM-DD HH:MM:SS.sss"); several lib writers
// (`skill-progression.js`, `starter-content.js`, `embodied/dream-engine.js`)
// write a unix-seconds INTEGER via `Math.floor(Date.now()/1000)` or SQLite's
// `unixepoch()`; the migration-001 DEFAULT is `datetime('now')` (TEXT, no
// ms). Rather than trust one shape (which would silently drop real rows
// written by the other paths), normalize every row in JS.
function normalizeCreatedAt(raw) {
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  const s = String(raw).trim();
  if (!s) return null;
  // Plain unix-epoch digits, OR the "1689584400.0"-style shape SQLite
  // produces when a plain JS `number` (better-sqlite3 binds it as REAL by
  // default) is written into this TEXT-affinity column — confirmed by
  // direct runtime test, not assumed: TEXT affinity converts an inserted
  // REAL to its float-text form, so `Math.floor(Date.now()/1000)` passed
  // straight into `.run(...)` (the real shape several writers use, e.g.
  // skill-progression.js, starter-content.js) lands on disk as
  // "1689584400.0", not "1689584400". Both must parse as epoch seconds.
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  // SQLite TEXT datetime shapes: "YYYY-MM-DD HH:MM:SS[.sss]" (UTC, no
  // offset). Normalize to ISO-8601 with an explicit Z so Date.parse treats
  // it as UTC instead of guessing the local zone.
  let iso = s.includes("T") ? s : s.replace(" ", "T");
  if (!/Z$|[+-]\d\d:\d\d$/.test(iso)) iso += "Z";
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

// Day-of-year within a fixed leap reference year (2000) so Feb 29 sources
// are representable; used only for the circular distance in the optional
// dayWindow fuzz-match.
function dayOfYearUTC(month, day) {
  return Math.floor((Date.UTC(2000, month - 1, day) - Date.UTC(2000, 0, 1)) / 86400000);
}

function matchesDay(month, day, targetMonth, targetDay, window) {
  if (!window) return month === targetMonth && day === targetDay;
  const a = dayOfYearUTC(month, day);
  const b = dayOfYearUTC(targetMonth, targetDay);
  const diff = Math.abs(a - b);
  return Math.min(diff, 366 - diff) <= window;
}

// Best-effort short preview text pulled from whatever the row's data/body
// actually contains. Never invents content — empty string when there's
// nothing real to show.
function dtuPreview(row) {
  const raw = row.data || row.body_json || row.content;
  if (!raw) return "";
  try {
    const obj = JSON.parse(raw);
    if (typeof obj === "string") return obj.slice(0, 160);
    if (obj && typeof obj === "object") {
      const cand = obj.human || obj.summary || obj.text || obj.description || null;
      if (typeof cand === "string") return cand.slice(0, 160);
    }
    return "";
  } catch {
    // Not JSON — plain text content (e.g. dtu-pipeline's `content` column).
    return String(raw).slice(0, 160);
  }
}

import { guardAnonWrites } from "../lib/lens-authz.js";
import { stripIdentityFields, isAdminActor, isIdentityFieldKey, redactChannelName } from "../lib/mcp-public-tools.js";
import { isPlaceholderUserId, viewerIdFormsFromCtx, viewerIdFromCtx, foldMarkerToken, PUBLIC_MARKER_TOKENS } from "../lib/dtu-read-access.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
export default function registerEventTimelineMacros(register, deps) {
  register = guardAnonWrites(register); // anonymous callers can read, not write (lib/lens-authz.js)
  const { listRecent, stats } = deps;
  // Actor identity is operator-only on every timeline surface that
  // returns rows (recent/search/range/detail/exportEvents): authed
  // non-admin callers get actor-stripped rows, anonymous callers are
  // refused at the handler (auth required), admin/operator/internal
  // keep the raw rows.
  const _privileged = (ctx) => isAdminActor(ctx?.actor) || ctx?.internal === true || ctx?.actor?.internal === true;
  const _anonGate = (ctx) => {
    if (_privileged(ctx)) return null;
    // Every stamped id form counts (actor.id / odId / userId).
    return viewerForms(ctx).length ? null : { ok: false, reason: "auth_required" };
  };
  // Identity-bearing channel names redact structurally for
  // non-admin callers on every surface, aggregates included:
  // generic containers (group/thread/server/guild/conversation/
  // inbox/feed/stream/space/forum/people + chat/room/world/lens)
  // and identity prefixes, dot/colon/pipe/hash/space/underscore
  // separators, dotted names, dm suffixes, accent/ZWSP spellings
  // — legit labels preserved. See redactChannelName.
  const _redactChannel = (channel) => redactChannelName(channel);
  // Channel-filter oracle: filtering by an identity channel (or
  // its redacted bucket) matches nothing for non-admin callers —
  // the same uniform empty as a channel that does not exist.
  const _channelFilterBlocked = (ctx, channels) => {
    if (_privileged(ctx) || !Array.isArray(channels)) return false;
    return channels.some((c) => typeof c === "string"
      && (_redactChannel(c) !== c || c.includes("[redacted]")));
  };
  // World confidentiality. A world row (worlds / ugc_worlds) is
  // public when status or visibility says active/public/
  // published/open (trim/case-insensitive, draft+public counts)
  // and neither says private/hidden/archived/deleted/internal —
  // a hard-private row in either table wins over a public row in
  // the other. Owner spellings: owner_id, creator_id,
  // author_user_id, founder_id, owner, creator, author_id,
  // user_id, created_by, created_by_id, owner_user_id,
  // creator_user_id. No world row = ephemeral: acting there
  // grants only your OWN events, never another actor's.
  const _WORLD_OWNER_COLS = [
    "owner_id", "creator_id", "author_user_id", "founder_id",
    "owner", "creator", "author_id", "user_id", "created_by",
    "created_by_id", "owner_user_id", "creator_user_id",
  ];
  const _tableCols = (db, table) => {
    try { return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name)); }
    catch { return new Set(); }
  };
  const _worldTables = (db) => [
    { table: "worlds", idCol: "id", cols: _tableCols(db, "worlds") },
    { table: "ugc_worlds", idCol: "world_id", cols: _tableCols(db, "ugc_worlds") },
  ].filter((t) => t.cols.has(t.idCol));
  // SQL predicate for rows visible to a non-privileged caller:
  // no-world rows, own events, public worlds, owned worlds.
  // Private-world and foreign ephemeral rows are hidden on every
  // surface (recent/search/range/detail/nearby/export/stats/
  // channels/timeseries), filtered or not.
  const _foldRegistered = new WeakSet();
  const _ensureFoldFunction = (db) => {
    if (!db || _foldRegistered.has(db)) return true;
    try {
      db.function("concord_fold_marker", { deterministic: true },
        (v) => foldMarkerToken(v == null ? "" : String(v)));
      _foldRegistered.add(db);
      return true;
    } catch { return false; }
  };
  const _visiblePredicate = (ctx, db, prefix = "event_timeline_log.") => {
    if (_privileged(ctx)) return { sql: "1 = 1", params: [] };
    const forms = viewerForms(ctx);
    const params = [];
    const parts = [`${prefix}world_id IS NULL`, `${prefix}world_id = ''`];
    if (forms.length) {
      parts.push(`${prefix}actor_id IN (${forms.map(() => "?").join(",")})`);
      params.push(...forms);
    }
    const publicParts = [];
    const hardParts = [];
    const ownerParts = [];
    for (const { table, idCol, cols } of _worldTables(db)) {
      const pub = [];
      const hard = [];
      for (const c of ["status", "visibility"]) {
        if (!cols.has(c)) continue;
        // Same fold as DTU markers: unicode spaces, fullwidth,
        // homoglyph, combining and punctuation spellings of a
        // restrictive status hide; folded public/active/open
        // stay legit-visible. Registered as a deterministic
        // SQLite function so the predicate stays in SQL.
        const norm = _ensureFoldFunction(db)
          ? `concord_fold_marker(w.${c})`
          : `lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(coalesce(w.${c}, ''), char(8203), ''), char(8204), ''), char(8205), ''), char(8288), ''), char(65279), ''), char(173), ''), char(160), ' '), char(9), ' '), char(10), ' '), char(13), ' ')))`;
        const pubList = PUBLIC_MARKER_TOKENS.map((t) => `'${t}'`).join(",");
        pub.push(`${norm} IN (${pubList})`);
        // Structural vocabulary, most-restrictive across columns
        // AND tables: any non-empty status/visibility token that
        // is not a known public spelling (public/active/live/
        // open/published/global/visible, public-world/open-world)
        // hard-hides — closed/friends/member/invite/password/
        // protected/gated/paywall/premium/subscriber/registered/
        // admin/staff/authenticated/login and unknown values
        // alike — even against a public spelling in the other
        // column or the other table. Draft alone is lifecycle,
        // not confidentiality: draft+public stays visible.
        hard.push(`(${norm} <> '' AND ${norm} <> 'draft' AND ${norm} NOT IN (${pubList}))`);
      }
      if (pub.length) {
        publicParts.push(
          `EXISTS (SELECT 1 FROM ${table} w WHERE w.${idCol} = ${prefix}world_id AND (${pub.join(" OR ")}))`);
        hardParts.push(
          `EXISTS (SELECT 1 FROM ${table} w WHERE w.${idCol} = ${prefix}world_id AND (${hard.join(" OR ")}))`);
      }
      const ownerCols = _WORLD_OWNER_COLS.filter((c) => cols.has(c));
      if (ownerCols.length && forms.length) {
        ownerParts.push(
          `EXISTS (SELECT 1 FROM ${table} w WHERE w.${idCol} = ${prefix}world_id AND (${ownerCols.map((c) => `w.${c} IN (${forms.map(() => "?").join(",")})`).join(" OR ")}))`);
        for (let i = 0; i < ownerCols.length; i++) params.push(...forms);
      }
    }
    if (publicParts.length) {
      parts.push(`((${publicParts.join(" OR ")})${hardParts.length ? ` AND NOT (${hardParts.join(" OR ")})` : ""})`);
    }
    parts.push(...ownerParts);
    return { sql: `(${parts.join(" OR ")})`, params };
  };
  const _shapeRows = (ctx, rows) => {
    if (_privileged(ctx)) return rows;
    const shaped = stripIdentityFields(rows);
    const scrub = (row) => {
      if (row && typeof row === "object" && row.payload
          && typeof row.payload === "object" && !Array.isArray(row.payload)) {
        delete row.payload.id;
      }
    };
    if (Array.isArray(shaped)) shaped.forEach(scrub); else scrub(shaped);
    const redactChan = (row) => {
      if (row && typeof row === "object" && typeof row.channel === "string") {
        row.channel = _redactChannel(row.channel);
      }
    };
    if (Array.isArray(shaped)) shaped.forEach(redactChan); else redactChan(shaped);
    return shaped;
  };
  // Non-admin search/export matching is decided on STRIPPED
  // fields only, so identity values inside payloads cannot be
  // probed by query/count. Fast pre-check: a stripped match
  // implies the raw payload contains the query or the query is
  // part of the "[redacted]" placeholder.
  const _matchesStripped = (row, qLower) => {
    // Uniform work per examined row regardless of the query: a
    // query-dependent pre-check (raw includes) makes stem-dense
    // identity queries truncate on the deadline while nonexistent
    // queries scan clean — a truncated/timing oracle. Callers cap
    // examined payload bytes deterministically instead.
    const channelHit = String(_redactChannel(row.channel) || "")
      .toLowerCase().includes(qLower);
    const raw = String(row.payload_json || "");
    const payload = safeParse(raw);
    const stripped = payload && typeof payload === "object"
      ? stripIdentityFields(payload)
      : stripIdentityFields(raw);
    if (typeof stripped === "string") {
      return channelHit || stripped.toLowerCase().includes(qLower);
    }
    const stack = [stripped];
    while (stack.length) {
      const obj = stack.pop();
      if (!obj || typeof obj !== "object") continue;
      for (const k of Object.keys(obj)) {
        // A payload id is an identity reference, never a match.
        if (!Array.isArray(obj) && k.toLowerCase() === "id") continue;
        if (!Array.isArray(obj) && k.toLowerCase().includes(qLower)) return true;
        const v = obj[k];
        if (typeof v === "string") {
          if (v.toLowerCase().includes(qLower)) return true;
        } else if (typeof v === "number" || typeof v === "boolean") {
          if (String(v).toLowerCase().includes(qLower)) return true;
        } else if (v && typeof v === "object") {
          stack.push(v);
        }
      }
    }
    return channelHit;
  };

  // ── recent ──────────────────────────────────────────────────────────
  register("event_timeline", "recent", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    const limit = Math.min(500, Math.max(1, Number(input?.limit) || 100));
    if (_channelFilterBlocked(ctx, input?.channels)) {
      return { ok: true, count: 0, truncated: false, rows: [] };
    }
    try {
      const vis = _visiblePredicate(ctx, db);
      const where = [vis.sql];
      const params = [...vis.params];
      if (Array.isArray(input?.channels) && input.channels.length) {
        where.push(`channel IN (${input.channels.map(() => "?").join(",")})`);
        params.push(...input.channels);
      }
      if (input?.worldId) { where.push("world_id = ?"); params.push(input.worldId); }
      if (input?.sinceTs) { where.push("created_at >= ?"); params.push(Number(input.sinceTs)); }
      const fetched = db.prepare(`
        SELECT id, channel, world_id, actor_kind, actor_id,
               substr(payload_json, 1, 16384) AS payload_json, created_at
        FROM event_timeline_log
        WHERE ${where.join(" AND ")}
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `).all(...params, limit + 1);
      const truncated = fetched.length > limit;
      const rows = fetched.slice(0, limit)
        .map((r) => ({ ...r, payload: safeParse(r.payload_json) }));
      const shaped = _shapeRows(ctx, rows);
      return { ok: true, count: shaped.length, truncated, rows: shaped };
    } catch {
      return { ok: false, reason: "recent_failed" };
    }
  }, { note: "Recent timeline rows. Filter by channels[] / worldId / sinceTs." });

  // Merge aggregate rows under redacted channel names (non-admin),
  // keeping an honest distinct-original count per redacted bucket
  // (collision counts sum, attribution does not leak), bounded to
  // the top 50 buckets with a truncated flag.
  const _mergeChannels = (ctx, rows, valueKeys) => {
    if (_privileged(ctx)) {
      return { channels: rows.slice(0, 50), truncated: rows.length > 50 };
    }
    const byChannel = new Map();
    for (const r of rows) {
      const channel = _redactChannel(r.channel);
      const existing = byChannel.get(channel);
      if (!existing) {
        byChannel.set(channel, { ...r, channel, distinct_channels: 1 });
        continue;
      }
      existing.distinct_channels += 1;
      for (const k of valueKeys) {
        if (k === "last_seen") existing[k] = Math.max(existing[k] || 0, r[k] || 0);
        else existing[k] = (existing[k] || 0) + (r[k] || 0);
      }
    }
    const sorted = [...byChannel.values()]
      .sort((a, b) => (b.count || 0) - (a.count || 0)
        || String(a.channel).localeCompare(String(b.channel)));
    return { channels: sorted.slice(0, 50), truncated: sorted.length > 50 };
  };
  // Bounded aggregate query: group rows capped, totals/distinct
  // counted honestly in SQL over the visible predicate.
  const _aggregate = (db, ctx, { sinceTs, worldId, channels, lastSeen }) => {
    const vis = _visiblePredicate(ctx, db);
    const where = ["created_at >= ?", vis.sql];
    const params = [sinceTs, ...vis.params];
    if (worldId) { where.push("world_id = ?"); params.push(worldId); }
    if (Array.isArray(channels) && channels.length) {
      where.push(`channel IN (${channels.map(() => "?").join(",")})`);
      params.push(...channels);
    }
    const whereSql = where.join(" AND ");
    const totals = db.prepare(`
      SELECT COUNT(*) AS total, COUNT(DISTINCT channel) AS distinct_channels
      FROM event_timeline_log WHERE ${whereSql}
    `).get(...params);
    const rows = db.prepare(`
      SELECT channel, COUNT(*) AS count${lastSeen ? ", MAX(created_at) AS last_seen" : ""}
      FROM event_timeline_log
      WHERE ${whereSql}
      GROUP BY channel
      ORDER BY count DESC, channel ASC
      LIMIT 5001
    `).all(...params);
    const merged = _mergeChannels(ctx, rows, lastSeen ? ["count", "last_seen"] : ["count"]);
    return {
      total: totals?.total ?? 0,
      distinct_channels: totals?.distinct_channels ?? 0,
      channels: merged.channels,
      truncated: merged.truncated || rows.length > 5000,
    };
  };

  // ── stats ───────────────────────────────────────────────────────────
  register("event_timeline", "stats", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    const sinceTs = input?.sinceTs || (Math.floor(Date.now() / 1000) - 24 * 3600);
    if (_channelFilterBlocked(ctx, input?.channels)) {
      return { ok: true, sinceTs, total: 0, distinct_channels: 0, channels: [], truncated: false };
    }
    try {
      const agg = _aggregate(db, ctx, {
        sinceTs, worldId: input?.worldId || null,
        channels: input?.channels, lastSeen: false,
      });
      return { ok: true, sinceTs, ...agg };
    } catch {
      return { ok: false, reason: "stats_failed" };
    }
  }, { note: "Per-channel event counts in the given window (default last 24h)." });

  // ── channels ────────────────────────────────────────────────────────
  register("event_timeline", "channels", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const sinceTs = Number(input?.sinceTs) ||
        (Math.floor(Date.now() / 1000) - 7 * 24 * 3600);
      if (_channelFilterBlocked(ctx, input?.channels)) {
        return { ok: true, sinceTs, total: 0, distinct_channels: 0, channels: [], truncated: false };
      }
      const agg = _aggregate(db, ctx, {
        sinceTs, worldId: input?.worldId || null,
        channels: input?.channels, lastSeen: true,
      });
      return { ok: true, sinceTs, ...agg };
    } catch (err) {
      return { ok: false, reason: "channels_failed", error: String(err?.message || err) };
    }
  }, { note: "Distinct channels in a window with counts + last-seen timestamp." });

  // ── on_this_day ─────────────────────────────────────────────────────
  // WAVE4 (event-timeline row): "on this day" / "a year ago" over REAL
  // data, honestly. This is the DTU-scoped half of that gap, closed now:
  // for the calling user, find their own real `dtus` rows whose
  // created_at falls on today's month+day in a PRIOR year. Deterministic,
  // no fabrication — an empty result honestly means "you haven't composed
  // or authored anything on this date in a prior year," not "loading" or
  // a placeholder.
  //
  // Scope: `creator_id = caller` (their own corpus) AND `tier != 'shadow'`
  // — shadow-tier rows are federation-propagated signals from OTHER
  // users'/worlds' activity that merely touched this instance, not
  // something this user composed or authored, so they're excluded to keep
  // the "your own history" framing honest. regular/mega/hyper tiers all
  // count — a MEGA/HYPER consolidation is still built from this user's own
  // originals, and a system-composed-but-user-owned row (e.g. a `dream`
  // DTU from `embodied/dream-engine.js`, always inserted with
  // `creator_id = userId`) is honestly "composed for you, in your name,"
  // which is exactly the "composed/authored" framing this macro targets.
  //
  // GATED / NOT built here (documented, not silently dropped): a full
  // cross-source "a year ago" firehose — every socket-emitted event across
  // every lens (combat, quests, NPC activity, world state, not just DTUs)
  // — would read from `event_timeline_log`, but that table is capped at a
  // 14-day retention (`PRUNE_OLDER_THAN_SECONDS` in
  // `server/lib/event-timeline.js`) and swept by a heartbeat, so no
  // year-over-year data exists there to query. Building that surface for
  // real needs an explicit retention/storage decision (e.g. a dedicated
  // append-only timeline archive table with a multi-year TTL, or lifting
  // the 14-day cap for a sampled/summarized slice) — a real infra/cost
  // tradeoff, not a query-shape problem, so it's out of scope for this
  // macro. This on_this_day macro is the honest DTU-scoped close; the
  // firehose-wide version is future work gated on that storage decision.
  register("event_timeline", "on_this_day", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const forms = viewerForms(ctx);
    // Placeholder identities own nothing: anon/guest rows are never
    // served as "your history" to a placeholder caller.
    if (!forms.length && !_privileged(ctx)) {
      return { ok: false, reason: "auth_required" };
    }
    try {
      const nowMs = Number.isFinite(Number(input?.now)) ? Number(input.now) : Date.now();
      const nowDate = new Date(nowMs);
      const todayMonth = nowDate.getUTCMonth() + 1;
      const todayDay = nowDate.getUTCDate();
      const todayYear = nowDate.getUTCFullYear();
      // Optional fuzz-window (± N days, circular over the year) — default
      // 0 keeps the primary contract exact: today's month+day, no more.
      const dayWindow = Math.min(7, Math.max(0, Number(input?.dayWindow) || 0));
      const limit = Math.min(200, Math.max(1, Number(input?.limit) || 50));

      const rows = forms.length ? db.prepare(`
        SELECT id, type, title, substr(data, 1, 8192) AS data,
               substr(body_json, 1, 8192) AS body_json,
               substr(content, 1, 8192) AS content, created_at
        FROM dtus
        WHERE creator_id IN (${forms.map(() => "?").join(",")})
          AND (tier IS NULL OR tier != 'shadow')
        LIMIT 5001
      `).all(...forms) : [];

      const entries = [];
      for (const r of rows) {
        const ts = normalizeCreatedAt(r.created_at);
        if (ts == null) continue;
        const d = new Date(ts * 1000);
        const y = d.getUTCFullYear();
        if (y >= todayYear) continue; // strictly PRIOR years — never "today"
        const m = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        if (!matchesDay(m, day, todayMonth, todayDay, dayWindow)) continue;
        const shapedText = stripIdentityFields({
          title: r.title || null, preview: dtuPreview(r),
        });
        entries.push({
          id: r.id,
          kind: r.type || null,
          title: shapedText.title,
          createdAt: ts,
          yearsAgo: todayYear - y,
          preview: shapedText.preview,
        });
      }
      entries.sort((a, b) => b.createdAt - a.createdAt);
      const truncated = entries.length > limit;

      return {
        ok: true,
        month: todayMonth,
        day: todayDay,
        dayWindow,
        count: Math.min(entries.length, limit),
        truncated,
        entries: entries.slice(0, limit),
      };
    } catch (err) {
      return { ok: false, reason: "on_this_day_failed", error: String(err?.message || err) };
    }
  }, { note: "Real DTUs the caller created on today's month+day in a prior year. DTU-scoped; the full cross-source firehose version needs a retention/storage decision (see comment above) and is not built here." });

  // ── search ──────────────────────────────────────────────────────────
  // Full-text search across the channel name + serialised payload. SQLite
  // LIKE on payload_json — adequate for the substrate log scale.
  register("event_timeline", "search", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const q = String(input?.query || "").trim();
      if (q.length < 2) {
        return { ok: false, reason: "query_too_short", minLength: 2 };
      }
      const limit = Math.min(SEARCH_MAX_ROWS, Math.max(1, Number(input?.limit) || 100));
      if (_channelFilterBlocked(ctx, input?.channels)) {
        return { ok: true, query: q, count: 0, truncated: false, rows: [] };
      }
      const privileged = _privileged(ctx);
      const vis = _visiblePredicate(ctx, db);
      const where = [vis.sql];
      const params = [...vis.params];
      if (Array.isArray(input?.channels) && input.channels.length) {
        where.push(`channel IN (${input.channels.map(() => "?").join(",")})`);
        for (const c of input.channels) params.push(c);
      }
      if (input?.worldId) { where.push(`world_id = ?`); params.push(input.worldId); }
      if (input?.fromTs) { where.push(`created_at >= ?`); params.push(Number(input.fromTs)); }
      if (input?.toTs) { where.push(`created_at <= ?`); params.push(Number(input.toTs)); }
      if (privileged) {
        const like = `%${q.toLowerCase()}%`;
        where.unshift(`(LOWER(channel) LIKE ? OR LOWER(IFNULL(payload_json,'')) LIKE ? OR LOWER(IFNULL(actor_id,'')) LIKE ?)`);
        params.unshift(like, like, like);
        params.push(limit + 1);
        const candidates = db.prepare(`
          SELECT id, channel, world_id, actor_kind, actor_id, payload_json, created_at
          FROM event_timeline_log
          WHERE ${where.join(" AND ")}
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `).all(...params);
        const rows = candidates.slice(0, limit);
        return {
          ok: true, query: q, count: rows.length,
          truncated: candidates.length > limit,
          rows: _shapeRows(ctx, rows.map(r => ({ ...r, payload: safeParse(r.payload_json) }))),
        };
      }
      // Non-admin: fixed-window post-filter. The window (most
      // recent 5000 rows under the non-query filters) is scanned
      // and stripped in full regardless of match count, so an
      // identity-only query differs from a nonexistent one in
      // neither truncated flag nor timing class. truncated is
      // based on rows scanned, never on matches.
      const WINDOW = 5000;
      params.push(WINDOW + 1);
      const candidates = db.prepare(`
        SELECT id, channel, world_id, actor_kind, actor_id,
               substr(payload_json, 1, 16384) AS payload_json, created_at
        FROM event_timeline_log
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `).all(...params);
      let truncated = candidates.length > WINDOW;
      const qLower = q.toLowerCase();
      const rows = [];
      // Stem-scan deadline: the fixed window is scanned in full
      // regardless of matches, but per-row work is bounded — a
      // stem-dense corpus truncates honestly instead of burning
      // seconds, for identity and nonexistent queries alike.
      // Deterministic byte budget only: truncated shape cannot
      // depend on timing, cache state or query identity.
      let scannedBytes = 0;
      for (const r of candidates.slice(0, WINDOW)) {
        scannedBytes += String(r.payload_json || "").length
          + String(r.channel || "").length;
        if (scannedBytes > 524288) { truncated = true; break; }
        const matches = _matchesStripped(r, qLower);
        if (matches && rows.length < limit) rows.push(r);
      }
      return {
        ok: true, query: q, count: rows.length, truncated,
        rows: _shapeRows(ctx, rows.map(r => ({ ...r, payload: safeParse(r.payload_json) }))),
      };
    } catch (err) {
      return { ok: false, reason: "search_failed", error: String(err?.message || err) };
    }
  }, { note: "Full-text search across channel + payload + actor. query >= 2 chars." });

  // ── range ───────────────────────────────────────────────────────────
  // Events within an arbitrary [fromTs, toTs] window (unix seconds).
  register("event_timeline", "range", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const fromTs = Number(input?.fromTs);
      const toTs = Number(input?.toTs) || Math.floor(Date.now() / 1000);
      if (!Number.isFinite(fromTs) || fromTs <= 0) {
        return { ok: false, reason: "invalid_from" };
      }
      if (toTs < fromTs) {
        return { ok: false, reason: "invalid_range" };
      }
      const limit = Math.min(500, Math.max(1, Number(input?.limit) || 200));
      if (_channelFilterBlocked(ctx, input?.channels)) {
        return { ok: true, fromTs, toTs, count: 0, truncated: false, rows: [] };
      }
      const vis = _visiblePredicate(ctx, db);
      const where = [`created_at >= ?`, `created_at <= ?`, vis.sql];
      const params = [fromTs, toTs, ...vis.params];
      if (Array.isArray(input?.channels) && input.channels.length) {
        where.push(`channel IN (${input.channels.map(() => "?").join(",")})`);
        for (const c of input.channels) params.push(c);
      }
      if (input?.worldId) { where.push(`world_id = ?`); params.push(input.worldId); }
      params.push(limit + 1);
      const fetched = db.prepare(`
        SELECT id, channel, world_id, actor_kind, actor_id,
               substr(payload_json, 1, 16384) AS payload_json, created_at
        FROM event_timeline_log
        WHERE ${where.join(" AND ")}
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `).all(...params);
      const rows = fetched.slice(0, limit);
      return {
        ok: true,
        fromTs, toTs,
        count: rows.length,
        truncated: fetched.length > limit,
        rows: _shapeRows(ctx, rows.map(r => ({ ...r, payload: safeParse(r.payload_json) }))),
      };
    } catch (err) {
      return { ok: false, reason: "range_failed", error: String(err?.message || err) };
    }
  }, { note: "Events within an arbitrary [fromTs, toTs] unix-second window." });

  // ── detail ──────────────────────────────────────────────────────────
  // Single-event drill-in — full payload plus a "linked entities" pass
  // that pulls candidate identity references out of the payload and the
  // surrounding events in the same world within ±30s.
  register("event_timeline", "detail", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const id = Number(input?.id);
      if (!Number.isFinite(id) || id <= 0) return { ok: false, reason: "invalid_id" };
      const vis = _visiblePredicate(ctx, db);
      const row = db.prepare(`
        SELECT id, channel, world_id, actor_kind, actor_id,
               substr(payload_json, 1, 16384) AS payload_json, created_at
        FROM event_timeline_log WHERE id = ? AND ${vis.sql}
      `).get(id, ...vis.params);
      // Private-world / foreign ephemeral events read as not_found,
      // the same as an id that does not exist.
      if (!row) return { ok: false, reason: "not_found" };
      const payload = safeParse(row.payload_json);

      // Extract linked entity references from the payload: any string
      // value whose key looks like an id reference.
      const linked = [];
      if (payload && typeof payload === "object") {
        for (const [k, v] of Object.entries(payload)) {
          if (/id$/i.test(k) && (typeof v === "string" || typeof v === "number")
              && (_privileged(ctx) || (k !== "id" && !isIdentityFieldKey(k)))) {
            linked.push({ field: k, value: String(v) });
          }
        }
      }

      // Nearby context — events in the same world within ±30s.
      let nearby = [];
      try {
        const lo = row.created_at - 30;
        const hi = row.created_at + 30;
        nearby = db.prepare(`
          SELECT id, channel, world_id, actor_kind, actor_id, created_at
          FROM event_timeline_log
          WHERE created_at BETWEEN ? AND ?
            AND id != ?
            AND (world_id IS ? OR world_id = ?)
            AND ${vis.sql}
          ORDER BY created_at ASC, id ASC
          LIMIT 20
        `).all(lo, hi, id, row.world_id, row.world_id, ...vis.params);
      } catch { nearby = []; }

      return {
        ok: true,
        event: _shapeRows(ctx, { ...row, payload }),
        linkedEntities: linked,
        nearby: _shapeRows(ctx, nearby),
      };
    } catch (err) {
      return { ok: false, reason: "detail_failed", error: String(err?.message || err) };
    }
  }, { note: "Single-event drill-in: full payload, linked entity refs, ±30s nearby events." });

  // ── timeseries ──────────────────────────────────────────────────────
  // Per-channel time-bucketed counts — the input for trend sparklines.
  // Bounded: top channels by count, redacted buckets merged with
  // honest distinct counts, series capped at 50 + truncated flag.
  register("event_timeline", "timeseries", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const now = Math.floor(Date.now() / 1000);
      const windowSec = Math.min(30 * 24 * 3600, Math.max(3600, Number(input?.windowSec) || 24 * 3600));
      const buckets = Math.min(96, Math.max(6, Number(input?.buckets) || 24));
      const fromTs = now - windowSec;
      const bucketSec = Math.ceil(windowSec / buckets);
      const bucketStarts = [];
      for (let i = 0; i < buckets; i++) bucketStarts.push(fromTs + i * bucketSec);
      const channelFilter = Array.isArray(input?.channels) && input.channels.length
        ? input.channels : null;
      if (_channelFilterBlocked(ctx, channelFilter)) {
        return { ok: true, fromTs, toTs: now, bucketSec, buckets, bucketStarts, series: [], truncated: false };
      }
      const vis = _visiblePredicate(ctx, db);
      const where = [`created_at >= ?`, vis.sql];
      const params = [fromTs, ...vis.params];
      if (channelFilter) {
        where.push(`channel IN (${channelFilter.map(() => "?").join(",")})`);
        params.push(...channelFilter);
      }
      if (input?.worldId) { where.push(`world_id = ?`); params.push(input.worldId); }
      const whereSql = where.join(" AND ");
      const totals = db.prepare(`
        SELECT COUNT(*) AS total, COUNT(DISTINCT channel) AS distinct_channels
        FROM event_timeline_log WHERE ${whereSql}
      `).get(...params);
      // Top raw channels first (bounded), then bucket counts for
      // those only — a 50k-distinct-channel corpus cannot force a
      // 50k-row pivot or response.
      const top = db.prepare(`
        SELECT channel, COUNT(*) AS count
        FROM event_timeline_log
        WHERE ${whereSql}
        GROUP BY channel
        ORDER BY count DESC, channel ASC
        LIMIT 501
      `).all(...params);
      let rows = [];
      if (top.length) {
        rows = db.prepare(`
          SELECT channel,
                 CAST((created_at - ?) / ? AS INTEGER) AS bucket,
                 COUNT(*) AS count
          FROM event_timeline_log
          WHERE ${whereSql}
            AND channel IN (${top.map(() => "?").join(",")})
          GROUP BY channel, bucket
        `).all(fromTs, bucketSec, ...params, ...top.map((r) => r.channel));
      }
      const byChannel = new Map();
      for (const r of rows) {
        const channel = _privileged(ctx) ? r.channel : _redactChannel(r.channel);
        if (!byChannel.has(channel)) {
          byChannel.set(channel, { counts: new Array(buckets).fill(0), distinct: new Set() });
        }
        const entry = byChannel.get(channel);
        entry.distinct.add(r.channel);
        const idx = Math.min(buckets - 1, Math.max(0, r.bucket));
        entry.counts[idx] += r.count;
      }
      const allSeries = Array.from(byChannel.entries())
        .map(([channel, entry]) => ({
          channel,
          counts: entry.counts,
          total: entry.counts.reduce((sum, n) => sum + n, 0),
          distinct_channels: entry.distinct.size,
        }))
        .sort((a, b) => b.total - a.total
          || String(a.channel).localeCompare(String(b.channel)));
      const truncated = allSeries.length > 50 || top.length > 500
        || (totals?.distinct_channels ?? 0) > top.length;
      return {
        ok: true,
        fromTs, toTs: now,
        bucketSec, buckets,
        bucketStarts,
        series: allSeries.slice(0, 50),
        total: totals?.total ?? 0,
        distinct_channels: totals?.distinct_channels ?? 0,
        truncated,
      };
    } catch (err) {
      return { ok: false, reason: "timeseries_failed", error: String(err?.message || err) };
    }
  }, { note: "Per-channel time-bucketed counts for trend sparklines." });

  // ── exportEvents ────────────────────────────────────────────────────
  // Serialise a filtered slice of the log to CSV or JSON. Returns the
  // text body + a suggested filename; the client triggers the download.
  register("event_timeline", "exportEvents", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const format = input?.format === "json" ? "json" : "csv";
      const limit = Math.min(EXPORT_MAX_ROWS, Math.max(1, Number(input?.limit) || EXPORT_MAX_ROWS));
      const privileged = _privileged(ctx);
      const worldBlocked = _channelFilterBlocked(ctx, input?.channels);
      const vis = _visiblePredicate(ctx, db);
      const where = [vis.sql];
      const params = [...vis.params];
      if (Array.isArray(input?.channels) && input.channels.length) {
        where.push(`channel IN (${input.channels.map(() => "?").join(",")})`);
        for (const c of input.channels) params.push(c);
      }
      if (input?.worldId) { where.push(`world_id = ?`); params.push(input.worldId); }
      if (input?.fromTs) { where.push(`created_at >= ?`); params.push(Number(input.fromTs)); }
      if (input?.toTs) { where.push(`created_at <= ?`); params.push(Number(input.toTs)); }
      const q = String(input?.query || "").trim();
      let rows = [];
      let truncated = false;
      if (!worldBlocked) {
        if (q.length >= 2 && privileged) {
          const like = `%${q.toLowerCase()}%`;
          where.push(`(LOWER(channel) LIKE ? OR LOWER(IFNULL(payload_json,'')) LIKE ?)`);
          params.push(like, like);
        }
        // Non-admin query export: fixed-window post-filter, same
        // oracle shape as search (window scanned in full,
        // truncated from rows scanned, never from matches).
        const WINDOW = 20000;
        const scanCap = q.length >= 2 && !privileged ? WINDOW + 1 : limit + 1;
        params.push(scanCap);
        const candidates = db.prepare(`
          SELECT id, channel, world_id, actor_kind, actor_id,
                 substr(payload_json, 1, 16384) AS payload_json, created_at
          FROM event_timeline_log
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `).all(...params);
        if (q.length >= 2 && !privileged) {
          truncated = candidates.length > WINDOW;
          let scannedBytes = 0;
          for (const r of candidates.slice(0, WINDOW)) {
            scannedBytes += String(r.payload_json || "").length
              + String(r.channel || "").length;
            if (scannedBytes > 2097152) { truncated = true; break; }
            const matches = _matchesStripped(r, q.toLowerCase());
            if (matches && rows.length < limit) rows.push(r);
          }
        } else {
          truncated = candidates.length > limit;
          rows = candidates.slice(0, limit);
        }
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      let body, filename, mime;
      if (format === "json") {
        body = JSON.stringify(
          _shapeRows(ctx, rows.map(r => ({ ...r, payload: safeParse(r.payload_json), payload_json: undefined }))),
          null, 2,
        );
        filename = `event-timeline-${stamp}.json`;
        mime = "application/json";
      } else {
        const esc = (v) => {
          let s = v == null ? "" : String(v);
          // Spreadsheet formula neutralization: strip every
          // invisible/whitespace prefix a spreadsheet might skip
          // (BOM, zero-width, bidi marks, soft hyphen, NBSP...),
          // then a leading formula character (= + - @ | % ; and
          // fullwidth/unicode-minus forms) renders as text via a
          // leading quote. Pure numeric cells (-.5, -2e5, +2)
          // stay numeric and unmangled.
          const meaningful = s.replace(
            // eslint-disable-next-line no-misleading-character-class -- invisible prefixes incl. combining grapheme joiner
            /^[\ufeff\u200b-\u200f\u202a-\u202e\u2060-\u2064\u00ad\u034f\u061c\u180e\s]+/, "");
          const isNumeric = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/
            .test(meaningful.trim());
          if (!isNumeric && /^[=+\-@|%;\uff1d\u2212\uff0b\uff20]/.test(meaningful)) {
            s = "'" + s;
          }
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const header = privileged
          ? ["id", "channel", "world_id", "actor_kind", "actor_id", "created_at", "iso_time", "payload"]
          : ["id", "channel", "world_id", "actor_kind", "created_at", "iso_time", "payload"];
        const lines = [header.join(",")];
        for (const r of rows) {
          const payload = privileged ? (r.payload_json || "") : stripIdentityFields(r.payload_json || "");
          const channel = privileged ? r.channel : _redactChannel(r.channel);
          lines.push((privileged
            ? [r.id, channel, r.world_id, r.actor_kind, r.actor_id, r.created_at,
               new Date(r.created_at * 1000).toISOString(), payload]
            : [r.id, channel, r.world_id, r.actor_kind, r.created_at,
               new Date(r.created_at * 1000).toISOString(), payload]
          ).map(esc).join(","));
        }
        body = lines.join("\n");
        filename = `event-timeline-${stamp}.csv`;
        mime = "text/csv";
      }
      return { ok: true, format, count: rows.length, truncated, filename, mime, body };
    } catch (err) {
      return { ok: false, reason: "export_failed", error: String(err?.message || err) };
    }
  }, { note: "Export a filtered slice of the event log to CSV or JSON text." });

  // ── saveView ────────────────────────────────────────────────────────
  // Persist a per-user named filter preset (channels + worldId + query).
  register("event_timeline", "saveView", async (ctx, input = {}) => {
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const name = String(input?.name || "").trim();
      if (!name) return { ok: false, reason: "name_required" };
      if (name.length > 60) return { ok: false, reason: "name_too_long" };
      const uid = userIdOf(ctx);
      const map = savedViewsMap();
      const list = map.get(uid) || [];
      const view = {
        id: `view_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        channels: Array.isArray(input?.channels) ? input.channels.slice(0, 50) : [],
        worldId: input?.worldId || null,
        query: String(input?.query || "").slice(0, 200),
        createdAt: Math.floor(Date.now() / 1000),
      };
      const next = list.filter(v => v.name !== name);
      next.unshift(view);
      map.set(uid, next.slice(0, 30));
      persistState();
      return { ok: true, view, total: map.get(uid).length };
    } catch (err) {
      return { ok: false, reason: "save_view_failed", error: String(err?.message || err) };
    }
  }, { note: "Persist a per-user named filter preset." });

  // ── listViews ───────────────────────────────────────────────────────
  register("event_timeline", "listViews", async (ctx) => {
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const uid = userIdOf(ctx);
      const views = savedViewsMap().get(uid) || [];
      return { ok: true, count: views.length, views };
    } catch (err) {
      return { ok: false, reason: "list_views_failed", error: String(err?.message || err) };
    }
  }, { note: "List the caller's saved filter presets." });

  // ── deleteView ──────────────────────────────────────────────────────
  register("event_timeline", "deleteView", async (ctx, input = {}) => {
    const gate = _anonGate(ctx); if (gate) return gate;
    try {
      const id = String(input?.id || "").trim();
      if (!id) return { ok: false, reason: "id_required" };
      const uid = userIdOf(ctx);
      const map = savedViewsMap();
      const list = map.get(uid) || [];
      const next = list.filter(v => v.id !== id);
      map.set(uid, next);
      persistState();
      return { ok: true, removed: list.length - next.length, total: next.length };
    } catch (err) {
      return { ok: false, reason: "delete_view_failed", error: String(err?.message || err) };
    }
  }, { note: "Delete one of the caller's saved filter presets." });

  // ── lens export provider ────────────────────────────────────────────
  // The generic header export reads lens providers (lib/lens-export.js);
  // with none registered it reports this lens holds nothing exportable —
  // while the caller's saved views, the lens's only user-owned objects,
  // sit in the STATE map above. Register them so the export story the
  // lens tells is one story (the pass's S5 clause).
  registerLensExportProvider("event-timeline", (ctx) => {
    const uid = userIdOf(ctx);
    if (isPlaceholderUserId(uid)) return [];
    const views = savedViewsMap().get(uid) || [];
    return views.map((v) => ({
      // The view's own id lets the export dedupe it against the generic
      // STATE leg, which reads the same eventTimelineLens bag.
      id: v.id,
      type: "saved_view",
      title: v.name,
      content: [
        `channels: ${(v.channels || []).join(", ") || "all"}`,
        `world: ${v.worldId || "any"}`,
        v.query ? `search: ${v.query}` : null,
      ].filter(Boolean).join("\n"),
      createdAt: v.createdAt ? new Date(v.createdAt * 1000).toISOString() : undefined,
    }));
  });
}
