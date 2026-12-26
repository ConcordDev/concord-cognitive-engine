
// CP-09 hero archetypes + KayKit undead. Registry derives from
// the real Mixamo character manifest rows through AN-02 body
// rules; licence_class in_game_only is preserved and guid null
// means NOT imported into Unity (never claimed as an asset).
// Undead family is strict token classification (zombie/skeleton);
// demon/mutant rows are creature family, named non-undead.
// KayKit undead: no KayKit undead rows exist in tree (FreePacks.cs
// KayKit mention is hub-kit meshes) — named missing, not invented.
// Behind cf.content.heroArchetypes (default OFF).
import { assignBodies } from "./concordia-npc-bodies.js";
const UNDEAD_TOKENS = ["zombie", "skeleton", "undead", "ghoul", "lich"];
export function classifyUndead(name) {
  const tokens = String(name || "").replace(/\.fbx$/i, "")
    .toLowerCase().split(/[_\\-\\s]+/).filter(Boolean);
  const hit = tokens.find((t) => UNDEAD_TOKENS.some((u) => t.includes(u)));
  return hit ? { undead: true, token: hit } : { undead: false, token: null };
}
export function buildHeroArchetypes(characters = []) {
  const bodies = assignBodies(characters);
  const undead = [], creatureNonUndead = [];
  for (const row of characters) {
    const c = classifyUndead(row?.name);
    if (c.undead) {undead.push({ name: row.name, token: c.token,
      license_class: row.license_class ?? null,
      imported: row.guid != null });}
    else if (/demon|mutant|monster|brute/i.test(String(row?.name)))
      {creatureNonUndead.push(row.name);}
  }
  const heroArchetypes = Object.entries(bodies.byArchetype)
    .filter(([k]) => k !== "creature")
    .map(([archetype, count]) => ({ archetype, bodyCount: count }))
    .sort((a, b) => (a.archetype < b.archetype ? -1 : 1));
  return { heroArchetypes, undead: undead.sort(
      (a, b) => (a.name < b.name ? -1 : 1)),
    creatureNonUndead: creatureNonUndead.sort(),
    counts: { manifestRows: characters.length,
      assigned: bodies.counts.assigned,
      unassigned: bodies.counts.unassigned,
      imported: bodies.counts.imported, undead: undead.length },
    unassigned: bodies.unassigned,
    kaykitUndead: { present: false,
      note: "missing-named: no KayKit undead rows in tree; FreePacks.cs KayKit = hub-kit meshes only" },
    licence: "in_game_only rows preserved; raw bytes never in git" };
}
