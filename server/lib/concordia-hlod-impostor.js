
// WF-06 HLOD + impostor bake (headless half). Catalog derivation
// over real ASSET_MANIFEST rows handed in: tier from the row's own
// lod_tier (rows carrying "_lods" companions are tier "lods-present"),
// otherwise a byte-size band labelled tuning-pending. Impostor
// candidates: nature/organic-flora families by stated rule (distant
// vegetation impostors), never characters/creatures. blocked_pending
// rows are excluded from bake jobs and counted — classification
// never upgrades licence. The bake PLAN is data + a dry-run script
// (scripts/concordia/wf-06-hlod-bake.mjs); running the bake in the
// Unity editor/batchmode is proof-blocked-editor. No baked asset is
// claimed. Behind cf.world.hlodImpostor (default OFF).
export const IMPOSTOR_FAMILIES = Object.freeze(
  ["freepacks/nature", "models/organic"]);
export function hlodTier(row) {
  if (row?.lod_tier) return { tier: row.lod_tier, basis: "manifest lod_tier" };
  const bytes = Number.isFinite(row?.bytes) ? row.bytes : null;
  if (bytes === null) return { tier: "unknown-size", basis: "no bytes in row" };
  // Bands are tuning-pending estimates, labelled as such.
  const tier = bytes >= 4_000_000 ? "hlod-large"
    : bytes >= 500_000 ? "hlod-medium" : "hlod-small";
  return { tier, basis: "byte band (tuning-pending estimate)" };
}
export function buildHlodCatalog(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  const catalog = [], excluded = [];
  for (const row of list) {
    const stem = String(row?.path ?? "").split("/").pop()
      .replace(/\\.[a-z0-9]+$/i, "");
    if (row?.license_class === "blocked_pending") {
      excluded.push({ stem, reason: "blocked_pending licence — never baked/placed" });
      continue;
    }
    const { tier, basis } = hlodTier(row);
    catalog.push({ stem, family: row?.family ?? null,
      license_class: row?.license_class ?? null,
      bytes: row?.bytes ?? null, tier, tierBasis: basis,
      impostorCandidate: IMPOSTOR_FAMILIES.includes(row?.family)
        && !/^(mon|faun)_/.test(stem),
      claim: "catalog row only; not a baked HLOD/impostor" });
  }
  catalog.sort((a, b) => a.stem.localeCompare(b.stem));
  const byTier = {};
  for (const c of catalog) byTier[c.tier] = (byTier[c.tier] ?? 0) + 1;
  return { catalog, excluded, byTier,
    counts: { rows: list.length, catalogued: catalog.length,
      excludedBlocked: excluded.length,
      impostorCandidates: catalog.filter((c) => c.impostorCandidate).length,
      reconciles: catalog.length + excluded.length === list.length },
    bake: "proof-blocked-editor" };
}
/** Dry-run bake plan: one job per (tier) group; executes nothing. */
export function hlodBakePlan(catalogResult, { land = null } = {}) {
  const jobs = Object.entries(catalogResult?.byTier ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tier, count]) => ({ tier, assets: count,
      command: `Unity -batchmode -executeMethod Concordia.Editor.HlodBake.Run -land ${land ?? "<land>"} -tier ${tier}`,
      executes: false }));
  return { dryRun: true, land, jobs,
    impostorJobs: catalogResult?.counts?.impostorCandidates ?? 0,
    note: "plan only; editor/batchmode bake proof-blocked-editor; no baked output claimed" };
}
