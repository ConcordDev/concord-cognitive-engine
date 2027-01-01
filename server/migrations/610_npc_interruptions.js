// What has broken into someone's day: why, where it sent them, and when they go back to it. One open
// row a person (lib/npc-interruptions.js). What happened is kept in world_consequences; this is only
// the part still going on.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS npc_interruptions (
      npc_id         TEXT    PRIMARY KEY,
      world_id       TEXT    NOT NULL,
      reason         TEXT    NOT NULL,
      cause          TEXT    NOT NULL,
      weight         INTEGER NOT NULL,
      actor_kind     TEXT,
      actor_id       TEXT,
      activity_kind  TEXT    NOT NULL,
      location_kind  TEXT    NOT NULL,
      target_x       REAL    NOT NULL,
      target_z       REAL    NOT NULL,
      began_at       INTEGER NOT NULL,
      ends_at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_npc_interruptions_world ON npc_interruptions(world_id, ends_at);
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS npc_interruptions;");
}
