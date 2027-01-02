// Bookings made through a client's agent: services, booking rules, bookings, and the
// five-minute stretches each one takes, keyed so no time can be taken twice. Append-only;
// lib/ops-client-records.js also ensures this at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_booking_drafts;
    DROP TABLE IF EXISTS ops_booking_cells;
    DROP TABLE IF EXISTS ops_bookings;
    DROP TABLE IF EXISTS ops_booking_rules;
    DROP TABLE IF EXISTS ops_services;
  `);
  const has = new Set(db.prepare("PRAGMA table_info(ops_outbox)").all().map((c) => c.name));
  if (has.has("about")) db.exec("ALTER TABLE ops_outbox DROP COLUMN about");
  if (has.has("sent_id")) db.exec("ALTER TABLE ops_outbox DROP COLUMN sent_id");
  forgetOpsSchema(db);
}
