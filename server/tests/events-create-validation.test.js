// CB-1451 — FIX-events-009 / FIX-events-011 / FIX-events-006 (server legs).
// Behavioural tests for server/domains/events.js driven through the same
// registerLensAction capture the debate macro tests use.
//
// Before: a 201+ char event name was silently truncated at 200 by
// evClean; a past event date was accepted without a word; a tier whose
// quantity was left blank was stored as quantity 0 and read as sold out
// (0 sold · 0 left). After: over-long names are rejected with a named
// error on create AND update; a past date still creates (past events
// are real — the dashboard classifies them) but the result carries a
// named warning the UI surfaces, never silence; and a blank tier
// quantity — stored as 0, this platform's "no cap set" value (the
// convention the workbench tier cards already carry) — is reported by
// tier-list with remaining null and never soldOut, instead of the
// "0 sold · 0 left" sold-out reading; clearing a tier's quantity in
// tier-update clears the cap instead of capping at tickets sold.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerEventsActions from "../domains/events.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  assert.equal(domain, "events", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}

const ctx = { actor: { userId: "b11-events-test" } };
function call(name, params = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`events.${name} not registered`);
  return fn(ctx, {}, params);
}

before(() => {
  globalThis._concordSTATE = {};
  registerEventsActions(register);
});

const future = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

describe("FIX-events-011 — event name length is enforced, not truncated", () => {
  it("rejects a 201-char name on create and stores nothing", () => {
    const r = call("event-create", { name: "x".repeat(201), type: "social", date: future() });
    assert.equal(r.ok, false);
    assert.match(r.error, /too long \(max 200/);
    const list = call("event-list", {});
    assert.equal(list.result.events.length, 0);
  });

  it("accepts a name of exactly 200 chars", () => {
    const r = call("event-create", { name: "y".repeat(200), type: "social", date: future() });
    assert.equal(r.ok, true);
    assert.equal(r.result.event.name.length, 200);
  });

  it("rejects an over-long rename on update", () => {
    const c = call("event-create", { name: "rename target", type: "social", date: future() });
    const id = c.result.event.id;
    const bad = call("event-update", { id, name: "z".repeat(250) });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /too long \(max 200/);
    const good = call("event-update", { id, name: "renamed fine" });
    assert.equal(good.ok, true);
    assert.equal(good.result.event.name, "renamed fine");
  });
});

describe("FIX-events-009 — a past date is never accepted silently", () => {
  it("creates the event but carries the named warning in the result", () => {
    const r = call("event-create", { name: "past event", type: "conference", date: "2020-01-01" });
    assert.equal(r.ok, true);
    assert.equal(r.result.warning, "event date is in the past");
    assert.equal(r.result.event.date, "2020-01-01");
  });

  it("a future date carries no warning", () => {
    const r = call("event-create", { name: "future event", type: "social", date: future() });
    assert.equal(r.ok, true);
    assert.equal(r.result.warning, undefined);
  });
});

describe("FIX-events-006 — blank tier quantity means no cap set, never sold out", () => {
  it("a blank-quantity tier lists remaining null and soldOut false", () => {
    const c = call("event-create", { name: "tier host", type: "social", date: future() });
    const eventId = c.result.event.id;
    const t = call("tier-create", { eventId, name: "open tier", price: 5 });
    assert.equal(t.ok, true);
    assert.equal(t.result.tier.quantity, 0); // 0 = no cap set, by platform convention
    const list = call("tier-list", { eventId });
    const row = list.result.tiers.find((x) => x.id === t.result.tier.id);
    assert.equal(row.remaining, null);
    assert.equal(row.soldOut, false);
  });

  it("a capped tier reports its real remaining", () => {
    const c = call("event-create", { name: "tier host 2", type: "social", date: future() });
    const eventId = c.result.event.id;
    const real = call("tier-create", { eventId, name: "capped", price: 5, quantity: 50 });
    assert.equal(real.result.tier.quantity, 50);
    const list = call("tier-list", { eventId });
    const row = list.result.tiers.find((x) => x.id === real.result.tier.id);
    assert.equal(row.remaining, 50);
  });

  it("registration against an uncapped tier succeeds and remaining stays null", () => {
    const c = call("event-create", { name: "tier host 3", type: "social", date: future() });
    const eventId = c.result.event.id;
    const t = call("tier-create", { eventId, name: "open", price: 5 });
    const reg = call("register-attendee", {
      eventId, tierId: t.result.tier.id, name: "Test Guest", email: "guest@example.test", quantity: 2,
    });
    assert.equal(reg.ok, true);
    const list = call("tier-list", { eventId });
    const row = list.result.tiers.find((x) => x.id === t.result.tier.id);
    assert.equal(row.sold, 2);
    assert.equal(row.remaining, null);
    assert.equal(row.soldOut, false);
  });

  it("tier-update: clearing the quantity clears the cap (0), even after sales", () => {
    const c = call("event-create", { name: "tier host 4", type: "social", date: future() });
    const eventId = c.result.event.id;
    const t = call("tier-create", { eventId, name: "tier", price: 5, quantity: 40 });
    call("register-attendee", {
      eventId, tierId: t.result.tier.id, name: "Buyer", email: "buyer@example.test", quantity: 2,
    });
    const cleared = call("tier-update", { eventId, tierId: t.result.tier.id, quantity: "" });
    assert.equal(cleared.result.tier.quantity, 0); // not max(sold, 0) = 2
    const recapped = call("tier-update", { eventId, tierId: t.result.tier.id, quantity: 30 });
    assert.equal(recapped.result.tier.quantity, 30);
  });
});
