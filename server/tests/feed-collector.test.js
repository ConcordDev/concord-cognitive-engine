// The feed collector (workers/feed-collector.js) and the live server's side of it
// (lib/feed-collector-client.js): one download per page, feeds kept fresh on their own clock,
// an archive with limits, and a server that carries on by itself when the collector is off.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createFeedCollector, openArchive } from "../workers/feed-collector.js";
import { askCollector, collectorAddress, collectorStatus, missedCopies, _resetCollectorForTest } from "../lib/feed-collector-client.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { registerSource, get, configureFeedCache, _resetFeedCacheForTests } from "../lib/feed-cache.js";

const TOKEN = "test-token-that-is-long-enough";
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-collector-"));
const open = [];
let clock = Date.parse("2027-01-04T12:00:00Z");
let downloads = [];
let site = (url) => new Response(`page ${url} #${downloads.length}`, { headers: { "content-type": "text/plain" } });

function collector(o = {}) {
  const c = createFeedCollector({
    token: TOKEN, now: () => clock,
    fetchImpl: async (url, init) => { downloads.push({ url, headers: init.headers, at: clock }); return site(url, init); }, ...o,
  });
  open.push(c);
  return c;
}
let files = 0;
const archiveAt = (o, file = path.join(dir, `a${files++}.db`)) => openArchive(Database, file, o);
async function live(c) {
  const { port } = await c.listen(0);
  process.env.CONCORD_FEED_COLLECTOR_URL = `http://127.0.0.1:${port}`;
  process.env.CONCORD_FEED_COLLECTOR_TOKEN = TOKEN;
  return process.env.CONCORD_FEED_COLLECTOR_URL;
}

