// Market Hall: the parts that have to be true for two people using it at once.
// Free listings can really be received, messages reach the other person, a
// hidden shop is hidden, and views, searches and reviews cannot be made up.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import registerMarketplaceActions from "../domains/marketplace.js";
import registerCalendarActions from "../domains/calendar.js";
import registerRetailActions from "../domains/retail.js";
import { getNotifications } from "../emergent/social-layer.js";
import express from "express";
import { createModerationRouter } from "../routes/moderation.js";
import { LENS_STATE_KEYS } from "../lib/lens-state-persistence.js";
import { resolveReport, submitReport } from "../lib/content-moderation.js";
import { mayGetFile, maySeePhoto, mountMarketHallRoutes, PHOTO_PREFIX } from "../lib/market-hall.js";

const ACTIONS = new Map();
const raw = (key, ctx, params = {}) => ACTIONS.get(key)(ctx, { id: null, data: params, meta: {} }, params);
const call = (name, ctx, params) => raw(`marketplace.${name}`, ctx, params);
const good = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const refused = (r, words) => { assert.equal(r.ok, false); assert.match(r.error, words); };
const person = (id, displayName) => ({ actor: { userId: id, displayName }, userId: id });
const ann = person("u_ann", "Ann"), bo = person("u_bo", "Bo"), cy = person("u_cy", "Cy");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hall-"));
const state = () => globalThis._concordSTATE;
const told = (who) => getNotifications(state(), who.userId).notifications.map((n) => n.content);

before(() => {
  const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
  registerMarketplaceActions(register); registerCalendarActions(register); registerRetailActions(register);
  globalThis.__concordLensActions = ACTIONS;
});
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

function stored(owner, id, type, filename, bytes = "hello") {
  const diskPath = path.join(dir, id); fs.writeFileSync(diskPath, bytes);
  state().dtus.set(id, { id, title: filename, ownerId: owner.userId, domain: "art", createdAt: "2026-12-01T00:00:00Z", artifact: { diskPath, type, filename, sizeBytes: bytes.length } });
  return id;
}
function onShelf(ctx, extra = {}) {
  good(call("shop-get", ctx));
  const { listing } = good(call("listings-create", ctx, { title: "Glazed bowl", priceUsd: 0, kind: "physical_good", ...extra }));
  good(call("listings-publish", ctx, { id: listing.id }));
  return listing;
}
const mine = (ctx, id) => good(call("listings-list", ctx)).listings.find((l) => l.id === id);
const want = { address: "4 Mill Lane, Leeds" };

describe("stock", () => {
  it("a blank stock count means not counted, never none left", () => {
    for (const blank of [null, undefined, ""]) assert.equal(good(call("listings-create", ann, { title: "Mug", priceUsd: 1, stockQty: blank })).listing.stockQty, null);
    const l = onShelf(ann, { stockQty: 4 });
    good(call("listings-update", ann, { id: l.id, stockQty: null }));
    assert.equal(mine(ann, l.id).stockQty, null);
    good(call("listings-update", ann, { id: l.id, title: "Bowl" }));
    assert.equal(mine(ann, l.id).stockQty, null, "an edit that does not mention stock leaves it alone");
    assert.equal(mine(ann, l.id).priceUsd, 0);
    assert.equal(good(call("variations-set", ann, { listingId: l.id, variations: [{ optionValue: "Blue", stockQty: null }] })).variations[0].stockQty, null);
  });
});

describe("stock saved wrongly before", () => {
  it("mends never-ordered downloads and services once, and leaves counted goods alone", () => {
    const old = (title, kind) => { const l = onShelf(ann, { title, kind, priceUsd: 5 }); Object.assign(mine(ann, l.id), { stockQty: 0, createdAt: "2026-12-01T00:00:00Z" }); return l.id; };
    const lesson = old("Lesson", "service"), bowl = old("Bowl", "physical_good"), full = old("Full course", "service");
    good(call("listings-update", ann, { id: full, stockQty: 0 }));
    delete state().marketplaceLens.blankStockMended;
    good(call("listings-list", ann));
    assert.deepEqual([lesson, bowl, full].map((id) => mine(ann, id).stockQty), [null, 0, 0]);
  });
});

