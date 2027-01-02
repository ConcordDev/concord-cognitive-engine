import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import { ECONOMIC_POLICY } from "../economy/policy-registry.js";
import { calculateFeeForType } from "../economy/micro-cc.js";
import { registerCreatorEconomyRoutes } from "../economy/creator-economy-routes.js";

const terms = readFileSync(new URL("../../docs/TERMS_OF_SERVICE.md", import.meta.url), "utf8");
const pct = (rate) => `${Number((rate * 100).toFixed(4))}%`;

describe("terms and fee text match the active policy", () => {
  it("states the v3 marketplace, royalty, cash-out and seller-floor figures", () => {
    assert.equal(terms.includes("1.46"), false);
    assert.equal(terms.includes("5.46"), false);
    assert.equal(terms.includes("64.54"), false);
    assert.equal(/112 domain lenses/i.test(terms), false);
    assert.match(terms, new RegExp(`${pct(ECONOMIC_POLICY.marketplace.rate)} marketplace fee`, "i"));
    assert.match(terms, new RegExp(`${pct(ECONOMIC_POLICY.royalty.payoutFeeRate)} royalty payout fee`, "i"));
    assert.match(terms, new RegExp(`${pct(ECONOMIC_POLICY.cashOut.rate)} cash-out fee`, "i"));
    const sellerFloor = ECONOMIC_POLICY.royalty.sellerFloorRate
      * (1 - ECONOMIC_POLICY.marketplace.rate);
    assert.match(terms, new RegExp(`${pct(sellerFloor)} of the sale price`, "i"));
  });

  it("prices token purchases at zero and explains that card costs are outside the coin fee", () => {
    const purchased = calculateFeeForType("TOKEN_PURCHASE", 5_000_000);
    assert.deepEqual({ fee: purchased.fee, net: purchased.net, rateBps: purchased.rateBps }, {
      fee: 0,
      net: 5_000_000,
      rateBps: 0,
    });
    assert.match(terms, /buyer receives every Concord Coin requested/i);
  });
});

describe("micro-CC fee endpoint", () => {
  let server;
  let base;
  before(async () => {
    const app = express();
    app.use(express.json());
    registerCreatorEconomyRoutes(app, null, { structuredLog: () => {} });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it("returns no fee for TOKEN_PURCHASE through the public calculation route", async () => {
    const response = await fetch(`${base}/api/economy/micro-cc/calculate-fee`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amountCC: 5, type: "TOKEN_PURCHASE" }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.rateBps, 0);
    assert.equal(body.feeCC, 0);
    assert.equal(body.netCC, 5);
  });
});
