// Headlines and links from outside feeds must read cleanly and open the right page.
//   cd server && node --test tests/feed-text.test.js

import { test, after } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { plainText, feedLink } from "../lib/news-outlet-policy.js";
import { parseRSS } from "../lib/feed-manager.js";
import { tickRealTimeFeeds, __enableRealtimeTickForTests, __resetRealtimeFeedsForTests } from "../emergent/realtime-feeds.js";

const realFetch = globalThis.fetch;
const realLookup = dns.lookup;
dns.lookup = async (_host, opts) => (opts?.all ? [{ address: "93.184.216.34", family: 4 }] : { address: "93.184.216.34", family: 4 });
after(() => { globalThis.fetch = realFetch; dns.lookup = realLookup; __enableRealtimeTickForTests(false); setTimeout(() => process.exit(process.exitCode || 0), 200).unref(); });

test("no codes or tags are left in the text", () => {
  assert.equal(plainText("Count Down&#8230;IJ&#8217;s list"), "Count Down…IJ’s list");
  assert.equal(plainText("attorneys&amp;#39; fees"), "attorneys' fees");
  assert.equal(plainText("&lt;p&gt;Hi&amp;nbsp;there&lt;/p&gt; &hellip;"), "Hi there …");
  assert.equal(plainText("<![CDATA[A <b>bold</b> & co]]>"), "A bold & co");
  assert.equal(plainText("Rates fell: 3 &lt; 4"), "Rates fell: 3 4");
  assert.doesNotMatch(plainText("<scri<script>pt>x</script> &lt;img src=x onerror=y&gt;"), /[<>]|onerror/);
});

test("links open the page they name, and only web links are kept", () => {
  assert.equal(feedLink("https://tools.cdc.gov/a.asp?m=1&amp;c=2"), "https://tools.cdc.gov/a.asp?m=1&c=2");
  assert.equal(feedLink("<![CDATA[https://example.org/a]]>"), "https://example.org/a");
  assert.equal(feedLink("javascript:alert(1)"), "");
  assert.equal(feedLink("java&#115;cript:alert(1)"), "");
  assert.equal(feedLink(undefined), "");
});

const FEED = `<rdf:RDF><item rdf:about="https://example.gov/1"><title>Output rose&#8217;s pace</title>
<link>https://example.gov/1?a=1&amp;b=2</link><dc:date>2026-12-16T09:15:00-05:00</dc:date><description>&lt;p&gt;Up 1%&lt;/p&gt;</description></item></rdf:RDF>`;

test("the saver reads the same clean text", () => {
  const [item] = parseRSS(FEED, {});
  assert.equal(item.title, "Output rose’s pace");
  assert.equal(item.sourceUrl, "https://example.gov/1?a=1&b=2");
  assert.equal(item.content, "Up 1%");
  assert.equal(item.publishedAt, "2026-12-16T14:15:00.000Z");
});

test("live app feeds read items that carry attributes and a dc:date", async () => {
  __resetRealtimeFeedsForTests();
  __enableRealtimeTickForTests(true);
  const asked = [];
  globalThis.fetch = async (u) => { asked.push(String(u?.url || u)); return new Response(FEED, { status: 200, headers: { "content-type": "application/xml" } }); };
  const got = {};
  await tickRealTimeFeeds({ dtus: new Map() }, 240, (event, payload) => { got[event] = payload; }, null, null);
  for (const app of ["legal", "government", "realestate", "aviation", "insurance", "manufacturing", "logistics", "retail", "fitness", "agriculture", "education"]) {
    const first = got[`${app}:update`]?.articles?.[0];
    assert.ok(first, `${app} showed nothing`);
    assert.equal(first.title, "Output rose’s pace");
    assert.equal(first.link, "https://example.gov/1?a=1&b=2");
    assert.equal(first.pubDate, "2026-12-16T09:15:00-05:00");
  }
  assert.ok(asked.length >= 20, `only ${asked.length} addresses were read`);
  assert.deepEqual(asked.filter((u) => /12345678-1234/.test(u)), [], "a made-up address is still in the list");
});
