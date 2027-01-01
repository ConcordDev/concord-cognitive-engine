// A frame part that looks attached must be attached in the maths, or the report says it isn't.
// Expected numbers come from Concord's own solver run on the same frame with the joints written out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBuild } from "../lib/conkay/build/index.js";
import { checkPlan } from "../lib/conkay/build/planner.js";
import { joinFrame, looseEnds } from "../lib/conkay/build/joints.js";
import { buildIssues } from "../lib/conkay/build/repair.js";
import { runWorldPhysicsCheck } from "../lib/conkay/inhabit/world-physics.js";

const tube = (id, length) => ({ id, kind: "Part", name: id.toLowerCase(), material: "steel-a36", geometry: { shape: "rect-tube", length: `${length} mm`, width: "40 mm", height: "40 mm", wall: "3 mm" } });
const hyp = Math.hypot(400, 400);
/** A post on the floor, an arm at its top, and a brace from the arm to the post. `low` is where the brace meets the post. */
const gallows = ({ low = { x: 0, y: 0, z: "600 mm" }, members, supports, loadCases, extraJoints = [], brace = hyp } = {}) => ({
  design: { id: "g", name: "gallows" },
  nodes: [
    { id: "ASM", kind: "Assembly", name: "gallows", props: { frameModel: {
      nodes: [{ id: "F", x: 0, y: 0, z: 0 }, { id: "T", x: 0, y: 0, z: "1000 mm" }, { id: "E", x: "400 mm", y: 0, z: "1000 mm" }, { id: "L", ...low }, ...extraJoints],
      members: members || [{ id: "P", i: "F", j: "T", part: "POST" }, { id: "A", i: "T", j: "E", part: "ARM" }, { id: "B", i: "L", j: "E", part: "BRACE" }],
      supports: supports || [{ node: "F", fix: "fixed" }],
      loadCases: loadCases || [{ id: "tip", nodal: [{ node: "E", F: [0, 0, "-1000 N"] }] }],
      factorOfSafety: { value: 2, basis: "design rule" } } } },
    tube("POST", 1000), tube("ARM", 400), tube("BRACE", brace),
  ],
  edges: ["POST", "ARM", "BRACE"].map((to) => ({ from: "ASM", to, type: "CONTAINS" })),
});
const written = [{ id: "P1", i: "F", j: "L", part: "POST" }, { id: "P2", i: "L", j: "T", part: "POST" }, { id: "A", i: "T", j: "E", part: "ARM" }, { id: "B", i: "L", j: "E", part: "BRACE" }];
const check = (ir) => checkBuild(ir, { text: "1000 mm 1000 N", plan: {}, deepMs: 0 });
const stress = (r, part) => Math.max(...r.session.results().filter((e) => e.solver?.id === "structure.frame").flatMap((e) => {
  const mine = new Set(r.session.graph.node(e.target).props.frameModel.members.filter((m) => m.part === part).map((m) => m.id));
  return e.outputs["tip.members"].value.filter((m) => mine.has(m.id)).map((m) => m.vonMisesPa);
}));

test("a brace ending on a post's line is joined to it, with the same result as writing the joint out", async () => {
  const got = await check(gallows()), want = await check(gallows({ members: written }));
  for (const part of ["POST", "ARM", "BRACE"]) {
    assert.ok(stress(want, part) > 1e5, `${part} carries load`);
    assert.ok(Math.abs(stress(got, part) / stress(want, part) - 1) < 1e-9, part);
  }
  assert.deepEqual(got.report.gaps, want.report.gaps);
  assert.equal(got.report.checked.length, want.report.checked.length);
  assert.ok(got.report.assumptions.some((a) => a === "gallows: joint L lies on post, so brace was checked as joined to it there."), JSON.stringify(got.report.assumptions));
  assert.deepEqual(want.report.assumptions, []);
  assert.equal(got.report.partStatus.BRACE, "pass");
});

