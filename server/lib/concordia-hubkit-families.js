
// CP-08 HubKit family classification over the catalog of record:
// family="hubkit" rows of ASSET_MANIFEST.json (796 counted
// 2026-12-24: Kenney 368, Poly Haven 345, Quaternius 80, Kay
// Lousberg 2, Mixamo 1). Method follows
// scripts/assets/classify-hubkit.mjs: ordered stem-token rules,
// first match wins, matched rule recorded; no match = unknown,
// listed as unknown, never force-classified. Licence is carried
// verbatim; a blocked_pending row stays blocked (classification
// never upgrades licence). Data only — no import/scene claim.
// Behind cf.hub.hubkitFamilies (default OFF).
export const HUBKIT_RULES = Object.freeze([
  ["characters", ["soldier","character","knight","pirate","wizard","warrior","archer","farmer","chef","doctor","nurse","police","cowboy","zombie","skeleton","cleric","npc","man","woman"]],
  ["creatures", ["bird","dragon","wolf","bear","deer","fox","cat","dog","horse","cow","pig","sheep","chicken","duck","fish","rabbit","frog"]],
  ["nature", ["tree","plant","flower","grass","rock","stone","bush","leaf","pine","oak","mushroom","cactus","fern","anthurium","botany"]],
  ["architecture", ["building","house","wall","door","window","roof","bridge","tower","castle","fence","stairs","arch","column","gate","hut","barn","shop"]],
  ["furniture", ["chair","table","bed","sofa","couch","desk","shelf","cabinet","lamp","rug","bench","stool","wardrobe","bookshelf"]],
  ["vehicles", ["car","truck","boat","ship","plane","bicycle","bike","bus","train","helicopter","cart","wagon"]],
  ["tools", ["wrench","hammer","screwdriver","saw","drill","axe","shovel","adjustable"]],
  ["food", ["apple","bread","cake","cheese","pizza","burger","coffee","bottle","can","fruit","vegetable"]],
  ["weapons", ["sword","shield","bow","arrow","gun","rifle","pistol","spear","dagger","cannon"]],
  ["props", ["box","barrel","crate","bag","key","coin","gem","book","phone","computer","camera","clock","sign","flag","ammo","cleaner"]],
]);
export function hubkitStem(row) {
  return String(row?.path || "").split("/").pop()
    .replace(/\.[a-z0-9]+$/i, "").replace(/_1k$/i, "");
}
export function classifyHubKitRow(row) {
  const stem = hubkitStem(row);
  const tokens = stem.toLowerCase().split(/[_\-\s]+/)
    .map((t) => t.replace(/\d+$/, "")).filter(Boolean);
  let family = "unknown", rule = null;
  for (const [fam, words] of HUBKIT_RULES) {
    const hit = tokens.find((t) => words.includes(t));
    if (hit) { family = fam; rule = `${fam}:${hit}`; break; }
  }
  return { stem, family, rule, source: row.source ?? null,
    license_class: row.license_class ?? null,
    blocked: row.license_class === "blocked_pending" };
}
export function classifyHubKit(rows = []) {
  const classified = rows.map(classifyHubKitRow);
  const byFamily = {}, byLicence = {};
  for (const c of classified) {
    byFamily[c.family] = (byFamily[c.family] || 0) + 1;
    byLicence[c.license_class] = (byLicence[c.license_class] || 0) + 1;
  }
  const unknown = classified.filter((c) => c.family === "unknown")
    .map((c) => c.stem).sort();
  return { classified, byFamily, byLicence, unknown,
    counts: { total: rows.length,
      classified: rows.length - unknown.length,
      unknown: unknown.length,
      blocked: classified.filter((c) => c.blocked).length } };
}
