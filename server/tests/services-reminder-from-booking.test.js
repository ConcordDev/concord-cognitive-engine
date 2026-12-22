/**
 * A reminder made from a booking carries its client, service, staff and time, never claims to be
 * sent, and is not duplicated.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerServicesActions from "../domains/services.js";

const map = new Map();
const ctx = { actor: { userId: "user_a" }, userId: "user_a" };
const call = (k, p) => map.get(`services.${k}`)(ctx, { id: null, data: p, meta: {} }, p);

describe("services.reminderFromBooking", () => {
  before(() => registerServicesActions((d, n, fn) => map.set(`${d}.${n}`, fn)));
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("carries the booking's client, service, staff, date and time, and says Concord does not send it", () => {
    const bk = call("bookingGridCreate", { client: "Ada", staff: "Jo", service: "Cut", time: "10:30", duration: 30, date: "2027-03-04" }).result.booking;
    const r = call("reminderFromBooking", { bookingId: bk.id });
    assert.equal(r.ok, true);
    assert.equal(r.result.reminder.bookingId, bk.id);
    assert.equal(r.result.reminder.channel, "none");
    assert.match(r.result.copyText, /Ada/);
    assert.match(r.result.copyText, /Cut with Jo on 2027-03-04 at 10:30/);
    assert.match(r.result.note, /does not send reminders/);
    assert.equal(call("reminderList", {}).result.count, 1);
  });

  it("does not duplicate, and refuses cancelled or unknown bookings", () => {
    const bk = call("bookingGridCreate", { client: "Ada", staff: "Jo", service: "Cut", time: "10:30", date: "2027-03-04" }).result.booking;
    call("reminderFromBooking", { bookingId: bk.id });
    const again = call("reminderFromBooking", { bookingId: bk.id });
    assert.equal(again.result.alreadyExisted, true);
    assert.equal(call("reminderList", {}).result.count, 1);
    assert.equal(call("reminderFromBooking", { bookingId: "nope" }).ok, false);
    call("bookingGridCancel", { id: bk.id });
    assert.equal(call("reminderFromBooking", { bookingId: bk.id }).error, "booking_cancelled");
  });
});
