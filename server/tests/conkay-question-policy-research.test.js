// CK-RS-10 pin: the question policy routes UNKNOWN -> RESEARCH ->
// (SOURCED | ASSUMED-bounded | ASK), and never blocks a check
// terminally (Sentinel plan RS table). Plan pin: a missing `material`
// for a bracket -> a research step is queued; the check runs on the
// bounded value; no `unknown` blocks remain after research.
// On the pre-fix tree question-policy.js has no researchPlan -- the
// tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { researchPlan, questionsFor, MAX_QUESTIONS } from "../lib/conkay/chat/question-policy.js";

const bracketClaims = {
  load: { status: "design input" }, length: { status: "design input" }, width: { status: "design input" },
  // material, safetyFactor, support, section: unknown / absent
};

describe("CK-RS-10 research disposition (question policy)", () => {
  it("plan pin, first half: a missing material for a bracket queues a RESEARCH step, not a question and not a block", () => {
    const plan = researchPlan("bracket", bracketClaims);
    const material = plan.dispositions.find((d) => d.field === "material");
    assert.equal(material.disposition, "research");
    assert.deepEqual(plan.researchQueue, ["material", "safetyFactor", "support"]);
    assert.deepEqual(plan.questions, [], "nothing is asked before research has run");
    assert.ok(plan.running.includes("load"));
  });

  it("plan pin, second half: on a bounded outcome the check RUNS at the worst end; no unknown blocks remain", () => {
    const plan = researchPlan("bracket", bracketClaims, {
      material: { status: "conflict", interval: { min: 240, max: 290 } },
      safetyFactor: { status: "sourced", value: 1.67, unit: null, sourceId: "openstax", locator: "CITED_DEFAULTS" },
      support: { status: "exhausted" },
    });
    const material = plan.dispositions.find((d) => d.field === "material");
    assert.equal(material.disposition, "assumed-bounded");
    assert.deepEqual(material.interval, { min: 240, max: 290 });
    assert.equal(material.runsAtWorstEnd, true);
    assert.ok(plan.running.includes("material"), "beam.allowable-stress runs on the bounded value");
    assert.equal(plan.dispositions.find((d) => d.field === "safetyFactor").disposition, "sourced");
    const support = plan.dispositions.find((d) => d.field === "support");
    assert.equal(support.disposition, "unknown");
    assert.equal(support.terminal, false, "an unsettled non-ask field is non-terminal");
    assert.ok(plan.dispositions.every((d) => d.disposition !== "research"), "after research, no field is left merely queued");
  });

  it("ASK is reserved: an ask-class field is asked only after research is spent, and the cap holds", () => {
    const noResearchYet = researchPlan("bracket", {});
    assert.equal(noResearchYet.dispositions.find((d) => d.field === "load").disposition, "research", "even a safety load researches first");
    const spent = researchPlan("bracket", {}, {
      load: { status: "exhausted" }, length: { status: "rejected", reason: "out_of_physical_bounds" },
      width: { status: "exhausted" }, material: { status: "exhausted" }, safetyFactor: { status: "exhausted" }, support: { status: "exhausted" }, section: { status: "exhausted" },
    });
    assert.deepEqual(spent.questions.map((q) => q.field), ["load", "length", "width"]);
    assert.ok(spent.questions.length <= MAX_QUESTIONS);
    assert.equal(spent.dispositions.find((d) => d.field === "material").terminal, false);
  });

  it("a rejected research result never becomes a value: the field falls through to ask/unknown, valueless", () => {
    const plan = researchPlan("bracket", bracketClaims, { material: { status: "rejected", reason: "out_of_physical_bounds" } });
    const material = plan.dispositions.find((d) => d.field === "material");
    assert.equal(material.disposition, "unknown");
    assert.equal(material.value, undefined);
    assert.ok(!plan.running.includes("material"));
  });

  it("questionsFor is unchanged for callers that do not research (regression)", () => {
    const q = questionsFor("bracket", bracketClaims);
    assert.deepEqual(q.questions.map((x) => x.field), ["load", "length", "width"].filter((f) => !bracketClaims[f]), "load/length/width are given; nothing asked");
    assert.deepEqual(q.unknowns.map((u) => u.field), ["material", "safetyFactor", "support"]);
  });
});
