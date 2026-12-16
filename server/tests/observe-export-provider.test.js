// FIX-observe-005 pin — the observe lens must register an export
// provider so the shared Export read carries the caller's telemetry
// metrics (one row per metric, titled by name). Pristine behaviour:
// no provider is registered and the nested time-series store
// flattens to nothing, so the export answers "nothing to export"
// over live telemetry.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { collectLensExport, hasLensExportProvider, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import registerObserveActions from "../domains/observe.js";

function seed() {
  const aMetrics = new Map();
  aMetrics.set("p9.probe.latency", [{ ts: "2026-12-01T00:00:00.000Z", value: 42.5, tags: {} }]);
  const bMetrics = new Map();
  bMetrics.set("other.metric", [{ ts: "2026-12-01T00:00:00.000Z", value: 1, tags: {} }]);
  const metrics = new Map();
  metrics.set("user-a", aMetrics);
  metrics.set("user-b", bMetrics);
  globalThis._concordSTATE = { observeLens: { metrics } };
}

const runMacro = async (domain) => {
  if (domain === "lens") return { ok: true, artifacts: [] };
  if (domain === "dtu") return { ok: true, dtus: [] };
  return { ok: true };
};

describe("FIX-observe-005 export provider", () => {
  it("the domain registers a provider and the caller's metric exports under its name", async () => {
    _clearLensExportProvidersForTests();
    seed();
    registerObserveActions(() => {});
    assert.equal(hasLensExportProvider("observe"), true);
    const out = await collectLensExport({
      runMacro, domain: "observe",
      ctx: { userId: "user-a", actor: { userId: "user-a" } }, limit: 100,
    });
    const titled = out.artifacts.filter((r) => r.title === "p9.probe.latency");
    assert.equal(titled.length, 1, "the caller's metric rides the export under its name");
    assert.equal(titled[0].data.latestValue, 42.5);
    assert.ok(!out.artifacts.some((r) => r.title === "other.metric"), "another user's metric is excluded");
  });
});
