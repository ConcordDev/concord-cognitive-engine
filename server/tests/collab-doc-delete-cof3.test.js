// CO-F3 (server half) — a collab document had no delete path
// anywhere (Review 5, Pair 3 Draw 5, 2026-12-03): no macro, no
// control on the list row, in the editor header, or in any tab —
// the battery's probe document stands in the lens to this day for
// want of an exit. docDelete is the missing macro: the owner
// deletes (the document, its presence and its comment threads are
// gone), anyone else is refused by name and the document survives.
//
// On the pre-cure code the macro is not registered and every test
// here fails at the call.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCollabActions from "../domains/collab.js";

const macros = new Map();
function registerLensAction(domain, name, fn) {
  macros.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params) {
  const fn = macros.get(name);
  assert.ok(fn, `${name} registered`);
  return fn(ctx, null, params);
}
const OWNER = { actor: { userId: "u-owner", name: "Owner" } };
const OTHER = { actor: { userId: "u-other", name: "Other" } };

before(() => {
  registerCollabActions(registerLensAction);
  globalThis._concordREALTIME = { io: { to: () => ({ emit: () => {} }) } };
});
beforeEach(() => { globalThis._concordSTATE = {}; });

function createDoc(ctx = OWNER) {
  const created = call("collab.docCreate", ctx, { title: "CO-F3 probe", text: "body" });
  assert.equal(created.ok, true);
  return created.result.id;
}

describe("CO-F3 — documents have a delete path", () => {
  it("the owner deletes; the document is gone from list and state", () => {
    const docId = createDoc();
    const r = call("collab.docDelete", OWNER, { docId });
    assert.equal(r.ok, true);
    assert.equal(r.result.deleted, docId);
    const list = call("collab.docList", OWNER, {});
    assert.equal(list.result.documents.some((d) => d.id === docId), false);
    const st = call("collab.docState", OWNER, { docId });
    assert.equal(st.ok, false);
  });

  it("a non-owner is refused by name and the document survives", () => {
    const docId = createDoc();
    call("collab.setPermission", OWNER, { docId, userId: OTHER.actor.userId, tier: "edit" });
    const r = call("collab.docDelete", OTHER, { docId });
    assert.equal(r.ok, false);
    assert.match(r.error, /only the owner/);
    const st = call("collab.docState", OWNER, { docId });
    assert.equal(st.ok, true);
  });

  it("deleting a missing document refuses honestly", () => {
    const r = call("collab.docDelete", OWNER, { docId: "doc_missing" });
    assert.equal(r.ok, false);
    assert.match(r.error, /not found/);
  });
});
