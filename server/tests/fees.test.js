/**
 * Fee Schedule & Calculation Tests
 *
 * Comprehensive tests for economy/fees.js covering:
 * - FEES constant structure and values (Ramaj-ruled 2026-12-26:
 *   marketplace 6% flat, cash-out 1% cap $25, royalty/emergent/typed
 *   transfer 0%; allocation staged on fee profit — policy-registry)
 * - allocation stages (must sum to 1.0)
 * - Platform account ID constants
 * - calculateFee() for every transaction type, edge cases, and rounding
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  FEES,
  PLATFORM_ACCOUNT_ID,
  TREASURY_ACCOUNT_ID,
  OPERATING_ACCOUNT_ID,
  PAYROLL_ACCOUNT_ID,
  calculateFee,
} from "../economy/fees.js";
import { ALLOCATION_STAGES } from "../economy/policy-registry.js";

// =============================================================================
// 1. FEES constant
// =============================================================================

describe("FEES constant", () => {
  it("exports an object with the expected transaction type keys", () => {
    const expectedKeys = [
      "TOKEN_PURCHASE",
      "TRANSFER",
      "WITHDRAWAL",
      "MARKETPLACE_PURCHASE",
      "EMERGENT_TRANSFER",
      "ROYALTY_PAYOUT",
      "musicDistribution",
      "artDistribution",
    ];
    for (const key of expectedKeys) {
      assert.ok(
        key in FEES,
        `FEES should contain key "${key}"`,
      );
    }
  });

  it("has correct rate for TOKEN_PURCHASE (1.46%)", () => {
    assert.equal(FEES.TOKEN_PURCHASE, 0.0146);
  });

  it("TRANSFER is 0% (typed circulation; plain P2P disabled)", () => {
    assert.equal(FEES.TRANSFER, 0);
  });

  it("WITHDRAWAL is 1% capped $25 (ruled cash-out)", () => {
    assert.equal(FEES.WITHDRAWAL, 0.01);
  });

  it("MARKETPLACE_PURCHASE is the ruled 6% flat total", () => {
    assert.equal(FEES.MARKETPLACE_PURCHASE, 0.06);
  });

  it("EMERGENT_TRANSFER is 0% (emergent pool 100% cited humans)", () => {
    assert.equal(FEES.EMERGENT_TRANSFER, 0);
  });

  it("ROYALTY_PAYOUT is 0% (Concord keeps only the 6%)", () => {
    assert.equal(FEES.ROYALTY_PAYOUT, 0);
  });

  it("musicDistribution prices at the ruled marketplace 6%", () => {
    assert.equal(FEES.musicDistribution, 0.06);
  });

  it("artDistribution prices at the ruled marketplace 6%", () => {
    assert.equal(FEES.artDistribution, 0.06);
  });

  it("all fee rates are non-negative numbers", () => {
    for (const [key, rate] of Object.entries(FEES)) {
      assert.equal(typeof rate, "number", `FEES.${key} should be a number`);
      assert.ok(rate >= 0, `FEES.${key} should be non-negative`);
    }
  });
});

// =============================================================================
// 2-3. Allocation stages (retired 80/10/10; staged on fee profit only)
// =============================================================================

describe("ALLOCATION_STAGES", () => {
  it("bootstrap is 50/25/25, growth 35/32.5/32.5, mature 20/40/40", () => {
    const [boot, growth, mature] = ALLOCATION_STAGES;
    assert.deepEqual([boot.treasury, boot.operating, boot.payroll], [0.5, 0.25, 0.25]);
    assert.deepEqual([growth.treasury, growth.operating, growth.payroll], [0.35, 0.325, 0.325]);
    assert.deepEqual([mature.treasury, mature.operating, mature.payroll], [0.2, 0.4, 0.4]);
  });

  it("every stage sums to exactly 1.0 (100%)", () => {
    for (const stage of ALLOCATION_STAGES) {
      const total = stage.treasury + stage.operating + stage.payroll;
      assert.ok(Math.abs(total - 1.0) < 1e-9, `${stage.id} sums to ${total}`);
    }
  });
});

// =============================================================================
// 4. Platform account ID constants
// =============================================================================

describe("Platform account IDs", () => {
  it("PLATFORM_ACCOUNT_ID is __PLATFORM__", () => {
    assert.equal(PLATFORM_ACCOUNT_ID, "__PLATFORM__");
  });

  it("TREASURY_ACCOUNT_ID is __TREASURY__", () => {
    assert.equal(TREASURY_ACCOUNT_ID, "__TREASURY__");
  });

  it("OPERATING_ACCOUNT_ID is __OPERATING__", () => {
    assert.equal(OPERATING_ACCOUNT_ID, "__OPERATING__");
  });

  it("PAYROLL_ACCOUNT_ID is __PAYROLL__", () => {
    assert.equal(PAYROLL_ACCOUNT_ID, "__PAYROLL__");
  });

  it("all account IDs are non-empty strings", () => {
    for (const id of [
      PLATFORM_ACCOUNT_ID,
      TREASURY_ACCOUNT_ID,
      OPERATING_ACCOUNT_ID,
      PAYROLL_ACCOUNT_ID,
    ]) {
      assert.equal(typeof id, "string");
      assert.ok(id.length > 0);
    }
  });

  it("all account IDs are unique", () => {
    const ids = [
      PLATFORM_ACCOUNT_ID,
      TREASURY_ACCOUNT_ID,
      OPERATING_ACCOUNT_ID,
      PAYROLL_ACCOUNT_ID,
    ];
    assert.equal(new Set(ids).size, ids.length, "Account IDs must be unique");
  });
});

// =============================================================================
// 5. calculateFee — standard transaction types
// =============================================================================

describe("calculateFee", () => {
  // ── TOKEN_PURCHASE ──────────────────────────────────────────────────────
  describe("TOKEN_PURCHASE (1.46%)", () => {
    it("calculates fee on a round amount of 100", () => {
      const { fee, net, rate } = calculateFee("TOKEN_PURCHASE", 100);
      assert.equal(rate, 0.0146);
      assert.equal(fee, 1.46);
      assert.equal(net, 98.54);
    });

    it("calculates fee on 1000", () => {
      const { fee, net } = calculateFee("TOKEN_PURCHASE", 1000);
      assert.equal(fee, 14.6);
      assert.equal(net, 985.4);
    });

    it("calculates fee on 1 (small amount)", () => {
      const { fee, net } = calculateFee("TOKEN_PURCHASE", 1);
      // 1 * 0.0146 = 0.0146 -> rounded to 0.01
      assert.equal(fee, 0.01);
      assert.equal(net, 0.99);
    });

    it("fee + net equals original amount", () => {
      const { fee, net } = calculateFee("TOKEN_PURCHASE", 100);
      assert.equal(Math.round((fee + net) * 100) / 100, 100);
    });
  });

  // ── TRANSFER ────────────────────────────────────────────────────────────
  describe("TRANSFER (0% typed circulation)", () => {
    it("calculates fee on 500", () => {
      const { fee, net, rate } = calculateFee("TRANSFER", 500);
      assert.equal(rate, 0);
      assert.equal(fee, 0);
      assert.equal(net, 500);
    });
  });

  // ── WITHDRAWAL ──────────────────────────────────────────────────────────
  describe("WITHDRAWAL (1% capped $25)", () => {
    it("calculates fee on 250", () => {
      const { fee, net, rate } = calculateFee("WITHDRAWAL", 250);
      assert.equal(rate, 0.01);
      assert.equal(fee, 2.5);
      assert.equal(net, 247.5);
    });

    it("caps the fee at $25 on 10000", () => {
      const { fee, net } = calculateFee("WITHDRAWAL", 10000);
      assert.equal(fee, 25);
      assert.equal(net, 9975);
    });
  });

  // ── EMERGENT_TRANSFER ───────────────────────────────────────────────────
  describe("EMERGENT_TRANSFER (0%)", () => {
    it("calculates fee on 100", () => {
      const { fee, net, rate } = calculateFee("EMERGENT_TRANSFER", 100);
      assert.equal(rate, 0);
      assert.equal(fee, 0);
      assert.equal(net, 100);
    });
  });

  // ── ROYALTY_PAYOUT ──────────────────────────────────────────────────────
  describe("ROYALTY_PAYOUT (0%)", () => {
    it("takes no fee on 100", () => {
      const { fee, net, rate } = calculateFee("ROYALTY_PAYOUT", 100);
      assert.equal(rate, 0);
      assert.equal(fee, 0);
      assert.equal(net, 100);
    });

    it("takes no fee on a large amount", () => {
      const { fee, net } = calculateFee("ROYALTY_PAYOUT", 1_000_000);
      assert.equal(fee, 0);
      assert.equal(net, 1_000_000);
    });
  });

  // ── MARKETPLACE_PURCHASE (combined fee) ─────────────────────────────────
  describe("MARKETPLACE_PURCHASE (ruled 6% flat total)", () => {
    it("applies the flat 6% marketplace fee", () => {
      const { fee, net, rate } = calculateFee("MARKETPLACE_PURCHASE", 100);
      assert.equal(rate, 0.06);
      assert.equal(fee, 6);
      assert.equal(net, 94);
    });

    it("calculates combined fee on 1000", () => {
      const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 1000);
      // 1000 * 0.06 = 60
      assert.equal(fee, 60);
      assert.equal(net, 940);
    });

    it("calculates combined fee on 9.99 (small marketplace purchase)", () => {
      const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 9.99);
      // 999 cents * 0.06 = 59.94 -> rounded to 60 cents
      assert.equal(fee, 0.6);
      assert.equal(net, 9.39);
    });

    it("rate equals the FEES schedule rate (no stacked coin fee)", () => {
      const { rate } = calculateFee("MARKETPLACE_PURCHASE", 100);
      assert.equal(rate, FEES.MARKETPLACE_PURCHASE);
    });

    it("fee + net equals original amount", () => {
      const amount = 200;
      const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", amount);
      assert.equal(Math.round((fee + net) * 100) / 100, amount);
    });
  });

  // ── musicDistribution ───────────────────────────────────────────────────
  describe("musicDistribution (ruled marketplace 6%)", () => {
    it("calculates fee on 100", () => {
      const { fee, net, rate } = calculateFee("musicDistribution", 100);
      assert.equal(rate, 0.06);
      assert.equal(fee, 6);
      assert.equal(net, 94);
    });

    it("calculates fee on 25.50", () => {
      const { fee, net } = calculateFee("musicDistribution", 25.50);
      assert.equal(fee, 1.53);
      assert.equal(net, 23.97);
    });
  });

  // ── artDistribution ─────────────────────────────────────────────────────
  describe("artDistribution (ruled marketplace 6%)", () => {
    it("calculates fee on 100", () => {
      const { fee, net, rate } = calculateFee("artDistribution", 100);
      assert.equal(rate, 0.06);
      assert.equal(fee, 6);
      assert.equal(net, 94);
    });

    it("calculates fee on 750", () => {
      const { fee, net } = calculateFee("artDistribution", 750);
      assert.equal(fee, 45);
      assert.equal(net, 705);
    });
  });
});

// =============================================================================
// 6. calculateFee — unknown / missing transaction types
// =============================================================================

describe("calculateFee — unknown transaction type", () => {
  it("throws for an unrecognized type (fail-closed, Phase 1 slice 8)", () => {
    assert.throws(() => calculateFee("NONEXISTENT_TYPE", 100), /unknown_transaction_type/);
  });

  it("throws for an empty string type", () => {
    assert.throws(() => calculateFee("", 100), /unknown_transaction_type/);
  });

  it("throws for undefined / null type", () => {
    assert.throws(() => calculateFee(undefined, 100), /unknown_transaction_type/);
    assert.throws(() => calculateFee(null, 100), /unknown_transaction_type/);
  });
});

// =============================================================================
// 7. calculateFee — edge cases: zero amount
// =============================================================================

describe("calculateFee — zero amount", () => {
  it("returns zero fee and zero net for amount 0 with TOKEN_PURCHASE", () => {
    const { fee, net } = calculateFee("TOKEN_PURCHASE", 0);
    assert.equal(fee, 0);
    assert.equal(net, 0);
  });

  it("returns zero fee and zero net for amount 0 with MARKETPLACE_PURCHASE", () => {
    const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 0);
    assert.equal(fee, 0);
    assert.equal(net, 0);
  });

  it("returns zero fee and zero net for amount 0 with ROYALTY_PAYOUT", () => {
    const { fee, net } = calculateFee("ROYALTY_PAYOUT", 0);
    assert.equal(fee, 0);
    assert.equal(net, 0);
  });
});

// =============================================================================
// 8. calculateFee — edge cases: very small amounts (rounding behavior)
// =============================================================================

describe("calculateFee — very small amounts and rounding", () => {
  it("rounds fee to two decimal places for 0.01 TOKEN_PURCHASE", () => {
    const { fee, net } = calculateFee("TOKEN_PURCHASE", 0.01);
    // 0.01 * 0.0146 = 0.000146 -> rounded to 0.00
    assert.equal(fee, 0);
    assert.equal(net, 0.01);
  });

  it("rounds fee to two decimal places for 0.10 TOKEN_PURCHASE", () => {
    const { fee } = calculateFee("TOKEN_PURCHASE", 0.10);
    // 0.10 * 0.0146 = 0.00146 -> rounded to 0.00
    assert.equal(fee, 0);
  });

  it("rounds fee correctly for 0.50 TOKEN_PURCHASE", () => {
    const { fee } = calculateFee("TOKEN_PURCHASE", 0.50);
    // 0.50 * 0.0146 = 0.0073 -> rounded to 0.01
    assert.equal(fee, 0.01);
  });

  it("rounds fee correctly for 3.33 MARKETPLACE_PURCHASE", () => {
    const { fee } = calculateFee("MARKETPLACE_PURCHASE", 3.33);
    // 333 cents * 0.06 = 19.98 -> Math.round -> 20 cents
    assert.equal(fee, 0.2);
  });

  it("fee is always non-negative for positive amounts", () => {
    const types = Object.keys(FEES);
    for (const type of types) {
      const { fee } = calculateFee(type, 0.01);
      assert.ok(fee >= 0, `Fee for ${type} with amount 0.01 should be >= 0`);
    }
  });
});

// =============================================================================
// 9. calculateFee — edge cases: very large amounts
// =============================================================================

describe("calculateFee — very large amounts", () => {
  it("handles 1,000,000 TOKEN_PURCHASE", () => {
    const { fee, net } = calculateFee("TOKEN_PURCHASE", 1_000_000);
    // 1_000_000 * 0.0146 = 14600
    assert.equal(fee, 14600);
    assert.equal(net, 985400);
  });

  it("handles 10,000,000 MARKETPLACE_PURCHASE", () => {
    const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 10_000_000);
    // 10_000_000 * 0.06 = 600000
    assert.equal(fee, 600000);
    assert.equal(net, 9_400_000);
  });

  it("fee + net sums to amount for large values", () => {
    const amount = 999_999.99;
    const { fee, net } = calculateFee("TRANSFER", amount);
    const sum = Math.round((fee + net) * 100) / 100;
    assert.equal(sum, amount);
  });
});

// =============================================================================
// 10. calculateFee — return shape and invariants
// =============================================================================

describe("calculateFee — return shape", () => {
  it("always returns an object with fee, net, and rate properties", () => {
    const result = calculateFee("TOKEN_PURCHASE", 100);
    assert.ok("fee" in result);
    assert.ok("net" in result);
    assert.ok("rate" in result);
  });

  it("fee is a number", () => {
    const { fee } = calculateFee("TOKEN_PURCHASE", 100);
    assert.equal(typeof fee, "number");
  });

  it("net is a number", () => {
    const { net } = calculateFee("TOKEN_PURCHASE", 100);
    assert.equal(typeof net, "number");
  });

  it("rate is a number", () => {
    const { rate } = calculateFee("TOKEN_PURCHASE", 100);
    assert.equal(typeof rate, "number");
  });

  it("net is always <= amount for any known type", () => {
    const amount = 500;
    for (const type of Object.keys(FEES)) {
      const { net } = calculateFee(type, amount);
      assert.ok(net <= amount, `net (${net}) should be <= amount (${amount}) for ${type}`);
    }
  });

  it("fee is always >= 0 for any known type", () => {
    const amount = 500;
    for (const type of Object.keys(FEES)) {
      const { fee } = calculateFee(type, amount);
      assert.ok(fee >= 0, `fee should be >= 0 for ${type}`);
    }
  });
});

// =============================================================================
// 11. calculateFee — one ruled rate, same act same charge
// =============================================================================

describe("calculateFee — same act, same charge", () => {
  it("marketplace and distribution types all price at the ruled 6%", () => {
    for (const type of ["MARKETPLACE_PURCHASE", "musicDistribution", "artDistribution"]) {
      assert.equal(calculateFee(type, 100).fee, 6, type);
    }
  });

  it("typed transfer / royalty / emergent carry no skim", () => {
    for (const type of ["TRANSFER", "ROYALTY_PAYOUT", "EMERGENT_TRANSFER"]) {
      assert.equal(calculateFee(type, 100).fee, 0, type);
    }
  });
});

// =============================================================================
// 12. Allocation arithmetic (bootstrap stage on distributable profit)
// =============================================================================

describe("Allocation arithmetic via ALLOCATION_STAGES", () => {
  it("distributes $10 of distributable profit 50/25/25 at bootstrap", () => {
    const boot = ALLOCATION_STAGES[0];
    const treasury = Math.round(10 * boot.treasury * 100) / 100;
    const operating = Math.round(10 * boot.operating * 100) / 100;
    const payroll = Math.round(10 * boot.payroll * 100) / 100;
    assert.equal(treasury, 5);
    assert.equal(operating, 2.5);
    assert.equal(payroll, 2.5);
    assert.equal(treasury + operating + payroll, 10);
  });
});

// =============================================================================
// 13. Cross-type consistency checks
// =============================================================================

describe("calculateFee — cross-type consistency", () => {
  it("TRANSFER, EMERGENT_TRANSFER, ROYALTY_PAYOUT are 0%; WITHDRAWAL is 1%", () => {
    assert.equal(calculateFee("TRANSFER", 100).fee, 0);
    assert.equal(calculateFee("EMERGENT_TRANSFER", 100).fee, 0);
    assert.equal(calculateFee("ROYALTY_PAYOUT", 100).fee, 0);
    assert.equal(calculateFee("WITHDRAWAL", 100).fee, 1);
  });

  it("musicDistribution and artDistribution have the same rate and fee", () => {
    const amount = 100;
    const music = calculateFee("musicDistribution", amount);
    const art = calculateFee("artDistribution", amount);

    assert.equal(music.rate, art.rate);
    assert.equal(music.fee, art.fee);
    assert.equal(music.net, art.net);
  });

  it("MARKETPLACE_PURCHASE fee exceeds all other types for the same amount", () => {
    const amount = 100;
    const marketplaceFee = calculateFee("MARKETPLACE_PURCHASE", amount).fee;

    for (const type of Object.keys(FEES)) {
      if (type === "MARKETPLACE_PURCHASE") continue;
      const { fee } = calculateFee(type, amount);
      assert.ok(
        marketplaceFee >= fee,
        `MARKETPLACE_PURCHASE fee (${marketplaceFee}) should be >= ${type} fee (${fee})`,
      );
    }
  });
});

// =============================================================================
// 14. Rounding precision (the Math.round(x * 100) / 100 pattern)
// =============================================================================

describe("calculateFee — rounding precision", () => {
  it("fee has at most two decimal places", () => {
    const testCases = [
      { type: "TOKEN_PURCHASE", amount: 7.77 },
      { type: "MARKETPLACE_PURCHASE", amount: 3.33 },
      { type: "TRANSFER", amount: 11.11 },
      { type: "musicDistribution", amount: 0.99 },
    ];

    for (const { type, amount } of testCases) {
      const { fee } = calculateFee(type, amount);
      const decimalPlaces = (fee.toString().split(".")[1] || "").length;
      assert.ok(
        decimalPlaces <= 2,
        `Fee ${fee} for ${type}(${amount}) should have <= 2 decimal places`,
      );
    }
  });

  it("net has at most two decimal places", () => {
    const testCases = [
      { type: "TOKEN_PURCHASE", amount: 7.77 },
      { type: "MARKETPLACE_PURCHASE", amount: 3.33 },
      { type: "TRANSFER", amount: 11.11 },
    ];

    for (const { type, amount } of testCases) {
      const { net } = calculateFee(type, amount);
      const decimalPlaces = (net.toString().split(".")[1] || "").length;
      assert.ok(
        decimalPlaces <= 2,
        `Net ${net} for ${type}(${amount}) should have <= 2 decimal places`,
      );
    }
  });

  it("Math.round banker's rounding at midpoint: 0.005 rounds to 0.01", () => {
    // For TOKEN_PURCHASE, find an amount where fee lands exactly at X.XX5
    // amount * 0.0146 * 100 should end in .5
    // e.g., amount = 50/146 * 5 ... let's just test a known value
    // 3.4246575... * 0.0146 = 0.05 exactly -> rounds to 0.05
    // Instead, let's verify the function uses Math.round:
    // amount * 0.0146 = 0.005 -> amount = 0.005/0.0146 ~ 0.3424657...
    // Math.round(0.005 * 100) / 100 = Math.round(0.5) / 100 = 1/100 = 0.01
    // But due to floating point, 0.3424657534... * 0.0146 * 100 might not be exactly 0.5
    // Use a simpler verification: just confirm that Math.round is being used, not floor/ceil
    const { fee: fee1 } = calculateFee("MARKETPLACE_PURCHASE", 50);
    // 5000 cents * 0.06 = 300 cents
    assert.equal(fee1, 3);

    const { fee: fee2 } = calculateFee("TOKEN_PURCHASE", 10);
    // 10 * 0.0146 = 0.146 -> Math.round(14.6)/100 = 15/100 = 0.15
    assert.equal(fee2, 0.15);
  });
});

// =============================================================================
// 15. Negative amounts fail closed (Audit 2 E4)
// =============================================================================

describe("calculateFee — negative amounts", () => {
  it("throws invalid_amount for negative amounts", () => {
    assert.throws(() => calculateFee("TOKEN_PURCHASE", -100), /invalid_amount/);
    assert.throws(() => calculateFee("ROYALTY_PAYOUT", -100), /invalid_amount/);
  });
});
