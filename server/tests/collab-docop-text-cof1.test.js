// CO-F1 (server half) — the collab document editor scrambled typed
// text (Review 5, Pair 3 Draw 5, 2026-12-03): typing
// "PR5CO5 document text" (20 keystrokes) produced
// "PR5CO5docentutxetm" — both spaces gone, letters reordered.
//
// Two mechanisms, one pinned here and one pinned in the frontend
// test (concord-frontend/tests/collab-docop-order-cof1.test.tsx):
//  • Spaces: docOp stored the op text through cbClean, which TRIMS.
//    A space typed as its own keystroke is an insert of " " — stored
//    as "" and silently deleted; the edge spaces of any multi-char
//    insert went with it. Op text is content: it is now length-
//    capped only (cbOpText).
//  • Reordering: the ops are positional, and the client fired one
//    request per keystroke without serializing, so concurrent
//    requests could land out of order and the log replayed them in
//    that order forever. The client now serializes its sends
//    (author order = arrival order); this file pins the contract
//    that in-order positional ops materialize EXACTLY as typed.
//
// On the pre-cure code the space tests fail: the materialized text
// comes back with every space stripped.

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
  return fn(ctx || CTX, null, params);
}
const CTX = { actor: { userId: "u1", name: "Tester" } };

before(() => {
  registerCollabActions(registerLensAction);
  globalThis._concordREALTIME = { io: { to: () => ({ emit: () => {} }) } };
});
beforeEach(() => { globalThis._concordSTATE = {}; });

function createDoc() {
  const created = call("collab.docCreate", CTX, { title: "CO-F1 probe", text: "" });
  assert.equal(created.ok, true);
  return created.result.id;
}
function typeText(docId, text) {
  // One insert op per keystroke, in author order — the exact stream
  // the editor produces for typed input.
  let lamport = 0;
  [...text].forEach((ch, i) => {
    const r = call("collab.docOp", CTX, { docId, type: "insert", pos: i, text: ch, lamport });
    assert.equal(r.ok, true);
    lamport = r.result.lamport;
  });
}
function docText(docId) {
  const st = call("collab.docState", CTX, { docId });
  assert.equal(st.ok, true);
  return st.result.text;
}

describe("CO-F1 — op text is content: spaces survive", () => {
  it("typed text with spaces materializes exactly as typed", () => {
    const docId = createDoc();
    typeText(docId, "PR5CO5 document text");
    assert.equal(docText(docId), "PR5CO5 document text");
  });

  it("a space-only insert is stored, and a paste keeps its edge spaces", () => {
    const docId = createDoc();
    const r = call("collab.docOp", CTX, { docId, type: "insert", pos: 0, text: " ", lamport: 0 });
    assert.equal(r.ok, true);
    assert.equal(r.result.op.text, " ");
    const p = call("collab.docOp", CTX, { docId, type: "insert", pos: 1, text: " indented ", lamport: r.result.lamport });
    assert.equal(p.ok, true);
    assert.equal(docText(docId), "  indented ");
  });
});
