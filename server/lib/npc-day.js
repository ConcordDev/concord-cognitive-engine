/**
 * One day per person. Everyone in a world has a standing day of eight three-hour stops, kept in
 * npc_schedules under STANDING_DAY. It is worked out from the day written for them in content/, or
 * from their trade's routine when none was written, and each stop is a real building in their world.
 * The simulator (npc-simulator.js) walks them through it on the world clock, so nothing here asks a
 * language model and the same person in the same world always gets the same day.
 */
import crypto from "node:crypto";
import { isPeopleArchetype } from "./npc-kind.js";
import { settlementCentre } from "./npc/purpose.js";
import { _internal as routines, normalizeActivityKind, normalizeLocationKind } from "./npc-routines.js";

/** The day_seed a standing day is kept under. Real days count from 1970, so 0 is free. */
export const STANDING_DAY = 0;
export const STOP_HOURS = 3;
export const stopIndexAt = (hour) => Math.floor((((hour % 24) + 24) % 24) / STOP_HOURS);

// Concordia's own names for the day, four hours each, numbered from 1. That day begins before dawn: people wake at
// Dominus, have supper at Penanus and sleep at Solnus. So its first hour is WAKING on the clock. Every other stop is
// written in ordinary clock hours, and so is a named one that isn't on the four-hour grid ("Freeus, 9 to 17").
const NAMED_HOURS = new Set(["dominus", "stratus", "freeus", "quartus", "penanus", "solnus", "easeus"]);
const WAKING = 3;

/** The clock hours [from, to) a written stop covers; `to` runs past 24 when it crosses midnight. Null if it has none in a 24-hour day. */
export function hoursOf(stop) {
  const [from, to] = Array.isArray(stop?.phase_hours) ? stop.phase_hours.map(Number) : [];
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= 24) return null;
  if (onNamedGrid(stop)) { const start = (from - 1 + WAKING) % 24; return [start, start + 4]; }
  const end = Math.min(to, 24);
  return [from, end <= from ? end + 24 : end];
}
const onNamedGrid = (stop) => NAMED_HOURS.has(String(stop.phase).toLowerCase()) && stop.phase_hours[0] % 4 === 1 && Number(stop.phase_hours[1]) === Number(stop.phase_hours[0]) + 3;

/**
 * The written stop for each of the eight blocks: the one covering most of it, or the one before it when the day has a gap.
 * Many characters have both a day in clock hours and one in named hours; the clock one is the more particular, so it goes first.
 */
export function writtenStops(schedule) {
  const stops = (Array.isArray(schedule) ? schedule : []).map((stop) => ({ stop, hours: hoursOf(stop) })).filter((s) => s.hours);
  if (!stops.length) return null;
  const allDay = (s) => s.hours[1] - s.hours[0] >= 20, kinds = [(s) => !allDay(s) && !onNamedGrid(s.stop), (s) => !allDay(s) && onNamedGrid(s.stop), allDay];
  const covers = ([from, to], start) => Math.max(0, Math.min(to, start + STOP_HOURS) - Math.max(from, start));
  const blocks = Array.from({ length: 8 }, (_, i) => {
    for (const kind of kinds) {
      let best = null, most = 0;
      for (const s of stops.filter(kind)) { const c = Math.max(covers(s.hours, i * STOP_HOURS), covers(s.hours, i * STOP_HOURS + 24)); if (c > most) { best = s; most = c; } }
      if (best) return best.stop;
    }
    return null;
  });
  for (let i = 0, held = blocks.findLast(Boolean); i < 8; i++) { if (blocks[i]) held = blocks[i]; else blocks[i] = held; }
  return blocks;
}

