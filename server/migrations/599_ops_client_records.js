// Client agents remember each customer and lose no message: customers, what was said,
// messages not answered yet, and messages waiting to go out. Questions for the owner get a
// short number and belong to one person. Append-only; lib/ops-client-records.js also ensures
// this schema at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_outbox;
    DROP TABLE IF EXISTS ops_inbox;
    DROP TABLE IF EXISTS ops_messages;
    DROP TABLE IF EXISTS ops_customers;
    DROP INDEX IF EXISTS idx_ops_escalations_open_person;
    DROP INDEX IF EXISTS idx_ops_escalations_customer;
  `);
  const has = new Set(db.prepare("PRAGMA table_info(ops_escalations)").all().map((c) => c.name));
  // Questions tied to a person mean nothing without the person.
  if (has.has("customer_id")) db.exec("DELETE FROM ops_escalations WHERE customer_id IS NOT NULL");
  for (const name of ["ref", "customer_id", "kind", "media_json", "answer", "closed_at", "alert_message_id"]) {
    if (has.has(name)) db.exec(`ALTER TABLE ops_escalations DROP COLUMN ${name}`);
  }
  forgetOpsSchema(db);
}
