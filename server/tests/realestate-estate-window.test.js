// The Estate Agent Window: asking prices, the monthly cost, photos, papers, the map pin and viewings.
import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/realestate.js";
import { getMediaDTU } from "../lib/media-dtu.js";

const actions = new Map();
before(() => registerActions((d, n, fn) => actions.set(`${d}.${n}`, fn)));
const A = { actor: { userId: "ann" } };
const B = { actor: { userId: "bob" } };
const call = (name, params = {}, ctx = A) => actions.get(`realestate.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const home = (more = {}, ctx = A) => call("place-record", { address: "214 Maple Ave", city: "Beacon", price: 500000, ...more }, ctx).result.place;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const list = (ctx = A) => call("window-list", {}, ctx).result;
const files = (rows) => { globalThis._concordSTATE._media = null; getMediaDTU(globalThis._concordSTATE, "none"); for (const r of rows) globalThis._concordSTATE._media.mediaDTUs.set(r.id, { engagement: {}, ...r }); };
let saves;
beforeEach(() => { saves = 0; globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => { saves++; }; });

test("the monthly cost adds up, and says what it left out", () => {
  home({ yearlyTax: 6000, monthlyFees: 250 });
  assert.equal(list().places[0].monthly, null, "nothing is worked out before there is a rate");
  assert.equal(call("loan-save", { downPercent: 20, rate: 6, termYears: 30, insurance: 1200, currency: "usd" }).ok, true);
  const w = list();
  assert.equal(w.currency, "USD");
  // 400,000 at 6% over 30 years is 2,398.20 a month; + 500 tax + 100 insurance + 250 fees
  assert.deepEqual(w.places[0].monthly, { total: 3248.2, loan: 2398.2, tax: 500, insurance: 100, mortgageInsurance: 0, fees: 250, deposit: 100000, borrowed: 400000, interestOverTerm: 463352.76, notCounted: [] });
  call("loan-save", { downPercent: 10, insurance: "" });
  home({ address: "9 Bare St", price: 300000 });
  assert.deepEqual(list().places[1].monthly.notCounted, ["property tax", "home insurance", "building fees", "mortgage insurance"]);
  assert.equal(list().loan.rate, 6, "numbers that were not sent are kept");
});

test("a loan number out of range is refused and nothing changes", () => {
  call("loan-save", { rate: 6 });
  for (const bad of [{ rate: 31 }, { rate: -1 }, { rate: "abc" }, { rate: "1e999" }, { downPercent: 101 }, { termYears: 0 }, { currency: "dollars" }]) assert.equal(call("loan-save", bad).ok, "currency" in bad, JSON.stringify(bad));
  assert.equal(list().loan.rate, 6);
});

test("a new asking price is kept beside the old one", () => {
  const h = home();
  assert.equal(h.priceWas, null);
  globalThis._concordSTATE.realestateLens.listings.get("ann")[0].priceHistory[0].date = day(-10);
  const cut = call("place-record", { id: h.id, price: 480000 }).result.place;
  assert.equal(cut.price, 480000);
  assert.deepEqual(cut.priceWas, { date: day(-10), price: 500000 });
  assert.equal(cut.address, "214 Maple Ave", "fields that were not sent are kept");
  assert.equal(call("place-record", { id: h.id, price: "" }).result.place.price, null, "a price can be taken off");
});

test("a home refuses bad numbers and unsafe links, and saves nothing", () => {
  for (const bad of [{ price: -5 }, { price: 1e12 }, { price: "lots" }, { beds: 1000 }, { yearlyTax: "NaN" }, { listingUrl: "javascript:alert(1)" }, { address: "  " }, { openHouse: { date: "2026-02-30" } }]) assert.equal(call("place-record", { address: "1 A St", ...bad }).ok, false, JSON.stringify(bad));
  assert.equal(list().total, 0);
  assert.equal(saves, 0);
});

test("a verdict sticks, and matches the older favourites list", () => {
  const h = home();
  assert.equal(call("place-verdict", { id: h.id, verdict: "yes" }).result.place.verdict, "yes");
  assert.deepEqual(list().favouriteIds, [h.id]);
  assert.equal(call("place-verdict", { id: h.id, verdict: "no", why: "No garden" }).result.place.why, "No garden");
  assert.deepEqual(list().favouriteIds, []);
  assert.equal(call("place-verdict", { id: h.id, verdict: "sold" }).ok, false);
});

test("the map pin comes from the map service, and leaves when the address changes", async () => {
  const h = home();
  let asked;
  const ctx = { ...A, lensActions: new Map([["atlas.nominatim-geocode", async (_c, _a, p) => { asked = p.query; return { ok: true, result: { places: [{ latitude: 41.5, longitude: -73.97, displayName: "214 Maple Avenue, Beacon" }] } }; }]]) };
  const r = await call("place-find", { id: h.id }, ctx);
  assert.equal(asked, "214 Maple Ave, Beacon");
  assert.deepEqual([r.result.place.lat, r.result.place.lng, r.result.place.foundAs], [41.5, -73.97, "214 Maple Avenue, Beacon"]);
  assert.equal(call("place-record", { id: h.id, title: "Brick" }).result.place.lat, 41.5);
  assert.equal(call("place-record", { id: h.id, address: "8 Fishkill Rd" }).result.place.lat, null);
  await call("place-find", { id: home({ address: "8 Fishkill Rd", city: "Fishkill", region: "NY" }).id }, ctx);
  assert.equal(asked, "8 Fishkill Rd, Fishkill, NY", "a street named after its town still needs the town");
  await call("place-find", { id: home({ address: "2 Elm St, Beacon, NY 12508", region: "NY" }).id }, ctx);
  assert.equal(asked, "2 Elm St, Beacon, NY 12508");
  const none = { ...A, lensActions: new Map([["atlas.nominatim-geocode", async () => ({ ok: true, result: { places: [] } })]]) };
  assert.match((await call("place-find", { id: h.id }, none)).error, /does not know that address/);
  assert.equal((await call("place-find", { id: h.id }, { ...A, lensActions: new Map() })).ok, false);
});

test("only your own private photos and papers can be kept, and they go with the home", async () => {
  const h = home();
  files([{ id: "p1", author: "ann", privacy: "private", mimeType: "image/jpeg", fileSize: 10 }, { id: "p2", author: "bob", privacy: "private", mimeType: "image/jpeg" }, { id: "p3", author: "ann", privacy: "public", mimeType: "image/jpeg" }, { id: "d1", author: "ann", privacy: "private", mimeType: "application/pdf" }]);
  assert.equal(call("place-photo-add", { id: h.id, mediaId: "p1", caption: "Front" }).result.place.photoUrl, "/api/media/p1/stream");
  for (const mediaId of ["p2", "p3", "d1", "nope", ""]) assert.equal(call("place-photo-add", { id: h.id, mediaId }).ok, false, mediaId);
  assert.equal(call("document-record", { listingId: h.id, title: "Survey", kind: "survey", mediaId: "d1" }).result.document.file.mime, "application/pdf");
  assert.equal(call("document-record", { listingId: h.id, title: "x", mediaId: "p2" }).ok, false);
  assert.equal(call("document-record", { listingId: h.id, title: "x", url: "javascript:1" }).ok, false);
  const gone = await call("place-delete", { id: h.id });
  assert.equal(gone.result.removed.documents, 1);
  assert.deepEqual([list().total, list().documents.length], [0, 0]);
});

test("a viewing goes into Calendar for an hour, and comes out when it is cancelled", async () => {
  const h = home();
  const events = new Map();
  const ctx = { ...A, lensActions: new Map([
    ["calendar.events-create", async (_c, _a, p) => { events.set("e1", p); return { ok: true, result: { event: { id: "e1" } } }; }],
    ["calendar.events-delete", async (_c, _a, p) => ({ ok: events.delete(p.id) })]]) };
  const v = call("viewing-request", { listingId: h.id, date: day(3), time: "23:30" }).result.viewing;
  assert.equal((await call("viewing-confirm", { id: v.id, tz: "America/New_York" }, ctx)).result.viewing.status, "booked");
  // The exact moments that read 23:30 and 00:30 in New York, so no server's own zone can move them.
  const there = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString("en-CA", { timeZone: "America/New_York" })} ${d.toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" })}`; };
  assert.deepEqual([events.get("e1").start, events.get("e1").end].map(there), [`${day(3)} 23:30`, `${day(4)} 00:30`]);
  assert.match(events.get("e1").start, /Z$/);
  assert.equal(call("viewing-thoughts", { id: v.id, thoughts: "Bright, small kitchen", seen: true }).result.viewing.seen, true);
  assert.equal((await call("viewing-cancel", { id: v.id }, ctx)).result.calendar, "removed");
  assert.equal(events.size, 0);
  assert.equal(call("viewing-thoughts", { id: v.id, thoughts: "x" }).ok, false);
});

