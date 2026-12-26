import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { classifyHubKit, classifyHubKitRow }
  from "../../server/lib/concordia-hubkit-families.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const hubkit = manifest.rows.filter((r) => r.family === "hubkit");
describe("CP-08 HubKit family classification", () => {
  it("796 real HubKit rows reconcile; licence preserved; unknowns listed", () => {
    assert.equal(hubkit.length, 796);
    const out = classifyHubKit(hubkit);
    assert.equal(out.counts.total, 796);
    assert.equal(out.counts.classified + out.counts.unknown, 796);
    assert.equal(Object.values(out.byFamily).reduce((a, b) => a + b, 0), 796);
    assert.deepEqual(out.byLicence, { tradeable: 795, in_game_only: 1 });
    assert.equal(out.counts.blocked, 0);
    assert.equal(out.unknown.length, out.byFamily.unknown || 0);
    for (const c of out.classified)
      if (c.family !== "unknown") assert.ok(c.rule, c.stem);
  });
  it("blocked stays blocked; no-match is unknown, never forced", () => {
    const b = classifyHubKitRow({ path: "HubKit/wooden_chair_1k.glb",
      license_class: "blocked_pending", source: "TEST" });
    assert.equal(b.family, "furniture"); assert.equal(b.blocked, true);
    assert.equal(b.license_class, "blocked_pending");
    const u = classifyHubKitRow({ path: "HubKit/qqq_zzz.glb",
      license_class: "tradeable" });
    assert.equal(u.family, "unknown"); assert.equal(u.rule, null);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubHubkitFamilies, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.hubkitFamilies': false/);
  });
});
