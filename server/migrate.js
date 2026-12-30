/**
 * Migration runner for Concord Cognitive Engine.
 *
 * Manages schema_version table and applies numbered migrations in order.
 * Invoked at backend startup and via `npm run migrate`.
 *
 * Usage:
 *   node migrate.js                  # Apply pending migrations
 *   node migrate.js --status         # Show current schema version
 *   node migrate.js --rollback       # Rollback the last applied migration
 *   node migrate.js --rollback 5     # Rollback to version 5 (exclusive)
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Overridable only so tests can drive the runner against an isolated directory.
const MIGRATIONS_DIR = process.env.CONCORD_MIGRATIONS_DIR || path.join(__dirname, "migrations");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "concord.db");

let Database;
try {
  Database = (await import("better-sqlite3")).default;
} catch {
  // Will be handled below
}

// List migration files with their NUMERIC version, correctly ordered.
//
// FIXED (audit 2026-07-27) — this used to be `^\d{3}_.*\.js$` + `.sort()` +
// `parseInt(file.slice(0, 3), 10)` at both call sites. That combination
// silently breaks once migration numbers pass 3 digits (this tree is at
// 396, 4 migrations of headroom at the time of this fix):
//   - The regex still MATCHES a 4-digit file (`\d{3}` consumes the first 3
//     digits, `.*` consumes the rest) — so it isn't excluded, it's just
//     mis-parsed.
//   - `file.slice(0, 3)` on "1000_foo.js" yields "100", not 1000.
//   - `parseInt("100") <= currentVersion` (396) is true, so migration 1000
//     is SILENTLY SKIPPED — no error, no warning, it just never runs.
//   - `.sort()` is lexicographic on the filename STRING, so "1000_foo.js"
//     also sorts BEFORE "397_bar.js" — ordering breaks before the skip
//     even matters.
// Fixed with a variable-width capture + a stable numeric sort, so this is
// correct for any future migration count, not just the next 4.
function listMigrationFiles() {
  const listed = fs
    .readdirSync(MIGRATIONS_DIR)
    .map((f) => {
      const m = f.match(/^(\d+)_.*\.js$/);
      return m ? { file: f, version: parseInt(m[1], 10) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.version - b.version);

  const seen = new Map();
  for (const { file, version } of listed) {
    const prev = seen.get(version);
    if (prev) {
      throw new Error(
        `Duplicate migration version ${version}: ${prev} and ${file}. ` +
          `schema_version.version is a PRIMARY KEY, so runMigrations would ` +
          `silently skip the second file. Renumber one of them.`
      );
    }
    seen.set(version, file);
  }
  return listed;
}


// Ensure schema_version exists with the checksum column. The table is
// bootstrapped by this runner (not by a numbered migration), so the
// column is added here too; pre-existing rows keep checksum NULL, which
// means "unknown" — never backfilled, because blessing today's file
// bytes as the bytes that ran would hide exactly the drift this detects.
function ensureSchemaVersion(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      checksum TEXT
    );
  `);
  const cols = db.prepare("PRAGMA table_info(schema_version)").all().map((c) => c.name);
  if (!cols.includes("checksum")) {
    try {
      db.exec("ALTER TABLE schema_version ADD COLUMN checksum TEXT");
    } catch (e) {
      // Two processes booting on one database can both see the column
      // missing; the loser of the ALTER race is fine if it now exists.
      const now = db.prepare("PRAGMA table_info(schema_version)").all().map((c) => c.name);
      if (!now.includes("checksum")) throw e;
    }
  }
}

function migrationChecksum(file) {
  // Normalize line endings so a checkout that converts LF/CRLF does not
  // read as drift; content changes still change the hash.
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8").replace(/\r\n/g, "\n");
  return crypto.createHash("sha256").update(text).digest("hex");
}

function currentSchemaVersion(db) {
  const row = db.prepare("SELECT MAX(version) as v FROM schema_version").get();
  return row?.v || 0;
}

/**
 * Run all pending migrations against the given database instance.
 * If no db is provided, opens the default database.
 * Returns { appliedCount, currentVersion, error? }
 */
