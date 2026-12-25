import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { reputationEffects, applyReputationPrice, reputationAccessGate }
  from "../../server/lib/concordia-reputation-effects.js";
describe("AD-A26 reputation effects", () => {
  it("flag off = price unchanged parity; modifiers labelled tuning", () => {
    const off = applyReputationPrice({ priceSparks: 100, tier: "exalted" });
    assert.equal(off.priceSparks, 100);
    const on = applyReputationPrice({ priceSparks: 100, tier: "exalted",
      flagOn: true });
    assert.equal(on.priceSparks, 85); assert.equal(on.tuningPending, true);
    assert.equal(applyReputationPrice({ priceSparks: 100,
      tier: "hostile", flagOn: true }).priceSparks, 125);
    assert.equal(applyReputationPrice({ priceSparks: 100,
      tier: "neutral", flagOn: true }).priceSparks, 100);
  });
  it("hated refuses vendor; CC refused; access gate on real ladder", () => {
    assert.equal(applyReputationPrice({ priceSparks: 100, tier: "hated",
      flagOn: true }).ok, false);
    assert.equal(reputationEffects("hated").vendorAccess, "refused");
    const cc = applyReputationPrice({ priceSparks: 100, tier: "friendly",
      flagOn: true, currency: "concord_coin" });
    assert.equal(cc.ok, false); assert.equal(cc.ccMoved, 0);
    assert.equal(reputationAccessGate({ tier: "honored",
      requiredTier: "friendly" }).ok, true);
    assert.equal(reputationAccessGate({ tier: "hostile",
      requiredTier: "friendly" }).ok, false);
    assert.equal(reputationEffects("bogus").tierKnown, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ StandingEffects, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.standing\.effects': false/);
  });
});
