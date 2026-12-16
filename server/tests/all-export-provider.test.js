// FIX-all-001 pin (ESM) — the Lens Hub (domain "all") must export
// the caller's own hub records: their pins and lens-usage rows.
// Pristine behaviour: no provider is registered for "all" (the only
// hub-adjacent provider sits under "hub"), so collectLensExport
// falls back to the generic state read, which cannot flatten the
// per-user Maps — the export comes back empty.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const { default: registerAllActions } = await import("../domains/all.js");
const lensExport = await import("../lib/lens-export.js");

function seed() {
  const usageA = new Map();
  usageA.set("chat", { count: 3, lastAt: "2026-12-01T10:00:00.000Z", firstAt: "2026-11-30T09:00:00.000Z", seq: 2 });
  const usageB = new Map();
  usageB.set("music", { count: 9, lastAt: "2026-12-01T11:00:00.000Z", firstAt: "2026-11-29T09:00:00.000Z", seq: 5 });
  globalThis._concordSTATE = {
    allLens: {
      pins: new Map([["user-a", ["docs", "chat"]], ["user-b", ["music"]]]),
      usage: new Map([["user-a", usageA], ["user-b", usageB]]),
    },
  };
}

describe("FIX-all-001 lens-hub export provider", () => {
  it("collectLensExport returns the caller's pins and usage rows", async () => {
    seed();
    lensExport._clearLensExportProvidersForTests();
    registerAllActions(() => {});
    const runMacro = async () => ({ ok: true, artifacts: [] });
    const { artifacts } = await lensExport.collectLensExport({
      runMacro, domain: "all", ctx: { userId: "user-a", actor: { userId: "user-a" } }, limit: 500,
    });
    const titles = artifacts.map((a) => a.title);
    assert.ok(titles.includes("docs"), "the caller's pinned lens is exported");
    assert.ok(titles.includes("chat"), "the caller's usage row is exported");
    assert.ok(!titles.includes("music"), "another user's records are never exported");
  });

  it("an anonymous caller exports nothing", async () => {
    seed();
    lensExport._clearLensExportProvidersForTests();
    registerAllActions(() => {});
    const runMacro = async () => ({ ok: true, artifacts: [] });
    const { artifacts } = await lensExport.collectLensExport({
      runMacro, domain: "all", ctx: { userId: "anon" }, limit: 500,
    });
    assert.equal(artifacts.length, 0);
  });
});