test("an import keeps asking prices and says which rows it refused", () => {
  const r = call("places-import", { sourceName: "My list", rows: [{ address: "1 A St", price: "250000", beds: 2 }, { address: "2 B St", price: "a lot" }, { beds: 3 }, null, { address: "1 a st" }] }).result;
  assert.deepEqual([r.added, r.priced, r.deduped, r.rejected.map((x) => x.row)], [1, 1, 1, [2, 3, 4]]);
  assert.equal(list().places[0].price, 250000);
});

test("an offer draft ticks off steps, holds no amount and is never sent", () => {
  const h = home();
  const o = call("offer-record", { listingId: h.id, amount: 450000, checklist: ["Survey read", { text: "Proof of funds", done: true }] }).result.offer;
  assert.deepEqual(o.checklist, [{ text: "Survey read", done: false }, { text: "Proof of funds", done: true }]);
  assert.equal(JSON.stringify(o).includes("450000"), false);
  assert.equal(o.sent, false);
  assert.equal(call("offer-record", { id: o.id, status: "submitted_recorded" }).ok, false);
});

test("one person never sees or changes another's homes", async () => {
  const h = home();
  assert.equal(list(B).total, 0);
  for (const [name, p] of [["place-record", { address: "x" }], ["place-verdict", { verdict: "yes" }], ["place-find", {}], ["place-photo-add", { mediaId: "p" }], ["place-photo-change", { photoId: "p" }], ["place-delete", {}]]) assert.equal((await call(name, { id: h.id, ...p }, B)).ok, false, name);
  assert.equal(list().total, 1);
});
