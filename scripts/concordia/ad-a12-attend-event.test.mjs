import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { authoredAttendObjectives, validateAttendance }
  from "../../server/lib/concordia-attend-event.js";
import { getDayPhase } from "../../server/lib/world-clock.js";
const d = JSON.parse(read("content/quests/first-day-arc.json"));
const quests = Array.isArray(d) ? d : d.quests ?? [d];
const q = quests.find((x) => x.id === "first_day_attend_event");
describe("AD-A12 attend_event", () => {
  it("real authored attend+rsvp rows on first_day_planted_cycle", () => {
    assert.equal(authoredAttendObjectives(q)[0].target, "first_day_planted_cycle");
    assert.ok(q.objectives.some((o) => o.type === "rsvp_event"
      && o.target === "first_day_planted_cycle"));
    // dusk segment phase: find a phase whose segment is dusk
    let duskPhase = null;
    for (let p = 0; p < 1; p += 0.01)
      if (getDayPhase(p) === "dusk") { duskPhase = p; break; }
    assert.ok(duskPhase !== null);
    const ok = validateAttendance({ quest: q,
      target: "first_day_planted_cycle", window: { segments: ["dusk"] },
      presence: { serverKnown: true, zone: "central-plaza" },
      phase: duskPhase });
    assert.equal(ok.ok, true); assert.equal(ok.segment, "dusk");
    console.log("AD-A12 dusk phase", duskPhase);
  });
  it("rsvp alone, absent window, wrong time all refused by name", () => {
    assert.equal(validateAttendance({ quest: q,
      target: "first_day_planted_cycle", rsvp: true,
      window: { segments: ["dusk"] }, phase: 0.75 }).reason,
      "rsvp-is-not-attendance");
    assert.equal(validateAttendance({ quest: q,
      target: "first_day_planted_cycle",
      presence: { serverKnown: true }, phase: 0.75 }).reason,
      "event-window-undefined-honest");
    assert.equal(validateAttendance({ quest: q,
      target: "first_day_planted_cycle", window: { segments: ["dawn"] },
      presence: { serverKnown: true }, phase: 0.75 }).ok, false);
    assert.equal(validateAttendance({ quest: { id: "x", objectives: [] },
      target: "t" }).honestEmpty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestAttendEvent, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.attendEvent': false/);
  });
});
