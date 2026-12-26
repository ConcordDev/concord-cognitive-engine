
// AD-A02 quest journal (server-state read model). Source tables are the
// real quest state machine (migration 068): player_quests (status),
// quest_objectives (type/target/required_count/description/order_index),
// player_quest_progress (current_count/completed_at). Title/description
// come from world_quests (content-seeder shape: id, world_id,
// giver_npc_id, title, description, objectives_json, reward_json,
// status) when that table/row exists; otherwise the entry carries the
// quest_id with titleMissing:true — journal prose is never invented.
// GATE-1 (unified-target consumers) is the cross-lane dep, labelled.
// Behind cf.quest.journal (default OFF).
function tableExists(db, name) {
  try {
    return !!db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
      .get(name);
  } catch { return false; }
}
export function getJournal(db, userId, worldId) {
  if (!db || !userId || !worldId)
    {return { ok: false, reason: "userId-worldId-required" };}
  const quests = db.prepare(`SELECT quest_id, status, accepted_at,
      completed_at, rewarded_at FROM player_quests
    WHERE user_id = ? AND world_id = ? ORDER BY accepted_at ASC`)
    .all(userId, worldId);
  const hasWorldQuests = tableExists(db, "world_quests");
  const entries = quests.map((q) => {
    let title = null, description = null, giverNpcId = null;
    if (hasWorldQuests) {
      try {
        const wq = db.prepare(`SELECT title, description, giver_npc_id
          FROM world_quests WHERE id = ?`).get(q.quest_id);
        if (wq) { title = wq.title ?? null;
          description = wq.description ?? null;
          giverNpcId = wq.giver_npc_id ?? null; }
      } catch { /* column shape varies; title stays missing, named */ }
    }
    const objectives = db.prepare(`SELECT o.id, o.type, o.target,
        o.required_count, o.description, o.order_index,
        COALESCE(p.current_count, 0) AS current_count,
        p.completed_at AS obj_completed_at
      FROM quest_objectives o
      LEFT JOIN player_quest_progress p
        ON p.objective_id = o.id AND p.user_id = ? AND p.world_id = ?
      WHERE o.quest_id = ? ORDER BY o.order_index ASC`)
      .all(userId, worldId, q.quest_id)
      .map((o) => ({ id: o.id, type: o.type, target: o.target,
        description: o.description ?? null,
        current: o.current_count, required: o.required_count ?? 1,
        done: !!o.obj_completed_at }));
    return { questId: q.quest_id, status: q.status ?? "active",
      title: title ?? q.quest_id, titleMissing: title === null,
      description, giverNpcId, objectives,
      objectivesKnown: objectives.length > 0,
      acceptedAt: q.accepted_at ?? null,
      completedAt: q.completed_at ?? null };
  });
  return { ok: true, userId, worldId, entries,
    active: entries.filter((e) => e.status === "active"),
    completed: entries.filter((e) =>
      e.status === "completed" || e.status === "rewarded"),
    empty: entries.length === 0 };
}
/** Pure grouping/formatting over journal entries (client mirror shape). */
export function journalLines(entry) {
  const lines = [entry.title + (entry.titleMissing ? " (title missing)" : "")];
  for (const o of entry.objectives)
    {lines.push(`${o.done ? "[x]" : "[ ]"} ${o.description ?? (o.type + " " + o.target)}`
      + ` ${Math.min(o.current, o.required)}/${o.required}`);}
  if (!entry.objectivesKnown) lines.push("(no objectives recorded)");
  return lines;
}
