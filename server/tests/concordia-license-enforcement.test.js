// CI-17 pin: licence gate wired into the creative-marketplace listing path
// (publishArtifact — the storefront listing path CI-04 builds on), not only
// marketplace.sell. Flag FF_ASSET_LICENSE_GATE off = unchanged. Denials
// return before any db touch, so db=null proves the wiring point.
import test from "node:test";
import assert from "node:assert/strict";
import { marketplaceLicenseDenial, classifyProvenance } from "../lib/asset-license-gate.js";
import { publishArtifact } from "../economy/creative-marketplace.js";

const ON = { FF_ASSET_LICENSE_GATE: "1" };
const base = { creatorId: "u1", type: "model", title: "TEST listing", filePath: "x.fbx",
  fileSize: 10, fileHash: "a".repeat(64), price: 5 };

test("CI-17 gate: Mixamo-raw / Meshy-blocked / Creative-unlabelled refused, tradeable allowed", () => {
  assert.equal(marketplaceLicenseDenial(
    { meta: { source: "mixamo", file: "Dive_Roll.fbx" } }, { env: ON })?.code, "LICENSE_IN_GAME_ONLY");
  assert.equal(marketplaceLicenseDenial(
    { meta: { source: "meshy", file: "boss.glb" } }, { env: ON })?.code, "LICENSE_BLOCKED_PENDING");
  assert.equal(marketplaceLicenseDenial(
    { meta: { design_origin: "conkay_creative" } }, { env: ON })?.code, "CREATIVE_LABEL_REQUIRED");
  assert.equal(marketplaceLicenseDenial(
    { meta: { design_origin: "conkay_creative", label: "Concordia design via ConKay — game item, not a real-world plan." } },
    { env: ON }), null);
  assert.equal(marketplaceLicenseDenial(
    { meta: { source: "kenney cc0", file: "chair.glb" } }, { env: ON }), null);
  // Declared license_class is honoured directly (manifest rows, P0-07).
  assert.equal(classifyProvenance({ meta: { license_class: "in_game_only" } }).licenseClass, "in_game_only");
  assert.equal(marketplaceLicenseDenial(
    { meta: { license_class: "blocked_pending", isRawAsset: true } }, { env: ON })?.code, "LICENSE_BLOCKED_PENDING");
  // Built-on (not raw) Mixamo creation is not refused.
  assert.equal(marketplaceLicenseDenial(
    { meta: { source: "mixamo" }, data: { kind: "spell_book" } }, { env: ON }), null);
});

test("CI-17 armed by default; explicit flag off = unchanged", () => {
  assert.equal(marketplaceLicenseDenial({ meta: { source: "mixamo", file: "x.fbx" } }, { env: {} })?.code, "LICENSE_IN_GAME_ONLY");
  assert.equal(marketplaceLicenseDenial({ meta: { source: "mixamo", file: "x.fbx" } }, { env: { FF_ASSET_LICENSE_GATE: "0" } }), null);
  assert.equal(marketplaceLicenseDenial({ meta: { design_origin: "conkay_creative" } }, { env: { FF_ASSET_LICENSE_GATE: "0" } }), null);
});

test("CI-17 publishArtifact listing path enforces the gate when armed", () => {
  const prev = process.env.FF_ASSET_LICENSE_GATE;
  process.env.FF_ASSET_LICENSE_GATE = "1";
  try {
    const denied = publishArtifact(null, { ...base,
      creative: { source: "mixamo", file: "Dive_Roll.fbx" } });
    assert.equal(denied.ok, false); assert.equal(denied.code, "LICENSE_IN_GAME_ONLY");
    const denied2 = publishArtifact(null, { ...base, filePath: "design.json",
      creative: { design_origin: "conkay_creative" } });
    assert.equal(denied2.code, "CREATIVE_LABEL_REQUIRED");
  } finally {
    if (prev === undefined) delete process.env.FF_ASSET_LICENSE_GATE;
    else process.env.FF_ASSET_LICENSE_GATE = prev;
  }
});
