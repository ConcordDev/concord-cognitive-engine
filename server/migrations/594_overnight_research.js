// Overnight research jobs: durable per-user queue with persisted
// gather/synthesize steps. Append-only; lib/research/overnight.js also
// ensures this schema at runtime so actions work before migrate runs.

import { ensureOvernightSchema, forgetOvernightSchema } from "../lib/research/overnight.js";

export function up(db) {
  ensureOvernightSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS overnight_research_jobs;");
  forgetOvernightSchema(db);
}
