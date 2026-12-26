
// AD-A19 Sundering + Dawn quest chains. Real authored data only:
// content/quests/sub-worlds/fantasy (The Sundering) and
// .../superhero (Dawn = superhero land, B13 canon correction;
// meta world_name "The Superhero City"). Shared AD-A17 core;
// missing links named, none invented; Grok CP-03 honest-empty;
// AD-A15 editor labelled. Behind cf.quest.sunderingDawnChains (OFF).
import { landChainState } from "./concordia-land-chains-frontier-ruins.js";
export function sunderingDawnChains({ sunderingQuests = [],
    dawnQuests = [], knownQuestIds = [], completedIds = [] } = {}) {
  return landChainState({ knownQuestIds, completedIds, lands: [
    { landId: "fantasy", quests: sunderingQuests },
    { landId: "superhero", quests: dawnQuests } ] });
}
