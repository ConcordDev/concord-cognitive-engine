// Would-hide count (D2): read-only tally over a named local DB corpus.
// No deletions, no writes. Usage: node scripts/count-would-hide.mjs [dbPath]
import Database from "better-sqlite3";
import { countWouldHide } from "../lib/system-dtu-visibility.js";

const dbPath = process.argv[2] || "data/concord.db";
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
const rows = [];
for (const table of ["dtu_store", "dtu_store_archive"]) {
  try {
    for (const r of db.prepare(`SELECT id, tier, scope, tags, source, visibility, kind FROM ${table}`).all()) {
      let tags = [];
      try { tags = JSON.parse(r.tags || "[]"); } catch { tags = []; }
      rows.push({ ...r, tags: Array.isArray(tags) ? tags : [], machine: { kind: r.kind } });
    }
  } catch { /* table absent in this corpus */ }
}
try {
  for (const r of db.prepare("SELECT id, tier, visibility, tags_json FROM dtus").all()) {
    let tags = [];
    try { tags = JSON.parse(r.tags_json || "[]"); } catch { tags = []; }
    rows.push({ ...r, tags: Array.isArray(tags) ? tags : [] });
  }
} catch { /* table absent */ }
console.log(JSON.stringify({ basis: dbPath, tables: "dtu_store+dtu_store_archive+dtus",
  at: new Date().toISOString(), ...countWouldHide(rows) }, null, 2));
