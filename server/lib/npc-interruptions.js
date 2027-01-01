/**
 * What breaks into a person's day. Everyone keeps their day (npc-day.js) until something happens to them or near
 * them: a shopkeeper who is robbed stops to see what is gone, the nearest guards come, people who saw a killing get
 * away and the dead one's family keep vigil. Each interruption has a reason and an end, and when it ends the simulator
 * walks them back to wherever their day has got to. All of it follows from who they are and what happened; no model
 * is asked. Times are world hours, one real minute each.
 */
import { WORLD_CLOCK_CONSTANTS } from "./world-clock.js";
import { isPeopleArchetype } from "./npc-kind.js";
import { mirrorToGateways } from "./gateway-fanout.js";
import { tryRecordConsequence } from "./world-consequence.js";

const HOUR = WORLD_CLOCK_CONSTANTS.dayLengthMs / 24;

/** What people do, for how long, and how much it outweighs. `where`: stay put, the scene, home, or away from it. */
export const REACTIONS = {
  talk:       { activity: "socialize", place: "plaza", hours: 1, weight: 1, where: "here" },
  thank:      { activity: "socialize", place: "plaza", hours: 1, weight: 2, where: "here" },
  take_stock: { activity: "craft", place: "workplace", hours: 3, weight: 3, where: "scene" },
  get_away:   { activity: "wander", place: "plaza", hours: 2, weight: 4, where: "away" },
  answer:     { activity: "patrol", place: "plaza", hours: 3, weight: 5, where: "scene" },
  hide:       { activity: "rest", place: "home", hours: 6, weight: 6, where: "home" },
  mourn:      { activity: "commune", place: "plaza", hours: 12, weight: 7, where: "scene" },
};

/** What happened, and how it lands on the one it happened to, their family, the guards nearby and whoever saw it. */
export const EVENTS = {
  talk:     { target: "talk" },
  gift:     { target: "thank", record: "gift", importance: 0.35 },
  defended: { target: "thank", record: "kindness", importance: 0.5 },
  robbed:   { target: "take_stock", guards: "answer" },
  broke_in: { target: "take_stock", guards: "answer" },
  attacked: { target: "hide", guards: "answer", seen: "get_away", record: "assault", importance: 0.6 },
  killed:   { kin: "mourn", guards: "answer", seen: "get_away" },
};

const FIGHTERS = /guard|soldier|sheriff|knight|warrior|warlord|watch|sentinel|officer|captain|ranger|militia/;
const SEEN_M = 30, GUARDS_COME_M = 150, GUARDS_SENT = 2, AWAY_M = 45;

const rows = (db, sql, ...args) => { try { return db.prepare(sql).all(...args); } catch { return []; } };
const json = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };
const isPerson = (n) => !!n && !n.is_dead && (n.spawn_method === "authored" || isPeopleArchetype(n.archetype));
const isFighter = (n) => FIGHTERS.test(String(n.archetype || "").toLowerCase());
const metres = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function whereIs(n) {
  const at = json(n.current_location), ok = Number.isFinite(at.x) && Number.isFinite(at.z);
  return ok ? { x: at.x, z: at.z } : { x: Number(n.x) || 0, z: Number(n.z) || 0 };
}

/** The building a room is in, and the people who live or work there. */
export function peopleOfRoom(db, roomId) {
  const place = rows(db, "SELECT b.id, b.x, b.z FROM building_rooms r JOIN world_buildings b ON b.id = r.building_id WHERE r.id = ?", roomId)[0];
  if (!place) return { scene: null, people: [] };
  const people = rows(db, "SELECT npc_id AS id FROM npc_jobs WHERE work_building_id = ? LIMIT 3", place.id);
  return { scene: { x: place.x, z: place.z }, people: (people.length ? people : rows(db, "SELECT id FROM world_npcs WHERE home_building_id = ? AND is_dead = 0 LIMIT 3", place.id)).map((p) => p.id) };
}

