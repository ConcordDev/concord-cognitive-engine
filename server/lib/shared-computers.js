// server/lib/shared-computers.js
//
// Shared computers — configuration-gated, off by default.
//
// A person may pair their own spare computer so it can run named,
// checked engine jobs for them. Own machines only: there is no list
// to join, no way to see or use anyone else's computer, and nothing
// here hints otherwise. The whole surface is off unless
// CONCORD_SHARED_COMPUTERS=1 (exact string), and even then each
// machine is paired by its owner with a one-time expiring code and
// holds its own revocable key (stored only as a hash).
//
// Jobs are a fixed list of named engine checks with checked numeric
// inputs — never code, never files, never another person's work. A
// machine can only ever claim its owner's jobs; the payload is the
// checked request numbers and a job id, nothing about the owner.
// Results are shape/size/finiteness checked before they are kept and
// stay labelled as reported by that machine. No amounts or
// payments are involved.
//
// See docs/SHARED_COMPUTERS.md.

import crypto from "node:crypto";
import { getEngine } from "./conkay/engines/manifest.js";
import { validateAgainstSpec, kernelHash } from "./conkay/engines/run-engine.js";
import "./conkay/engines/entries/index.js";

export const sharedComputersEnabled = (env = process.env) =>
  env?.CONCORD_SHARED_COMPUTERS === "1";

const OFF = Object.freeze({
  ok: false, error: "shared_computers_off",
  message: "Shared computers are switched off. Nothing was paired, sent, or changed.",
});

// The fixed job list: named engine checks whose request/result
// contracts are the manifest opSchemas (the same verified kernels the
// engine-chain work proved). No other kind exists to enqueue or
// claim — in particular no code execution and no echo.
export const SHARED_JOBS = Object.freeze([
  Object.freeze({ kind: "engine.openfoam.cavity", engineId: "openfoam", op: "cavity",
    label: "OpenFOAM lid-driven cavity check" }),
  Object.freeze({ kind: "engine.code-aster.tension", engineId: "code-aster", op: "tension",
    label: "Code_Aster bar tension check" }),
  Object.freeze({ kind: "engine.swmm.runoff", engineId: "swmm", op: "runoff",
    label: "EPA SWMM runoff check" }),
]);
const jobByKind = new Map(SHARED_JOBS.map((j) => [j.kind, j]));