describe("getting something free", () => {
  it("a posted item becomes an order with an address, takes stock, and tells the shop", () => {
    const l = onShelf(ann, { stockQty: 3 });
    refused(call("orders-request-free", bo, { listingId: l.id }), /address/);
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, qty: 2, ...want }));
    assert.deepEqual([order.status, order.paymentStatus, order.totalUsd, order.buyerName], ["paid", "free", 0, "Bo"]);
    assert.equal(mine(ann, l.id).stockQty, 1);
    assert.equal(good(call("orders-list", ann)).orders[0].buyerAddress, want.address);
    assert.match(told(ann)[0], /Bo would like 2 × Glazed bowl/);
    refused(call("orders-request-free", bo, { listingId: l.id, ...want }), /already have one/);
    refused(call("orders-request-free", cy, { listingId: l.id, qty: 2, ...want }), /only 1 left/);
  });

  it("anything with a price is refused, and so is your own listing", () => {
    const l = onShelf(ann, { priceUsd: 20 });
    refused(call("orders-request-free", bo, { listingId: l.id, ...want }), /purchases are not open/);
    refused(call("orders-request-free", ann, { listingId: onShelf(ann).id, ...want }), /your own listing/);
    assert.equal(good(call("orders-list", ann)).orders.length, 0);
  });

  it("a download needs its file to go on the shelf, and only the person who got it can open it", () => {
    const { listing } = good(call("listings-create", ann, { title: "Glaze sheet", priceUsd: 0, kind: "digital_download" }));
    refused(call("listings-publish", ann, { id: listing.id }), /needs its file/);
    stored(ann, "f1", "application/pdf", "glaze.pdf"); stored(bo, "f2", "application/pdf", "bo.pdf");
    refused(call("listings-update", ann, { id: listing.id, files: ["f2"] }), /not yours/);
    good(call("listings-update", ann, { id: listing.id, files: ["f1"] }));
    good(call("listings-publish", ann, { id: listing.id }));
    refused(call("listings-update", ann, { id: listing.id, files: [] }), /needs its file/);
    assert.equal(mayGetFile(state(), "f1", "u_bo"), null, "nobody has it before they get it");
    const { order } = good(call("orders-request-free", bo, { listingId: listing.id }));
    assert.equal(order.status, "delivered");
    assert.equal(order.files[0].url, "/api/marketplace/hall/file/f1");
    assert.equal(mayGetFile(state(), "f1", "u_bo")?.id, "f1");
    assert.equal(mayGetFile(state(), "f1", "u_cy"), null);
    assert.equal(mayGetFile(state(), "f1", null), null);
    refused(call("orders-request-free", bo, { listingId: listing.id }), /already have this/);
    const shown = good(call("storefront-browse", cy)).listings[0];
    assert.deepEqual(shown.files, [{ name: "glaze.pdf", type: "application/pdf", sizeBytes: 5 }], "shoppers see what is inside, not a way to it");
    // The shop taking the listing down does not take away what someone already has.
    good(call("listings-delete", ann, { id: listing.id }));
    assert.equal(mayGetFile(state(), "f1", "u_bo")?.id, "f1");
  });

  it("an option must be picked, and its own stock is used and given back", () => {
    const l = onShelf(ann);
    const [blue] = good(call("variations-set", ann, { listingId: l.id, variations: [{ optionName: "Colour", optionValue: "Blue", stockQty: 1 }] })).variations;
    refused(call("orders-request-free", bo, { listingId: l.id, ...want }), /choose an option/);
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, variationId: blue.id, ...want }));
    assert.equal(order.variationLabel, "Colour: Blue");
    const left = () => good(call("variations-list", ann, { listingId: l.id })).variations[0].stockQty;
    assert.equal(left(), 0);
    refused(call("orders-request-free", cy, { listingId: l.id, variationId: blue.id, ...want }), /none left/);
    good(call("orders-cancel", bo, { id: order.id }));
    assert.equal(left(), 1);
    assert.match(told(ann)[0], /cancelled/);
  });

  it("the shopper can follow it, cannot touch someone else's, and cannot cancel once it is sent", () => {
    const l = onShelf(ann);
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, ...want }));
    for (const act of ["orders-cancel", "orders-mark-received"]) refused(call(act, cy, { id: order.id }), /not found/);
    refused(call("orders-mark-received", bo, { id: order.id }), /has been sent/);
    good(call("orders-mark-shipped", ann, { id: order.id, trackingNumber: "RM123" }));
    assert.match(told(bo)[0], /on its way, tracking RM123/);
    refused(call("orders-cancel", bo, { id: order.id }), /already on its way/);
    good(call("orders-mark-received", bo, { id: order.id }));
    const got = good(call("orders-for-buyer", bo)).orders;
    assert.deepEqual([got.length, got[0].status, got[0].shopName, got[0].reviewed], [1, "delivered", "Ann's shop", false]);
    assert.equal(good(call("orders-for-buyer", cy)).orders.length, 0);
  });

  it("a closed order cannot be marked delivered", () => {
    const l = onShelf(ann);
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, ...want }));
    good(call("orders-refund", ann, { id: order.id, reason: "Cracked in the kiln" }));
    refused(call("orders-mark-delivered", ann, { id: order.id }), /closed/);
    assert.match(told(bo)[0], /Cracked in the kiln/);
  });
});

