import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { progressionPresentationEvents }
  from "../../server/lib/concordia-progression-presentation.js";
import { expForLevel } from "../../server/lib/concordia-progression-slot.js";
describe("SY-02 progression presentation", () => {
  it("level-up only on real curve floor increase, server snapshots", () => {
    const r = progressionPresentationEvents({
      before: [{ skillId: "blade", totalExp: expForLevel(2), source: "server" }],
      after: [{ skillId: "blade", totalExp: expForLevel(3), source: "server" }] });
    assert.equal(r.events.length, 1);
    assert.equal(r.events[0].kind, "level-up");
    assert.equal(r.events[0].fromLevel, 2);
    assert.equal(r.events[0].toLevel, 3);
    const gain = progressionPresentationEvents({
      before: [{ skillId: "blade", totalExp: expForLevel(2) }],
      after: [{ skillId: "blade", totalExp: expForLevel(2) + 1 }] });
    assert.equal(gain.events[0].kind, "exp-gain");
  });
  it("client-claimed level refused; no change honest empty", () => {
    const cheat = progressionPresentationEvents({ before: [],
      after: [{ skillId: "blade", level: 99, source: "client" },
        { skillId: "arc", level: 50 }] });
    assert.equal(cheat.events.length, 0);
    assert.equal(cheat.refused.length, 2);
    assert.match(cheat.refused[0].reason, /client-claimed/);
    const none = progressionPresentationEvents({
      before: [{ skillId: "blade", totalExp: 10 }],
      after: [{ skillId: "blade", totalExp: 10 }] });
    assert.equal(none.empty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayProgressionPresentation, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.progressionPresentation': false/);
  });
});
