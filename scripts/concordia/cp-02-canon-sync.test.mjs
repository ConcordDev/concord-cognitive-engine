// CP-02 pin: 0 missing quests, byte-identity content<->Canon, union merge
// semantics (non-conflicting fields kept both ways, conflicts named and
// Canon kept), drift inventory names the known bidirectional files.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventory, unionMerge } from "./canon-sync.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CANON = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/Canon");
describe("CP-02 canon sync", () => {
  it("41 quest sources, 0 missing, 0 stale, all byte-identical", () => {
    const { quests } = inventory(path.join(ROOT, "content"), CANON);
    assert.equal(quests.length, 41);
    assert.deepEqual(quests.filter((q) => q.status !== "identical"), []);
    for (const q of quests) assert.ok(fs.readFileSync(q.src).equals(fs.readFileSync(q.dest)), q.name);
  });
  it("the 8 formerly-missing files exist incl. sere quests folder", () => {
    for (const rel of ["concordia-hub/quests/main-arc.json", "concordia-hub/quests/faction-quests.json",
      "concordia-hub/quests/kael-torchlight.json", "concordia-hub/quests/consolidation-stake.json",
      "concordia-hub/quests/southern-arc-mystery.json", "concordia-hub/quests/the-handshake-revelation.json",
      "concordia-hub/quests/first_cycle_phase_d.json", "sere/quests/main-arc.json"])
      assert.ok(fs.existsSync(path.join(CANON, rel)), rel);
  });
  it("union merge: adds missing fields, keeps canon-only, names conflicts", () => {
    const { merged, added, conflicts } = unionMerge(
      [{ id: "a", x: 1, rel: [1] }], [{ id: "a", x: 2, districts: ["d"] }]);
    assert.deepEqual(merged, [{ id: "a", x: 2, districts: ["d"], rel: [1] }]);
    assert.ok(added.includes("a.rel"));
    assert.ok(added.some((s) => s.includes("a.districts")));
    assert.deepEqual(conflicts, ["a.x"]);
  });
  it("npcs relationships landed; factions/tunya drift still named, not hidden", () => {
    const npcs = JSON.parse(fs.readFileSync(path.join(CANON, "concordia-hub/npcs.json"), "utf8"));
    for (const id of ["lord_curator_asbir_thelane", "elder_mira_lattice", "scribe_isa_velt"])
      assert.ok(Array.isArray(npcs.find((n) => n.id === id).relationships), id);
    const { drift } = inventory(path.join(ROOT, "content"), CANON);
    assert.deepEqual(drift.map((d) => `${d.world}/${d.name}`).sort(),
      ["concordia-hub/factions.json", "concordia-hub/npcs.json", "tunya/countries.json"]);
  });
});
