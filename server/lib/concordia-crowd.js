/**
 * How many unnamed townspeople a world gets, and which worlds get any.
 *
 * Every world used to be filled to its own number per faction, for the same six factions, retired
 * and test worlds included: 6,628 people nobody wrote, when a screen is sent at most 200.
 * One number now covers a whole world.
 */
const number = (name, fallback) => { const n = Number(process.env[name]); return process.env[name] && Number.isFinite(n) && n >= 0 ? n : fallback; };
export const crowdPerWorld = () => number("CONCORD_CROWD_PER_WORLD", 60);

/** Concordia's own worlds, as written in content/world. */
export const CONCORDIA_WORLDS = Object.freeze(["concordia-hub", "concord-link-frontier", "crime", "cyber", "fantasy", "lattice-crucible", "sere", "sovereign-ruins", "superhero", "tunya"]);

/** Worlds in use that are ours to fill. One that a person made in the Foundry is theirs. */
export function worldsToFill(db) {
  return db.prepare("SELECT id FROM worlds WHERE created_by IS NULL AND COALESCE(status, 'active') = 'active' LIMIT 20").all().map((r) => r.id).filter(Boolean);
}

/** The most people one faction may have in one world. */
export const factionShare = (wanted, factions) => Math.min(wanted, Math.ceil(crowdPerWorld() / Math.max(1, factions)));
