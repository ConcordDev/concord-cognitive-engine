
// AD-A11 craft/cook/consume/gather objectives. Progress is
// event-sourced from the B6 systems (craft-path, cooking,
// gathering-nodes): only server-sourced events count, each eventId
// counts once (idempotent replay), client-claimed events are
// refused by name, and progress caps at the authored
// required_count. Authored rows are real (kael gather fiber x3 +
// craft recipe_torch; onboarding gather/cook/consume
// first_cycle_recipe). Behind cf.quest.craftObjectives (OFF).
export const CRAFT_OBJECTIVE_TYPES = Object.freeze(
  ["craft", "cook", "consume", "gather"]);
export function authoredCraftObjectives(quest) {
  return (quest?.objectives ?? [])
    .filter((o) => CRAFT_OBJECTIVE_TYPES.includes(o?.type));
}
export function progressFromEvents({ quest, events = [] } = {}) {
  const objectives = authoredCraftObjectives(quest);
  const seen = new Set();
  const refused = [];
  const counts = new Map(objectives.map((o) => [o.id, 0]));
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev?.eventId) { refused.push({ eventId: null,
      reason: "event-missing-id" }); continue; }
    if (seen.has(ev.eventId)) { refused.push({ eventId: ev.eventId,
      reason: "duplicate-event-idempotent" }); continue; }
    seen.add(ev.eventId);
    if (ev.source !== "server") { refused.push({ eventId: ev.eventId,
      reason: "client-sourced-event-refused" }); continue; }
    const obj = objectives.find((o) => o.type === ev.type
      && o.target === ev.target);
    if (!obj) { refused.push({ eventId: ev.eventId,
      reason: "no-authored-objective-for-event",
      type: ev.type ?? null, target: ev.target ?? null }); continue; }
    const amount = Number.isFinite(ev.amount) && ev.amount > 0
      ? Math.floor(ev.amount) : 1;
    counts.set(obj.id, Math.min(obj.required_count ?? 1,
      counts.get(obj.id) + amount));
  }
  return { questId: quest?.id ?? null,
    objectives: objectives.map((o) => ({ objectiveId: o.id, type: o.type,
      target: o.target, current: counts.get(o.id),
      required: o.required_count ?? 1,
      done: counts.get(o.id) >= (o.required_count ?? 1) })),
    refused, honestEmpty: objectives.length === 0 };
}
