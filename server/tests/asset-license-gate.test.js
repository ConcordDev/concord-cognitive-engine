// server/tests/asset-license-gate.test.js
// CI-17 — licence-class enforcement on listings (CONCORDIA_PLAN.md §5.4).
// The done-test's two refusals are cases 2, 3 and 5; the rest pin the
// pass-throughs the rule requires (creations built ON in_game_only assets
// are fine, labelled Creative items list, tradeable and unknown-provenance
// items are not refused, and the flag-off state changes nothing).
//
// Run: node --test server/tests/asset-license-gate.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { licenseGateEnabled, classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";

const ON = { enabled: true };
const OFF = { enabled: false };

describe("CI-17 licence-class gate", () => {
  it("flag parsing: armed by default, explicit 0/false/off disarms", () => {
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "1" }), true);
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "true" }), true);
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "TRUE" }), true);
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "0" }), false);
    assert.equal(licenseGateEnabled({}), true);
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "false" }), false);
    assert.equal(licenseGateEnabled({ FF_ASSET_LICENSE_GATE: "off" }), false);
  });

  it("done-test 1: a Mixamo-raw asset listing is refused (in_game_only)", () => {
    const artifact = { meta: { source: "mixamo", file: "ch_idle.fbx" }, data: {} };
    const d = marketplaceLicenseDenial(artifact, ON);
    assert.equal(d.ok, false);
    assert.equal(d.code, "LICENSE_IN_GAME_ONLY");
  });

  it("done-test 1b: a Meshy-sourced raw asset listing is refused (blocked_pending)", () => {
    const artifact = { meta: { generator: "meshy", file: "faun_aegis_kestrel.glb" }, data: {} };
    const d = marketplaceLicenseDenial(artifact, ON);
    assert.equal(d.ok, false);
    assert.equal(d.code, "LICENSE_BLOCKED_PENDING");
  });

  it("Tripo raw listings are refused alongside Meshy (blocked_pending, §5.4)", () => {
    const artifact = { meta: { source: "tripo", isRawAsset: true }, data: {} };
    assert.equal(marketplaceLicenseDenial(artifact, ON).code, "LICENSE_BLOCKED_PENDING");
  });

  it("done-test 2: a Creative item without the label is refused", () => {
    const artifact = { meta: { design_origin: "conkay_creative" }, data: {} };
    const d = marketplaceLicenseDenial(artifact, ON);
    assert.equal(d.ok, false);
    assert.equal(d.code, "CREATIVE_LABEL_REQUIRED");
  });

  it("a Creative item WITH the §5.3 label lists fine", () => {
    const artifact = {
      meta: { design_origin: "conkay_creative", label: "Concordia design via ConKay — game item, not a real-world plan." },
      data: {},
    };
    assert.equal(marketplaceLicenseDenial(artifact, ON), null);
  });

  it("a creation BUILT ON Mixamo content is not the raw file and lists fine (§5.4)", () => {
    const artifact = { meta: { source: "concord", provenance: "spell-book authored with mixamo-posed reference art" }, data: { kind: "spell_book" } };
    assert.equal(marketplaceLicenseDenial(artifact, ON), null);
  });

  it("a tradeable raw asset (CC0) lists fine", () => {
    const artifact = { meta: { source: "kenney (CC0)", file: "wall.glb" }, data: {} };
    assert.equal(marketplaceLicenseDenial(artifact, ON), null);
  });

  it("unknown provenance is not refused (no evidence, no refusal)", () => {
    const artifact = { meta: { file: "thing.glb" }, data: {} };
    assert.equal(marketplaceLicenseDenial(artifact, ON), null);
  });

  it("flag OFF changes nothing: even a Mixamo-raw listing passes", () => {
    const artifact = { meta: { source: "mixamo", file: "ch_idle.fbx" }, data: {} };
    assert.equal(marketplaceLicenseDenial(artifact, OFF), null);
    assert.equal(marketplaceLicenseDenial(artifact, { env: {} })?.code, "LICENSE_IN_GAME_ONLY", "armed by default");
    assert.equal(marketplaceLicenseDenial(artifact, { env: { FF_ASSET_LICENSE_GATE: "0" } }), null);
  });

  it("classifier: classes follow §5.4", () => {
    assert.equal(classifyProvenance({ meta: { source: "Mixamo" }, data: {} }).licenseClass, "in_game_only");
    assert.equal(classifyProvenance({ meta: { source: "meshy" }, data: {} }).licenseClass, "blocked_pending");
    // fal/HF TRELLIS has no evidenced licence class: blocked_pending,
    // never tradeable by source alone (tag or no tag).
    assert.equal(classifyProvenance({ meta: { source: "FLUX + TRELLIS organic" }, data: {} }).licenseClass, "blocked_pending");
    assert.equal(classifyProvenance({ meta: { source: "trellis" }, data: {} }).licenseClass, "blocked_pending");
    assert.equal(classifyProvenance({ meta: { source: "fal" }, data: {} }).licenseClass, "blocked_pending");
    assert.equal(classifyProvenance({ meta: { generator: "huggingface" }, data: {} }).licenseClass, "blocked_pending");
    // Declaration-only owned is not owned: owned requires a server
    // gen3d record bound to the actual bytes.
    assert.equal(classifyProvenance({ meta: { licenseClass: "owned", file: "x.glb" }, data: {} }).licenseClass, "blocked_pending");
    assert.equal(classifyProvenance({ meta: {}, data: {} }).licenseClass, "unknown");
  });
});
