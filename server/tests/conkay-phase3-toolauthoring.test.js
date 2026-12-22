// Phase 3 tool-authoring adversarial pins: identity casefold, frozen
// views / hash, toCheck snapshot, revoke-blocks-review, dimension
// algebra + positive magnitudes.
import test from "node:test";
import assert from "node:assert/strict";
import { declareTool, createToolRegistry } from "../lib/conkay/phase3/toolauthoring.js";

const decl = {
  id: "custom.plate-area", title: "Plate area", author: "ada",
  reference: "geometry: A = L·W (any textbook)",
  inputs: [
    { name: "length", dim: "length", unit: "mm" },
    { name: "width", dim: "length", unit: "mm" },
  ],
  outputs: [{ name: "area", dim: "area", unit: "mm^2" }],
  expressions: { area: "length * width" },
};
const approvedReg = () => {
  const reg = createToolRegistry();
  assert.equal(reg.declare(decl).ok, true);
  assert.equal(reg.submitForReview(decl.id, { by: "ada" }).ok, true);
  assert.equal(reg.approve(decl.id, { approver: "grace" }).ok, true);
  return reg;
};

test("approve: identity compare is case-insensitive (Alice cannot approve alice)", () => {
  const reg = createToolRegistry();
  reg.declare({ ...decl, author: "Alice" });
  reg.submitForReview(decl.id, { by: "Alice" });
  assert.equal(reg.approve(decl.id, { approver: "alice" }).ok, false);
  assert.equal(reg.approve(decl.id, { approver: " ALICE " }).ok, false);
  assert.equal(reg.approve(decl.id, { approver: "grace" }).ok, true);
});

