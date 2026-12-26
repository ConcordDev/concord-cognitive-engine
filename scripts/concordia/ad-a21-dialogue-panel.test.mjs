import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildDialoguePanel, validateChoice }
  from "../../server/lib/concordia-dialogue-panel.js";
import fs2 from "node:fs";
describe("AD-A21 dialogue panel", () => {
  it("real authored quests build panels; choices only from moral_branch", () => {
    const dir = path.join(ROOT, "content/quests");
    const quests = [];
    for (const f of fs2.readdirSync(dir).filter((x) => x.endsWith(".json")))
      quests.push(...JSON.parse(read(path.join(dir, f))));
    assert.ok(quests.length >= 50);
    let withChoices = 0;
    for (const q of quests) {
      const p = buildDialoguePanel(q);
      assert.equal(p.ok, true);
      const authored = (q.moral_branch?.options ?? []).filter((o) => o?.id);
      assert.equal(p.choices.length, authored.length);
      if (authored.length) {
        withChoices++;
        assert.equal(validateChoice(q, authored[0].id).ok, true);
        assert.equal(validateChoice(q, "TEST-invented-branch").reason,
          "unknown-choice");
      }
    }
    assert.ok(withChoices > 0, "expected authored moral_branch quests");
    assert.match(read("server/lib/concordia/quest-authority.js"),
      /moral_branch/);
  });
  it("honest empty + no-choices named; editor look labelled", () => {
    const p = buildDialoguePanel({ id: "TEST-bare" });
    assert.deepEqual([p.empty, p.lines.length, p.choices.length], [true, 0, 0]);
    assert.match(p.emptyReason, /no-dialogue-data/);
    assert.equal(validateChoice({ id: "TEST-bare" }, "x").reason,
      "quest-has-no-choices");
    assert.equal(buildDialoguePanel(null).reason, "missing-quest");
    assert.match(read("server/lib/concordia-dialogue-panel.js"),
      /proof-blocked-editor/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestDialogue, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.dialogue': false/);
  });
});
