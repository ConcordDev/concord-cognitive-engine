
// AN-02 Mixamo characters -> NPC bodies. Metadata mapping only
// over docs/concordia/mixamo-characters-manifest.json (108 rows,
// P0-06): raw FBX bytes never enter git and no row here claims
// an imported asset (guid is null in the manifest = not imported
// into Unity). Assignment is by named name-token rules to NPC
// archetypes; a character matching no rule is listed unassigned,
// never force-matched to a body it is not. Licence in_game_only
// is preserved per row. Behind cf.anim.npcBodies (default OFF).
export const BODY_RULES = Object.freeze([
  ["guard", ["guard", "knight", "soldier", "warrior", "paladin"]],
  ["archer", ["archer", "ranger", "hunter"]],
  ["creature", ["zombie", "mutant", "demon", "skeleton", "monster", "brute", "exo"]],
  ["scholar", ["wizard", "mage", "cleric", "priest", "scholar"]],
  ["merchant", ["merchant", "trader", "shopkeeper"]],
  ["farmer", ["farmer", "peasant", "villager"]],
  ["civilian", ["casual", "civilian", "citizen"]],
]);
export function assignBody(character) {
  const name = String(character?.name || "").replace(/\.fbx$/i, "");
  const tokens = name.toLowerCase().split(/[_\-\s]+/).filter(Boolean);
  for (const [archetype, words] of BODY_RULES) {
    const hit = tokens.find((t) => words.some((w) => t.includes(w)));
    if (hit) {return { name: character.name, archetype,
      rule: `${archetype}:${hit}`,
      license_class: character.license_class ?? null,
      imported: character.guid != null };}
  }
  return { name: character.name, archetype: null, rule: null,
    reason: "no archetype rule matched; unassigned, not force-matched",
    license_class: character.license_class ?? null,
    imported: character.guid != null };
}
export function assignBodies(characters = []) {
  const assignments = characters.map(assignBody);
  const byArchetype = {};
  for (const a of assignments)
    {if (a.archetype) {byArchetype[a.archetype] =
      (byArchetype[a.archetype] || 0) + 1;}}
  const unassigned = assignments.filter((a) => !a.archetype)
    .map((a) => a.name).sort();
  return { assignments, byArchetype, unassigned,
    counts: { total: characters.length,
      assigned: characters.length - unassigned.length,
      unassigned: unassigned.length,
      imported: assignments.filter((a) => a.imported).length },
    rawBytes: "metadata only; raw Mixamo FBX never committed (in_game_only)" };
}
