// Operator service sales: when the operator's share may be sent, and which
// hosting subscription billed the charge. Rows from before this have neither,
// and are paid as soon as the operator can be.

import { ensureOperatorSalesSchema } from "../economy/operator-sales.js";

export function up(db) {
  ensureOperatorSalesSchema(db);
}

export function down(db) {
  db.exec("ALTER TABLE ops_sales DROP COLUMN release_at; ALTER TABLE ops_sales DROP COLUMN subscription_id;");
}
