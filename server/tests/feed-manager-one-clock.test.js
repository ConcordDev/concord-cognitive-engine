// The 55 public feeds share one clock (lib/feed-manager.js, the "feed-manager-poll" job). Each used to
// have its own timer, all started together, and none of them ever ran on a small machine.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.CONCORD_FEED_ROBOTS_CHECK = "0";
const fm = await import("../lib/feed-manager.js");
const { ALL_DEFAULT_FEEDS } = await import("../lib/feed-sources.js");
const { __setPublicFetchTestTransport } = await import("../lib/public-fetch.js");
const { _resetFeedCacheForTests, configureFeedCache } = await import("../lib/feed-cache.js");
const { heartbeatGroupOf } = await import("../lib/heartbeat-groups.js");
const { _resetCollectorForTest } = await import("../lib/feed-collector-client.js");

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const calm = { memoryLevel: () => "normal" };
let dtus, asked, answer;
let stories = 1;
const rss = (titles) => `<rss><channel>${titles.map((t) => `<item><title>${t}</title><link>https://www.usgs.gov/news/${encodeURIComponent(t)}</link><description>What happened and why it matters to people nearby: ${t}</description><pubDate>${new Date().toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
const story = (n) => `Water level report number ${n} for the river gauges`;

function begin(feeds = [], db = null) {
  for (const f of fm.listFeeds()) fm.removeFeed(f.id);
  fm.stopFeedManager();
  fm.initFeedManager({ STATE: { dtus }, db });
  for (const f of feeds) fm.registerFeed(f);
  fm.startFeedManager();
}
const river = (o = {}) => ({ id: "river", name: "USGS News", url: "https://www.usgs.gov/feed.xml", type: "rss", domain: "geology", interval: 15 * MIN, ...o });
/** Read whatever is due at `t`. The shared cache is emptied so every read reaches the site. */
async function at(t, o = {}) { _resetFeedCacheForTests(); configureFeedCache({ dir: null, logUpstream: null }); return fm.pollDueFeeds({ now: t, ...calm, ...o }); }

beforeEach(() => {
  dtus = new Map(); asked = []; stories = 1;
  answer = () => new Response(rss([story(stories)]), { headers: { "content-type": "application/rss+xml" } });
  __setPublicFetchTestTransport(async (url) => { asked.push(String(url)); return answer(String(url)); });
});
after(() => { fm.stopFeedManager(); __setPublicFetchTestTransport(null); _resetCollectorForTest(); });

test("all 55 feeds: first reads spread out, a few at a time, none more often than every 10 minutes", async () => {
  begin(ALL_DEFAULT_FEEDS);
  assert.equal(heartbeatGroupOf("feed-manager-poll"), "feeds");
  const t0 = Date.now(), seen = new Map();
  let most = 0;
  for (let m = 0; m <= 60; m++) {
    const { polled } = await at(t0 + m * MIN);
    most = Math.max(most, polled.length);
    for (const id of polled) seen.set(id, [...(seen.get(id) || []), m]);
  }
  assert.ok(most <= 4, `${most} feeds in one go`);
  assert.equal(seen.size, ALL_DEFAULT_FEEDS.length, "every feed was read within the hour");
  for (const [id, times] of seen) {
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 10, `${id} read ${times[i] - times[i - 1]} minutes apart`);
  }
});

test("the same story is saved once, across polls, restarts and its move to the archive", async () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE dtu_store_archive (id TEXT PRIMARY KEY)");
  begin([river()], db);
  const t = Date.now() + 1000;
  await at(t); await at(t + HOUR);
  assert.equal(asked.length, 2);
  assert.equal(dtus.size, 1, JSON.stringify([...dtus.values()].map((d) => d.title)));

  // Older than a week: out of the live store, into the archive. Then the server restarts.
  const [id] = dtus.keys();
  db.prepare("INSERT INTO dtu_store_archive VALUES (?)").run(id);
  dtus = new Map();
  const again = await import(`../lib/feed-manager.js?restart=${Date.now()}`);
  again.initFeedManager({ STATE: { dtus }, db });
  again.registerFeed(river());
  stories = 1; _resetFeedCacheForTests(); configureFeedCache({ dir: null, logUpstream: null });
  again.startFeedManager();
  await again.pollDueFeeds({ now: Date.now() + 1000, ...calm });
  assert.equal(asked.length, 3, "it was read again");
  assert.equal(dtus.size, 0, "and nothing was saved again");
  again.stopFeedManager(); db.close();
});

