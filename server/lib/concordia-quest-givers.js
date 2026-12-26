
// AD-A04 quest givers marked (pure derivation). Source data is the real
// authored quest shape: content/quests/*.json rows carry giver_npc_id
// (56 of 60 at audit; pinned by test as >0 and counted, not assumed
// exact forever) and world_quests mirrors it. A giver is marked
// "available" only when the player has not accepted/completed that
// quest. Null giver = no marker, named. There is no turn-in data source
// in tree (no ready-to-turn-in state on player_quests), so turn-in is
// never marked — inventing it would lie about quest state. Marker
// position comes only from a caller-supplied NPC position registry;
// missing position = coords null + named, marker still listed.
// Behind cf.quest.giverMarkers (default OFF).
export function deriveGiverMarkers({ quests = [], playerStatus = {},
  npcPositions = {} } = {}) {
  const markers = [], unmarked = [];
  for (const q of quests) {
    const questId = q?.id ?? q?.quest_id ?? null;
    const giver = q?.giver_npc_id ?? q?.giverNpcId ?? null;
    if (!questId) { unmarked.push({ questId: null, reason: "missing-quest-id" }); continue; }
    if (!giver) { unmarked.push({ questId, reason: "no-giver-npc" }); continue; }
    const status = playerStatus[questId] ?? null;
    if (status === "active" || status === "completed" || status === "rewarded") {
      unmarked.push({ questId, giverNpcId: giver,
        reason: "quest-" + status }); continue;
    }
    const pos = npcPositions[giver] ?? null;
    const hasPos = pos && [pos.x, pos.z].every(Number.isFinite);
    markers.push({ questId, giverNpcId: giver, marker: "available",
      title: q.title ?? null,
      position: hasPos ? { x: pos.x, y: Number.isFinite(pos.y) ? pos.y : null,
        z: pos.z, worldId: pos.worldId ?? null } : null,
      positionReason: hasPos ? null : "no-npc-position" });
  }
  return { ok: true, markers, unmarked,
    turnInMarked: false,
    turnInNote: "no turn-in state in tree; never marked" };
}
