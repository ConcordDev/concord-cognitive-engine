/**
 * Ties the written cast to the platform's shared records. Each has one identity in emergent_registry (linked from
 * world_npcs.npc_emergent_id) and one record of their life in the library, written once. Only big moments are added to
 * it, a few at most, so a busy world can't fill the library.
 *
 * The identity is a resident's: `active` stays 0, because every active row is loaded into the thinking loops, and the
 * cast lives by its day (npc-day.js), not by asking a model. Records say nothing a player shouldn't read: no secrets
 * from the character's file, and a player is only ever "a player".
 */
import { npcNameFromRow } from "./npc-name.js";
import { DETERMINISTIC, recordMaker } from "./dtu-write-guard.js";

export const RECORD_TYPE = "concordia_character";
export const MOMENTS_KEPT = 20;
const BIG = 0.6;
export const identityOf = (npcId) => `concordia:${npcId}`;
export const recordOf = (npcId) => `concordia_life:${npcId}`;

const plain = (text) => String(text || "").replace(/_/g, " ").trim();
const parse = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };

/** Give every living written character their identity and record. Safe at every start: only what is missing is written. */
export function enrolCast(db, now = Date.now()) {
  try {
    const waiting = db.prepare("SELECT n.*, w.name AS world_name FROM world_npcs n LEFT JOIN worlds w ON w.id = n.world_id WHERE n.spawn_method = 'authored' AND n.npc_emergent_id IS NULL AND COALESCE(n.is_dead, 0) = 0").all();
    if (!waiting.length) return { ok: true, enrolled: 0 };
    const identity = db.prepare(`INSERT INTO emergent_registry (emergent_id, name, role, instance_scope, capabilities_json, origin, district, active, state, created_at, updated_at)
      VALUES (?, ?, ?, 'concordia', '[]', 'concordia', ?, 0, 'resident', ?, ?) ON CONFLICT(emergent_id) DO UPDATE SET name = excluded.name, role = excluded.role, district = excluded.district, updated_at = excluded.updated_at`);
    const record = db.prepare("INSERT OR IGNORE INTO dtus (id, type, title, creator_id, data, skill_level, total_experience, created_at) VALUES (?, ?, ?, 'system', ?, 1, 0, unixepoch())");
    const link = db.prepare("UPDATE world_npcs SET npc_emergent_id = ? WHERE id = ?");
    db.transaction(() => {
      for (const n of waiting) {
        const name = npcNameFromRow(n), trade = plain(parse(n.state).occupation || n.archetype), world = n.world_name || plain(n.world_id);
        const body = `${name}, ${trade} in ${world}${n.faction && n.faction !== "neutral" ? `, of ${plain(n.faction)}` : ""}.`;
        identity.run(identityOf(n.id), name, n.archetype || null, n.world_id, now, now);
        record.run(recordOf(n.id), RECORD_TYPE, name, JSON.stringify({ kind: RECORD_TYPE, npc_id: n.id, world_id: n.world_id, identity: identityOf(n.id), body, moments: [] }));
        recordMaker(db, recordOf(n.id), DETERMINISTIC, body);
        link.run(identityOf(n.id), n.id);
      }
    })();
    return { ok: true, enrolled: waiting.length };
  } catch (err) { return { ok: false, reason: String(err?.message || err) }; }
}

const DONE_TO = { kill: "was killed by", assault: "was attacked by", theft: "was robbed by", crime: "was wronged by", kindness: "was defended by", gift: "was given something by", betrayal: "was betrayed by", insult: "was insulted by", romance: "grew close to", alliance: "made an alliance with" };
const DID_TO = { kill: "killed", assault: "attacked", theft: "robbed", crime: "wronged", kindness: "defended", gift: "gave something to", betrayal: "betrayed", insult: "insulted", romance: "grew close to", alliance: "made an alliance with" };

/** Write a big thing that happened into the lives it happened to. Returns how many records it went into. Never throws. */
export function recordMoment(db, { id, action, actorKind, actorId, targetKind, targetId, importance = 0, at = Date.now() }) {
  if (!(Number(importance) >= BIG) || !DONE_TO[action]) return 0;
  const called = (kind, who) => {
    if (kind !== "npc") return kind === "player" || kind === "user" ? "a player" : "someone";
    const row = db.prepare("SELECT * FROM world_npcs WHERE id = ?").get(who);
    return row ? npcNameFromRow(row) : "someone";
  };
  let written = 0;
  try {
    for (const [npcId, line] of [[targetKind === "npc" && targetId, () => `${DONE_TO[action]} ${called(actorKind, actorId)}`], [actorKind === "npc" && actorId, () => `${DID_TO[action]} ${called(targetKind, targetId)}`]]) {
      const row = npcId && db.prepare("SELECT data FROM dtus WHERE id = ? AND type = ?").get(recordOf(npcId), RECORD_TYPE);
      if (!row) continue;
      const data = parse(row.data), moments = Array.isArray(data.moments) ? data.moments : [];
      if (moments.some((m) => m.id === id)) continue;
      moments.push({ id, at, importance: Number(importance), what: line() });
      // Full: the smallest goes, the older of two alike.
      if (moments.length > MOMENTS_KEPT) moments.splice(moments.reduce((low, m, i) => (m.importance < moments[low].importance ? i : low), 0), 1);
      db.prepare("UPDATE dtus SET data = ? WHERE id = ?").run(JSON.stringify({ ...data, moments }), recordOf(npcId));
      written++;
    }
  } catch { /* a build without the library */ }
  return written;
}
