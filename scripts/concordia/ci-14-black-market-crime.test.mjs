import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { blackMarketQuote }
  from "../../server/lib/concordia-black-market-crime.js";
import { crimeHeatEvent, _resetCrimeHeat, HEAT_MAX }
  from "../../server/lib/concordia-crime-heat.js";
const art = { id: "TEST-art", meta: { source: "concord original" } };
const base = { worldId: "crime", artifact: art, senderKind: "npc",
  priceSparks: 25 };
describe("CI-14 black market (Crime)", () => {
  it("Sparks quote ok; CC, non-Crime, user traffic all refused; ccMoved 0", () => {
    const ok = blackMarketQuote(base);
    assert.equal(ok.ok, true); assert.equal(ok.ccMoved, 0);
    assert.equal(ok.heat, null);
    assert.equal(blackMarketQuote({ ...base, currency: "cc" }).ok, false);
    assert.equal(blackMarketQuote({ ...base, worldId: "cyber" }).ok, false);
    assert.equal(blackMarketQuote({ ...base, senderKind: "user" }).ok, false);
    assert.equal(blackMarketQuote({ ...base, senderKind: "system" }).ok, false);
  });
  it("licence gate still enforced: Mixamo raw + Meshy refused", () => {
    for (const artifact of [
      { id: "a", meta: { source: "mixamo", file: "x.fbx" } },
      { id: "b", meta: { source: "meshy" } } ]) {
      const r = blackMarketQuote({ ...base, artifact });
      assert.equal(r.ok, false); assert.match(r.reason, /licence-/);
    }
  });
  it("AD-A27 heat integration: real heat state passes through; max heat refused", () => {
    _resetCrimeHeat();
    const ev = crimeHeatEvent({ worldId: "crime", entityId: "TEST-e",
      amount: 10, now: 1000000 });
    const warm = blackMarketQuote({ ...base,
      heatState: { heat: ev.heat, suspicion: ev.suspicion } });
    assert.equal(warm.ok, true); assert.equal(warm.suspicion, ev.suspicion);
    const hot = blackMarketQuote({ ...base,
      heatState: { heat: HEAT_MAX, suspicion: "alert" } });
    assert.equal(hot.ok, false); assert.match(hot.reason, /too-hot/);
    _resetCrimeHeat();
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyBlackMarketCrime, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.blackMarketCrime': false/);
  });
});
