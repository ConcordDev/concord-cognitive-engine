// Customer routing for operator-provisioned business agents: one
// route row per customer identity, plus the escalation owner-alert
// timestamp. Append-only; lib/ops-provisioning.js also ensures this
// schema at runtime so the tools work before migrate runs.

import { ensureOpsSchema, forgetOpsSchema } from "../lib/ops-provisioning.js";

export function up(db) {
  ensureOpsSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS ops_customer_routes;");
  db.exec("DROP TABLE IF EXISTS ops_gateway_usage;");
  db.exec("DROP TABLE IF EXISTS ops_alert_claims;");
  db.exec("DROP INDEX IF EXISTS idx_ops_escalations_open_question;");
  db.exec("DROP INDEX IF EXISTS idx_ops_escalations_open_key;");
  const cols = db.prepare("PRAGMA table_info(ops_escalations)").all().map((c) => c.name);
  if (cols.includes("notified_at")) {
    db.exec("ALTER TABLE ops_escalations DROP COLUMN notified_at;");
  }
  if (cols.includes("question_key")) {
    db.exec("ALTER TABLE ops_escalations DROP COLUMN question_key;");
  }
  forgetOpsSchema(db);
}
