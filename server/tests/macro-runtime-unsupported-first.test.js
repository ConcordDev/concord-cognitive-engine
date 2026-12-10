// A heavy macro the worker runtime does not implement must be handed back to
// the main thread (worker_unsupported_macro) even before the worker has its
// first state snapshot. It used to fail with worker_no_snapshot instead, which
// the dispatcher in server.js does not fall back on, so the HTTP call 500'd.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runMacroIsolated, syncSnapshot } from "../workers/macro-runtime.js";

describe("macro-runtime before the first snapshot", () => {
  it("hands unsupported macros back to the main thread", async () => {
    for (const [d, n] of [["emergent", "reproduce"], ["emergent", "deactivate"], ["hypothesis", "generate"]]) {
      await assert.rejects(runMacroIsolated(d, n, {}, {}), /^Error: worker_unsupported_macro: /, `${d}.${n}`);
    }
  });

  it("still reports a missing snapshot for a macro it does implement", async () => {
    await assert.rejects(runMacroIsolated("dtu", "cluster", {}, {}), /worker_no_snapshot/);
  });

  it("after a sync, implemented macros run and unsupported ones are still handed back", async () => {
    syncSnapshot({ dtus: [], shadowDtus: [] });
    const r = await runMacroIsolated("search", "query", { query: "" }, {});
    assert.equal(r.ok, true);
    await assert.rejects(runMacroIsolated("emergent", "reproduce", {}, {}), /worker_unsupported_macro/);
  });
});
