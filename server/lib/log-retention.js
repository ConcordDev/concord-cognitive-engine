// @sync-fs-ok: each batch's archive write must be on disk before that batch's
// rows are deleted, so the write inside a batch is synchronous; the loop yields
// to the event loop between batches, and each run is capped by time.
//
// Retention for append-only activity logs that grew without bound.
//
// emergent_activity_feed (~780k rows/day) and inference_spans had no pruning
// at all; by 2026-09-28 they were 10M and 6.6M rows and most of a 16GB
// concord.db. Rows older than the window are archived to gzipped JSONL
// (data/archive/<table>/<YYYY-MM-DD>.jsonl.gz, one gzip member appended per
// batch — concatenated members are a valid gzip stream) and then deleted.
//
// Work per call is capped (maxBatches × batchSize) so a heartbeat never holds
// the event loop for long; a backlog drains over successive runs, and the
// loop yields to the event loop between batches (the file writes inside a
// batch stay synchronous so the archive is on disk before the delete).
//
// brain_interactions: only rows whose outcome is settled and not training
// data are pruned — never 'pending' (the outcome resolver still works on
// them) and never 'positive' (buildPositiveCorpus's training set). On
// 2026-09-30, 2.48M of its 2.49M rows were 'stuck_timeout' (marked by the
// external brain-reaper), ~180k/day, ~2GB. Archived like the others, so the
// data is kept on disk, just out of the live DB. 'positive' rows are capped at
// the newest CONCORD_BRAIN_POSITIVE_ROWS_MAX per brain.
//
// This runs on its own clock (startLogRetention), not as a heartbeat. A host
// with 16 GB or less pauses the whole heartbeat registry, and so did this
// cleanup, while the writers have timers of their own and kept writing: that is
// how October's rows were still here in December.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pruneOld as pruneTimeline } from "./event-timeline.js";
import { sweepExpiredConversations } from "./embodied/npc-dialogue.js";
import { rollUpBilling } from "./runtime/provider-billing.js";

const DAY_MS = 86_400_000;

// What people made. Nothing here may ever name one of these.
const PEOPLES_OWN = /^(users?$|user_|dtus?$|dtu_|chat_|social_|posts?$|marketplace_|creative_|artifacts?$|artifact_)/;

