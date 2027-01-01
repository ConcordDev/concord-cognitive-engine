// Booking times for a shop. The one that matters most: however many people ask for the same
// time at once, from however many processes, exactly one gets it.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { up, down } from "../migrations/607_ops_bookings.js";
import { ensureOpsSchema } from "../lib/ops-provisioning.js";
import { cleanClientRecords, customerFor, forgetCustomer } from "../lib/ops-client-records.js";
import * as B from "../lib/ops-booking.js";

const TZ = "America/New_York";
const shop = { business_id: "biz1", slug: "shine", hours: { summary: "Mon-Fri 9-5, Sat 10-2" }, config: { timezone: TZ } };
// Monday, January 4, 2027, 8 in the morning in New York.
const MONDAY = Date.parse("2027-01-04T13:00:00Z");
const TUE = "2027-01-05", H = 60;

describe("bookings", () => {
  let db, t, deps, wash, n;
  const ask = (more = {}) => B.requestBooking(db, shop, { service: wash, day: TUE, minute: 10 * H, key: `k${n++}`, ...more }, deps);
  const cells = () => db.prepare("SELECT COUNT(*) AS n FROM ops_booking_cells").get().n;
  const closeDay = (day, open = null, close = null) => db.prepare("INSERT OR REPLACE INTO ops_special_days (business_id, day, open_min, close_min, created_at) VALUES ('biz1', ?, ?, ?, 0)").run(day, open, close);
  beforeEach(() => {
    db = new Database(":memory:"); ensureOpsSchema(db); t = MONDAY; n = 0; deps = { now: () => t };
    wash = B.saveService(db, "biz1", { name: "Full detail", minutes: 120, price: "$180" });
    B.setRules(db, "biz1", { mode: "ask" });
  });

  it("gives one time to one of fifty people asking from five processes at once", { timeout: 60_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booking-"));
    try {
      const file = path.join(dir, "shop.db"), real = new Database(file);
      real.pragma("journal_mode = WAL"); ensureOpsSchema(real);
      B.saveService(real, "biz1", { name: "Full detail", minutes: 120 }); B.setRules(real, "biz1", { mode: "auto" });
      const go = Date.now() + 2500;
      const code = `const { default: Database } = await import("better-sqlite3"); const B = await import(${JSON.stringify(new URL("../lib/ops-booking.js", import.meta.url).href)});
        const db = new Database(${JSON.stringify(file)}, { timeout: 20000 }), shop = ${JSON.stringify(shop)}, service = B.servicesOf(db, "biz1")[0], out = [];
        while (Date.now() < ${go}) { /* so that they all start together */ }
        for (let i = 0; i < 10; i += 1) { const r = B.requestBooking(db, shop, { service, day: "${TUE}", minute: ${10 * H} + 15 * (i % 3), key: process.argv[1] + "-" + i }, { now: () => ${MONDAY} }); out.push(r.ok ? "got it" : r.error); }
        console.log(JSON.stringify(out));`;
      const said = await Promise.all([1, 2, 3, 4, 5].map((p) => new Promise((resolve, reject) => {
        const kid = spawn(process.execPath, [...process.execArgv, "--input-type=module", "-e", code, `p${p}`], { cwd: new URL("..", import.meta.url).pathname }); let out = "", err = "";
        kid.stdout.on("data", (d) => { out += d; }); kid.stderr.on("data", (d) => { err += d; });
        kid.on("close", (c) => (c === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
      })));
      const all = said.flat();
      assert.equal(all.length, 50);
      assert.equal(all.filter((s) => s === "got it").length, 1);
      assert.equal(all.filter((s) => s === "taken").length, 49);
      assert.equal(real.prepare("SELECT COUNT(*) AS n FROM ops_bookings").get().n, 1);
      real.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("is refused by the database itself when the check before it is skipped", () => {
    const { booking } = ask();
    const cell = db.prepare("SELECT * FROM ops_booking_cells WHERE booking_id = ? LIMIT 1").get(booking.booking_id);
    assert.throws(() => db.prepare("INSERT INTO ops_booking_cells VALUES (?, ?, ?, 'other')").run(cell.business_id, cell.place, cell.cell), /UNIQUE/);
  });

  it("holds a time for the owner, and nobody else can have it or any part of it", () => {
    const { booking } = ask({ customer: { customer_id: "c1", name: "Ana", phone: "+1 555-0100" } });
    assert.equal(booking.state, "held"); assert.equal(booking.name, "Ana"); assert.equal(booking.price, "$180");
    for (const minute of [10 * H, 9 * H, 11 * H + 30]) assert.equal(ask({ minute }).error, "taken", `at ${minute}`);
    assert.equal(ask({ minute: 12 * H }).ok, true, "the next one may start as it ends");
  });

  it("does a yes once, and not after a no", () => {
    const a = ask().booking.booking_id;
    assert.equal(B.acceptBooking(db, shop, a, deps).booking.state, "booked");
    assert.equal(B.acceptBooking(db, shop, a, deps).error, "already");
    assert.equal(B.declineBooking(db, a, deps).error, "already", "a no after the yes changes nothing");
    const b = ask({ minute: 13 * H }).booking.booking_id;
    B.declineBooking(db, b, deps);
    assert.equal(B.acceptBooking(db, shop, b, deps).error, "already");
    assert.equal(ask({ minute: 13 * H }).ok, true, "a declined time is free again");
  });

  it("gives the same booking for the same request sent twice", () => {
    const a = ask({ key: "same" }), b = ask({ key: "same" });
    assert.equal(b.again, true); assert.equal(a.booking.booking_id, b.booking.booking_id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ops_bookings").get().n, 1);
  });

  it("frees a held time after a day, and a late yes doesn't bring it back", () => {
    const a = ask({ day: "2027-01-08" }).booking;
    t += 24 * 3600_000 + 1000;
    assert.equal(B.acceptBooking(db, shop, a.booking_id, deps).error, "too_late");
    assert.deepEqual(B.expireHolds(db, deps).map((b) => b.booking_id), [a.booking_id]);
    assert.equal(ask({ day: "2027-01-08" }).ok, true);
    assert.deepEqual(B.expireHolds(db, deps), [], "told once");
  });

  it("never holds past the start of the job itself", () => {
    const a = ask({ day: "2027-01-04", minute: 11 * H }).booking;
    assert.equal(a.held_until, a.start_at);
  });

  it("offers only times that fit inside the hours", () => {
    const times = B.freeTimes(db, shop, { minutes: 120, day: TUE }, deps);
    assert.equal(times[0], 9 * H); assert.equal(times.at(-1), 15 * H);
    assert.deepEqual(B.freeTimes(db, shop, { minutes: 120, day: "2027-01-10" }, deps), [], "closed on Sunday");
    assert.equal(ask({ minute: 16 * H }).error, "closed", "it would run past closing");
    assert.equal(ask({ day: "2027-01-10" }).error, "closed");
  });

  it("goes by a day the owner closed or changed", () => {
    closeDay(TUE);
    assert.equal(ask().error, "closed");
    closeDay(TUE, 12 * H, 15 * H);
    assert.deepEqual(B.freeTimes(db, shop, { minutes: 120, day: TUE }, deps), [12 * H, 12 * H + 30, 13 * H]);
  });

  it("refuses the past, too little notice and too far ahead", () => {
    assert.equal(ask({ day: "2027-01-01" }).error, "past");
    assert.equal(ask({ day: "2027-01-04", minute: 9 * H }).error, "too_soon");
    assert.equal(ask({ day: "2027-06-01" }).error, "too_far");
  });

  it("books as many at once as there are places, and no more", () => {
    B.setRules(db, "biz1", { places: 2 });
    assert.equal(ask().ok, true); assert.equal(ask().ok, true); assert.equal(ask().error, "taken");
    assert.equal(ask({ minute: 11 * H }).error, "taken");
  });

  it("leaves travel time after each job", () => {
    B.setRules(db, "biz1", { gap_min: 30 });
    ask();
    assert.equal(ask({ minute: 12 * H }).error, "taken"); assert.equal(ask({ minute: 12 * H + 30 }).ok, true);
  });

  it("moves all or nothing", () => {
    const a = ask().booking, b = ask({ minute: 13 * H }).booking, before = cells();
    assert.equal(B.moveBooking(db, shop, a.booking_id, { day: TUE, minute: 14 * H }, deps).error, "taken");
    assert.equal(B.comingFor(db, "nobody", deps).length, 0); assert.equal(cells(), before);
    assert.equal(ask().error, "taken", "the old time is still theirs");
    const moved = B.moveBooking(db, shop, a.booking_id, { day: TUE, minute: 10 * H + 30 }, deps);
    assert.equal(moved.booking.minute, 10 * H + 30, "over its own old time is fine"); assert.equal(moved.was.minute, 10 * H);
    B.cancelBooking(db, b.booking_id, deps);
    assert.equal(B.moveBooking(db, shop, b.booking_id, { day: TUE, minute: 13 * H }, deps).error, "already");
    assert.equal(B.moveBooking(db, { ...shop, business_id: "other" }, a.booking_id, { day: TUE, minute: 15 * H }, deps).error, "not_found");
  });

  it("holds a new time beside the old one until the owner says yes to the move", () => {
    const a = ask().booking; B.acceptBooking(db, shop, a.booking_id, deps);
    // 10 to 12 becomes 11 to 1: an hour of it is already theirs.
    const r = ask({ minute: 11 * H, replaces: a.booking_id }).booking;
    assert.equal(r.state, "held");
    assert.equal(ask({ minute: 12 * H }).error, "taken"); assert.equal(ask().error, "taken");
    const done = B.acceptBooking(db, shop, r.booking_id, deps);
    assert.deepEqual([done.booking.ref, done.booking.minute, done.booking.state], [a.ref, 11 * H, "booked"]);
    assert.equal(ask({ minute: 9 * H }).ok, true, "the hour before is free now"); assert.equal(ask({ minute: 12 * H }).error, "taken");
    assert.equal(B.comingFor(db, "x", deps).length, 0);
  });

  it("drops an asked-for move with a no, or when the booking itself is cancelled", () => {
    const a = ask().booking; B.acceptBooking(db, shop, a.booking_id, deps);
    const r = ask({ minute: 14 * H, replaces: a.booking_id }).booking;
    B.declineBooking(db, r.booking_id, deps);
    assert.equal(B.bookingByRef(db, "biz1", a.ref).minute, 10 * H); assert.equal(ask({ minute: 14 * H, key: "z" }).ok, true);
    const s = ask({ minute: 11 * H, replaces: a.booking_id }).booking;
    B.cancelBooking(db, a.booking_id, deps);
    assert.equal(B.bookingByRef(db, "biz1", s.ref).state, "cancelled"); assert.equal(ask().ok, true);
  });

  it("keeps clear of jobs on the shop's public booking page", () => {
    const token = "tokentokentokentoken12", page = { ...shop, config: { ...shop.config, booking_url: `https://site.test/book/${token}` } };
    const had = globalThis._concordSTATE;
    globalThis._concordSTATE = { servicesLens: { bookingLinks: new Map([["u1", [{ token, shop: "shine" }]]]), bookings: new Map([["u1", [{ date: TUE, time: "10:00", duration: 60, status: "booked" }, { date: TUE, time: "14:00", duration: 60, status: "cancelled" }]]]) } };
    try {
      assert.equal(B.requestBooking(db, page, { service: wash, day: TUE, minute: 9 * H, key: "a" }, deps).error, "taken");
      assert.equal(B.requestBooking(db, page, { service: wash, day: TUE, minute: 13 * H, key: "b" }, deps).ok, true);
      B.setRules(db, "biz1", { places: 2 });
      assert.equal(B.requestBooking(db, page, { service: wash, day: TUE, minute: 9 * H, key: "c" }, deps).ok, true);
      assert.equal(B.requestBooking(db, page, { service: wash, day: TUE, minute: 9 * H, key: "d" }, deps).error, "taken");
    } finally { globalThis._concordSTATE = had; }
  });

  it("keeps the right moment across the change to summer time", () => {
    const a = ask({ day: "2027-03-12" }), b = ask({ day: "2027-03-15" });
    assert.equal(a.error, "too_far"); assert.equal(b.error, "too_far");
    B.setRules(db, "biz1", { ahead_days: 120 });
    assert.equal(new Date(ask({ day: "2027-03-12" }).booking.start_at * 1000).toISOString(), "2027-03-12T15:00:00.000Z");
    assert.equal(new Date(ask({ day: "2027-03-15" }).booking.start_at * 1000).toISOString(), "2027-03-15T14:00:00.000Z");
  });

  it("takes no bookings until it knows the time zone, the hours and a service, and the owner turned it on", () => {
    assert.equal(B.takesBookings(db, shop), true);
    assert.deepEqual(B.missingForBooking(db, { ...shop, hours: {}, config: {}, business_id: "new" }), ["timezone", "hours", "services"]);
    B.setRules(db, "biz1", { mode: "off" });
    assert.equal(ask().error, "off");
    assert.equal(B.rulesOf(db, "never-set").mode, "off");
  });

  it("refuses rules and services that make no sense", () => {
    for (const bad of [{ places: 0 }, { places: 1.5 }, { gap_min: -5 }, { mode: "yes" }, { colour: 1 }]) assert.equal(B.setRules(db, "biz1", bad), null, JSON.stringify(bad));
    for (const bad of [{ name: "", minutes: 30 }, { name: "Wash", minutes: 0 }, { name: "Wash", minutes: 9999 }, { name: "Wash", minutes: "x" }]) assert.equal(B.saveService(db, "biz1", bad), null, JSON.stringify(bad));
    assert.equal(B.saveService(db, "biz1", { name: "full DETAIL", minutes: 90 }).minutes, 90);
    assert.equal(B.servicesOf(db, "biz1").length, 1, "the same name is the same service");
    assert.equal(B.servicesOf(db, "biz1")[0].price, "$180", "and keeps its price");
  });

  it("forgets whose it was but keeps the time, when a customer asks to be forgotten", () => {
    const ana = customerFor(db, "biz1", "telegram:1", { name: "Ana" }, deps);
    const a = ask({ customer: ana, phone: "+1 555-0100", note: "black SUV" }).booking;
    forgetCustomer(db, "biz1", "telegram:1");
    const left = B.bookingByRef(db, "biz1", a.ref);
    assert.deepEqual([left.customer_id, left.name, left.phone, left.email, left.note], [null, null, null, null, null]);
    assert.equal(ask().error, "taken");
  });

  it("drops old rows, and keeps what is coming up", () => {
    ask(); const later = ask({ day: "2027-01-15" }).booking; B.acceptBooking(db, shop, later.booking_id, deps);
    t += 9 * 86400_000; cleanClientRecords(db, deps);
    assert.deepEqual(db.prepare("SELECT DISTINCT booking_id AS id FROM ops_booking_cells").all().map((c) => c.id), [later.booking_id]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ops_bookings").get().n, 2, "the record of the job stays");
    t += 740 * 86400_000; cleanClientRecords(db, deps);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ops_bookings").get().n, 0);
  });

  it("migrates up twice, and down", () => {
    const d2 = new Database(":memory:"); up(d2); up(d2);
    const tables = () => d2.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND (name LIKE 'ops_booking%' OR name = 'ops_services')").get().n;
    assert.equal(tables(), 5); down(d2); assert.equal(tables(), 0); up(d2); assert.equal(tables(), 5);
  });
});
