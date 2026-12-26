// P0-07 pin: one catalog of record (ASSET_MANIFEST.json), orphan/reconcile
// pins, lod_tier filled-or-honest-null, counts basis named (953/400).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkCatalog } from "../assets/catalog-check.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client");
describe("P0-07 one asset catalog", () => {
  it("real manifest passes: 25,823 rows, license_class all rows, lod honest", () => {
    const m = JSON.parse(fs.readFileSync(path.join(U, "ASSET_MANIFEST.json"), "utf8"));
    const r = checkCatalog(m);
    assert.deepEqual(r.errors, []);
    assert.equal(r.counts.rows, 25823);
    assert.equal(r.counts.byLicense.tradeable, 12155);
    assert.equal(r.counts.byLicense.in_game_only, 675);
    assert.equal(r.counts.byLicense.blocked_pending, 12993);
    assert.equal(r.counts.lodFilled + r.counts.lodNull, 25823);
    assert.ok(r.counts.lodFilled > 0);
  });
  it("violations are caught: dup path, bad license, empty-string lod, missing sha", () => {
    const row = { path: "a/b.glb", sha256: "0".repeat(64), bytes: 1, family: "x", source: "s", license_class: "tradeable", lod_tier: null };
    const bad = { version: 1, rows: [row, { ...row }, { ...row, path: "c.glb", license_class: "free-ish" },
      { ...row, path: "d.glb", lod_tier: "" }, { ...row, path: "e.glb", sha256: "nope" }] };
    const r = checkCatalog(bad);
    assert.ok(r.errors.length >= 4, r.errors.join("; "));
  });
  it("orphan report present and every entry carries an explanation class", () => {
    const o = JSON.parse(fs.readFileSync(path.join(U, "ASSET_ORPHAN_REPORT.json"), "utf8"));
    const lists = Object.entries(o).filter(([, v]) => Array.isArray(v));
    assert.ok(lists.length >= 1);
    for (const [k, v] of lists) for (const e of v)
      assert.ok((typeof e === "string" && e.length > 0) || (e && (e.from || e.reason || e.path || e.swept_from)), `${k}: ${JSON.stringify(e).slice(0, 80)}`);
  });
  it("counts basis named: 953 prompts vs 400 earlier snapshot, one catalog", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/concordia/ASSET_CATALOG.md"), "utf8");
    assert.match(doc, /953/); assert.match(doc, /400/);
    assert.match(doc, /prompts catalog/); assert.match(doc, /ASSET_MANIFEST\.json.*catalog of record/s);
    assert.match(doc, /lod_tier.*honest-null/s);
  });
});
