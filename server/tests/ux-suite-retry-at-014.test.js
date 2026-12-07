// §6-flagged fixer-authored gate for FIX-ux-suite-014 (B6).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  registerSource, get,
  configureFeedCache, _resetFeedCacheForTests,
} from "../lib/feed-cache.js";

let clock;
const tick = (ms) => { clock += ms; };
beforeEach(() => {
  _resetFeedCacheForTests();
  clock = 1_000_000;
  configureFeedCache({ now: () => clock, log: () => {} });
});

test("stale serve after a rate-limited failure carries retryAt at the backoff deadline", async () => {
  let fail = false;
  registerSource("s", {
    ttlMs: 1000, staleMaxMs: 600_000,
    breaker: { baseMs: 60_000, maxMs: 60_000 },
    fetcher: async () => { if (fail) throw new Error("github_rate_limited"); return { items: [1] }; },
  });
  const first = await get("s", "k");
  assert.equal(first.status, "fresh");
  tick(2000);
  fail = true;
  // The first stale serve fires the refresh in the background (SWR); the
  // refresh fails and opens a 60s breaker at the failure time (1,002,000).
  const firstStale = await get("s", "k");
  assert.equal(firstStale.status, "stale");
  await new Promise((r) => setImmediate(r));
  // A later stale serve inside the open breaker carries the retry time.
  const stale = await get("s", "k");
  assert.equal(stale.status, "stale");
  assert.equal(stale.stale, true);
  assert.equal(stale.retryAt, 1_002_000 + 60_000);
});

test("fresh serve carries no retryAt", async () => {
  registerSource("s", { ttlMs: 1000, fetcher: async () => ({ items: [] }) });
  const r = await get("s", "k");
  assert.equal(r.status, "fresh");
  assert.equal(r.retryAt, undefined);
});
