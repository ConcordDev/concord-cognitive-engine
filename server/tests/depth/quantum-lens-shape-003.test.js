// FIX-quantum-003, end to end: the request the quantum lens actually sends
// ({ circuit: { qubits, gates:[{ gate, targets }] } } — ComposerPanel.tsx)
// must reach the domain handler and come back with the shape the lens renders
// (statevector + Bloch vectors), not the flat compute shape that made the
// lens show "|undefined⟩", NaN% and a blank Bloch sphere. The flat spec keeps
// working (tests/depth/quantum-behavior.test.js pins it).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensRun } from "./_harness.js";

describe("quantum lens request shape (FIX-quantum-003)", () => {
  it("H on |0⟩ via { circuit } returns a 0.5/0.5 statevector and a Bloch vector on +x", async () => {
    const r = await lensRun("quantum", "simulateCircuit", {
      params: { circuit: { qubits: 1, gates: [{ gate: "H", targets: [0] }] }, shots: 64 },
    });
    assert.equal(r.ok, true);
    const sv = r.result.statevector;
    assert.ok(Array.isArray(sv), "statevector table present");
    for (const s of ["0", "1"]) {
      const row = sv.find((p) => p.state === s);
      assert.ok(row, `state |${s}⟩ present`);
      assert.ok(Math.abs(row.probability - 0.5) < 1e-6);
    }
    assert.ok(Array.isArray(r.result.bloch) && r.result.bloch.length === 1, "one Bloch vector");
    const b = r.result.bloch[0];
    assert.ok(Math.abs(b.x - 1) < 1e-6 && Math.abs(b.y) < 1e-6 && Math.abs(b.z) < 1e-6, `Bloch on +x, got ${JSON.stringify(b)}`);
    assert.equal(r.result.measurements.shots, 64);
  });

  it("analyzeCircuit via { circuit } returns the domain's circuit metrics", async () => {
    const r = await lensRun("quantum", "analyzeCircuit", {
      params: { circuit: { qubits: 2, gates: [{ gate: "H", targets: [0] }, { gate: "CNOT", controls: [0], targets: [1] }] } },
    });
    assert.equal(r.ok, true);
    // H on q0 (cycle 1), then CNOT q0→q1 (cycle 2): depth 2, both Clifford.
    assert.equal(r.result.qubits, 2);
    assert.equal(r.result.totalGates, 2);
    assert.equal(r.result.circuitDepth, 2);
    assert.deepEqual(r.result.gateCounts, { H: 1, CNOT: 1 });
    assert.equal(r.result.cliffordCount, 2);
    assert.equal(r.result.qubitUtilization[0].gateCount, 2);
  });

  it("an empty request is still refused, not simulated", async () => {
    const r = await lensRun("quantum", "simulateCircuit", { params: {} });
    const inner = r.result ?? r;
    assert.equal(inner.ok === false || r.ok === false, true);
  });
});