beforeEach(async () => {
  for (const c of open.splice(0)) await c.stop();
  delete process.env.CONCORD_FEED_COLLECTOR_URL; delete process.env.CONCORD_FEED_COLLECTOR_TOKEN;
  downloads = [];
  site = (url) => new Response(`page ${url} #${downloads.length}`, { headers: { "content-type": "text/plain" } });
  _resetCollectorForTest(); _resetFeedCacheForTests();
  configureFeedCache({ dir: null, sleep: async () => {}, loadCheck: () => false, logUpstream: null });
});
after(async () => { for (const c of open.splice(0)) await c.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test("many people asking at once is one download, and the copy says how old it is", async () => {
  const c = collector();
  const ask = { url: "https://earthquake.usgs.gov/feed", ttlMs: 5 * MIN };
  const all = await Promise.all(Array.from({ length: 40 }, () => c.page(ask)));
  assert.equal(downloads.length, 1);
  assert.equal(new Set(all.map((p) => p.body.toString())).size, 1);
  clock += 2 * MIN;
  assert.equal((await c.page(ask)).ageMs, 2 * MIN);
  assert.equal(downloads.length, 1);
  clock += 4 * MIN;
  assert.equal((await c.page(ask)).ageMs, 0);
  assert.equal(downloads.length, 2, "too old to use: downloaded again");
});

test("feeds are downloaded again before they get old; an ordinary page is not", async () => {
  const c = collector();
  await c.page({ url: "https://www.noaa.gov/feed", ttlMs: 10 * MIN, feed: true });
  await c.page({ url: "https://en.wikipedia.org/wiki/Bees", ttlMs: 10 * MIN });
  for (let i = 0; i < 60; i++) { clock += MIN; await c.tick(); }
  const feed = downloads.filter((d) => d.url.includes("noaa")).length;
  assert.ok(feed >= 6 && feed <= 8, `about once per 10 minutes, was ${feed} in an hour`);
  assert.equal(downloads.filter((d) => d.url.includes("wikipedia")).length, 1);
  assert.equal(downloads.at(-1).url.includes("noaa"), true);
  const before = downloads.length;
  assert.ok((await c.page({ url: "https://www.noaa.gov/feed", ttlMs: 10 * MIN, feed: true })).ageMs < 10 * MIN);
  assert.equal(downloads.length, before, "a fresh copy was already waiting");
});

test("feeds on the same interval drift apart, and one nobody has asked for in a week stops", async () => {
  const c = collector();
  for (let i = 0; i < 30; i++) await c.page({ url: `https://site${i}.usgs.gov/feed`, ttlMs: HOUR, feed: true });
  downloads = [];
  const perMinute = [];
  for (let i = 0; i < 60; i++) { clock += MIN; const n = downloads.length; await c.tick(); perMinute.push(downloads.length - n); }
  assert.equal(downloads.length, 30);
  assert.ok(Math.max(...perMinute) <= 12, `busiest minute ${Math.max(...perMinute)}`);
  assert.ok(perMinute.filter(Boolean).length >= 4, "spread over several minutes");
  clock += 8 * DAY; downloads = [];
  await c.tick();
  assert.equal(downloads.length, 0);
});

test("unchanged pages aren't downloaded in full, and a site that says slow down is left alone", async () => {
  const c = collector();
  const ask = { url: "https://api.weather.gov/alerts", ttlMs: MIN };
  site = (url, init) => (init.headers["If-None-Match"] === '"v1"' ? new Response(null, { status: 304 }) : new Response("alerts", { headers: { etag: '"v1"' } }));
  await c.page(ask); clock += 2 * MIN;
  const again = await c.page(ask);
  assert.equal(again.body.toString(), "alerts"); assert.equal(again.ageMs, 0);
  assert.equal(c.status().unchanged, 1);

  site = () => new Response("slow down", { status: 429, headers: { "retry-after": "600" } });
  clock += 2 * MIN; downloads = [];
  assert.equal((await c.page(ask)).status, 429);
  clock += 5 * MIN;
  const told = await c.page(ask);
  assert.equal(told.status, 429); assert.equal(told.retryAfter, 300);
  assert.equal(downloads.length, 1, "not asked again before the time it gave");
  site = () => new Response("back"); clock += 6 * MIN;
  assert.equal((await c.page(ask)).body.toString(), "back");
});

test("the archive keeps changed feed copies only, never searches or outlets that don't allow it, within its limits", async () => {
  const archive = archiveAt({ days: 30, maxMb: 1 });
  const c = collector({ archive });
  const feed = { url: "https://www.fda.gov/recalls.xml", ttlMs: MIN, feed: true };
  let text = "one"; site = () => new Response(text);
  await c.page(feed);
  await c.page({ url: "https://openlibrary.org/search.json?q=somebody's+search", ttlMs: MIN });
  await c.page({ url: "https://feeds.bbci.co.uk/news/rss.xml", ttlMs: MIN, feed: true });
  clock += 20 * MIN; await c.page(feed);                  // the same text
  text = "two"; clock += 2 * MIN; await c.page(feed);     // changed
  text = "three"; clock += 2 * MIN; await c.page(feed);   // changed again, too soon to keep
  assert.deepEqual(archive.since(feed.url, 0).map((r) => r.body.toString()), ["one", "two"]);
  assert.equal(archive.size().copies, 2);

  clock += 31 * DAY;
  assert.equal(archive.prune(clock), 2, "past the age limit");
  const noise = () => Buffer.from(Array.from({ length: 300_000 }, () => Math.floor(Math.random() * 256)));
  for (let i = 0; i < 6; i++) archive.add(feed.url, { at: clock + i * HOUR, body: noise(), type: "" });
  archive.prune(clock + 6 * HOUR);
  assert.ok(archive.size().megabytes <= 1, `${archive.size().megabytes} MB`);
  assert.equal(archive.last(feed.url).at, clock + 5 * HOUR, "the oldest go first");
  archive.close();
});

test("after a restart the collector carries on with its feeds and their last copies", async () => {
  const file = path.join(dir, "restart.db");
  const first = collector({ archive: archiveAt({}, file) });
  await first.page({ url: "https://www.cdc.gov/feed.xml", ttlMs: HOUR, feed: true });
  const a2 = archiveAt({}, file), second = collector({ archive: a2 });
  assert.equal(second.status().feeds, 1);
  clock += 10 * MIN; downloads = [];
  assert.equal((await second.page({ url: "https://www.cdc.gov/feed.xml", ttlMs: HOUR, feed: true })).ageMs, 10 * MIN);
  assert.equal(downloads.length, 0);
  a2.close();
});

test("memory stays under its limit, and feeds are the last to go", async () => {
  const c = collector({ memoryMb: 1 });
  site = (url) => new Response(url.includes("feed") ? "feed" : "x".repeat(100_000));
  await c.page({ url: "https://www.epa.gov/feed", ttlMs: HOUR, feed: true });
  for (let i = 0; i < 40; i++) await c.page({ url: `https://openlibrary.org/${i}`, ttlMs: HOUR });
  assert.ok(c.status().megabytes <= 1, `${c.status().megabytes} MB`);
  downloads = [];
  await c.page({ url: "https://www.epa.gov/feed", ttlMs: HOUR, feed: true });
  await c.page({ url: "https://openlibrary.org/39", ttlMs: HOUR });
  assert.equal(downloads.length, 0);
});

test("only our own machines, with the token, get an answer", async () => {
  const c = collector();
  const base = await live(c);
  const body = JSON.stringify({ url: "https://www.nasa.gov/feed", ttlMs: MIN });
  const post = (headers) => fetch(`${base}/page`, { method: "POST", body, headers });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ authorization: "Bearer wrong" })).status, 401);
  assert.equal((await post({ authorization: `Bearer ${TOKEN}`, "x-forwarded-for": "203.0.113.9" })).status, 404, "came through a public proxy");
  assert.equal((await post({ authorization: `Bearer ${TOKEN}` })).status, 200);
  await assert.rejects(async () => collector().listen(0, "0.0.0.0"), /Refusing to listen/);
});

