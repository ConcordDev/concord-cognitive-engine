// The waiting list for a client's bookings: who wants a time that is taken, and who has been
// told one opened. Append-only; lib/ops-client-records.js also ensures this at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_waitlist;");
  forgetOpsSchema(db);
}
