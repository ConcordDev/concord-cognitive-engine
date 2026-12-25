// Optional second model for the easy turns: greetings, thanks, "how are you".
//
// CONCORD_CHAT_LIGHT_MODEL names it (served by the conscious brain's host).
// Unset, which is the default, means every turn goes to the conscious brain.
// The rule is a short list of what may go to the light model. Everything else,
// and anything in doubt, goes to the conscious brain.

import { chatAgentRoute } from "./agent-route.js";
import { isSmallTalk } from "./small-talk.js";
import { usesReasoningLevels } from "../ollama-request-guard.js";

export const LIGHT_TIMEOUT_MS = 15_000;
export const LIGHT_MAX_TOKENS = 600;

export function lightModel(env = process.env) {
  return String(env.CONCORD_CHAT_LIGHT_MODEL ?? "").trim() || null;
}

// Short questions about the assistant, matched whole. A longer sentence that
// only starts like one of these is a real question.
const SIMPLE_QUESTIONS = new Set([
  "how are you", "how are you doing", "how are you today", "how you doing", "how are things", "how's it going", "hows it going",
  "how have you been", "how's your day", "hows your day", "how's your day going", "you good", "you ok", "you okay",
  "are you there", "you there", "are you awake", "can you hear me",
  "who are you", "what's your name", "whats your name", "what is your name", "are you a bot", "are you human", "are you real",
]);
const REFUSAL = new Set(["no", "nope", "nah"]);

function words(prompt) {
  return String(prompt ?? "").trim().toLowerCase().replace(/[’]/g, "'").split(/[\s,!.?]+/).filter(Boolean);
}

/** Small talk, or one of the short questions above, with or without a greeting in front. */
export function isSimpleTurn(prompt) {
  if (isSmallTalk(prompt)) return true;
  const w = words(prompt);
  if (!w.length || w.length > 10) return false;
  for (let i = 0; i < w.length; i++) {
    if (SIMPLE_QUESTIONS.has(w.slice(i).join(" "))) return i === 0 || isSmallTalk(w.slice(0, i).join(" "));
  }
  return false;
}

const MAX_LOOK_BACK = 12; // messages

/**
 * Which brain answers this turn.
 * @param {{prompt: string, messages?: Array<{role: string, content: string, meta?: object}>, env?: object}} a
 *   messages: the session so far; the turn's own message may be on it already
 * @returns {{brain: "light"|"conscious", reason: string}}
 */
export function pickBrain({ prompt, messages = [], env = process.env }) {
  const conscious = (reason) => ({ brain: "conscious", reason });
  if (!lightModel(env)) return conscious("light_off");
  if (!isSimpleTurn(prompt)) return conscious("not_small_talk");

  const list = Array.isArray(messages) ? messages : [];
  const last = list[list.length - 1];
  const own = last?.role === "user" && String(last.content) === String(prompt);
  const before = (own ? list.slice(0, -1) : list).slice(-MAX_LOOK_BACK);
  const asked = before.filter((m) => m?.role === "user").map((m) => String(m.content ?? ""));
  if (asked.some((q) => !isSimpleTurn(q))) return conscious("real_conversation");
  const said = [...before].reverse().find((m) => m?.role === "assistant");
  const norm = words(prompt).join(" ");
  if (asked.length && words(asked[asked.length - 1]).join(" ") === norm) return conscious("asked_again");
  if (said && words(prompt).some((w) => REFUSAL.has(w))) return conscious("disagrees");
  // "Yes" to an offer, or anything else a tool should handle.
  if (chatAgentRoute(prompt, { prevRoute: said?.meta?.agentRoute || null, prevReply: String(said?.content ?? "") })) return conscious("needs_tools");
  return { brain: "light", reason: "small_talk" };
}

/** Lowest reasoning level for a model that takes one; off for any other. */
export function lightThink(model) {
  return usesReasoningLevels(model) ? "low" : false;
}

const HEDGE_RE = /\b(?:i(?:'m| am) not (?:sure|certain)|i (?:don't|do not) know|i (?:can't|cannot|can not|couldn't)|i(?:'m| am) (?:unable|not able)|i (?:don't|do not) have (?:access|information|enough)|not something i can|beyond my)\b/i;

/** Why a light reply is not good enough to send, or null when it is. */
export function lightReplyProblem({ ok, content, doneReason } = {}) {
  if (!ok) return "error";
  const text = String(content ?? "").trim().replace(/[’]/g, "'");
  if (!text) return "empty";
  if (doneReason === "length") return "cut_off";
  if (text.includes("[TOOL_CALL") || /^[{[]/.test(text)) return "wants_a_tool";
  if (HEDGE_RE.test(text)) return "hedges";
  return null;
}