/**
 * Something happened. Work out whose day it breaks and keep it, then tell the players there at once.
 * @param {{worldId: string, what: keyof EVENTS, targetIds?: string[], actorId?: string, actorKind?: string, at?: {x:number,z:number}, now?: number}} event
 * @returns {{npcId: string, reason: string}[]} whose day was broken, and what they are doing about it. Never throws.
 */
export function breakTheDay(db, { worldId, what, targetIds = [], actorId = null, actorKind = "player", at = null, now = Date.now() } = {}) {
  const event = EVENTS[what];
  if (!db || !worldId || !event) return [];
  try {
    const targets = targetIds.map((id) => db.prepare("SELECT * FROM world_npcs WHERE id = ? AND world_id = ?").get(id, worldId)).filter(Boolean);
    // Hunting an animal or fighting a monster is not a crime against anyone.
    if (targetIds.length && !targets.some((n) => isPerson({ ...n, is_dead: 0 }))) return [];
    const scene = Number.isFinite(at?.x) && Number.isFinite(at?.z) ? at : targets[0] && whereIs(targets[0]);
    if (!scene) return [];
    const plan = new Map(), give = (n, reason) => { if (reason && n.id !== actorId && isPerson(n) && !plan.has(n.id)) plan.set(n.id, { n, reason }); };

    for (const n of targets) give(n, what === "attacked" && (n.is_immortal || isFighter(n)) ? "answer" : event.target);
    if (event.kin) {
      const close = (id) => rows(db, `SELECT n.* FROM npc_relationships r JOIN world_npcs n ON n.id = r.npc_id
        WHERE r.related_id = ? AND r.rel_type <> 'rival' AND n.world_id = ? AND n.is_dead = 0 LIMIT 12`, id, worldId);
      for (const n of targets.flatMap((dead) => close(dead.id))) give(n, event.kin);
    }
    if (event.guards || event.seen) {
      const near = rows(db, "SELECT * FROM world_npcs WHERE world_id = ? AND is_dead = 0 AND x BETWEEN ? AND ? AND z BETWEEN ? AND ? LIMIT 400",
        worldId, scene.x - GUARDS_COME_M, scene.x + GUARDS_COME_M, scene.z - GUARDS_COME_M, scene.z + GUARDS_COME_M)
        .filter((n) => n.id !== actorId && isPerson(n)).map((n) => ({ n, d: metres(whereIs(n), scene) })).sort((a, b) => a.d - b.d);
      for (const { n } of near.filter((p) => isFighter(p.n) && p.d <= GUARDS_COME_M).slice(0, GUARDS_SENT)) give(n, event.guards);
      // The founders don't run from anything.
      for (const { n } of near.filter((p) => !isFighter(p.n) && !p.n.is_immortal && p.d <= SEEN_M)) give(n, event.seen);
    }

    const keep = db.prepare(`INSERT INTO npc_interruptions (npc_id, world_id, reason, cause, weight, actor_kind, actor_id, activity_kind, location_kind, target_x, target_z, began_at, ends_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(npc_id) DO UPDATE SET world_id = excluded.world_id, reason = excluded.reason, cause = excluded.cause, weight = excluded.weight, actor_kind = excluded.actor_kind,
        actor_id = excluded.actor_id, activity_kind = excluded.activity_kind, location_kind = excluded.location_kind, target_x = excluded.target_x, target_z = excluded.target_z,
        began_at = excluded.began_at, ends_at = excluded.ends_at`);
    const last = db.prepare("SELECT * FROM npc_interruptions WHERE npc_id = ? AND ends_at > ?"), longer = db.prepare("UPDATE npc_interruptions SET ends_at = ? WHERE npc_id = ?");
    const broken = [];
    db.transaction(() => {
      db.prepare("DELETE FROM npc_interruptions WHERE world_id = ? AND ends_at <= ?").run(worldId, now);
      for (const { n, reason } of plan.values()) {
        const r = REACTIONS[reason], open = last.get(n.id, now), ends = now + r.hours * HOUR;
        // The same thing still going on (another blow, another line of talk) only makes it last; nothing lighter takes over.
        if (open && open.reason === reason && open.actor_id === actorId) { longer.run(ends, n.id); continue; }
        if (open && open.weight > r.weight) continue;
        const to = spotFor(db, n, r.where, scene);
        keep.run(n.id, worldId, reason, what, r.weight, actorKind, actorId, r.activity, r.place, to.x, to.z, now, ends);
        broken.push({ npcId: n.id, reason, activity: r.activity, place: r.place, x: to.x, z: to.z, faction: n.faction || null });
      }
    })();
    if (!broken.length) return [];
    if (event.record && targets[0]) tryRecordConsequence(db, { worldId, actorKind, actorId: actorId || "unknown", action: event.record, targetKind: "npc", targetId: targets[0].id, location: `${Math.round(scene.x)},${Math.round(scene.z)}`, witnesses: broken.filter((b) => b.npcId !== targets[0].id).map((b) => b.npcId), importance: event.importance, createdAt: now });
    tell(worldId, broken);
    return broken.map(({ npcId, reason }) => ({ npcId, reason }));
  } catch { return []; /* a build without the table: days simply aren't interrupted */ }
}

