// A message that is only a greeting, thanks or an "ok". One rule, used to pick
// the route (agent-route.js) and how hard the brain reasons (chat-think.js).
export const SMALLTALK_RE = /^(?:(?:yo+|hi+|hey+|hello|hiya|sup|wass?up|what'?s\s+(?:up|good|good\s+bro)|gm|gn|good\s+(?:morning|night|evening|afternoon)|thanks?|thank\s+you|thx|ty|ok(?:ay)?|k|cool|nice|great|awesome|lol|lmao|haha\w*|bye|yes|no|yeah|yep|nope|nah|sure|bet|word|facts|bro|dude|man|fam)[\s,!.?]*)+$/i;

export function isSmallTalk(prompt) {
  return SMALLTALK_RE.test(String(prompt || "").trim());
}
