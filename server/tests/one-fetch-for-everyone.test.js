// Every app action that shows public data: ten people clicking at once, then ten more, must cost
// one request per page, not twenty. Runs the real actions against a stand-in internet.
//   cd server && node --test tests/one-fetch-for-everyone.test.js

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installSharedFetch, shareKey, _resetSharedFetchForTest } from "../lib/shared-fetch.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "domains");
const realFetch = globalThis.fetch;
// Stand-in name lookups too, so the result doesn't depend on the machine having internet.
const realLookup = dns.lookup;
dns.lookup = async (_host, opts) => (opts?.all ? [{ address: "93.184.216.34", family: 4 }] : { address: "93.184.216.34", family: 4 });
let hits = new Map();
// Empty but well-formed: an answer an app rejects as broken is rightly asked for again.
const body = JSON.stringify({ events: [], leagues: [{ calendar: [] }], data: [], results: [], items: [], features: [], elements: [], message: "ok", Response: "Success" });
globalThis.fetch = async (u, init) => {
  const k = `${init?.method || "GET"} ${String(u?.url || u)} ${typeof init?.body === "string" ? init.body : ""}`;
  hits.set(k, (hits.get(k) || 0) + 1);
  await new Promise((r) => setTimeout(r, 15));
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
};
installSharedFetch();
after(() => { globalThis.fetch = realFetch; dns.lookup = realLookup; setTimeout(() => process.exit(process.exitCode || 0), 200).unref(); });

const P = { q: "water", query: "water", symbol: "BTC", symbols: ["BTC"], coin: "bitcoin", word: "water", term: "water", name: "water", lat: 40.7, lng: -74, lon: -74, latitude: 40.7, longitude: -74, zip: "10001", state: "NY", station: "8518750", stationId: "8518750", id: "1", owner: "nodejs", repo: "node", limit: 5, date: "2026-12-30", country: "US", drug: "aspirin", vin: "1HGCM82633A004352", make: "honda", model: "civic", year: 2003, city: "Boston", address: "1 Main St", ticker: "AAPL", topic: "water", cve: "CVE-2024-3094", text: "water", days: 1 };
const ctx = { actor: { userId: "u1" }, db: null, state: {}, STATE: {} };
// Reading actions only: the ones that save, send or pay are not public data.
const WRITES = /create|save|delete|update|send|charge|pay|publish|upload|connect|purchase|buy|sync/i;
const quick = (p) => Promise.race([Promise.resolve().then(p).catch(() => null), new Promise((r) => { setTimeout(r, 700); })]);

async function actionsOf(file) {
  const src = fs.readFileSync(path.join(dir, file), "utf8");
  if (!/https:\/\//.test(src) || !/fetch/i.test(src)) return [];
  const found = new Map();
  const m = await import(pathToFileURL(path.join(dir, file)).href).catch(() => null);
  const register = m && (m.default || Object.values(m).find((x) => typeof x === "function" && /register/i.test(x.name)));
  if (typeof register !== "function") return [];
  try { register((d, n, fn) => { if (typeof fn === "function") found.set(`${d}.${n}`, fn); }); } catch { /* needs a live server */ }
  return [...found].filter(([name]) => !WRITES.test(name));
}

test("one request per page, however many people click", async () => {
  const reached = [], repeated = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
    for (const [name, fn] of await actionsOf(file)) {
      hits = new Map();
      _resetSharedFetchForTest();
      const click = () => quick(() => (fn.length >= 3 ? fn(ctx, { data: P, id: "x", meta: {} }, P) : fn(ctx, P)));
      await Promise.all(Array.from({ length: 10 }, click));
      if (!hits.size) continue;
      await Promise.all(Array.from({ length: 10 }, click));
      reached.push(name);
      const worst = [...hits].sort((a, b) => b[1] - a[1])[0];
      if (worst[1] > 1) repeated.push(`${name}: ${worst[1]} requests for ${worst[0].slice(0, 120)}`);
    }
  }
  assert.ok(reached.length >= 140, `only ${reached.length} actions reached the internet, so this test is not testing much`);
  assert.deepEqual(repeated, [], "add the site to SHARED_HOSTS in lib/shared-fetch.js, or read it through lib/feed-cache.js");
});

test("the actions really are covered by the shared layer, not by luck", () => {
  assert.ok(shareKey("https://export.arxiv.org/api/query?search_query=water"));
  assert.equal(shareKey("https://api.stripe.com/v1/prices"), null);
});
