// FIX-resonance-006 pin — through the real collectLensExport: the resonance
// provider's rows carry the record ids, so the exported pair artifact's id
// (and the CSV id column built from it) is filled instead of blank.
import { test } from "node:test";
import assert from "node:assert/strict";

const pair = {
  id: "pair_test_001",
  a: { domain: "music", title: "Alpha", description: "" },
  b: { domain: "visual", title: "Beta", description: "" },
  resonance: 0.5, classification: "harmonic", sharedInvariants: [], note: "",
  createdAt: "2026-12-01T00:00:00.000Z",
};
const insight = { id: "insight_test_001", title: "Probe insight", layers: { human: "text" }, createdAt: "2026-12-01T00:00:00.000Z" };

globalThis._concordSTATE = {
  resonanceLens: {
    pairs: new Map([["u1", [pair]]]),
    insights: new Map([["u1", [insight]]]),
    alerts: new Map(),
  },
};

const { collectLensExport, _clearLensExportProvidersForTests } = await import("../lib/lens-export.js");
_clearLensExportProvidersForTests();
const registerResonance = (await import("../domains/resonance.js")).default;
registerResonance(() => {});

const runMacro = async () => ({ ok: true, artifacts: [] });
const ctx = { actor: { userId: "u1" } };

test("the exported pair artifact carries the pair id", async () => {
  const out = await collectLensExport({ runMacro, domain: "resonance", ctx });
  assert.equal(out.ok, true);
  const pairRow = out.artifacts.find((a) => a.type === "resonance_pair");
  assert.ok(pairRow, "pair artifact present");
  assert.equal(pairRow.id, "pair_test_001");
});

test("the exported insight artifact carries the insight id", async () => {
  const out = await collectLensExport({ runMacro, domain: "resonance", ctx });
  const insRow = out.artifacts.find((a) => a.type === "resonance_insight");
  assert.ok(insRow, "insight artifact present");
  assert.equal(insRow.id, "insight_test_001");
});
