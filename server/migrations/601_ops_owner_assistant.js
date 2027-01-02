// The owner's assistant: dated closures, reminders, what it asked and changed, the morning
// brief, and who booked or was followed up. Append-only; lib/ops-client-records.js also
// ensures this at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_special_days;
    DROP TABLE IF EXISTS ops_reminders;
    DROP TABLE IF EXISTS ops_owner_asks;
    DROP TABLE IF EXISTS ops_owner_settings;
    DROP INDEX IF EXISTS idx_ops_messages_business;
  `);
  const has = new Set(db.prepare("PRAGMA table_info(ops_customers)").all().map((c) => c.name));
  for (const column of ["booked_at", "followed_up_at", "no_follow_up"]) if (has.has(column)) db.exec(`ALTER TABLE ops_customers DROP COLUMN ${column}`);
  forgetOpsSchema(db);
}
