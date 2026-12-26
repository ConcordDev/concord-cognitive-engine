// AR-13 pin: queue built from the real catalog (2 plan-named flora,
// tradeable, real sha/bytes), zero-byte assets queued, blocked_pending
// stays blocked, meshSanity passes a healthy TEST GLB and fails card /
// black / empty TEST GLBs. No binary committed by this ticket.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildQueue, meshSanity } from "../assets/regen-queue.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
function testGlb({ min, max, baseColor }) { // TEST fixture builder
  const gltf = { asset: { version: "2.0" },
    accessors: [{ type: "VEC3", componentType: 5126, count: 8, min, max }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: baseColor } }] };
  let json = Buffer.from(JSON.stringify(gltf), "utf8");
  while (json.length % 4) json = Buffer.concat([json, Buffer.from(" ")]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length, 8); head.writeUInt32LE(json.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, json]);
}
describe("AR-13 regenerate broken assets (headless queue + sanity)", () => {
  it("real catalog queue: exactly the 2 named flora, tradeable, queued", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT,
      "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
    const q = buildQueue(manifest.rows);
    assert.equal(q.length, 2);
    assert.ok(q.every((e) => e.status === "queued" && e.licenseClass === "tradeable"));
    assert.ok(q.every((e) => e.bytes > 0 && /^[0-9a-f]{64}$/.test(e.sha256)));
    const committed = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/concordia/REGEN_QUEUE.json"), "utf8"));
    assert.deepEqual(committed.queue, q);
  });
  it("zero-byte queued; blocked_pending stays blocked (TEST rows)", () => {
    const q = buildQueue([
      { path: "x/flora_hub_court_linden_lods.glb", license_class: "blocked_pending", bytes: 5, sha256: "a".repeat(64), source: "TEST" },
      { path: "x/empty.glb", license_class: "tradeable", bytes: 0, sha256: "b".repeat(64), source: "TEST" },
      { path: "x/launch.err", license_class: "tradeable", bytes: 0, sha256: "c".repeat(64), source: "TEST" },
    ]);
    assert.equal(q.find((e) => e.path?.includes("linden")).status, "blocked_pending");
    assert.equal(q.find((e) => e.path?.includes("empty")).status, "queued");
    assert.ok(!q.some((e) => e.path?.includes("launch.err"))); // logs are not assets
    assert.equal(q.find((e) => e.stem === "flora_tunya_nil_fig").status, "missing_from_manifest");
  });
  it("meshSanity: healthy passes, card/black/empty fail (TEST GLBs)", () => {
    assert.equal(meshSanity(testGlb({ min: [-1, 0, -1], max: [1, 3, 1], baseColor: [0.2, 0.5, 0.2, 1] })).ok, true);
    const card = meshSanity(testGlb({ min: [-1, 0, 0], max: [1, 3, 0.001], baseColor: [0.2, 0.5, 0.2, 1] }));
    assert.equal(card.ok, false); assert.match(card.reasons.join(), /card/);
    const black = meshSanity(testGlb({ min: [-1, 0, -1], max: [1, 3, 1], baseColor: [0, 0, 0, 1] }));
    assert.equal(black.ok, false); assert.match(black.reasons.join(), /black/);
    assert.equal(meshSanity(Buffer.from("not a glb at all......")).ok, false);
  });
});
