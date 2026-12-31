// Operator service sales: which account an operator is paid to, one row per
// client charge, and every share movement (written before Stripe is called).
// Append-only; economy/operator-sales.js also ensures this schema at runtime.

import { ensureOperatorSalesSchema } from "../economy/operator-sales.js";

export function up(db) {
  ensureOperatorSalesSchema(db);
}

export function down(db) {
  db.exec(`
    DROP TABLE IF EXISTS ops_sale_moves;
    DROP TABLE IF EXISTS ops_sales;
    DROP TABLE IF EXISTS ops_operator_accounts;
  `);
}
