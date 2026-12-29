// Cross-process checkout lock rows for operator provisioning: the
// refresh/expire/mint sequence for one business is serialized across
// server processes sharing the database, not only inside one process.
// Append-only; lib/ops-provisioning.js also ensures this schema at
// runtime so the tools work before migrate runs.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_checkout_locks;");
  forgetOpsSchema(db);
}
