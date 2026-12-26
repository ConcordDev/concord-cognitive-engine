// Family tree of inventions (wild sweep F2): who shared a ConKay build,
// whether others may build on it, and the structured parent line of every
// copy and overnight winner. Credit only — this migration stores no amounts,
// no royalty rates and no licence terms (those are Claude's, later).
//
// conkay_build_sharing  one row per build the owner has touched the sharing
//                       switches on; no row = private, versions not allowed.
// conkay_build_lineage  one row per derived build (its parent, how it was
//                       derived, who copied it). The unique indexes are the
//                       double-press claim: one manual copy per person per
//                       parent per copy slot, one build per overnight winner.
//
// up() is shape-repairing: a pre-existing partial table (an interrupted or
// hand-made shape) gains its missing columns, and duplicate rows that
// would make the unique claim indexes throw are repaired first — duplicate
// manual-claim slots are reassigned to the next free slot (rows preserved),
// a duplicate overnight-winner claim keeps the earliest row's run/version
// and clears the later row's, duplicate child rows keep the earliest, and
// duplicate sharing rows keep the latest state. hasFamilyTables() in
// family-tree.js verifies columns AND the claim indexes, failing closed
// until the full shape is present.

export const description = "ConKay build sharing consent and invention family-tree lineage";

const SHARING_COLUMNS = {
  build_id: "TEXT",
  owner_id: "TEXT NOT NULL DEFAULT ''",
  shared: "INTEGER NOT NULL DEFAULT 0",
  allow_versions: "INTEGER NOT NULL DEFAULT 0",
  updated_at: "INTEGER NOT NULL DEFAULT 0",
};
const LINEAGE_COLUMNS = {
  child_build_id: "TEXT",
  parent_build_id: "TEXT NOT NULL DEFAULT ''",
  parent_owner_id: "TEXT NOT NULL DEFAULT ''",
  copied_by: "TEXT NOT NULL DEFAULT ''",
  source_kind: "TEXT NOT NULL DEFAULT 'manual_copy'",
  copy_slot: "INTEGER NOT NULL DEFAULT 0",
  run_id: "TEXT",
  version_id: "TEXT",
  created_at: "INTEGER NOT NULL DEFAULT 0",
};

function ensureTable(db, table, columns, primaryKey) {
  const present = new Set(
    db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name),
  );
  if (!present.size) {
    const defs = Object.entries(columns).map(([name, type]) =>
      name === primaryKey ? `${name} TEXT PRIMARY KEY` : `${name} ${type}`);
    db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${defs.join(", ")})`);
    return;
  }
  for (const [name, type] of Object.entries(columns)) {
    if (!present.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}


function repairDuplicates(db) {
  // Duplicate sharing rows (no-PK shape): latest state wins.
  db.exec(`DELETE FROM conkay_build_sharing WHERE rowid NOT IN (
    SELECT rowid FROM conkay_build_sharing s
    WHERE s.rowid = (SELECT rowid FROM conkay_build_sharing
      WHERE build_id = s.build_id ORDER BY updated_at DESC, rowid DESC LIMIT 1))`);
  // Duplicate child rows: earliest lineage wins.
  db.exec(`DELETE FROM conkay_build_lineage WHERE rowid NOT IN (
    SELECT MIN(rowid) FROM conkay_build_lineage GROUP BY child_build_id)`);
  // Duplicate manual-claim slots: reassign later rows to the next free
  // slot for that copier+parent, preserving every lineage row.
  const manual = db.prepare(`SELECT rowid, copied_by, parent_build_id, copy_slot
    FROM conkay_build_lineage WHERE source_kind = 'manual_copy' ORDER BY rowid`).all();
  const seen = new Set();
  const maxSlot = new Map();
  const groupOf = (r) => JSON.stringify([r.copied_by, r.parent_build_id]);
  for (const r of manual) {
    const group = groupOf(r);
    maxSlot.set(group, Math.max(maxSlot.get(group) ?? -1, r.copy_slot));
  }
  for (const r of manual) {
    const group = groupOf(r);
    const key = JSON.stringify([group, r.copy_slot]);
    if (!seen.has(key)) { seen.add(key); continue; }
    const next = (maxSlot.get(group) ?? -1) + 1;
    maxSlot.set(group, next);
    seen.add(JSON.stringify([group, next]));
    db.prepare("UPDATE conkay_build_lineage SET copy_slot = ? WHERE rowid = ?").run(next, r.rowid);
  }
  // Duplicate overnight-winner claims: earliest keeps run/version, later
  // rows keep their lineage with the claim identity cleared.
  const winners = db.prepare(`SELECT rowid, run_id, version_id FROM conkay_build_lineage
    WHERE source_kind = 'overnight_winner' AND run_id IS NOT NULL AND version_id IS NOT NULL
    ORDER BY rowid`).all();
  const seenWinner = new Set();
  for (const r of winners) {
    const key = JSON.stringify([r.run_id, r.version_id]);
    if (!seenWinner.has(key)) { seenWinner.add(key); continue; }
    db.prepare("UPDATE conkay_build_lineage SET run_id = NULL, version_id = NULL WHERE rowid = ?")
      .run(r.rowid);
  }
}

export function up(db) {
  ensureTable(db, "conkay_build_sharing", SHARING_COLUMNS, "build_id");
  ensureTable(db, "conkay_build_lineage", LINEAGE_COLUMNS, "child_build_id");
  repairDuplicates(db);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_conkay_sharing_shared
      ON conkay_build_sharing(shared, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_conkay_lineage_parent
      ON conkay_build_lineage(parent_build_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conkay_lineage_copier
      ON conkay_build_lineage(copied_by, parent_build_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conkay_lineage_manual_claim
      ON conkay_build_lineage(copied_by, parent_build_id, copy_slot)
      WHERE source_kind = 'manual_copy';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conkay_lineage_winner_claim
      ON conkay_build_lineage(run_id, version_id)
      WHERE source_kind = 'overnight_winner' AND run_id IS NOT NULL AND version_id IS NOT NULL;
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS conkay_build_lineage");
  db.exec("DROP TABLE IF EXISTS conkay_build_sharing");
}
