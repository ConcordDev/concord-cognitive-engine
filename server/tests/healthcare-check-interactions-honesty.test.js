// healthcare.checkInteractions must say what it actually checked and never
// imply "safe".
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensRun } from "./depth/_harness.js";

const rx = [
  { drug: "Warfarin", rxcui: "11289" },
  { drug: "Aspirin", rxcui: "1191" },
  { drug: "Lisinopril", rxcui: "29046" },
];

describe("healthcare.checkInteractions honesty", () => {
  it("no reference table: checked:false, reason, nothing implied clear", async () => {
    const r = await lensRun("healthcare", "checkInteractions", { data: { prescriptions: rx } });
    assert.equal(r.result.checked, false);
    assert.equal(r.result.reason, "no_interaction_reference");
    assert.equal(r.result.pairsChecked, 0);
    assert.equal(r.result.knownInteractionsSupplied, 0);
    assert.equal(r.result.basis, "supplied-table");
    assert.match(r.result.message, /nothing was checked/);
    assert.doesNotMatch(JSON.stringify(r.result), /safe/i);
  });

  it("table with matching pair: found, with counts", async () => {
    const r = await lensRun("healthcare", "checkInteractions", {
      data: { prescriptions: rx, knownInteractions: [{ pair: ["11289", "1191"], severity: "critical", description: "bleeding" }] },
    });
    assert.equal(r.result.checked, true);
    assert.equal(r.result.interactionsFound, 1);
    assert.equal(r.result.pairsChecked, 3);
    assert.equal(r.result.knownInteractionsSupplied, 1);
    assert.equal(r.result.hasCritical, true);
  });

  it("table with no match: 0 found, checked true, no 'safe' anywhere", async () => {
    const r = await lensRun("healthcare", "checkInteractions", {
      data: { prescriptions: rx, knownInteractions: [{ pair: ["1", "2"], severity: "major", description: "x" }] },
    });
    assert.equal(r.result.checked, true);
    assert.equal(r.result.interactionsFound, 0);
    assert.equal(r.result.basis, "supplied-table");
    assert.doesNotMatch(JSON.stringify(r.result), /safe/i);
  });
});
