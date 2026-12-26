
// PF-P10 pin: light counting from real headless data — serialized
// Unity YAML (.unity/.prefab Light blocks) + code creation sites
// (AddComponent<Light> with nearby LightType). Serialized count is
// judged vs PF-02 point-light budgets; code sites are reported as
// sites, NOT a runtime count (loops/spawners decide that in editor,
// proof-blocked-editor). YAML fixture below is TEST data.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { countSerializedLights, countCodeLightSites, lightBudgetReport }
  from "./light-budget.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}
describe("PF-P10 light budget", () => {
  it("TEST YAML fixture: types + enabled parsed (m_Type 0=Spot 1=Dir 2=Point)", () => {
    const yaml = [
      "--- !u!108 &111", "Light:", "  m_Enabled: 1", "  m_Type: 2",
      "--- !u!108 &222", "Light:", "  m_Enabled: 0", "  m_Type: 2",
      "--- !u!108 &333", "Light:", "  m_Enabled: 1", "  m_Type: 1",
      "--- !u!108 &444", "Light:", "  m_Enabled: 1", "  m_Type: 0",
    ].join("\n");
    assert.deepEqual(countSerializedLights(yaml),
      { total: 4, enabled: 3, point: 1, spot: 1, directional: 1, other: 0 });
  });
  it("real tree scan: serialized assets + code sites, honest labels", () => {
    const assets = walk(path.join(ROOT,
      "apps/concordia-living-world/unity-client/Assets"), [".unity", ".prefab"]);
    assert.ok(assets.length > 0, "serialized assets exist to scan");
    let serialized = { total: 0, enabled: 0, point: 0, spot: 0, directional: 0, other: 0 };
    for (const f of assets) {
      const c = countSerializedLights(read(f));
      for (const k of Object.keys(serialized)) serialized[k] += c[k];
    }
    const scripts = walk(path.join(U, "Scripts"), [".cs"])
      .map((f) => ({ file: path.basename(f), text: read(f) }));
    const sites = countCodeLightSites(scripts);
    assert.ok(sites.total >= 10, `code light sites=${sites.total}`);
    assert.ok(sites.directional >= 3 && sites.point >= 1, JSON.stringify(sites));
    const report = lightBudgetReport(serialized, sites);
    assert.equal(report.serializedFilesScanned, undefined); // counts only, caller adds files
    for (const row of report.profiles) {
      assert.ok(["pass", "fail", "unset"].includes(row.serializedVerdict));
      assert.equal(row.runtimeVerdict, "not-measured"); // loops decide runtime
    }
    assert.equal(report.profiles.find((r) => r.profile === "Q-Desktop-Ultra")
      .serializedVerdict, "unset");
  });
  it("C# mirror verdict rules", () => {
    assert.match(read(path.join(U, "Scripts/Aura/LightBudget.cs")), /SerializedVerdict/);
  });
});
