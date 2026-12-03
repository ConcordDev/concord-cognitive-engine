// server/lib/conkay/chat/search-exhausted.js
//
// The search-exhausted handler (CK-SR-04; Sentinel plan SS2.4).
// "search-exhausted" (CK-SR-01) is never final: this handler works
// the outcome in the plan's order --
//
//   1. RESEARCH the variables the failing checks read (the injected
//      research seam; CK-RS-11's runner in production). Researched
//      values enter the state and the search resumes.
//   2. WIDEN the repair space (the injected widen seam; CK-DC-02's
//      generic rule classes plug in here when M4 lands). New rules
//      join the table and the search resumes.
//   3. ASK at most MAX_QUESTIONS targeted questions, drawn from the
//      binding variables -- the only step that involves the user,
//      and it returns questions, not a failure.
//   4. Running out of handler budget is a PAUSE (action "paused:
//      budget"), never a failure and never a terminal outcome.
//
// Every resume re-runs the orchestrator from the enriched state or
// rule table, and the steps taken are recorded on the result, so
// the receipt shows exactly how a design got un-stuck.

import { orchestrate } from "./orchestrator.js";
import { MAX_QUESTIONS } from "./question-policy.js";

export const SEARCH_EXHAUSTED_HANDLER_VERSION = "1.0.0";

/**
 * Run the orchestrator with the handler standing behind it.
 * seams:
 *   research(bindingVariables, outcome) -> { state } | null
 *   widen(outcome) -> [rules] | null        (CK-DC-02's classes)
 *   handlerBudget: how many handler steps (research + widen
 *     rounds) may run before the pause; default 2 (one of each).
 * Returns the orchestrator's result, extended with handlerSteps,
 * and -- when the handler itself is what ends the run -- an
 * `action`: "ask" (with questions) or "paused" (with reason).
 */
export async function runWithHandler({ research = null, widen = null, handlerBudget = 2, ...orchestrateArgs }) {
  const handlerSteps = [];
  let budgetLeft = handlerBudget;
  let args = { ...orchestrateArgs, stopRuleV2: true };
  let result = await orchestrate(args);

  while (result.outcome?.kind === "search-exhausted") {
    if (budgetLeft <= 0) {
      return { ...result, handlerSteps, action: "paused", reason: "budget" };
    }
    const outcome = result.outcome;
    // The research targets: the binding variables when the search
    // named them; when it named none (no rule even applied), the
    // failing checks themselves -- SS2.4's step 1 researches "the
    // variables that the failing checks read", and resolving checks
    // to variables is the research seam's own mapping.
    const bindingVariables = [...new Set((outcome.binding || []).map((b) => b.variable).filter(Boolean))];
    const targets = bindingVariables.length ? bindingVariables : [...(outcome.failing || [])];

    // 1. RESEARCH
    let triedResearch = false;
    if (research && targets.length && budgetLeft > 0) {
      triedResearch = true;
      budgetLeft--;
      handlerSteps.push({ step: "research", variables: targets });
      const found = await research(targets, outcome);
      if (found?.state) {
        args = { ...args, initialState: { ...args.initialState, ...found.state } };
        result = await orchestrate(args);
        continue;
      }
    }

    // 2. WIDEN
    let triedWiden = false;
    if (widen && budgetLeft > 0) {
      triedWiden = true;
      budgetLeft--;
      const extra = await widen(outcome);
      handlerSteps.push({ step: "widen", addedRules: (extra || []).map((r) => r.id) });
      if (extra?.length) {
        args = { ...args, rules: [...(args.rules || []), ...extra] };
        result = await orchestrate(args);
        continue;
      }
    }

    // A step the budget never let us try means the pause comes
    // first; only when research and widen both had their chance
    // does the handler turn to the user.
    if ((research && targets.length && !triedResearch) || (widen && !triedWiden)) {
      return { ...result, handlerSteps, action: "paused", reason: "budget" };
    }

    // 3. ASK -- at most MAX_QUESTIONS, from the binding variables
    // (or the failing checks when no variable was named).
    const questions = targets.slice(0, MAX_QUESTIONS).map((v) => ({
      field: v,
      question: `The design search is stuck on ${v}: what value or range should it use?`,
      reason: "search-exhausted",
    }));
    return { ...result, handlerSteps, action: "ask", questions };
  }

  return { ...result, handlerSteps };
}
