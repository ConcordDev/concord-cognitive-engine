/**
 * Live NPCs for Unity / Godot world:snapshot.
 * Same rows GET /api/worlds/:worldId/npcs reads — presentation, not a second sim.
 * Missing tables return [] (honest empty), never fabricated citizens.
 */

function parseJson(v, fallback) {
  if (v == null || v === "") return fallback;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

/** The fullest of these reads that this database can answer; a minimal build lacks some tables. */
function firstThatRuns(db, reads, ...args) {
  for (const sql of reads) { try { return db.prepare(sql).all(...args); } catch { /* try the next */ } }
  return [];
}

export function listNpcsForGatewaySnapshot(db, worldId, { limit = 48 } = {}) {
  if (!db || typeof db.prepare !== "function" || !worldId) return [];
  const cap = Math.min(64, Math.max(1, Number(limit) || 48));
  // The written cast first: the cap used to go to whoever was oldest, which was mostly animals.
  const rows = firstThatRuns(db, [`
      SELECT n.id, n.archetype, n.npc_type, n.faction, n.current_location, n.state,
             r.activity_kind AS routine_activity_kind
        FROM world_npcs n
        LEFT JOIN npc_routine_state r ON r.npc_id = n.id
       WHERE n.world_id = ? AND n.is_dead = 0
       ORDER BY (n.spawn_method IS 'authored') DESC, n.created_at ASC
       LIMIT ?`, `
      SELECT n.id, n.archetype, n.npc_type, n.faction, n.current_location, n.state,
             r.activity_kind AS routine_activity_kind
        FROM world_npcs n
        LEFT JOIN npc_routine_state r ON r.npc_id = n.id
       WHERE n.world_id = ? AND n.is_dead = 0
       ORDER BY n.created_at ASC
       LIMIT ?`, `
      SELECT id, archetype, npc_type, faction, current_location, state
        FROM world_npcs
       WHERE world_id = ? AND is_dead = 0
       LIMIT ?`], worldId, cap);
  return rows.map((r) => {
    const state = parseJson(r.state, {});
    const loc = parseJson(r.current_location, { x: 0, y: 0, z: 0 });
    const x = Number(loc.x) || 0;
    const y = Number(loc.y) || 0;
    const z = Number(loc.z) || 0;
    const name = state.name || r.archetype || `${r.npc_type || "npc"}-${String(r.id || "").slice(0, 4)}`;
    const title = state.occupation || r.archetype || r.npc_type || "citizen";
    return {
      id: r.id,
      name,
      title,
      faction: r.faction || null,
      activity: r.routine_activity_kind || state.currentActivity || null,
      x, y, z,
    };
  });
}

/**
 * A world's living, named residents for the game clients' population
 * (`npc:residents` on /unity-ws and /godot-ws). Clients bind these people to
 * their own homes and stalls by job. Positions stay client-side because each
 * client lays the city out its own way.
 *
 * narrative_context.secret is never read here: secrets are for authors and
 * branch conditions, not for anything a player's client can see. Only the
 * public backstory goes out, trimmed.
 */
export function listResidentsForGateway(db, worldId, { limit = 64 } = {}) {
  if (!db || typeof db.prepare !== "function" || !worldId) return [];
  const cap = Math.min(200, Math.max(1, Number(limit) || 64));
  const rows = firstThatRuns(db, [`
      SELECT n.id, n.faction, COALESCE(j.job_type, n.job_type) AS job_type, r.activity_kind AS doing, n.current_activity, n.state, n.narrative_context
        FROM world_npcs n
        LEFT JOIN npc_routine_state r ON r.npc_id = n.id
        LEFT JOIN npc_jobs j ON j.npc_id = n.id
       WHERE n.world_id = ? AND n.is_dead = 0
         AND json_extract(n.state, '$.name') IS NOT NULL
         AND COALESCE(n.archetype, '') NOT LIKE 'creature:%'
       ORDER BY (n.spawn_method IS 'authored') DESC, (COALESCE(j.job_type, n.job_type, 'generic') = 'generic') ASC, n.id ASC
       LIMIT ?`, `
      SELECT id, faction, job_type, current_activity, state, narrative_context
        FROM world_npcs
       WHERE world_id = ? AND is_dead = 0
         AND json_extract(state, '$.name') IS NOT NULL
       ORDER BY (job_type IS NULL OR job_type = 'generic') ASC, id ASC
       LIMIT ?`], worldId, cap);
  return rows.map((r) => {
    const state = parseJson(r.state, {});
    const story = parseJson(r.narrative_context, {});
    const backstory = typeof story.backstory === "string" ? story.backstory.slice(0, 280) : "";
    return {
      id: r.id,
      name: String(state.name),
      job: r.job_type || "generic",
      activity: r.doing || r.current_activity || state.currentActivity || null,
      faction: r.faction || null,
      backstory,
    };
  });
}
