/**
 * Money is off: with no operator switch, every services payment macro refuses
 * with "Concord doesn't take payments yet." and non-payment macros still work.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerServicesActions from "../domains/services.js";

delete process.env.CONCORD_SERVICES_PAYMENTS;
const map = new Map();
const ctx = { actor: { userId: "user_a" }, userId: "user_a" };
const call = (k, p) => map.get(`services.${k}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("services — payments are off by default", () => {
  before(() => registerServicesActions((d, n, fn) => map.set(`${d}.${n}`, fn)));
  beforeEach(() => { globalThis._concordSTATE = {}; delete process.env.CONCORD_SERVICES_PAYMENTS; });

  for (const name of ["paymentCapture", "bookingCreatePaymentIntent", "bookingConfirmPayment", "paymentRefund"]) {
    it(`${name} refuses`, async () => {
      const r = await call(name, { amount: 10, subtotal: 10, method: "cash" });
      assert.equal(r.ok, false);
      assert.match(r.error, /doesn't take payments yet/);
    });
  }

  it("the booking grid still works", () => {
    const r = call("bookingGridCreate", { client: "Ada", staff: "Jo", service: "Cut", time: "10:00", duration: 60 });
    assert.equal(r.ok, true);
  });
});
