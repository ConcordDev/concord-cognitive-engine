import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { authoredCraftObjectives, progressFromEvents }
  from "../../server/lib/concordia-craft-objectives.js";
const load = (f) => { const d = JSON.parse(read("content/quests/" + f));
  return Array.isArray(d) ? d : d.quests ?? [d]; };
describe("AD-A11 craft/cook/consume/gather objectives", () => {
  it("real kael objectives progress from server events, idempotent", () => {
    const q = load("kael-torchlight.json").find((x) => x.id === "kael_torchlight");
    assert.deepEqual(authoredCraftObjectives(q).map((o) => o.type + ":" + o.target),
      ["gather:fiber", "craft:recipe_torch"]);
    const ev = (id, type, target, source = "server") =>
      ({ eventId: id, type, target, source });
    const r = progressFromEvents({ quest: q, events: [
      ev("e1", "gather", "fiber"), ev("e2", "gather", "fiber"),
      ev("e2", "gather", "fiber"), ev("e3", "gather", "fiber"),
      ev("e4", "gather", "fiber"), ev("e5", "craft", "recipe_torch"),
      ev("e6", "craft", "recipe_torch", "client"),
      ev("e7", "cook", "invented_meal")] });
    assert.deepEqual(r.objectives.map((o) => [o.current, o.required, o.done]),
      [[3, 3, true], [1, 1, true]]);
    assert.deepEqual(r.refused.map((x) => x.reason),
      ["duplicate-event-idempotent", "client-sourced-event-refused",
       "no-authored-objective-for-event"]);
  });
  it("onboarding cook/consume chain; honest empty quest", () => {
    const qs = load("onboarding.json");
    const cook = qs.find((x) => x.id === "first_cycle_cook");
    const eat = qs.find((x) => x.id === "first_cycle_eat");
    assert.ok(authoredCraftObjectives(cook).some((o) => o.type === "cook"));
    assert.ok(authoredCraftObjectives(eat).some((o) => o.type === "consume"));
    assert.equal(progressFromEvents({ quest: { id: "x", objectives: [] } })
      .honestEmpty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestCraftObjectives, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.craftObjectives': false/);
  });
});
