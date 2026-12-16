/**
 * FIX-marketplace-004 — Concord's economy runs on Concord Coin, but new
 * marketplace shops (and listings created without an explicit currency)
 * defaulted to 'USD', so the shop header read '·USD' next to CC balances.
 * These tests pin the CC default on all three creation paths. An explicit
 * currency passed by the caller is still honoured.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import registerMarketplaceActions from "../domains/marketplace.js";

function harness() {
  globalThis._concordSTATE = {};
  const actions = new Map();
  registerMarketplaceActions((domain, name, fn) => {
    actions.set(`${domain}:${name}`, fn);
  });
  const ctx = { actor: { userId: "user-1", displayName: "Seller One", role: "member" } };
  return { actions, ctx };
}

test("shop-get auto-creates a new shop denominated in CC", () => {
  const { actions, ctx } = harness();
  const r = actions.get("marketplace:shop-get")(ctx, {}, {});
  assert.equal(r.ok, true);
  assert.equal(r.result.shop.currency, "CC");
});

test("shop-update bootstrap creates the shop in CC", () => {
  const { actions, ctx } = harness();
  const r = actions.get("marketplace:shop-update")(ctx, {}, { name: "My Shop" });
  assert.equal(r.ok, true);
  const got = actions.get("marketplace:shop-get")(ctx, {}, {});
  assert.equal(got.result.shop.currency, "CC");
});

test("listings-create defaults the listing currency to CC", () => {
  const { actions, ctx } = harness();
  const r = actions.get("marketplace:listings-create")(ctx, {}, {
    title: "A thing for sale",
    priceUsd: 25,
    description: "A real listing.",
  });
  assert.equal(r.ok, true, `expected create ok, got ${JSON.stringify(r)}`);
  assert.equal(r.result.listing.currency, "CC");
});

test("an explicit currency from the caller is still honoured", () => {
  const { actions, ctx } = harness();
  const r = actions.get("marketplace:listings-create")(ctx, {}, {
    title: "Priced item",
    priceUsd: 10,
    currency: "EUR",
  });
  assert.equal(r.ok, true, `expected create ok, got ${JSON.stringify(r)}`);
  assert.equal(r.result.listing.currency, "EUR");
});