test("a price is saved once a day, a story whose score moved is not a new story", () => {
  const noon = Date.parse("2027-01-04T12:00:00Z");
  const price = (usd) => ({ title: `bitcoin: $${usd}`, sourceUrl: "https://www.coingecko.com/en/coins/bitcoin", content: `{"usd":${usd}}` });
  const coins = { id: "coins", parser: "coingecko" };
  assert.equal(fm.feedItemId(price(90000), coins, noon), fm.feedItemId(price(90417), coins, noon + 5 * HOUR));
  assert.notEqual(fm.feedItemId(price(90000), coins, noon), fm.feedItemId(price(90000), coins, noon + DAY));
  const hn = { id: "hn", parser: "hackernews" };
  const post = (score) => ({ title: "Show HN: a kite", sourceUrl: "https://example.org/kite", content: `Show HN: a kite\nScore: ${score}` });
  assert.equal(fm.feedItemId(post(10), hn), fm.feedItemId(post(250), hn));
});

test("a feed that keeps failing rests for six hours, then gets another try and recovers", async () => {
  begin([river()]);
  const good = answer; answer = () => new Response("down", { status: 503 });
  let t = Date.now() + 1000;
  for (let i = 0; i < 5; i++) { await at(t); t += 16 * MIN; }
  assert.equal(asked.length, 5);
  assert.equal(fm.listFeeds()[0].enabled, false);
  await at(t); await at(t + 4 * HOUR);
  assert.equal(asked.length, 5, "resting");
  answer = good;
  await at(t + 6 * HOUR);
  assert.equal(asked.length, 6);
  assert.equal(fm.listFeeds()[0].enabled, true);
  assert.equal(fm.listFeeds()[0].autoDisabledAt, undefined);
  assert.equal(dtus.size, 1);
});

test("memory critical, busy, already running, stopped or switched off: nothing is read", async () => {
  begin([river(), river({ id: "off", url: "https://www.usgs.gov/off.xml", enabled: false })]);
  const t = Date.now() + 1000;
  assert.equal((await at(t, { memoryLevel: () => "critical" })).skipped, "memory_critical");
  fm.initFeedManager({ STATE: { dtus }, checkLoad: () => false });
  assert.equal((await at(t)).skipped, "busy");
  fm.initFeedManager({ STATE: { dtus } });
  assert.equal(asked.length, 0);
  const first = fm.pollDueFeeds({ now: t, ...calm });
  assert.equal((await fm.pollDueFeeds({ now: t, ...calm })).skipped, "still_running");
  assert.deepEqual((await first).polled, ["river"], "a feed that is switched off is never due");
  fm.stopFeedManager();
  assert.equal((await at(t + DAY)).skipped, "stopped");
});

test("back after a night off: the stories in between come from the collector's archive", async () => {
  const last = Date.now() - 10 * HOUR;
  dtus.set("feed_old", { id: "feed_old", title: story(0), meta: { via: "feed-manager", feedId: "river", fetchedAt: new Date(last).toISOString() } });
  process.env.CONCORD_FEED_COLLECTOR_URL = "http://127.0.0.1:5095"; process.env.CONCORD_FEED_COLLECTOR_TOKEN = "x".repeat(24);
  let history = 0;
  _resetCollectorForTest({ fetchImpl: async (url, init) => {
    if (!url.endsWith("/history")) throw new Error("page: not this test");
    history++;
    assert.equal(JSON.parse(init.body).after, last);
    return Response.json({ ok: true, copies: [{ at: last + HOUR, text: rss([story(1), story(2)]) }, { at: last + 5 * HOUR, text: rss([story(2), story(3)]) }] });
  } });
  try {
    begin([river({ id: "river" })]);
    stories = 9;
    const t = Date.now() + 1000;
    await at(t);
    const titles = [...dtus.values()].map((d) => d.title).sort();
    assert.deepEqual(titles, [0, 1, 2, 3, 9].map(story));
    await at(t + HOUR);
    assert.equal(history, 1, "asked once per start");
  } finally { delete process.env.CONCORD_FEED_COLLECTOR_URL; delete process.env.CONCORD_FEED_COLLECTOR_TOKEN; }
});
