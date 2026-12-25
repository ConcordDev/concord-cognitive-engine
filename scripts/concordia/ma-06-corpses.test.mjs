import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createCorpseRegistry, decayStage, corpsePresentation }
  from "../../server/lib/concordia-corpses.js";
const reg = createCorpseRegistry();
const rec = reg.record({ deathId: "d1", entityId: "npc1",
  position: {x:1,y:0,z:2}, zone: "wilds", nowMs: 0 });
const adult = { adult_attested: true };
const on = { account: adult, stored: { gore: "full" },
  matureFlagOn: true, corpsesFlagOn: true };
describe("MA-06 corpses", () => {
  it("record idempotent by deathId; identity/position required", () => {
    assert.equal(rec.ok, true);
    assert.equal(reg.record({ deathId: "d1", entityId: "npc1",
      position: {x:9,y:9,z:9} }).duplicate, true);
    assert.equal(reg.size(), 1);
    assert.equal(reg.record({ entityId: "x",
      position: {x:0,y:0,z:0} }).ok, false);
    assert.equal(reg.record({ deathId: "d2", entityId: "x" }).ok, false);
  });
  it("decay stages derive from elapsed time, tuning named", () => {
    assert.equal(decayStage(rec.corpse, 1000).stage, "fresh");
    assert.equal(decayStage(rec.corpse, 10*60*1000).stage, "decayed");
    assert.equal(decayStage(rec.corpse, 3*60*60*1000).stage, "gone");
    assert.equal(rec.corpse.decayTuningPending, true);
  });
  it("no-gore default: fade unless full mature stack + explicit gore", () => {
    assert.equal(corpsePresentation(rec.corpse, {}).presentation, "fade");
    assert.equal(corpsePresentation(rec.corpse,
      { ...on, stored: null }).presentation, "fade"); // Q11 default off
    assert.equal(corpsePresentation(rec.corpse,
      { ...on, account: {} }).presentation, "fade");
    assert.equal(corpsePresentation(rec.corpse, on).presentation, "corpse");
  });
  it("Court/Hub suppress gore regardless of settings", () => {
    for (const zone of ["court", "hub"]) {
      const c = { ...rec.corpse, zone };
      const p = corpsePresentation(c, on);
      assert.equal(p.presentation, "fade"); assert.equal(p.gore, "off");
    }
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureCorpses, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.corpses': false/);
  });
});