export const PAIRING_TTL_MS = 10 * 60_000;
export const LEASE_MS = 10 * 60_000;
// Heartbeats extend a lease only up to this total hold from claim,
// so a job can never run forever on an owner's computer.
// Engine timeouts are 15–30 min; 60 min is generous headroom.
export const MAX_LEASE_HOLD_MS = 60 * 60_000;
export const MAX_ATTEMPTS = 3;
// Named sane input ranges per fixed job: type-only checks
// let absurd values (rainMm 1e308, endTime 1e9) queue a run-forever
// job on the owner's own computer. Out-of-range refuses, never
// clamps. Bounds are fixed in code.
export const JOB_RANGES = Object.freeze({
  "engine.swmm.runoff": Object.freeze({ rainMm: [0, 1000] }),
  "engine.openfoam.cavity": Object.freeze({ endTime: [0, 120] }),
  "engine.code-aster.tension": Object.freeze({
    lengthM: [0, 1000], areaM2: [0, 10], ePa: [0, 1e13], forceN: [-1e9, 1e9] }),
});
// Fields that must be strictly above the lower bound.
const RANGE_EXCLUSIVE_MIN = new Set(["endTime", "lengthM", "areaM2", "ePa"]);
export const MAX_REQUEST_BYTES = 256 * 1024;
export const MAX_RESULT_BYTES = 256 * 1024;
const PAIR_ATTEMPT_CAP = 10;          // per source per hour
const PAIR_CODE_CAP_PER_HOUR = 5;     // per owner
const QUEUED_CAP = 20;                // per owner
const NAME_MAX = 60;

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const nowMs = (opts) => (Number.isFinite(opts?.now) ? opts.now : Date.now());
const id = (prefix) => `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
const fail = (error, message) => ({ ok: false, error, message });
const UNAVAILABLE = Object.freeze({
  ok: false, error: "shared_computers_unavailable",
  message: "Shared computers are not available right now. Nothing was paired, sent, or changed.",
});
// Canonical JSON (sorted keys) so idempotency fingerprints and
// double-complete comparison ignore key order.
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

// ---------------------------------------------------------------- schema

const TABLES = {
  shared_machines: `CREATE TABLE IF NOT EXISTS shared_machines (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL,
    last_seen_at INTEGER, removed_at INTEGER)`,
  shared_pairing_codes: `CREATE TABLE IF NOT EXISTS shared_pairing_codes (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL,
    consumed_at INTEGER, machine_id TEXT, created_at INTEGER NOT NULL)`,
  shared_jobs: `CREATE TABLE IF NOT EXISTS shared_jobs (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, machine_id TEXT,
    kind TEXT NOT NULL, request_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER, leased_at INTEGER, result_json TEXT, refusal_reason TEXT,
    idempotency_key TEXT, fingerprint TEXT,
    created_at INTEGER NOT NULL, finished_at INTEGER)`,
  shared_machine_events: `CREATE TABLE IF NOT EXISTS shared_machine_events (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, machine_id TEXT,
    kind TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL)`,
  shared_pairing_attempts: `CREATE TABLE IF NOT EXISTS shared_pairing_attempts (
    id TEXT PRIMARY KEY, source_hash TEXT NOT NULL, ok INTEGER NOT NULL,
    created_at INTEGER NOT NULL)`,
};
// Canonical columns: [name, affinity, add-column definition]. The
// add definition is used only to repair a partial (missing-column)
// table; a present column with the wrong affinity is hostile shape.
const COLUMNS = {
  shared_machines: [
    ["id", "TEXT", "TEXT"], ["owner_id", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["name", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["key_hash", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["key_prefix", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["status", "TEXT", "TEXT NOT NULL DEFAULT 'active'"],
    ["created_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"],
    ["last_seen_at", "INTEGER", "INTEGER"], ["removed_at", "INTEGER", "INTEGER"]],
  shared_pairing_codes: [
    ["id", "TEXT", "TEXT"], ["owner_id", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["name", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["code_hash", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["expires_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"],
    ["consumed_at", "INTEGER", "INTEGER"], ["machine_id", "TEXT", "TEXT"],
    ["created_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"]],
  shared_jobs: [
    ["id", "TEXT", "TEXT"], ["owner_id", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["machine_id", "TEXT", "TEXT"], ["kind", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["request_json", "TEXT", "TEXT NOT NULL DEFAULT '{}'"],
    ["status", "TEXT", "TEXT NOT NULL DEFAULT 'queued'"],
    ["attempts", "INTEGER", "INTEGER NOT NULL DEFAULT 0"],
    ["lease_until", "INTEGER", "INTEGER"], ["leased_at", "INTEGER", "INTEGER"],
    ["result_json", "TEXT", "TEXT"], ["refusal_reason", "TEXT", "TEXT"],
    ["idempotency_key", "TEXT", "TEXT"], ["fingerprint", "TEXT", "TEXT"],
    ["created_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"],
    ["finished_at", "INTEGER", "INTEGER"]],
  shared_machine_events: [
    ["id", "TEXT", "TEXT"], ["owner_id", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["machine_id", "TEXT", "TEXT"], ["kind", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["detail", "TEXT", "TEXT"], ["created_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"]],
  shared_pairing_attempts: [
    ["id", "TEXT", "TEXT"], ["source_hash", "TEXT", "TEXT NOT NULL DEFAULT ''"],
    ["ok", "INTEGER", "INTEGER NOT NULL DEFAULT 0"],
    ["created_at", "INTEGER", "INTEGER NOT NULL DEFAULT 0"]],
};
// Named indexes with exact semantics: [table, columns, unique, partial]
const INDEX_DEFS = {
  idx_shared_machines_owner: ["shared_machines", ["owner_id", "status"], 0, 0],
  idx_shared_jobs_claim: ["shared_jobs", ["owner_id", "status", "created_at"], 0, 0],
  idx_shared_jobs_lease: ["shared_jobs", ["status", "lease_until"], 0, 0],
  idx_shared_jobs_key: ["shared_jobs", ["owner_id", "idempotency_key"], 1, 1],
  idx_shared_events_owner: ["shared_machine_events", ["owner_id", "created_at"], 0, 0],
  idx_shared_attempts_source: ["shared_pairing_attempts", ["source_hash", "created_at"], 0, 0],
  idx_shared_attempts_created: ["shared_pairing_attempts", ["created_at"], 0, 0],
  // Repair indexes used only when a table lacks its UNIQUE constraint.
  idx_shared_machines_keyhash: ["shared_machines", ["key_hash"], 1, 0],
  idx_shared_codes_codehash: ["shared_pairing_codes", ["code_hash"], 1, 0],
};
const INDEX_SQL = {
  idx_shared_machines_owner: "CREATE INDEX idx_shared_machines_owner ON shared_machines(owner_id, status)",
  idx_shared_jobs_claim: "CREATE INDEX idx_shared_jobs_claim ON shared_jobs(owner_id, status, created_at)",
  idx_shared_jobs_lease: "CREATE INDEX idx_shared_jobs_lease ON shared_jobs(status, lease_until)",
  idx_shared_jobs_key: "CREATE UNIQUE INDEX idx_shared_jobs_key ON shared_jobs(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL",
  idx_shared_events_owner: "CREATE INDEX idx_shared_events_owner ON shared_machine_events(owner_id, created_at)",
  idx_shared_attempts_source: "CREATE INDEX idx_shared_attempts_source ON shared_pairing_attempts(source_hash, created_at)",
  idx_shared_attempts_created: "CREATE INDEX idx_shared_attempts_created ON shared_pairing_attempts(created_at)",
  idx_shared_machines_keyhash: "CREATE UNIQUE INDEX idx_shared_machines_keyhash ON shared_machines(key_hash)",
  idx_shared_codes_codehash: "CREATE UNIQUE INDEX idx_shared_codes_codehash ON shared_pairing_codes(code_hash)",
};
const REQUIRED_INDEXES = Object.keys(INDEX_DEFS).filter(
  (n) => !n.endsWith("_keyhash") && !n.endsWith("_codehash"));
const RESERVED_NAMES = [...Object.keys(TABLES), ...Object.keys(INDEX_DEFS)];
// Unique single-column constraint each of these tables must carry,
// as a table UNIQUE (autoindex) or the repair index above.
const REQUIRED_UNIQUE = {
  shared_machines: ["key_hash", "idx_shared_machines_keyhash"],
  shared_pairing_codes: ["code_hash", "idx_shared_codes_codehash"],
};

const affinityOf = (type) => {
  const t = String(type || "").toUpperCase();
  if (/INT/.test(t)) return "INTEGER";
  if (/CHAR|CLOB|TEXT/.test(t)) return "TEXT";
  if (/BLOB/.test(t) || t === "") return "BLOB";
  if (/REAL|FLOA|DOUB/.test(t)) return "REAL";
  return "NUMERIC";
};
const normalizeSql = (sql) => String(sql || "").toLowerCase()
  .replace(/["'`[\]]/g, "").replace(/\s+/g, "");

function indexSemanticsOk(db, name) {
  const [table, cols, unique, partial] = INDEX_DEFS[name];
  const row = db.prepare(
    "SELECT type, tbl_name, sql FROM sqlite_master WHERE name = ?").get(name);
  if (!row || row.type !== "index" || row.tbl_name !== table) return false;
  const info = db.prepare(`PRAGMA index_list(${table})`).all()
    .find((i) => i.name === name);
  if (!info || info.unique !== unique || info.partial !== partial) return false;
  const xinfo = db.prepare(`PRAGMA index_xinfo(${name})`).all()
    .filter((c) => c.key === 1).sort((a, b) => a.seqno - b.seqno);
  if (xinfo.length !== cols.length) return false;
  for (let i = 0; i < cols.length; i++) {
    if (xinfo[i].name !== cols[i] || xinfo[i].desc !== 0
        || String(xinfo[i].coll || "BINARY").toUpperCase() !== "BINARY") return false;
  }
  if (partial) {
    const pred = normalizeSql(row.sql).split("where")[1] || "";
    if (pred.replace(/[()]/g, "") !== "idempotency_keyisnotnull") return false;
  }
  return true;
}

/**
 * Shape truth: has=true only when every canonical table is
 * a real table with the right columns/affinities, no hostile extras
 * (extra NOT NULL column, trigger, CHECK/FK/generated/strict/
 * without-rowid/collate in table SQL, extra unique constraint or
 * index), the required UNIQUE constraints, and exact named-index
 * semantics. Anything else is false — never a raw throw later.
 */
