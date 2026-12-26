// server/lib/concordia-player-state.js
//
// P0-23 last safe world/position. The server persists where a player
// last safely stood so a relaunch returns there (±2 m acceptance is
// the client's Stand(); the row itself is exact). One row per user,
// overwritten on each save — this is a respawn anchor, not a history.
//
// Flag: FF_PLAYER_STATE (plan name; CONCORDIA_FF_PLAYER_STATE also
// honoured), default OFF. Flag off, the gateway answers
// {ok:false, reason:"flag_off"} and stores nothing.
//
// Corrupt rows (non-finite / out-of-range coordinates, bad world id —
// however they got there) never reach the client as a position: load
// answers state:null, reason:"corrupt_state", fallback:"canon_spawn"
// and the client stands at Canon.Spawn. The next save overwrites the
// corrupt row. No row at all is state:null, reason:"no_saved_state",
// same fallback. Positions are validated on save too, so a client
// cannot persist NaN/Infinity/teleport-to-1e9 anchors.

const WORLD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const PLAYER_STATE_LIMITS = Object.freeze({
  horizontal: 100000, // |x|, |z| metres from origin
  minY: -1000,
  maxY: 10000,
});

export function playerStateEnabled(env = process.env) {
  const raw = env?.FF_PLAYER_STATE ?? env?.CONCORDIA_FF_PLAYER_STATE;
  if (raw == null) return false;
  const v = String(raw).trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

export function ensurePlayerStateTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS concordia_player_state (
      user_id    TEXT PRIMARY KEY,
      world_id   TEXT NOT NULL,
      x          REAL NOT NULL,
      y          REAL NOT NULL,
      z          REAL NOT NULL,
      yaw        REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `);
}

function validWorldId(worldId) {
  return typeof worldId === "string" && WORLD_ID_RE.test(worldId);
}

function validPosition(p) {
  if (!p || typeof p !== "object") return false;
  const { x, y, z } = p;
  return [x, y, z].every((n) => typeof n === "number" && Number.isFinite(n))
    && Math.abs(x) <= PLAYER_STATE_LIMITS.horizontal
    && Math.abs(z) <= PLAYER_STATE_LIMITS.horizontal
    && y >= PLAYER_STATE_LIMITS.minY && y <= PLAYER_STATE_LIMITS.maxY;
}

function validYaw(yaw) {
  return yaw == null || (typeof yaw === "number" && Number.isFinite(yaw));
}

/**
 * Persist the last safe anchor for a user. userId always comes from
 * the authenticated socket, never from the payload.
 */
export function savePlayerState(db, userId, input = {}) {
  if (!db) return { ok: false, reason: "no_gateway", status: 503 };
  if (!userId || typeof userId !== "string") return { ok: false, reason: "missing_user", status: 400 };
  const { worldId, position, yaw } = input;
  if (!validWorldId(worldId)) return { ok: false, reason: "invalid_world", status: 400 };
  if (!validPosition(position) || !validYaw(yaw)) {
    return { ok: false, reason: "invalid_position", status: 400 };
  }
  ensurePlayerStateTable(db);
  db.prepare(`
    INSERT INTO concordia_player_state (user_id, world_id, x, y, z, yaw, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, unixepoch())
    ON CONFLICT(user_id) DO UPDATE SET
      world_id = excluded.world_id, x = excluded.x, y = excluded.y,
      z = excluded.z, yaw = excluded.yaw, updated_at = excluded.updated_at
  `).run(userId, worldId, position.x, position.y, position.z, yaw ?? 0);
  return {
    ok: true,
    state: { worldId, position: { x: position.x, y: position.y, z: position.z }, yaw: yaw ?? 0 },
  };
}

/**
 * Load the anchor. Missing/corrupt rows are honest nulls with the
 * canon-spawn fallback named, never a fabricated position.
 */
export function getPlayerState(db, userId) {
  if (!db) return { ok: false, reason: "no_gateway", status: 503 };
  if (!userId || typeof userId !== "string") return { ok: false, reason: "missing_user", status: 400 };
  ensurePlayerStateTable(db);
  const row = db.prepare(
    `SELECT world_id, x, y, z, yaw, updated_at FROM concordia_player_state WHERE user_id = ?`
  ).get(userId);
  if (!row) return { ok: true, state: null, reason: "no_saved_state", fallback: "canon_spawn" };
  const position = { x: row.x, y: row.y, z: row.z };
  if (!validWorldId(row.world_id) || !validPosition(position) || !validYaw(row.yaw)) {
    return { ok: true, state: null, reason: "corrupt_state", fallback: "canon_spawn" };
  }
  return {
    ok: true,
    state: { worldId: row.world_id, position, yaw: row.yaw ?? 0, updatedAt: row.updated_at },
  };
}