describe("a hidden shop is hidden", () => {
  it("its shelves, page and photos disappear, and nothing can be ordered from it", () => {
    stored(ann, "p1", "image/png", "bowl.png");
    const l = onShelf(ann, { images: [PHOTO_PREFIX + "p1"] });
    assert.equal(maySeePhoto(state(), "p1", null)?.id, "p1");
    good(call("shop-update", ann, { active: false }));
    assert.equal(good(call("storefront-browse", bo)).total, 0);
    refused(call("storefront-shop", bo, { sellerId: "u_ann" }), /shop not found/);
    refused(call("orders-request-free", bo, { listingId: l.id, ...want }), /not on the shelf/);
    refused(call("messages-ask", bo, { sellerId: "u_ann", text: "Hello?" }), /shop not found/);
    assert.equal(maySeePhoto(state(), "p1", "u_bo"), null);
    assert.equal(maySeePhoto(state(), "p1", "u_ann")?.id, "p1", "the owner still sees their own photo");
    good(call("storefront-shop", ann, { sellerId: "u_ann" }));
  });
  it("a draft's photo is private, and a photo must be the seller's own picture", () => {
    stored(ann, "p1", "image/png", "bowl.png"); stored(bo, "p2", "image/png", "bo.png"); stored(ann, "p3", "image/svg+xml", "x.svg");
    good(call("listings-create", ann, { title: "Bowl", priceUsd: 0, images: [PHOTO_PREFIX + "p1"] }));
    assert.equal(maySeePhoto(state(), "p1", "u_bo"), null);
    refused(call("listings-create", ann, { title: "Bowl", priceUsd: 0, images: [PHOTO_PREFIX + "p2"] }), /not yours/);
    refused(call("listings-create", ann, { title: "Bowl", priceUsd: 0, images: [PHOTO_PREFIX + "p3"] }), /PNG, JPEG or WebP/);
    assert.deepEqual(good(call("listings-create", ann, { title: "Bowl", priceUsd: 0, images: ["javascript:alert(1)"] })).listing.images, []);
  });
  it("the file routes answer with the same rules", () => {
    stored(ann, "f1", "text/html", "a\"b.html", "<script>1</script>");
    const routes = {};
    mountMarketHallRoutes({ get: (p, fn) => { routes[p] = fn; } }, { STATE: state(), makeCtx: (req) => req.ctx });
    const hit = (p, ctx) => { const out = { headers: {}, code: 200 }; const res = { status: (c) => { out.code = c; return res; }, json: (b) => { out.body = b; return out; }, setHeader: (k, v) => { out.headers[k] = v; }, send: (b) => { out.body = b; return out; } }; routes[p]({ params: { dtuId: "f1" }, ctx }, res); return out; };
    const own = hit("/api/marketplace/hall/file/:dtuId", ann);
    assert.equal(String(own.body), "<script>1</script>");
    assert.match(own.headers["Content-Disposition"], /^attachment; filename="a_b\.html"$/);
    assert.match(own.headers["Content-Security-Policy"], /sandbox/);
    assert.equal(hit("/api/marketplace/hall/file/:dtuId", bo).code, 404);
    assert.equal(hit("/api/marketplace/hall/photo/:dtuId", ann).code, 404, "a page is not a photo");
    assert.equal(hit("/api/marketplace/hall/file/:dtuId", { actor: { userId: "anon" } }).code, 404);
  });
});

