// One download for everyone, and nothing personal shared (lib/shared-fetch.js).

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sharedFetch, shareKey, withDirectFetch, SHARED_HOSTS, sharedFetchStats, _resetSharedFetchForTest } from "../lib/shared-fetch.js";

const URL1 = "https://api.fda.gov/drug/label.json?search=aspirin";
let now, calls;
const site = (over = {}) => async (url, init) => {
  calls.push({ url: String(url), init });
  await new Promise((r) => setTimeout(r, 5));
  if (init?.signal?.aborted) throw init.signal.reason;
  return new Response(over.body ?? JSON.stringify({ n: calls.length }), { status: over.status ?? 200, headers: { "content-type": "application/json", ...over.headers } });
};
const n = async (r) => (await (await r).json()).n;

describe("shared fetch", () => {
  beforeEach(() => { now = 1_000_000; calls = []; _resetSharedFetchForTest({ now: () => now }); });

  it("ten at once, then ten more: one request, and everybody gets a whole answer", async () => {
    const go = site();
    const first = await Promise.all(Array.from({ length: 10 }, () => n(sharedFetch(URL1, {}, go))));
    const second = await Promise.all(Array.from({ length: 10 }, () => n(sharedFetch(URL1, { headers: { "User-Agent": "x" } }, go))));
    assert.equal(calls.length, 1);
    assert.deepEqual([...first, ...second], Array(20).fill(1));
    assert.deepEqual([sharedFetchStats().joined, sharedFetchStats().shared, sharedFetchStats().fetched], [9, 10, 1]);
  });

  it("says how old the shared copy is, and fetches again once its time is up", async () => {
    const go = site();
    await sharedFetch(URL1, {}, go);
    now += 60_000;
    assert.equal((await sharedFetch(URL1, {}, go)).headers.get("age"), "60");
    now += SHARED_HOSTS["api.fda.gov"];
    assert.equal(await n(sharedFetch(URL1, {}, go)), 2);
  });

  it("when the site is down after the copy ran out, the caller is told so, not given old data", async () => {
    await sharedFetch(URL1, {}, site());
    now += SHARED_HOSTS["api.fda.gov"] + 1;
    await assert.rejects(sharedFetch(URL1, {}, async () => { throw new Error("down"); }), /down/);
  });

  it("nothing personal is shared", () => {
    for (const init of [
      { headers: { Authorization: "Bearer a" } }, { headers: { cookie: "s=1" } }, { headers: new Headers({ "X-Api-Key": "k" }) },
      { headers: [["x-auth-token", "k"]] }, { headers: { Range: "bytes=0-1" } }, { headers: { "If-None-Match": "x" } },
      { method: "POST", body: "{}" }, { method: "DELETE" }, { method: "HEAD" }, { cache: "no-store" },
    ]) assert.equal(shareKey(URL1, init), null, JSON.stringify(init));
    for (const url of [
      "https://api.stripe.com/v1/charges", "https://www.googleapis.com/calendar/v3/x", "http://127.0.0.1:11434/api/tags", "https://api.openai.com/v1/models",
      "https://evil.example/?u=api.fda.gov", "https://api.fda.gov.evil.example/", "https://user:pw@api.fda.gov/x", "file:///etc/passwd", "nonsense",
    ]) assert.equal(shareKey(url), null, url);
    assert.ok(shareKey(URL1));
    assert.ok(shareKey(new URL(URL1), { method: "get", headers: { Accept: "text/plain" } }));
    assert.equal(shareKey(new Request(URL1)), null, "a Request object may carry anything, so it is left alone");
  });

  it("different questions, formats and redirect rules never share an answer", () => {
    const keys = [shareKey(URL1), shareKey(`${URL1}&limit=2`), shareKey(URL1, { headers: { Accept: "text/xml" } }), shareKey(URL1, { redirect: "manual" })];
    assert.equal(new Set(keys).size, keys.length);
  });

  it("a search one government site takes as a POST is shared by its question", async () => {
    const go = site(), u = "https://api.usaspending.gov/api/v2/search/", ask = (q) => sharedFetch(u, { method: "POST", body: JSON.stringify({ q }) }, go);
    await ask("a"); await ask("a"); await ask("b");
    assert.equal(calls.length, 2);
  });

  it("one person giving up does not cancel it for the others", async () => {
    const ctl = new AbortController(), go = site();
    const quitter = sharedFetch(URL1, { signal: ctl.signal }, go);
    const other = sharedFetch(URL1, {}, go);
    ctl.abort(new Error("closed the tab"));
    await assert.rejects(quitter, /closed the tab/);
    assert.equal(await n(other), 1);
    assert.equal(calls.length, 1);
  });

  it("a site that says slow down is left alone for a while, and its real answer is passed on", async () => {
    const go = site({ status: 429, headers: { "retry-after": "60" } });
    for (let i = 0; i < 5; i++) assert.equal((await sharedFetch(URL1, {}, go)).status, 429);
    assert.equal(calls.length, 1);
    now += 61_000;
    await sharedFetch(URL1, {}, go);
    assert.equal(calls.length, 2);
  });

  it("not found is passed on and not remembered", async () => {
    const go = site({ status: 404 });
    assert.equal((await sharedFetch(URL1, {}, go)).status, 404);
    await sharedFetch(URL1, {}, go);
    assert.equal(calls.length, 2);
  });

  it("the feed cache always gets a fresh download, and shares what it brought back", async () => {
    const go = site();
    await sharedFetch(URL1, {}, go);
    assert.equal(await n(withDirectFetch(() => sharedFetch(URL1, {}, go))), 2);
    assert.equal(await n(sharedFetch(URL1, {}, go)), 2, "everyone else now sees the newer one");
  });

  it("images and other files arrive byte for byte", async () => {
    const bytes = new Uint8Array(1000).map((_, i) => i % 256);
    const go = async () => new Response(bytes, { headers: { "content-type": "image/png" } });
    for (let i = 0; i < 2; i++) {
      const r = await sharedFetch("https://api.artic.edu/x.png", {}, go);
      assert.equal(r.headers.get("content-type"), "image/png");
      assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes);
    }
  });

  it("memory is bounded: the oldest copies go first", async () => {
    const big = "x".repeat(3 * 1024 * 1024);
    for (let i = 0; i < 30; i++) await sharedFetch(`https://en.wikipedia.org/w/${i}`, {}, site({ body: big }));
    const s = sharedFetchStats();
    assert.ok(s.megabytes <= 64, `${s.megabytes} MB`);
    calls = [];
    await sharedFetch("https://en.wikipedia.org/w/29", {}, site({ body: big }));
    assert.equal(calls.length, 0, "newest still there");
    await sharedFetch("https://en.wikipedia.org/w/0", {}, site({ body: big }));
    assert.equal(calls.length, 1, "oldest dropped");
  });
});
