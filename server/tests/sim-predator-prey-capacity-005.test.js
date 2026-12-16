// sim-predator-prey-capacity-005.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-sim-005 — the Predator-Prey agent model hung on "Stepping
// agents…": prey breeding had no ceiling, so once the predators
// starved off the herd grew ×(1 + breedRate) per step with the whole
// herd iterated per step, and the panel's default run never returned
// (reproduced at handler level on the pristine domain: no result
// within 60 s — the pristine failure of this gate is non-completion,
// observed under an external timeout). The grid is now the carrying
// capacity: breeding fills only the room survivors leave under
// grid*grid, so the population can never exceed it.
//
// Run: node --test server/tests/sim-predator-prey-capacity-005.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerSimActions from "../domains/sim.js";

const ACTIONS = new Map();
registerSimActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const agentBased = (params) => ACTIONS.get("sim.agentBased")({}, { data: {} }, params);

describe("FIX-sim-005 — predator-prey completes within the grid's carrying capacity", () => {
  it("the panel's default run returns a full series", () => {
    const r = agentBased({ kind: "predator-prey", steps: 80, gridSize: 40, seed: 12345 });
    assert.equal(r.ok, true);
    assert.equal(r.result.series.length, 81);
    assert.ok(r.result.peakPrey <= 40 * 40, `peakPrey ${r.result.peakPrey} exceeds the grid`);
    assert.ok(r.result.agents.length <= 800);
  });

  it("even maximal breeding with no hunting stays at the cap", () => {
    const r = agentBased({ kind: "predator-prey", steps: 120, gridSize: 20, seed: 7, preyBreedRate: 1, huntSuccess: 0 });
    assert.equal(r.ok, true);
    assert.ok(r.result.peakPrey <= 20 * 20, `peakPrey ${r.result.peakPrey} exceeds the grid`);
  });

  it("the SIR model is untouched", () => {
    const r = agentBased({ kind: "sir", steps: 40, gridSize: 40, seed: 12345 });
    assert.equal(r.ok, true);
    assert.equal(r.result.series.length, 41);
  });
});
