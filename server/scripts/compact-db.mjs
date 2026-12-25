#!/usr/bin/env node
// Give the space freed by log cleanup back to the disk. Run by hand, with the
// server stopped; nothing calls this.
//
//   node server/scripts/compact-db.mjs                 say what it would do
//   node server/scripts/compact-db.mjs --yes [--db P]  do it
//
// Writes a compacted copy beside the database, checks it, then swaps it in. The
// old file stays as <db>.before-compact until you delete it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const gb = (n) => `${(n / 1024 ** 3).toFixed(2)} GB`;

/** @returns {{ok: boolean, reason?: string, before?: number, after?: number, kept?: string, wouldSave?: number}} */
export function compactDatabase(file, { yes = false, freeBytes = (dir) => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } } = {}) {
  if (!fs.existsSync(file)) return { ok: false, reason: `No database at ${file}` };
  const copy = `${file}.compacting`, kept = `${file}.before-compact`;
  for (const f of [copy, kept]) if (fs.existsSync(f)) return { ok: false, reason: `${f} is already there. Move or delete it first.` };

  const db = new Database(file, { timeout: 2000 });
  let before, tables;
  try {
    const size = db.pragma("page_size", { simple: true });
    before = db.pragma("page_count", { simple: true }) * size;
    const empty = db.pragma("freelist_count", { simple: true }) * size;
    const need = before - empty;
    const free = freeBytes(path.dirname(file));
    if (free < need * 1.1) return { ok: false, reason: `Needs ${gb(need * 1.1)} free beside the database and there is ${gb(free)}.`, before, wouldSave: empty };
    if (!yes) return { ok: true, before, wouldSave: empty };

    try {
      // Fails while any other connection is open, which is how a running server shows.
      db.pragma("wal_checkpoint(TRUNCATE)");
      db.pragma("locking_mode = EXCLUSIVE");
      db.exec("BEGIN EXCLUSIVE; COMMIT");
      if (db.pragma("journal_mode = DELETE", { simple: true }) !== "delete") throw new Error("in use");
    } catch {
      return { ok: false, reason: "The database is in use. Stop the server first.", before };
    }
    db.prepare("VACUUM INTO ?").run(copy);
    tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'dtus', 'dtu_store', 'chat_messages', 'social_posts', 'marketplace_listings')").all()
      .map(({ name }) => [name, db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n]);

    const made = new Database(copy);
    try {
      // SQLite does not promise to keep the row numbers of dtus, and its search index finds
      // rows by number, so the index has to be built again.
      if (made.prepare("SELECT 1 FROM sqlite_master WHERE name = 'dtus_fts'").get()) made.exec("INSERT INTO dtus_fts(dtus_fts) VALUES ('rebuild')");
      const check = made.pragma("quick_check", { simple: true });
      if (check !== "ok") throw new Error(`the copy failed its check: ${check}`);
      for (const [name, n] of tables) {
        const got = made.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n;
        if (got !== n) throw new Error(`${name} has ${got} rows in the copy and ${n} in the original`);
      }
    } finally { made.close(); }
  } catch (err) {
    fs.rmSync(copy, { force: true });
    return { ok: false, reason: `Nothing was changed: ${err.message}`, before };
  } finally { db.close(); }

  fs.renameSync(file, kept);
  fs.renameSync(copy, file);
  return { ok: true, before, after: fs.statSync(file).size, kept };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const at = process.argv.indexOf("--db");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.resolve(at > 0 ? process.argv[at + 1] : process.env.DB_PATH || path.join(process.env.DATA_DIR || path.join(here, "../data"), "concord.db"));
  const yes = process.argv.includes("--yes");
  const r = compactDatabase(file, { yes });
  if (!r.ok) { console.error(r.reason); process.exit(1); }
  if (!yes) console.log(`${file} is ${gb(r.before)}, about ${gb(r.wouldSave)} of it empty. Stop the server, then run this again with --yes.`);
  else console.log(`Done: ${gb(r.before)} is now ${gb(r.after)}. The old file is ${r.kept}; delete it once Concord looks right.`);
}
