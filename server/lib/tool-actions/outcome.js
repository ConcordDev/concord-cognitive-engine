// Verified-outcome vocabulary for tool results.
//
// Every tool call ends in exactly one outcome, and the outcome says what
// may be claimed about it:
//
//   done       the effect (or the answer) was checked: a read/compute
//              result is its own evidence, and a write counts as done
//              only with verification evidence (a signed receipt, an
//              explicit verified flag, or a read-back).
//   unverified the call reported success but nothing checked the effect,
//              or it was only a preview. It must not be reported as done.
//   failed     the call did not do the thing.
//   ask        nothing ran yet; a person has to decide first.
//   started    work began and has not finished; no result yet.
//
// The classifier is conservative: a write that merely returns ok:true is
// "unverified", never "done". Callers that did verify pass
// { verified: true } (or return verified/signed/readBack evidence).

export const TOOL_OUTCOMES = Object.freeze(["done", "unverified", "failed", "ask", "started"]);

const ASK_REASONS = new Set([
  "approval_required", "needs_confirm", "awaiting_confirm", "confirmation_required",
]);
const STARTED_STATUSES = new Set(["started", "running", "queued", "pending", "in_flight", "in_progress"]);

function hasVerificationEvidence(result, opts) {
  if (opts.verified === true) return true;
  if (!result || typeof result !== "object") return false;
  if (result.verified === true || result.signed === true || result.readBack === true) return true;
  const receipt = result.receipt;
  if (receipt && typeof receipt === "object" && (receipt.signature || receipt.digest || receipt.hash)) return true;
  const inner = result.result;
  if (inner && typeof inner === "object") {
    if (inner.verified === true || inner.signed === true) return true;
    const innerReceipt = inner.receipt;
    if (innerReceipt && typeof innerReceipt === "object" && (innerReceipt.signature || innerReceipt.digest || innerReceipt.hash)) return true;
  }
  return false;
}

/**
 * Classify one tool result.
 * @param {object} result  the result as the tool returned it
 * @param {{ risk?: string, verified?: boolean }} [opts]
 *   risk: "read" | "compute" | "write" | "high" when known.
 * @returns {"done"|"unverified"|"failed"|"ask"|"started"}
 */
export function classifyToolOutcome(result, opts = {}) {
  const r = result && typeof result === "object" && !Array.isArray(result) ? result : null;
  if (!r) return result == null ? "failed" : "unverified";

  if (ASK_REASONS.has(String(r.reason || "")) || ASK_REASONS.has(String(r.errorClass || ""))) return "ask";
  if (r.status === "awaiting_confirm") return "ask";

  const failed = r.ok === false || r.isError === true
    || (typeof r.error === "string" && r.error !== "" && r.ok !== true);
  if (failed) return "failed";

  if (r.started === true || STARTED_STATUSES.has(String(r.status || ""))) return "started";
  if (r.dry_run === true || r.preview === true) return "unverified";

  // A result that already carries a valid outcome keeps it, unless it
  // contradicts the checks above (a failed or waiting call is never done).
  if (TOOL_OUTCOMES.includes(r.outcome)) {
    if (r.outcome === "done" && (opts.risk === "write" || opts.risk === "high")
      && !hasVerificationEvidence(r, opts)) return "unverified";
    return r.outcome;
  }

  if (opts.risk === "write" || opts.risk === "high") {
    return hasVerificationEvidence(r, opts) ? "done" : "unverified";
  }
  // Reads and computes carry their evidence in the result itself. An
  // unknown-risk result with no error field is likewise the answer.
  return "done";
}

/**
 * Return a copy of an object result with `outcome` set. Non-object
 * results pass through unchanged; the original is never mutated.
 */
export function annotateOutcome(result, opts = {}) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return result;
  const outcome = classifyToolOutcome(result, opts);
  if (result.outcome === outcome) return result;
  return { ...result, outcome };
}

/** What each outcome may be reported as. One line per outcome. */
export const OUTCOME_REPORTING = Object.freeze({
  done: "Report it as done, with the evidence the result carries.",
  unverified: "Say it was sent or attempted, not that it is done; name what was not checked.",
  failed: "Say it failed and give the reason from the result.",
  ask: "Say it is waiting for the person's decision; nothing has run yet.",
  started: "Say it has started; do not report a result that has not arrived.",
});
