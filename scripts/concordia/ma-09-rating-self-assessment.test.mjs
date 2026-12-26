import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { ratingSelfAssessment, MATURE_SYSTEMS }
  from "../../server/lib/concordia-rating-self-assessment.js";
describe("MA-09 rating self-assessment", () => {
  it("every inventoried system source file really exists in tree", () => {
    for (const s of MATURE_SYSTEMS)
      assert.ok(fs.existsSync(path.join(ROOT, s.source)), s.source);
    const present = MATURE_SYSTEMS.map((s) => s.id);
    const out = ratingSelfAssessment({ presentSystemIds: present });
    assert.equal(out.counts.present, MATURE_SYSTEMS.length);
    assert.equal(out.counts.absent, 0);
    assert.equal(out.ratingClaimed, null);
    assert.equal(out.goreOff, true);
    assert.match(out.editor, /MA-04/);
  });
  it("absent systems named, descriptors only for present systems", () => {
    const out = ratingSelfAssessment({ presentSystemIds: ["mature-settings"] });
    assert.equal(out.descriptors.length, 1);
    assert.equal(out.absentNamed.length, MATURE_SYSTEMS.length - 1);
    assert.ok(out.absentNamed.includes("creature-gore"));
    const none = ratingSelfAssessment({});
    assert.equal(none.descriptors.length, 0);
    assert.equal(none.ratingClaimed, null);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureRatingSelfAssessment, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.ratingSelfAssessment': false/);
  });
});