describe("reports", () => {
  const report = (who, id) => submitReport(state(), { reporterId: who, contentId: id, contentType: "marketplace_listing", category: "copyright", reason: "It copies someone" });
  const seen = (id) => good(call("storefront-browse", bo)).listings.some((l) => l.listingId === id);

  it("a report sent through the real route is stored, saved and answered", async () => {
    const l = onShelf(ann); let saves = 0;
    const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = { id: "u_bo" }; next(); });
    const pass = () => (_req, _res, next) => next();
    app.use(createModerationRouter({ STATE: state(), requireAuth: pass, requireRole: pass, asyncHandler: (fn) => (a, b, c) => Promise.resolve(fn(a, b, c)).catch(c), saveState: () => { saves++; } }));
    const server = app.listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/report`, { method: "POST", headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify({ contentId: l.id, contentType: "marketplace_listing", category: "copyright", reason: "It copies someone" }) });
    assert.equal((await res.json()).ok, true);
    await new Promise((r) => server.close(r));
    assert.equal(saves, 1);
    assert.ok(LENS_STATE_KEYS.includes("_moderation"), "reports outlive a restart");
    assert.match(fs.readFileSync(new URL("../server.js", import.meta.url), "utf8"), /createModerationRouter\(\{ db, STATE,/, "the live server hands the route its state");
    assert.throws(() => createModerationRouter({}), /need STATE/);
  });
  it("three different people hold a listing until a moderator decides, and one decision settles all three", () => {
    const l = onShelf(ann);
    report("u_1", l.id); report("u_2", l.id); report("u_2", l.id);
    assert.equal(seen(l.id), true, "two people are not enough, however often they ask");
    const { report: last } = report("u_3", l.id);
    assert.equal(seen(l.id), false);
    assert.match(mine(ann, l.id).held, /moderator is looking/);
    assert.equal(resolveReport(state(), last.id, "mod", { action: "approve" }).ok, true);
    assert.equal(seen(l.id), true);
  });
  it("a listing a moderator removes stays down, even if the seller publishes it again", () => {
    const l = onShelf(ann);
    resolveReport(state(), report("u_1", l.id).report.id, "mod", { action: "remove", reason: "Copied photo" });
    good(call("listings-unpublish", ann, { id: l.id })); good(call("listings-publish", ann, { id: l.id }));
    assert.equal(seen(l.id), false);
    refused(call("orders-request-free", bo, { listingId: l.id, ...want }), /not on the shelf/);
    assert.equal(mine(ann, l.id).held, "Copied photo");
  });
});

describe("messages reach the other person", () => {
  it("both sides see one thread, each with their own unread mark", () => {
    const l = onShelf(ann);
    const { thread } = good(call("messages-ask", bo, { sellerId: "u_ann", listingId: l.id, text: "Is it food safe?" }));
    assert.match(told(ann)[0], /Bo sent you a message about Glazed bowl/);
    const [forAnn] = good(call("messages-threads", ann)).threads, [forBo] = good(call("messages-threads", bo)).threads;
    assert.deepEqual([forAnn.unread, forAnn.role, forAnn.withName, forAnn.live], [true, "seller", "Bo", true]);
    assert.deepEqual([forBo.unread, forBo.role, forBo.withName], [false, "buyer", "Ann's shop"]);
    good(call("messages-thread-open", ann, { id: thread.id }));
    good(call("messages-send", ann, { id: thread.id, text: "Yes, lead free." }));
    assert.equal(good(call("messages-threads", ann)).threads[0].unread, false);
    assert.equal(good(call("messages-threads", bo)).threads[0].unread, true);
    assert.deepEqual(good(call("messages-thread-open", bo, { id: thread.id })).thread.messages.map((m) => m.from), ["buyer", "seller"]);
    good(call("messages-ask", bo, { sellerId: "u_ann", text: "Thanks" }));
    assert.equal(good(call("messages-threads", ann)).threads.length, 1);
  });
  it("nobody else can read or write it, and the seller cannot put words in the shopper's mouth", () => {
    const l = onShelf(ann);
    const { thread } = good(call("messages-ask", bo, { sellerId: "u_ann", listingId: l.id, text: "Hello" }));
    for (const act of ["messages-thread-open", "messages-send"]) refused(call(act, cy, { id: thread.id, text: "hi" }), /not found/);
    refused(call("messages-send", ann, { id: thread.id, from: "buyer", text: "I love it" }), /other person's side/);
    refused(call("messages-ask", ann, { sellerId: "u_ann", text: "hi" }), /your own shop/);
    refused(call("messages-ask", { actor: { userId: "anon" } }, { sellerId: "u_ann", text: "hi" }), /auth_required/);
  });
  it("ten messages without an answer is the limit", () => {
    onShelf(ann);
    for (let i = 0; i < 10; i++) good(call("messages-ask", bo, { sellerId: "u_ann", text: `Hello ${i}` }));
    refused(call("messages-ask", bo, { sellerId: "u_ann", text: "Hello?" }), /wait for a reply/);
    assert.equal(told(ann).length, 1, "one notice, not ten");
  });
  it("a shopper's order opens their existing conversation", () => {
    const l = onShelf(ann);
    const { thread } = good(call("messages-ask", bo, { sellerId: "u_ann", text: "Hello" }));
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, ...want }));
    assert.equal(good(call("messages-thread-open", ann, { orderId: order.id })).thread.id, thread.id);
  });
});

describe("numbers cannot be made up", () => {
  it("your own looks are not views, and one person is one visit a day", () => {
    const l = onShelf(ann);
    assert.equal(good(call("analytics-track-view", ann, { listingId: l.id, uniqueVisit: true })).counted, false);
    for (let i = 0; i < 3; i++) call("analytics-track-view", bo, { listingId: l.id, uniqueVisit: true });
    call("analytics-track-view", cy, { listingId: l.id, uniqueVisit: true });
    const r = good(call("analytics-summary", ann, { days: 7 }));
    assert.deepEqual([r.views, r.visits, r.series.at(-1).views, r.before.views], [4, 2, 4, 0]);
    assert.equal(r.series.reduce((n, d) => n + d.views, 0), r.views, "the chart adds up to the total");
  });
  it("visits and views from before the window are left out, and shown as the comparison", () => {
    const l = onShelf(ann);
    call("analytics-track-view", bo, { listingId: l.id, uniqueVisit: true });
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    state().marketplaceLens.views.get("u_ann").get(l.id).byDay[old] = { views: 5, visits: 4 };
    const r = good(call("analytics-summary", ann, { days: 7 }));
    assert.deepEqual([r.views, r.visits, r.before.views, r.before.visits], [1, 1, 5, 4]);
  });
  it("a search is credited to the shop that was found, not to whoever searched", () => {
    const l = onShelf(ann);
    good(call("search-impression", bo, { keyword: "Bowl", listingIds: [l.id, "lst_gone"] }));
    good(call("search-impression", bo, { keyword: "bowl", listingId: l.id, click: true, shown: true }));
    assert.equal(good(call("search-impression", ann, { keyword: "bowl", listingIds: [l.id] })).counted, 0);
    const [row] = good(call("search-visibility", ann)).listings;
    assert.deepEqual([row.totalImpressions, row.totalClicks], [1, 1]);
    assert.equal(good(call("search-visibility", bo)).listings.length, 0);
  });
  it("only someone who received it can review it, under their own name", () => {
    const l = onShelf(ann);
    const review = { targetType: "listing", targetId: l.id, sellerId: "u_ann", rating: 5, reviewerName: "The Queen" };
    refused(call("reviews-create", bo, review), /once you have received it/);
    good(call("orders-request-free", bo, { listingId: l.id, ...want }));
    assert.equal(good(call("reviews-create", bo, review)).review.reviewerName, "Bo");
    assert.equal(good(call("orders-for-buyer", bo)).orders[0].reviewed, true);
    assert.match(told(ann)[0], /5-star review/);
  });
});

describe("browsing", () => {
  it("counts every kind while showing one, and pages through the rest", () => {
    for (let i = 0; i < 3; i++) onShelf(ann, { title: `Bowl ${i}`, priceUsd: i, stockQty: i });
    onShelf(ann, { title: "Lesson", kind: "service", priceUsd: 5 });
    const r = good(call("storefront-browse", bo, { kind: "physical_good", limit: 2 }));
    assert.deepEqual([r.listings.length, r.total, r.kindCounts], [2, 3, { physical_good: 3, service: 1 }]);
    assert.equal(good(call("storefront-browse", bo, { freeOnly: true })).total, 1);
    assert.equal(good(call("storefront-browse", bo, { inStock: true, kind: "physical_good" })).total, 2);
  });
  it("saves a listing, and says when it has left the shelf", () => {
    const l = onShelf(ann);
    assert.equal(good(call("saved-listings-toggle", bo, { listingId: l.id })).saved, true);
    good(call("listings-unpublish", ann, { id: l.id }));
    assert.equal(good(call("saved-listings-list", bo)).saved[0].onShelf, false);
    assert.equal(good(call("saved-listings-toggle", bo, { listingId: l.id })).saved, false);
    refused(call("saved-listings-toggle", bo, { listingId: l.id }), /not on the shelf/);
  });
});

describe("connections", () => {
  it("lists only your own stored files", () => {
    stored(ann, "p1", "image/png", "a.png"); stored(ann, "f1", "application/pdf", "a.pdf"); stored(bo, "f2", "application/pdf", "b.pdf");
    assert.equal(good(call("my-files-list", ann)).total, 2);
    assert.deepEqual(good(call("my-files-list", ann, { photosOnly: true })).files.map((f) => f.dtuId), ["p1"]);
  });
  it("brings chosen Retail products in as drafts, once", async () => {
    good(raw("retail.product-upsert", ann, { sku: "MUG-1", name: "Stock mug", price: 12, stock: 7 }));
    const seen = good(await call("listings-import-retail", ann, { preview: true }));
    assert.deepEqual(seen.products, [{ sku: "MUG-1", name: "Stock mug", stock: 7, here: false }]);
    refused(await call("listings-import-retail", ann, {}), /at least one/);
    const { added } = good(await call("listings-import-retail", ann, { skus: ["MUG-1"] }));
    assert.deepEqual([added[0].status, added[0].stockQty, added[0].from.sku], ["draft", 7, "MUG-1"]);
    assert.deepEqual(good(await call("listings-import-retail", ann, { skus: ["MUG-1"] })), { added: [], skipped: ["MUG-1"] });
  });
  it("puts the day to send an order in the seller's Calendar, once", async () => {
    good(call("shop-get", ann));
    const { profile } = good(call("shipping-profiles-save", ann, { name: "Post", processingDaysMin: 1, processingDaysMax: 3, zones: [{ region: "UK" }] }));
    const l = onShelf(ann, { shippingProfileId: profile.id });
    const { order } = good(call("orders-request-free", bo, { listingId: l.id, ...want }));
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    assert.equal(good(call("orders-list", ann)).orders[0].postBy, day);
    refused(await call("orders-add-to-calendar", bo, { id: order.id }), /not found/);
    assert.equal(good(await call("orders-add-to-calendar", ann, { id: order.id })).date, day);
    assert.equal(good(await call("orders-add-to-calendar", ann, { id: order.id })).already, true);
    const { events } = good(raw("calendar.events-search", ann, { query: "Glazed bowl" }));
    assert.equal(events.length, 1);
    assert.equal(events[0].start.slice(0, 10), day);
    good(call("orders-mark-shipped", ann, { id: order.id }));
    assert.equal(good(call("orders-list", ann)).orders[0].postBy, null);
  });
});
