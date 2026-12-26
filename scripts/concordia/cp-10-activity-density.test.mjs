import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileActivityDensity }
  from "../../server/lib/concordia-activity-density.js";
import { existsSync, readdirSync } from "node:fs";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const LANDS = ["concord-link-frontier", "crime", "cyber", "fantasy",
  "lattice-crucible", "sere", "sovereign-ruins", "superhero", "tunya"];
function landInput(land) {
  const doc = JSON.parse(read(`${RES}/${land}/settlements.json`));
  const missing = [];
  const countFile = (rel, label) => {
    if (!existsSync(path.join(ROOT, rel))) {
      missing.push(`${label} absent (${rel})`); return null; }
    return JSON.parse(read(rel)).length;
  };
  const questDir = `content/quests/sub-worlds/${land}`;
  let quests = null;
  if (existsSync(path.join(ROOT, questDir)))
    quests = readdirSync(path.join(ROOT, questDir))
      .filter((f) => f.endsWith(".json"))
      .reduce((n, f) => n + JSON.parse(read(`${questDir}/${f}`)).length, 0);
  else missing.push(`sub-world quests absent (${questDir})`);
  return { land, settlements: doc.count,
    territoryRadii: doc.settlements.map((s) => s.territoryRadius),
    anchors: doc.settlements.reduce((n, s) => n + s.npcAnchors.length, 0),
    npcs: countFile(`content/world/${land}/npcs.json`, "npcs"),
    creatures: countFile(`content/world/${land}/creatures.json`, "creatures"),
    quests, missingSources: missing };
}
describe("CP-10 activity density compiler", () => {
  it("9 lands compile from real tree counts; 70 settlements reconcile", () => {
    const out = compileActivityDensity(LANDS.map(landInput));
    assert.equal(out.lands.length, 9);
    assert.equal(out.totals.settlements, 70);
    const ruins = out.lands.find((l) => l.land === "sovereign-ruins");
    assert.equal(ruins.counts.settlements, 6);
    assert.equal(ruins.counts.creatures, 3);
    assert.ok(ruins.densities.npcs.perSettlement > 0);
    assert.ok(ruins.territoryAreaUnits2 > 0);
    // tunya/sere have no creatures.json: null + named, never zero-filled
    for (const land of ["tunya", "sere"]) {
      const row = out.lands.find((l) => l.land === land);
      if (row.counts.creatures === null) {
        assert.equal(row.densities.creatures, null);
        assert.ok(row.missingSources.some((m) => /creatures/.test(m)));
      }
    }
    assert.match(out.targetsBasis, /no plan 4\.11/);
    for (const l of out.lands) assert.deepEqual(l.gaps, []);
  });
  it("caller targets labelled estimates; shortfalls and missing named", () => {
    const out = compileActivityDensity(
      [{ land: "TEST", settlements: 2, npcs: 3, quests: null,
         missingSources: ["quests absent (TEST)"] }],
      { targets: { npcs: 10, quests: 5 } });
    assert.match(out.targetsBasis, /labelled estimates/);
    assert.deepEqual(out.lands[0].gaps.map((g) => g.key),
      ["npcs", "quests"]);
    assert.equal(out.lands[0].gaps[0].shortfall, 7);
    assert.match(out.lands[0].gaps[1].note, /not zero-filled/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentActivityDensity, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.activityDensity': false/);
  });
});
