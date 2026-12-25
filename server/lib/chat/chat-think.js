// How hard the conscious brain reasons before it answers a chat message.
//
// Models that take a reasoning level (usesReasoningLevels) used to get "low"
// on every chat turn, because chat sent think:false. A real question now gets
// CONCORD_CHAT_THINK (low | medium | high, default medium); a greeting stays
// low. Background, subconscious and utility calls never come through here:
// they keep CONCORD_GPT_OSS_THINK (lib/ollama-request-guard.js).

import { usesReasoningLevels } from "../ollama-request-guard.js";
import { isSmallTalk } from "./small-talk.js";

const LEVELS = new Set(["low", "medium", "high"]);

/** The level for one chat message. */
export function chatThinkLevel(prompt, env = process.env) {
  if (isSmallTalk(prompt)) return "low";
  const v = String(env.CONCORD_CHAT_THINK ?? "").trim().toLowerCase();
  return LEVELS.has(v) ? v : "medium";
}

/** `level` for a model that takes one; think:false, as before, for any other. */
export function thinkForModel(level, model) {
  return usesReasoningLevels(model) ? level : false;
}

/**
 * Reasoning counts against num_predict. A short cap (a 600-token retry, a
 * continuation) would be spent before the first word of the answer, so it
 * gets room on top.
 */
export function withThinkingRoom(tokens, think) {
  return tokens + (think === "high" ? 4096 : think === "medium" ? 2048 : 0);
}

// Reasoning arrives in its own field. A model that writes it into the reply
// opens the reply with it, so only a leading block is removed: an answer about
// the tag itself is left alone.
const OPEN = "<think>";
const CLOSE = "</think>";

/** Drop a leading reasoning block. An unclosed one hides the rest. */
export function stripReasoning(text) {
  const s = String(text ?? "");
  const t = s.trimStart();
  if (!t.toLowerCase().startsWith(OPEN)) return s;
  const end = t.toLowerCase().indexOf(CLOSE);
  return end < 0 ? "" : t.slice(end + CLOSE.length).trimStart();
}

/** The same rule for a token stream: wraps `onToken`, holding text only while it could be reasoning. */
export function withoutReasoning(onToken) {
  let held = "";
  let open = true;
  return (token) => {
    if (!open) return onToken?.(token);
    held += token;
    const t = held.trimStart().toLowerCase();
    const reasoning = t.startsWith(OPEN);
    if (reasoning ? !t.includes(CLOSE) : OPEN.startsWith(t)) return undefined;
    const rest = stripReasoning(held);
    if (reasoning && !rest) return undefined; // the gap before the answer
    open = false;
    return onToken?.(rest);
  };
}