export async function runMigrations(existingDb = null) {
  if (!Database && !existingDb) {
    console.warn("[Migrate] better-sqlite3 not available — skipping migrations");
    return { appliedCount: 0, currentVersion: 0, error: "no-sqlite" };
  }

  let db = existingDb;
  let shouldClose = false;

  if (!db) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    shouldClose = true;
  }

  let appliedCount = 0;
  try {
    ensureSchemaVersion(db);

    // Apply every migration whose version is not recorded yet, in numeric
    // order. Comparing against MAX(version) would silently skip a lower-
    // numbered file that lands after higher ones have run (two branches each
    // adding a migration), so the check is per version.
    const appliedRows = db.prepare("SELECT version, checksum FROM schema_version").all();
    const applied = new Set(appliedRows.map((r) => r.version));

    // Read migration files (format: 001_name.js — see listMigrationFiles
    // for why this must NOT be a fixed-3-digit regex + lexicographic sort).
    const migrationFiles = listMigrationFiles();
    const fileByVersion = new Map(migrationFiles.map((mf) => [mf.version, mf.file]));

    // Drift check before applying anything new: an applied migration
    // whose file bytes changed since it ran means this database's schema
    // cannot be reproduced from the tree. Fail closed. Rows with a NULL
    // checksum predate recording and are honestly unknown, not verified.
    for (const row of appliedRows) {
      if (!row.checksum) continue;
      const file = fileByVersion.get(row.version);
      if (!file) {
        console.warn(`[Migrate] Applied migration ${row.version} has no file in the migrations directory.`);
        continue;
      }
      if (migrationChecksum(file) !== row.checksum) {
        throw new Error(
          `Migration checksum drift: ${file} changed after it was applied ` +
          `(version ${row.version}). Refusing to apply further migrations.`
        );
      }
    }

    const isApplied = db.prepare("SELECT 1 FROM schema_version WHERE version = ?");

    for (const { file, version } of migrationFiles) {
      if (applied.has(version)) continue;

      const migrationPath = path.join(MIGRATIONS_DIR, file);
      const migration = await import(`file://${migrationPath}`);

      if (typeof migration.up !== "function") {
        throw new Error(`Migration ${file} missing 'up' export`);
      }

      console.log(`[Migrate] Applying ${file}...`);

      // Run migration inside a transaction
      // `immediate` takes the write lock before the re-check, so when two
      // processes start on one new database the second waits, sees the version
      // recorded, and moves on instead of failing and running half-migrated.
      const tx = db.transaction(() => {
        if (isApplied.get(version)) return false;
        migration.up(db);
        db.prepare(
          "INSERT INTO schema_version (version, name, checksum) VALUES (?, ?, ?)"
        ).run(version, file.replace(/^\d+_/, "").replace(/\.js$/, ""), migrationChecksum(file));
        return true;
      });
      if (!tx.immediate()) continue;

      appliedCount++;
      console.log(`[Migrate] Applied ${file}`);
    }

    const finalVersion = currentSchemaVersion(db);

    if (appliedCount > 0) {
      console.log(
        `[Migrate] ${appliedCount} migration(s) applied. Schema version: ${finalVersion}`
      );
    } else {
      console.log(`[Migrate] Schema up to date at version ${finalVersion}`);
    }

    return { appliedCount, currentVersion: finalVersion };
  } catch (e) {
    console.error("[Migrate] Migration failed:", e.message);
    // Report what actually happened: migrations before the failure did
    // apply (each in its own transaction) and the version is real.
    let version = 0;
    try { version = currentSchemaVersion(db); } catch { /* table may not exist */ }
    return { appliedCount, currentVersion: version, error: e.message };
  } finally {
    if (shouldClose && db) {
      db.close();
    }
  }
}

/**
 * Rollback migrations down to (but not including) the target version.
 * If no target is given, rolls back the single most recent migration.
 * Returns { rolledBack, currentVersion, error? }
 */
