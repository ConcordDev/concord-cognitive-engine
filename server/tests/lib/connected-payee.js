// A stand-in for the stripe_connected_accounts table, for lens tests that run
// without a database. Lens card payments go to the owner's connected Stripe
// account (lib/stripe.js payeeConnectedAccount), so a test merchant must be
// "connected" before a PaymentIntent can be created for them.
//
//   globalThis._concordSTATE.db = connectedPayeeDb({ u: "acct_test_u" });
export function connectedPayeeDb(accounts = {}) {
  return {
    prepare() {
      return {
        get(userId) {
          const id = accounts[userId];
          return id ? { stripe_account_id: id, onboarding_complete: 1 } : undefined;
        },
      };
    },
  };
}
