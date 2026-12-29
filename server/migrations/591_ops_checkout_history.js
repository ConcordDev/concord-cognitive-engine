// Checkout-session history + audit actor_id for operator provisioning:
// every issued hosted-checkout session stays trackable (superseded
// sessions are expired provider-side, never silently orphaned), and
// guard denials can name a non-operator probing actor. Append-only;
// lib/ops-provisioning.js also ensures this schema at runtime.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_checkout_sessions;");
  forgetOpsSchema(db);
  // actor_id stays: dropping an audit column would destroy denial
  // history, and the column is harmless without this migration.
}
