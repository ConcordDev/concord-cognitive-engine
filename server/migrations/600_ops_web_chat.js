// Photos sent from a client website's chat, kept until the owner has them. Append-only;
// lib/ops-client-records.js also ensures this table at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_files");
  forgetOpsSchema(db);
}
