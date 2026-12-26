
// AD-A21 dialogue panel (panel model; editor look labelled,
// proof-blocked-editor). Dialogue data is the real authored quest shape
// (content/quests/*.json, as quest-authority.js formatBranchingText
// reads it): title, description, breadcrumbs[{content}], and
// moral_branch {description, options[{id, consequence}]}. Choices exist
// ONLY from moral_branch.options ids; validateChoice checks a submitted
// choice against the server-side authored quest, so a client cannot
// invent a branch. A quest with no dialogue fields yields an honest
// empty panel with a named reason — no prose is generated here.
// Behind cf.quest.dialogue (default OFF).
export function buildDialoguePanel(quest) {
  if (!quest || typeof quest !== "object" || !quest.id)
    {return { ok: false, reason: "missing-quest" };}
  const lines = [];
  if (quest.title) lines.push({ kind: "title", text: quest.title });
  if (quest.description)
    {lines.push({ kind: "description", text: quest.description });}
  const branch = quest.moral_branch ?? null;
  if (branch?.description)
    {lines.push({ kind: "branch", text: branch.description });}
  if (Array.isArray(quest.breadcrumbs))
    {for (const b of quest.breadcrumbs)
      {if (b?.content) lines.push({ kind: "breadcrumb", text: b.content });}}
  const choices = Array.isArray(branch?.options)
    ? branch.options.filter((o) => o?.id).map((o) => ({
        id: o.id, label: o.id,
        consequence: typeof o.consequence === "string" ? o.consequence : null }))
    : [];
  const empty = lines.length === 0 && choices.length === 0;
  return { ok: true, questId: quest.id, lines, choices, empty,
    emptyReason: empty ? "no-dialogue-data-in-authored-quest" : null,
    choicesKnown: Array.isArray(branch?.options) };
}
/** Server-side choice validation against the authored quest. */
export function validateChoice(quest, choiceId) {
  const panel = buildDialoguePanel(quest);
  if (!panel.ok) return panel;
  if (!panel.choicesKnown)
    {return { ok: false, reason: "quest-has-no-choices", questId: quest.id };}
  const choice = panel.choices.find((c) => c.id === choiceId);
  if (!choice)
    {return { ok: false, reason: "unknown-choice", choiceId: choiceId ?? null,
      validChoiceIds: panel.choices.map((c) => c.id) };}
  return { ok: true, questId: quest.id, choice };
}
