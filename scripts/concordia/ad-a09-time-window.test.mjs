import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { authoredTimeWindowObjectives, phaseInWindow, validateTimeWindow }
  from "../../server/lib/concordia-time-window.js";
import { getDayPhase } from "../../server/lib/world-clock.js";
const d = JSON.parse(read("content/quests/sealed-record.json"));
const quests = Array.isArray(d) ? d : d.quests ?? [d];
describe("AD-A09 time_window", () => {
  it("real authored row; undefined Quartus window named honest", () => {
    const q = quests.find((x) => authoredTimeWindowObjectives(x).length);
    assert.ok(q);
    assert.equal(authoredTimeWindowObjectives(q)[0].target, "asbir_writing_hours");
    const r = validateTimeWindow({ quest: q, target: "asbir_writing_hours",
      phase: 0.75 });
    assert.equal(r.ok, false); assert.equal(r.reason, "window-undefined-honest");
    console.log("AD-A09 quest", q.id, "segment@0.75", getDayPhase(0.75));
  });
  it("server-supplied segment and wrapping phase windows validate", () => {
    const q = quests.find((x) => authoredTimeWindowObjectives(x).length);
    const seg = getDayPhase(0.75);
    assert.equal(validateTimeWindow({ quest: q, target: "asbir_writing_hours",
      window: { segments: [seg] }, phase: 0.75 }).ok, true);
    assert.equal(validateTimeWindow({ quest: q, target: "asbir_writing_hours",
      window: { segments: ["dawn"] }, phase: 0.75 }).reason,
      "outside-time-window");
    assert.equal(phaseInWindow(0.95, { phaseFrom: 0.9, phaseTo: 0.1 }), true);
    assert.equal(phaseInWindow(0.5, { phaseFrom: 0.9, phaseTo: 0.1 }), false);
    assert.equal(validateTimeWindow({ quest: { id: "x", objectives: [] },
      target: "t", phase: 0 }).honestEmpty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestTimeWindow, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.timeWindow': false/);
  });
});
