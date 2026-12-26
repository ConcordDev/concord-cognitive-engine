import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { legacyRingRetirementPlan, RETIREMENT_STAGES }
  from "../../server/lib/concordia-legacy-ring-retirement.js";
describe("WF-13 legacy ring retirement", () => {
  it("flag off: legacy untouched, zero deletions, plan inert", () => {
    const out = legacyRingRetirementPlan({ inventory: [
      { id: "TEST-legacy-a", successor: "gate-transition" },
      { id: "TEST-legacy-b" } ] });
    assert.equal(out.counts.untouched, 2);
    assert.equal(out.counts.deletions, 0);
    assert.ok(out.rows.every((r) => r.delete === false));
    assert.equal(RETIREMENT_STAGES.at(-1), "retire-record-only");
  });
  it("flag on: successor migrates, unnamed successor held, still no deletion", () => {
    const out = legacyRingRetirementPlan({ flagOn: true, inventory: [
      { id: "TEST-a", successor: "sere-settlements" }, { id: "TEST-b" } ] });
    assert.equal(out.counts.migrate, 1); assert.equal(out.counts.held, 1);
    assert.equal(out.counts.deletions, 0);
    assert.match(out.editor, /WF-05/);
  });
  it("empty inventory honest-empty (none found in tree by name)", () => {
    const out = legacyRingRetirementPlan({});
    assert.equal(out.empty, true); assert.match(out.emptyReason, /honest-empty/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldLegacyRingRetirement, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.legacyRingRetirement': false/);
  });
});