export function hasSharedSchema(db) {
  try {
    // Reserved names squatted in temp schema shadow unqualified use.
    const tempSquats = db.prepare(
      `SELECT COUNT(*) AS n FROM sqlite_temp_master WHERE name IN (${RESERVED_NAMES.map(() => "?").join(",")})`)
      .get(...RESERVED_NAMES).n;
    if (tempSquats > 0) return false;
    for (const [table, cols] of Object.entries(COLUMNS)) {
      const master = db.prepare(
        "SELECT type, sql FROM sqlite_master WHERE name = ?").get(table);
      if (!master || master.type !== "table") return false;
      const sql = String(master.sql || "");
      if (/\bCHECK\b|\bFOREIGN\s+KEY\b|\bREFERENCES\b|\bGENERATED\b|\bAUTOINCREMENT\b|\bCOLLATE\b|WITHOUT\s+ROWID|\bSTRICT\b/i.test(sql)) {
        return false;
      }
      const xinfo = db.prepare(`PRAGMA table_xinfo(${table})`).all();
      const byName = new Map(xinfo.map((c) => [c.name, c]));
      for (const [name, affinity] of cols) {
        const col = byName.get(name);
        if (!col || affinityOf(col.type) !== affinity) return false;
        if (name === "id" ? col.pk !== 1 : col.pk !== 0) return false;
      }
      for (const col of xinfo) {
        if (col.hidden !== 0) return false; // generated column
        const canonical = cols.some(([n]) => n === col.name);
        // Extra column the code cannot fill would wedge every insert.
        if (!canonical && col.notnull === 1 && col.dflt_value == null) return false;
        if (!canonical && col.pk !== 0) return false;
      }
      if (db.prepare(`PRAGMA foreign_key_list(${table})`).all().length) return false;
      if (db.prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND tbl_name = ?")
        .get(table).n > 0) return false;
      // Indexes on the table: only exact named indexes, the PK
      // autoindex, and the required UNIQUE autoindex may exist.
      const requiredUnique = REQUIRED_UNIQUE[table];
      let uniqueOk = !requiredUnique;
      for (const idx of db.prepare(`PRAGMA index_list(${table})`).all()) {
        if (idx.origin === "pk") continue;
        if (idx.origin === "u") {
          const colsOf = db.prepare(`PRAGMA index_xinfo(${idx.name})`).all()
            .filter((c) => c.key === 1).map((c) => c.name);
          if (requiredUnique && colsOf.length === 1 && colsOf[0] === requiredUnique[0]) {
            uniqueOk = true; continue;
          }
          return false; // extra unique constraint could reject inserts
        }
        if (!(idx.name in INDEX_DEFS) || INDEX_DEFS[idx.name][0] !== table) return false;
        if (!indexSemanticsOk(db, idx.name)) return false;
        if (requiredUnique && idx.name === requiredUnique[1]) uniqueOk = true;
      }
      if (!uniqueOk) return false;
    }
    return REQUIRED_INDEXES.every((n) => indexSemanticsOk(db, n));
  } catch { return false; }
}

// Ensure runs DDL once per db handle per schema version:
// unauthenticated pair/auth calls must not run CREATE+scan writes.
// A schema_version change (corruption, migration down/up, another
// process) re-verifies. Data-only corruption is handled at row level.
const ensureCache = new WeakMap();
function schemaFingerprint(db) {
  return `${db.pragma("schema_version", { simple: true })}:`
    + `${db.pragma("temp.schema_version", { simple: true })}`;
}

/**
 * Create/repair the 561 tables. Returns true only when the shape is
 * exactly right afterwards. Safe partial shapes repair (missing
 * tables/columns, wrong named indexes, missing UNIQUE with no dup
 * rows, dup idempotency keys). Hostile shapes (view/trigger/CHECK
 * squats, extra NOT NULL, dup key rows) are preserved untouched and
 * reported false so callers refuse generically — never raw throws.
 */
