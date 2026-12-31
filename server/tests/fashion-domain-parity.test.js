// Contract tests for the fashion Stylebook 2026-parity digital-closet
// macros (wardrobe, outfits, wear calendar, packing, lookbooks,
// analytics). vision/compute macros covered elsewhere.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerFashionActions from "../domains/fashion.js";
import { up as upFriendships } from "../migrations/214_friendships.js";
import { sendFriendRequest, acceptFriendRequest } from "../lib/friendships.js";
import { shapeLensRunHttp } from "../lib/lens-run-http.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`fashion.${name}`);
  assert.ok(fn, `fashion.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerFashionActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

// Real, migrated friendships table backing the friends-scoped-feed +
// clone-item tests below — the same fashion.js `ctx.db` +
// listFriends()/areFriends() reads that timeline.js's friends-tier
// privacy gate already exercises (server/tests/timeline-domain-parity.test.js).
// Shared across this file (module-scope, like `_concordSTATE` above);
// individual describe blocks use dedicated userIds so friendship rows
// established in one test can never leak into another's assertions.
const friendshipsDb = new Database(":memory:");
upFriendships(friendshipsDb);

function newItem(ctx = ctxA, over = {}) {
  return call("item-add", ctx, { name: "White tee", category: "top", cost: 30, ...over }).result.item;
}

describe("fashion.item-* wardrobe", () => {
  it("add requires a name, scoped per user", () => {
    assert.equal(call("item-add", ctxA, {}).ok, false);
    newItem();
    assert.equal(call("item-list", ctxA, {}).result.count, 1);
    assert.equal(call("item-list", ctxB, {}).result.count, 0);
  });

  it("wearing accrues count and cost-per-wear", () => {
    const item = newItem(ctxA, { cost: 50 });
    call("item-wear", ctxA, { id: item.id });
    call("item-wear", ctxA, { id: item.id, date: "2020-01-02" }); // distinct day: same piece+date dedupes (figma-refine)
    const list = call("item-list", ctxA, {});
    assert.equal(list.result.items[0].timesWorn, 2);
    assert.equal(list.result.items[0].costPerWear, 25);
    assert.equal(list.result.items[0].valueRating, "moderate");
  });

  it("update and delete", () => {
    const item = newItem();
    assert.equal(call("item-update", ctxA, { id: item.id, cost: 10 }).result.item.cost, 10);
    assert.equal(call("item-delete", ctxA, { id: item.id }).ok, true);
    assert.equal(call("item-list", ctxA, {}).result.count, 0);
  });

  it("a brand and cost correction keeps the wear history", () => {
    const item = newItem(ctxA, { name: "Shoes", brand: "Old", cost: 80 });
    call("item-wear", ctxA, { id: item.id });
    const worn = call("item-list", ctxA, {}).result.items[0];
    assert.equal(worn.timesWorn, 1);
    assert.equal(worn.costPerWear, 80);
    const logBefore = globalThis._concordSTATE.fashionLens.wearLog.get("user_a");
    assert.equal(logBefore.length, 1);
    const r = call("item-update", ctxA, { id: item.id, name: "Corrected shoes", brand: "New", cost: 40 });
    assert.equal(r.ok, true);
    assert.equal(r.result.item.name, "Corrected shoes");
    assert.equal(r.result.item.brand, "New");
    assert.equal(r.result.item.cost, 40);
    assert.equal(r.result.item.timesWorn, 1);
    assert.equal(r.result.item.lastWorn, worn.lastWorn);
    assert.equal(r.result.item.costPerWear, 40);
    const logAfter = globalThis._concordSTATE.fashionLens.wearLog.get("user_a");
    assert.equal(logAfter.length, 1);
    assert.equal(logAfter[0].itemId, item.id);
    assert.equal(call("item-update", ctxB, { id: item.id, cost: 1 }).ok, false);
    assert.equal(call("item-list", ctxA, {}).result.items[0].cost, 40);
    assert.equal(call("item-list", ctxA, {}).result.items[0].timesWorn, 1);
  });
});

// Stylebook capability-map #20 — laundry/availability status.
describe("fashion.item laundry status", () => {
  it("defaults to clean on a freshly-added item", () => {
    const item = newItem();
    assert.equal(item.laundryStatus, "clean");
    assert.equal(call("item-list", ctxA, {}).result.items[0].laundryStatus, "clean");
  });

  it("back-compat: an item persisted before this field existed reads as clean", () => {
    const item = newItem();
    // Simulate a pre-existing item from before laundryStatus was introduced
    // by deleting the field off the stored record directly.
    delete item.laundryStatus;
    const listed = call("item-list", ctxA, {}).result.items[0];
    assert.equal(listed.laundryStatus, "clean");
  });

  it("item-update sets a valid laundry status and it persists across reads", () => {
    const item = newItem();
    const r = call("item-update", ctxA, { id: item.id, laundryStatus: "dirty" });
    assert.equal(r.ok, true);
    assert.equal(r.result.item.laundryStatus, "dirty");
    assert.equal(call("item-list", ctxA, {}).result.items[0].laundryStatus, "dirty");
  });

  it("item-update accepts each of the four documented statuses", () => {
    const item = newItem();
    for (const status of ["clean", "dirty", "at_cleaner", "lent_out"]) {
      const r = call("item-update", ctxA, { id: item.id, laundryStatus: status });
      assert.equal(r.ok, true, `expected ${status} to be accepted`);
      assert.equal(r.result.item.laundryStatus, status);
    }
  });

  it("item-update is case-insensitive on laundryStatus", () => {
    const item = newItem();
    const r = call("item-update", ctxA, { id: item.id, laundryStatus: "DIRTY" });
    assert.equal(r.ok, true);
    assert.equal(r.result.item.laundryStatus, "dirty");
  });

  it("rejects an invalid laundry status and applies no partial update", () => {
    const item = newItem(ctxA, { cost: 30 });
    const r = call("item-update", ctxA, { id: item.id, laundryStatus: "incinerated", cost: 999 });
    assert.equal(r.ok, false);
    assert.match(r.error, /invalid laundryStatus/);
    // The cost passed alongside the bad status must NOT have been applied.
    const stillThere = call("item-list", ctxA, {}).result.items[0];
    assert.equal(stillThere.cost, 30);
    assert.equal(stillThere.laundryStatus, "clean");
  });

  it("item-list filters by laundryStatus", () => {
    const a = newItem(ctxA, { name: "Clean shirt" });
    const b = newItem(ctxA, { name: "Dirty jeans" });
    call("item-update", ctxA, { id: b.id, laundryStatus: "dirty" });
    const cleanOnly = call("item-list", ctxA, { laundryStatus: "clean" }).result.items;
    assert.equal(cleanOnly.length, 1);
    assert.equal(cleanOnly[0].id, a.id);
    const dirtyOnly = call("item-list", ctxA, { laundryStatus: "dirty" }).result.items;
    assert.equal(dirtyOnly.length, 1);
    assert.equal(dirtyOnly[0].id, b.id);
  });
});

describe("fashion.outfit-*", () => {
  it("create outfit from items, wearing cascades to items", () => {
    const top = newItem(ctxA, { name: "Shirt" });
    const bottom = newItem(ctxA, { name: "Jeans", category: "bottom" });
    const outfit = call("outfit-create", ctxA, { name: "Weekend", itemIds: [top.id, bottom.id] }).result.outfit;
    assert.equal(outfit.itemIds.length, 2);
    call("outfit-wear", ctxA, { id: outfit.id });
    const detail = call("outfit-detail", ctxA, { id: outfit.id });
    assert.equal(detail.result.outfit.timesWorn, 1);
    assert.equal(detail.result.items[0].timesWorn, 1);
  });

  it("outfit list + delete", () => {
    const o = call("outfit-create", ctxA, { name: "Office" }).result.outfit;
    assert.equal(call("outfit-list", ctxA, {}).result.count, 1);
    assert.equal(call("outfit-delete", ctxA, { id: o.id }).ok, true);
  });
});

describe("fashion.calendar", () => {
  it("logs wears and groups by month", () => {
    const item = newItem();
    call("calendar-log", ctxA, { itemId: item.id, date: "2026-05-10" });
    call("calendar-log", ctxA, { itemId: item.id, date: "2026-05-12" });
    const view = call("calendar-view", ctxA, { month: "2026-05" });
    assert.equal(view.result.entries.length, 2);
    assert.equal(view.result.daysLogged, 2);
  });

  it("rejects calendar log without item or outfit", () => {
    assert.equal(call("calendar-log", ctxA, { date: "2026-05-10" }).ok, false);
  });
});

describe("fashion.packing + lookbooks", () => {
  it("packing list collects items", () => {
    const item = newItem();
    const list = call("packing-create", ctxA, { name: "Beach trip", destination: "Maui" }).result.packingList;
    call("packing-add-item", ctxA, { packingId: list.id, itemId: item.id });
    assert.equal(call("packing-detail", ctxA, { id: list.id }).result.items.length, 1);
    assert.equal(call("packing-list", ctxA, {}).result.packingLists[0].itemCount, 1);
  });

  it("lookbook collects outfits", () => {
    const o = call("outfit-create", ctxA, { name: "Look 1" }).result.outfit;
    const lb = call("lookbook-create", ctxA, { name: "Spring 2026" }).result.lookbook;
    call("lookbook-add-outfit", ctxA, { lookbookId: lb.id, outfitId: o.id });
    assert.equal(call("lookbook-list", ctxA, {}).result.lookbooks[0].outfitCount, 1);
  });
});

describe("fashion.analytics", () => {
  it("closet-stats aggregates value and categories", () => {
    newItem(ctxA, { category: "top", cost: 40 });
    newItem(ctxA, { category: "bottom", cost: 60 });
    const stats = call("closet-stats", ctxA, {});
    assert.equal(stats.result.items, 2);
    assert.equal(stats.result.totalValue, 100);
    assert.equal(stats.result.neverWorn, 2);
  });

  it("wear-insights ranks most-worn and dead stock", () => {
    const a = newItem(ctxA, { name: "Worn lots" });
    newItem(ctxA, { name: "Never worn" });
    call("item-wear", ctxA, { id: a.id });
    call("item-wear", ctxA, { id: a.id, date: "2020-01-02" }); // distinct day: same piece+date dedupes (figma-refine)
    const ins = call("wear-insights", ctxA, {});
    assert.equal(ins.result.mostWorn[0].name, "Worn lots");
    assert.equal(ins.result.deadStock, 1);
  });

  it("fashion-dashboard aggregates", () => {
    newItem();
    call("outfit-create", ctxA, { name: "O" });
    const d = call("fashion-dashboard", ctxA, {});
    assert.equal(d.result.items, 1);
    assert.equal(d.result.outfits, 1);
    assert.equal(d.result.neverWorn, 1);
  });
});

// ─── 2026 parity backlog ───────────────────────────────────────────────

describe("fashion.item-remove-bg", () => {
  it("flags a CSS flat-lay mask when no remove.bg key is set", async () => {
    const prev = process.env.REMOVEBG_API_KEY;
    delete process.env.REMOVEBG_API_KEY;
    const item = newItem(ctxA, { photo: "https://example.com/tee.png" });
    const r = await call("item-remove-bg", ctxA, { id: item.id });
    assert.equal(r.ok, true);
    assert.equal(r.result.processed, false);
    assert.equal(r.result.mode, "css-mask");
    assert.equal(r.result.item.bgRemovalMode, "css-mask");
    if (prev != null) process.env.REMOVEBG_API_KEY = prev;
  });

  it("rejects an item with no photo", async () => {
    const item = newItem(ctxA);
    const r = await call("item-remove-bg", ctxA, { id: item.id });
    assert.equal(r.ok, false);
  });
});

describe("fashion.ai-outfit-generate", () => {
  it("assembles head-to-toe looks from the real wardrobe by weather + occasion", () => {
    newItem(ctxA, { name: "Tee", category: "top", season: "summer" });
    newItem(ctxA, { name: "Shorts", category: "bottom", season: "summer" });
    newItem(ctxA, { name: "Sandals", category: "shoes", season: "summer" });
    const r = call("ai-outfit-generate", ctxA, { occasion: "casual", temp: 28, count: 3 });
    assert.equal(r.ok, true);
    assert.equal(r.result.weatherBand, "warm");
    assert.ok(r.result.outfits.length >= 1);
    assert.ok(r.result.outfits[0].itemIds.length >= 2);
  });

  it("returns an empty set with a note for an empty wardrobe", () => {
    const r = call("ai-outfit-generate", ctxB, { occasion: "work" });
    assert.equal(r.ok, true);
    assert.equal(r.result.outfits.length, 0);
    assert.ok(r.result.note);
  });
});

describe("fashion.weather-forecast", () => {
  it("requires valid lat and lon", async () => {
    const r = await call("weather-forecast", ctxA, {});
    assert.equal(r.ok, false);
  });
});

describe("fashion.style-quiz", () => {
  it("returns quiz questions", () => {
    const r = call("style-quiz-questions", ctxA, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.questions.length >= 5);
  });

  it("rejects an incomplete submission", () => {
    const r = call("style-quiz-submit", ctxA, { answers: { vibe: "minimal" } });
    assert.equal(r.ok, false);
  });

  it("saves a profile and surfaces closet-gap recommendations", () => {
    const r = call("style-quiz-submit", ctxA, {
      answers: { vibe: "classic", palette: "neutral", fit: "fitted", spend: "balanced", priority: "versatility" },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.profile.style, "classic");
    assert.ok(r.result.profile.colors.length > 0);
    assert.ok(r.result.recommendations.length > 0);
    const got = call("style-profile-get", ctxA, {});
    assert.equal(got.result.profile.style, "classic");
  });
});

describe("fashion.resale / declutter", () => {
  it("leaves a piece added in the last 30 days out of declutter", () => {
    const fresh = newItem(ctxA, { name: "New coat", cost: 160, timesWorn: 1 });
    const d = call("declutter-suggestions", ctxA, {});
    assert.equal(d.ok, true);
    assert.ok(!d.result.flagged.some((f) => f.id === fresh.id));
    assert.ok(d.result.tooNew >= 1);
    assert.equal(d.result.graceDays, 30);
  });

  it("flags never-worn items for declutter and lists for resale", () => {
    const item = newItem(ctxA, { name: "Dead stock", cost: 100 });
    // Owned for two months: past the 30-day settling-in window.
    const stored = globalThis._concordSTATE.fashionLens.items.get("user_a").find((i) => i.id === item.id);
    stored.createdAt = new Date(Date.now() - 60 * 86400000).toISOString();
    const d = call("declutter-suggestions", ctxA, {});
    assert.equal(d.ok, true);
    assert.ok(d.result.flagged.some((f) => f.id === item.id));
    const listed = call("resale-list-item", ctxA, { id: item.id, askingPrice: 40, channel: "vinted" });
    assert.equal(listed.ok, true);
    assert.equal(listed.result.listing.channel, "vinted");
    const listings = call("resale-listings", ctxA, {});
    assert.equal(listings.result.count, 1);
    assert.equal(call("resale-unlist-item", ctxA, { id: item.id }).ok, true);
    assert.equal(call("resale-listings", ctxA, {}).result.count, 0);
  });
});

describe("fashion.social feed", () => {
  it("shares an outfit, likes and saves it", () => {
    const outfit = call("outfit-create", ctxA, { name: "City look" }).result.outfit;
    const post = call("social-share-outfit", ctxA, { outfitId: outfit.id, caption: "Friday fit" }).result.post;
    assert.ok(post.id);
    const liked = call("social-like", ctxB, { id: post.id });
    assert.equal(liked.result.post.likes, 1);
    const saved = call("social-save", ctxB, { id: post.id });
    assert.equal(saved.result.post.saves, 1);
    const feed = call("social-feed", ctxA, { sort: "popular" });
    assert.equal(feed.result.posts[0].id, post.id);
    assert.equal(call("social-delete", ctxA, { id: post.id }).ok, true);
  });
});

// fashion-capability-map.md #16 — "Social feed is global, not
// friends-scoped; no clone item action". Dedicated userIds (never reused
// elsewhere in this file) so friendship rows established here can't leak
// into — or be assumed by — an unrelated test sharing the same
// friendshipsDb.
describe("fashion.social-feed friendsOnly", () => {
  const owner = { actor: { userId: "fs_owner" }, userId: "fs_owner", db: friendshipsDb };
  const friend = { actor: { userId: "fs_friend" }, userId: "fs_friend", db: friendshipsDb };
  const stranger = { actor: { userId: "fs_stranger" }, userId: "fs_stranger", db: friendshipsDb };

  function makeFriends(aId, bId) {
    const req = sendFriendRequest(friendshipsDb, aId, bId);
    assert.equal(req.ok, true);
    if (req.status !== "accepted") {
      const acc = acceptFriendRequest(friendshipsDb, req.id, bId);
      assert.equal(acc.ok, true);
    }
  }

  it("global feed (no friendsOnly) shows the post to a stranger", () => {
    const outfit = call("outfit-create", owner, { name: "Owner look" }).result.outfit;
    call("social-share-outfit", owner, { outfitId: outfit.id, caption: "hi" });
    const global = call("social-feed", stranger, {});
    assert.equal(global.ok, true);
    assert.equal(global.result.posts.length, 1);
    assert.equal(global.result.friendsOnly, false);
  });

  it("friendsOnly hides a non-friend's post that the global feed shows", () => {
    const outfit = call("outfit-create", owner, { name: "Owner look 2" }).result.outfit;
    call("social-share-outfit", owner, { outfitId: outfit.id, caption: "hi again" });
    const scoped = call("social-feed", stranger, { friendsOnly: true });
    assert.equal(scoped.ok, true);
    assert.equal(scoped.result.posts.length, 0);
    assert.equal(scoped.result.friendsOnly, true);
  });

  it("friendsOnly surfaces a confirmed friend's post", () => {
    makeFriends("fs_owner", "fs_friend");
    const outfit = call("outfit-create", owner, { name: "Owner look 3" }).result.outfit;
    call("social-share-outfit", owner, { outfitId: outfit.id, caption: "hey friend" });
    const scoped = call("social-feed", friend, { friendsOnly: true });
    assert.equal(scoped.result.posts.length, 1);
    assert.equal(scoped.result.posts[0].caption, "hey friend");
  });

  it("a friendless caller gets an honest empty state, never a silent fallback to the global feed", () => {
    const outfit = call("outfit-create", owner, { name: "Owner look 4" }).result.outfit;
    call("social-share-outfit", owner, { outfitId: outfit.id, caption: "lonely test" });
    const lonely = { actor: { userId: "fs_lonely" }, userId: "fs_lonely", db: friendshipsDb };
    const scoped = call("social-feed", lonely, { friendsOnly: true });
    assert.equal(scoped.ok, true);
    assert.equal(scoped.result.posts.length, 0);
    // Sanity: the same caller's global (non-friends-scoped) feed IS
    // non-empty — proves the empty result above is real scoping, not a
    // broken/empty feed altogether.
    const global = call("social-feed", lonely, {});
    assert.ok(global.result.posts.length >= 1);
  });

  it("fails CLOSED to an empty feed when no db handle is available (never falls back to global)", () => {
    const outfit = call("outfit-create", owner, { name: "Owner look 5" }).result.outfit;
    call("social-share-outfit", owner, { outfitId: outfit.id, caption: "no db test" });
    const noDb = { actor: { userId: "fs_nodb" }, userId: "fs_nodb" }; // ctx.db intentionally absent
    const scoped = call("social-feed", noDb, { friendsOnly: true });
    assert.equal(scoped.ok, true);
    assert.equal(scoped.result.posts.length, 0);
  });
});

describe("fashion.social-clone-item", () => {
  const owner = { actor: { userId: "fc_owner" }, userId: "fc_owner", db: friendshipsDb };
  const cloner = { actor: { userId: "fc_cloner" }, userId: "fc_cloner", db: friendshipsDb };
  const friendCloner = { actor: { userId: "fc_friend_cloner" }, userId: "fc_friend_cloner", db: friendshipsDb };

  it("clones a shared item into the caller's own closet as a genuine independent item", () => {
    const shirt = newItem(owner, { name: "Silk shirt", category: "top", brand: "Acme", color: "red", cost: 120 });
    const outfit = call("outfit-create", owner, { name: "Sharp fit", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;
    assert.deepEqual(post.itemIds, [shirt.id]);

    const cloneResult = call("social-clone-item", cloner, { postId: post.id, itemId: shirt.id });
    assert.equal(cloneResult.ok, true);
    const cloned = cloneResult.result.item;
    assert.equal(cloned.name, "Silk shirt");
    assert.equal(cloned.brand, "Acme");
    assert.equal(cloned.color, "red");
    assert.equal(cloned.cost, 120);
    assert.notEqual(cloned.id, shirt.id);
    assert.equal(cloned.timesWorn, 0);
    assert.equal(cloned.clonedFrom.itemId, shirt.id);
    // Not a confirmed friend — informational stamp says so, but the clone
    // still succeeded (the feed is global by design; see comment on the
    // macro).
    assert.equal(cloned.clonedFrom.viaFriend, false);

    // It's in the cloner's own closet, not the owner's.
    const clonerItems = call("item-list", cloner, {}).result.items;
    assert.ok(clonerItems.some((i) => i.id === cloned.id));
    const ownerItems = call("item-list", owner, {}).result.items;
    assert.equal(ownerItems.filter((i) => i.id === cloned.id).length, 0);
    assert.equal(ownerItems.length, 1); // still just the original
  });

  it("stamps viaFriend:true when the cloner is a confirmed friend of the source owner", () => {
    const req = sendFriendRequest(friendshipsDb, "fc_owner", "fc_friend_cloner");
    if (req.status !== "accepted") acceptFriendRequest(friendshipsDb, req.id, "fc_friend_cloner");
    const shirt = newItem(owner, { name: "Friend-cloned coat" });
    const outfit = call("outfit-create", owner, { name: "Friend fit", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;
    const cloned = call("social-clone-item", friendCloner, { postId: post.id, itemId: shirt.id }).result.item;
    assert.equal(cloned.clonedFrom.viaFriend, true);
  });

  it("mutating the clone never touches the friend's original (item-update + item-wear)", () => {
    const shirt = newItem(owner, { name: "Denim jacket", cost: 90 });
    const outfit = call("outfit-create", owner, { name: "Casual", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;
    const cloned = call("social-clone-item", cloner, { postId: post.id, itemId: shirt.id }).result.item;

    call("item-update", cloner, { id: cloned.id, cost: 5, name: "Renamed" });
    call("item-wear", cloner, { id: cloned.id });

    const originalStill = call("item-list", owner, {}).result.items[0];
    assert.equal(originalStill.cost, 90);
    assert.equal(originalStill.name, "Denim jacket");
    assert.equal(originalStill.timesWorn, 0);

    const clonedNow = call("item-list", cloner, {}).result.items.find((i) => i.id === cloned.id);
    assert.equal(clonedNow.cost, 5);
    assert.equal(clonedNow.name, "Renamed");
    assert.equal(clonedNow.timesWorn, 1);
  });

  it("deleting the clone never deletes (or otherwise affects) the friend's original", () => {
    const shirt = newItem(owner, { name: "Survives deletion" });
    const outfit = call("outfit-create", owner, { name: "Persist", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;
    const cloned = call("social-clone-item", cloner, { postId: post.id, itemId: shirt.id }).result.item;

    assert.equal(call("item-delete", cloner, { id: cloned.id }).ok, true);
    const ownerItems = call("item-list", owner, {}).result.items;
    assert.equal(ownerItems.length, 1);
    assert.equal(ownerItems[0].id, shirt.id);
  });

  it("rejects cloning an itemId that was not part of the shared post", () => {
    const shirt = newItem(owner, { name: "Only shared item" });
    const notShared = newItem(owner, { name: "Not in outfit" });
    const outfit = call("outfit-create", owner, { name: "Solo", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;

    const r = call("social-clone-item", cloner, { postId: post.id, itemId: notShared.id });
    assert.equal(r.ok, false);
    assert.equal(call("item-list", cloner, {}).result.count, 0);
  });

  it("rejects an unknown postId", () => {
    const r = call("social-clone-item", cloner, { postId: "nope", itemId: "also-nope" });
    assert.equal(r.ok, false);
  });

  it("fails honestly if the source item was deleted after sharing", () => {
    const shirt = newItem(owner, { name: "Deleted after share" });
    const outfit = call("outfit-create", owner, { name: "Fleeting", itemIds: [shirt.id] }).result.outfit;
    const post = call("social-share-outfit", owner, { outfitId: outfit.id }).result.post;
    call("item-delete", owner, { id: shirt.id });

    const r = call("social-clone-item", cloner, { postId: post.id, itemId: shirt.id });
    assert.equal(r.ok, false);
  });
});

// INC-60 — communityPostView used to return ownerId, and social-clone-item
// copied it onto clonedFrom. Both are readable by any logged-in account.
describe("fashion social privacy (INC-60)", () => {
  const ID_A = "a1a1a1a1-1111-4111-8111-aaaaaaaaaaaa";
  const ID_B = "b2b2b2b2-2222-4222-8222-bbbbbbbbbbbb";
  const acct1 = { actor: { userId: ID_A }, userId: ID_A, db: friendshipsDb };
  const acct2 = { actor: { userId: ID_B }, userId: ID_B, db: friendshipsDb };

  function assertNoRawId(payload, foreignId) {
    const blob = JSON.stringify(payload);
    assert.equal(blob.includes(foreignId), false, `response leaked ${foreignId}`);
  }

  it("keeps another account's user id out of the feed, likes, and cloned items", () => {
    const shirt = call("item-add", acct1, { name: "Linen shirt", category: "top" }).result.item;
    const trousers = call("item-add", acct1, { name: "Wool trousers", category: "bottom" }).result.item;
    const outfit = call("outfit-create", acct1, {
      name: "City linen", itemIds: [shirt.id, trousers.id],
    }).result.outfit;
    const shared = call("social-share-outfit", acct1, { outfitId: outfit.id, caption: "Friday fit" });
    assert.equal(shared.ok, true);
    const postId = shared.result.post.id;
    assert.ok(postId);
    assert.equal(shared.result.post.mine, true);
    assert.equal(shared.result.post.ownerLabel, "You");
    assert.equal(shared.result.post.ownerId, undefined);

    const feed = call("social-feed", acct2, {});
    assert.equal(feed.ok, true);
    assert.equal(JSON.stringify(feed).includes(postId), true);
    const card = feed.result.posts.find((p) => p.id === postId);
    assert.ok(card);
    assert.equal(card.mine, false);
    assert.ok(card.ownerLabel);
    assert.equal(card.ownerId, undefined);
    assertNoRawId(feed, ID_A);

    const liked = call("social-like", acct2, { id: postId });
    assert.equal(liked.ok, true);
    assert.equal(liked.result.post.likes, 1);
    assertNoRawId(liked, ID_A);

    const saved = call("social-save", acct2, { id: postId });
    assert.equal(saved.ok, true);
    assertNoRawId(saved, ID_A);

    const mine = call("social-feed", acct1, { mine: true });
    assert.ok(mine.result.posts.some((p) => p.id === postId));
    assert.equal(mine.result.posts.find((p) => p.id === postId).mine, true);
    assert.equal(mine.result.posts.find((p) => p.id === postId).ownerLabel, "You");
    assertNoRawId(mine, ID_B);

    const cloned = call("social-clone-item", acct2, { postId, itemId: shirt.id });
    assert.equal(cloned.ok, true);
    assert.equal(cloned.result.item.clonedFrom.postId, postId);
    assert.equal(cloned.result.item.clonedFrom.itemId, shirt.id);
    assert.equal(cloned.result.item.clonedFrom.viaFriend, false);
    assert.equal(cloned.result.item.clonedFrom.ownerId, undefined);
    assertNoRawId(cloned, ID_A);

    const listed = call("item-list", acct2, {});
    assert.ok(listed.result.items.some((i) => i.id === cloned.result.item.id));
    assertNoRawId(listed, ID_A);

    // A closet row saved before ownerId was dropped from the stamp still
    // has it in memory. item-list must not echo it.
    const stored = globalThis._concordSTATE.fashionLens.items.get(ID_B)
      .find((i) => i.id === cloned.result.item.id);
    stored.clonedFrom.ownerId = ID_A;
    const listedAgain = call("item-list", acct2, {});
    const again = listedAgain.result.items.find((i) => i.id === cloned.result.item.id);
    assert.equal(again.clonedFrom.postId, postId);
    assert.equal(again.clonedFrom.itemId, shirt.id);
    assert.equal(again.clonedFrom.viaFriend, false);
    assert.equal(again.clonedFrom.ownerId, undefined);
    assertNoRawId(listedAgain, ID_A);

    const denied = call("social-delete", acct2, { id: postId });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "post not found or not yours");
    // This error does not end with "not found", so /api/lens/run maps it
    // to 400. Owner delete still succeeds; the post is gone afterwards.
    assert.equal(shapeLensRunHttp(denied).status, 400);
    assert.equal(JSON.stringify(shapeLensRunHttp(denied).body).includes(ID_A), false);

    const removed = call("social-delete", acct1, { id: postId });
    assert.equal(removed.ok, true);
    assert.equal(removed.result.deleted, postId);
    const after = call("social-feed", acct2, {});
    assert.equal(after.result.posts.some((p) => p.id === postId), false);
  });

  it("friends-only feed still filters by stored owner without leaking raw ids", () => {
    const ID_C = "c3c3c3c3-3333-4333-8333-cccccccccccc";
    const acct3 = { actor: { userId: ID_C }, userId: ID_C, db: friendshipsDb };
    const req = sendFriendRequest(friendshipsDb, ID_A, ID_B);
    if (req.status !== "accepted") acceptFriendRequest(friendshipsDb, req.id, ID_B);

    const friendItem = call("item-add", acct1, { name: "Friend tee", category: "top" }).result.item;
    const friendOutfit = call("outfit-create", acct1, {
      name: "Friends fit", itemIds: [friendItem.id],
    }).result.outfit;
    const friendPost = call("social-share-outfit", acct1, {
      outfitId: friendOutfit.id, caption: "for friends",
    }).result.post;

    const strangerItem = call("item-add", acct3, { name: "Stranger tee", category: "top" }).result.item;
    const strangerOutfit = call("outfit-create", acct3, {
      name: "Stranger fit", itemIds: [strangerItem.id],
    }).result.outfit;
    const strangerPost = call("social-share-outfit", acct3, {
      outfitId: strangerOutfit.id, caption: "not a friend",
    }).result.post;

    const friendsFeed = call("social-feed", acct2, { friendsOnly: true });
    assert.equal(friendsFeed.ok, true);
    assert.equal(friendsFeed.result.friendsOnly, true);
    assert.ok(friendsFeed.result.posts.some((p) => p.id === friendPost.id));
    assert.equal(friendsFeed.result.posts.some((p) => p.id === strangerPost.id), false);
    for (const p of friendsFeed.result.posts) {
      assert.equal(p.ownerId, undefined);
    }
    assertNoRawId(friendsFeed, ID_A);
    assertNoRawId(friendsFeed, ID_C);

    const friendClone = call("social-clone-item", acct2, {
      postId: friendPost.id, itemId: friendItem.id,
    });
    assert.equal(friendClone.ok, true);
    assert.equal(friendClone.result.item.clonedFrom.viaFriend, true);
    assert.equal(friendClone.result.item.clonedFrom.ownerId, undefined);
    assertNoRawId(friendClone, ID_A);
  });
});

describe("fashion.wishlist", () => {
  it("rejects add without a name", () => {
    assert.equal(call("wishlist-add", ctxA, {}).ok, false);
  });

  it("rejects a negative price", () => {
    assert.equal(call("wishlist-add", ctxA, { name: "Coat", price: -5 }).ok, false);
  });

  it("add/list/remove round-trip, scoped per user", () => {
    const r = call("wishlist-add", ctxA, {
      name: "Wool coat", price: 220, link: "https://example.com/coat", note: "For winter",
    });
    assert.equal(r.ok, true);
    assert.ok(r.result.entry.id);
    assert.equal(r.result.entry.price, 220);
    assert.equal(r.result.entry.link, "https://example.com/coat");

    const listA = call("wishlist-list", ctxA, {});
    assert.equal(listA.result.count, 1);
    assert.equal(listA.result.totalValue, 220);

    const listB = call("wishlist-list", ctxB, {});
    assert.equal(listB.result.count, 0);

    const del = call("wishlist-remove", ctxA, { id: r.result.entry.id });
    assert.equal(del.ok, true);
    assert.equal(call("wishlist-list", ctxA, {}).result.count, 0);
  });

  it("removing an unknown id fails honestly", () => {
    assert.equal(call("wishlist-remove", ctxA, { id: "nope" }).ok, false);
  });

  it("accepts an entry with no price (price stays null, totalValue unaffected)", () => {
    const r = call("wishlist-add", ctxA, { name: "Free tote" });
    assert.equal(r.ok, true);
    assert.equal(r.result.entry.price, null);
    assert.equal(call("wishlist-list", ctxA, {}).result.totalValue, 0);
  });

  it("converts a wishlist entry into a real closet item and removes the entry", () => {
    const w = call("wishlist-add", ctxA, {
      name: "Denim jacket", price: 85, category: "outerwear", link: "https://example.com/jacket",
    }).result.entry;
    const conv = call("wishlist-convert-to-item", ctxA, { id: w.id });
    assert.equal(conv.ok, true);
    assert.equal(conv.result.item.name, "Denim jacket");
    assert.equal(conv.result.item.category, "outerwear");
    assert.equal(conv.result.item.cost, 85);
    assert.equal(conv.result.removedWishlistId, w.id);

    // The wishlist entry is gone...
    assert.equal(call("wishlist-list", ctxA, {}).result.count, 0);
    // ...and a real closet item now exists in the same wardrobe substrate
    // item-add writes to (proves the shared creation path, not a parallel one).
    const items = call("item-list", ctxA, {}).result.items;
    assert.ok(items.some((i) => i.id === conv.result.item.id && i.name === "Denim jacket"));
  });

  it("convert accepts overrides (cost/category/brand) on top of the wishlist entry", () => {
    const w = call("wishlist-add", ctxA, { name: "Sneakers", price: 60 }).result.entry;
    const conv = call("wishlist-convert-to-item", ctxA, { id: w.id, cost: 45, category: "shoes", brand: "Acme" });
    assert.equal(conv.result.item.cost, 45);
    assert.equal(conv.result.item.category, "shoes");
    assert.equal(conv.result.item.brand, "Acme");
  });

  it("converting an unknown id fails honestly and creates nothing", () => {
    const before = call("item-list", ctxA, {}).result.count;
    const r = call("wishlist-convert-to-item", ctxA, { id: "nope" });
    assert.equal(r.ok, false);
    assert.equal(call("item-list", ctxA, {}).result.count, before);
  });
});

describe("fashion.capsule + #30wears", () => {
  it("creates a capsule and toggles items in", () => {
    const item = newItem(ctxA, { name: "Capsule tee" });
    const cap = call("capsule-create", ctxA, { name: "Summer 33", targetSize: 33 }).result.capsule;
    const t = call("capsule-toggle-item", ctxA, { capsuleId: cap.id, itemId: item.id });
    assert.equal(t.result.filled, 1);
    const list = call("capsule-list", ctxA, {});
    assert.equal(list.result.capsules[0].filled, 1);
    assert.equal(call("capsule-delete", ctxA, { id: cap.id }).ok, true);
  });

  it("enrolls an item in the #30wears challenge and tracks progress", () => {
    const item = newItem(ctxA, { name: "Pledge tee" });
    const ch = call("challenge-enroll", ctxA, { itemId: item.id, target: 3 }).result.challenge;
    assert.ok(ch.id);
    call("item-wear", ctxA, { id: item.id });
    call("item-wear", ctxA, { id: item.id, date: "2020-01-02" }); // distinct day: same piece+date dedupes (figma-refine)
    const list = call("challenge-list", ctxA, {});
    assert.equal(list.result.challenges[0].progress, 2);
    assert.equal(list.result.challenges[0].complete, false);
    assert.equal(call("challenge-unenroll", ctxA, { id: ch.id }).ok, true);
  });
});
