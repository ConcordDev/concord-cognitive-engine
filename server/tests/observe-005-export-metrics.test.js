// FIX-observe-005 — the observe export provider must carry the
// caller's own telemetry metric series. The metrics store is a Map of
// Maps (userId -> metric name -> points) inside STATE.observeLens, a
// shape the generic state-export gather extracts no rows from, and
// the lens registered no provider — so the export answered total 0
// over a caller holding metrics. Drives the real domain module + the
// real collectLensExport path.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerObserveActions from "../domains/observe.js";
import { collectLensExport, _clearLensExportProvidersForTests } from "../lib/lens-export.js";

const ME = "user-a";
const OTHER = "user-b";

globalThis._concordSTATE = {
  observeLens: {
    metrics: new Map([
      [ME, new Map([
        ["rw_own_metric", [{ ts: 1000, value: 41, tags: {} }, { ts: 2000, value: 42, tags: {} }]],
      ])],
      [OTHER, new Map([
        ["rw_other_metric", [{ ts: 1000, value: 7, tags: {} }]],
      ])],
    ]),
  },
};

_clearLensExportProvidersForTests();
registerObserveActions(() => {});

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "not_in_harness" };
};
const ctx = { actor: { userId: ME } };

test("the caller's own metric series is an export row with its summary", async () => {
  const out = await collectLensExport({ runMacro, domain: "observe", ctx });
  assert.equal(out.ok, true);
  const row = out.artifacts.find((r) => r.type === "metric" && r.title === "rw_own_metric");
  assert.ok(row, "expected the caller's metric in the export");
  assert.equal(row.data?.points ?? row.points, 2);
});

test("another user's metric series never rides the export", async () => {
  const out = await collectLensExport({ runMacro, domain: "observe", ctx });
  assert.ok(!out.artifacts.some((r) => r.title === "rw_other_metric"));
});

test("a caller with no metrics exports no metric rows and does not throw", async () => {
  const out = await collectLensExport({ runMacro, domain: "observe", ctx: { actor: { userId: "user-empty" } } });
  assert.equal(out.ok, true);
  assert.ok(!out.artifacts.some((r) => r.type === "metric"));
});
