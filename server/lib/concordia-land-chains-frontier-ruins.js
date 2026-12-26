
// AD-A17 Frontier + Ruins quest chains (+ shared core for
// AD-A18..A20). Validation/state over REAL authored quest data
// only (content/quests/sub-worlds/<land>/*.json and per-land
// quest dirs): prerequisites/follow_up_quest_ids (and Sere/Tunya
// prerequisite_quests/unlocks_quests) via AD-06 validateArcChain.
// Missing links are named, never invented; no quest is authored
// here. Grok slices (CP-03) are NOT FOUND in tree: honest-empty,
// named per ticket. AD-A15 editor placement is Ramaj's seat,
// labelled, not claimed. Completion is server state derived from
// a completed-id set. Behind cf.quest.frontierRuinsChains (OFF).
import { validateArcChain } from "./concordia-main-arc.js";
export const GROK_CHAIN_GAP = Object.freeze({ found: false,
  source: "CP-03 Grok quest slices",
  note: "NOT FOUND in tree; honest-empty, no Grok quest invented" });
export const CHAIN_EDITOR_LABEL = "AD-A15 editor placement (Ramaj seat) not claimed";
function chainComponents(validation) {
  const adj = new Map(validation.ids.map((id) => [id, new Set()]));
  for (const q of validation.quests) {
    for (const p of q.prerequisites)
      {if (adj.has(p)) { adj.get(p).add(q.id); adj.get(q.id).add(p); }}
    for (const f of q.followUps)
      {if (adj.has(f)) { adj.get(f).add(q.id); adj.get(q.id).add(f); }}
  }
  const seen = new Set(), chains = [];
  for (const id of validation.ids) {
    if (seen.has(id)) continue;
    const stack = [id], comp = [];
    while (stack.length) { const x = stack.pop();
      if (seen.has(x)) continue; seen.add(x); comp.push(x);
      for (const y of adj.get(x)) stack.push(y); }
    chains.push(comp.sort());
  }
  return chains;
}
export function landChainState({ lands = [], knownQuestIds = [],
    completedIds = [] } = {}) {
  const done = new Set(completedIds), known = new Set(knownQuestIds);
  const perLand = lands.map(({ landId, quests = [] }) => {
    const v = validateArcChain(quests, { knownQuestIds });
    const chains = chainComponents(v);
    const completed = v.ids.filter((id) => done.has(id));
    const nextAvailable = v.quests
      .filter((q) => !done.has(q.id) && q.prerequisites
        .every((p) => done.has(p)))
      .map((q) => q.id);
    return { landId, total: v.ids.length, chains,
      chainCount: chains.length,
      chainSizes: chains.map((c) => c.length).sort((a, b) => b - a),
      entries: v.entries, terminals: v.terminals,
      missingLinks: v.missingLinks, externalGates: v.externalGates,
      asymmetric: v.asymmetric, duplicates: v.duplicates,
      completed: completed.length, completedIds: completed,
      nextAvailable,
      complete: v.ids.length > 0 && completed.length === v.ids.length,
      ok: v.ok };
  });
  return { lands: perLand,
    counts: { lands: perLand.length,
      quests: perLand.reduce((n, l) => n + l.total, 0),
      chains: perLand.reduce((n, l) => n + l.chainCount, 0),
      missingLinks: perLand.reduce((n, l) => n + l.missingLinks.length, 0),
      completed: perLand.reduce((n, l) => n + l.completed, 0) },
    grok: GROK_CHAIN_GAP, editor: CHAIN_EDITOR_LABEL,
    ok: perLand.every((l) => l.ok),
    note: "authored quests only; missing links named, none invented" };
}
export function frontierRuinsChains({ frontierQuests = [],
    ruinsQuests = [], knownQuestIds = [], completedIds = [] } = {}) {
  return landChainState({ knownQuestIds, completedIds, lands: [
    { landId: "concord-link-frontier", quests: frontierQuests },
    { landId: "sovereign-ruins", quests: ruinsQuests } ] });
}