export async function rollbackMigrations(targetVersion = null, existingDb = null) {
  if (!Database && !existingDb) {
    console.warn("[Migrate] better-sqlite3 not available — skipping rollback");
    return { rolledBack: 0, currentVersion: 0, error: "no-sqlite" };
  }

  let db = existingDb;
  let shouldClose = false;

  if (!db) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    shouldClose = true;
  }

  let rolledBack = 0;
  try {
    ensureSchemaVersion(db);

    const row = db.prepare("SELECT MAX(version) as v FROM schema_version").get();
    const currentVersion = row?.v || 0;

    if (currentVersion === 0) {
      console.log("[Migrate] No migrations to rollback.");
      return { rolledBack: 0, currentVersion: 0 };
    }

    // Default: rollback one step
    const target = targetVersion !== null ? Number(targetVersion) : currentVersion - 1;

    if (target >= currentVersion) {
      console.log(`[Migrate] Target version ${target} >= current version ${currentVersion}. Nothing to rollback.`);
      return { rolledBack: 0, currentVersion };
    }

    if (target < 0) {
      console.error("[Migrate] Target version cannot be negative.");
      return { rolledBack: 0, currentVersion, error: "invalid-target" };
    }

    // Get migrations to rollback (in reverse order)
    const applied = db
      .prepare("SELECT version, name FROM schema_version WHERE version > ? ORDER BY version DESC")
      .all(target);

    // Read migration files for down() functions (see listMigrationFiles for
    // why this must NOT be a fixed-3-digit regex + slice(0,3)/parseInt).
    const migrationFiles = listMigrationFiles();

    // @sql-loop-ok: migration runner — boot-time only, iterates fixed migration-files list
    for (const migration of applied) {
      const found = migrationFiles.find((mf) => mf.version === migration.version);
      const file = found?.file;

      if (!file) {
        // Explicit operator action: silently skipping would leave the
        // schema at a version the caller believes was rolled back.
        console.error(`[Migrate] Migration file for version ${migration.version} not found. Cannot rollback.`);
        return { rolledBack, currentVersion: currentSchemaVersion(db), error: `missing-file-for-version-${migration.version}` };
      }

      const migrationPath = path.join(MIGRATIONS_DIR, file);
      const mod = await import(`file://${migrationPath}`);

      if (typeof mod.down !== "function") {
        console.warn(`[Migrate] Migration ${file} has no 'down' export. Cannot rollback.`);
        return { rolledBack, currentVersion: currentSchemaVersion(db), error: `no-down-in-${file}` };
      }

      console.log(`[Migrate] Rolling back ${file}...`);

      const tx = db.transaction(() => {
        mod.down(db);
        db.prepare("DELETE FROM schema_version WHERE version = ?").run(migration.version);
      });
      tx();

      rolledBack++;
      console.log(`[Migrate] Rolled back ${file}`);
    }

    const finalVersion = currentSchemaVersion(db);

    console.log(`[Migrate] ${rolledBack} migration(s) rolled back. Schema version: ${finalVersion}`);
    return { rolledBack, currentVersion: finalVersion };
  } catch (e) {
    console.error("[Migrate] Rollback failed:", e.message);
    let version = 0;
    try { version = currentSchemaVersion(db); } catch { /* table may not exist */ }
    return { rolledBack, currentVersion: version, error: e.message };
  } finally {
    if (shouldClose && db) {
      db.close();
    }
  }
}

/**
 * Show current schema status.
 */
export function migrationStatus(existingDb = null) {
  if (!Database && !existingDb) {
    return { currentVersion: 0, migrations: [], error: "no-sqlite" };
  }

  let db = existingDb;
  let shouldClose = false;

  if (!db) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new Database(DB_PATH);
    shouldClose = true;
  }

  try {
    ensureSchemaVersion(db);

    const rows = db
      .prepare("SELECT version, name, applied_at FROM schema_version ORDER BY version")
      .all();
    const currentVersion = rows.length > 0 ? rows[rows.length - 1].version : 0;

    return { currentVersion, migrations: rows };
  } finally {
    if (shouldClose && db) {
      db.close();
    }
  }
}

// CLI mode
if (process.argv[1] && process.argv[1].endsWith("migrate.js")) {
  const rollbackIdx = process.argv.indexOf("--rollback");
  if (process.argv.includes("--status")) {
    const status = migrationStatus();
    console.log("Schema version:", status.currentVersion);
    if (status.migrations.length > 0) {
      console.table(status.migrations);
    } else {
      console.log("No migrations applied yet.");
    }
  } else if (rollbackIdx !== -1) {
    const targetArg = process.argv[rollbackIdx + 1];
    const target = targetArg && !targetArg.startsWith("--") ? Number(targetArg) : null;
    const result = await rollbackMigrations(target);
    if (result.error) {
      console.error("Rollback error:", result.error);
      process.exit(1);
    }
  } else {
    const result = await runMigrations();
    if (result.error) {
      console.error("Migration error:", result.error);
      process.exit(1);
    }
  }
}
