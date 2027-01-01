/**
 * Kernel DB density for a living world. Authored rows only — never mints
 * citizens, vehicles, or buildings that are not already owned by a seeder.
 *
 * Buildings stay owned by world-seeder.js. NPC rows stay owned by
 * content-seeder.js. This pass fills the gaps those two leave: hub
 * world_buildings via the existing writer, npc_routine_state / npc_schedules
 * from authored daily_schedule, and an honest vehicle skip when no catalog.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedWorldContent } from "./world-seeder.js";
import { planWorld, stopIndexAt, STOP_HOURS } from "./npc-day.js";
import { getWorldHour } from "./world-clock.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTENT = join(HERE, "../../content");
const DEFAULT_WORLD = "concordia-hub";

const _done = new Set();

function readJson(rel) {
  const p = join(CONTENT, rel);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")); }
  catch { return null; }
}

function authoredNpcFiles(worldId) {
  const out = [];
  const push = (arr, fallbackWorld) => {
    if (!Array.isArray(arr)) return;
    for (const npc of arr) {
      if (!npc?.id) continue;
      out.push({ ...npc, world_id: npc.world_id || fallbackWorld });
    }
  };
  if (worldId === DEFAULT_WORLD) push(readJson("world/npcs.json"), DEFAULT_WORLD);
  const folder = worldId === DEFAULT_WORLD ? "concordia-hub" : worldId;
  push(readJson(`world/${folder}/npcs.json`), worldId);
  push(readJson(`world/${folder}/npcs-extra.json`), worldId);
  return out.filter((n) => (n.world_id || worldId) === worldId);
}

function authoredNpcIds(worldId) {
  return authoredNpcFiles(worldId).map((n) => n.id);
}

function count(db, sql, ...args) {
  try { return Number(db.prepare(sql).get(...args)?.n || 0); }
  catch { return 0; }
}

/** Everyone's standing day (npc-day.js), and where that puts them right now. */
function seedRoutines(db, worldId, npcs) {
  const written = new Map(npcs.map((n) => [n.id, n.daily_schedule])), days = planWorld(db, worldId, { scheduleOf: (id) => (written.has(id) ? written.get(id) || null : undefined) });
  const block = stopIndexAt(getWorldHour()), now = Math.floor(Date.now() / 1000);
  try {
    const put = db.prepare(`
      INSERT OR IGNORE INTO npc_routine_state (
        npc_id, current_block, activity_kind, location_kind,
        target_x, target_z, started_at, expected_end_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [id, day] of days) { const s = day[block]; put.run(id, block, s.activity_kind, s.location_kind, s.x, s.z, now, now + STOP_HOURS * 60); }
  } catch { /* a minimal build without the table */ }
}

function seedVehicles(db, worldId) {
  const folder = worldId === DEFAULT_WORLD ? "concordia-hub" : worldId;
  const catalog = readJson(`world/${folder}/vehicles.json`);
  if (!Array.isArray(catalog) || catalog.length === 0) {
    return { vehicles: 0, skipped: true, reason: "no_authored_vehicles" };
  }
  let vehicles = 0;
  for (const v of catalog) {
    if (!v?.id || !v?.kind) continue;
    try {
      db.prepare(`
        INSERT OR IGNORE INTO world_vehicles
          (id, world_id, kind, owner_kind, owner_id, pos_x, pos_y, pos_z, heading)
        VALUES (?, ?, ?, 'realm', ?, ?, ?, ?, ?)
      `).run(
        v.id, worldId, v.kind, v.owner_id || worldId,
        Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0, Number(v.heading) || 0,
      );
      vehicles++;
    } catch { /* kind CHECK / missing table */ }
  }
  return { vehicles, skipped: false };
}

/**
 * Idempotent density pass for one world. Safe on kernel-only DBs (missing
 * tables → zeros + reasons, never fabricated rows).
 */
export function seedWorldDensity(db, worldId = DEFAULT_WORLD) {
  if (!db) return { ok: false, reason: "no_db" };
  const key = String(worldId || DEFAULT_WORLD);
  const authored = authoredNpcFiles(key);
  const authoredIds = authored.map((n) => n.id);

  let vehicleInfo = { skipped: true, reason: "no_authored_vehicles" };
  if (!_done.has(key)) {
    try {
      seedWorldContent(db, key, "standard");
    } catch { /* world_buildings optional on kernel-only DBs */ }
    vehicleInfo = seedVehicles(db, key);
    _done.add(key);
  }
  seedRoutines(db, key, authored);

  const npcs = count(db, `SELECT COUNT(*) AS n FROM world_npcs WHERE world_id = ? AND is_dead = 0`, key);
  const quests = count(db, `SELECT COUNT(*) AS n FROM world_quests WHERE world_id = ?`, key);
  const buildingRows = count(db, `SELECT COUNT(*) AS n FROM world_buildings WHERE world_id = ?`, key);

  const out = {
    ok: true,
    worldId: key,
    npcs,
    authoredNpcs: authoredIds.length,
    buildings: buildingRows,
    quests,
    routines: count(db, `SELECT COUNT(*) AS n FROM npc_routine_state`),
    vehicles: count(db, `SELECT COUNT(*) AS n FROM world_vehicles WHERE world_id = ?`, key),
    vehiclesSkipped: !!vehicleInfo.skipped,
    vehicleReason: vehicleInfo.reason || null,
    invented: false,
    cached: _done.has(key),
  };
  return out;
}

export function densitySeeded(worldId = DEFAULT_WORLD) {
  return _done.has(worldId);
}

export function authoredHubNpcIds() {
  return authoredNpcIds(DEFAULT_WORLD);
}

export default { seedWorldDensity, densitySeeded, authoredHubNpcIds };
