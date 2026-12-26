
// AD-06 main arc completion (incl. Sere). Validates the REAL
// authored chains: hub main-arc (content/quests/main-arc.json,
// prerequisites + follow_up_quest_ids) and Sere main-arc
// (content/world/sere/quests/main-arc.json, prerequisite_quests +
// unlocks_quests). Link targets outside both arcs are checked
// against caller-supplied known quest ids (CP-02 canon set): the
// hub entry gate the_choice is known-authored there. There is NO
// authored hub->Sere bridge quest — that missing link is named,
// never invented. Completion state is server-derived from a
// completed-id set: per-arc done/total, next available (prereqs
// met, not done), overall authored-content completion.
// Behind cf.quest.mainArc (default OFF).
function normLinks(q) {
  return { id: q.id, title: q.title ?? null,
    worldId: q.world_id ?? null,
    prerequisites: [...(q.prerequisites ?? []),
      ...(q.prerequisite_quests ?? [])],
    followUps: [...(q.follow_up_quest_ids ?? []),
      ...(q.unlocks_quests ?? [])] };
}
export function validateArcChain(quests = [],
    { knownQuestIds = [] } = {}) {
  const rows = (Array.isArray(quests) ? quests : [])
    .filter((q) => q?.id).map(normLinks);
  const ids = new Set(rows.map((r) => r.id));
  const known = new Set(knownQuestIds);
  const duplicates = rows.map((r) => r.id)
    .filter((id, i, a) => a.indexOf(id) !== i);
  const missingLinks = [], externalGates = [], asymmetric = [];
  for (const r of rows) {
    for (const pre of r.prerequisites) {
      if (ids.has(pre)) {
        const back = rows.find((x) => x.id === pre);
        if (!back.followUps.includes(r.id))
          {asymmetric.push({ from: pre, to: r.id,
            note: "prerequisite declared without follow-up back-link" });}
      } else if (known.has(pre)) {externalGates.push(
        { quest: r.id, gate: pre,
          note: "known authored quest outside this arc" });}
      else {missingLinks.push({ quest: r.id, missing: pre,
        kind: "prerequisite" });}
    }
    for (const next of r.followUps)
      {if (!ids.has(next) && !known.has(next))
        {missingLinks.push({ quest: r.id, missing: next,
          kind: "follow-up" });}}
  }
  const entries = rows.filter((r) => r.prerequisites
    .every((p) => !ids.has(p))).map((r) => r.id);
  const terminals = rows.filter((r) => r.followUps.length === 0)
    .map((r) => r.id);
  return { quests: rows, ids: [...ids], duplicates,
    missingLinks, externalGates, asymmetric, entries, terminals,
    counts: { quests: rows.length,
      missingLinks: missingLinks.length,
      externalGates: externalGates.length },
    ok: duplicates.length === 0 && missingLinks.length === 0 };
}
export function mainArcState({ hubQuests = [], sereQuests = [],
    knownQuestIds = [], completedIds = [] } = {}) {
  const hub = validateArcChain(hubQuests, { knownQuestIds });
  const sere = validateArcChain(sereQuests, { knownQuestIds });
  const done = new Set(completedIds);
  const arcState = (arc) => {
    const completed = arc.ids.filter((id) => done.has(id));
    const nextAvailable = arc.quests
      .filter((q) => !done.has(q.id) && q.prerequisites
        .every((p) => done.has(p)
          || (!arc.ids.includes(p)
            && knownQuestIds.includes(p) && done.has(p))))
      .map((q) => q.id);
    return { total: arc.ids.length, completed: completed.length,
      completedIds: completed, nextAvailable,
      complete: arc.ids.length > 0
        && completed.length === arc.ids.length };
  };
  const hubState = arcState(hub), sereState = arcState(sere);
  const bridgeAuthored = hub.quests.some((q) => q.followUps
      .some((f) => sere.ids.includes(f)))
    || sere.quests.some((q) => q.prerequisites
      .some((p) => hub.ids.includes(p)));
  return { hub: { ...hubState, validation: hub },
    sere: { ...sereState, validation: sere },
    bridge: { authored: bridgeAuthored,
      missingLink: bridgeAuthored ? null
        : "no authored quest links hub main arc terminal to Sere arc entry; bridge unauthored, none invented" },
    authoredContentComplete: hubState.complete && sereState.complete,
    counts: { totalQuests: hub.ids.length + sere.ids.length,
      completed: hubState.completed + sereState.completed },
    note: "completion covers authored quests only; bridge gap named above" };
}
