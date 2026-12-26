
// AD-A18 Crime + Grid quest chains. Real authored data only:
// content/quests/sub-worlds/crime (Crime World) and .../cyber
// (The Grid, meta world_name). Shared AD-A17 landChainState core;
// missing links named, none invented; Grok CP-03 honest-empty;
// AD-A15 editor labelled. Behind cf.quest.crimeGridChains (OFF).
import { landChainState } from "./concordia-land-chains-frontier-ruins.js";
export function crimeGridChains({ crimeQuests = [], gridQuests = [],
    knownQuestIds = [], completedIds = [] } = {}) {
  return landChainState({ knownQuestIds, completedIds, lands: [
    { landId: "crime", quests: crimeQuests },
    { landId: "cyber", quests: gridQuests } ] });
}
