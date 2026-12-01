// grounding-decompose-condition-009.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-grounding-009 — Decompose returned a single atomic claim that
// just repeated the input for "Water boils at 100 °C at sea level":
// the claim asserts a temperature AND a pressure condition, but no
// connective or comma separates them, so the splitter left it whole.
// claimDecomposition now splits a trailing " at <phrase>" condition
// (head >= 5 words; tail 2–4 verbless words, no digits) and types the
// condition component "conditional". On the pristine handler the
// ticket's claim decomposes to 1 component and this test fails.
//
// Run: node --test server/tests/grounding-decompose-condition-009.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerGroundingActions from "../domains/grounding.js";

const actions = new Map();
registerGroundingActions((domain, action, fn) => actions.set(`${domain}:${action}`, fn));
const ctx = { actor: { userId: "test" }, userId: "test" };
const decompose = (text) => actions.get("grounding:claimDecomposition")(ctx, null, { claim: { text }, evidence: [] });

describe("FIX-grounding-009 — a trailing condition phrase is its own atomic claim", () => {
  it("the ticket's claim splits into the assertion and the sea-level condition", () => {
    const r = decompose("Water boils at 100 °C at sea level");
    assert.equal(r.ok, true);
    assert.equal(r.result.atomicClaimCount, 2);
    assert.equal(r.result.components[0].text, "Water boils at 100 °C");
    assert.equal(r.result.components[0].claimType, "quantitative");
    assert.equal(r.result.components[1].text, "at sea level");
    assert.equal(r.result.components[1].claimType, "conditional");
    assert.equal(r.result.logicalStructure, "conditional");
  });

  it("a measurement tail is not split off the assertion", () => {
    const r = decompose("The sample was heated at 100 degrees for an hour");
    assert.equal(r.ok, true);
    // "at 100 degrees..." carries digits/a long tail — no condition split.
    assert.equal(r.result.atomicClaimCount, 1);
    assert.equal(r.result.components[0].text, "The sample was heated at 100 degrees for an hour");
  });

  it("a single-word idiom tail is not split", () => {
    const r = decompose("The committee finally approved the budget at length");
    assert.equal(r.ok, true);
    assert.equal(r.result.atomicClaimCount, 1);
  });

  it("the connective splits still work alongside the condition split", () => {
    const r = decompose("The city built the bridge and it opened in 1990 because traffic demanded it");
    assert.equal(r.ok, true);
    assert.ok(r.result.atomicClaimCount >= 2, `expected >= 2, got ${r.result.atomicClaimCount}`);
  });
});
