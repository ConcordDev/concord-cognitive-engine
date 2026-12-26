
// CP-06 organic placement tables. Input of record: the 125
// family="models/organic" rows of ASSET_MANIFEST.json (P0-07 catalog).
// Conventions reused from scripts/assets/author-bind.mjs + census
// docs/concordia/CP06-COVERAGE-CENSUS.md: arch->hero, env->landmark,
// flora->flora; mon/faun get NO row (BindRow has no creature role;
// creatures place via Evo systems) and are listed reasoned, never
// force-fitted. Slots are a deterministic table proposal derived
// from a stem hash seed — this is NOT a placed scene; in-world
// placement is editor work (WF-02, proof-blocked-editor).
// Behind cf.hub.organicPlacement (default OFF).
export const ORGANIC_ROLE = Object.freeze({
  arch: "hero", env: "landmark", flora: "flora" });
export const CREATURE_PREFIXES = Object.freeze(["mon", "faun"]);
export function organicStem(row) {
  return String(row?.path || "").split("/").pop()
    .replace(/(_lods)?\.[a-z0-9]+$/i, "");
}
export function organicPrefix(row) {
  return organicStem(row).split("_")[0].toLowerCase();
}
// FNV-1a: small deterministic seed from the stem; no Math.random,
// so the same manifest always yields byte-identical tables.
export function stemSeed(stem) {
  let h = 0x811c9dc5;
  for (let i = 0; i < stem.length; i++) {
    h ^= stem.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
const RING_M = Object.freeze({ hero: 42, landmark: 60, flora: 30 });
export function buildPlacementTable(rows = []) {
  const ruled = [], reasoned = [];
  for (const row of rows) {
    const stem = organicStem(row), prefix = organicPrefix(row);
    if (row.license_class === "blocked_pending") {
      reasoned.push({ stem, reason: "blocked_pending licence — never placed",
        license_class: row.license_class }); continue;
    }
    if (CREATURE_PREFIXES.includes(prefix)) {
      reasoned.push({ stem, prefix,
        reason: "creature: no BindRow role; places via Evo creature systems (census stated reason)",
        license_class: row.license_class ?? null }); continue;
    }
    const role = ORGANIC_ROLE[prefix];
    if (!role) {
      reasoned.push({ stem, prefix, reason: "unknown organic prefix — not force-classified",
        license_class: row.license_class ?? null }); continue;
    }
    const seed = stemSeed(stem);
    const angleDeg = seed % 360;
    const radiusM = RING_M[role] + (seed % 17); // deterministic jitter band
    ruled.push({ stem, prefix, role, seed, angleDeg, radiusM,
      snapM: role === "flora" ? 1 : 4,
      license_class: row.license_class ?? null,
      lod_tier: row.lod_tier ?? null,
      claim: "placement-table row only; not a placed scene (WF-02 editor)" });
  }
  ruled.sort((a, b) => a.stem.localeCompare(b.stem));
  reasoned.sort((a, b) => a.stem.localeCompare(b.stem));
  return { ruled, reasoned,
    counts: { total: rows.length, ruled: ruled.length,
      reasoned: reasoned.length } };
}
export function validatePlacementTable(table, rows = []) {
  const errors = [];
  const stems = new Set(rows.map(organicStem));
  const seen = new Set();
  for (const r of [...table.ruled, ...table.reasoned]) {
    if (!stems.has(r.stem)) errors.push(`row not in manifest: ${r.stem}`);
    if (seen.has(r.stem)) errors.push(`duplicate row: ${r.stem}`);
    seen.add(r.stem);
  }
  if (seen.size !== stems.size)
    {errors.push(`coverage ${seen.size} != manifest organics ${stems.size}`);}
  for (const r of table.ruled)
    {if (r.license_class === "blocked_pending")
      {errors.push(`blocked row ruled: ${r.stem}`);}}
  return { ok: errors.length === 0, errors,
    counts: { manifest: stems.size, covered: seen.size,
      ruled: table.ruled.length, reasoned: table.reasoned.length } };
}
