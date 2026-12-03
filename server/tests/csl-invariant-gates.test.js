// csl-invariant-gates — checkInvariants, the pre-persist checks a CSL turn
// runs (and that the memoryBudgetCompliance proof obligation reads).
// docs/SPRINT-38-PROOFS-BLOCKING.md cites this file; it was never committed.
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { checkInvariants } from "../lib/csl-invariant-gates.js";

const saved = process.env.CONCORD_CSL_TURN_BUDGET_BYTES;
afterEach(() => {
  if (saved === undefined) delete process.env.CONCORD_CSL_TURN_BUDGET_BYTES;
  else process.env.CONCORD_CSL_TURN_BUDGET_BYTES = saved;
});
const check = (r, name) => r.proofArtifact.checks.find((c) => c.name === name);

describe("checkInvariants", () => {
  it("passes a small, well-formed turn and reports every check", async () => {
    const r = await checkInvariants(null, { turnId: "t1", macroResult: { ok: true }, context: [] });
    assert.equal(r.isValid, true);
    assert.equal(r.proofArtifact.turnId, "t1");
    assert.deepEqual(r.proofArtifact.checks.map((c) => c.name),
      ["working_set_budget", "memory_pressure", "envelope_valid", "lattice_bounds", "kv_retention_policy", "result_format"]);
  });

  it("fails the working-set budget when the turn is larger than CONCORD_CSL_TURN_BUDGET_BYTES", async () => {
    process.env.CONCORD_CSL_TURN_BUDGET_BYTES = "100";
    const r = await checkInvariants(null, { macroResult: { ok: true, blob: "x".repeat(200) }, context: [] });
    assert.equal(r.isValid, false);
    assert.equal(check(r, "working_set_budget").pass, false);
    assert.ok(r.proofArtifact.workingSetBytes > 100);
  });

  it("fails lattice coordinates outside [-127, 127] and passes ones inside", async () => {
    const out = await checkInvariants(null, { macroResult: { ok: true }, latticeCoords: { lattice_x: 0, lattice_y: 200, lattice_z: 0 } });
    assert.equal(out.isValid, false);
    assert.equal(check(out, "lattice_bounds").pass, false);
    const inb = await checkInvariants(null, { macroResult: { ok: true }, latticeCoords: { lattice_x: -127, lattice_y: 127, lattice_z: 5 } });
    assert.equal(check(inb, "lattice_bounds").pass, true);
  });

  it("rejects an unknown KV retention policy and accepts the four known ones", async () => {
    const bad = await checkInvariants(null, { macroResult: { ok: true }, kvCacheRetentionPolicy: "FOREVER" });
    assert.equal(check(bad, "kv_retention_policy").pass, false);
    for (const p of ["PERSIST", "SESSION_TTL", "EXPIRE_7D", "EXPIRE_30D"]) {
      const ok = await checkInvariants(null, { macroResult: { ok: true }, kvCacheRetentionPolicy: p });
      assert.equal(check(ok, "kv_retention_policy").pass, true, p);
    }
  });

  it("fails a macro result with no ok field", async () => {
    const r = await checkInvariants(null, { macroResult: { data: 1 } });
    assert.equal(r.isValid, false);
    assert.equal(check(r, "result_format").pass, false);
  });

  it("says plainly that the envelope check did not run, instead of reporting a validation", async () => {
    const r = await checkInvariants(null, { macroResult: { ok: true } });
    const env = check(r, "envelope_valid");
    assert.equal(env.checked, false);
    assert.match(env.detail, /^not_checked/);
    assert.equal(env.pass, true, "unchanged outcome: an unrun check does not fail the turn");
  });
});
