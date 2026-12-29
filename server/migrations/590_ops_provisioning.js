// Operator-scoped provisioning store: per-operator keys, businesses
// bound to one operator, knowledge, pairing codes, escalations, and an
// audit row per tool call. Append-only; lib/ops-provisioning.js also
// ensures this schema at runtime so the tools work before migrate runs.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  // ensureOpsSchema creates every ops_* table (including the checkout
  // history table migration 591 names), so down drops all of them.
  db.exec(`
    DROP TABLE IF EXISTS ops_checkout_sessions;
    DROP TABLE IF EXISTS ops_audit;
    DROP TABLE IF EXISTS ops_escalations;
    DROP TABLE IF EXISTS ops_pairings;
    DROP TABLE IF EXISTS ops_knowledge;
    DROP TABLE IF EXISTS ops_businesses;
    DROP TABLE IF EXISTS ops_operator_keys;
  `);
  forgetOpsSchema(db);
}
