// lock-hold-timeline.test.js
// Pair 2 Batch 1 — Lock F6 (Timeline half).
//
// The recorder's manual-entry form records ONE acquire event carrying
// an explicit holdMs and no release. holdTimeline priced spans only
// by acquire->release pairing, so the unpaired acquire stayed "open"
// and collapsed to 0 ms at end-of-window — while blameAttribution
// priced the same event at its recorded 250 ms. One event, two
// prices. holdTimeline now prices an unpaired acquire that carries a
// holdMs by that hold (closed, measured), and an unpaired acquire
// with no recorded hold stays genuinely open, as before.
//
// Run: node --test server/tests/lock-hold-timeline.test.js

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLockActions from "../domains/lock.js";

const actions = new Map();
registerLockActions((domain, action, fn) => actions.set(`${domain}:${action}`, fn));
const record = actions.get("lock:recordLockEvent");
const timeline = actions.get("lock:holdTimeline");
const blame = actions.get("lock:blameAttribution");
const as = (u) => ({ actor: { userId: u }, userId: u });

beforeEach(() => { globalThis._concordSTATE = {}; });

function seed(ctx, t0) {
  // A paired hold: acquire at t0 (holdMs 120), release at t0+120.
  record(ctx, {}, { thread: "worker-1", lock: "accounts", action: "acquire", holdMs: 120, ts: t0, stack: ["transfer()"] });
  record(ctx, {}, { thread: "worker-1", lock: "accounts", action: "release", ts: t0 + 120, stack: ["transfer()"] });
  // The manual-entry event: ONE acquire, holdMs 250, no release,
  // timestamped far later (the cross-date case from the walk).
  record(ctx, {}, { thread: "worker-1", lock: "pr2lock", action: "acquire", holdMs: 250, ts: t0 + 100000, stack: ["pr2lock.test"] });
}

describe("F6 — one event, one price in Timeline and Blame", () => {
  it("the manual 250 ms hold reads 250 ms in the Timeline", () => {
    const ctx = as("u-f6");
    seed(ctx, 1000);
    const out = timeline(ctx, {}, {});
    assert.equal(out.ok, true);
    const manual = out.result.spans.find((s) => s.lock === "pr2lock");
    assert.ok(manual, "manual span exists");
    assert.equal(manual.durationMs, 250);
    assert.equal(manual.closed, true);
  });

  it("Total Held includes the manual hold, and Blame agrees at 250", () => {
    const ctx = as("u-f6");
    seed(ctx, 1000);
    const tl = timeline(ctx, {}, {}).result;
    assert.equal(tl.totalHeldMs, 120 + 250);
    const sites = blame(ctx, {}, {}).result.sites;
    const mine = sites.find((s) => s.site === "pr2lock.test");
    assert.equal(mine.totalHoldMs, 250);
  });

  it("paired spans keep their pairing-derived duration", () => {
    const ctx = as("u-f6");
    seed(ctx, 1000);
    const out = timeline(ctx, {}, {});
    const paired = out.result.spans.find((s) => s.lock === "accounts");
    assert.equal(paired.durationMs, 120);
    assert.equal(paired.closed, true);
  });

  it("an unpaired acquire with NO recorded hold stays open to end-of-window", () => {
    const ctx = as("u-f6-open");
    record(ctx, {}, { thread: "worker-9", lock: "openlock", action: "acquire", ts: 5000, stack: [] });
    record(ctx, {}, { thread: "worker-9", lock: "other", action: "wait", waitMs: 10, ts: 6000, stack: [] });
    const out = timeline(ctx, {}, {});
    const open = out.result.spans.find((s) => s.lock === "openlock");
    assert.equal(open.closed, false);
    assert.equal(open.durationMs, 1000); // 6000 - 5000, still-held semantics
  });
});
