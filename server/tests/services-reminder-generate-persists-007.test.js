// services-007 record-visibility caveat (Pair 3 post-deploy
// re-walk, 2026-12-04): "Generate Reminders (24h)" reported
// "1 Reminders Generated" and named the booking, but the Booking
// suite's Reminders list still read "Scheduled 2" with no new
// row. Source read: reminderGenerate was a pure compute over the
// client-supplied payload — it wrote no record anywhere. The
// list reads the reminders store (reminderList), whose only
// writers were the manual schedule form and the self-booking
// auto-reminder, so a generated reminder never listed and could
// never dispatch. Generation now persists one scheduled record
// per matched appointment, deduped, in reminderSchedule's shape.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerServicesActions from "../domains/services.js";

function buildMacros(register) {
  const map = new Map();
  register((domain, name, fn) => map.set(`${domain}.${name}`, fn));
  return map;
}
function call(map, name, ctx, params) {
  const fn = map.get(`services.${name}`);
  assert.ok(fn, `services.${name} registered`);
  return fn(ctx, { id: null, data: params || {}, meta: {} }, params || {});
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

let MACROS;
before(() => { MACROS = buildMacros(registerServicesActions); });
beforeEach(() => { globalThis._concordSTATE = {}; });

const inTwoHours = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString();

test("generation persists a scheduled record the reminders list reads", () => {
  const r = call(MACROS, "reminderGenerate", ctxA, {
    appointments: [{ date: inTwoHours(), serviceType: "Cut", provider: "Jo", client: "Ada" }],
    hoursAhead: 24,
  });
  assert.equal(r.ok, true);
  assert.equal(r.result.count, 1);
  const list = call(MACROS, "reminderList", ctxA, {});
  assert.equal(list.result.count, 1);
  assert.equal(list.result.counts.scheduled, 1);
  assert.equal(list.result.reminders[0].client, "Ada");
  assert.equal(list.result.reminders[0].status, "scheduled");
  assert.match(list.result.reminders[0].body, /Cut/);
});

test("the persisted record carries the appointment's contact as its destination", () => {
  call(MACROS, "reminderGenerate", ctxA, {
    appointments: [{
      date: inTwoHours(), serviceType: "Color", provider: "Jo", client: "Bea",
      email: "bea@example.invalid", phone: "555-0100",
    }],
    hoursAhead: 24,
  });
  const list = call(MACROS, "reminderList", ctxA, {});
  assert.equal(list.result.count, 1);
  assert.equal(list.result.reminders[0].channel, "email");
  assert.equal(list.result.reminders[0].target, "bea@example.invalid");
});

test("re-generating does not duplicate the record", () => {
  const payload = {
    appointments: [{ id: "appt-1", date: inTwoHours(), serviceType: "Cut", provider: "Jo", client: "Ada" }],
    hoursAhead: 24,
  };
  const first = call(MACROS, "reminderGenerate", ctxA, payload);
  assert.equal(first.result.created, 1);
  const second = call(MACROS, "reminderGenerate", ctxA, payload);
  assert.equal(second.result.count, 1);
  assert.equal(second.result.created, 0);
  const list = call(MACROS, "reminderList", ctxA, {});
  assert.equal(list.result.count, 1);
});

test("guard: a self-booked appointment's auto-reminder is not duplicated by generation", () => {
  const soon = new Date(Date.now() + 2 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`;
  const time = `${pad(soon.getHours())}:${pad(soon.getMinutes())}`;
  const booked = call(MACROS, "selfBookConfirm", ctxA, {
    client: "Cyd", date, time, service: "Trim", email: "cyd@example.invalid",
  });
  assert.equal(booked.ok, true);
  const before = call(MACROS, "reminderList", ctxA, {});
  assert.equal(before.result.count, 1); // the auto-reminder
  const gen = call(MACROS, "reminderGenerate", ctxA, {
    appointments: [{
      id: booked.result.booking.id, date: `${date}T${time}`,
      serviceType: "Trim", provider: "Unassigned", client: "Cyd",
      email: "cyd@example.invalid",
    }],
    hoursAhead: 24,
  });
  assert.equal(gen.result.count, 1);
  const after = call(MACROS, "reminderList", ctxA, {});
  assert.equal(after.result.count, 1);
});

test("guard: an appointment outside the window generates no record", () => {
  const r = call(MACROS, "reminderGenerate", ctxA, {
    appointments: [{
      date: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      serviceType: "Cut", provider: "Jo", client: "Dee",
    }],
    hoursAhead: 24,
  });
  assert.equal(r.result.count, 0);
  const list = call(MACROS, "reminderList", ctxA, {});
  assert.equal(list.result.count, 0);
});