test("the collector won't fetch private addresses", async () => {
  const c = createFeedCollector({ token: TOKEN });
  await assert.rejects(c.page({ url: "http://127.0.0.1:5050/api/health", ttlMs: MIN }), /private|block|not allowed/i);
});

test("the live server only uses a private address, and keeps keys and sign-ins to itself", async () => {
  const env = (url, token = TOKEN) => collectorAddress({ CONCORD_FEED_COLLECTOR_URL: url, CONCORD_FEED_COLLECTOR_TOKEN: token });
  assert.equal(env("http://127.0.0.1:5095").base, "http://127.0.0.1:5095");
  for (const bad of ["https://example.com", "http://192.0.2.1:5095", "nonsense", ""]) assert.equal(env(bad), null, bad);
  assert.equal(env("http://127.0.0.1:5095", "short"), null);

  await live(collector());
  const want = { ttlMs: MIN };
  assert.ok(await askCollector("https://api.nasa.gov/planetary", {}, want));
  assert.equal(await askCollector("https://api.nasa.gov/planetary?api_key=abc", {}, want), null);
  assert.equal(await askCollector("https://api.nasa.gov/planetary", { headers: { Authorization: "Bearer x" } }, want), null);
  assert.equal(await askCollector("https://api.nasa.gov/planetary", { headers: { "X-Api-Key": "x" } }, want), null);
  assert.equal(await askCollector("https://api.nasa.gov/planetary", { method: "POST", body: "{}" }, want), null);
  assert.equal(downloads.length, 1);
});

test("the shared feed cache reads through the collector and stays honest about age", async () => {
  await live(collector());
  registerSource("shared-http", { ttlMs: 10 * MIN, fetcher: async (url, { signal }) => (await fetchPublicUrl(url, { signal })).text() });
  let t = Date.now();
  configureFeedCache({ now: () => t });
  const url = "https://www.weather.gov/rss_page";
  const first = await get("shared-http", url);
  assert.match(first.data, /page https:\/\/www\.weather\.gov/);
  assert.equal(downloads.length, 1);
  clock += 4 * MIN; t += 4 * MIN;
  const other = await get("shared-http", url, { force: true }); // as a second server process would
  assert.equal(downloads.length, 1, "the collector already had it");
  assert.equal(Math.round((t - other.fetchedAt) / MIN), 4, "shown as four minutes old, not new");
});

test("collector off: straight to the site, and it isn't waited for every time", async () => {
  process.env.CONCORD_FEED_COLLECTOR_URL = "http://127.0.0.1:9"; process.env.CONCORD_FEED_COLLECTOR_TOKEN = TOKEN;
  let asked = 0;
  _resetCollectorForTest({ fetchImpl: async () => { asked++; throw new Error("ECONNREFUSED"); } });
  for (let i = 0; i < 10; i++) assert.equal(await askCollector(`https://www.nasa.gov/${i}`, {}, { ttlMs: MIN }), null);
  assert.equal(asked, 3, "three misses, then left alone for a minute");
  assert.equal(collectorStatus().resting, true);
  assert.deepEqual(await missedCopies("https://www.nasa.gov/", 0), []);
});

test("anything else answering at that address, or sending us elsewhere, counts as no collector", async () => {
  const http = await import("node:http");
  let sendTo = null;
  const stranger = http.createServer((_q, r) => { if (sendTo) r.writeHead(302, { location: sendTo }); r.end("hello"); });
  await new Promise((r) => { stranger.listen(0, "127.0.0.1", r); });
  try {
    process.env.CONCORD_FEED_COLLECTOR_URL = `http://127.0.0.1:${stranger.address().port}`; process.env.CONCORD_FEED_COLLECTOR_TOKEN = TOKEN;
    assert.equal(await askCollector("https://www.nasa.gov/a", {}, { ttlMs: MIN }), null);
    assert.match(collectorStatus().lastError, /wasn't the collector/);
    sendTo = "http://127.0.0.1:5050/api/health";
    assert.equal(await askCollector("https://www.nasa.gov/b", {}, { ttlMs: MIN }), null);
    assert.match(collectorStatus().lastError, /refused/);
  } finally { stranger.close(); }
});
