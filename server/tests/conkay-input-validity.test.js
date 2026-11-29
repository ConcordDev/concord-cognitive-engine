// server/tests/conkay-input-validity.test.js
//
// CK-CR-03 (FIX-physics-003 at the registry layer): the solver envelope
// gains an input-validity gate beside the input-integrity guard. A run
// whose numeric inputs are non-finite, whose inputs violate the bounds
// its solver declared in inputBounds, or whose numeric outputs are NaN
// is demoted to NOT_COMPUTED with the named reason — it can
// never PASS, and no number rides along with the refusal. Bounds are
// declared per solver (beam.fea / beam.euler-buckling carry the first
// tranche: E, yield, section dims, Imin, length, K — all strictly
// positive by definition); the registry invents no ranges of its own.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listSolvers } from "../lib/conkay/index.js";
import { getSolver, envelope, inputValidityViolation, registerSolver } from "../lib/conkay/physics/registry.js";

const rawOk = (inputs = { E: { value: 200e9, unit: "Pa" } }) => ({ inputs, outputs: { x: { value: 1 } }, assumptions: [] });
const wrap = (s, raw, opts = {}) => envelope(s, "t", raw, { runtimeMs: 0, revision: 1, ...opts });

describe("universal finiteness: no solver PASSes on a non-finite input or output", () => {
  it("holds for EVERY registered solver", () => {
    const ids = listSolvers().map((s) => s.id);
    assert.ok(ids.length > 20, `expected the full registry, got ${ids.length}`);
    for (const id of ids) {
      const s = getSolver(id);
      const nanEcho = wrap(s, { ...rawOk(), inputs: { probe: { value: NaN } } });
      assert.equal(nanEcho.status, "NOT_COMPUTED", id);
      assert.equal(nanEcho.reason, "input_non_finite:probe", id);
      assert.deepEqual(nanEcho.outputs, {}, `${id}: no number rides along with a refusal`);
      const infSupplied = wrap(s, rawOk(), { supplied: { probe: Infinity } });
      assert.equal(infSupplied.status, "NOT_COMPUTED", `${id}: supplied`);
      assert.equal(infSupplied.reason, "input_non_finite:probe", `${id}: supplied`);
      const nanOutput = wrap(s, { ...rawOk(), outputs: { probe: { value: NaN } } });
      assert.equal(nanOutput.status, "NOT_COMPUTED", `${id}: output`);
      assert.equal(nanOutput.reason, "output_non_finite:probe", `${id}: output`);
      assert.equal(wrap(s, rawOk()).status, "PASS", `${id}: a clean run is untouched`);
    }
  });

  it("judges only scalar numbers: strings, ranges and nested objects are not violations", () => {
    const s = getSolver("beam.fea");
    const raw = {
      inputs: { support: { value: "simply-supported" }, note: { value: "abc" } },
      outputs: { range: { value: { low: 1, high: 2 } }, label: { value: "ok" } },
      assumptions: [],
    };
    assert.equal(inputValidityViolation(s, raw, {}), null);
    assert.equal(wrap(s, raw).status, "PASS");
  });

  it("a +Infinity OUTPUT is a designed value (factor semantics), never demoted", () => {
    // Corpus instance: frame-structure.js emits <case>.bucklingFactor and
    // branches on Number.isFinite(it) — a load case with no buckling
    // demand has an infinite factor by construction (conkay-frame-fe's
    // chassis screen carries one in a PASS/WARN envelope). The gate's
    // output leg therefore judges NaN only; inputs stay full-strength.
    const s = getSolver("beam.fea");
    const raw = { ...rawOk(), outputs: { "bending.bucklingFactor": { value: Infinity, unit: "1" } } };
    assert.equal(inputValidityViolation(s, raw, {}), null);
    assert.equal(wrap(s, raw).status, "PASS");
  });
});

describe("declared bounds: the first tranche (beam.fea, beam.euler-buckling)", () => {
  it("beam.fea refuses a non-positive E or yield, by name, and passes a real one", () => {
    const s = getSolver("beam.fea");
    for (const [inputs, reason] of [
      [{ E: { value: -2 } }, "input_out_of_range:E (value -2, declared > 0)"],
      [{ E: { value: 0 } }, "input_out_of_range:E (value 0, declared > 0)"],
      [{ yield: { value: -355e6 } }, "input_out_of_range:yield (value -355000000, declared > 0)"],
      [{ flangeThickness: { value: 0 } }, "input_out_of_range:flangeThickness (value 0, declared > 0)"],
    ]) {
      const r = wrap(s, { ...rawOk(), inputs });
      assert.equal(r.status, "NOT_COMPUTED", JSON.stringify(inputs));
      assert.equal(r.reason, reason);
    }
    assert.equal(wrap(s, rawOk()).status, "PASS", "E = 200 GPa is in bounds");
  });

  it("beam.euler-buckling refuses non-positive Imin, length and K", () => {
    const s = getSolver("beam.euler-buckling");
    for (const [name, value] of [["Imin", -1], ["length", 0], ["K", 0]]) {
      const r = wrap(s, { inputs: { [name]: { value } }, outputs: { x: { value: 1 } }, assumptions: [] });
      assert.equal(r.status, "NOT_COMPUTED", name);
      assert.match(r.reason, new RegExp(`^input_out_of_range:${name} `), name);
    }
    const clean = wrap(s, { inputs: { E: { value: 200e9 }, Imin: { value: 1e-5 }, length: { value: 4 }, K: { value: 1 } }, outputs: { x: { value: 1 } }, assumptions: [] });
    assert.equal(clean.status, "PASS");
  });

  it("the bounds ride the receipt and the solver list", () => {
    const s = getSolver("beam.fea");
    const r = wrap(s, rawOk());
    assert.deepEqual(r.solver.inputBounds.E, { min: 0, exclusiveMin: true });
    const listed = listSolvers().find((x) => x.id === "beam.fea");
    assert.deepEqual(listed.inputBounds.yield, { min: 0, exclusiveMin: true });
  });

  it("a solver with no declared bounds is finiteness-checked only (no invented ranges)", () => {
    const s = listSolvers().map((x) => getSolver(x.id)).find((x) => x && !x.inputBounds);
    assert.ok(s, "expected at least one unbounded solver in the registry");
    const r = wrap(s, { inputs: { anything: { value: -1e30 } }, outputs: { x: { value: 1 } }, assumptions: [] });
    assert.equal(r.status, "PASS", `${s.id}: a finite, unbounded value is the solver's own business`);
  });
});

describe("registration: malformed inputBounds are refused at registerSolver", () => {
  it("min > max and non-finite bounds throw; a well-formed declaration registers", () => {
    const base = { version: "0.0.0", domain: "test", fidelity: 0, method: "probe", targets: [], run: () => ({}) };
    assert.throws(() => registerSolver({ ...base, id: "test.cr03-bad1", inputBounds: { f: { min: 5, max: 1 } } }), /min > max/);
    assert.throws(() => registerSolver({ ...base, id: "test.cr03-bad2", inputBounds: { f: { min: NaN } } }), /must be a finite number/);
    assert.throws(() => registerSolver({ ...base, id: "test.cr03-bad3", inputBounds: [1] }), /keyed by input name/);
    assert.equal(registerSolver({ ...base, id: "test.cr03-probe", inputBounds: { f: { min: 0, exclusiveMin: true } } }), "test.cr03-probe");
  });
});
