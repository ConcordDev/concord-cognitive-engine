// How a chat reply was made, saved with the reply (meta.replyRecord) so "why
// was that answer thin?" can be looked up instead of guessed. Counts and
// levels only: no prompt text, no DTU ids or titles.

import { AsyncLocalStorage } from "node:async_hooks";

const turn = new AsyncLocalStorage();

/** Run one chat turn; what its model requests send is noted for its record. */
export function recordingReply(fn) {
  return turn.run({ think: null }, fn);
}

/**
 * Called by lib/ollama-request-guard.js with the request as it leaves, after
 * every rewrite. The answering brain's last request is the one that counts.
 */
export function noteSentRequest(slot, bodyText) {
  const t = turn.getStore();
  if (!t || slot !== "conscious") return;
  try { t.think = JSON.parse(bodyText).think ?? null; } catch { /* not JSON */ }
}

/**
 * @param {object} a
 * @param {string} a.reply
 * @param {string|null} [a.agentRoute] - null = answered without the tool loop
 * @param {Array<{tier?: string, archived?: boolean}>} [a.dtus] - what was retrieved for this turn
 * @param {boolean} [a.strongMatch]
 * @returns {{agentRoute, think: string|boolean|null, dtuCount: number, consolidatedCount: number, archivedCount: number, strongMatch: boolean, replyLength: number}}
 *   think: exactly what was sent; null = no shared model was asked, or its own default was used
 */
export function replyRecord({ reply, agentRoute = null, dtus = [], strongMatch = false }) {
  return {
    agentRoute,
    think: turn.getStore()?.think ?? null,
    dtuCount: dtus.length,
    consolidatedCount: dtus.filter((d) => d?.tier === "mega" || d?.tier === "hyper").length,
    archivedCount: dtus.filter((d) => d?.archived === true).length,
    strongMatch: Boolean(strongMatch),
    replyLength: String(reply ?? "").length,
  };
}
