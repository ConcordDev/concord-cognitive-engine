// News and the live feeds stopped with the heartbeat: a memory pause had been saved as "off",
// so nothing ever fetched them and News said "warming" for days (lib/feeds-clock.js).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";
import { _pauseBackgroundWork, clearMemoryPause } from "../lib/memory-pressure.js";
import { feedsClockTick } from "../lib/feeds-clock.js";

process.env.CONCORD_DISABLE_HEARTBEAT = "true";
process.env.CONCORD_NO_LISTEN = "true";
const { __TEST__ } = await import("../server.js");
registerServerCleanExit(() => __TEST__);
const { STATE, _feedsClock: clock, dispatchLensRun } = __TEST__;
const news = await import("../lib/news-sources.js");
const { configureFeedCache, _resetFeedCacheForTests } = await import("../lib/feed-cache.js");
const keepSettings = STATE.settings;

let calls = [];
const rss = (host) => `<?xml version="1.0"?><rss version="2.0"><channel><title>${host}</title>
<item><title>Harbor bridge reopens after storm, ${host}</title><link>https://${host}/story-1</link>
<pubDate>${new Date(Date.now() - 600_000).toUTCString()}</pubDate></item></channel></rss>`;

beforeEach(() => {
  delete STATE._memoryPausedFeatures;
  STATE.settings = { ...keepSettings, heartbeatEnabled: true };
  delete STATE.settings.heartbeatSwitchedAt;
  calls = [];
  _resetFeedCacheForTests();
  configureFeedCache({ dir: null, sleep: async () => {}, loadCheck: () => false });
  news.__setNewsSourcesTestHooks({
    robots: async () => true,
    fetchImpl: async (url) => {
      calls.push(String(url));
      const body = rss(new URL(String(url)).hostname);
      return { ok: true, status: 200, headers: new Headers({ "content-type": "application/rss+xml" }), text: async () => body, json: async () => [] };
    },
  });
  news.__configureNewsSourcesForTests({ perMin: 1000 });
});
after(() => { STATE.settings = keepSettings; news.__setNewsSourcesTestHooks({}); _resetFeedCacheForTests(); });

const settle = async (done) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => { setTimeout(r, 10); }); };

test("an off that nobody is on record for: the clock fetches news and the News screen shows it", async () => {
  STATE.settings.heartbeatEnabled = false;
  assert.deepEqual(clock(), { ran: true, reason: "unexplained" });
  await settle(() => calls.length >= 4);
  assert.ok(calls.length >= 4, `fetched ${calls.length} feeds`);
  const first = (await news.getNewsRssPool("science")).items.concat((await news.getNewsRssPool("top")).items);
  assert.ok(first.length > 0, "stories are cached");
  const r = await dispatchLensRun("news", "situation", { hours: 24, categories: ["top", "science"] }, { userId: "reader" });
  const out = r?.result?.result || r?.result || r;
  assert.ok(out?.stories?.length > 0, JSON.stringify(r).slice(0, 300));
  assert.equal(out.feed.status, "fresh");
  assert.equal(STATE.settings.heartbeatEnabled, false, "the heartbeat itself is left as it was");
});

/** Wait for a started run to finish, so its fetches are not counted against the next test. */
const quiet = async () => {
  for (let still = 0, seen = calls.length; still < 20; still = calls.length === seen ? still + 1 : 0, seen = calls.length) {
    await new Promise((r) => { setTimeout(r, 10); });
  }
};

test("paused for memory: the clock runs them", async () => {
  _pauseBackgroundWork(STATE);
  assert.deepEqual(clock(), { ran: true, reason: "memory_pause" });
  await settle(() => calls.length > 0);
  await quiet();
});

test("heartbeat on: the clock leaves the work to it", async () => {
  assert.deepEqual(clock(), { ran: false, reason: "heartbeat_runs_it" });
  assert.equal(calls.length, 0);
});

test("switched off by a person: nothing runs", () => {
  STATE.settings.heartbeatEnabled = false;
  clearMemoryPause(STATE, ["heartbeatEnabled"]);
  assert.deepEqual(clock(), { ran: false, reason: "switched_off" });
  assert.equal(calls.length, 0);
});

test("memory critical: waits", () => {
  let ran = 0;
  const off = { settings: { heartbeatEnabled: false } };
  assert.equal(feedsClockTick({ STATE: off, run: () => ran++, memoryLevel: () => "critical" }).reason, "memory_critical");
  assert.equal(ran, 0);
});
