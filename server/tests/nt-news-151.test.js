// NT-news-151 pin: the news lens-wide export must include the caller's own
// stories. Articles live in STATE.newsLens.articles, a Map keyed by ARTICLE
// id (a shared directory), so collectLensExport's per-user-bucket state
// read found nothing and the export downloaded nothing while the library
// held stories. The domain now registers an export provider (the
// lib/lens-export.js adoption path, as calendar does), scoped to the
// caller: only articles the caller contributed ride their personal export.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { collectLensExport, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import registerNewsActions from "../domains/news.js";

const CALLER = "nt151-caller";
function seedState() {
  const articles = new Map();
  articles.set("art_mine", { id: "art_mine", title: "My contributed story", source: "Wire", topic: "general", summary: "s", url: "https://example.com/a", publishedAt: "2026-12-01T00:00:00.000Z", addedBy: CALLER, createdAt: "2026-12-01T00:00:00.000Z" });
  articles.set("art_theirs", { id: "art_theirs", title: "Someone else's story", source: "Wire", topic: "general", summary: "s", url: "https://example.com/b", publishedAt: "2026-12-01T00:00:00.000Z", addedBy: "another-user", createdAt: "2026-12-01T00:00:00.000Z" });
  globalThis._concordSTATE = {
    newsLens: {
      articles,
      followedChannels: new Map(), followedTopics: new Map(), saved: new Map(),
      readState: new Map(), reactions: new Map(), interestWeights: new Map(),
    },
  };
}
const runMacro = async (domain, name) => {
  if (domain === "lens" && name === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && name === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "unexpected" };
};
const ctx = { actor: { userId: CALLER } };

describe("NT-news-151: news export carries the caller's own stories", () => {
  test("collectLensExport returns the caller's contributed article, and only theirs", async () => {
    _clearLensExportProvidersForTests();
    seedState();
    registerNewsActions(() => {});
    const r = await collectLensExport({ runMacro, domain: "news", ctx, limit: 100 });
    assert.equal(r.ok, true, JSON.stringify(r));
    const ids = r.artifacts.map((a) => a.id);
    assert.ok(ids.includes("art_mine"), `the caller's story must ride the export, got ${JSON.stringify(ids)}`);
    assert.ok(!ids.includes("art_theirs"), "another contributor's story must not ride a personal export");
    assert.ok(r.sources.stateRecords >= 1, "the article must arrive via the state/provider leg");
    const row = r.artifacts.find((a) => a.id === "art_mine");
    assert.equal(row.title, "My contributed story");
  });

  test("an anonymous caller exports no articles", async () => {
    const r = await collectLensExport({ runMacro, domain: "news", ctx: { actor: { userId: "anon" } }, limit: 100 });
    assert.equal(r.ok, true);
    assert.ok(!r.artifacts.some((a) => a.id === "art_mine" || a.id === "art_theirs"));
  });
});
