// Audit 1 D7: calculateFee fail-closed must not be bypassed by
// prototype keys (`type in FEES` is true for toString/constructor/...).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateFee } from "../../economy/fees.js";

describe("D7 calculateFee prototype keys", () => {
  it("prototype/inherited keys throw unknown_transaction_type, never NaN", () => {
    for (const t of ["toString", "constructor", "hasOwnProperty", "__proto__", "valueOf", "isPrototypeOf"]) {
      assert.throws(() => calculateFee(t, 100), /unknown_transaction_type/, t);
    }
  });
  it("known + exempt types still price exactly (6% marketplace)", () => {
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 100), { fee: 6, net: 94, rate: 0.06 });
    assert.deepEqual(calculateFee("REFUND", 40), { fee: 0, net: 40, rate: 0 });
    assert.throws(() => calculateFee("NOPE", 100), /unknown_transaction_type/);
  });
  it("non-finite amount throws instead of NaN fee/net", () => {
    for (const a of [NaN, Infinity, "100", null, undefined]) {
      assert.throws(() => calculateFee("TRANSFER", a), /invalid_amount/, String(a));
    }
  });
  it("Audit 2 E4: negative amount throws invalid_amount for fee + exempt types; zero still prices", () => {
    for (const t of ["TRANSFER", "REFUND", "MARKETPLACE_PURCHASE", "TOKEN_PURCHASE"]) {
      assert.throws(() => calculateFee(t, -5), /invalid_amount/, t);
      assert.throws(() => calculateFee(t, -0.01), /invalid_amount/, t);
    }
    assert.deepEqual(calculateFee("REFUND", 0), { fee: 0, net: 0, rate: 0 });
    assert.ok(calculateFee("TRANSFER", -0).fee === 0 && calculateFee("TRANSFER", -0).net === 0);
  });
});
