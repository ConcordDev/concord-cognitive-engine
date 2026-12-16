// FIX-lock-008 — the lock lens export must carry the caller's lock
// history. Before the fix the domain registered no export provider and
// its records live in a structural STATE Map the generic state reader
// skips, so the bulk export reported total 0 ("Nothing to export")
// while the caller had lock-trace events.
//
// Harness: the REAL domain module + the REAL lib/lens-export.js.
// globalThis._concordSTATE.lockLens.traces is seeded with two users'
// events. collectLensExport runs with a stub runMacro (empty artifact
// list, empty DTU list) so every exported row can only have come from
// the provider.
import test from "node:test";
import assert from "node:assert/strict";

import registerLockActions from "../domains/lock.js";
import {
  collectLensExport,
  hasLensExportProvider,
  _clearLensExportProvidersForTests,
} from "../lib/lens-export.js";

const CALLER = "user_caller";
const OTHER = "user_other";

function seedState() {
  const traces = new Map();
  traces.set(CALLER, [
    { id: "lt_a", thread: "worker-1", lock: "mutex-A", action: "acquire", waitMs: 12, holdMs: 40, stack: ["f1"], ts: 1764446400000 },
    { id: "lt_b", thread: "worker-2", lock: "mutex-B", action: "wait", waitMs: 300, holdMs: 0, stack: [], ts: 1764446460000 },
  ]);
  traces.set(OTHER, [
    { id: "lt_x", thread: "worker-9", lock: "mutex-X", action: "release", waitMs: 1, holdMs: 2, stack: [], ts: 1764446400000 },
  ]);
  globalThis._concordSTATE = { lockLens: { traces } };
}

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: true };
};

function setup() {
  _clearLensExportProvidersForTests();
  seedState();
  registerLockActions(() => {});
}

test("the lock domain registers an export provider", () => {
  setup();
  assert.equal(hasLensExportProvider("lock"), true);
});

test("the export carries exactly the caller's lock-trace events", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "lock",
    ctx: { actor: { userId: CALLER } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 2);
  const byId = Object.fromEntries(out.artifacts.map((r) => [r.id, r]));
  assert.equal(byId.lt_a.title, "mutex-A acquire");
  assert.equal(byId.lt_a.data.thread, "worker-1");
  assert.equal(byId.lt_a.data.waitMs, 12);
  assert.equal(byId.lt_b.data.action, "wait");
  assert.equal(byId.lt_x, undefined);
  assert.equal(out.sources.stateRecords, 2);
});

test("an anonymous caller exports no lock events", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "lock",
    ctx: { actor: { userId: "anon" } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
});
