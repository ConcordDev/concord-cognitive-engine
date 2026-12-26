// P0-17 pin: backup delta classification — every one of the 250 files is
// assigned; L9/L10/L11 + HubResidents are isolated as Ramaj calls and NOT
// landed by this batch (no scene/settings/backup-variant content taken).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const report = fs.readFileSync(path.join(ROOT,
  "apps/concordia-living-world/unity-client/.Aura/BACKUP_DELTA_REPORT.md"), "utf8");
const rows = report.split("\n").filter((l) => /^\| (A|M|D|R\d+) \|/.test(l));
const assign = (l) => l.split("|")[3].trim();
describe("P0-17 backup delta classification", () => {
  it("250 files, 0 unassigned, assignment counts exact", () => {
    assert.equal(rows.length, 250);
    const counts = {};
    for (const r of rows) counts[assign(r)] = (counts[assign(r)] || 0) + 1;
    assert.equal(counts["P0-05 rail (Mixamo)"], 224);
    assert.equal(counts["DROP"], 18);
    assert.equal(counts["L7 follow-up (P0-15)"], 1);
    assert.equal(counts["NEW SLICE — proposed L9 (NPC life + presence)"], 4);
    assert.equal(counts["NEW SLICE — proposed L10 (hub scene reconciliation)"], 1);
    assert.equal(counts["NEW SLICE — proposed L11 (render settings reconciliation)"], 2);
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 250);
  });
  it("Ramaj-call parts named file-by-file in the classification doc, none landed", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/concordia/BACKUP_DELTA_CLASSIFICATION.md"), "utf8");
    for (const f of ["ModularPerson.cs", "NpcLife.cs", "StreamNpcPresence.cs", "StreamNpcSim.cs",
      "Scenes/ConcordiaHub.unity", "URP-Renderer.asset",
      "UniversalRenderPipelineGlobalSettings.asset", "HubResidents.cs"])
      assert.ok(doc.includes(f), f);
    assert.match(doc, /RAMAJ CALL/);
    assert.match(doc, /NOT LANDED/);
    // In-tree variants exist for the L9/HubResidents scripts (landed via
    // other slices); the backup variants were not taken over them.
    for (const f of ["HubResidents.cs", "ModularPerson.cs", "NpcLife.cs",
      "StreamNpcPresence.cs", "StreamNpcSim.cs"])
      assert.ok(fs.existsSync(path.join(ROOT,
        "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts", f)), f);
  });
});
