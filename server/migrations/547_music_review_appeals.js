export const description = "Private artist appeals tied to individual distribution decisions";

export function up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS dtu_music_appeals (
    decision_id INTEGER PRIMARY KEY REFERENCES dtu_product_decisions(id),
    evidence_ref TEXT NOT NULL, submitted_at INTEGER NOT NULL
  )`);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS dtu_music_appeals");
}
