/**
 * FIX-tick-004 — the Tick lens's Export must download the tick
 * stream/statistics, not "Nothing to export yet".
 *
 * The caller's samples live in STATE.tickLens (per-user Maps), where
 * the generic state-bag export looks — but a sample carries no
 * id/title/name, so the bag leg's record test refused every sample
 * and the export came back empty over a live stream (walked live
 * 2026-12-01: 50 ticks processed on screen, JSON and CSV both
 * answered "Nothing to export yet"). Tick now registers the
 * documented export provider: one statistics row over the caller's
 * full recorded history, their alerts, and their most recent
 * samples — scoped to the caller. Pristine control: without the
 * provider the same seeded state exports zero state records.
 * Run: node --test server/tests/tick-export-provider.test.js
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerTickActions from "../domains/tick.js";
import { collectLensExport, hasLensExportProvider } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`tick.${name}`);
  if (!fn) throw new Error(`tick.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => {
  registerTickActions(register);
});

beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const noArtifacts = async () => ({ ok: true, artifacts: [] });

function seedSamples(ctx, n) {
  for (let i = 1; i <= n; i++) {
    call("recordSample", ctx, {
      ticks: i * 10, skippedTotal: i, tickDurationMs: 12,
      uptimeSec: i * 15, heartbeatsOk: true, errorCount: 0,
      heartbeats: [],
    });
  }
}

describe("FIX-tick-004 tick export provider", () => {
  it("tick is registered as a state-backed export domain", () => {
    assert.equal(hasLensExportProvider("tick"), true);
  });

  it("the caller's stream exports: statistics row + sample rows", async () => {
    seedSamples(ctxA, 3);
    const out = await collectLensExport({ runMacro: noArtifacts, domain: "tick", ctx: ctxA });
    assert.equal(out.ok, true);
    assert.equal(out.stateBacked, true);
    const stats = out.artifacts.find((r) => r.type === "tick_statistics");
    assert.ok(stats, "a statistics row rides the export");
    assert.equal(stats.data.samplesRecorded, 3);
    assert.equal(stats.data.sampleRowsIncluded, 3);
    assert.equal(stats.data.lastTicks, 30);
    const samples = out.artifacts.filter((r) => r.type === "tick_sample");
    assert.equal(samples.length, 3);
    assert.equal(samples[2].data.ticks, 30);
  });

  it("another caller exports nothing of the first caller's stream", async () => {
    seedSamples(ctxA, 2);
    const out = await collectLensExport({ runMacro: noArtifacts, domain: "tick", ctx: ctxB });
    assert.equal(out.artifacts.filter((r) => r.type.startsWith("tick_")).length, 0);
  });

  it("a caller with no recorded samples exports no tick rows", async () => {
    const out = await collectLensExport({ runMacro: noArtifacts, domain: "tick", ctx: ctxA });
    assert.equal(out.artifacts.filter((r) => r.type.startsWith("tick_")).length, 0);
  });
});
