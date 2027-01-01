// server/migrations/605_connected_account_business_type.js
//
// What kind of business a connected Stripe account is, as Stripe's merchant
// category code. Concord takes no share of healthcare or government payments,
// so a shop's card fee needs to know (lib/stripe.js#shopFeeRate). Empty means
// Stripe has not told us yet.

function hasColumn(db) {
  return db.pragma("table_info(stripe_connected_accounts)").some((c) => c.name === "business_mcc");
}

export function up(db) {
  if (!hasColumn(db)) db.exec("ALTER TABLE stripe_connected_accounts ADD COLUMN business_mcc TEXT");
}

export function down(db) {
  if (hasColumn(db)) db.exec("ALTER TABLE stripe_connected_accounts DROP COLUMN business_mcc");
}
