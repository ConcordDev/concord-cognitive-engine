// FIX-hypothesis-005 pin — the hypothesis lens must register an
// export provider so the shared Export read carries the caller's
// pre-registered hypotheses. Pristine behaviour: no provider is
// registered, so collectLensExport can only fall back to the generic
// state read, whose rows are titled by record id — the caller's
// hypothesis never appears under its statement. The provider rows
// are titled by the statement and scoped to the caller.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { collectLensExport, hasLensExportProvider, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import registerHypothesisActions from "../domains/hypothesis.js";

const REC_A = { id: "preg_a", statement: "Alpha statement", status: "registered", registeredAt: "2026-12-01T00:00:00.000Z" };
const REC_B = { id: "preg_b", statement: "Someone elses statement", status: "registered", registeredAt: "2026-12-01T00:00:00.000Z" };

function seed() {
  globalThis._concordSTATE = {
    hypothesisLens: {
      datasets: new Map(),
      analyses: new Map(),
      registry: new Map([
        ["user-a", new Map([["preg_a", REC_A]])],
        ["user-b", new Map([["preg_b", REC_B]])],
      ]),
    },
  };
}

const runMacro = async (domain) => {
  if (domain === "lens") return { ok: true, artifacts: [] };
  if (domain === "dtu") return { ok: true, dtus: [] };
  return { ok: true };
};

describe("FIX-hypothesis-005 export provider", () => {
  it("the domain registers a provider and the caller's hypothesis exports under its statement", async () => {
    _clearLensExportProvidersForTests();
    seed();
    registerHypothesisActions(() => {});
    assert.equal(hasLensExportProvider("hypothesis"), true);
    const out = await collectLensExport({
      runMacro, domain: "hypothesis",
      ctx: { userId: "user-a", actor: { userId: "user-a" } }, limit: 100,
    });
    const titled = out.artifacts.filter((r) => r.title === "Alpha statement");
    assert.equal(titled.length, 1, "the caller's hypothesis rides the export under its statement");
    assert.equal(titled[0].data.statement, "Alpha statement");
  });

  it("another user's registrations never ride the caller's export", async () => {
    const out = await collectLensExport({
      runMacro, domain: "hypothesis",
      ctx: { userId: "user-a", actor: { userId: "user-a" } }, limit: 100,
    });
    assert.equal(out.artifacts.some((r) => r.title === "Someone elses statement"), false);
    assert.equal(out.artifacts.some((r) => r.id === "preg_b"), false);
  });
});