// tsKind: how created/recorded timestamps are stored in that table.
//   "ms"   — integer epoch milliseconds
//   "s"    — integer epoch seconds
//   "text" — datetime('now') / ISO text (compared lexically at day precision)
// extraWhere: a fixed SQL condition (a literal here, never caller input).
// archive: false skips the gzip JSONL write and deletes only (default true —
// existing specs keep archive-then-delete). Used for template one-liner
// tables with no archive value (npc_conversations).
// walk: true reads the table in rowid (insertion) order from where the last
// batch stopped, and stops at the first batch with nothing old in it. For
// tables with no index on the time column, where a query would scan every row.
// rollup: called with each batch inside the transaction that deletes it.
// tsSql: how to read tsColumn when the column itself won't do (a literal here).
const SECONDS_OR_MS = (col) => `(CASE WHEN ${col} > 100000000000 THEN ${col} / 1000 ELSE ${col} END)`;
export const RETAINED_LOGS = Object.freeze([
  { table: "emergent_activity_feed", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_EMERGENT_FEED_RETENTION_DAYS", defaultDays: 14 },
  { table: "inference_spans", tsColumn: "recorded_at", tsKind: "text", keyColumn: "id", envDays: "CONCORD_INFERENCE_SPANS_RETENTION_DAYS", defaultDays: 14 },
  { table: "brain_interactions", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_BRAIN_INTERACTIONS_RETENTION_DAYS", defaultDays: 7,
    extraWhere: "outcome NOT IN ('pending', 'positive')", walk: true },
  // Closed NPC ambient chats: expires_at is epoch seconds (npc-dialogue.js);
  // the sweep closes them. One still "active" a week after it expired is
  // deleted all the same, in case a sweep ever stops running again.
  { table: "npc_conversations", tsColumn: "expires_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_NPC_CONVERSATIONS_RETENTION_DAYS", defaultDays: 7,
    archive: false, walk: true },
  { table: "provider_billing_telemetry", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_BILLING_TELEMETRY_RETENTION_DAYS", defaultDays: 30,
    archive: false, walk: true, rollup: rollUpBilling },
  { table: "emergent_quality_history", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_QUALITY_APPROVALS_RETENTION_DAYS", defaultDays: 14,
    extraWhere: "decision = 'approve'", walk: true },
  { table: "emergent_quality_history", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_QUALITY_HISTORY_RETENTION_DAYS", defaultDays: 30 },
  { table: "skill_experience_events", tsColumn: "timestamp", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SKILL_EVENTS_RETENTION_DAYS", defaultDays: 30, walk: true },
  // affect/store.js stamps this column in milliseconds, affect-bridge.js in seconds.
  // Events that moved nothing, and the system's own ticks, go sooner.
  { table: "affect_events_log", tsColumn: "occurred_at", tsSql: SECONDS_OR_MS("occurred_at"), tsKind: "s", keyColumn: "id", envDays: "CONCORD_AFFECT_QUIET_RETENTION_DAYS", defaultDays: 7,
    extraWhere: "magnitude = 0 OR entity_id LIKE 'system:%'", walk: true },
  { table: "affect_events_log", tsColumn: "occurred_at", tsSql: SECONDS_OR_MS("occurred_at"), tsKind: "s", keyColumn: "id", envDays: "CONCORD_AFFECT_EVENTS_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "macro_call_log", tsColumn: "ts", tsKind: "s", keyColumn: "id", envDays: "CONCORD_MACRO_LOG_RETENTION_DAYS", defaultDays: 30,
    extraWhere: "cost_units = 0 AND cascade_payment_id IS NULL", walk: true },
  { table: "macro_call_log", tsColumn: "ts", tsKind: "s", keyColumn: "id", envDays: "CONCORD_MACRO_BILLED_RETENTION_DAYS", defaultDays: 90, walk: true },
  // A day with no answer is stuck: nobody is going to pick it up.
  { table: "emergent_communications", tsColumn: "initiated_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_STUCK_PENDING_RETENTION_DAYS", defaultDays: 1,
    extraWhere: "status = 'pending'", walk: true },
  { table: "emergent_tasks", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_STUCK_PENDING_RETENTION_DAYS", defaultDays: 1,
    extraWhere: "status = 'pending'", walk: true },
  { table: "emergent_communications", tsColumn: "initiated_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_EMERGENT_COMMS_RETENTION_DAYS", defaultDays: 14 },
  { table: "emergent_tasks", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_EMERGENT_TASKS_RETENTION_DAYS", defaultDays: 14,
    extraWhere: "status NOT IN ('pending', 'active')", walk: true },
  // Every reader skips a signal past its decay_at (about ten minutes); a day's grace after that.
  { table: "embodied_signal_log", tsColumn: "decay_at", tsSql: "COALESCE(decay_at, observed_at)", tsKind: "s", keyColumn: "id", envDays: "CONCORD_EMBODIED_DECAYED_RETENTION_DAYS", defaultDays: 1,
    extraWhere: "decay_at IS NOT NULL", archive: false, walk: true },
  // observed_at is always set; the sensor's rows have no decay_at or recorded_at.
  { table: "embodied_signal_log", tsColumn: "observed_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_EMBODIED_SIGNAL_RETENTION_DAYS", defaultDays: 7, archive: false, walk: true },
  // Written by the world and upkeep jobs whether or not anyone is playing (8 schedule rows per NPC per
  // day, for one). Each window is well past the furthest back any screen or job reads.
  { table: "npc_schedules", tsColumn: "generated_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_NPC_SCHEDULE_RETENTION_DAYS", defaultDays: 3, archive: false, walk: true },
  { table: "npc_ambition_log", tsColumn: "logged_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "economy_flows", tsColumn: "occurred_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "ecology_imbalance_log", tsColumn: "resolved_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30,
    extraWhere: "resolved_at IS NOT NULL" },
  { table: "npc_travel_intents", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30,
    extraWhere: "status != 'pending'", walk: true },
  { table: "faction_strategy_log", tsColumn: "occurred_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_HISTORY_RETENTION_DAYS", defaultDays: 90 },
  { table: "goddess_dispatches", tsColumn: "composed_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_HISTORY_RETENTION_DAYS", defaultDays: 90, walk: true },
  // Weather and animal births. What people and NPCs did is kept.
  { table: "world_consequences", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30,
    extraWhere: "actor_kind IN ('system', 'world') AND importance < 0.75 AND COALESCE(target_kind, 'creature') = 'creature'", walk: true },
  // A prediction that ran out a month ago and never came true.
  { table: "forward_predictions", tsColumn: "expires_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_WORLD_LOG_RETENTION_DAYS", defaultDays: 30,
    extraWhere: "realised_at IS NULL" },
  // What the AI citizens noted down. One counter row per citizen per day; the day is the key.
  { table: "emergent_observations", tsColumn: "created_at", tsKind: "ms", keyColumn: "id", envDays: "CONCORD_EMERGENT_OBSERVATIONS_RETENTION_DAYS", defaultDays: 60, walk: true },
  { table: "emergent_idle_daily", tsColumn: "day", tsKind: "text", keyColumn: "day", envDays: "CONCORD_IDLE_COUNTS_RETENTION_DAYS", defaultDays: 30, archive: false, walk: true },
  // Concord checking its own code.
  { table: "health_check_log", tsColumn: "checked_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SELF_CHECK_RETENTION_DAYS", defaultDays: 30, archive: false },
  { table: "runtime_workspace_snapshots", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SELF_CHECK_RETENTION_DAYS", defaultDays: 30, archive: false, walk: true },
  { table: "pce_bench_runs", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SELF_CHECK_RETENTION_DAYS", defaultDays: 30, archive: false, walk: true },
  { table: "pce_metrics", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SELF_CHECK_RETENTION_DAYS", defaultDays: 30, archive: false, walk: true },
  { table: "pce_transform_log", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_SELF_CHECK_RETENTION_DAYS", defaultDays: 30, archive: false, walk: true },
  // Quiet tables: nothing new for a month or more, so this empties them.
  { table: "runtime_execution_ledger", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_QUIET_TABLES_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "dhtp_metrics", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_QUIET_TABLES_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "dhtp_field_outcomes", tsColumn: "created_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_QUIET_TABLES_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "creature_affect_trace", tsColumn: "occurred_at", tsKind: "s", keyColumn: "id", envDays: "CONCORD_QUIET_TABLES_RETENTION_DAYS", defaultDays: 30, walk: true },
  { table: "combat_flows", tsColumn: "ts", tsKind: "s", keyColumn: "id", envDays: "CONCORD_QUIET_TABLES_RETENTION_DAYS", defaultDays: 30, walk: true },
].map((spec) => Object.freeze(spec)));

/** Not in any migration: made by their feature when it first runs. */
const LAZY_TABLES = new Set(["emergent_idle_daily"]);

function cutoffFor(tsKind, days, now) {
  const t = now - days * DAY_MS;
  if (tsKind === "ms") return t;
  if (tsKind === "s") return Math.floor(t / 1000);
  return new Date(t).toISOString().slice(0, 19).replace("T", " ");
}

function dayOf(tsKind, value) {
  if (tsKind === "ms") return new Date(Number(value)).toISOString().slice(0, 10);
  if (tsKind === "s") return new Date(Number(value) > 1e11 ? Number(value) : Number(value) * 1000).toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

// The archive must be on disk before the rows are deleted.
function archiveRows(archiveRoot, { table, tsColumn, tsKind }, rows) {
  const dir = path.join(archiveRoot, table);
  fs.mkdirSync(dir, { recursive: true });
  const byDay = new Map();
  for (const r of rows) {
    const d = dayOf(tsKind, r[tsColumn]);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(JSON.stringify(r));
  }
  for (const [d, lines] of byDay) {
    fs.appendFileSync(path.join(dir, `${d}.jsonl.gz`), zlib.gzipSync(lines.join("\n") + "\n"));
  }
  return rows.length;
}

/**
 * Archive then delete rows older than the retention window in one table.
 * Returns { ok, table, archived, deleted, done, cursor } — never rejects.
 * `cursor` is where a walk stopped; hand it back to carry on from there.
 */
export async function pruneLog(db, spec, { days, now = Date.now(), archiveRoot, batchSize = 1000, maxBatches = 100, cursor = 0 } = {}) {
  // INC-150: 5000-row batches (select + gzip + delete, all synchronous) blocked
  // the loop for seconds; 1000 x 100 keeps the same 100k-row cap per run with
  // a setImmediate yield between each smaller batch.
  const { table, tsColumn, tsKind, keyColumn } = spec;
  try {
    if (PEOPLES_OWN.test(table)) throw new Error(`${table} holds what people made and is never pruned`);
    const retentionDays = Number(days ?? process.env[spec.envDays] ?? spec.defaultDays ?? 14);
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) return { ok: true, table, skipped: "retention_disabled", archived: 0, deleted: 0, done: true, cursor: 0 };
    const cutoff = cutoffFor(tsKind, retentionDays, now);

    const extra = spec.extraWhere || "1";
    let next;
    if (spec.walk) {
      const look = db.prepare(`SELECT rowid AS rid, ${spec.tsSql || tsColumn} < ? AS old, (${extra}) AS may FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?`);
      const read = db.prepare(`SELECT * FROM ${table} WHERE rowid = ?`);
      next = () => {
        const seen = look.all(cutoff, cursor, batchSize);
        const done = seen.length < batchSize || !seen.some((r) => r.old);
        cursor = done ? 0 : seen[seen.length - 1].rid;
        const rids = seen.filter((r) => r.old && r.may).map((r) => r.rid);
        return { rows: rids.map((rid) => read.get(rid)), rids, done };
      };
    } else {
      const select = db.prepare(`SELECT * FROM ${table} WHERE ${tsColumn} < ? AND (${extra}) ORDER BY ${tsColumn} LIMIT ?`);
      next = () => {
        const rows = select.all(cutoff, batchSize);
        return { rows, done: rows.length < batchSize };
      };
    }
    // A walk knows the exact row, so it deletes by row. A key column with no index of its own
    // (emergent_idle_daily's `day`) made every delete read the whole table: 12 s for one batch.
    const del = db.prepare(`DELETE FROM ${table} WHERE ${spec.walk ? "rowid" : keyColumn} = ?`);
    const deleteMany = db.transaction(({ rows, rids }) => {
      spec.rollup?.(db, rows);
      for (const key of rids || rows.map((r) => r[keyColumn])) del.run(key);
    });

    let archived = 0, deleted = 0, done = false;
    for (let b = 0; b < maxBatches && !done; b++) {
      if (b > 0) await new Promise((r) => { setImmediate(r); });
      const batch = next();
      if (batch.rows.length) {
        if (spec.archive !== false) archived += archiveRows(archiveRoot, spec, batch.rows);
        deleteMany(batch);
        deleted += batch.rows.length;
      }
      done = batch.done;
    }
    return { ok: true, table, archived, deleted, done, cursor };
  } catch (err) {
    return { ok: false, table, reason: err?.message || String(err) };
  }
}

export async function pruneRetainedLogs(db, opts = {}) {
  const results = [];
  for (const spec of RETAINED_LOGS) results.push(await pruneLog(db, spec, opts));
  return results;
}

const envNumber = (name, fallback) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Keep the newest `keep` training rows of each brain; archive the rest. */
export function capPositiveInteractions(db, { archiveRoot, batchSize = 1000, keep = envNumber("CONCORD_BRAIN_POSITIVE_ROWS_MAX", 20_000) } = {}) {
  const brains = db.prepare("SELECT DISTINCT brain_id FROM brain_interactions WHERE outcome = 'positive'").all();
  const over = db.prepare("SELECT * FROM brain_interactions WHERE outcome = 'positive' AND brain_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?");
  const del = db.prepare("DELETE FROM brain_interactions WHERE id = ?");
  for (const { brain_id: brain } of brains) {
    const rows = over.all(brain, batchSize, keep);
    if (!rows.length) continue;
    archiveRows(archiveRoot, { table: "brain_interactions", tsColumn: "created_at", tsKind: "s" }, rows);
    db.transaction(() => { for (const r of rows) del.run(r.id); })();
    return { deleted: rows.length, done: false };
  }
  return { deleted: 0, done: true };
}

// The first bite of a table nobody has cleaned for weeks is read off a cold disk: 1000 rows took 3 s.
const FIRST_BATCH = 100;

/** Drop the oldest stored vectors past the cap. They can be computed again. */
export function capEmbeddings(db, { batchSize = 1000, keep = envNumber("CONCORD_EMBEDDING_CACHE_MAX", 0) || 150_000 } = {}) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name IN ('embedding_cache', 'embeddings_e5') OR name GLOB 'embedding_cache__*')").all()
    .map((t) => t.name).filter((n) => /^\w+$/.test(n));
  for (const table of tables) {
    const extra = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n - keep;
    if (extra <= 0) continue;
    const r = db.prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} ORDER BY rowid LIMIT ?)`).run(Math.min(extra, batchSize));
    return { deleted: r.changes, done: false };
  }
  return { deleted: 0, done: true };
}

/**
 * One run over everything, a small batch of each job in turn, until all are
 * done or the time is up. A backlog drains over several runs. Each batch is
 * followed by a pause as long as the batch took, and shrinks when it was slow,
 * so people's writes get through. Never rejects.
 */
export async function runLogRetention(db, { archiveRoot, budgetMs = 60_000, now = Date.now(), batchSize = 1000 } = {}) {
  // Some tables are made by their feature the first time it runs. No table, nothing to clean.
  const here = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
  const jobs = [
    { name: "npc_conversations:close", step: (n) => { const r = sweepExpiredConversations(db, { limit: n }); return { deleted: 0, closed: r.closed, done: r.closed < n }; } },
    { name: "event_timeline_log", step: (n) => { const r = pruneTimeline(db, { limit: n }); if (!r.ok) throw new Error(r.reason); return r; } },
    ...RETAINED_LOGS.filter((spec) => here.has(spec.table) || !LAZY_TABLES.has(spec.table)).map((spec) => {
      let cursor = 0;
      return { name: `${spec.table}:${spec.defaultDays}d`, step: async (n) => {
        const r = await pruneLog(db, spec, { now, archiveRoot, batchSize: n, maxBatches: 1, cursor });
        if (!r.ok) throw new Error(r.reason);
        cursor = r.cursor;
        return r;
      } };
    }),
    { name: "brain_interactions:positive", step: (n) => capPositiveInteractions(db, { archiveRoot, batchSize: n }) },
    { name: "embeddings", step: (n) => capEmbeddings(db, { batchSize: n }) },
  ].map((j) => ({ ...j, size: Math.min(batchSize, FIRST_BATCH) })); // a small first bite; quick jobs double it

  const until = Date.now() + budgetMs;
  const removed = {}, errors = {};
  let closed = 0, left = jobs;
  while (left.length && Date.now() < until) {
    for (const job of left) {
      if (Date.now() >= until) break;
      const t0 = performance.now();
      try {
        const r = await job.step(job.size);
        if (r.deleted) removed[job.name] = (removed[job.name] || 0) + r.deleted;
        closed += r.closed || 0;
        job.done = r.done;
      } catch (err) {
        errors[job.name] = err?.message || String(err);
        job.done = true; // the next run tries again
      }
      const ms = performance.now() - t0;
      if (ms > 40) job.size = Math.max(50, job.size >> 1);
      else if (ms < 10) job.size = Math.min(batchSize, job.size * 2);
      await new Promise((r) => { setTimeout(r, Math.min(500, ms)); });
    }
    left = left.filter((j) => !j.done);
  }
  return { ok: Object.keys(errors).length === 0, removed, closed, errors, unfinished: left.map((j) => j.name) };
}

/**
 * Start the cleanup on a clock of its own. CONCORD_LOG_RETENTION=0 turns it off.
 * Returns a function that stops it.
 */
export function startLogRetention(db, {
  archiveRoot, log = () => {},
  firstMs = 3 * 60_000,
  everyMs = Math.max(1, envNumber("CONCORD_LOG_RETENTION_EVERY_MIN", 10)) * 60_000,
  budgetMs = Math.max(1, envNumber("CONCORD_LOG_RETENTION_BUDGET_S", 60)) * 1000,
} = {}) {
  if (process.env.CONCORD_LOG_RETENTION === "0") return () => {};
  let timer = null, stopped = false;
  const again = (ms) => { if (!stopped) { timer = setTimeout(run, ms); timer.unref?.(); } };
  const run = async () => {
    try {
      const r = await runLogRetention(db, { archiveRoot, budgetMs });
      if (!r.ok || r.closed || Object.keys(r.removed).length) log(r.ok ? "info" : "warn", "log_retention", r);
    } catch (err) {
      log("warn", "log_retention_failed", { error: err?.message });
    }
    again(everyMs);
  };
  again(firstMs);
  return () => { stopped = true; clearTimeout(timer); };
}
