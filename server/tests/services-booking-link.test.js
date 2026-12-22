/**
 * Step 15 — public booking link: books an open slot, refuses a taken one, shows only the link
 * owner's slots, and sends nothing.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerServices from "../domains/services.js";

const map = new Map();
const owner = (id) => ({ actor: { userId: id }, userId: id });
const call = (uid, n, p = {}) => map.get(`services.${n}`)(owner(uid), { id: null, data: p, meta: {} }, p);
const anon = (n, p = {}) => map.get(`services.${n}`)({ actor: { userId: "anon" }, userId: "anon" }, { id: null, data: p, meta: {} }, p);

const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const mk = (uid, extra = {}) => call(uid, "booking-link-create", {
  businessName: "Salt Cut", services: [{ name: "Cut", duration: 30, price: 40 }], open: "09:00", close: "11:00", ...extra,
}).result.link;

describe("public booking link", () => {
  before(() => registerServices((d, n, fn) => map.set(`${d}.${n}`, fn)));
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("shows open slots and books one; the same slot is then refused", () => {
    const link = mk("u1");
    const view = anon("booking-page-view", { token: link.token, date: tomorrow });
    assert.equal(view.ok, true);
    assert.equal(view.result.page.businessName, "Salt Cut");
    assert.ok(view.result.slots.some((s) => s.time === "09:00"));
    const first = anon("booking-page-book", { token: link.token, date: tomorrow, time: "09:00", service: "Cut", staff: "Any", name: "Pat", email: "pat@example.com" });
    assert.equal(first.ok, true);
    assert.match(first.result.note, /does not send confirmations/);
    const again = anon("booking-page-book", { token: link.token, date: tomorrow, time: "09:00", service: "Cut", staff: "Any", name: "Sam", phone: "555" });
    assert.equal(again.ok, false);
    assert.equal(again.error, "slot_taken");
    // an overlapping start (09:30 overlaps nothing; 09:00-09:30 taken) — the next slot is still open
    assert.equal(anon("booking-page-view", { token: link.token, date: tomorrow }).result.slots.some((s) => s.time === "09:00"), false);
    // the owner sees the booking in their own book
    const grid = call("u1", "bookingGridList", { date: tomorrow });
    assert.equal(grid.result.bookings.some((b) => b.client === "Pat" && b.source === "booking-link"), true);
  });

  it("never shows or books another business's slots", () => {
    const a = mk("u1");
    const b = mk("u2", { businessName: "Other Co" });
    anon("booking-page-book", { token: a.token, date: tomorrow, time: "09:00", service: "Cut", staff: "Any", name: "Pat", email: "p@x.io" });
    const viewB = anon("booking-page-view", { token: b.token, date: tomorrow });
    assert.equal(viewB.result.page.businessName, "Other Co");
    assert.ok(viewB.result.slots.some((s) => s.time === "09:00"), "u2's 09:00 is still open");
    assert.equal(call("u2", "bookingGridList", { date: tomorrow }).result.bookings.length, 0);
  });

  it("refuses made-up times, unknown services, missing name or contact, past dates", () => {
    const link = mk("u1");
    const base = { token: link.token, date: tomorrow, time: "09:00", service: "Cut", staff: "Any", name: "Pat", email: "p@x.io" };
    assert.equal(anon("booking-page-book", { ...base, time: "03:00" }).error, "slot_taken");
    assert.equal(anon("booking-page-book", { ...base, service: "Surgery" }).error, "service_not_offered");
    assert.equal(anon("booking-page-book", { ...base, name: "" }).error, "name_required");
    assert.equal(anon("booking-page-book", { ...base, email: "" }).error, "contact_required");
    assert.equal(anon("booking-page-book", { ...base, date: "2020-01-01" }).error, "date_out_of_range");
    assert.equal(anon("booking-page-book", { ...base, token: "x" }).error, "link_not_found");
  });

  it("a revoked link shows nothing and books nothing; only the owner can revoke", () => {
    const link = mk("u1");
    assert.equal(call("u2", "booking-link-revoke", { id: link.id }).ok, false);
    assert.equal(call("u1", "booking-link-revoke", { id: link.id }).ok, true);
    assert.equal(anon("booking-page-view", { token: link.token }).error, "link_revoked");
    assert.equal(anon("booking-page-book", { token: link.token, date: tomorrow, time: "09:00", service: "Cut", name: "P", email: "p@x.io" }).error, "link_revoked");
  });

  it("saves the booking right away: no signed-in action follows to do it", () => {
    const link = mk("u1");
    const before = globalThis._concordSaveStateDebounced;
    let saves = 0;
    globalThis._concordSaveStateDebounced = () => { saves += 1; };
    try {
      const slot = { token: link.token, date: tomorrow, time: "10:30", service: "Cut", staff: "Any", name: "Pat", email: "p@x.io" };
      assert.equal(anon("booking-page-book", slot).ok, true);
      assert.equal(saves, 1);
      assert.equal(anon("booking-page-book", slot).error, "slot_taken");
      assert.equal(saves, 1);
    } finally { globalThis._concordSaveStateDebounced = before; }
  });

  it("queues no reminders: nothing is sent", () => {
    const link = mk("u1");
    anon("booking-page-book", { token: link.token, date: tomorrow, time: "10:00", service: "Cut", staff: "Any", name: "Pat", email: "p@x.io" });
    const rem = globalThis._concordSTATE.servicesLens.reminders.get("u1") || [];
    assert.equal(rem.length, 0);
  });

  it("needs a service and sane hours to create a link", () => {
    assert.equal(call("u1", "booking-link-create", { businessName: "X", services: [] }).ok, false);
    assert.equal(call("u1", "booking-link-create", { businessName: "X", services: [{ name: "A" }], open: "17:00", close: "09:00" }).ok, false);
    assert.equal(call("u1", "booking-link-create", { businessName: "", services: [{ name: "A" }] }).ok, false);
  });
});
