// GB-1767: recentEvaluableCreations (lib/npc-simulator.js) filtered
// shelters with a per-row json_extract over ~230k concordia_creation
// rows per world — up to 17 s synchronous, ~300 calls in 8 minutes
// during the 2026-12-04 writer freeze. This migration gives the read
// an index and a real column:
//
//   structure_type — the content's $.structureType, backfilled here
//     for existing concordia_creation rows and written by
//     buildStructure for new ones; NULL for everything else (a
//     player's creation names no structureType and stays evaluable,
//     exactly as the json_extract predicate treated it).
//   idx_dtus_type_world_created — serves the read's type + world
//     filter in created_at order, so the LIMIT stops at the newest
//     matches instead of walking the world's whole creation set.
//
// Additive and idempotent.

export function up(db) {
  const tableInfo = db.prepare("PRAGMA table_info(dtus)").all();
  if (tableInfo.length === 0) return; // no dtus table (JSON backend)

  if (!tableInfo.some((col) => col.name === "structure_type")) {
    db.exec(`ALTER TABLE dtus ADD COLUMN structure_type TEXT`);
  }
  db.exec(`
    UPDATE dtus
       SET structure_type = json_extract(content, '$.structureType')
     WHERE type = 'concordia_creation' AND structure_type IS NULL;
    CREATE INDEX IF NOT EXISTS idx_dtus_type_world_created
      ON dtus(type, world_id, created_at DESC);
  `);
}

export function down(db) {
  db.exec(`DROP INDEX IF EXISTS idx_dtus_type_world_created`);
  // SQLite cannot drop the column portably; structure_type stays.
}
