import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { ruinsHubBestiary } from "../../server/lib/concordia-bestiary-ruins-hub.js";
import fs2 from "node:fs";
const rows = [];
for (const d of ["sovereign-ruins", "concordia-hub"])
  rows.push(...JSON.parse(read(`content/world/${d}/creatures.json`)));
describe("SY-C26 Ruins + Hub bestiary", () => {
  it("real rows + roster flavor; discovered-only redaction", () => {
    assert.equal(rows.length, 6);
    const none = ruinsHubBestiary({ creatureRows: rows });
    assert.ok(none.counts.total >= 6);
    assert.equal(none.counts.discovered, 0);
    assert.ok(none.entries.every((e) => e.name === null
      && e.description === null));
    const ids = none.entries.map((e) => e.id);
    assert.ok(ids.includes("plaza_strider"));
    assert.ok(ids.includes("ruin_rat_king"));
    assert.ok(ids.includes("wraith_deer")); // biome flavor
    const some = ruinsHubBestiary({ creatureRows: rows,
      discoveredIds: ["plaza_strider", "invented_species"] });
    const plaza = some.entries.find((e) => e.id === "plaza_strider");
    assert.equal(plaza.discovered, true);
    assert.equal(plaza.name, "Plaza Strider");
    assert.deepEqual(some.unknownDiscoveredIds, ["invented_species"]);
    assert.equal(some.counts.discovered + some.counts.undiscovered,
      some.counts.total);
    console.log("SY-C26 total", none.counts.total, "ids", ids.join(","));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayBestiaryRuinsHub, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.bestiaryRuinsHub': false/);
  });
});
