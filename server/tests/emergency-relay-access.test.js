// Who may raise the site-wide emergency, clear one, or change the relay.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./depth/_harness.js";
import { getActiveEmergencies, getEmergencyStatus, _resetEmergencyState } from "../lib/foundation-emergency.js";
import { configureRelay } from "../lib/concord-mesh.js";

let run;
const relayOn = () => configureRelay().enabled;
const as = (userId, role = "member") => ({ actor: { userId, role } });
before(async () => { ({ runMacro: run } = await macroRuntime()); });
beforeEach(() => { _resetEmergencyState(); configureRelay({ enabled: true, maxQueueSize: 1000 }); });
const raise = (ctx, more = {}) => run("foundation", "emergency.alert", { situation: "River over its banks", severity: 10, ...more }, ctx);

test("a member cannot raise a verified emergency", async () => {
  for (const verified of [true, "true", 1]) {
    const r = await raise(as("sam"), { verified });
    assert.equal(r.ok, false);
    assert.match(r.error, /admin/i);
  }
  assert.equal(getActiveEmergencies().length, 0);
});

test("a member's report is kept, unverified, and does not put the whole site in emergency", async () => {
  const r = await raise(as("sam"));
  assert.equal(r.ok, true);
  assert.equal(r.emergency.verified, false);
  assert.equal(r.emergencyMode, false);
  assert.equal(getEmergencyStatus().emergencyMode, false);
  assert.equal(getEmergencyStatus().activeCount, 1);
});

test("an admin raises a verified emergency and the site shows it", async () => {
  const r = await raise(as("ada", "admin"), { verified: true });
  assert.equal(r.emergency.verified, true);
  assert.equal(getEmergencyStatus().emergencyMode, true);
});

test("who raised it is remembered for clearing, and never given out", async () => {
  const r = await raise(as("sam"));
  assert.ok(!JSON.stringify(r).includes("sam"));
  assert.ok(!JSON.stringify(getEmergencyStatus()).includes("sam"));
});

test("only an admin or whoever raised it can clear an emergency", async () => {
  const mine = (await raise(as("sam"))).emergency.id;
  const site = (await raise(as("ada", "admin"), { verified: true })).emergency.id;
  const clear = (id, ctx) => run("foundation", "emergency.resolve", { emergencyId: id }, ctx);
  assert.equal((await clear(mine, as("kim"))).ok, false);
  assert.equal((await clear(site, as("sam"))).ok, false);
  assert.equal(getActiveEmergencies().length, 2);
  assert.equal((await clear(mine, as("sam"))).ok, true);
  assert.equal(getEmergencyStatus().emergencyMode, true, "the admin's emergency still stands");
  assert.equal((await clear(site, as("bo", "owner"))).ok, true);
  assert.equal(getEmergencyStatus().emergencyMode, false);
  assert.equal((await clear("nope", as("sam"))).error, "not_found");
});

test("clearing the admin's emergency ends the site-wide state even if a report is still open", async () => {
  await raise(as("sam"));
  const site = (await raise(as("ada", "admin"))).emergency.id;
  await run("foundation", "emergency.resolve", { emergencyId: site }, as("ada", "admin"));
  assert.equal(getEmergencyStatus().emergencyMode, false);
});

test("someone with no account can neither clear nor claim an emergency", async () => {
  const id = (await raise(as(undefined))).emergency?.id;
  if (id) assert.equal((await run("foundation", "emergency.resolve", { emergencyId: id }, as(undefined))).ok, false);
});

test("only an admin can change the relay", async () => {
  const r = await run("mesh", "relay", { enabled: false }, as("sam"));
  assert.equal(r.ok, false);
  assert.equal(relayOn(), true);
  assert.equal((await run("mesh", "relay", { enabled: false }, as("ada", "admin"))).ok, true);
  assert.equal(relayOn(), false);
});
