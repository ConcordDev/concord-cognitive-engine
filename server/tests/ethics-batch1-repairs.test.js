// ethics-batch1-repairs.test.js — Pair 2 Batch 1, Ethics (B11).
//
// F2 — the Bias Audit counts the numeric outcome forms (1/0,
// true/false) instead of silently zeroing them; unrecognized
// outcome values are refused BY NAME; the printed p is the
// chi-squared value at the table's true degrees of freedom
// (df = groups − 1), not df=2's value everywhere; favored /
// disadvantaged labels appear only when rates actually differ.
// F3 — the Deontological score responds to the act/omission
// structure (trolley: acting to kill one scores below omitting
// while five die — and the two DIFFER), and every scored option
// carries per-framework verdict text stating its rule + numbers.
// F4 — exact ties are labelled ties (decision matrix + stakeholder
// map headline), never crowned to the first option.
// F5 — a missing matrix rating refuses the run, naming the gap;
// a present non-numeric score keeps the degrade-graceful contract.
// F6 — stakeholder impact names the Mitchell-Agle-Wood salience
// CLASS, returns the salience + equity derivations, and counts a
// stakeholder with any vulnerability + negative impact as
// vulnerable-harmed.
// F7 — archiving the same review twice files ONE case.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEthicsActions from "../domains/ethics.js";
import { peelRedundantArtifactWrapper } from "../lib/lens-input-normalize.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
function call(name, ctx, rawInput = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`ethics.${name} not registered`);
  const input = peelRedundantArtifactWrapper(rawInput);
  const virtualArtifact = { id: null, title: rawInput?.title ?? null, domain: "ethics", type: "domain_action", data: input || {}, meta: {} };
  return fn(ctx, virtualArtifact, input || {});
}
before(() => { registerEthicsActions(registerLensAction); });
beforeEach(() => {
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});
const ctxA = { actor: { userId: "eth_b1_a" }, userId: "eth_b1_a" };

// The walk's engineered dataset: 8/10 female positive, 4/10 male.
function decisionsWith(outcomeFor) {
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push({ outcome: outcomeFor(i < 8), attributes: { gender: "female" } });
  for (let i = 0; i < 10; i++) rows.push({ outcome: outcomeFor(i < 4), attributes: { gender: "male" } });
  return rows;
}

describe("F2 — biasDetection counts numeric outcomes, prices p at true df", () => {
  it("1/0 outcomes: female 80% / male 40%, ratio 0.5, χ² 3.333, p at df=1", () => {
    const r = call("biasDetection", ctxA, { decisions: decisionsWith((p) => (p ? "1" : "0")), protectedAttributes: ["gender"] });
    assert.equal(r.ok, true);
    const g = r.result.attributes.gender;
    assert.equal(g.groups.find((x) => x.group === "female").positiveRate, 80);
    assert.equal(g.groups.find((x) => x.group === "male").positiveRate, 40);
    assert.equal(g.disparateImpactRatio, 0.5);
    assert.equal(g.chiSquared, 3.333);
    // df=1: p ≈ 0.0679 — NOT the df=2 value 0.1889.
    assert.ok(Math.abs(g.pValueApprox - 0.0679) < 0.002, `p=${g.pValueApprox}`);
    assert.equal(g.favoredGroup, "female");
    assert.equal(g.disadvantagedGroup, "male");
    assert.equal(r.result.overallAssessment, "isolated_bias"); // one attribute biased
  });

  it("word-form control unchanged (approved/denied)", () => {
    const r = call("biasDetection", ctxA, { decisions: decisionsWith((p) => (p ? "approved" : "denied")), protectedAttributes: ["gender"] });
    assert.equal(r.result.attributes.gender.disparateImpactRatio, 0.5);
  });

  it("unrecognized outcomes are refused by name, never silently zeroed", () => {
    const r = call("biasDetection", ctxA, { decisions: decisionsWith((p) => (p ? "maybe" : "0")), protectedAttributes: ["gender"] });
    assert.equal(r.ok, false);
    assert.match(r.error, /unrecognized outcome values: maybe/);
  });

  it("equal rates carry no favored/disadvantaged labels", () => {
    const rows = [];
    for (let i = 0; i < 10; i++) rows.push({ outcome: i < 5 ? "1" : "0", attributes: { gender: "female" } });
    for (let i = 0; i < 10; i++) rows.push({ outcome: i < 5 ? "1" : "0", attributes: { gender: "male" } });
    const r = call("biasDetection", ctxA, { decisions: rows, protectedAttributes: ["gender"] });
    const g = r.result.attributes.gender;
    assert.equal(g.favoredGroup, undefined);
    assert.equal(g.disadvantagedGroup, undefined);
  });
});

