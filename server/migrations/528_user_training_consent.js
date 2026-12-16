// server/migrations/528_user_training_consent.js
//
// Per-user consent for brain training data. Default is NO.
//
//   user_training_consent  one row per user who has answered the question.
//                          No row = never asked = no. choice is 'yes' or
//                          'no'; policy_version records which wording they
//                          answered, so a changed policy can ask again.
//
// It also flips every existing brain_interactions row to
// train_consented = 0. Migration 109 defaulted that column to 1, which was
// never a user's answer; from here on lib/brain-training/interaction-log.js
// writes the flag explicitly from this table. Additive and idempotent.

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_training_consent (
      user_id         TEXT PRIMARY KEY,
      choice          TEXT NOT NULL CHECK (choice IN ('yes','no')),
      policy_version  INTEGER NOT NULL,
      decided_at      INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `);
  const hasBi = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='brain_interactions'").get();
  if (hasBi) db.exec("UPDATE brain_interactions SET train_consented = 0 WHERE train_consented <> 0");
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS user_training_consent");
}
