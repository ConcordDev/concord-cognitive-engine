// An improper integral that doesn't converge must say so. "integral of 1/x
// from -1 to 1" came back as 0 (ln|x| at both bounds); 0 is only the Cauchy
// principal value, and a student would copy the wrong answer.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerMathActions from "../domains/math.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, params) => ACTIONS.get(`math.${name}`)({ actor: { userId: "u" }, userId: "u" }, { id: null, data: {}, meta: {} }, params);
before(() => { registerMathActions(register); });

describe("math — divergent definite integrals", () => {
  it("plain-English: 1/x from -1 to 1 diverges, principal value 0", () => {
    const r = call("naturalQuery", { query: "integral of 1/x from -1 to 1" });
    assert.equal(r.ok, true);
    assert.equal(r.result.diverges, true);
    assert.equal(r.result.answer, "diverges");
    assert.equal(r.result.singularityAt, 0);
    assert.equal(r.result.principalValue, 0);
  });

  it("CAS: 1/x^2 from -1 to 1 diverges (the closed form would give -2)", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/x^2", lower: -1, upper: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.result.diverges, true);
    assert.equal(r.result.definite, null);
    assert.equal(r.result.principalValue, undefined); // both sides go to +∞
  });

  it("a pole at a bound diverges too: 1/x from 0 to 1", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/x", lower: 0, upper: 1 });
    assert.equal(r.result.diverges, true);
  });

  it("a pole between grid points is still found: 1/(x-0.3) from 0 to 1", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/(x-0.3)", lower: 0, upper: 1 });
    assert.equal(r.result.diverges, true);
    assert.ok(Math.abs(r.result.singularityAt - 0.3) < 1e-6);
  });

  it("ordinary integrals are unchanged", () => {
    assert.equal(call("symbolicCompute", { operation: "integral", expression: "x^2", lower: 0, upper: 3 }).result.definite, 9);
    assert.equal(call("symbolicCompute", { operation: "integral", expression: "1/x", lower: 1, upper: 2 }).result.definite, 0.693147181);
    assert.equal(call("naturalQuery", { query: "integral of x from 0 to 2" }).result.answer, 2);
  });

  it("an integrable blow-up (1/sqrt(x) from 0 to 1) is not called divergent", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/sqrt(x)", lower: 0, upper: 1 });
    assert.notEqual(r.result.diverges, true);
  });

  it("a narrow but finite peak is not called divergent: 1/(x^2+1e-12)", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/(x^2+0.000000000001)", lower: -1, upper: 1 });
    assert.notEqual(r.result?.diverges, true);
  });

  it("a pole at an irrational point is still found: 1/(x-sqrt(2)) from 1 to 2", () => {
    const r = call("symbolicCompute", { operation: "integral", expression: "1/(x-sqrt(2))", lower: 1, upper: 2 });
    assert.equal(r.result.diverges, true);
  });
});