// What the writers' words mean. First match wins, so the order matters.
const DOING = [
  ["craft", /\b(sick|patients?|clinic|surger\w*|remed\w*|autops\w*|interviews?|diagnostics?|papers|bench|compos\w*)\b/], ["commune", /\b(chant\w*|warding|spirit|sacred|preach\w*)\b/],
  ["sleep", /\b(sleep\w*|asleep|bed|dreams?|dreaming)\b/], ["rest", /\b(supper|lunch\w*|dinner|dines?|dining|breakfast|meals?|eats?|eating|tea|coffee|routine|wakes|rises|settles|rest|rests|resting|naps?)\b/],
  ["train", /\b(train\w*|drills?|drilling|practi[cs]\w*|spar\w*|sharpening|weapons?|lessons?|tutoring|teach\w*)\b/],
  ["patrol", /\b(patrol\w*|watch\w*|guard\w*|rounds?|perimeter|sentry|scouts?|scouting|inspect\w*|tracking|escorts?)\b/],
  ["commune", /\b(pray\w*|ritual\w*|rites?|vigil|meditat\w*|bless\w*|offerings?|commun\w*|worship\w*|sky|ceremon\w*|mourns?|grief)\b/],
  ["trade", /\b(trad\w*|sell\w*|market|haggl\w*|wares|restock\w*|takings|errands?|stall|customers?|clients?|deals?|broker\w*|auction|shop\w*|buy\w*|deliver\w*|fencing|bets|rush)\b/],
  ["gather", /\b(gather\w*|harvest\w*|forag\w*|snares?|pelts?|dressing|herbs?|hunt\w*|fish\w*|scaveng\w*|salvag\w*|field|farm\w*|chores?|tends?|garden\w*)\b/],
  ["socialize", /\b(friends?|gossip\w*|famil\w*|visit\w*|audiences?|petition\w*|meets?|meetings?|council|talks?|calls?|receives?|debat\w*|mediat\w*|disputes?|drinks?|stories|sharing|hosts?|negotiat\w*|listens?|conversation\w*|peers|apprentices?|consults?|colleagues|squad|debrief|performance|performs?|matches|show)\b/],
  ["craft", /\b(craft\w*|forg\w*|shap\w*|work\w*|writ\w*|read\w*|stud\w*|research\w*|ledgers?|records?|catalog\w*|archiv\w*|index\w*|annotat\w*|review\w*|reconcil\w*|correspondence|reports?|notes|repair\w*|build\w*|maint\w*|surger\w*|clinic|sick|tools?|inventory|intake|design\w*|cod\w*|coordinat\w*|planning|plans?|runs?|counting|audit\w*|shift|pieces|briefing|session|operat\w*|focus)\b/],
  ["wander", /\b(walk\w*|wander\w*|roam\w*|drift\w*|travel\w*|moves?|moving|stroll\w*)\b/],
];
const PLACE = [
  ["home", /\b(home|house|quarters|room|rooms|residence|chambers?|apartment|penthouse|bedroom|bunk|tent|lodging|estate|hut)\b/], ["tavern", /\b(tavern|inn|bar|dining|kitchen|canteen|club|cafe|common|commons)\b/],
  ["market", /\b(market|stall|storefront|shop|bazaar|trading|caravan|wharf|dock|warehouse)\b/], ["temple", /\b(shrine|temple|sanctum|memorial|chapel|cathedral|altar|sanctuary)\b/],
  ["grove", /\b(grove|garden|glade|clearing|moonleaf)\b/], ["workplace", /\b(workshop|workplace|office|archive|clinic|infirmary|forge|lab|laboratory|library|study|post|precinct|barracks|hq|headquarters|tower|guild|college|academy|campus|engineering|compute|floor|vault|safe|executive|observation)\b/],
  ["plaza", /\b(plaza|square|court|gate|hall|assembly|council|throne|palace|street|streets|district|yard|circle)\b/],
  ["wilds", /\b(wilds?|outskirts|verge|perimeter|field|north|road|route|routes|path|paths|camp|ridge|ruins|patrol|forest|wood|thornwood|cove|spokes|frontier|varies|movement|rotating|rooftop|skyline)\b/],
];
const USUAL_PLACE = { sleep: "home", rest: "home", train: "plaza", craft: "workplace", gather: "wilds", trade: "market", commune: "temple", socialize: "tavern", patrol: "plaza", wander: "wilds" };
const words = (text) => String(text || "").toLowerCase().replace(/[_/-]+/g, " ");
const firstMatch = (table, text) => table.find(([, re]) => re.test(text))?.[0];

/** A written stop as the table stores it. Night hours spent resting are sleep. */
export function readStop(stop, block) {
  const act = words(stop.activity), place = words(stop.location), night = block <= 1 || block === 7;
  let activity_kind = firstMatch(DOING, act) || firstMatch([["commune", /shrine|temple/], ["trade", /market|stall/], ["craft", /workshop|archive|office|clinic/]], place) || "wander";
  if (activity_kind === "rest" && night && !/supper|dinner|meal|lunch|breakfast/.test(act)) activity_kind = "sleep";
  return { block_idx: block, activity_kind, location_kind: firstMatch(PLACE, place) || USUAL_PLACE[activity_kind], place };
}

// Trades that share another trade's day.
const SAME_DAY_AS = { merchant: "trader", broker: "trader", fixer: "trader", artisan: "default", blacksmith: "builder", engineer: "builder", soldier: "guard", sheriff: "guard", knight: "guard", detective: "guard", priest: "mystic", monk: "mystic", druid: "mystic",
  medic: "healer", doctor: "healer", street_doc: "healer", wanderer: "hunter", explorer: "hunter", scout: "hunter", villager: "laborer", citizen: "laborer", innkeeper: "cook", scientist: "scholar", mage: "scholar", warlord: "warrior" };

