// Concord Code escalation rule (CC-PL-08). Pure fold over a ticket's events.
// Plan §2.5: a kick-back, or a second failure at the same tier, moves the
// ticket up one tier. Two failures at STRONG move it to NEEDS_HUMAN, and
// escalation stops there until a person reopens it.
//
// Counted as a failure: `failure`, `claim_failed` (a worker that died; plan
// §2.6 "re-queued with attempts+1, after which escalation applies"), and a
// `pin` result that did not hold. A kick-back is a failure that escalates at
// once. A `tier` event (set by a person) resets the count at the new tier.
// Event shape is the ledger's: { kind, payload }.
import { TIERS, tierAbove } from "./tier.js";

export const FAILURES_PER_TIER = 2;

function isFailure(e) {
  if (e.kind === "failure" || e.kind === "claim_failed") return true;
  if (e.kind === "pin") return e.payload?.holds === false;
  return false;
}

/**
 * @param {string} startTier  the classifier's tier
 * @param {{kind:string, payload?:object}[]} events  oldest first
 * @returns {{ tier: string, status: "OPEN"|"NEEDS_HUMAN", failuresAtTier: number, attempts: number, history: object[] }}
 */
export function escalate(startTier, events = []) {
  if (!TIERS.includes(startTier)) throw new Error(`unknown tier: ${startTier}`);
  let tier = startTier;
  let status = "OPEN";
  let failuresAtTier = 0;
  let attempts = 0;
  const history = [];
  const move = (to, why) => { history.push({ from: tier, to, why }); tier = to; failuresAtTier = 0; };
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== "object") continue;
    if (status === "NEEDS_HUMAN") {
      // Only a person brings it back: a status event to OPEN, or a tier event.
      if ((e.kind === "status" && e.payload?.to === "OPEN") || e.kind === "tier") {
        status = "OPEN";
        failuresAtTier = 0;
        if (e.kind === "tier" && TIERS.includes(e.payload?.tier)) move(e.payload.tier, "set_by_person");
        history.push({ from: "NEEDS_HUMAN", to: "OPEN", why: "reopened_by_person" });
      }
      continue;
    }
    if (e.kind === "tier" && TIERS.includes(e.payload?.tier)) { move(e.payload.tier, "set_by_person"); continue; }
    const kick = e.kind === "kickback";
    if (!kick && !isFailure(e)) continue;
    attempts += 1;
    failuresAtTier += 1;
    if (tier === "STRONG") {
      if (failuresAtTier >= FAILURES_PER_TIER) {
        status = "NEEDS_HUMAN";
        history.push({ from: "STRONG", to: "NEEDS_HUMAN", why: kick ? "kickback_at_strong" : "second_strong_failure" });
      }
      continue;
    }
    if (kick) move(tierAbove(tier), "kickback");
    else if (failuresAtTier >= FAILURES_PER_TIER) move(tierAbove(tier), "second_failure");
  }
  return { tier, status, failuresAtTier, attempts, history };
}
