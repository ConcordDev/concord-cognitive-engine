// Quotes, invoices, how each shop gets paid, and where each quiet lead is in the follow-ups.
// Append-only; lib/ops-client-records.js also ensures this at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_chases;
    DROP TABLE IF EXISTS ops_paid_rules;
    DROP TABLE IF EXISTS ops_papers;
    DROP INDEX IF EXISTS idx_ops_customers_review;
  `);
  const jobs = new Set(db.prepare("PRAGMA table_info(ops_bookings)").all().map((c) => c.name));
  if (jobs.has("outcome")) db.exec("ALTER TABLE ops_bookings DROP COLUMN outcome");
  if (jobs.has("asked_done")) db.exec("ALTER TABLE ops_bookings DROP COLUMN asked_done");
  const people = new Set(db.prepare("PRAGMA table_info(ops_customers)").all().map((c) => c.name));
  if (people.has("review_at")) db.exec("ALTER TABLE ops_customers DROP COLUMN review_at");
  if (people.has("review_asked_at")) db.exec("ALTER TABLE ops_customers DROP COLUMN review_asked_at");
  forgetOpsSchema(db);
}
