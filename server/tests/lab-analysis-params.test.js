// Lab Analysis room pins — user-entered inputs reach calibrationCurve /
// qcAnalysis / sampleTracker / experimentDesign via params (lensRun
// input), the same bridge design-experiment already had. Artifact-data
// path (agent/DTU) must keep working and take precedence.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLabActions from "../domains/lab.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, params = {}, data = {}) =>
  ACTIONS.get(`lab.${name}`)({ actor: { userId: "user_a" }, userId: "user_a" }, { id: null, data }, params);
before(() => registerLabActions(register));
beforeEach(() => { globalThis._concordSTATE = {}; });

describe("lab analysis — params bridge", () => {
  it("calibrationCurve fits entered standards + unknowns from params", () => {
    const r = call("calibrationCurve", {
      standards: [
        { concentration: 0, response: 0.01 }, { concentration: 1, response: 0.11 },
        { concentration: 2, response: 0.21 }, { concentration: 3, response: 0.31 },
      ],
      unknowns: [{ id: "TEST-A", response: 0.16 }], model: "linear",
    });
    assert.equal(r.ok, true);
    assert.ok(r.result.rSquared > 0.999);
    assert.ok(Math.abs(r.result.unknownResults[0].computedConcentration - 1.5) < 0.01);
    assert.equal(r.result.unknownResults[0].withinRange, true);
  });

  it("qcAnalysis evaluates Westgard from entered controls + targets", () => {
    const r = call("qcAnalysis", {
      controls: [{ value: 100 }, { value: 101 }, { value: 99 }, { value: 112 }],
      targetMean: 100, targetSD: 2,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.inControl, false, "112 is >3 SD from target");
    assert.ok(r.result.westgardViolations.some(v => v.rule === "1-3s"));
    assert.equal(r.result.leveyJennings.length, 4);
  });

  it("sampleTracker computes custody/TAT from entered samples", () => {
    const r = call("sampleTracker", {
      samples: [{
        id: "TEST-1", type: "blood", receivedAt: "2026-12-23T09:00:00Z",
        steps: [
          { action: "received", timestamp: "2026-12-23T09:00:00Z", operator: "Ada" },
          { action: "reported", timestamp: "2026-12-23T12:00:00Z", operator: "Ben" },
        ],
      }],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.samples[0].turnaroundMinutes, 180);
    assert.equal(r.result.samples[0].chainOfCustodyComplete, true);
    assert.equal(r.result.custodyCompliance, 100);
  });

  it("experimentDesign builds factorial from entered factors", () => {
    const r = call("experimentDesign", {
      factors: [{ name: "Temp", levels: ["60", "80"] }, { name: "Time", levels: ["10", "20"] }],
      type: "full-factorial", replicates: 2,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.totalRuns, 8);
    assert.equal(r.result.degreesOfFreedom.error, 4);
  });

  it("artifact.data still wins over params (agent path unchanged)", () => {
    const r = call("calibrationCurve",
      { standards: [{ concentration: 0, response: 9 }, { concentration: 1, response: 9 }] },
      { standards: [{ concentration: 0, response: 0 }, { concentration: 2, response: 4 }] });
    assert.equal(r.ok, true);
    assert.equal(r.result.coefficients.slope, 2);
  });

  it("empty entered input is refused, never fabricated", () => {
    assert.equal(call("calibrationCurve", { standards: [] }).ok, false);
    assert.equal(call("qcAnalysis", { controls: [{ value: 1 }] }).ok, false);
    assert.equal(call("sampleTracker", { samples: [] }).ok, false);
    assert.equal(call("experimentDesign", { factors: [] }).ok, false);
  });
});
