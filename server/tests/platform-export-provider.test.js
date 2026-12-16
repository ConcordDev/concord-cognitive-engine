// FIX-platform-006 pin (ESM) — the platform domain must register a
// caller-scoped export provider over its per-user panel collections
// (deployments, domains, alerts, channels, audit), so the header
// Export stops declaring "Nothing to export yet" while the caller's
// records sit in the panels. Env config rows are excluded by design
// (they can carry secrets). Pristine behaviour: no provider is
// registered, so the export carries none of these records.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { collectLensExport, hasLensExportProvider, _clearLensExportProvidersForTests } from "../lib/lens-export.js";
import registerPlatformActions from "../domains/platform.js";

function seed() {
  const deployments = new Map();
  deployments.set("user-a", [{ id: "dep_1", service: "api", ref: "main", environment: "production", createdAt: "2026-12-01T00:00:00.000Z" }]);
  deployments.set("user-b", [{ id: "dep_2", service: "other", ref: "dev", environment: "preview", createdAt: "2026-12-01T00:00:00.000Z" }]);
  const domains = new Map();
  domains.set("user-a", [{ id: "dom_1", host: "api.example.com", service: "api", createdAt: "2026-12-01T00:00:00.000Z" }]);
  const envs = new Map();
  envs.set("user-a", [{ key: "API_TOKEN", value: "sekret", secret: true, targets: ["production"] }]);
  globalThis._concordSTATE = {
    platformLens: { deployments, domains, envs, alerts: new Map(), channels: new Map(), audit: new Map(), metrics: new Map() },
  };
}

const runMacro = async (domain) => {
  if (domain === "lens") return { ok: true, artifacts: [] };
  if (domain === "dtu") return { ok: true, dtus: [] };
  return { ok: true };
};

describe("FIX-platform-006 export provider", () => {
  it("the caller's panel records ride the export; env secrets and other users' rows never do", async () => {
    _clearLensExportProvidersForTests();
    seed();
    registerPlatformActions(() => {});
    assert.equal(hasLensExportProvider("platform"), true);
    const out = await collectLensExport({
      runMacro, domain: "platform",
      ctx: { userId: "user-a", actor: { userId: "user-a" } }, limit: 100,
    });
    const titles = out.artifacts.map((r) => r.title);
    assert.ok(titles.some((t) => t.includes("api @ main")), "the caller's deployment rides the export");
    assert.ok(titles.some((t) => t === "api.example.com"), "the caller's domain rides the export");
    assert.ok(!JSON.stringify(out.artifacts).includes("sekret"), "env secret values never reach an export");
    assert.ok(!JSON.stringify(out.artifacts).includes("dep_2"), "another user's deployment is excluded");
  });
});
