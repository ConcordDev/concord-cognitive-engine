// server/migrations/536_comm_initiated_at_covering.js
// GB-1767 item 3: /api/emergents/graph/relationships?limit=600 took 152 s.
// computeRelationshipGraph runs `SELECT from_emergent_id, to_emergent_id,
// intent, status, initiated_at FROM emergent_communications ORDER BY
// initiated_at DESC LIMIT ?` with no WHERE, and there is no index on
// initiated_at alone — migration 488's idx_comm_from_time
// (from_emergent_id, initiated_at) cannot serve a bare ORDER BY
// initiated_at (its leading column is from_emergent_id), so the query
// full-scans + sorts the whole table on every call. This covering index
// puts initiated_at first (so the ORDER BY walks the index in order) and
// includes every selected column, so the query is answered from the index
// alone with no table lookups. The code cure (TTL-cached graph, names
// only for connected ids) rides separately; this migration ships alone
// per the GB-1767 routing constraints.

export function up(db) {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emergent_communications'").get();
  if (!has) return;
  db.exec("CREATE INDEX IF NOT EXISTS idx_comm_initiated_at_covering ON emergent_communications(initiated_at, from_emergent_id, to_emergent_id, intent, status)");
}

export function down(db) {
  db.exec("DROP INDEX IF EXISTS idx_comm_initiated_at_covering");
}

export const description = "Covering (initiated_at, from_emergent_id, to_emergent_id, intent, status) index for the relationship-graph ORDER BY initiated_at query";
