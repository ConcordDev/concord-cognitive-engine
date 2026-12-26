import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { describeWorldObject, describeWorldObjects }
  from "../../server/lib/concordia-dtu-world-objects.js";
const anchors = ["anchor:stall-1", "anchor:storefront-2"];
describe("CI-05 DTU world objects", () => {
  it("tradeable DTU at known anchor describes; unknown anchor refused", () => {
    const dtu = { id: "dtu-1", title: "Chair",
      meta: { license_class: "tradeable", kind: "furniture" } };
    const r = describeWorldObject(dtu,
      { anchorId: "anchor:stall-1", anchorIds: anchors });
    assert.equal(r.ok, true);
    assert.equal(r.descriptor.licenseClass, "tradeable");
    assert.equal(r.descriptor.recordOnly, true);
    assert.equal(describeWorldObject(dtu,
      { anchorId: "anchor:nope", anchorIds: anchors }).reason,
      "unknown-anchor");
  });
  it("raw Mixamo + blocked + unknown licence refused pinned", () => {
    const mixamo = { id: "dtu-m", meta: { source: "mixamo",
      file: "hero.fbx" } };
    assert.match(describeWorldObject(mixamo, {}).reason, /mixamo/);
    const blocked = { id: "dtu-b", meta: { license_class: "blocked_pending" } };
    assert.match(describeWorldObject(blocked, {}).reason, /blocked/);
    const unknown = { id: "dtu-u", meta: {} };
    assert.match(describeWorldObject(unknown, {}).reason, /unknown/);
    const creative = { id: "dtu-c", meta: { license_class: "tradeable",
      design_origin: "conkay_creative" } };
    assert.equal(describeWorldObject(creative, {}).reason,
      "creative-label-required");
    const labelled = { id: "dtu-c2", meta: { license_class: "tradeable",
      design_origin: "conkay_creative",
      label: "Concordia design via ConKay — game item" } };
    assert.equal(describeWorldObject(labelled, {}).ok, true);
  });
  it("batch separates placed/refused, honest empty", () => {
    const r = describeWorldObjects([{ id: "x", meta: {} }], {});
    assert.equal(r.empty, true); assert.equal(r.refused.length, 1);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyDtuWorldObjects, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.dtuWorldObjects': false/);
  });
});
