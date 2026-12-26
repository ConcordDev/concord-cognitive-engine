
// SY-G13 gathering nodes, all lands (registry + pure gather logic over
// the REAL world_resource_nodes shape, migration 063: node_type in
// ore_vein/tree/herb/stone/crystal/fuel/spring, resource_id, biome, x/y/z,
// quantity_remaining/max_quantity, quality, difficulty, respawn_hours,
// respawn_at, is_depleted). Land ids are the real content/world dirs.
// Tool compatibility and GATHER_RANGE=12 cite server/lib/world-gathering.js
// (TOOL_COMPAT / GATHER_RANGE); yield estimation reuses its estimateYield
// when the caller supplies tool/skill, and depletion/respawn mirrors
// gatherFromNode (respawn_at = now + respawn_hours*3600). Placement is
// seeder/editor work, labelled: this registry validates rows, it never
// places nodes or invents yields for uncatalogued resources.
// Behind cf.gear.gatheringNodes (default OFF).
export const LANDS = Object.freeze(["concordia-hub", "fantasy", "cyber",
  "crime", "superhero", "tunya", "sere", "sovereign-ruins",
  "lattice-crucible", "concord-link-frontier"]);
export const NODE_TYPES = Object.freeze(
  ["ore_vein", "tree", "herb", "stone", "crystal", "fuel", "spring"]);
export const GATHER_RANGE = 12; // world-gathering.js GATHER_RANGE metres
export const TOOL_COMPAT = Object.freeze({ // world-gathering.js TOOL_COMPAT
  axe: ["tree"], pickaxe: ["ore_vein", "stone", "crystal", "fuel"],
  sickle: ["herb", "soil"], hands: ["herb", "soil", "spring"],
  bucket: ["spring", "soil"], drill: ["ore_vein", "crystal", "fuel"],
});
export function validateNode(row) {
  if (!row?.id) return { ok: false, reason: "missing-node-id" };
  if (!LANDS.includes(row.world_id))
    {return { ok: false, reason: "unknown-land", world_id: row.world_id ?? null,
      note: "land ids are content/world dirs; unlisted land is not invented" };}
  if (!NODE_TYPES.includes(row.node_type))
    {return { ok: false, reason: "unknown-node-type", node_type: row.node_type ?? null };}
  if (!row.resource_id) return { ok: false, reason: "missing-resource-id" };
  if (![row.x, row.y, row.z].every(Number.isFinite))
    {return { ok: false, reason: "missing-position",
      note: "placement is seeder/editor work (labelled); registry never places" };}
  return { ok: true, node: { ...row,
    quantity_remaining: row.quantity_remaining ?? 100,
    max_quantity: row.max_quantity ?? 100,
    respawn_hours: row.respawn_hours ?? 24,
    is_depleted: row.is_depleted ?? 0, respawn_at: row.respawn_at ?? null } };
}
export function createNodeRegistry(rows = []) {
  const nodes = new Map(), rejected = [], byLand = {};
  for (const row of rows) {
    const v = validateNode(row);
    if (!v.ok) { rejected.push({ id: row?.id ?? null, reason: v.reason }); continue; }
    if (nodes.has(v.node.id)) {
      rejected.push({ id: v.node.id, reason: "duplicate-node-id" }); continue;
    }
    nodes.set(v.node.id, v.node);
    byLand[v.node.world_id] = (byLand[v.node.world_id] ?? 0) + 1;
  }
  return { nodes, rejected, byLand,
    landsCovered: Object.keys(byLand).sort(),
    landsMissing: LANDS.filter((l) => !byLand[l]) };
}
export function nodeState(node, nowSec) {
  if (node.is_depleted || node.quantity_remaining <= 0) {
    if (node.respawn_at !== null && nowSec >= node.respawn_at)
      {return { state: "respawned", quantity: node.max_quantity };}
    return { state: "depleted", respawnAt: node.respawn_at,
      respawnInSec: node.respawn_at === null ? null
        : Math.max(0, node.respawn_at - nowSec) };
  }
  return { state: "available", quantity: node.quantity_remaining };
}
/** Pure gather step mirroring gatherFromNode semantics. amount is the
 *  caller's estimateYield result (real yield math stays there); this
 *  layer enforces tool/range/depletion and computes the new row state. */
export function gatherStep(node, { tool = "hands", amount, playerPos = null,
  nowSec } = {}) {
  const compat = TOOL_COMPAT[tool];
  if (!compat) return { ok: false, reason: "unknown-tool", tool };
  if (!compat.includes(node.node_type))
    {return { ok: false, reason: "tool-incompatible", tool, node_type: node.node_type,
      unarmedNote: "world-gathering: unarmed soft nodes only, 50% penalty there" };}
  if (playerPos) {
    const d = Math.hypot(playerPos.x - node.x, playerPos.z - node.z);
    if (d > GATHER_RANGE)
      {return { ok: false, reason: "out-of-range", distance: Math.round(d * 10) / 10,
        range: GATHER_RANGE };}
  }
  const st = nodeState(node, nowSec);
  if (st.state === "depleted")
    {return { ok: false, reason: "depleted", respawnAt: st.respawnAt };}
  const available = st.quantity;
  if (!Number.isInteger(amount) || amount <= 0)
    {return { ok: false, reason: "invalid-amount",
      note: "amount comes from world-gathering estimateYield, not invented here" };}
  const taken = Math.min(amount, available);
  const remaining = available - taken;
  const depleted = remaining <= 0;
  return { ok: true, resource_id: node.resource_id, taken,
    partial: taken < amount,
    node: { ...node, quantity_remaining: remaining,
      is_depleted: depleted ? 1 : 0,
      respawn_at: depleted ? nowSec + node.respawn_hours * 3600 : null } };
}
