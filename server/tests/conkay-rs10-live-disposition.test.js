// CK-RS-10 wired into the live solve (the replay's missing-material case):
// a field the NLP solver fills from an uncited default is an UNKNOWN the
// research disposition governs — researchPlan queues the step, the checks
// stand on the bounded value actually used, and the summary carries the
// disposition so the reply can say so. On the base code the summary has
// no research block at all: the default is visible only inside
// uncitedDefaults and the material field reads "unknown" while the
// checks ran on steel-a36.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { solveDesignText, summarizeDesignSolve } from "../lib/conkay/nlp-design-intent.js";

const summarize = (text) => summarizeDesignSolve(solveDesignText(text));

describe("CK-RS-10 live disposition (conkay_design solve summary)", () => {
  it("the replay case: an unnamed material queues research and names the bounded value used", () => {
    const s = summarize("Design a wall bracket to hold a 50 kg load. I haven't chosen a material.");
    assert.equal(s.ok, true);
    assert.equal(s.part, "bracket");
    assert.ok(Array.isArray(s.research), "the summary carries the research dispositions");
    const mat = s.research.find((r) => r.field === "material");
    assert.ok(mat, "the material field is dispositioned");
    assert.equal(mat.disposition, "research");
    assert.equal(mat.usedValue, "steel-a36");
    assert.equal(mat.usedStatus, "uncited default");
    assert.ok(mat.blocks.includes("beam.allowable-stress"), "the disposition names the checks the field blocks");
    assert.deepEqual(s.materialUsed, { id: "steel-a36", status: "uncited default", disposition: "research" });
  });

  it("a named material is a design input: no research disposition for it", () => {
    const s = summarize("steel bracket, 0.3 m arm, 500 N at the tip, 80 mm wide, safety factor of 2");
    assert.equal(s.ok, true);
    assert.equal(s.material, "steel");
    assert.equal(s.materialUsed, undefined);
    assert.ok(!s.research?.some((r) => r.field === "material"));
  });

  it("a named grade on a beam: no material disposition, the solve stands as before", () => {
    const s = summarize("simply supported A36 steel beam, 4 m span, 10 kN at midspan, 200 mm wide");
    assert.equal(s.ok, true);
    assert.equal(s.materialUsed, undefined);
    assert.ok(!s.research?.some((r) => r.field === "material"));
  });

  it("other defaulted fields queue the same way (the bracket's assumed arm length)", () => {
    const s = summarize("Design a wall bracket to hold a 50 kg load. I haven't chosen a material.");
    const len = s.research?.find((r) => r.field === "length");
    assert.ok(len, "the assumed span queues under its policy field name");
    assert.equal(len.disposition, "research");
    assert.equal(len.usedUnit, "m");
  });
});
