
// PF-06 heap + download budget model over real records:
// docs/concordia/ASSET_BUDGET_BASELINE.json (catalog totals) and
// ADDRESSABLES_CATALOG_SUMMARY.json (included/excluded/groups),
// against the PF-02 plan caps (Q-Web2 heap 1638 MiB, initial
// download 80 MiB — plan estimates pending PF-01 measurement).
// The verdict is computed: included addressables bytes vs the
// download cap. Heap is NOT MEASURED (no browser/desktop heap
// has ever been measured, PERF_BASELINES.md) — this model never
// presents a budget number as a measurement.
// Behind cf.perf.heapDownloadBudget (default OFF).
export const PF02_CAPS = Object.freeze({
  heapCapBytes: 1638 * 1024 * 1024,
  initialDownloadCapBytes: 80 * 1024 * 1024,
  basis: "PF-02 Q-Web2 plan table; estimates pending PF-01 measurement" });
export function downloadBudget(addressables, caps = PF02_CAPS) {
  const included = addressables.includedBytes ?? addressables.totalBytes;
  const groups = (addressables.groups || []).map((g) => ({
    name: g.name, count: g.count, bytes: g.bytes,
    shareOfIncluded: included ? g.bytes / included : null }))
    .sort((a, b) => b.bytes - a.bytes);
  return { includedRows: addressables.included,
    excludedBlockedPending: addressables.excludedBlockedPending,
    includedBytes: included, capBytes: caps.initialDownloadCapBytes,
    overCapMultiple: included / caps.initialDownloadCapBytes,
    fitsInitialDownload: included <= caps.initialDownloadCapBytes,
    verdict: included <= caps.initialDownloadCapBytes
      ? "included set fits the initial-download cap"
      : "included set exceeds initial-download cap; per-land/on-demand packs required (not a measured download time)",
    groups };
}
export function heapBudget(caps = PF02_CAPS) {
  return { capBytes: caps.heapCapBytes, measuredBytes: null,
    status: "NOT MEASURED",
    note: "no browser/desktop heap measurement exists (PF-01); editor/runner proof-blocked" };
}
export function growthCheck(baseline, currentRows, currentBytes) {
  const rowGrowth = currentRows / baseline.rows - 1;
  const byteGrowth = currentBytes / baseline.totalBytes - 1;
  return { rowGrowth, byteGrowth, maxGrowthRatio: baseline.maxGrowthRatio,
    withinBudget: rowGrowth <= baseline.maxGrowthRatio
      && byteGrowth <= baseline.maxGrowthRatio };
}
