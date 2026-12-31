// Fashion Cleaner's Rail honesty pins (approved look 2026-12-22 17:28 ET).
// One state in words, tag agrees with label: lent/at-cleaner/worn
// today/dirty/clean derived once. Bag lifts only on recorded wear;
// same item+date never double-counts. At-cleaner/lent pieces cannot
// be worn or suggested. Today pick is rule-based from clean pieces
// with basis + exclusions named. Money is operator currency record;
// resale is a record, Concord sells nothing. Declutter reasons only,
// no invented resale estimate.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFashionActions from "../domains/fashion.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`fashion.${name}`);
  assert.ok(fn, `fashion.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const TODAY = "2026-12-24";

before(() => { registerFashionActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

function seed() {
  const add = (name, category, extra = {}) =>
    call("item-add", ctxA, { name, category, color: "navy", season: "all", cost: 60, ...extra }).result.item;
  return {
    jacket: add("Denim jacket", "outerwear"),
    knit: add("Cream knit", "top"),
    trousers: add("Black trousers", "bottom"),
    boots: add("Chelsea boots", "shoes"),
    dress: add("Silk dress", "dress", { cost: 0 }),
  };
}

describe("fashion rail honesty", () => {
  it("one state in words: worn today beats clean, counts reconcile", () => {
    const { knit, jacket } = seed();
    call("rail-wear", ctxA, { itemId: knit.id, date: TODAY });
    const board = call("rail-board", ctxA, { today: TODAY }).result;
    const knitView = board.items.find((i) => i.id === knit.id);
    const jacketView = board.items.find((i) => i.id === jacket.id);
    assert.equal(knitView.displayState, "worn_today");
    assert.equal(knitView.stateLabel, "Worn today");
    assert.equal(jacketView.displayState, "clean");
    const total = Object.values(board.aggregate.byState).reduce((a, b) => a + b, 0);
    assert.equal(total, board.aggregate.pieces);
    assert.equal(board.aggregate.pieces, 5);
    assert.equal(knitView.costPerWear, 60);
    const dress = board.items.find((i) => i.name === "Silk dress");
    assert.equal(dress.costPerWear, null); // no cost stated -> no CPW invented
  });

  it("wear dedupes same item+date; future refused; at-cleaner/lent cannot wear", () => {
    const { knit, jacket } = seed();
    const first = call("rail-wear", ctxA, { itemId: knit.id, date: TODAY, today: TODAY });
    assert.equal(first.result.deduped, false);
    const second = call("rail-wear", ctxA, { itemId: knit.id, date: TODAY, today: TODAY });
    assert.equal(second.result.deduped, true);
    assert.equal(second.result.item.timesWorn, 1);
    assert.equal(call("rail-wear", ctxA, { itemId: knit.id, date: "2026-12-25", today: TODAY }).ok, false);
    assert.equal(call("rail-wear", ctxA, { itemId: knit.id, date: "2026-02-30", today: TODAY }).ok, false);
    call("rail-state", ctxA, { itemId: jacket.id, status: "at_cleaner" });
    const refused = call("rail-wear", ctxA, { itemId: jacket.id, date: TODAY, today: TODAY });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /at the cleaner/i);
    const lent = call("rail-state", ctxA, { itemId: jacket.id, status: "lent_out" });
    assert.equal(lent.ok, false); // person required
    assert.match(lent.error, /who/i);
    const lentOk = call("rail-state", ctxA, { itemId: jacket.id, status: "lent_out", person: "Priya", returnDate: "2026-12-28" });
    assert.equal(lentOk.ok, true, JSON.stringify(lentOk));
    const board = call("rail-board", ctxA, { today: TODAY }).result;
    const jacketView = board.items.find((i) => i.id === jacket.id);
    assert.equal(jacketView.displayState, "lent_out");
    assert.equal(jacketView.railLend.person, "Priya");
    assert.equal(call("rail-wear", ctxA, { itemId: jacket.id, date: TODAY, today: TODAY }).ok, false);
    const back = call("rail-state", ctxA, { itemId: jacket.id, status: "clean" });
    assert.match(back.result.note, /back on the rail/i);
  });

  it("today pick: clean pieces only, basis + exclusions named, incomplete named", () => {
    const { jacket, knit, trousers, boots } = seed();
    call("rail-state", ctxA, { itemId: jacket.id, status: "at_cleaner" });
    call("rail-state", ctxA, { itemId: boots.id, status: "dirty" });
    const pick = call("rail-today", ctxA, { temp: 2, weatherKind: "clear", occasion: "casual", source: "entered by you" }).result;
    const names = pick.pieces.map((p) => p.name);
    assert.ok(names.includes("Cream knit") && names.includes("Black trousers"));
    assert.ok(!names.includes("Denim jacket") && !names.includes("Chelsea boots"));
    assert.equal(pick.excluded.at_cleaner, 1);
    assert.equal(pick.excluded.dirty, 1);
    assert.ok(pick.missing.includes("shoes"));
    assert.ok(pick.missing.includes("outerwear")); // cold band wants outer, only one is at cleaner
    assert.match(pick.basis, /rule-based/i);
    assert.match(pick.basis, /entered by you/);
    assert.equal(pick.complete, false);
  });

  it("outfit wear dedupes and lifts every piece once", () => {
    const { knit, trousers, boots } = seed();
    const outfit = call("outfit-create", ctxA, { name: "Rail uniform", itemIds: [knit.id, trousers.id, boots.id] }).result.outfit;
    const first = call("rail-wear", ctxA, { outfitId: outfit.id, date: TODAY, today: TODAY });
    assert.equal(first.result.deduped, false);
    const second = call("rail-wear", ctxA, { outfitId: outfit.id, date: TODAY, today: TODAY });
    assert.equal(second.result.deduped, true);
    const board = call("rail-board", ctxA, { today: TODAY }).result;
    assert.equal(board.items.find((i) => i.id === knit.id).timesWorn, 1);
    assert.equal(board.outfits[0].timesWorn, 1);
    assert.equal(board.recentWears.length, 1);
  });

  it("borrowed record + return; declutter reasons without estimate; isolation", () => {
    seed();
    const borrowed = call("rail-borrow-add", ctxA, { name: "Borrowed scarf", from: "Jon", returnDate: "2026-12-27" });
    assert.equal(borrowed.ok, true, JSON.stringify(borrowed));
    let board = call("rail-board", ctxA, { today: TODAY }).result;
    assert.equal(board.borrowed.length, 1);
    assert.equal(board.aggregate.borrowedOut, 1);
    const returned = call("rail-borrow-return", ctxA, { id: borrowed.result.borrowed.id });
    assert.match(returned.result.note, /returned/i);
    board = call("rail-board", ctxA, { today: TODAY }).result;
    assert.equal(board.aggregate.borrowedOut, 0);
    assert.ok(board.declutter.length >= 1);
    for (const d of board.declutter) {
      assert.ok(Array.isArray(d.reasons) && d.reasons.length > 0);
      assert.equal(d.resaleEstimate, undefined);
    }
    assert.equal(call("rail-board", ctxB, { today: TODAY }).result.aggregate.pieces, 0);
  });

  it("export/import dedupe, rejected named, wear counts carried as records", () => {
    const { knit } = seed();
    call("rail-wear", ctxA, { itemId: knit.id, date: TODAY, today: TODAY });
    const exp = JSON.parse(call("rail-export", ctxA).result.content);
    assert.match(exp.provenance, /Provenance: Fashion \(The Cleaner's Rail\)/);
    const again = call("rail-import", ctxA, { items: exp.items });
    assert.equal(again.result.imported, 0);
    assert.equal(again.result.deduped, 5);
    const probe = call("rail-import", ctxB, { items: [
      exp.items[0],
      { category: "top" },
      { name: "Imported coat", category: "outerwear", cost: 90, timesWorn: 3, laundryStatus: "at_cleaner" },
    ] });
    assert.equal(probe.result.imported, 2, JSON.stringify(probe));
    assert.equal(probe.result.rejected.length, 1);
    const boardB = call("rail-board", ctxB, { today: TODAY }).result;
    const coat = boardB.items.find((i) => i.name === "Imported coat");
    assert.equal(coat.displayState, "at_cleaner");
    assert.equal(coat.timesWorn, 3);
  });

  it("calendar outfit reminder confirmed + deduped; impossible date refused", async () => {
    const bad = await call("rail-calendar", ctxA, { title: "Wear rail uniform", date: "2026-02-30" });
    assert.equal(bad.ok, false);
    let created = 0; const calEvents = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created++; const e = { id: "e1", ...params }; calEvents.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = calEvents.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const first = await call("rail-calendar", ctxA, { title: "Wear rail uniform", date: "2026-12-29" });
    assert.equal(first.result.confirmed, true, JSON.stringify(first));
    const second = await call("rail-calendar", ctxA, { title: "Wear rail uniform", date: "2026-12-29" });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1);
  });
});

describe("fashion figma-refine standing guards (11/50)", () => {
  it("strict/atomic: non-string and over-long refuse, nothing changed", () => {
    const { knit } = seed();
    assert.equal(call("rail-borrow-add", ctxA, { name: { x: 1 }, from: "Sam" }).ok, false);
    assert.equal(call("rail-borrow-add", ctxA, { name: "x".repeat(121), from: "Sam" }).ok, false);
    assert.equal(call("rail-state", ctxA, { itemId: knit.id, status: "lent_out", person: ["Sam"] }).ok, false);
    assert.equal(call("rail-settings", ctxA, { currency: 42 }).ok, false);
    assert.equal(call("item-add", ctxA, { name: "Hat", brand: { x: 1 } }).ok, false);
    const before = call("item-list", ctxA, {}).result.items.find((i) => i.id === knit.id);
    assert.equal(call("item-update", ctxA, { id: knit.id, name: "Renamed", brand: ["x"] }).ok, false);
    const after = call("item-list", ctxA, {}).result.items.find((i) => i.id === knit.id);
    assert.equal(after.name, before.name);
    assert.equal(call("rail-board", ctxA, { today: TODAY }).result.borrowed.length, 0);
  });
  it("legacy item-wear: civil date, no future, same day dedupes", () => {
    const { knit } = seed();
    assert.equal(call("item-wear", ctxA, { id: knit.id, date: "2026-02-30" }).ok, false);
    assert.equal(call("item-wear", ctxA, { id: knit.id, date: "2999-01-01" }).ok, false);
    assert.equal(call("item-wear", ctxA, { id: knit.id, date: TODAY }).ok, true);
    const again = call("item-wear", ctxA, { id: knit.id, date: TODAY });
    assert.equal(again.result.item.timesWorn, 1);
  });
  it("item-delete cleans outfit/packing/capsule references", () => {
    const { knit, boots } = seed();
    const outfit = call("outfit-create", ctxA, { name: "Day", itemIds: [knit.id, boots.id] }).result.outfit;
    call("item-delete", ctxA, { id: knit.id });
    const board = call("rail-board", ctxA, { today: TODAY }).result;
    const view = board.outfits.find((o) => o.id === outfit.id);
    assert.equal(view.missingPieces, 0);
    assert.deepEqual(view.pieces.map((p) => p.id), [boots.id]);
  });
  it("import cap + reconcile: non-object, lent-without-person, over-cap named", () => {
    const rows = [{ name: "Imported coat", category: "outerwear" }, null, { name: 42 },
      { name: "Lent hat", laundryStatus: "lent_out" }];
    const r = call("rail-import", ctxA, { items: rows }).result;
    assert.equal(r.imported + r.deduped + r.rejected.length, rows.length);
    assert.equal(r.imported, 1);
    const many = Array.from({ length: 205 }, (_, i) => ({ name: `Piece ${i}` }));
    const r2 = call("rail-import", ctxA, { items: many }).result;
    assert.equal(r2.imported + r2.deduped + r2.rejected.length, 205);
    assert.ok(r2.rejected.some((x) => /cap|200/.test(x)));
  });
  it("borrow identical dedupes; calendar heal + unverifiable; generic export once", async () => {
    seed();
    const b1 = call("rail-borrow-add", ctxA, { name: "Scarf", from: "Sam" });
    const b2 = call("rail-borrow-add", ctxA, { name: "Scarf", from: "Sam" });
    assert.equal(b2.result.deduped, true);
    assert.equal(call("rail-board", ctxA, { today: TODAY }).result.borrowed.length, 1);
    let events = []; let seq = 0; let searchFails = false;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { if (searchFails) throw new Error("down"); const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const c1 = await call("rail-calendar", ctxA, { title: "Wear knit", date: "2027-01-15" });
    assert.equal(c1.result.confirmed, true); assert.equal(events.length, 1);
    searchFails = true;
    const c2 = await call("rail-calendar", ctxA, { title: "Wear knit", date: "2027-01-15" });
    assert.equal(c2.result.confirmed, false); assert.equal(events.length, 1);
    searchFails = false; events = [];
    const c3 = await call("rail-calendar", ctxA, { title: "Wear knit", date: "2027-01-15" });
    assert.equal(c3.result.confirmed, true); assert.equal(c3.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("fashion"), true);
    const exp = await collectLensExport({ domain: "fashion", ctx: ctxA, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "fashion-item").length, 5);
    assert.equal(rows.filter((r) => r.type === "fashion-borrowed").length, 1);
  });
});

describe("fashion audit 11-14 pass2 legacy guards", () => {
  it("outfit-wear/calendar-log/update share rail wear guards: blocked, civil, future, dedupe", () => {
    const { knit, trousers, jacket } = seed();
    const outfit = call("outfit-create", ctxA, { name: "Day", itemIds: [knit.id, jacket.id] }).result.outfit;
    call("rail-state", ctxA, { itemId: jacket.id, status: "at_cleaner" });
    assert.equal(call("outfit-wear", ctxA, { id: outfit.id, date: TODAY }).ok, false);
    assert.equal(call("calendar-log", ctxA, { outfitId: outfit.id, date: TODAY }).ok, false);
    assert.equal(call("calendar-log", ctxA, { itemId: jacket.id, date: TODAY }).ok, false);
    call("rail-state", ctxA, { itemId: jacket.id, status: "lent_out", person: "Priya" });
    assert.equal(call("outfit-wear", ctxA, { id: outfit.id, date: TODAY }).ok, false);
    call("rail-state", ctxA, { itemId: jacket.id, status: "clean" });
    assert.equal(call("outfit-wear", ctxA, { id: outfit.id, date: "2999-01-01" }).ok, false);
    assert.equal(call("outfit-wear", ctxA, { id: outfit.id, date: "2026-02-30" }).ok, false);
    assert.equal(call("calendar-log", ctxA, { itemId: knit.id, date: "2026-02-30" }).ok, false);
    assert.equal(call("calendar-log", ctxA, { itemId: knit.id, date: "2999-01-01" }).ok, false);
    const worn = call("outfit-wear", ctxA, { id: outfit.id, date: TODAY });
    assert.equal(worn.ok, true, JSON.stringify(worn));
    const again = call("outfit-wear", ctxA, { id: outfit.id, date: TODAY });
    assert.equal(again.result.deduped, true);
    assert.equal(call("calendar-log", ctxA, { outfitId: outfit.id, date: TODAY }).result.deduped, true);
    let board = call("rail-board", ctxA, { today: TODAY }).result;
    assert.equal(board.items.find((i) => i.id === knit.id).timesWorn, 1);
    assert.equal(board.outfits[0].timesWorn, 1);
    const entry = board.wearLog[0];
    assert.equal(call("calendar-update", ctxA, { id: entry.id, date: "2999-01-01" }).ok, false);
    assert.equal(call("calendar-update", ctxA, { id: entry.id, date: "2026-02-30" }).ok, false);
    board = call("rail-board", ctxA, { today: TODAY }).result;
    assert.equal(board.outfits[0].lastWorn, TODAY);
    assert.equal(board.items.find((i) => i.id === trousers.id).timesWorn, 0);
  });
  it("legacy names/refs strict: object/array names, ghost ids, duplicates deduped", () => {
    const { knit, boots } = seed();
    assert.equal(call("outfit-create", ctxA, { name: { x: 1 }, itemIds: [knit.id] }).ok, false);
    assert.equal(call("outfit-create", ctxA, { name: "X", itemIds: ["ghost"] }).ok, false);
    assert.equal(call("outfit-create", ctxA, { name: "X", itemIds: [42] }).ok, false);
    assert.equal(call("outfit-create", ctxA, { name: "X", itemIds: "nope" }).ok, false);
    const outfit = call("outfit-create", ctxA, { name: "Day", itemIds: [knit.id, knit.id, boots.id] }).result.outfit;
    assert.deepEqual(outfit.itemIds, [knit.id, boots.id]);
    assert.equal(call("outfit-update", ctxA, { id: outfit.id, name: ["x"] }).ok, false);
    assert.equal(call("packing-create", ctxA, { name: { x: 1 } }).ok, false);
    const pack = call("packing-create", ctxA, { name: "Trip" }).result.packingList;
    assert.equal(call("packing-update", ctxA, { id: pack.id, name: { x: 1 } }).ok, false);
    assert.equal(call("packing-add-item", ctxA, { packingId: pack.id, itemId: knit.id, remove: "false" }).ok, false);
    assert.equal(call("capsule-create", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("capsule-create", ctxA, { name: "C", itemIds: ["ghost"] }).ok, false);
    assert.equal(call("lookbook-create", ctxA, { name: ["x"] }).ok, false);
    assert.equal(call("lookbook-create", ctxA, { name: "L", outfitIds: ["ghost"] }).ok, false);
    assert.equal(call("wishlist-add", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("social-share-outfit", ctxA, { outfitId: outfit.id, caption: { x: 1 } }).ok, false);
    assert.equal(call("moodboard-create", ctxA, { name: { x: 1 } }).ok, false);
  });
  it("numeric fields refuse bool/hex/string coercion everywhere UI-called", () => {
    const { knit } = seed();
    assert.equal(call("item-add", ctxA, { name: "Hat", cost: true }).ok, false);
    assert.equal(call("item-add", ctxA, { name: "Hat", cost: "0x10" }).ok, false);
    assert.equal(call("item-add", ctxA, { name: "Hat", cost: "12" }).ok, false);
    assert.equal(call("item-update", ctxA, { id: knit.id, cost: true }).ok, false);
    assert.equal(call("wishlist-add", ctxA, { name: "Coat", price: true }).ok, false);
    assert.equal(call("wishlist-add", ctxA, { name: "Coat", price: "0x20" }).ok, false);
    const wish = call("wishlist-add", ctxA, { name: "Coat", price: 32 }).result.entry;
    assert.equal(call("wishlist-update", ctxA, { id: wish.id, price: "0x20" }).ok, false);
    assert.equal(call("resale-list-item", ctxA, { id: knit.id, askingPrice: true }).ok, false);
    assert.equal(call("resale-list-item", ctxA, { id: knit.id, askingPrice: 10, condition: { x: 1 } }).ok, false);
    assert.equal(call("capsule-create", ctxA, { name: "C", targetSize: true }).ok, false);
    assert.equal(call("challenge-enroll", ctxA, { itemId: knit.id, target: "0x1e" }).ok, false);
    assert.equal(call("rail-today", ctxA, { temp: true, weatherKind: "clear", occasion: "casual" }).ok, false);
    assert.equal(call("rail-today", ctxA, { temp: 5, weatherKind: "bogus", occasion: "casual" }).ok, false);
    assert.equal(call("rail-today", ctxA, { temp: 5, weatherKind: "clear", occasion: { x: 1 } }).ok, false);
    assert.equal(call("rail-today", ctxA, { temp: 5, weatherKind: "clear", occasion: "bogus" }).ok, false);
  });
  it("item-delete withdraws feed snapshot names; calendar 99:99 refused, valid time used", async () => {
    const { knit, boots } = seed();
    const outfit = call("outfit-create", ctxA, { name: "Day", itemIds: [knit.id, boots.id] }).result.outfit;
    const post = call("social-share-outfit", ctxA, { outfitId: outfit.id, caption: "look" }).result.post;
    assert.deepEqual(post.itemNames.sort(), ["Chelsea boots", "Cream knit"]);
    call("item-delete", ctxA, { id: knit.id });
    const feed = call("social-feed", ctxA, {}).result.posts.find((p) => p.id === post.id);
    assert.deepEqual(feed.itemNames, ["Chelsea boots"]);
    assert.deepEqual(feed.itemIds, [boots.id]);
    let created = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created.push(params); return { ok: true, result: { event: { id: "e9", ...params } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("rail-calendar", ctxA, { title: "Wear", date: "2027-01-15", time: "99:99" })).ok, false);
    assert.equal(created.length, 0);
    const good = await call("rail-calendar", ctxA, { title: "Wear", date: "2027-01-15", time: "18:30" });
    assert.equal(good.result.confirmed, true);
    assert.match(created[0].start, /T18:30/);
  });
  it("import buckets accounted: outfits/borrowed/wearLog/settings/junk named, rows strict", () => {
    seed();
    call("rail-borrow-add", ctxA, { name: "Scarf", from: "Sam" });
    const exp = JSON.parse(call("rail-export", ctxA).result.content);
    const intoB = call("rail-import", ctxB, exp);
    assert.equal(intoB.ok, true, JSON.stringify(intoB));
    assert.equal(intoB.result.borrowedImported, 1, JSON.stringify(intoB.result));
    const boardB = call("rail-board", ctxB, { today: TODAY }).result;
    assert.equal(boardB.borrowed.length, 1);
    const junk = call("rail-import", ctxB, { items: [{ name: "Ok piece", cost: true }, { name: "Fine piece" }],
      outfits: [{ name: { x: 1 } }, { name: "Ghost look", itemNames: ["Nope"] }, "junk"],
      borrowed: [{ name: { x: 1 }, from: "Sam" }], wearLog: [{ itemName: "Nope", date: "2026-02-30" }],
      settings: { currency: 42 }, mysteryBucket: [{ x: 1 }] });
    const r = junk.result;
    assert.equal(r.imported, 1, JSON.stringify(r));
    assert.ok(r.rejected.some((x) => /mysteryBucket/.test(x)), JSON.stringify(r.rejected));
    assert.ok(r.rejected.some((x) => /outfit/i.test(x)), JSON.stringify(r.rejected));
    assert.ok(r.rejected.some((x) => /borrowed/i.test(x)), JSON.stringify(r.rejected));
    assert.ok(r.rejected.some((x) => /wear/i.test(x)), JSON.stringify(r.rejected));
    assert.ok(r.rejected.some((x) => /settings|currency/i.test(x)), JSON.stringify(r.rejected));
    assert.ok(r.rejected.length >= 7, JSON.stringify(r.rejected));
  });
});