const near1 = (v) => Math.round(v * 10) / 10;
function spotFor(db, n, where, scene) {
  const here = whereIs(n);
  if (where === "here") return { x: near1(here.x), z: near1(here.z) };
  const dx = here.x - scene.x, dz = here.z - scene.z, d = Math.hypot(dx, dz);
  // Straight away from it. Someone standing right on the spot goes a way of their own.
  const turn = [...String(n.id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) * Math.PI / 180, way = d > 1 ? { x: dx / d, z: dz / d } : { x: Math.cos(turn), z: Math.sin(turn) };
  if (where === "scene") return { x: near1(scene.x + Math.cos(turn) * 3), z: near1(scene.z + Math.sin(turn) * 3) };
  const home = where === "home" && n.home_building_id ? rows(db, "SELECT x, z FROM world_buildings WHERE id = ?", n.home_building_id)[0] : null;
  return home ? { x: home.x, z: home.z } : { x: near1(scene.x + way.x * AWAY_M), z: near1(scene.z + way.z * AWAY_M) };
}

function tell(worldId, broken) {
  try {
    const body = { worldId, count: broken.length, transitions: broken };
    globalThis._concordREALTIME?.io?.to(`world:${worldId}`).emit("npc:activity-batch", body);
    mirrorToGateways("npc:activity-batch", body, { worldId });
  } catch { /* nobody to tell */ }
}

/** Who is interrupted in a world right now, as stops the simulator can walk them to. Only reads: a world's simulator may run in its own process. */
export function interruptionsIn(db, worldId, now = Date.now()) {
  const open = new Map();
  try {
    for (const r of db.prepare("SELECT * FROM npc_interruptions WHERE world_id = ? AND ends_at > ?").all(worldId, now)) {
      open.set(r.npc_id, { key: `${r.reason}|${r.began_at}`, reason: r.reason, activity_kind: r.activity_kind, location_kind: r.location_kind, x: r.target_x, z: r.target_z });
    }
  } catch { /* a build without the table */ }
  return open;
}

const IN_WORDS = {
  take_stock: { robbed: "You have just been robbed and are finding out what is gone.", broke_in: "Someone has just broken in and you are finding out what is gone." },
  get_away: { attacked: "You just saw someone attacked and are getting away from it.", killed: "You just saw someone killed and are getting away from it." },
  answer: { attacked: "You have come because someone was attacked here.", killed: "You have come because someone was killed here.", robbed: "You have come because of a theft here.", broke_in: "You have come because of a break-in here." },
  hide: { attacked: "You were just attacked and are keeping out of sight." }, mourn: { killed: "Someone close to you has just been killed and you are keeping vigil." },
};
/** What has just happened to them, in a sentence for their dialogue, or null. */
export function whatJustHappened(db, npcId, now = Date.now()) {
  const r = rows(db, "SELECT reason, cause, actor_id FROM npc_interruptions WHERE npc_id = ? AND ends_at > ?", npcId, now)[0];
  const words = r && IN_WORDS[r.reason]?.[r.cause];
  return words ? { words, reason: r.reason, actorId: r.actor_id } : null;
}
