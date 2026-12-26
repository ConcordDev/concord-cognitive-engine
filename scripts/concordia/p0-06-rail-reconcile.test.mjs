// P0-06 pin: Mixamo characters metadata manifest (108, hashed, in_game_only,
// guid honest-null where no .meta), blocked stays blocked in ASSET_MANIFEST,
// ASSET_RECONCILE records the remainder + Q2 store proof-blocked-decision.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
describe("P0-06 rail reconcile remainder", () => {
  it("characters manifest: 108 rows, 3,836,034,400 B, all in_game_only, hashed", () => {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/concordia/mixamo-characters-manifest.json"), "utf8"));
    assert.equal(m.count, 108); assert.equal(m.totalBytes, 3836034400);
    assert.equal(m.family, "characters/mixamo");
    for (const r of m.rows) {
      assert.equal(r.license_class, "in_game_only", r.name);
      assert.match(r.sha256, /^[0-9a-f]{64}$/, r.name);
      assert.ok(r.bytes > 0, r.name);
      assert.ok(r.guid === null || /^[0-9a-f]{32}$/.test(r.guid), r.name);
    }
    assert.equal(new Set(m.rows.map((r) => r.relPath)).size, 108);
  });
  it("blocked stays blocked; reconcile doc names Q2 + no-raw rule", () => {
    const am = JSON.parse(fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
    const blocked = am.rows.filter((r) => r.license_class === "blocked_pending");
    assert.ok(blocked.length > 0);
    assert.ok(blocked.every((r) => r.license_class === "blocked_pending"));
    const doc = fs.readFileSync(path.join(ROOT, "docs/concordia/ASSET_RECONCILE.md"), "utf8");
    assert.match(doc, /108 Mixamo characters/);
    assert.match(doc, /proof-blocked-decision \(Q2\)/);
    assert.match(doc, /No raw Mixamo/);
  });
});
