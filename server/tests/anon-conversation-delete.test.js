// FIX-anon-003 (b) — deleteConversation: a caller can remove a
// conversation from their own list; other members keep theirs; the
// record is dropped when the last member removes it; non-members and
// unknown ids are refused as "conversation not found".

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAnonActions from "../domains/anon.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`anon.${name}`);
  if (!fn) throw new Error(`anon.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerAnonActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  delete process.env.CONCORD_ANON_CLIENT_E2E;
});

const ctxA = { actor: { userId: "anon_del_a" }, userId: "anon_del_a" };
const ctxB = { actor: { userId: "anon_del_b" }, userId: "anon_del_b" };
const ctxC = { actor: { userId: "anon_del_c" }, userId: "anon_del_c" };

function startDm() {
  const idB = call("identity", ctxB).result;
  const started = call("startConversation", ctxA, { peerAnonId: idB.anonId });
  assert.equal(started.ok, true);
  return started.result.conversationId;
}
const listIds = (ctx) => call("listConversations", ctx).result.conversations.map((c) => c.conversationId);

describe("anon — deleteConversation (FIX-anon-003)", () => {
  it("removes the conversation from the caller's list only", () => {
    const cid = startDm();
    assert.deepEqual(listIds(ctxA), [cid]);
    assert.deepEqual(listIds(ctxB), [cid]);
    const r = call("deleteConversation", ctxA, { conversationId: cid });
    assert.equal(r.ok, true);
    assert.equal(r.result.recordRemoved, false); // B still holds it
    assert.deepEqual(listIds(ctxA), []);
    assert.deepEqual(listIds(ctxB), [cid]); // peer's view untouched
  });

  it("drops the record when the last member removes it", () => {
    const cid = startDm();
    call("deleteConversation", ctxA, { conversationId: cid });
    const r = call("deleteConversation", ctxB, { conversationId: cid });
    assert.equal(r.ok, true);
    assert.equal(r.result.recordRemoved, true);
    assert.deepEqual(listIds(ctxB), []);
  });

  it("refuses a non-member and an unknown id identically", () => {
    const cid = startDm();
    const stranger = call("deleteConversation", ctxC, { conversationId: cid });
    assert.equal(stranger.ok, false);
    assert.equal(stranger.error, "conversation not found");
    const unknown = call("deleteConversation", ctxA, { conversationId: "dm_missing" });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error, "conversation not found");
    assert.deepEqual(listIds(ctxA), [cid]); // nothing changed
  });

  it("a second delete by the same caller is refused, not silent", () => {
    const cid = startDm();
    assert.equal(call("deleteConversation", ctxA, { conversationId: cid }).ok, true);
    const again = call("deleteConversation", ctxA, { conversationId: cid });
    assert.equal(again.ok, false);
    assert.equal(again.error, "conversation not found");
  });
});
