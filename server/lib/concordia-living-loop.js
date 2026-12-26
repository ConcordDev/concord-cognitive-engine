
// AD-02 living loop generalized. Staged tick orchestration in the
// P0-24 shape: fixed deterministic stage order, each stage gets a
// budget slice; a stage that overruns is named and its remaining
// work deferred to the next tick (caller re-queues), a throwing
// stage is isolated and named — never silently swallowed and
// never aborting the whole tick. Durations come from an injected
// clock so TEST runs are deterministic; budget numbers are
// tuning-pending proposals (no living-loop budget in tree).
// Behind cf.world.livingLoop (default OFF).
export const LIVING_STAGES = Object.freeze(
  ["clock", "schedules", "ambient", "events", "quests"]);
export const LIVING_BUDGETS = Object.freeze({
  clock: 1, schedules: 4, ambient: 4, events: 4, quests: 4,
  tuningPending: true,
  note: "proposal ms budgets; no source values in tree" });
export function runLivingTick({ stages = {}, budgets = LIVING_BUDGETS,
  nowMs = () => 0, tick = 0 } = {}) {
  const results = [];
  for (const name of LIVING_STAGES) {
    const fn = stages[name];
    if (typeof fn !== "function") {
      results.push({ stage: name, status: "not-wired",
        note: "no stage function supplied; named, not faked" });
      continue;
    }
    const start = nowMs();
    try {
      const out = fn({ tick, stage: name });
      const durationMs = nowMs() - start;
      const budgetMs = budgets[name] ?? null;
      const over = budgetMs !== null && durationMs > budgetMs;
      results.push({ stage: name,
        status: over ? "over-budget-deferred" : "ok",
        durationMs, budgetMs,
        processed: Number.isFinite(out?.processed) ? out.processed : null,
        remaining: Number.isFinite(out?.remaining) ? out.remaining : null,
        deferToNextTick: over && (out?.remaining ?? 0) > 0 });
    } catch (err) {
      results.push({ stage: name, status: "failed-isolated",
        durationMs: nowMs() - start,
        error: String(err?.message ?? err) });
    }
  }
  const unknownStages = Object.keys(stages)
    .filter((k) => !LIVING_STAGES.includes(k));
  return { tick, order: [...LIVING_STAGES], results, unknownStages,
    counts: { ok: results.filter((r) => r.status === "ok").length,
      overBudget: results.filter(
        (r) => r.status === "over-budget-deferred").length,
      failed: results.filter((r) => r.status === "failed-isolated").length,
      notWired: results.filter((r) => r.status === "not-wired").length },
    deterministic: "stage order fixed; clock injected by caller" };
}
