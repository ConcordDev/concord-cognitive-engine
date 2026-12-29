// 563: persisted 3D generation usage counters + server generation
// provenance. gen3d_usage: one row per (scope, period, user): scope
// 'user_day'/'user_month' are the per-user daily/monthly caps (prep and
// moderation counted, anonymous bucket included), scopes
// 'primary_month'/'fal_month'/'hf_month'/'concept_month' are the global
// monthly provider budgets (user_id '' there), charged when a provider
// accepts work. Counts are
// reservations: incremented before a generation starts, released when
// it fails before producing a usable model.
// gen3d_generations: one row per completed generation, written only by
// the server at generation time and bound to the GLB content hash —
// the record a licence-class claim is verified against (a declared
// licence tag on an artifact never overrides a blocked class alone).
export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS gen3d_usage (
      scope       TEXT NOT NULL,
      period      TEXT NOT NULL,
      user_id     TEXT NOT NULL DEFAULT '',
      count       INTEGER NOT NULL DEFAULT 0,
      updated_at  INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, period, user_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS gen3d_generations (
      id            TEXT PRIMARY KEY,
      provider      TEXT NOT NULL,
      task_id       TEXT,
      license_class TEXT NOT NULL,
      user_id       TEXT NOT NULL DEFAULT '',
      raw_sha256    TEXT,
      asset_sha256  TEXT,
      asset_ref     TEXT,
      created_at    INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;
  `);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS gen3d_generations; DROP TABLE IF EXISTS gen3d_usage");
}