export function ensureSharedSchema(db) {
  try {
    const fp = schemaFingerprint(db);
    const cached = ensureCache.get(db);
    if (cached && cached.fp === fp) return cached.ok;
    let ok = hasSharedSchema(db);
    if (!ok) {
      try {
        db.transaction(() => {
          // Reserved-name squats that are not our tables/indexes are
          // preserved: refuse rather than drop unknown objects.
          for (const name of RESERVED_NAMES) {
            const row = db.prepare(
              "SELECT type FROM sqlite_master WHERE name = ?").get(name);
            if (!row) continue;
            const wantTable = name in TABLES;
            if (wantTable && row.type !== "table") throw new Error("squat");
            if (!wantTable && row.type !== "index") throw new Error("squat");
          }
          for (const sql of Object.values(TABLES)) db.exec(sql);
          for (const [table, cols] of Object.entries(COLUMNS)) {
            const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all()
              .map((c) => c.name));
            for (const [col, , addDef] of cols) {
              if (!have.has(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${addDef}`);
            }
          }
          // Duplicate idempotency keys from before the unique index:
          // earliest job keeps the key, later rows keep everything else.
          db.exec(`UPDATE shared_jobs SET idempotency_key = NULL
            WHERE idempotency_key IS NOT NULL AND EXISTS (
              SELECT 1 FROM shared_jobs earlier
              WHERE earlier.owner_id = shared_jobs.owner_id
                AND earlier.idempotency_key = shared_jobs.idempotency_key
                AND (earlier.created_at < shared_jobs.created_at
                  OR (earlier.created_at = shared_jobs.created_at AND earlier.id < shared_jobs.id)))`);
          // Wrong named indexes (an index holds no data) are rebuilt.
          for (const name of Object.keys(INDEX_DEFS)) {
            const row = db.prepare(
              "SELECT type FROM sqlite_master WHERE name = ?").get(name);
            if (row && !indexSemanticsOk(db, name)) db.exec(`DROP INDEX ${name}`);
          }
          for (const name of REQUIRED_INDEXES) {
            if (!indexSemanticsOk(db, name)) db.exec(INDEX_SQL[name]);
          }
          // Missing UNIQUE key/code hash: add the repair index. Dup
          // rows make this throw, rolling back — rows preserved,
          // shape reported false, callers refuse generically.
          for (const [table, [col, idxName]] of Object.entries(REQUIRED_UNIQUE)) {
            const hasUnique = db.prepare(`PRAGMA index_list(${table})`).all()
              .some((idx) => idx.unique === 1 && db.prepare(
                `PRAGMA index_xinfo(${idx.name})`).all()
                .filter((c) => c.key === 1).map((c) => c.name).join() === col);
            if (!hasUnique) db.exec(INDEX_SQL[idxName]);
          }
        }).immediate();
      } catch { /* hostile shape: preserved, reported below */ }
      ok = hasSharedSchema(db);
    }
    ensureCache.set(db, { fp: schemaFingerprint(db), ok });
    return ok;
  } catch { return false; }
}

/** Forget the ensure cache (migration down drops the tables). */
export function forgetSharedSchema(db) { ensureCache.delete(db); }

function event(db, ownerId, machineId, kind, detail, at) {
  db.prepare(`INSERT INTO shared_machine_events (id, owner_id, machine_id, kind, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(id("sce"), ownerId, machineId || null, kind,
    detail ? String(detail).slice(0, 300) : null, at);
}

const cleanName = (name) => {
  const n = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  return n && n.length <= NAME_MAX && ![...n].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ? n : null;
};

// ---------------------------------------------------------------- pairing

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 symbols, no look-alikes
function mintCode() {
  // 12 symbols from 31 ≈ 59 bits — comfortably over the 40-bit floor.
  // randomInt draws each symbol uniformly (a byte modulo 31 favours the
  // first eight symbols and lowers the real entropy).
  const chars = Array.from({ length: 12 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}
const normalizeCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Person presses "Add my computer": mint a one-time pairing code. */
export function pairStart(db, { userId, name } = {}, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return { ...OFF };
  if (!ensureSharedSchema(db)) return { ...UNAVAILABLE };
  const at = nowMs(opts);
  const clean = cleanName(name);
  if (!clean) return fail("bad_name", `Name your computer in ${NAME_MAX} characters or fewer.`);
  const code = mintCode();
  let limited = false;
  // Count + insert atomically so concurrent mints cannot pass the cap.
  db.transaction(() => {
    const recent = db.prepare(
      "SELECT COUNT(*) AS n FROM shared_pairing_codes WHERE owner_id = ? AND created_at > ?")
      .get(userId, at - 3_600_000).n;
    if (recent >= PAIR_CODE_CAP_PER_HOUR) { limited = true; return; }
    db.prepare(`INSERT INTO shared_pairing_codes
      (id, owner_id, name, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id("scp"), userId, clean, sha256(normalizeCode(code)), at + PAIRING_TTL_MS, at);
  }).immediate();
  if (limited) {
    return fail("pairing_rate_limited", "Too many pairing codes in the last hour. Wait, then try again.");
  }
  return { ok: true, code, name: clean, expiresAt: at + PAIRING_TTL_MS,
    message: "Type this code on your computer within 10 minutes. It works once." };
}

/**
 * The computer presents the code once and receives its own key.
 * Every refusal is the same generic sentence — no oracle for which
 * part was wrong. Failed attempts are recorded atomically per
 * source (rows capped), success resets that source's failures, and
 * a valid code is never hard-blocked solely by shared-source
 * failures: ~59 bits of entropy plus 10-minute expiry is
 * the brute-force stop, and a NAT neighbour must not lock the
 * owner out. Rate numbers are fixed in code.
 */
export function pairComplete(db, { code, source } = {}, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return { ...OFF };
  if (!ensureSharedSchema(db)) return { ...UNAVAILABLE };
  const at = nowMs(opts);
  const sourceHash = sha256(`pair-source:${String(source || "unknown")}`);
  const generic = fail("pairing_refused",
    "That code did not work. Check it, or make a new one on your account page.");
  const codeHash = sha256(normalizeCode(code));
  const key = `sc_${crypto.randomBytes(32).toString("base64url")}`;
  const machineId = id("scm");
  // Read-check first: an invalid code from a source already at
  // the failure cap is refused without taking a write lock or
  // touching the attempts table, so unauthenticated guessing
  // cannot turn into database write work. A valid code still
  // proceeds (shared-NAT lockout avoidance above).
  const preRow = db.prepare(
    "SELECT consumed_at, expires_at FROM shared_pairing_codes WHERE code_hash = ?").get(codeHash);
  if (!preRow || preRow.consumed_at != null || preRow.expires_at <= at) {
    const failures = db.prepare(
      `SELECT COUNT(*) AS n FROM shared_pairing_attempts
       WHERE source_hash = ? AND ok = 0 AND created_at > ?`)
      .get(sourceHash, at - 3_600_000).n;
    if (failures >= PAIR_ATTEMPT_CAP) return generic;
  }
  let paired = null;
  db.transaction(() => {
    db.prepare("DELETE FROM shared_pairing_attempts WHERE created_at <= ?")
      .run(at - 3_600_000);
    const row = db.prepare(
      "SELECT * FROM shared_pairing_codes WHERE code_hash = ?").get(codeHash);
    if (!row || row.consumed_at != null || row.expires_at <= at) {
      // Record the failure only under the cap, in the same immediate
      // transaction, so concurrent wrong codes cannot exceed it.
      const failures = db.prepare(
        `SELECT COUNT(*) AS n FROM shared_pairing_attempts
         WHERE source_hash = ? AND ok = 0 AND created_at > ?`)
        .get(sourceHash, at - 3_600_000).n;
      if (failures < PAIR_ATTEMPT_CAP) {
        db.prepare(`INSERT INTO shared_pairing_attempts
          (id, source_hash, ok, created_at) VALUES (?, ?, 0, ?)`)
          .run(id("sca"), sourceHash, at);
      }
      return;
    }
    // Atomic single use: only the transaction that flips consumed_at
    // from NULL creates the machine.
    const claimed = db.prepare(
      "UPDATE shared_pairing_codes SET consumed_at = ?, machine_id = ? WHERE id = ? AND consumed_at IS NULL")
      .run(at, machineId, row.id);
    if (claimed.changes !== 1) return;
    db.prepare(`INSERT INTO shared_machines
      (id, owner_id, name, key_hash, key_prefix, status, created_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
      .run(machineId, row.owner_id, row.name, sha256(key), key.slice(0, 10), at, at);
    event(db, row.owner_id, machineId, "paired", row.name, at);
    // Success resets this source's failures (shared-NAT lockout fix).
    db.prepare("DELETE FROM shared_pairing_attempts WHERE source_hash = ? AND ok = 0")
      .run(sourceHash);
    db.prepare(`INSERT INTO shared_pairing_attempts
      (id, source_hash, ok, created_at) VALUES (?, ?, 1, ?)`)
      .run(id("sca"), sourceHash, at);
    paired = { ownerId: row.owner_id, name: row.name };
  }).immediate();
  if (!paired) return generic;
  return { ok: true, machineId, name: paired.name, key,
    message: "Paired. Keep this key on that computer only; it is shown once." };
}

/** Authenticate a machine key. Removed machines fail at once. */
export function machineAuth(db, key, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return null;
  if (!ensureSharedSchema(db)) return null;
  if (typeof key !== "string" || key.length < 20 || key.length > 200) return null;
  const hash = sha256(key);
  const row = db.prepare("SELECT * FROM shared_machines WHERE key_hash = ?").get(hash);
  // Status allowlist: a corrupt status authenticates nothing.
  if (!row || !["active", "paused"].includes(row.status)) return null;
  const a = Buffer.from(hash), b = Buffer.from(row.key_hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return row;
}

// ---------------------------------------------------------------- person side

const machineView = (r) => ({
  id: r.id, name: r.name, status: r.status, keyPrefix: r.key_prefix,
  createdAt: r.created_at, lastSeenAt: r.last_seen_at, removedAt: r.removed_at,
});

export function sharedStatus(db, { userId, limit, offset,
  jobsLimit, jobsOffset, ledgerLimit, ledgerOffset } = {}, opts = {}) {
  const enabled = sharedComputersEnabled(opts.env);
  if (!enabled) {
    return { ok: true, enabled: false, machines: [], jobs: [], ledger: [],
      jobKinds: SHARED_JOBS.map(({ kind, label }) => ({ kind, label })),
      message: "Shared computers are switched off. Nothing is paired and nothing is sent anywhere." };
  }
  if (!ensureSharedSchema(db)) {
    return { ok: false, enabled: true, error: UNAVAILABLE.error,
      machines: [], jobs: [], jobsTotal: 0, ledger: [], ledgerTotal: 0,
      jobKinds: SHARED_JOBS.map(({ kind, label }) => ({ kind, label })),
      message: UNAVAILABLE.message };
  }
  sweepLeases(db, opts);
  const machines = db.prepare(
    "SELECT * FROM shared_machines WHERE owner_id = ? ORDER BY created_at").all(userId)
    .map(machineView);
  // Jobs and ledger paginate separately; limit/offset stay
  // as the shared default for older callers.
  const clampLim = (v) => {
    const n = typeof v === "symbol" || typeof v === "bigint" ? NaN : Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 1), 100) : 20;
  };
  const clampOff = (v) => {
    const n = typeof v === "symbol" || typeof v === "bigint" ? NaN : Number(v);
    return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 0), 1_000_000) : 0;
  };
  const jLim = clampLim(jobsLimit ?? limit), jOff = clampOff(jobsOffset ?? offset);
  const lLim = clampLim(ledgerLimit ?? limit), lOff = clampOff(ledgerOffset ?? offset);
  const jobsTotal = db.prepare("SELECT COUNT(*) AS n FROM shared_jobs WHERE owner_id = ?").get(userId).n;
  const jobs = db.prepare(
    "SELECT * FROM shared_jobs WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
    .all(userId, jLim, jOff).map(jobView);
  const ledgerTotal = db.prepare(
    "SELECT COUNT(*) AS n FROM shared_machine_events WHERE owner_id = ?").get(userId).n;
  const ledger = db.prepare(
    "SELECT * FROM shared_machine_events WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
    .all(userId, lLim, lOff).map((r) => ({
      id: r.id, machineId: r.machine_id, kind: r.kind, detail: r.detail, at: r.created_at }));
  return { ok: true, enabled: true, machines, jobs, jobsTotal, ledger, ledgerTotal,
    limit: jLim, offset: jOff, jobsLimit: jLim, jobsOffset: jOff,
    ledgerLimit: lLim, ledgerOffset: lOff,
    jobKinds: SHARED_JOBS.map(({ kind, label }) => ({ kind, label })) };
}

function ownMachine(db, userId, machineId) {
  return db.prepare("SELECT * FROM shared_machines WHERE id = ? AND owner_id = ?")
    .get(String(machineId || ""), userId) || null;
}

export function machineSetStatus(db, { userId, machineId, status } = {}, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return { ...OFF };
  if (!ensureSharedSchema(db)) return { ...UNAVAILABLE };
  if (!["active", "paused", "removed"].includes(status)) {
    return fail("bad_status", "That is not a state a computer can be in here.");
  }
  const at = nowMs(opts);
  const row = ownMachine(db, userId, machineId);
  if (!row || row.status === "removed") {
    return fail("not_found", "That computer is not on your account.");
  }
  db.transaction(() => {
    db.prepare("UPDATE shared_machines SET status = ?, removed_at = ? WHERE id = ?")
      .run(status, status === "removed" ? at : null, row.id);
    if (status === "removed") {
      // A disappeared machine's leased job requeues at once,
      // attempts unchanged, so another of the owner's computers can
      // take it instead of waiting out the lease.
      const leased = db.prepare(
        "SELECT * FROM shared_jobs WHERE machine_id = ? AND status = 'leased'").all(row.id);
      for (const job of leased) {
        db.prepare(`UPDATE shared_jobs SET status = 'queued', machine_id = NULL,
          lease_until = NULL, leased_at = NULL WHERE id = ? AND status = 'leased'`)
          .run(job.id);
        event(db, userId, row.id, "requeued",
          `${jobByKind.get(job.kind)?.label || job.kind}: computer removed, queued again`, at);
      }
    }
    event(db, userId, row.id, status === "active" ? "resumed" : status, row.name, at);
  }).immediate();
  return { ok: true, machine: machineView(ownMachine(db, userId, machineId)),
    message: status === "removed"
      ? "Removed. Its key stopped working at once; its jobs are queued again for your other computers."
      : status === "paused" ? "Paused. It will not take new jobs." : "Resumed." };
}

function checkRequest(kind, request) {
  const job = jobByKind.get(kind);
  if (!job) return { error: fail("unknown_job", "That job is not on the fixed list your computer may run.") };
  const entry = getEngine(job.engineId);
  const spec = entry?.opSchemas?.[job.op]?.request;
  if (!entry || !spec) return { error: fail("job_unavailable", "That check is not available right now.") };
  if (request == null || typeof request !== "object" || Array.isArray(request)) {
    return { error: fail("bad_request", "The job inputs must be the checked numbers for that check.") };
  }
  const extra = Object.keys(request).filter((k) => !Object.hasOwn(spec, k));
  if (extra.length) {
    return { error: fail("bad_request",
      `Only the checked inputs for this job may be sent; ${extra[0]} is not one of them.`) };
  }
  const violations = validateAgainstSpec(request, spec, "request");
  if (violations.length) return { error: fail("bad_request", violations.join("; ")) };
  // Named sane ranges: refuse absurd values, never clamp.
  for (const [field, [min, max]] of Object.entries(JOB_RANGES[kind] || {})) {
    const v = request[field];
    const exclusive = RANGE_EXCLUSIVE_MIN.has(field);
    if (typeof v !== "number" || !Number.isFinite(v)
        || (exclusive ? v <= min : v < min) || v > max) {
      return { error: fail("bad_request",
        `${field} must be ${exclusive ? "greater than" : "between"} ${min} and at most ${max} for this check.`) };
    }
  }
  const json = canonicalJson(request);
  if (Buffer.byteLength(json) > MAX_REQUEST_BYTES) {
    return { error: fail("request_too_large", "Those job inputs are too large to send.") };
  }
  return { job, entry, spec, json };
}

/** Person (or Kay, ask-first) queues a named check for their computer. */
export function enqueueJob(db, { userId, kind, request, idempotencyKey } = {}, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return { ...OFF };
  if (!ensureSharedSchema(db)) return { ...UNAVAILABLE };
  const at = nowMs(opts);
  const checked = checkRequest(kind, request);
  if (checked.error) return checked.error;
  const key = typeof idempotencyKey === "string" && idempotencyKey.trim()
    ? idempotencyKey.trim().slice(0, 200) : null;
  if (!key) return fail("idempotency_key_required", "This press needs its one-time key so a double press queues one job.");
  const fingerprint = sha256(`${kind}\n${checked.json}`);
  let outcome = null;
  // Existing-key check, queue cap, insert, and ledger in one
  // immediate transaction: concurrent presses cannot double-queue
  // or pass the cap.
  db.transaction(() => {
    const existing = db.prepare(
      "SELECT * FROM shared_jobs WHERE owner_id = ? AND idempotency_key = ?").get(userId, key);
    if (existing) {
      outcome = existing.fingerprint !== fingerprint
        ? fail("idempotency_key_reused", "That press key was already used for a different job.")
        : { ok: true, job: jobView(existing), alreadyQueued: true };
      return;
    }
    const queued = db.prepare(
      "SELECT COUNT(*) AS n FROM shared_jobs WHERE owner_id = ? AND status IN ('queued','leased')")
      .get(userId).n;
    if (queued >= QUEUED_CAP) {
      outcome = fail("queue_full", "Your computer already has plenty queued. Let it catch up first.");
      return;
    }
    const jobId = id("scj");
    db.prepare(`INSERT INTO shared_jobs
      (id, owner_id, kind, request_json, status, idempotency_key, fingerprint, created_at)
      VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`)
      .run(jobId, userId, kind, checked.json, key, fingerprint, at);
    event(db, userId, null, "queued", checked.job.label, at);
    outcome = { ok: true,
      job: jobView(db.prepare("SELECT * FROM shared_jobs WHERE id = ?").get(jobId)) };
  }).immediate();
  return outcome;
}

// Corrupt attempts (text, fractional, negative) count as
// at-cap-minus-one so the next failure finishes the job by name
// instead of requeueing forever on string concatenation.
const normAttempts = (v) =>
  Number.isInteger(v) && v >= 0 ? v : MAX_ATTEMPTS - 1;
const jobView = (r) => ({
  id: r.id, kind: r.kind, label: jobByKind.get(r.kind)?.label || r.kind,
  status: r.status, attempts: normAttempts(r.attempts), machineId: r.machine_id,
  request: safeParse(r.request_json), result: safeParse(r.result_json),
  refusalReason: r.refusal_reason, createdAt: r.created_at, finishedAt: r.finished_at,
});
const safeParse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// ---------------------------------------------------------------- machine side

/** Expired leases requeue; after MAX_ATTEMPTS the job fails by name. */
export function sweepLeases(db, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return 0;
  if (!ensureSharedSchema(db)) return 0;
  const at = nowMs(opts);
  const expired = db.prepare(
    "SELECT * FROM shared_jobs WHERE status = 'leased' AND lease_until <= ?").all(at);
  let swept = 0;
  for (const job of expired) {
    const attempts = normAttempts(job.attempts) + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    const changed = db.prepare(`UPDATE shared_jobs SET status = ?, attempts = ?,
        machine_id = NULL, lease_until = NULL, leased_at = NULL,
        refusal_reason = ?, finished_at = ?
        WHERE id = ? AND status = 'leased' AND lease_until <= ?`)
      .run(dead ? "failed" : "queued", attempts,
        dead ? "shared_job_failed_attempts" : job.refusal_reason,
        dead ? at : null, job.id, at);
    if (changed.changes !== 1) continue;
    swept++;
    event(db, job.owner_id, job.machine_id, dead ? "failed" : "requeued",
      dead
        ? `${jobByKind.get(job.kind)?.label || job.kind}: the computer disappeared too many times`
        : `${jobByKind.get(job.kind)?.label || job.kind}: lease ran out, queued again`, at);
  }
  return swept;
}

// The expired-lease refusal is worded from the post-sweep status
//: at the attempts cap the sweep fails the job permanently,
// so "queued again" would name a state that does not exist. Mixed
// or raced outcomes get copy that claims neither.
function leaseExpiredFail(statuses) {
  const uniq = [...new Set(statuses)];
  if (uniq.length === 1 && uniq[0] === "failed") {
    return fail("lease_expired", statuses.length === 1
      ? "The lease ran out and the job has used its attempts."
      : "The lease ran out and the jobs have used their attempts.");
  }
  if (uniq.length === 1 && uniq[0] === "queued") {
    return fail("lease_expired", statuses.length === 1
      ? "The lease ran out; the job is queued again."
      : "The lease ran out; the jobs are queued again.");
  }
  if (uniq.every((s) => s === "queued" || s === "failed")) {
    return fail("lease_expired",
      "The lease ran out; some jobs are queued again and some have used their attempts.");
  }
  return fail("lease_expired", "The lease ran out.");
}

const machineUsable = (machine) =>
  !!machine && ["active", "paused"].includes(machine.status);

// The caller's machine object is never trusted: claim,
// complete, and heartbeat re-read the row, so a machine removed or
// paused after authentication (or a stale object held by any other
// caller) cannot act on its old status. The key hash must match the
// row too — an id alone is not a credential.
function freshMachine(db, machine, opts = {}) {
  if (!sharedComputersEnabled(opts.env)) return null;
  if (!machine?.id || typeof machine.key_hash !== "string") return null;
  if (!ensureSharedSchema(db)) return null;
  const row = db.prepare("SELECT * FROM shared_machines WHERE id = ?")
    .get(String(machine.id));
  if (!row || row.key_hash !== machine.key_hash || !machineUsable(row)) return null;
  return row;
}
const KEY_REFUSED = () => fail("machine_key_refused", "That computer key did not work.");

export function machineHeartbeat(db, machine, opts = {}) {
  const fresh = freshMachine(db, machine, opts);
  if (!fresh) return KEY_REFUSED();
  const at = nowMs(opts);
  db.prepare(`UPDATE shared_machines SET last_seen_at = ?
    WHERE id = ? AND status IN ('active', 'paused')`).run(at, fresh.id);
  // An expired lease never resurrects: a heartbeat at or
  // after lease_until sweeps/requeues the job (attempt counted as a
  // disappearance) instead of extending it to the hold cap. Lease
  // expiry semantics must not depend on who calls first.
  const expired = db.prepare(
    `SELECT id FROM shared_jobs WHERE machine_id = ? AND status = 'leased'
       AND lease_until <= ?`).all(fresh.id, at);
  if (expired.length) {
    sweepLeases(db, opts);
    const statuses = expired.map((j) =>
      db.prepare("SELECT status FROM shared_jobs WHERE id = ?").get(j.id)?.status);
    return { ...leaseExpiredFail(statuses), status: fresh.status };
  }
  // A live machine keeps its lease while it works, but only up to
  // the total hold cap from claim — never forever. A
  // missing/corrupt/future leased_at (every pre-pass-2 lease has it
  // NULL) anchors to a bounded stamp persisted on first heartbeat
  //: lease_until − LEASE_MS, never after now, so the cap
  // converges instead of resetting on every beat. A corrupt
  // far-future lease_until is clamped down to the cap.
  const leased = db.prepare(
    "SELECT id, leased_at, lease_until FROM shared_jobs WHERE machine_id = ? AND status = 'leased'")
    .all(fresh.id);
  for (const job of leased) {
    const leasedAt = Number.isFinite(job.leased_at) ? job.leased_at : null;
    const leaseUntil = Number.isFinite(job.lease_until) ? job.lease_until : null;
    const anchorSane = leasedAt != null && leasedAt <= at
      && (leaseUntil == null || leasedAt <= leaseUntil);
    const holdStart = anchorSane ? leasedAt
      : Math.min(at, leaseUntil != null ? leaseUntil - LEASE_MS : at);
    const until = Math.min(at + LEASE_MS, holdStart + MAX_LEASE_HOLD_MS);
    db.prepare(`UPDATE shared_jobs SET leased_at = ?, lease_until = ?
      WHERE id = ? AND status = 'leased' AND machine_id = ?
        AND (lease_until IS NULL OR lease_until > ?)
        AND EXISTS (SELECT 1 FROM shared_machines
          WHERE id = ? AND status IN ('active', 'paused'))`)
      .run(holdStart, until, job.id, fresh.id, at, fresh.id);
  }
  return { ok: true, status: fresh.status };
}

/**
 * Claim the oldest queued job belonging to this machine's owner.
 * The payload is the job id, the named check, and its checked
 * numbers — no owner name, no files, nothing else. Corrupt queued
 * rows (non-listed kind, unparseable or out-of-range request) fail
 * by name in the ledger and are skipped, never wedging the queue
 * or reaching a machine.
 */
export function machineClaim(db, machine, opts = {}) {
  const fresh = freshMachine(db, machine, opts);
  if (!fresh) return KEY_REFUSED();
  machine = fresh;
  const at = nowMs(opts);
  sweepLeases(db, opts);
  machineHeartbeat(db, machine, opts);
  if (machine.status === "paused") {
    return { ok: true, job: null, paused: true, message: "Paused by its owner; no new jobs." };
  }
  let claimed = null;
  let pausedInTxn = false;
  db.transaction(() => {
    // Removal/pause landing between auth and this transaction wins.
    const rowNow = db.prepare("SELECT status FROM shared_machines WHERE id = ?")
      .get(machine.id);
    if (!rowNow || rowNow.status === "removed" || !machineUsable(rowNow)) return;
    if (rowNow.status === "paused") { pausedInTxn = true; return; }
    const busy = db.prepare(
      "SELECT 1 FROM shared_jobs WHERE machine_id = ? AND status = 'leased'").get(machine.id);
    if (busy) return;
    for (;;) {
      const job = db.prepare(
        `SELECT * FROM shared_jobs WHERE owner_id = ? AND status = 'queued'
         ORDER BY created_at, id LIMIT 1`).get(machine.owner_id);
      if (!job) return;
      const request = safeParse(job.request_json);
      const checked = jobByKind.has(job.kind) && request
        ? checkRequest(job.kind, request) : { error: true };
      if (checked.error) {
        const changed = db.prepare(`UPDATE shared_jobs SET status = 'failed',
            machine_id = NULL, lease_until = NULL, leased_at = NULL,
            refusal_reason = 'shared_job_corrupt', finished_at = ?
            WHERE id = ? AND status = 'queued'`).run(at, job.id);
        if (changed.changes === 1) {
          event(db, job.owner_id, null, "failed",
            `${jobByKind.get(job.kind)?.label || "A queued job"}: corrupt queued job, failed without sending`, at);
        }
        continue;
      }
      const took = db.prepare(
        `UPDATE shared_jobs SET status = 'leased', machine_id = ?,
           lease_until = ?, leased_at = ?
         WHERE id = ? AND status = 'queued'`)
        .run(machine.id, at + LEASE_MS, at, job.id);
      if (took.changes === 1) claimed = { ...job, request };
      return;
    }
  }).immediate();
  if (pausedInTxn) {
    return { ok: true, job: null, paused: true, message: "Paused by its owner; no new jobs." };
  }
  if (!claimed) {
    // Distinguish removal during the claim from an empty queue.
    if (!freshMachine(db, machine, opts)) return KEY_REFUSED();
    return { ok: true, job: null };
  }
  const spec = jobByKind.get(claimed.kind);
  return { ok: true, job: {
    id: claimed.id, kind: claimed.kind, engineId: spec.engineId, op: spec.op,
    request: claimed.request, leaseUntil: at + LEASE_MS } };
}

function refuseResult(db, job, machine, reason, at) {
  const attempts = normAttempts(job.attempts) + 1;
  const dead = attempts >= MAX_ATTEMPTS;
  const changed = db.prepare(`UPDATE shared_jobs SET status = ?, attempts = ?,
      machine_id = NULL, lease_until = NULL, leased_at = NULL,
      refusal_reason = ?, finished_at = ?
      WHERE id = ? AND status = 'leased' AND machine_id = ?`)
    .run(dead ? "failed" : "queued", attempts, reason, dead ? at : null, job.id, machine.id);
  if (changed.changes === 1) {
    event(db, job.owner_id, machine.id, "result_refused",
      `${jobByKind.get(job.kind)?.label || job.kind}: ${reason}`, at);
  }
  return fail("result_refused",
    dead ? "That result was refused and the job has used its attempts."
         : "That result was refused; the job is queued again.");
}

/**
 * Keep a result only after shape/size/finiteness checks. Provenance
 * is labelled machine-reported; a kernel hash that matches the
 * manifest kernel is labelled hash-matches only: the hash is
 * public, so echoing it proves nothing ran. Numbers stay
 * machine-reported either way — never silently trusted.
 */
export function machineComplete(db, machine, { jobId, result } = {}, opts = {}) {
  const fresh = freshMachine(db, machine, opts);
  if (!fresh) return KEY_REFUSED();
  machine = fresh;
  const at = nowMs(opts);
  // Expiry is checked before any heartbeat extension:
  // heartbeating first extended an expired lease to the hold cap
  // and made the lease_expired refusal below unreachable.
  const job = db.prepare("SELECT * FROM shared_jobs WHERE id = ?").get(String(jobId || ""));
  if (!job || job.owner_id !== machine.owner_id) {
    return fail("not_found", "That job is not yours to report on.");
  }
  if (job.status === "done") {
    const kept = safeParse(job.result_json);
    const same = kept && canonicalJson(kept.reported) === canonicalJson(result ?? null);
    return same && job.machine_id === machine.id
      ? { ok: true, alreadyRecorded: true, job: jobView(job) }
      : fail("already_done", "That job already has a kept result.");
  }
  if (job.status !== "leased" || job.machine_id !== machine.id) {
    return fail("not_leased", "That job is not leased to this computer.");
  }
  if (job.lease_until <= at) {
    sweepLeases(db, opts);
    const status = db.prepare("SELECT status FROM shared_jobs WHERE id = ?")
      .get(job.id)?.status;
    return leaseExpiredFail([status]);
  }
  machineHeartbeat(db, machine, opts);
  const spec = jobByKind.get(job.kind);
  const entry = spec && getEngine(spec.engineId);
  const resultSpec = entry?.opSchemas?.[spec.op]?.result;
  const serialized = (() => { try { return JSON.stringify(result ?? null); } catch { return null; } })();
  if (!spec || !entry || !resultSpec) return refuseResult(db, job, machine, "job_no_longer_listed", at);
  if (serialized == null || Buffer.byteLength(serialized) > MAX_RESULT_BYTES) {
    return refuseResult(db, job, machine, "result_too_large", at);
  }
  if (result == null || typeof result !== "object" || Array.isArray(result)) {
    return refuseResult(db, job, machine, "result_wrong_shape", at);
  }
  const extraTop = Object.keys(result).filter((k) => !["status", "values", "provenance"].includes(k));
  if (extraTop.length) return refuseResult(db, job, machine, "result_wrong_shape", at);
  if (!["PASS", "FAIL", "NOT_COMPUTED"].includes(result.status)) {
    return refuseResult(db, job, machine, "result_bad_status", at);
  }
  const values = result.values;
  if (values == null || typeof values !== "object" || Array.isArray(values)
      || Object.keys(values).some((k) => !Object.hasOwn(resultSpec, k))
      || validateAgainstSpec(values, resultSpec, "result").length) {
    return refuseResult(db, job, machine, "result_wrong_shape", at);
  }
  const prov = result.provenance;
  // Provenance shape is exact: no extra fields, and a
  // kernel hash must be hash-shaped, never a stored blob.
  if (prov == null || typeof prov !== "object" || Array.isArray(prov)
      || Object.keys(prov).some((k) => !["engine", "version", "kernelHash"].includes(k))
      || prov.engine !== spec.engineId || prov.version !== entry.version
      || (prov.kernelHash != null
        && (typeof prov.kernelHash !== "string" || !/^[0-9a-f]{64}$/i.test(prov.kernelHash)))) {
    return refuseResult(db, job, machine, "result_bad_provenance", at);
  }
  const expectedHash = kernelHash(entry);
  const kernelHashMatches = !!expectedHash && prov.kernelHash === expectedHash;
  const kept = {
    status: result.status, values,
    provenance: { engine: prov.engine, version: prov.version,
      kernelHash: prov.kernelHash ?? null, kernelHashMatches },
    reportedBy: machine.name, reported: result,
    note: kernelHashMatches
      ? `Ran on ${machine.name}; reported kernel hash matches the catalogue kernel, which alone does not prove the run. Numbers are as reported by that computer.`
      : `Ran on ${machine.name} and reported by it; kernel hash does not match. Treat the numbers as reported, not proven.`,
  };
  const done = db.prepare(`UPDATE shared_jobs SET status = 'done', result_json = ?,
    refusal_reason = NULL, finished_at = ? WHERE id = ? AND status = 'leased' AND machine_id = ?
      AND lease_until > ?
      AND EXISTS (SELECT 1 FROM shared_machines
        WHERE id = ? AND status IN ('active', 'paused'))`)
    .run(JSON.stringify(kept), at, job.id, machine.id, at, machine.id);
  if (done.changes !== 1) return fail("not_leased", "That job is not leased to this computer.");
  event(db, job.owner_id, machine.id, "finished",
    `${spec.label}: ${result.status}${kernelHashMatches ? " (hash matches, machine-reported)" : " (machine-reported)"}`, at);
  return { ok: true, job: jobView(db.prepare("SELECT * FROM shared_jobs WHERE id = ?").get(job.id)) };
}
