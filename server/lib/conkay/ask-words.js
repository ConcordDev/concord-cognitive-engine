// server/lib/conkay/ask-words.js
//
// How an ask is read, shared by the turn router and the tools. It imports
// nothing, so chat-agent.js can use it without a cycle.

/** Hollow and thin-walled sections: only the planner's catalogue has them. */
export const HOLLOW_SECTION_RE = /\b(?:tub(?:e|es|ing)|hollow\s+(?:section|square|bar)|[rsc]hs|c[-\s]?channel|angle\s+iron|unistrut|pipes?)\b/i;
/** Words that start a different object rather than change the open one. */
export const STARTS_NEW_RE = /\b(?:new\s+(?:design|build|part|project|one)|start\s+over|from\s+scratch|instead\s+(?:build|design)|(?:design|build|make|create|size|engineer)\s+(?:me\s+)?(?:an?|another)\s)/i;
