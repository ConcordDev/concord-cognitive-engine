// tests/classroom-material-url-003.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-classroom-003 (material leg) — material-add stored a Link
// material's URL unvalidated: "not a url" was accepted and announced
// as added (live walk, cohort #72). A link carrying a URL must now
// parse as http(s) or the add refuses in words; other kinds keep
// free-form references, and a link with no URL stays allowed (the
// panel marks the field optional). On the pristine domain the
// invalid-URL cases are accepted — they fail there.
//
// Run: node --test server/tests/classroom-material-url-003.test.js

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerClassroomActions from "../domains/classroom.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`classroom.${name}`);
  if (!fn) throw new Error(`classroom.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerClassroomActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});

const ctx = { actor: { userId: "teacher_1" }, userId: "teacher_1" };

describe("FIX-classroom-003 — material-add validates Link URLs", () => {
  it("refuses a link whose URL does not parse, and stores nothing", () => {
    const r = call("material-add", ctx, { cohortId: 72, title: "Bad link", kind: "link", url: "not a url" });
    assert.equal(r.ok, false);
    assert.match(r.error, /valid http\(s\) URL/);
    assert.equal(call("material-list", ctx, { cohortId: 72 }).result.materials.length, 0);
  });

  it("refuses a non-http(s) scheme on a link", () => {
    const r = call("material-add", ctx, { cohortId: 72, title: "FTP link", kind: "link", url: "ftp://example.com/x" });
    assert.equal(r.ok, false);
    assert.match(r.error, /valid http\(s\) URL/);
  });

  it("accepts a real https link", () => {
    const r = call("material-add", ctx, { cohortId: 72, title: "Good link", kind: "link", url: "https://example.com/page" });
    assert.equal(r.ok, true);
    assert.equal(r.result.material.url, "https://example.com/page");
  });

  it("still allows a link with no URL, and free-form references on other kinds", () => {
    assert.equal(call("material-add", ctx, { cohortId: 72, title: "Bare link", kind: "link" }).ok, true);
    assert.equal(call("material-add", ctx, { cohortId: 72, title: "A note", kind: "note", url: "not a url" }).ok, true);
  });
});
