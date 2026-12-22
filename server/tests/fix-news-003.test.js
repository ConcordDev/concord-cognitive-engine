// FIX-news-003 pin — a summary is shown on the story detail.
// B4 SPLIT (dossier line 6352, GB-1832): the detail shows the source and one
// date, but no summary, both methods. Repair leg: summary is shown.
// Root cause: the situation pipeline dropped every summary it already held —
// the live feed's Concord summary (h.summary) and the library article's
// summary (a.summary) were used only for place-matching text and never
// reached the Story, and the detail rendered only the library article's
// summary (art.summary), which is null for any live story never kept.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerNewsSituation } from "../domains/news-situation.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

function setup({ headlines, articles }) {
  const callOwn = async (name) => {
    if (name !== "headlines") throw new Error(`unexpected callOwn ${name}`);
    return { ok: true, result: { status: "fresh", reason: null, fetchedAt: iso(60_000), sources: [], headlines } };
  };
  const getNewsState = () => ({ articles: new Map(articles.map((a) => [a.id, a])) });
  registerNewsSituation(register, { getNewsState, categories: ["top"], callOwn });
  return (params = {}) => ACTIONS.get("news.situation")(ctx, { id: null, data: {}, meta: {} }, { hours: 24, categories: ["top"], ...params });
}

const live = (over = {}) => ({
  id: "hl_1", title: "Summit ends in deal", url: "https://example.test/a",
  source: "Probe Outlet A", category: "top", publishedAt: iso(30 * 60_000),
  summary: null, snippet: null, sourceCountry: "France", ...over,
});

describe("FIX-news-003 — summary reaches the story detail", () => {
  it("live story carries the feed's Concord summary", async () => {
    const call = setup({ headlines: [live({ summary: "Leaders agreed a deal after two days of talks." })], articles: [] });
    const r = await call();
    assert.equal(r.ok, true);
    const st = r.result.stories.find((s) => s.id === "hl_1");
    assert.equal(st.summary, "Leaders agreed a deal after two days of talks.");
  });
  it("live story with no summary still carries the feed snippet", async () => {
    const call = setup({ headlines: [live({ snippet: "Markets rose after the announcement." })], articles: [] });
    const r = await call();
    assert.equal(r.ok, true);
    const st = r.result.stories.find((s) => s.id === "hl_1");
    assert.equal(st.summary, null);
    assert.equal(st.snippet, "Markets rose after the announcement.");
  });
  it("library story carries its stored summary", async () => {
    const call = setup({ headlines: [], articles: [{ id: "art_1", title: "Desk probe story", source: "Probe Outlet A", topic: "top", summary: "A probe summary the Desk wrote.", url: "https://example.test/b", publishedAt: iso(30 * 60_000) }] });
    const r = await call();
    assert.equal(r.ok, true);
    const st = r.result.stories.find((s) => s.id === "art_1");
    assert.equal(st.kind, "library");
    assert.equal(st.summary, "A probe summary the Desk wrote.");
  });
  it("no summary and no snippet stays null — nothing is invented", async () => {
    const call = setup({ headlines: [live()], articles: [] });
    const r = await call();
    assert.equal(r.ok, true);
    const st = r.result.stories.find((s) => s.id === "hl_1");
    assert.equal(st.summary, null);
    assert.equal(st.snippet, null);
  });
});
