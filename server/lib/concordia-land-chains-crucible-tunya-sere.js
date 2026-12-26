
// AD-A20 Crucible + Tunya + Sere quest chains. Real authored data:
// sub-worlds/lattice-crucible (9), world/tunya/quests (8, four
// 2-quest chains joined by the authored vessine-origin ->
// arks-of-memory prerequisite, so 3 components: 4+2+2),
// world/sere/quests/main-arc (4, AD-06). The hub->Sere bridge is
// still unauthored and named, never invented. Grok CP-03
// honest-empty; AD-A15 editor labelled.
// Behind cf.quest.crucibleTunyaSereChains (default OFF).
import { landChainState } from "./concordia-land-chains-frontier-ruins.js";
export function crucibleTunyaSereChains({ crucibleQuests = [],
    tunyaQuests = [], sereQuests = [], knownQuestIds = [],
    completedIds = [] } = {}) {
  const out = landChainState({ knownQuestIds, completedIds, lands: [
    { landId: "lattice-crucible", quests: crucibleQuests },
    { landId: "tunya", quests: tunyaQuests },
    { landId: "sere", quests: sereQuests } ] });
  return { ...out, bridge: { authored: false,
    missingLink: "no authored quest links hub main arc terminal to Sere arc entry (AD-06); bridge unauthored, none invented" } };
}
