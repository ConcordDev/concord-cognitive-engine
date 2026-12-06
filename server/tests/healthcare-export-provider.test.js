// NT-healthcare-export: the healthcare lens export must include the
// caller's own patients. Patients live in STATE.healthLens per-user
// buckets, which the generic export state leg cannot see; healthcare.js
// therefore registers a lens export provider.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";

const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
const registerHealthcareActions = (await import("../domains/healthcare.js")).default;

const listMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [], total: 0 };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "unexpected_macro" };
};

describe("healthcare export provider (NT-healthcare-export)", () => {
  before(() => {
    registerHealthcareActions(() => {});
    globalThis._concordSTATE = {
      healthLens: {
        patients: new Map([
          ["user-a", [
            { id: "pat-1", mrn: "MRN-000001", firstName: "Ada", lastName: "Lovelace", createdAt: "2026-11-01T00:00:00Z" },
            { id: "pat-2", mrn: "MRN-000002", firstName: "Alan", lastName: "Turing", createdAt: "2026-11-02T00:00:00Z" },
          ]],
          ["user-b", [
            { id: "pat-9", mrn: "MRN-000009", firstName: "Grace", lastName: "Hopper", createdAt: "2026-11-03T00:00:00Z" },
          ]],
        ]),
      },
    };
  });

  it("registers a provider for the healthcare domain", () => {
    assert.equal(hasLensExportProvider("healthcare"), true);
  });

  it("exports the caller's patients and no one else's", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "healthcare",
      ctx: { actor: { userId: "user-a" } },
    });
    assert.equal(out.ok, true);
    const byId = new Map(out.artifacts.map((r) => [r.id, r]));
    const ada = byId.get("pat-1");
    assert.ok(ada, "caller patient row present");
    assert.equal(ada.type, "patient");
    assert.equal(ada.title, "Lovelace, Ada");
    assert.equal(ada.data.mrn, "MRN-000001");
    assert.ok(byId.get("pat-2"), "second caller patient present");
    assert.equal(byId.has("pat-9"), false, "another user's patient never leaks");
  });

  it("exports nothing for an anonymous caller", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "healthcare", ctx: {},
    });
    assert.equal(out.artifacts.length, 0);
  });
});
