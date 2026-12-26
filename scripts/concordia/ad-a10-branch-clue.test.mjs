import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { authoredClues, recordBranchDecision, validatePerceiveClue }
  from "../../server/lib/concordia-branch-clue.js";
import fs2 from "node:fs";
const all = [];
for (const f of fs2.readdirSync(path.join(ROOT, "content/quests")).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(read("content/quests/" + f));
  all.push(...(Array.isArray(d) ? d : d.quests ?? [d]));
}
describe("AD-A10 branch_decision + perceive_clue", () => {
  it("real moral branches: first wins, replay idempotent, switch refused", () => {
    const moral = all.filter((q) => q.moral_branch?.options?.length);
    assert.equal(moral.length, 9);
    const q = all.find((x) => x.id === "the_choice");
    const first = q.moral_branch.options[0].id;
    const other = q.moral_branch.options[1].id;
    const rec = recordBranchDecision({ quest: q, choiceId: first, decidedAtMs: 1 });
    assert.equal(rec.ok, true);
    assert.equal(recordBranchDecision({ quest: q, choiceId: first,
      existing: rec.record }).idempotent, true);
    assert.equal(recordBranchDecision({ quest: q, choiceId: other,
      existing: rec.record }).reason, "branch-already-decided");
    assert.equal(recordBranchDecision({ quest: q, choiceId: "invented" }).ok,
      false);
    console.log("AD-A10 moral quests", moral.length, "choice quest options",
      q.moral_branch.options.map((o) => o.id).join(","));
  });
  it("clues are authored breadcrumbs gated by unlocks_after", () => {
    const perceive = all.flatMap((q) => q.objectives ?? [])
      .filter((o) => o.type === "perceive_clue");
    assert.equal(perceive.length, 0); // named absence, not invented type
    const q = all.find((x) => authoredClues(x).some((c) => c.unlocksAfter));
    const clue = authoredClues(q).find((c) => c.unlocksAfter);
    assert.equal(validatePerceiveClue({ quest: q, clueId: clue.clueId }).reason,
      "clue-not-yet-unlocked");
    assert.equal(validatePerceiveClue({ quest: q, clueId: clue.clueId,
      completedObjectiveIds: [clue.unlocksAfter] }).ok, true);
    assert.equal(validatePerceiveClue({ quest: q, clueId: "invented",
      completedObjectiveIds: [clue.unlocksAfter] }).reason, "clue-not-authored");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestBranchClue, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.branchClue': false/);
  });
});