/** Eight stops for one person, before they are placed in the world. */
export function composeDay({ archetype, schedule = null, preoccupation = null } = {}) {
  const trade = String(archetype || "default").toLowerCase(), all = routines.ARCHETYPE_ROUTINES;
  const written = writtenStops(schedule);
  const day = written ? written.map(readStop) : (all[trade] || all[SAME_DAY_AS[trade]] || all.default).map((s, i) => ({ block_idx: i, activity_kind: s.activity, location_kind: s.location_kind, place: "" }));
  for (const o of routines.preoccupationOverrides(preoccupation)) day[o.block_idx] = { block_idx: o.block_idx, activity_kind: o.activity, location_kind: o.location_kind, place: "" };
  return day.map((s) => ({ ...s, activity_kind: normalizeActivityKind(s.activity_kind), location_kind: normalizeLocationKind(s.location_kind) }));
}

// The building that suits a written place, most particular first, then the ones that suit its kind.
const BUILDING_FOR_WORDS = [
  [/archive|records/, ["archive_hall", "library"]], [/library|study/, ["library", "archive_hall"]], [/clinic|infirmary|healer|surgery/, ["clinic"]], [/forge|smith/, ["forge", "workshop"]], [/courthouse|tribunal/, ["courthouse"]],
  [/council|throne|palace|chancell/, ["council_chamber", "city_hall"]], [/gate|watch|guard|barracks|precinct|perimeter/, ["watch_house"]], [/academy|college|campus|school/, ["academy", "schoolhouse"]], [/observat|spire|tower/, ["observatory"]],
  [/mine|shaft/, ["mineshaft"]], [/wharf|dock|harbou?r|pirate|cove/, ["tide_station"]], [/workshop|garage/, ["workshop", "atelier"]], [/lab|compute|engineering|server/, ["laboratory", "engineers_hall"]], [/garden|farm|field/, ["grange"]],
  [/bank|vault/, ["bank_house"]], [/news|press/, ["newsroom"]], [/studio|gallery/, ["atelier", "gallery_hall"]], [/office|hq|executive/, ["site_office", "city_hall"]], [/assembly|hall/, ["assembly_hall", "city_hall"]], [/auction/, ["auction_house"]],
];
const BUILDING_FOR_KIND = { workplace: ["workshop", "site_office", "construction_yard", "city_hall"], market: ["market", "trading_floor", "agora"], tavern: ["inn", "tavern", "forum_hall", "agora"], temple: ["sanctuary", "temple", "philosophy_porch"],
  grove: ["foresters_lodge", "grange", "sanctuary"], plaza: ["agora", "city_hall", "assembly_hall", "market"], home: ["house"], wilds: [] };

/** A steady number in [0, 1) from any text, so a person's spot never changes between restarts. */
const steady = (text, i = 0) => crypto.createHash("sha1").update(text).digest().readUInt32BE(i * 4) / 4294967296;

/** Where each stop is. Home and the job's building come first, then the nearest building that suits. */
export function placeDay(day, person, buildings) {
  const at = (id) => (id ? buildings.byId.get(id) : null), home = at(person.home_building_id), from = home || person.spawn || { x: 0, z: 0 };
  const nearest = (types) => { for (const t of types) { let best = null, d = Infinity; for (const b of buildings.byType.get(t) || []) { const e = (b.x - from.x) ** 2 + (b.z - from.z) ** 2; if (e < d) { best = b; d = e; } } if (best) return best; } return null; };
  return day.map((s) => {
    const key = `${person.id}|${s.location_kind}|${s.place}`, turn = steady(key) * Math.PI * 2;
    let b = null;
    if (s.location_kind === "home") b = home;
    else if (s.location_kind !== "wilds") {
      b = nearest(BUILDING_FOR_WORDS.find(([re]) => s.place && re.test(s.place))?.[1] || []);
      if (!b && s.location_kind === "workplace") b = at(person.work_building_id);
      b ||= nearest(BUILDING_FOR_KIND[s.location_kind] || []);
    }
    // Asleep indoors; otherwise a place of their own just outside the walls. The wilds are out past the houses.
    const out = b ? (s.activity_kind === "sleep" ? 0 : Math.max(b.width || 8, b.depth || 8) / 2 + 1.5 + steady(key, 1) * 4) : s.location_kind === "wilds" ? (buildings.middle.city ? 220 : 110) + steady(key, 1) * 60 : 4 + steady(key, 1) * 14;
    const c = b || (s.location_kind === "wilds" ? buildings.middle : from);
    return { block_idx: s.block_idx, activity_kind: s.activity_kind, location_kind: s.location_kind, x: Math.round((c.x + Math.cos(turn) * out) * 10) / 10, z: Math.round((c.z + Math.sin(turn) * out) * 10) / 10 };
  });
}

