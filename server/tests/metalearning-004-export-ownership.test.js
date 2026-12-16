// ONE BIG TAP re-derivation note: the snapshot-shape (plain object)
// strategies leg was removed - main's shipped FIX-metalearning-004 cure
// reads Map-or-Array stores only, and this pin travels against that cure.
// The plain-object gap is named to the office as a follow-up candidate.
// FIX-metalearning-004 — the metalearning export provider must carry
// the caller's own saved strategies and curricula. Those records live
// in the global server.js meta-learning store (STATE.metaLearning),
// not in the lens's own store, and the provider read only the lens
// store — so the header export omitted them while plans/goals/cards
// exported fine. The records carry per-user ownership (ownerId stamped
// by define_strategy / generateCurriculum), so the fix adds them under
// a strict owner scope: another user's records never ride, and legacy
// records with no recorded owner (ownerId null) stay unexported.
// Drives the real domain module + the real collectLensExport path.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerMetalearningActions from "../domains/metalearning.js";
import { collectLensExport, _clearLensExportProvidersForTests } from "../lib/lens-export.js";

const ME = "user-a";
const OTHER = "user-b";

globalThis._concordSTATE = {
  metalearningLens: {
    plans: new Map([[ME, [{ title: "RW Plan Probe", goal: "g", topics: ["t"], createdAt: "2026-12-01T00:00:00.000Z" }]]]),
  },
  metaLearning: {
    strategies: new Map([
      ["strat_own", { id: "strat_own", name: "RW Own Strategy", domain: "math", ownerId: ME, uses: 3, successes: 2, failures: 1, createdAt: "2026-12-01T00:00:00.000Z" }],
      ["strat_other", { id: "strat_other", name: "RW Other Strategy", domain: "math", ownerId: OTHER, uses: 1, successes: 1, failures: 0, createdAt: "2026-12-01T00:00:00.000Z" }],
      ["strat_legacy", { id: "strat_legacy", name: "RW Legacy Strategy", domain: "math", ownerId: null, uses: 5, successes: 5, failures: 0, createdAt: "2026-01-01T00:00:00.000Z" }],
    ]),
    curriculum: [
      { id: "curr_own", topic: "RW Own Topic", source: "corpus", ownerId: ME, createdAt: "2026-12-01T00:00:00.000Z" },
      { id: "curr_other", topic: "RW Other Topic", source: "corpus", ownerId: OTHER, createdAt: "2026-12-01T00:00:00.000Z" },
      { id: "curr_legacy", topic: "RW Legacy Topic", source: "corpus", ownerId: null, createdAt: "2026-01-01T00:00:00.000Z" },
    ],
  },
};

_clearLensExportProvidersForTests();
registerMetalearningActions(() => {});

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "not_in_harness" };
};
const ctx = { actor: { userId: ME } };

test("the caller's own strategy and curriculum are export rows", async () => {
  const out = await collectLensExport({ runMacro, domain: "metalearning", ctx });
  assert.equal(out.ok, true);
  const strat = out.artifacts.find((r) => r.type === "strategy");
  assert.ok(strat, "expected a strategy row in the export");
  assert.equal(strat.title, "RW Own Strategy");
  const curr = out.artifacts.find((r) => r.type === "curriculum");
  assert.ok(curr, "expected a curriculum row in the export");
  assert.equal(curr.title, "RW Own Topic");
});

test("another user's and ownerless records never ride the export", async () => {
  const out = await collectLensExport({ runMacro, domain: "metalearning", ctx });
  const titles = out.artifacts.map((r) => r.title);
  assert.ok(!titles.includes("RW Other Strategy"));
  assert.ok(!titles.includes("RW Legacy Strategy"));
  assert.ok(!titles.includes("RW Other Topic"));
  assert.ok(!titles.includes("RW Legacy Topic"));
});

test("the lens-store rows still export (regression)", async () => {
  const out = await collectLensExport({ runMacro, domain: "metalearning", ctx });
  assert.ok(out.artifacts.some((r) => r.type === "plan" && r.title === "RW Plan Probe"));
});

test("an absent meta-learning store adds no rows and does not throw", async () => {
  const saved = globalThis._concordSTATE.metaLearning;
  delete globalThis._concordSTATE.metaLearning;
  try {
    const out = await collectLensExport({ runMacro, domain: "metalearning", ctx });
    assert.equal(out.ok, true);
    assert.ok(!out.artifacts.some((r) => r.type === "strategy" || r.type === "curriculum"));
  } finally {
    globalThis._concordSTATE.metaLearning = saved;
  }
});

