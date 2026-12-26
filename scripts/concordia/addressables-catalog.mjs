// WF-04 Addressables + remote catalogs (headless half): generate a
// deterministic remote-catalog manifest from the one asset catalog
// (ASSET_MANIFEST.json). Store-agnostic: entries carry content sha256 +
// relative path; the base URL is resolved at runtime from config
// (AddressablesConfig.cs / CONCORDIA_ASSET_BASE_URL), because Q2 (asset
// store home: R2 vs local) is undecided — no store is assumed here.
// Licence rule: blocked_pending rows are EXCLUDED from the remote
// catalog (listed by count, never shipped); in_game_only rows are
// included for in-game load and marked non-tradeable. The Addressables
// package itself is not added headless (Unity package resolution is
// runner/editor work, proof-blocked-runner); cf.world.addressables
// default OFF keeps the BuildAssets path.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export function buildCatalog(rows, { groupBy = "family" } = {}) {
  const groups = new Map();
  let excludedBlocked = 0, included = 0, totalBytes = 0;
  for (const row of rows) {
    if (row.license_class === "blocked_pending") { excludedBlocked++; continue; }
    const group = row[groupBy] || "ungrouped";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({
      address: row.path,
      sha256: row.sha256,
      bytes: row.bytes,
      licenseClass: row.license_class,
      lodTier: row.lod_tier ?? null,
    });
    included++; totalBytes += row.bytes || 0;
  }
  const sortedGroups = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, entries]) => ({
      name,
      count: entries.length,
      bytes: entries.reduce((n, e) => n + (e.bytes || 0), 0),
      entries: entries.sort((a, b) => a.address.localeCompare(b.address)),
    }));
  return {
    kind: "concordia-addressables-catalog/v1",
    generatedFrom: "ASSET_MANIFEST.json",
    baseUrl: null, // resolved at runtime; Q2 store home undecided
    included, excludedBlockedPending: excludedBlocked, totalBytes,
    groups: sortedGroups,
  };
}

/** Resolve an entry URL against a configured base. No base -> null
 * (caller falls back to the legacy local path; never a guessed store). */
export function entryUrl(catalog, entry, baseUrl) {
  if (!baseUrl) return null;
  let url;
  try { url = new URL(baseUrl); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const base = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
  return base + entry.address.split("/").map(encodeURIComponent).join("/");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root,
    "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
  const catalog = buildCatalog(manifest.rows);
  // Summary artifact only (full entry list regenerates deterministically;
  // committing 12k entries would bloat the repo for no reader).
  const summary = { ...catalog, groups: catalog.groups.map(({ entries, ...g }) => g) };
  fs.writeFileSync(path.join(root, "docs/concordia/ADDRESSABLES_CATALOG_SUMMARY.json"),
    JSON.stringify(summary, null, 2) + "\n");
  console.log(`catalog: ${catalog.included} included, ${catalog.excludedBlockedPending} blocked_pending excluded, ${catalog.groups.length} groups, ${catalog.totalBytes} bytes`);
}