describe("F3 — deontology moves with act/omission; reasoning text ships", () => {
  it("the trolley: pulling (act) and not pulling (omission) score differently on duty", () => {
    const r = call("multiFrameworkDilemma", ctxA, {
      dilemma: "A runaway trolley is heading toward five workers. You can pull a lever to divert it onto a second track, where it will strike one worker. Should you pull?",
      options: [
        { name: "Pull the lever", description: "Pull the lever to divert the trolley onto the second track.", benefitScore: 80, harmScore: 20 },
        { name: "Do not pull the lever", description: "Leave the lever alone and let the trolley continue on its course.", benefitScore: 20, harmScore: 80 },
      ],
    });
    assert.equal(r.ok, true);
    const pull = r.result.options.find((o) => o.name === "Pull the lever");
    const dont = r.result.options.find((o) => o.name === "Do not pull the lever");
    assert.equal(pull.scores.utilitarian, 80);
    assert.equal(dont.scores.utilitarian, 20);
    // Act: 50 − 20×0.4 = 42. Omission: 50 − 80×0.05 = 46.
    assert.equal(pull.scores.deontological, 42);
    assert.equal(dont.scores.deontological, 46);
    assert.notEqual(pull.scores.deontological, dont.scores.deontological);
    for (const o of [pull, dont]) {
      assert.ok(o.reasoning.utilitarian.includes("Net welfare"));
      assert.ok(o.reasoning.deontological.length > 20);
      assert.ok(o.reasoning.virtue.length > 20);
    }
    assert.match(pull.reasoning.deontological, /acts:/);
    assert.match(dont.reasoning.deontological, /omits/);
  });
});

describe("F4/F5 — matrix ties labelled; missing ratings refused", () => {
  const criteria = [{ name: "Care", weight: 1 }, { name: "Cost", weight: 1 }];
  it("an exact tie returns winner null + the tied names", () => {
    const r = call("decisionMatrix", ctxA, {
      title: "tie", criteria,
      options: [
        { name: "Option A", scores: { Care: 5, Cost: 5 } },
        { name: "Option B", scores: { Care: 5, Cost: 5 } },
      ],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.winner, null);
    assert.deepEqual([...r.result.tie].sort(), ["Option A", "Option B"]);
  });

  // F5's refusal lives at the FORM seam (the FE suite pins it: the
  // panel refuses an unrated cell in words and never calls the
  // macro). At the macro, partial scoring is a pinned standing
  // contract (FIX-ethics-012) and stands: an absent score reads as
  // the caller's stated 0. Recorded here so the boundary is explicit.
  it("macro contract stands: partial scoring still answers (refusal is the form's)", () => {
    const r = call("decisionMatrix", ctxA, {
      title: "partial", criteria,
      options: [
        { name: "Option A", scores: { Care: 10 } },
        { name: "Option B", scores: { Care: 5, Cost: 5 } },
      ],
    });
    assert.equal(r.ok, true);
  });

  it("a present non-numeric score keeps the degrade-graceful contract", () => {
    const r = call("decisionMatrix", ctxA, {
      title: "text", criteria: [{ name: "c", weight: 1 }],
      options: [{ name: "X", scores: { c: "not-a-number" } }],
    });
    assert.equal(r.ok, true);
  });

  it("stakeholder map: an exact tie at the top is a tie, not a Best", () => {
    const r = call("stakeholderMap", ctxA, {
      title: "tie map", options: ["keep", "cut"],
      stakeholders: [{ name: "Workers", group: "staff", vulnerability: 0, impacts: { keep: 10, cut: 10 } }],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.bestOption, null);
    assert.deepEqual([...r.result.tie].sort(), ["cut", "keep"]);
  });
});

describe("F6 — stakeholder impact: MAW class, derivations, vulnerable count", () => {
  it("the walk's probe: class dominant, salience 63 derived, 1 vulnerable harmed", () => {
    const r = call("stakeholderImpact", ctxA, {
      stakeholders: [{ name: "probe resident", group: "residents", power: 50, interest: 50, impact: -20, vulnerability: 40 }],
    });
    assert.equal(r.ok, true);
    const s0 = r.result.stakeholders[0];
    assert.equal(s0.weightedImpact, -28);
    assert.equal(s0.salience, 63);
    assert.equal(s0.salienceClass, "dominant"); // power + legitimacy present, urgency not
    assert.match(s0.salienceNote, /salience 63 = mean of power 50, urgency 40/);
    assert.equal(r.result.summary.vulnerableHarmed, 1);
    // equity: 100 − 20 (1 vulnerable harmed) − 20 (more harmed than benefited) = 60
    assert.equal(r.result.equityScore, 60);
    assert.match(r.result.equityNote, /equity 60 = 100 − 20 \(1 vulnerable harmed × 20\) − 20/);
  });
});

describe("F7 — archiving one review twice files one case", () => {
  it("the second archive returns the standing case as a duplicate", () => {
    const a = call("archiveCase", ctxA, { title: "T", dilemma: "D", resolution: "R", sourceReviewId: "rev_1" });
    const b = call("archiveCase", ctxA, { title: "T", dilemma: "D", resolution: "R", sourceReviewId: "rev_1" });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(b.result.duplicate, true);
    assert.equal(b.result.id, a.result.id);
    const list = call("searchCases", ctxA, {});
    assert.equal(list.result.total, 1);
  });
});
