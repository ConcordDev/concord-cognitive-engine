// A client's private page: agreement, welcome, messages and calls. Append-only;
// lib/ops-provisioning.js also ensures this at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";
import { dropClientPage } from "../lib/ops-client-page.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  dropClientPage(db);
  forgetOpsSchema(db);
}
