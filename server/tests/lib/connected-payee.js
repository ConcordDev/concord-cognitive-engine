// A stand-in for the stripe_connected_accounts table, for lens tests that run
// without a database. Lens card payments go to the owner's connected Stripe
// account (lib/stripe.js payeeConnectedAccount), so a test merchant must be
// "connected" before a PaymentIntent can be created for them.
//
//   globalThis._concordSTATE.db = connectedPayeeDb({ u: "acct_test_u" });
//
// `kinds` is the business code Stripe has on file for an account, which
// decides Concord's share (shopFeeRate): { acct_test_u: "5999" }.
export function connectedPayeeDb(accounts = {}, kinds = {}) {
  return {
    prepare(sql = "") {
      return {
        get(userId) {
          if (sql.includes("business_mcc")) return { business_mcc: kinds[userId] ?? null };
          const id = accounts[userId];
          return id ? { stripe_account_id: id, onboarding_complete: 1 } : undefined;
        },
      };
    },
  };
}
