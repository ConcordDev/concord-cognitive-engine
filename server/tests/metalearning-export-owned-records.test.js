// FIX-metalearning-004 pin — the metalearning export provider must
// carry the caller's OWN strategies and saved curricula (records in
// the global meta-learning system stamped with the caller's
// ownerId), while ownerless baseline records and other users'
// records stay excluded. Pristine behaviour: the provider excludes
// strategies and curricula entirely, so a caller whose lens holds
// only those types is told "nothing to export".
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { collectLensExport, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import registerMetalearningActions from "../domains/metalearning.js";

function seed() {
  globalThis._concordSTATE = { metalearningLens: {} };
}

const ML_SYS = {
  strategies: new Map([
    ["st_mine", { id: "st_mine", name: "Mine Strategy", domain: "general", ownerId: "user-a", uses: 2, successes: 1, failures: 1, createdAt: "2026-12-01T00:00:00.000Z" }],
    ["st_theirs", { id: "st_theirs", name: "Theirs Strategy", domain: "general", ownerId: "user-b", uses: 0, successes: 0, failures: 0, createdAt: "2026-12-01T00:00:00.000Z" }],
    ["st_base", { id: "st_base", name: "Baseline Strategy", domain: "general", ownerId: null, uses: 9, successes: 9, failures: 0, createdAt: "2026-01-01T00:00:00.000Z" }],
  ]),
  curriculum: [
    { id: "cu_mine", topic: "My Topic", ownerId: "user-a", steps: [1, 2, 3], createdAt: "2026-12-01T00:00:00.000Z" },
    { id: "cu_base", topic: "Shared Corpus Topic", ownerId: null, steps: [1], createdAt: "2026-01-01T00:00:00.000Z" },
  ],
};

const runMacro = async (domain) => {
  if (domain === "lens") return { ok: true, artifacts: [] };
  if (domain === "dtu") return { ok: true, dtus: [] };
  return { ok: true };
};

describe("FIX-metalearning-004 export of owned strategies and curricula", () => {
  it("the caller's owned strategy and curriculum ride the export; ownerless and other users' records do not", async () => {
    _clearLensExportProvidersForTests();
    seed();
    registerMetalearningActions(() => {});
    const out = await collectLensExport({
      runMacro, domain: "metalearning",
      ctx: { userId: "user-a", actor: { userId: "user-a" }, state: { metaLearning: ML_SYS } },
      limit: 100,
    });
    const titles = out.artifacts.map((r) => r.title);
    assert.ok(titles.includes("Mine Strategy"), "the caller's strategy exports under its name");
    assert.ok(titles.includes("My Topic"), "the caller's curriculum exports under its topic");
    assert.ok(!titles.includes("Theirs Strategy"), "another user's strategy is excluded");
    assert.ok(!titles.includes("Baseline Strategy"), "an ownerless baseline strategy stays excluded");
    assert.ok(!titles.includes("Shared Corpus Topic"), "an ownerless corpus curriculum stays excluded");
  });

  it("an anonymous caller receives no owned records", async () => {
    _clearLensExportProvidersForTests();
    seed();
    registerMetalearningActions(() => {});
    const out = await collectLensExport({
      runMacro, domain: "metalearning",
      ctx: { userId: "anon", actor: { userId: "anon" }, state: { metaLearning: ML_SYS } },
      limit: 100,
    });
    const titles = out.artifacts.map((r) => r.title);
    assert.ok(!titles.includes("Mine Strategy"), "anon gets no strategy rows");
    assert.ok(!titles.includes("My Topic"), "anon gets no curriculum rows");
  });
});