test("an end inside the post but off its line is not joined: it is named, and its 0 % is not a pass", async () => {
  const r = await check(gallows({ low: { x: "15 mm", y: 0, z: "600 mm" }, brace: Math.hypot(385, 400) }));
  assert.deepEqual(r.report.assumptions, []);
  const unjoined = r.report.gaps.find((g) => g.layout === "unjoined");
  assert.match(unjoined.reason, /^ends inside post but isn't joined to it in the frame check \(joint L is 15 mm off its centre line\)/);
  assert.equal(unjoined.targetName, "brace");
  const idle = r.report.gaps.find((g) => g.idle);
  assert.equal(idle.targetName, "brace");
  assert.ok(!r.report.checked.some((c) => c.solver === "structure.frame" && / B von Mises/.test(c.check)), "no strength pass for a part nothing loads");
  assert.ok(r.report.checked.some((c) => / P von Mises/.test(c.check)), "the loaded parts are still checked");
  assert.equal(r.report.partStatus.BRACE, "unchecked");
  const told = buildIssues(r.report).filter((i) => i.kind === "layout");
  assert.equal(told.length, 1);
  assert.match(told[0].fix, /joint the other part's member also names/);
});

test("an end clear of the post is left alone: nothing is joined and nothing is claimed to touch", async () => {
  const r = await check(gallows({ low: { x: "100 mm", y: 0, z: "600 mm" }, brace: Math.hypot(300, 400) }));
  assert.deepEqual(r.report.assumptions, []);
  assert.ok(!r.report.gaps.some((g) => g.layout === "unjoined"));
  assert.equal(r.report.gaps.find((g) => g.idle)?.targetName, "brace", "it still carries nothing, and that is said");
});

test("two joints at one point become one, and both supports hold", async () => {
  const members = [{ id: "P1", i: "F", j: "L", part: "POST" }, { id: "P2", i: "L2", j: "T", part: "POST" }, { id: "A", i: "T2", j: "E", part: "ARM" }, { id: "B", i: "L", j: "E", part: "BRACE" }];
  const twins = [{ id: "L2", x: 0, y: 0, z: "600 mm" }, { id: "T2", x: 0, y: 0, z: "1000.2 mm" }];
  const got = await check(gallows({ members, extraJoints: twins })), want = await check(gallows({ members: written }));
  for (const part of ["POST", "ARM", "BRACE"]) assert.ok(Math.abs(stress(got, part) / stress(want, part) - 1) < 1e-9, part);
  assert.equal(got.report.assumptions.length, 2);

  const one = joinFrame({ nodes: [{ id: "a", x: 0, y: 0, z: 0 }, { id: "b", x: 0, y: 0, z: 0 }, { id: "c", x: 1, y: 0, z: 0 }, { id: "d", x: 0, y: 1, z: 0 }],
    members: [{ id: "m", i: "a", j: "c" }, { id: "n", i: "b", j: "d" }], supports: [{ node: "a", fix: ["x"] }, { node: "b", fix: "pinned" }], loadCases: [{ id: "k", nodal: [{ node: "b", F: [1, 0, 0] }] }] }).frameModel;
  assert.deepEqual(one.supports, [{ node: "a", fix: ["x", "y", "z"] }]);
  assert.equal(one.loadCases[0].nodal[0].node, "a");
  assert.equal(one.members[1].i, "a");
});

test("a load spread along a member still covers all of it once the member is split", async () => {
  const spread = (ids) => [{ id: "tip", udl: ids.map((member) => ({ member, w: ["500 N/m", 0, 0] })) }];
  const got = await check(gallows({ loadCases: spread(["P"]) })), want = await check(gallows({ members: written, loadCases: spread(["P1", "P2"]) }));
  for (const part of ["POST", "ARM", "BRACE"]) assert.ok(Math.abs(stress(got, part) / stress(want, part) - 1) < 1e-9, part);
});

test("a flexible end stays at its own end when its member is split, and the plan itself is never changed", () => {
  const fm = { nodes: [{ id: "a", x: 0, y: 0, z: 0 }, { id: "b", x: 2, y: 0, z: 0 }, { id: "c", x: 1, y: 0, z: 0 }, { id: "d", x: 1, y: 1, z: 0 }],
    members: [{ id: "m", i: "a", j: "b", part: "P", endSprings: { i: [1, 2, 3], j: [4, 5, 6] } }, { id: "m.1", i: "c", j: "d", part: "Q" }], supports: [], loadCases: [] };
  const before = structuredClone(fm), { frameModel, notes } = joinFrame(fm);
  assert.deepEqual(fm, before);
  assert.equal(notes.length, 1);
  const pieces = frameModel.members.filter((m) => m.part === "P");
  assert.deepEqual(pieces.map((m) => [m.i, m.j, m.endSprings]), [["a", "c", { i: [1, 2, 3] }], ["c", "b", { j: [4, 5, 6] }]]);
  assert.equal(new Set(frameModel.members.map((m) => m.id)).size, 3, "no two members share a name");
  const ready = checkPlan(gallows());
  assert.equal(ready.source.nodes[0].props.frameModel.members.length, 3);
});

test("a frame whose joints are already right is handed on untouched", () => {
  const ok = checkPlan(gallows({ members: written }));
  assert.deepEqual(ok.joined, []);
  assert.deepEqual(ok.ir, ok.unjoined);
  assert.deepEqual(looseEnds(ok.ir.nodes), []);
});

test("a crowd on the longest member loads its whole length, joints on it or not", async () => {
  const deck = (split, extra = []) => {
    const members = split ? [{ id: "D", i: "a", j: "m", part: "DECK" }, { id: "D2", i: "m", j: "b", part: "DECK" }] : [{ id: "D", i: "a", j: "b", part: "DECK" }];
    return { design: { id: "d", name: "deck" }, nodes: [
      { id: "ASM", kind: "Assembly", name: "deck", props: { frameModel: {
        nodes: [{ id: "a", x: 0, y: 0, z: "1 m" }, { id: "b", x: "2 m", y: 0, z: "1 m" }, { id: "m", x: "1 m", y: 0, z: "1 m" }, { id: "f", x: "1 m", y: 0, z: 0 }],
        members: [...members, { id: "S", i: "f", j: "m", part: "STAND" }],
        supports: [{ node: "a", fix: "fixed" }, { node: "b", fix: "fixed" }, { node: "f", fix: "fixed" }],
        loadCases: [{ id: "own", nodal: [{ node: "m", F: [0, 0, "-10 N"] }] }, ...extra] } } },
      tube("DECK", 2000), tube("STAND", 1000)], edges: ["DECK", "STAND"].map((to) => ({ from: "ASM", to, type: "CONTAINS" })) };
  };
  const r = await runWorldPhysicsCheck({ ir: deck(false), designId: "d", name: "deck", scenario: "people", inputs: { people: 10 } });
  assert.match(r.stated.appliedAs, /on member D \(part DECK\)/, r.reason);
  assert.equal(r.target.lengthM, 2);
  // the same crowd written out by hand on both halves
  const w = [0, 0, -r.stated.udlNPerM];
  const hand = await check(deck(true, [{ id: "crowd", udl: [{ member: "D", w }, { member: "D2", w }] }]));
  const worst = (rows) => Math.max(...rows.filter((c) => /von Mises/.test(c.check)).map((c) => c.utilization));
  assert.ok(Math.abs(r.closeness.utilization / worst(hand.report.checked) - 1) < 0.01, `${r.closeness.utilization} against ${worst(hand.report.checked)}`);
});
