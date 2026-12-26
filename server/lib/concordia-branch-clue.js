
// AD-A10 branch_decision + perceive_clue. Branch choices exist
// only as authored moral_branch.options (9 real quests carry one);
// validation reuses AD-A21 validateChoice. The decision record is
// server state: first decision wins, replaying the same choice is
// idempotent, switching after recording is refused — a client
// cannot rewrite a branch. perceive_clue: no objective of type
// "perceive_clue" exists in content/quests (counted in pin), so
// clues are the authored breadcrumbs {id, content, unlocks_after};
// perceiving one requires its unlocks_after objective to be in the
// server-completed set. No clue text is generated here. Behind
// cf.quest.branchClue (default OFF).
import { validateChoice } from "./concordia-dialogue-panel.js";
export function recordBranchDecision({ quest, choiceId, existing = null,
  decidedAtMs = null } = {}) {
  const v = validateChoice(quest, choiceId);
  if (!v.ok) return v;
  if (existing?.questId === quest.id) {
    if (existing.choiceId === choiceId)
      {return { ok: true, idempotent: true, record: existing };}
    return { ok: false, reason: "branch-already-decided",
      recordedChoiceId: existing.choiceId, attemptedChoiceId: choiceId };
  }
  return { ok: true, idempotent: false,
    record: { questId: quest.id, choiceId,
      consequence: v.choice.consequence, decidedAtMs,
      source: "server-recorded" } };
}
export function authoredClues(quest) {
  return (Array.isArray(quest?.breadcrumbs) ? quest.breadcrumbs : [])
    .filter((b) => b?.id && b?.content)
    .map((b) => ({ clueId: b.id, unlocksAfter: b.unlocks_after ?? null }));
}
export function validatePerceiveClue({ quest, clueId,
  completedObjectiveIds = [] } = {}) {
  const clues = authoredClues(quest);
  if (!clues.length)
    {return { ok: false, reason: "quest-has-no-authored-clues",
      honestEmpty: true,
      note: "no perceive_clue objective type in content; clues are authored breadcrumbs only" };}
  const clue = clues.find((c) => c.clueId === clueId);
  if (!clue) {return { ok: false, reason: "clue-not-authored",
    authoredClueIds: clues.map((c) => c.clueId) };}
  if (clue.unlocksAfter
      && !completedObjectiveIds.includes(clue.unlocksAfter))
    {return { ok: false, reason: "clue-not-yet-unlocked",
      unlocksAfter: clue.unlocksAfter };}
  return { ok: true, questId: quest.id, clueId: clue.clueId,
    unlocksAfter: clue.unlocksAfter,
    report: { type: "perceive_clue", target: clue.clueId } };
}
