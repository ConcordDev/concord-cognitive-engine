import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { standingPanel, standingForCountry }
  from "../../server/lib/concordia-standing-panel.js";
import { scoreToTier } from "../../server/lib/faction-reputation.js";
function canonCountries() {
  const base = path.join(ROOT, "apps/concordia-living-world/unity-client"
    + "/Assets/Concordia/Resources/Concordia/Canon");
  const out = [];
  for (const world of fs.readdirSync(base)) {
    const p = path.join(base, world, "countries.json");
    if (!fs.existsSync(p)) continue;
    const rows = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const r of (Array.isArray(rows) ? rows : rows.countries ?? []))
      out.push({ ...r, world_id: world });
  }
  return out;
}
describe("AD-A25 standing panel", () => {
  it("70 real canon countries; missing = neutral-labelled, score null", () => {
    const countries = canonCountries();
    assert.equal(countries.length, 70);
    const panel = standingPanel({ countries, reputations: {} });
    assert.equal(panel.count, 70);
    assert.equal(panel.recorded, 0);
    assert.equal(panel.noRecord, 70);
    for (const r of panel.rows) {
      assert.equal(r.score, null);
      assert.equal(r.label, "no-record-neutral-labelled");
      assert.equal(r.invented, false);
    }
    console.log("AD-A25 worlds",
      [...new Set(countries.map((c) => c.world_id))].length,
      "countries", countries.length);
  });
  it("recorded reputation derives real tier/rank by faction", () => {
    const countries = canonCountries();
    const first = countries[0];
    const panel = standingPanel({ countries,
      reputations: { [first.faction_id]: { score: 80 } } });
    const row = standingForCountry(panel, first.country_id);
    assert.equal(row.score, 80);
    assert.equal(row.tier, scoreToTier(80));
    assert.equal(row.rank, "S");
    assert.equal(panel.recorded >= 1, true);
    assert.equal(standingForCountry(panel, "no-such").label,
      "unknown-country-no-record");
    assert.equal(standingPanel({}).empty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ StandingPanel, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.standing\.panel': false/);
  });
});
