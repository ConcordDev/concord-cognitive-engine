
// CP-07 Meshy placement tables (66). ASSET_RECONCILE records 33
// Meshy assets (28 fauna + 5 bosses) = 66 .glb files (33 source +
// 33 _lods derivatives), licence blocked_pending until Q8
// resolves. This generator builds the placement table shape from
// manifest rows handed in, but every row stays blocked: placement
// null with the licence reason, tradeable false always (Meshy
// game-made items are not tradeable per CURRENCY_MAP). Nothing
// here rules the licence or places an asset. Behind
// cf.content.meshyPlacement (default OFF).
export const MESHY_RECONCILE = Object.freeze({
  assets: 33, fauna: 28, bosses: 5, files: 66,
  licence: "blocked_pending", gate: "Q8 unresolved (ASSET_RECONCILE)" });
export function buildMeshyPlacementTable(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  const table = list.map((row) => ({
    assetId: row?.id ?? row?.name ?? null,
    kind: row?.kind ?? null,
    sourceFile: row?.sourceFile ?? null,
    lodsFile: row?.lodsFile ?? null,
    licence: "blocked_pending",
    placement: null,
    placementReason: "licence-blocked-pending-q8; placement not ruled",
    tradeable: false,
    currencyClass: "game_made_item-not-tradeable" }));
  const withBothFiles = table.filter(
    (r) => r.sourceFile && r.lodsFile).length;
  return { table,
    counts: { assets: table.length, filesExpected: table.length * 2,
      rowsWithSourceAndLods: withBothFiles,
      placed: table.filter((r) => r.placement !== null).length,
      tradeable: table.filter((r) => r.tradeable).length },
    reconcile: MESHY_RECONCILE,
    reconciles: table.length === MESHY_RECONCILE.assets
      ? table.length * 2 === MESHY_RECONCILE.files : null,
    honestEmpty: table.length === 0,
    note: "rows supplied by caller from MESHY_MANIFEST; manifest itself is operator-side, not in git" };
}
