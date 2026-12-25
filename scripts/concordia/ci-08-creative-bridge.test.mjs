import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { bridgeRecord, validateCreativeDesign, CREATIVE_LABEL }
  from "../../server/lib/concordia-creative-bridge.js";
const good = { designId: "d1", kind: "firearm", label: CREATIVE_LABEL,
  licence: "creator-owned" };
describe("CI-08 creative bridge", () => {
  it("valid Creative design records labelled, unspawned, uncharged", () => {
    const r = bridgeRecord(good, { nowMs: 5 });
    assert.equal(r.ok, true); assert.equal(r.record.label, CREATIVE_LABEL);
    assert.equal(r.record.spawned, false); assert.equal(r.record.charged, null);
    assert.match(r.record.ckSc10, /pending/);
  });
  it("licence gate refuses missing/none licence by name", () => {
    for (const licence of [undefined, "", "none", "unknown"])
      assert.match(bridgeRecord({ ...good, licence }).reason, /licence-gate/);
  });
  it("unlabelled or verdict-claiming Creative design refused", () => {
    assert.equal(validateCreativeDesign({ ...good, label: "gun" }).ok, false);
    assert.match(bridgeRecord({ ...good, verdict: { status: "PASS" } }).reason,
      /engineering-verdict/);
    assert.equal(bridgeRecord({ ...good, physicsVerified: true }).ok, false);
  });
  it("engineering path reuses manifest verdict classification", () => {
    assert.equal(bridgeRecord({ designClass: "engineering", designId: "e1",
      verdict: { status: "PASS" } }).record.verdictClass, "verified-pass");
    assert.equal(bridgeRecord({ designClass: "engineering", designId: "e2",
      verdict: null }).reason, "design_unverified");
    assert.match(read("server/lib/concordia-creative-bridge.js"),
      /conkay\/inhabit\/manifest\.js/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CreativeConkayBridge, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.creative\.conkayBridge': false/);
  });
});
