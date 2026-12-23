// Marketplace Market Hall honesty pins — 2026-12-23 redesign (Tier 2).
// Money is OFF: purchases are not open, listings/orders are records,
// price-0 free stays free. Pins encode the approved-look nits:
//  1. Analytics visits are real tracked visits, never views × 0.7.
//  2. A draft listing has no public views — track-view refuses drafts
//     and credits the seller's bucket, not the viewer's.
//  3. Nobody reviews their own shop/listing.
//  4. A seller-recorded order is recorded_offline — no payment claim.
//  5. Price-0 listings publish as free and stay price 0.
//  6. Review average/distribution computed from real reviews.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMarketplaceActions from "../domains/marketplace.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`marketplace.${name}`);
  assert.ok(fn, `marketplace.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
}
const seller = { actor: { userId: "seller_a", displayName: "Alice" }, userId: "seller_a" };
const buyer = { actor: { userId: "buyer_b", displayName: "Bo" }, userId: "buyer_b" };

before(() => { registerMarketplaceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

// Reviews come only from people who received something: put it through the
// real cart, checkout and offline-paid path as the shopper.
function receive(seller, buyer, listingId) {
  call("cart-add", buyer, { sellerId: seller.userId, listingId });
  call("checkout-create", buyer, {});
  const order = call("orders-list", seller, { status: "pending" }).result.orders.find((o) => o.buyerId === buyer.userId);
  assert.equal(call("orders-mark-paid", seller, { id: order.id }).ok, true);
}

function makeListing(ctx = seller, extra = {}) {
  const r = call("listings-create", ctx, { title: "TEST stoneware mug", priceUsd: 0, kind: "physical_good", stockQty: 4, tags: ["ceramic"], ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.listing;
}

describe("market hall honesty — analytics visits are real", () => {
  it("visits are not fabricated as views x 0.7", () => {
    const l = makeListing();
    call("listings-publish", seller, { id: l.id });
    for (let i = 0; i < 10; i++) call("analytics-track-view", buyer, { listingId: l.id, sellerId: "seller_a" });
    const s = call("analytics-summary", seller, { days: 30 });
    assert.equal(s.ok, true);
    assert.equal(s.result.views, 10);
    assert.equal(s.result.visits, 0, "no unique visits were tracked, so visits must be 0, not invented");
    assert.equal(s.result.conversionRatePct, null, "no visits -> no conversion rate claim");
  });

  it("unique visits count when actually tracked", () => {
    const l = makeListing();
    call("listings-publish", seller, { id: l.id });
    call("analytics-track-view", buyer, { listingId: l.id, sellerId: "seller_a", uniqueVisit: true });
    call("analytics-track-view", buyer, { listingId: l.id, sellerId: "seller_a" });
    const s = call("analytics-summary", seller, { days: 30 });
    assert.equal(s.result.views, 2);
    assert.equal(s.result.visits, 1);
  });
});

describe("market hall honesty — draft has no public views", () => {
  it("track-view refuses a draft listing", () => {
    const l = makeListing();
    const r = call("analytics-track-view", buyer, { listingId: l.id, sellerId: "seller_a" });
    assert.equal(r.ok, false);
    const s = call("analytics-summary", seller, { days: 30 });
    assert.equal(s.result.views, 0);
  });

  it("track-view refuses an unknown listing", () => {
    const r = call("analytics-track-view", buyer, { listingId: "lst_nope", sellerId: "seller_a" });
    assert.equal(r.ok, false);
  });

  it("views credit the seller bucket, not the viewer", () => {
    const l = makeListing();
    call("listings-publish", seller, { id: l.id });
    call("analytics-track-view", buyer, { listingId: l.id, sellerId: "seller_a" });
    assert.equal(call("analytics-summary", seller, { days: 30 }).result.views, 1);
    assert.equal(call("analytics-summary", buyer, { days: 30 }).result.views, 0);
  });
});

describe("market hall honesty — no self-review", () => {
  it("seller cannot review own listing or shop", () => {
    const l = makeListing();
    call("listings-publish", seller, { id: l.id });
    const own = call("reviews-create", seller, { targetType: "listing", targetId: l.id, sellerId: "seller_a", rating: 5, body: "great" });
    assert.equal(own.ok, false);
    const ownShop = call("reviews-create", seller, { targetType: "shop", sellerId: "seller_a", rating: 5 });
    assert.equal(ownShop.ok, false);
    receive(seller, buyer, l.id);
    const real = call("reviews-create", buyer, { targetType: "listing", targetId: l.id, sellerId: "seller_a", rating: 4, body: "TEST solid mug" });
    assert.equal(real.ok, true, JSON.stringify(real));
  });

  it("average and distribution computed from real reviews", () => {
    const l = makeListing();
    call("listings-publish", seller, { id: l.id });
    const buyer2 = { actor: { userId: "buyer_c" }, userId: "buyer_c" };
    receive(seller, buyer, l.id); receive(seller, buyer2, l.id);
    call("reviews-create", buyer, { targetType: "listing", targetId: l.id, sellerId: "seller_a", rating: 5 });
    call("reviews-create", buyer2, { targetType: "listing", targetId: l.id, sellerId: "seller_a", rating: 4 });
    const list = call("reviews-list", seller, {});
    assert.equal(list.result.count, 2);
    assert.equal(list.result.avgRating, 4.5);
    assert.equal(list.result.distribution[5], 1);
    assert.equal(list.result.distribution[4], 1);
  });
});

describe("market hall honesty — money off records", () => {
  it("price-0 listing publishes free and stays price 0", () => {
    const l = makeListing();
    const p = call("listings-publish", seller, { id: l.id });
    assert.equal(p.ok, true);
    assert.equal(p.result.listing.status, "published");
    assert.equal(p.result.listing.priceUsd, 0);
    const browse = call("storefront-browse", buyer, {});
    const row = browse.result.listings.find((x) => x.listingId === l.id);
    assert.ok(row);
    assert.equal(row.priceUsd, 0);
  });

  it("seller-recorded order is recorded_offline, never a payment claim", () => {
    const l = makeListing(seller, { priceUsd: 25 });
    call("listings-publish", seller, { id: l.id });
    const o = call("orders-create", seller, { listingId: l.id, qty: 1, buyerName: "TEST Buyer" });
    assert.equal(o.ok, true, JSON.stringify(o));
    assert.equal(o.result.order.paymentStatus, "recorded_offline");
    assert.equal(o.result.order.batchId, undefined);
    assert.equal(o.result.order.paidCc, undefined);
  });

  it("draft listings never appear in storefront browse", () => {
    const l = makeListing();
    const browse = call("storefront-browse", buyer, {});
    assert.equal(browse.result.listings.some((x) => x.listingId === l.id), false);
  });
});
