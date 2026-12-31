// FIX-astronomy-008 — observing sessions must be editable in place.
// Before the fix the domain registered session-create / session-list /
// session-delete / session-detail but no session-update, so a mistyped
// date or location meant delete-and-recreate.
//
// Harness: the REAL domain module over a stub _concordSTATE
// (weather-feed-sources stubbed — the session actions never call it;
// it only backs the NASA/ISS data actions). Actions are captured from
// the register function and driven directly.
import test from "node:test";
import assert from "node:assert/strict";

import registerAstronomyActions from "../domains/astronomy.js";

const CALLER = { actor: { userId: "user_caller" } };
const OTHER = { actor: { userId: "user_other" } };

function setup() {
  globalThis._concordSTATE = {};
  const actions = new Map();
  registerAstronomyActions((domain, name, fn) => actions.set(name, fn));
  return actions;
}

function createSession(actions, ctx = CALLER) {
  const r = actions.get("session-create")(ctx, null, {
    date: "2026-12-05", location: "Dark Site", bortle: 5,
    seeing: "average", transparency: "good", notes: "first",
  });
  assert.equal(r.ok, true);
  return r.result.session;
}

test("session-update is registered", () => {
  const actions = setup();
  assert.equal(typeof actions.get("session-update"), "function");
});

test("edits land and read back through session-list", () => {
  const actions = setup();
  const ses = createSession(actions);
  const r = actions.get("session-update")(CALLER, null, {
    id: ses.id, date: "2026-12-06", location: "Hilltop",
    bortle: 3, seeing: "excellent", notes: "revised",
  });
  assert.equal(r.ok, true);
  assert.equal(r.result.session.date, "2026-12-06");
  assert.equal(r.result.session.location, "Hilltop");
  assert.equal(r.result.session.bortle, 3);
  assert.equal(r.result.session.seeing, "excellent");
  assert.equal(r.result.session.notes, "revised");
  assert.equal(r.result.session.transparency, "good"); // untouched field kept
  assert.ok(r.result.session.updatedAt);
  const list = actions.get("session-list")(CALLER, null, {});
  assert.equal(list.result.sessions[0].location, "Hilltop");
});

test("an unknown id and another user's session are both 'session not found'", () => {
  const actions = setup();
  const ses = createSession(actions);
  const missing = actions.get("session-update")(CALLER, null, { id: "ses_nope", location: "X" });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /session not found/);
  const foreign = actions.get("session-update")(OTHER, null, { id: ses.id, location: "Hijack" });
  assert.equal(foreign.ok, false);
  assert.match(foreign.error, /session not found/);
  const list = actions.get("session-list")(CALLER, null, {});
  assert.equal(list.result.sessions[0].location, "Dark Site");
});

test("an invalid seeing refuses and leaves the stored value intact", () => {
  const actions = setup();
  const ses = createSession(actions);
  const r = actions.get("session-update")(CALLER, null, { id: ses.id, seeing: "superb" });
  assert.equal(r.ok, false);
  assert.equal(r.error, "invalid_input");
  assert.match(r.message, /Seeing must be one of/);
  const list = actions.get("session-list")(CALLER, null, {});
  assert.equal(list.result.sessions[0].seeing, "average");
});

test("a provided-but-empty date refuses; bortle out of range refuses (lens 19 strict, no clamp)", () => {
  const actions = setup();
  const ses = createSession(actions);
  const bad = actions.get("session-update")(CALLER, null, { id: ses.id, date: "" });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "invalid_input");
  assert.match(bad.message, /Session date is required/);
  const clamped = actions.get("session-update")(CALLER, null, { id: ses.id, bortle: 42 });
  assert.equal(clamped.ok, false);
  assert.equal(clamped.error, "invalid_input");
  assert.match(clamped.message, /Bortle class must be between 1 and 9/);
});
