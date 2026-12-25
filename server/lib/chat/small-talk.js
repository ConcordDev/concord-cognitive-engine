// A message that is only a greeting, thanks or an "ok". One rule, used to pick
// the route (agent-route.js) and how hard the brain reasons (chat-think.js).
//
// It walks word by word. As one repeated pattern, a message like "yoooo…oky"
// made the server try every way of splitting it and stop answering everyone.
const WORD_RE = /^(?:yo+|hi+|hey+|hello|hiya|sup|wass?up|gm|gn|thanks?|thx|ty|ok(?:ay)?|k|cool|nice|great|awesome|lol|lmao|haha\w*|bye|yes|no|yeah|yep|nope|nah|sure|bet|word|facts|bro|dude|man|fam)$/;
const PAIRS = new Map([
  ["what's", new Set(["up", "good"])],
  ["whats", new Set(["up", "good"])],
  ["good", new Set(["morning", "night", "evening", "afternoon"])],
  ["thank", new Set(["you"])],
]);
const MAX_LENGTH = 200; // longer than this is not a greeting

export function isSmallTalk(prompt) {
  const text = String(prompt || "").trim();
  if (!text || text.length > MAX_LENGTH) return false;
  const words = text.toLowerCase().split(/[\s,!.?]+/).filter(Boolean);
  if (!words.length) return false;
  for (let i = 0; i < words.length; i++) {
    if (PAIRS.get(words[i])?.has(words[i + 1])) i++;
    else if (!WORD_RE.test(words[i])) return false;
  }
  return true;
}
