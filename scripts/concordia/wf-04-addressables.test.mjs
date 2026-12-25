// WF-04 pin: catalog from real ASSET_MANIFEST (blocked_pending excluded
// and counted, in_game_only marked, deterministic), store-agnostic URL
// resolution (no base = null legacy fallback), flag default off.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalog, entryUrl } from "./addressables-catalog.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT,
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
describe("WF-04 Addressables + remote catalogs", () => {
  const catalog = buildCatalog(manifest.rows);
  it("counts reconcile with the real catalog; blocked excluded", () => {
    const blocked = manifest.rows.filter((r) => r.license_class === "blocked_pending").length;
    assert.equal(catalog.excludedBlockedPending, blocked);
    assert.equal(catalog.included + blocked, manifest.rows.length);
    assert.equal(catalog.baseUrl, null); // Q2 undecided, no store assumed
    for (const g of catalog.groups)
      for (const e of g.entries) {
        assert.notEqual(e.licenseClass, "blocked_pending");
        assert.match(e.sha256, /^[0-9a-f]{64}$/);
      }
    const inGame = catalog.groups.flatMap((g) => g.entries)
      .filter((e) => e.licenseClass === "in_game_only").length;
    assert.equal(inGame, manifest.rows.filter((r) => r.license_class === "in_game_only").length);
    assert.ok(inGame > 0);
  });
  it("deterministic + committed summary matches", () => {
    assert.deepEqual(buildCatalog(manifest.rows), catalog);
    const summary = JSON.parse(fs.readFileSync(path.join(ROOT,
      "docs/concordia/ADDRESSABLES_CATALOG_SUMMARY.json"), "utf8"));
    assert.equal(summary.included, catalog.included);
    assert.equal(summary.groups.length, catalog.groups.length);
    assert.equal(summary.totalBytes, catalog.totalBytes);
  });
  it("URL resolution: no/invalid base = null, valid joins escaped", () => {
    const entry = { address: "a b/c.glb" };
    assert.equal(entryUrl(catalog, entry, null), null);
    assert.equal(entryUrl(catalog, entry, "ftp://x/"), null);
    assert.equal(entryUrl(catalog, entry, "https://u:p@x/"), null);
    assert.equal(entryUrl(catalog, entry, "https://cdn.example/assets"),
      "https://cdn.example/assets/a%20b/c.glb");
  });
  it("cf.world.addressables default off both sides", () => {
    const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
    assert.match(fs.readFileSync(path.join(U, "Scripts/Aura/ConcordiaFlags.cs"), "utf8"),
      /\{ WorldAddressables, false \}/);
    assert.match(fs.readFileSync(path.join(ROOT, "server/lib/unity-bridge.js"), "utf8"),
      /'cf\.world\.addressables': false/);
  });
});
