// server/migrations/525_ai_cost_controls.js
//
// AI cost controls: the shared, database-backed substrate behind the
// citizen-creation gate, the citizen call caps and the free conscious-brain
// budget. Database-backed so a change takes effect without a deploy, and so
// the writer, the sim process and every HTTP worker read and count the same
// numbers (they share this SQLite file through WAL).
//
//   ai_cost_settings      operator-tunable values (key -> JSON value). Read on
//                         every check, so an admin change applies immediately.
//                         lib/ai-cost-settings.js owns the keys and defaults.
//   citizen_creation_log  one row per citizen a human created, so per-member
//                         and platform-wide creation quotas are counted, not
//                         guessed. Internal/system creations are not logged.
//   citizen_activity      the last time a human touched a citizen (get /
//                         session / outreach). Drives the dormant-citizen
//                         pause, which is off by default.
//   ai_usage_daily        per (scope, subject, UTC day) call + token counters
//                         for the daily caps (scope e.g. 'citizen_idle',
//                         'conscious_free'; subject a citizen id, a user id,
//                         or '*' for the platform total).
//
// Additive and idempotent: four new tables, CREATE ... IF NOT EXISTS. No
// existing table or row is touched; every citizen and its state is preserved.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_cost_settings (
      key         TEXT PRIMARY KEY,
      value_json  TEXT NOT NULL,
      updated_by  TEXT,
      updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS citizen_creation_log (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      emergent_id  TEXT NOT NULL,
      user_id      TEXT NOT NULL,
      day          TEXT NOT NULL,
      created_at   INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_citizen_creation_user_day ON citizen_creation_log(user_id, day);
    CREATE INDEX IF NOT EXISTS idx_citizen_creation_day ON citizen_creation_log(day);

    CREATE TABLE IF NOT EXISTS citizen_activity (
      emergent_id    TEXT PRIMARY KEY,
      last_human_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_daily (
      scope      TEXT NOT NULL,
      subject    TEXT NOT NULL,
      day        TEXT NOT NULL,
      calls      INTEGER NOT NULL DEFAULT 0,
      tokens     INTEGER NOT NULL DEFAULT 0,
      refused    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (scope, subject, day)
    );
  `);
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ai_usage_daily;
    DROP TABLE IF EXISTS citizen_activity;
    DROP TABLE IF EXISTS citizen_creation_log;
    DROP TABLE IF EXISTS ai_cost_settings;
  `);
}
