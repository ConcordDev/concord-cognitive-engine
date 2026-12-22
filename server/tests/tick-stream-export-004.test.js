// tick-004 + TK-F1 remainder (Pair 3 post-deploy re-walk):
//  - tick-004: the lens displayed 50 ticks and 150 modules while
//    both export paths refused with "Nothing to export yet". The
//    tick export provider returned no rows when the caller had no
//    recorded samples, while the lens renders the heartbeat
//    registry's modules regardless. The provider now feeds the
//    registered modules (and the statistics row counts them), so
//    export is enabled whenever the lens has rows.
//  - TK-F1 remainder: TICK MS still read "—" while the other
//    tiles populated. Recorded samples carry a client-supplied
//    duration (default 0); the stream macro now surfaces the
//    latest real duration — the last positive recorded sample,
//    else the heartbeat registry's most recent block timing.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerTickActions from "../domains/tick.js";
import { collectLensExport, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import {
  registerHeartbeat,
  tickAllRegistered,
  _resetHeartbeatRegistry,
} from "../emergent/heartbeat-registry.js";

function buildMacros(register) {
  const map = new Map();
  register((domain, name, fn) => map.set(`${domain}.${name}`, fn));
  return map;
}
function call(map, name, ctx, params) {
  const fn = map.get(`tick.${name}`);
  assert.ok(fn, `tick.${name} registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params || {});
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const runMacro = async (domain, name) => {
  if (domain === "lens" && name === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && name === "list") return { ok: true, dtus: [] };
  return { ok: true };
};
const settle = () => new Promise((r) => setTimeout(r, 100));

let MACROS;
before(async () => {
  _clearLensExportProvidersForTests();
  MACROS = buildMacros(registerTickActions);
  await settle(); // let tick.js's registry import land in its cache
});
beforeEach(() => {
  _resetHeartbeatRegistry();
  globalThis._concordSTATE = {
    tickLens: {
      samples: new Map(), heartbeats: new Map(), alerts: new Map(),
      controls: new Map(), config: new Map(),
    },
    settings: { disabledHeartbeats: [] },
  };
});

async function registerProbeModule() {
  registerHeartbeat("probe-module", {
    frequency: 1,
    handler: async () => { await new Promise((r) => setTimeout(r, 5)); },
  });
  await tickAllRegistered({ state: {}, db: null, tickCount: 1 });
}

test("export carries the registry modules the lens renders, with no recorded samples", async () => {
  await registerProbeModule();
  const out = await collectLensExport({ runMacro, domain: "tick", ctx: ctxA, limit: 1000 });
  assert.equal(out.ok, true);
  const types = out.artifacts.map((r) => r.type);
  assert.ok(types.includes("tick_module"), "module rows ride the export");
  assert.ok(types.includes("tick_statistics"), "statistics row rides the export");
  const stats = out.artifacts.find((r) => r.type === "tick_statistics");
  assert.equal(stats.data.modulesRegistered, 1);
});

test("stream surfaces the latest real tick duration from heartbeat timings", async () => {
  await registerProbeModule();
  const r = call(MACROS, "stream", ctxA, { windowMs: 900000 });
  assert.equal(r.ok, true);
  assert.ok(r.result.latestTickDurationMs > 0, "a real duration, not a dash");
  assert.equal(r.result.tickDurationSource, "heartbeat-timing");
});

test("guard: with no samples, no alerts and no modules, export stays honestly empty", async () => {
  const out = await collectLensExport({ runMacro, domain: "tick", ctx: ctxA, limit: 1000 });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
});

test("guard: stream with no timings anywhere reports a null duration, not a fabricated one", () => {
  const r = call(MACROS, "stream", ctxA, { windowMs: 900000 });
  assert.equal(r.ok, true);
  assert.equal(r.result.latestTickDurationMs, null);
});

test("TK-F1 remainder: latencyHistogram surfaces the governor tick dispatch duration when no module timing exists", async () => {
  // GB-1852 (desk reply 2026-12-08 20:58 ET, CB-1651): P95 still
  // returns sampleCount 0 / "—" on both methods — #3108 added the
  // governor-tick dispatch-duration leg only to the stream macro
  // (TICK MS); latencyHistogram still had only recorded-samples
  // (client duration 0, filtered out) then heartbeat-timing (empty
  // until a module runs after restart). Same live shape as the
  // stream test above: no module timing exists, yet the governor
  // ticks — the dispatch itself is a real measured duration, so the
  // histogram surfaces it as the third leg, source "governor-tick".
  // One real sample, never synthetic: the percentiles all read that
  // measured ms and sampleCount is 1, and the source field says so.
  registerHeartbeat("rare-module", {
    frequency: 5000,
    handler: async () => {},
  });
  await tickAllRegistered({ state: {}, db: null, tickCount: 1 });
  const r = call(MACROS, "latencyHistogram", ctxA, { windowMs: 3600000 });
  assert.equal(r.ok, true);
  assert.ok(r.result.sampleCount > 0, "a real sample, not an empty histogram");
  assert.equal(r.result.source, "governor-tick");
  assert.ok(r.result.percentiles.p95 > 0, "P95 computes from the measured dispatch");
});
test("TK-F1 remainder: stream surfaces the governor tick dispatch duration when no module timing exists", async () => {
  // Live shape (Review 5 re-walk 2026-12-08): recorded samples carry
  // duration 0 and no heartbeat module has run since restart, so the
  // per-module timing pool is empty — yet the governor ticks every
  // 15s. The tick dispatch itself is a real measured duration; the
  // stream surfaces it as the third fallback leg.
  registerHeartbeat("rare-module", {
    frequency: 5000,
    handler: async () => {},
  });
  await tickAllRegistered({ state: {}, db: null, tickCount: 1 });
  const r = call(MACROS, "stream", ctxA, { windowMs: 900000 });
  assert.equal(r.ok, true);
  assert.ok(r.result.latestTickDurationMs > 0, "the tick dispatch duration, not a dash");
  assert.equal(r.result.tickDurationSource, "governor-tick");
});

test("TK-003 follow-up: latencyHistogram with no dispatch anywhere says why it is empty", () => {
  // Live shape (Review 5 re-walk dossier 8701, 2026-12-10 09:12 ET):
  // the governor has not dispatched in this process since restart, so no
  // module timing exists, no dispatch is recorded, and recorded samples
  // carry duration 0 (the client cannot measure governor block time).
  // The histogram returned sampleCount 0 with source "recorded-samples"
  // and no indication of why — a silent empty that three re-walks
  // (B4 2026-12-06, Review 5 2026-12-08, Review 5 2026-12-10) could not
  // distinguish from a stale build or a dead governor. The empty result
  // must name the cause: the registry is reachable but no dispatch has
  // ever been recorded here. The sample itself still needs a live
  // governor dispatch; this pin is the diagnosability half.
  const r = call(MACROS, "latencyHistogram", ctxA, { windowMs: 3600000 });
  assert.equal(r.ok, true);
  assert.equal(r.result.sampleCount, 0);
  assert.equal(r.result.reason, "governor-dispatch-none");
  assert.equal(r.result.registryAvailable, true);
  assert.equal(r.result.source, "none");
});
