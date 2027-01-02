// The other ways customers reach a shop (texts, Messenger, Instagram, WhatsApp, forwarded mail),
// and who wrote first or said stop. Append-only; lib/ops-client-records.js also ensures this.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_door_log; DROP TABLE IF EXISTS ops_doors;");
  const people = new Set(db.prepare("PRAGMA table_info(ops_customers)").all().map((c) => c.name));
  if (people.has("unreachable")) db.exec("ALTER TABLE ops_customers DROP COLUMN unreachable");
  forgetOpsSchema(db);
}