test("returned views are frozen deep copies — approved tool cannot be mutated through them", () => {
  const reg = approvedReg();
  const hash = reg.get(decl.id).tool.declarationHash;
  for (const view of [reg.get(decl.id).tool, reg.list().tools[0], reg.runnable(decl.id)]) {
    assert.throws(() => { view.expressions.area = "length * width * 9999"; }, TypeError);
    assert.throws(() => { view.inputs[0].factor = 9999; }, TypeError);
    assert.throws(() => { view.outputs.push({ name: "x" }); }, TypeError);
    assert.throws(() => { view.history[0].by = "mallory"; }, TypeError);
  }
  assert.throws(() => { declareTool(decl).tool.expressions.area = "length * 9999"; }, TypeError);
  const r = reg.run(decl.id, { values: { length: "200 mm", width: "100 mm" }, actor: "ada" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.outputs.area.value, 20000, "mutation via view must not reach the record");
  assert.equal(r.solver.declarationHash, hash);
  assert.equal(r.runBy, "ada");
});

test("toCheck advertises the runnable version's ports, not a pending draft's", () => {
  const reg = approvedReg();
  const v2 = reg.revise(decl.id, {
    ...decl,
    inputs: [...decl.inputs, { name: "depth", dim: "length", unit: "mm" }],
    outputs: [{ name: "volume", dim: "volume", unit: "mm^3" }],
    expressions: { volume: "length * width * depth" },
  });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  reg.submitForReview(decl.id, { by: "ada" });
  const check = reg.toCheck(decl.id);
  assert.deepEqual(check.inputs.map((p) => p.name), ["length", "width"], "draft ports must not be advertised");
  assert.deepEqual(check.outputs.map((p) => p.name), ["area"]);
  assert.equal(check.version, 1);
  const ran = check.run({ length: 0.2, width: 0.1 });
  assert.ok(Math.abs(ran.outputs.area - 0.02) < 1e-12, JSON.stringify(ran));
  // Approving v2 supersedes v1: the old snapshot refuses instead of
  // silently executing v2 under v1's advertised ports.
  assert.equal(reg.approve(decl.id, { approver: "grace" }).ok, true);
  assert.match(check.run({ length: 0.2, width: 0.1 }).notComputed, /tool_not_approved.*superseded/);
  const check2 = reg.toCheck(decl.id);
  assert.deepEqual(check2.outputs.map((p) => p.name), ["volume"]);
  assert.ok(Math.abs(check2.run({ length: 0.2, width: 0.1, depth: 0.05 }).outputs.volume - 0.001) < 1e-12);
});

test("revoke rejects a pending in-review revision — approve cannot resurrect", () => {
  const reg = approvedReg();
  reg.revise(decl.id, { ...decl, reference: "revised reference" });
  reg.submitForReview(decl.id, { by: "ada" });
  const rv = reg.revoke(decl.id, { by: "grace", note: "formula withdrawn" });
  assert.equal(rv.ok, true, JSON.stringify(rv));
  assert.equal(rv.revokedVersions, 1);
  assert.equal(rv.rejectedInReviewVersions, 1);
  assert.equal(reg.get(decl.id).tool.state, "rejected");
  assert.equal(reg.approve(decl.id, { approver: "grace" }).ok, false, "pending revision must not resurrect a revoked tool");
  assert.equal(reg.run(decl.id, { values: { length: "1 mm", width: "1 mm" } }).status, "NOT_COMPUTED");
  assert.equal(reg.runnable(decl.id), null);
});

test("dimension algebra: dimension-blind expressions are refused at declare", () => {
  // area expression declared as force
  assert.equal(declareTool({ ...decl, outputs: [{ name: "area", dim: "force", unit: "N" }] }).ok, false);
  // length + bare constant (constant carries no unit)
  assert.equal(declareTool({ ...decl, outputs: [{ name: "area", dim: "length", unit: "mm" }],
    expressions: { area: "length + 5" } }).ok, false);
  // adding different dimensions
  assert.equal(declareTool({ ...decl,
    inputs: [...decl.inputs, { name: "mass", dim: "mass", unit: "kg" }],
    outputs: [{ name: "area", dim: "length", unit: "mm" }],
    expressions: { area: "length + mass" } }).ok, false);
  // variable exponent has no fixed dimension
  assert.equal(declareTool({ ...decl,
    inputs: [...decl.inputs, { name: "k", dim: "ratio", unit: "1" }],
    expressions: { area: "length ^ k" } }).ok, false);
  // legitimate algebra still declares: sqrt(area) is a length, F/A is pressure
  assert.equal(declareTool({ ...decl, outputs: [{ name: "area", dim: "length", unit: "mm" }],
    expressions: { area: "(length * width) ^ 0.5" } }).ok, true);
  assert.equal(declareTool({
    id: "custom.pressure", author: "ada", reference: "p = F/A",
    inputs: [{ name: "force", dim: "force", unit: "N" }, { name: "area", dim: "area", unit: "mm^2" }],
    outputs: [{ name: "pressure", dim: "pressure", unit: "MPa" }],
    expressions: { pressure: "force / area" },
  }).ok, true);
});

test("negative / zero magnitude outputs and negative inputs are NOT_COMPUTED, never PASS", () => {
  const reg = createToolRegistry();
  const d = { ...decl, id: "custom.delta", outputs: [{ name: "delta", dim: "length", unit: "mm" }],
    expressions: { delta: "width - length" } };
  assert.equal(reg.declare(d).ok, true);
  reg.submitForReview(d.id, { by: "ada" });
  reg.approve(d.id, { approver: "grace" });
  const neg = reg.run(d.id, { values: { length: "200 mm", width: "100 mm" } });
  assert.equal(neg.ok, false);
  assert.equal(neg.status, "NOT_COMPUTED");
  assert.match(neg.reason, /tool_output_not_positive/);
  const zero = reg.run(d.id, { values: { length: "100 mm", width: "100 mm" } });
  assert.equal(zero.status, "NOT_COMPUTED");
  const check = reg.toCheck(d.id);
  assert.match(check.run({ length: 0.2, width: 0.1 }).notComputed, /tool_output_not_positive/);
  assert.match(check.run({ length: -0.2, width: 0.1 }).notComputed, /negative length/);
  // Negative length inputs cannot multiply into a positive area PASS.
  const reg2 = approvedReg();
  const negIn = reg2.run(decl.id, { values: { length: "-200 mm", width: "-100 mm" } });
  assert.equal(negIn.ok, false);
  assert.match(negIn.message, /negative length/);
});