const read = (db, sql, ...args) => { try { return db.prepare(sql).all(...args); } catch { return []; } };
const json = (text) => { try { return JSON.parse(text) || null; } catch { return null; } };

/**
 * Work out everyone's day in one world and keep it in the table, writing only what changed.
 * @param {(npcId: string) => object[]|null|undefined} scheduleOf the written day for a character, null if none was
 *   written, undefined if the written cast isn't loaded here (then a written character keeps the day already stored)
 * @returns {Map<string, object[]>} person id to eight stops
 */
export function planWorld(db, worldId, { scheduleOf = () => null } = {}) {
  const people = read(db, "SELECT * FROM world_npcs WHERE world_id = ? AND COALESCE(is_dead, 0) = 0", worldId).filter((n) => n.spawn_method === "authored" || isPeopleArchetype(n.archetype)); // a written dark wizard has a day too
  const list = read(db, "SELECT id, building_type, x, z, width, depth FROM world_buildings WHERE world_id = ? AND state IN ('standing', 'damaged')", worldId);
  const byType = new Map();
  for (const b of list) { if (!byType.has(b.building_type)) byType.set(b.building_type, []); byType.get(b.building_type).push(b); }
  const buildings = { byId: new Map(list.map((b) => [b.id, b])), byType, middle: settlementCentre(db, worldId) };
  const work = new Map(read(db, "SELECT npc_id, work_building_id FROM npc_jobs WHERE world_id = ?", worldId).map((j) => [j.npc_id, j.work_building_id]));
  // What is on their mind: a loss of their own outweighs their faction's season. One with no source is the old sorrow
  // they were written with (npc-asymmetry.js), which their written day already knows about.
  const mind = new Map();
  for (const p of read(db, `SELECT p.npc_id, p.kind, p.narrative FROM npc_preoccupations p JOIN world_npcs n ON n.id = p.npc_id
    WHERE n.world_id = ? AND (p.fades_at IS NULL OR p.fades_at > unixepoch())
      AND (p.kind <> 'personal_loss' OR p.source_id IS NOT NULL) ORDER BY p.kind = 'personal_loss', p.established_at`, worldId)) mind.set(p.npc_id, p);

  const days = new Map(), stored = new Map();
  for (const r of read(db, "SELECT s.* FROM npc_schedules s JOIN world_npcs n ON n.id = s.npc_id WHERE n.world_id = ? AND s.day_seed = ? ORDER BY s.block_idx", worldId, STANDING_DAY)) {
    if (!stored.has(r.npc_id)) stored.set(r.npc_id, []);
    stored.get(r.npc_id).push({ block_idx: r.block_idx, activity_kind: r.activity_kind, location_kind: r.location_kind, x: r.target_x, z: r.target_z });
  }
  for (const n of people) {
    const written = scheduleOf(n.id);
    if (written === undefined && n.spawn_method === "authored" && stored.get(n.id)?.length === 8) { days.set(n.id, stored.get(n.id)); continue; }
    const spawn = json(n.spawn_location), day = composeDay({ archetype: n.archetype, schedule: written, preoccupation: mind.get(n.id) });
    days.set(n.id, placeDay(day, { id: n.id, home_building_id: n.home_building_id, work_building_id: work.get(n.id), spawn: { x: Number(spawn?.x) || 0, z: Number(spawn?.z) || 0 } }, buildings));
  }
  keepDays(db, worldId, days, mind, stored);
  return days;
}

function keepDays(db, worldId, days, mind, stored) {
  try {
    const same = (stops) => (stops || []).map((s) => `${s.activity_kind},${s.location_kind},${s.x},${s.z};`).join("");
    // One person, eight rows: the dated days from before, and the ones once made for animals, go.
    db.prepare("DELETE FROM npc_schedules WHERE day_seed <> ? AND npc_id IN (SELECT id FROM world_npcs WHERE world_id = ?)").run(STANDING_DAY, worldId);
    const clear = db.prepare("DELETE FROM npc_schedules WHERE npc_id = ?");
    const put = db.prepare("INSERT INTO npc_schedules (id, npc_id, block_idx, activity_kind, location_kind, target_x, target_z, day_seed, preoccupation_signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    db.transaction(() => {
      for (const [id, day] of days) {
        if (same(stored.get(id)) === same(day)) continue;
        clear.run(id);
        for (const s of day) put.run(`day_${id}_${s.block_idx}`, id, s.block_idx, s.activity_kind, s.location_kind, s.x, s.z, STANDING_DAY, mind.get(id)?.kind || null);
      }
    })();
  } catch { /* a minimal build without the table: the days are still followed from memory */ }
}
