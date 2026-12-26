import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { normalizeZone, goreSuppressedInZone, guardPresentation }
  from "../../server/lib/concordia-court-hub-gore-guard.js";
import { corpsePresentation } from "../../server/lib/concordia-corpses.js";
import { ragdollGate } from "../../server/lib/concordia-ragdoll.js";
describe("MA-10 Court/Hub gore regression", () => {
  it("zone aliases normalize; wilds zones do not suppress", () => {
    for (const z of ["court", "sovereign-court", "hub", "concordia-hub",
      "Court", " HUB "]) assert.equal(goreSuppressedInZone(z), true, z);
    for (const z of ["tunya", "wilds", "arena", null, ""])
      assert.equal(goreSuppressedInZone(z), false, String(z));
    assert.equal(normalizeZone("concordia-hub"), "hub");
  });
  it("every flag/setting/account combination suppressed in Court/Hub", () => {
    for (const zone of ["court", "hub"])
    for (const gore of ["off", "reduced", "full"])
    for (const eligible of [true, false])
    for (const flags of [true, false]) {
      const p = corpsePresentation({ zone }, {
        account: eligible ? { adult_attested: true } : {},
        stored: { gore }, matureFlagOn: flags, corpsesFlagOn: flags });
      assert.equal(p.gore, "off", zone + gore + eligible + flags);
      assert.equal(p.presentation, "fade");
      const g = guardPresentation(
        { presentation: "ragdoll", gore }, zone);
      assert.equal(g.presentation, "fade"); assert.equal(g.gore, "off");
    }
  });
  it("guard passes wilds decisions through untouched", () => {
    const d = { presentation: "corpse", gore: "full" };
    assert.equal(guardPresentation(d, "tunya"), d);
    // ragdoll gate itself still requires explicit gore (Q11 default)
    assert.equal(ragdollGate({ account: { adult_attested: true },
      matureFlagOn: true, ragdollFlagOn: true }).allowed, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureCourtHubGoreGuard, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.courtHubGoreGuard': false/);
  });
});
