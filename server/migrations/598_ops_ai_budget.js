// Monthly AI spend and caps per operator-provisioned business, plus shared
// pool top-ups. Append-only; lib/ops-ai-budget.js also ensures this schema at
// runtime.

import { ensureAiBudgetSchema, forgetAiBudgetSchema } from "../lib/ops-ai-budget.js";

export function up(db) {
  ensureAiBudgetSchema(db, { force: true });
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_ai_alerts;
    DROP TABLE IF EXISTS ops_ai_topups;
    DROP TABLE IF EXISTS ops_ai_caps;
    DROP TABLE IF EXISTS ops_ai_spend;
  `);
  forgetAiBudgetSchema(db);
}
