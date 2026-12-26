// ConKay saved materials (2026-12-26): a person's own materials (a blend they
// mixed, a filament they measured, a supplier's datasheet stock), saved once
// with every value's source and used by any of their builds by id. A row holds
// the material as the person wrote it; it is re-checked by the same rules as a
// material defined inside a design every time it is read.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conkay_saved_materials (
      user_id     TEXT NOT NULL,
      material_id TEXT NOT NULL,
      spec_json   TEXT NOT NULL,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, material_id)
    );
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS conkay_saved_materials");
}
