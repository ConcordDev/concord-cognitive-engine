// Chat cites pages, not store search listings, and keeps news-feed links
// for news questions only.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { usableWebSource } from "../lib/chat-agent.js";

describe("chat web sources", () => {
  it("drops store and engine search pages", () => {
    assert.equal(usableWebSource("https://www.amazon.com/s?k=pla+bed+temperature"), false);
    assert.equal(usableWebSource("https://www.ebay.com/sch/i.html?_nkw=pla"), false);
    assert.equal(usableWebSource("https://www.google.com/search?q=pla"), false);
  });
  it("drops news-feed links unless the question is news", () => {
    assert.equal(usableWebSource("https://news.google.com/rss/articles/abc"), false);
    assert.equal(usableWebSource("https://news.google.com/rss/articles/abc", { news: true }), true);
  });
  it("keeps a maker's page and a product page", () => {
    assert.equal(usableWebSource("https://help.prusa3d.com/article/pla_2062"), true);
    assert.equal(usableWebSource("https://www.amazon.com/dp/B07PGY2JP1"), true);
  });
});
