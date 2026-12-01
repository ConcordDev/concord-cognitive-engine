// lock-event-update.test.js
// CB-1451 FIX-lock-004 (edit leg) — recorded lock events can be edited
// in place via updateLockEvent: fields change, id/ts are preserved,
// validation mirrors recordLockEvent, and the per-user store means
// another user's event id is not found.
// Run: node --test server/tests/lock-event-update.test.js

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLockActions from "../domains/lock.js";

const actions = new Map();
registerLockActions((domain, action, fn) => actions.set(`${domain}:${action}`, fn));
const rec = actions.get("lock:recordLockEvent");
const upd = actions.get("lock:updateLockEvent");
const as = (u) => ({ actor: { userId: u }, userId: u });

beforeEach(() => { globalThis._concordSTATE = {}; });

describe("lock-004 — updateLockEvent edits a recorded event in place", () => {
  it("updates fields and preserves id + ts", () => {
    const ctx = as("u1");
    const r = rec(ctx, null, { thread: "worker-1", lock: "accounts", action: "acquire", holdMs: 50, ts: 4242, stack: ["transfer()"] });
    assert.equal(r.ok, true);
    const id = r.result.recorded.id;
    const u = upd(ctx, null, { id, thread: "worker-9", lock: "cache", action: "wait", waitMs: 30, holdMs: 0, stack: ["readPath()"] });
    assert.equal(u.ok, true);
    assert.equal(u.result.updated.id, id);
    assert.equal(u.result.updated.ts, 4242);
    assert.equal(u.result.updated.thread, "worker-9");
    assert.equal(u.result.updated.lock, "cache");
    assert.equal(u.result.updated.action, "wait");
    assert.equal(u.result.updated.waitMs, 30);
    assert.deepEqual(u.result.updated.stack, ["readPath()"]);
  });

  it("another user's event id is not found", () => {
    const r = rec(as("u1"), null, { thread: "w", lock: "l", action: "acquire" });
    const u = upd(as("u2"), null, { id: r.result.recorded.id, thread: "x", lock: "y", action: "wait" });
    assert.equal(u.ok, false);
    assert.match(u.error, /not found in your trace/);
  });

  it("refuses a bad action and a negative duration like recordLockEvent", () => {
    const ctx = as("u1");
    const r = rec(ctx, null, { thread: "w", lock: "l", action: "acquire" });
    const id = r.result.recorded.id;
    assert.equal(upd(ctx, null, { id, thread: "w", lock: "l", action: "spin" }).ok, false);
    assert.equal(upd(ctx, null, { id, thread: "w", lock: "l", action: "wait", holdMs: -5 }).ok, false);
  });

  it("a missing id names itself", () => {
    const u = upd(as("u1"), null, { thread: "w", lock: "l", action: "wait" });
    assert.equal(u.ok, false);
    assert.match(u.error, /event id required/);
  });
});
