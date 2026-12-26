import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { crimeGridBestiary }
  from "../../server/lib/concordia-bestiary-crime-grid.js";
describe("SY-C28 Crime + Grid bestiary", () => {
  it("real rows reconcile; discovered-only redaction", () => {
    const crime = JSON.parse(read("content/world/crime/creatures.json"));
    const cyber = JSON.parse(read("content/world/cyber/creatures.json"));
    const registry = JSON.parse(read(
      "content/world/cyber/bestiary.json")).creatures;
    const out = crimeGridBestiary({ crimeRows: crime, cyberRows: cyber,
      cyberRegistry: registry, discoveredIds: [crime[0].id] });
    const [c, g] = out.lands;
    assert.equal(c.counts.total, crime.length);
    const cyberIds = new Set([...cyber, ...registry].map((r) => r.id));
    assert.equal(g.counts.total, cyberIds.size);
    assert.equal(out.counts.total, crime.length + cyberIds.size);
    const known = c.entries.find((e) => e.id === crime[0].id);
    assert.equal(known.discovered, true);
    assert.equal(known.name, crime[0].name);
    const hidden = c.entries.find((e) => e.id !== crime[0].id);
    assert.equal(hidden.name, null);
    assert.match(hidden.redacted, /withheld/);
    assert.equal(out.counts.discovered, 1);
  });
  it("empty input is honest-empty per land, sources named", () => {
    const out = crimeGridBestiary({});
    assert.ok(out.lands.every((l) => l.honestEmpty &&
      l.missingSources.length));
    assert.equal(out.counts.total, 0);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayBestiaryCrimeGrid, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.bestiaryCrimeGrid': false/);
  });
});
