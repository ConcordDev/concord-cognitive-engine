// Shapes from scratch: the shape words, the surface and the checks. Expected
// volumes are the textbook formulas for each solid, never the code's own answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, ShapeError, WORDS, LIMITS } from "../lib/conkay/sculpt/shapes.js";
import { meshOf, thin, openEdges } from "../lib/conkay/sculpt/mesh.js";
import { measure, thickness, overlapOf, leanOf, placeOf, checkAll } from "../lib/conkay/sculpt/checks.js";
import { readDesign, makeDesign, packMesh, stepFor } from "../lib/conkay/sculpt/make.js";
import { EXAMPLES } from "../lib/conkay/sculpt/examples.js";
import { SCULPT_SYSTEM } from "../lib/prompt-registry.js";

const { PI } = Math, here = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const solid = (shape) => compile(shape, "t");
/** Made as fine as the tool itself would make it. */
async function made(shape) { const ctx = { nodes: 0 }, s = compile(shape, "t", ctx), { step } = stepFor(s, ctx.fine ?? Infinity); return { s, mesh: await thin(meshOf(s, step), step * 0.06) }; }
const one = (shape, extra = {}) => { const r = readDesign({ pieces: [{ name: "A", shape }], ...extra }); assert.ok(r.ok, r.errors?.join()); return makeDesign(r.design); };

const KNOWN = {
  ball: [{ is: "ball", r: 20 }, (4 / 3) * PI * 8000], egg: [{ is: "egg", radii: [30, 15, 10] }, (4 / 3) * PI * 4500], "turned box": [{ is: "box", size: [40, 20, 10], turn: [10, 20, 30] }, 8000],
  rod: [{ is: "rod", from: [0, 0, 0], to: [0, 30, 40], r: 8 }, PI * 64 * 50], cone: [{ is: "rod", from: [0, 0, 0], to: [0, 0, 30], r: 10, r2: 4 }, PI * 10 * 156], ring: [{ is: "ring", r: 20, thick: 10 }, 2 * PI * PI * 20 * 25],
  "lathe, solid": [{ is: "lathe", profile: [[0, 0], [20, 0], [20, 10], [0, 10]] }, PI * 4000], "lathe, with a hole": [{ is: "lathe", profile: [[10, 0], [20, 0], [20, 10], [10, 10]] }, PI * 3000],
  plate: [{ is: "plate", outline: [[0, 0], [40, 0], [0, 30]], thick: 8 }, 4800], body: [{ is: "body", straight: true, sections: [{ z: 0, size: [40, 40], round: 0 }, { z: 30, size: [20, 20], round: 0 }] }, 28000],
  hollow: [{ is: "hollow", wall: 4, of: { is: "ball", r: 20 } }, (4 / 3) * PI * (8000 - 4096)], "scaled and moved": [{ is: "box", size: [10, 10, 10], scale: 2, at: [50, 0, 0] }, 8000],
  cut: [{ is: "cut", from: { is: "box", size: [40, 40, 10] }, take: [{ is: "rod", from: [0, 0, -9], to: [0, 0, 9], r: 10 }] }, 16000 - PI * 1000], overlap: [{ is: "overlap", of: [{ is: "box", size: [20, 20, 20] }, { is: "box", size: [20, 20, 20], at: [10, 0, 0] }] }, 4000],
  mirror: [{ is: "mirror", axis: "x", of: { is: "box", size: [10, 10, 10], at: [20, 0, 0] } }, 2000], "repeat, in a row": [{ is: "repeat", count: 3, step: [20, 0, 0], of: { is: "box", size: [10, 10, 10] } }, 3000], "repeat, round": [{ is: "repeat", count: 4, around: "z", of: { is: "box", size: [10, 10, 10], at: [20, 0, 0] } }, 4000],
};
for (const [name, [shape, want]] of Object.entries(KNOWN)) {
  test(`${name}: closed, and the volume the formula gives`, async () => {
    const { mesh } = await made(shape), m = measure(mesh);
    assert.equal(openEdges(mesh.indices), 0); assert.ok(Math.abs(m.volume / want - 1) < 0.02, `${m.volume} against ${want}`);
  });
}

test("no distance runs longer than the truth, which is what lets empty space be skipped", () => {
  for (const [name, [shape]] of Object.entries(KNOWN)) {
    const s = solid(shape); let most = 0, seed = 7; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 1500; i += 1) { const p = s.lo.map((v, a) => v - 10 + r() * (s.hi[a] - v + 20)), d = [r() - 0.5, r() - 0.5, r() - 0.5].map((v) => v * 0.02); most = Math.max(most, Math.abs(s.f(...p) - s.f(...p.map((v, a) => v + d[a]))) / Math.hypot(...d)); }
    assert.ok(most < 1.02, `${name}: ${most}`);
  }
});

test("blending melts two shapes together and adds to them; without it they only meet", async () => {
  const of = [{ is: "ball", r: 10 }, { is: "ball", r: 10, at: [16, 0, 0] }], hard = measure((await made({ is: "join", of })).mesh), soft = measure((await made({ is: "join", of, blend: 8 })).mesh);
  assert.equal(soft.lumps.length, 1); assert.ok(soft.volume > hard.volume * 1.02);
});
test("a smooth curve never swings past its points, so a flat base stays flat", () => {
  const s = solid({ is: "lathe", smooth: true, profile: [[0, 0], [25, 0], [35, 30], [15, 70], [0, 70]] }); assert.equal(s.lo[2], 0); assert.equal(s.hi[2], 70); assert.ok(s.hi[0] <= 35.0001);
});
test("the prompt teaches exactly the words the shapes know", () => {
  for (const w of WORDS) assert.match(SCULPT_SYSTEM, new RegExp(`^- ${w}: `, "m"), w);
  const taught = [...SCULPT_SYSTEM.matchAll(/^- ([a-z]+): /gm)].map((m) => m[1]); assert.deepEqual([...taught].sort(), [...WORDS].sort());
});
test("a bad shape is refused by name and place, and nothing in it is ever run", () => {
  const bad = (shape, re) => assert.throws(() => compile(shape, "arm"), (e) => e instanceof ShapeError && re.test(e.message), JSON.stringify(shape));
  bad({ is: "blob" }, /arm: "is" must be one of ball/); bad({ is: "constructor" }, /must be one of/); bad({ is: "__proto__" }, /must be one of/); bad({ is: "ball" }, /arm \(ball\): "r" must be a number/); bad({ is: "ball", r: "5" }, /must be a number/); bad({ is: "ball", r: NaN }, /must be a number/);
  bad({ is: "ball", r: 5, colour: 1 }, /doesn't use "colour"/); bad({ is: "box", size: [1, 2] }, /list of 3 numbers/); bad({ is: "join", of: [{ is: "ball", r: 5 }, { is: "ball", r: -1 }] }, /of\[1\] \(ball\)/);
  bad({ is: "overlap", of: [{ is: "ball", r: 1 }, { is: "ball", r: 1, at: [9, 0, 0] }] }, /don't touch/); bad({ is: "ball", r: 2900 }, /more than 3000 mm across/); bad({ is: "ball", r: 5, at: [0, 0, "process.exit()"] }, /numbers/); bad(null, /must be a shape/);
});
test("the spellings models reach for mean the same thing", () => {
  const a = compile({ is: "join", blend: 2, of: [{ is: "ball", r: 5 }, { is: "box", size: [4, 4, 4] }] }), b = compile({ join: [{ ball: { r: 5 } }, { is: "box", size: [4, 4, 4], ends: "round" }], blend: 2 });
  for (const p of [[0, 0, 0], [6, 1, 2], [3, 3, 3]]) assert.equal(a.f(...p), b.f(...p)); assert.throws(() => compile({ ball: { r: 5 }, box: {} }), /"is" must be one of/);
});
test("the hinge the prompt teaches passes every check", async () => {
  const taught = JSON.parse(SCULPT_SYSTEM.slice(SCULPT_SYSTEM.indexOf('{"pieces": ['), SCULPT_SYSTEM.indexOf("\n\nRules the program checks"))), r = readDesign(taught); assert.ok(r.ok, r.errors?.join()); const m = await makeDesign(r.design); assert.ok(m.ok); assert.deepEqual(m.faults, []);
});
test("a hinge is built so it can be put together: a slot, an eye and a pin of its own that goes where its base goes", async () => {
  const box = (name, size, at) => ({ name, shape: { is: "box", size, at } }), raw = { pieces: [box("Base", [30, 20, 60], [0, 0, 30]), box("Arm", [12, 12, 60], [0, 0, 90]), box("Hand", [12, 12, 40], [0, 0, 141])], joints: [{ name: "lift", kind: "slide", axis: [0, 0, 1], from: 0, to: 0, moves: ["Base", "Arm", "Hand"] }, { name: "a", kind: "hinge", at: [0, 0, 60], axis: [1, 0, 0], from: -40, to: 40, moves: ["Arm", "Hand"], build: { on: "Base", width: 14, r: 10 } }] };
  const r = readDesign(raw); assert.ok(r.ok, r.errors?.join()); const m = await makeDesign(r.design); assert.deepEqual(m.pieces.map((p) => p.name), ["Base", "Arm", "Hand", "Arm pin"]); assert.ok(m.joints[0].moves.some((x) => x.piece === "Arm pin")); assert.equal(m.joints[1].moves.some((x) => x.piece === "Arm pin"), false);
  assert.ok(!m.faults.some((f) => /Base and Arm|pin/.test(f)), m.faults.join("\n"));
  for (const [build, re] of [[{ on: "Arm", width: 14, r: 10 }, /must name the piece the hinge sits on/], [{ on: "Base", width: 1, r: 10 }, /needs "width"/], ["yes", /must name/]]) assert.match(readDesign({ ...raw, joints: [{ ...raw.joints[1], build }] }).errors.join(), re);
});
test("fixed pieces drawn overlapping are cut to fit; one that's out of sight is named", async () => {
  const p = (name, size, at) => ({ name, shape: { is: "box", size, at } }), go = (...pieces) => makeDesign(readDesign({ pieces }).design);
  const inlay = await go(p("Body", [40, 40, 20], [0, 0, 10]), p("Badge", [10, 10, 6], [0, 0, 19])); assert.deepEqual(inlay.faults, []); assert.ok(inlay.notes.some((n) => /Cut to fit together: Badge into Body/.test(n)));
  const [body, badge] = inlay.facts.pieces; assert.ok(Math.abs(badge.cm3 - 0.6) < 0.02); assert.ok(body.cm3 < 31.65 && body.cm3 > 31.4, String(body.cm3)); // 32 less the 4 mm of it that is sunk in, and a hair
  const lost = await go(p("Body", [40, 40, 40], [0, 0, 20]), p("Core", [10, 10, 10], [0, 0, 20])); assert.ok(lost.faults.some((f) => /Core is buried inside Body/.test(f)));
});
test("a joint along its pieces becomes a peg in a socket that turns all the way", async () => {
  const p = (name, z, size) => ({ name, shape: { is: "box", size, at: [0, 0, z] } }), r = readDesign({ pieces: [p("Foot", 15, [40, 40, 30]), p("Top", 60, [20, 20, 60])], joints: [{ name: "spin", kind: "hinge", at: [0, 0, 30], axis: [0, 0, 1], from: -180, to: 180, moves: ["Top"], build: { on: "Foot", width: 16, r: 8 } }] }), m = await makeDesign(r.design);
  assert.deepEqual(m.faults, []); assert.equal(m.pieces.length, 2); assert.ok(m.facts.pieces[0].size[2] > 37, "the peg stands up out of the foot");
});
test("a hinge put where its pieces don't reach is named", async () => {
  const p = (name, z) => ({ name, shape: { is: "box", size: [20, 20, 40], at: [0, 0, z] } }), r = readDesign({ pieces: [p("Base", 20), p("Arm", 60)], joints: [{ name: "a", kind: "hinge", at: [0, 0, 100], axis: [1, 0, 0], from: 0, to: 20, moves: ["Arm"], build: { on: "Base", width: 12, r: 8 } }] }); const m = await makeDesign(r.design); assert.match(m.faults[0], /joint a: its "at" \[0,0,100\] is 60 mm away from Base/);
});
test("a sharp edge comes out sharp", () => {
  const s = solid({ is: "box", size: [20, 20, 20], turn: [20, 30, 10] }), { positions: P } = meshOf(s, 0.7); let corner = 0; for (let i = 0; i < P.length; i += 3) corner = Math.max(corner, Math.hypot(P[i], P[i + 1], P[i + 2])); assert.ok(Math.abs(corner - Math.sqrt(300)) < 0.15, String(corner));
});
test("a joint has one pivot, and a piece may have its own", () => {
  const box = (name) => ({ name, shape: { is: "ball", r: 5 } }), { design } = readDesign({ pieces: [box("A"), box("B")], joints: [{ name: "j", kind: "hinge", at: [1, 2, 3], axis: [0, 0, 1], from: 0, to: 9, moves: ["A", { piece: "B", at: [4, 5, 6], ratio: -1 }] }] });
  assert.deepEqual(design.joints[0].moves, [{ piece: "A", axis: [0, 0, 1], at: [1, 2, 3], ratio: 1 }, { piece: "B", axis: [0, 0, 1], at: [4, 5, 6], ratio: -1 }]); assert.equal(readDesign(design).ok, true); assert.match(readDesign({ pieces: [box("A")], joints: [{ name: "j", kind: "hinge", from: 0, to: 9, moves: ["A"] }] }).errors.join(), /needs "at"/);
});
test("a design can't be made so big or deep that it never finishes", () => {
  const nest = (n) => (n ? { is: "grow", by: 0.1, of: nest(n - 1) } : { is: "ball", r: 1 }); assert.throws(() => solid(nest(LIMITS.depth + 1)), /nested more than/);
  const many = { is: "repeat", count: 72, step: [3, 0, 0], of: { is: "repeat", count: 72, step: [0, 3, 0], of: { is: "ball", r: 1 } } }; assert.doesNotThrow(() => solid(many));
  assert.throws(() => solid({ is: "join", of: Array.from({ length: 9 }, () => many) }), /more than 600 shapes/); assert.throws(() => solid({ is: "repeat", count: 1e9, step: [1, 0, 0], of: { is: "ball", r: 1 } }), /from 1 to 72/);
  assert.ok(stepFor({ lo: [0, 0, 0], hi: [1000, 10, 10] }, 0.1).step >= 1000 / 220);
});

test("wall thickness: a thin shell is found, a corner isn't mistaken for one", async () => {
  const shell = await made({ is: "hollow", wall: 1.5, of: { is: "box", size: [30, 30, 30] } }), t = thickness(shell.s, shell.mesh, 400); assert.ok(Math.abs(t.found[10].mm - 1.5) < 0.1, String(t.found[10].mm));
  const wedge = await made({ is: "plate", outline: [[0, 0], [40, 0], [0, 30]], thick: 20 }), w = thickness(wedge.s, wedge.mesh, 400); const at = w.found[Math.floor(w.tried * 0.01)]; assert.ok(at.mm > 15, String(at.mm)); // 37° at its sharpest: read the way the checks read it, only the 20 mm between top and bottom counts
});
test("overlap between pieces is measured in mm; only touching is none", () => {
  const a = solid({ is: "box", size: [10, 10, 10] }), b = (x) => solid({ is: "box", size: [10, 10, 10], at: [x, 0, 0] });
  const o = overlapOf(a, here, b(8), here); assert.ok(Math.abs(o.deep - 1) < 0.1, String(o.deep)); assert.ok(Math.abs(o.at[0] - 4) < 0.5); assert.ok(overlapOf(a, here, b(10), here).deep < 0.01); assert.equal(overlapOf(a, here, b(30), here).deep, 0);
});
test("how far it can lean is the textbook angle, and 0 when it's already falling", () => {
  const feet = [[-10, -10, 0], [10, -10, 0], [10, 10, 0], [-10, 10, 0], [0, 0, 40]]; assert.ok(Math.abs(leanOf(feet, [0, 0, 20]) - (Math.atan2(10, 20) * 180) / PI) < 0.01); assert.equal(leanOf(feet, [15, 0, 20]), 0); assert.equal(leanOf([[0, 0, 0], [1, 0, 0]], [0, 0, 5]), 0);
});
test("joints near the base carry the ones further out", () => {
  const joints = [{ name: "shoulder", kind: "hinge", moves: [{ piece: "hand", at: [0, 0, 0], axis: [0, 1, 0] }] }, { name: "elbow", kind: "hinge", moves: [{ piece: "hand", at: [10, 0, 0], axis: [0, 1, 0] }] }];
  const end = (at) => { const { m, t } = placeOf("hand", joints, at); return [0, 1, 2].map((r) => m[3 * r] * 20 + t[r]); }; // the point [20, 0, 0]
  const close = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} against ${b}`)); close(end({}), [20, 0, 0]); close(end({ elbow: 90 }), [10, 0, -10]); close(end({ shoulder: 90 }), [0, 0, -20]); close(end({ shoulder: 90, elbow: 90 }), [-10, 0, -10]);
});

test("faults are found and named: lumps, thin walls, clashes, floating pieces, falling over", async () => {
  const has = async (r, re) => { const { faults } = await r; assert.ok(faults.some((f) => re.test(f)), `${re} in ${JSON.stringify(faults)}`); };
  await has(one({ is: "join", of: [{ is: "ball", r: 5 }, { is: "ball", r: 5, at: [20, 0, 0] }] }), /A: it is 2 separate lumps/); await has(one({ is: "box", size: [40, 40, 0.8] }), /A: it gets down to 0\.8 mm/); await has(one({ is: "rod", from: [0, 0, 0], to: [40, 0, 60], r: 4 }), /falls over/);
  const two = (at, extra = {}) => makeDesign(readDesign({ pieces: [{ name: "A", shape: { is: "box", size: [20, 20, 20], at: [0, 0, 10] } }, { name: "B", shape: { is: "box", size: [20, 20, 20], at } }], ...extra }).design);
  const nudge = { joints: [{ name: "n", kind: "slide", from: 0, to: 0, moves: [{ piece: "B", axis: [1, 0, 0] }] }] };
  await has(two([15, 0, 10], nudge), /A and B run 2\.5 mm into each other/); await has(two([35, 0, 10]), /B floats: the nearest other piece is 15/); assert.deepEqual((await two([20.3, 0, 10])).faults, []);
  await has(two([20.3, 0, 10], { joints: [{ name: "push", kind: "slide", from: 0, to: 6, moves: [{ piece: "B", axis: [-1, 0, 0] }] }] }), /A and B run .* into each other with push at \d+ mm/);
  await has(two([20.3, 0, 10], { joints: [{ name: "pull", kind: "slide", from: 0, to: 9, moves: [{ piece: "B", axis: [1, 0, 0] }] }] }), /B comes away from the rest with pull at 9 mm/);
});
test("the result never claims strength was checked", async () => { const r = await one({ is: "box", size: [20, 20, 20] }); assert.deepEqual(r.faults, []); assert.ok(r.notChecked.some((t) => /strong/.test(t))); assert.equal(r.checked.some((t) => /strong|strength/.test(t)), false); });
test("weight is volume times density", async () => { const r = await one({ is: "box", size: [20, 20, 20] }, { material: "steel" }); assert.ok(Math.abs(r.facts.grams - 62.8) < 0.8, String(r.facts.grams)); });

test("a design is read strictly, with every fault in it named at once", () => {
  const named = (raw, ...words) => { const r = readDesign(raw); assert.equal(r.ok, false); for (const re of words) assert.match(r.errors.join("\n"), re); };
  named({ material: "cheese", pieces: [{ name: "A", shape: { is: "ball" } }, { name: "A", shape: { is: "ball", r: 5 } }] }, /"material" must be one of/, /"r" must be a number/, /two pieces are called "A"/);
  named({ pieces: [{ name: "A", shape: { is: "ball", r: 5 } }], joints: [{ name: "j", kind: "spin", from: 5, to: 9, moves: [{ piece: "Z", axis: [0, 0, 0] }] }] }, /must be "hinge" or "slide"/, /has to include 0/, /no such piece/, /must be a direction/);
  named({ pieces: Array.from({ length: 40 }, (_, i) => ({ name: `P${i}`, shape: { is: "ball", r: 5 } })) }, /at most 32 pieces, and this has 40/);
  assert.equal(readDesign({ material: "toString", pieces: [{ name: "A", shape: { is: "ball", r: 5 } }] }).ok, false); for (const junk of [null, [], "x", {}, { pieces: [] }, { pieces: [null] }]) assert.equal(readDesign(junk).ok, false);
  const { design } = readDesign({ title: "  T  ", pieces: [{ name: "A", colour: "red;background:url(x)", shape: { is: "ball", r: 5 }, onclick: "x" }], extra: 1 }); assert.equal(design.pieces[0].colour, null); assert.deepEqual(Object.keys(design.pieces[0]), ["name", "colour", "shape"]); assert.equal(design.title, "T"); assert.equal("extra" in design, false);
});
test("the packed surface unpacks to the same places within a hundredth of a mm", async () => {
  const { mesh } = await made({ is: "ball", r: 30 }), p = packMesh(mesh), q = new Uint16Array(new Uint8Array(Buffer.from(p.corners, "base64")).buffer); assert.equal(q.length, mesh.positions.length); let off = 0; q.forEach((v, i) => { const a = i % 3; off = Math.max(off, Math.abs(p.lo[a] + (v / 65535) * (p.hi[a] - p.lo[a]) - mesh.positions[i])); }); assert.ok(off < 0.01);
  assert.deepEqual([...new Uint16Array(new Uint8Array(Buffer.from(p.faces, "base64")).buffer)], [...mesh.indices]);
});
for (const e of EXAMPLES) test(`the ${e.id} example passes every check`, async () => { const r = readDesign(e); assert.ok(r.ok, r.errors?.join()); const m = await makeDesign(r.design); assert.ok(m.ok); assert.deepEqual(m.faults, []); assert.ok(m.pieces.length >= e.pieces.length); });
test("checkAll says a piece with a rim isn't closed", () => {
  const s = solid({ is: "box", size: [10, 10, 10] }), mesh = meshOf(s, 1); assert.deepEqual(checkAll({ pieces: [{ name: "A", solid: s, mesh }] }).faults, []);
  assert.ok(checkAll({ pieces: [{ name: "A", solid: s, mesh: { ...mesh, indices: mesh.indices.slice(3) } }] }).faults.some((f) => /isn't closed/.test(f)));
});

test("a cup whose hollow is filled in again is named, and one that is really hollow is not", () => {
  const outside = { is: "rod", from: [0, 0, 0], to: [0, 0, 90], r: 40 }, shell = { is: "hollow", of: outside, wall: 3 }, handle = { is: "ring", r: 20, thick: 8, turn: [90, 0, 0], at: [45, 0, 45] };
  const cup = (shape) => readDesign({ title: "Cup", pieces: [{ name: "Cup", shape }] });
  const filled = cup({ is: "join", of: [outside, shell, handle] }); assert.equal(filled.ok, false); assert.match(filled.errors.join(), /comes out solid/);
  assert.match(cup({ is: "join", at: [0, 0, 5], of: [{ is: "cut", from: { ...shell, turn: [0, 0, 30] }, take: [{ is: "box", size: [10, 10, 10], at: [0, 0, 90] }] }, outside] }).errors.join(), /comes out solid/, "and when the shell was cut and turned first");
  assert.equal(cup({ is: "join", of: [shell, handle] }).ok, true);
});

test("a hinge drawn a little off its pieces is moved to where they meet; one far off is named", async () => {
  const design = (at) => readDesign({ title: "Arm", stands: false, pieces: [{ name: "Base", shape: { is: "box", size: [14, 30, 60], at: [0, 0, 30] } }, { name: "Arm", shape: { is: "box", size: [10, 14, 60], at: [0, 0, 92] } }], joints: [{ name: "bend", kind: "hinge", at, axis: [1, 0, 0], from: -20, to: 20, moves: ["Arm"], build: { on: "Base", width: 10, r: 6 } }] }).design;
  const near = await makeDesign(design([0, 24, 60])); assert.equal(near.ok, true); assert.deepEqual(near.faults.filter((f) => /away from/.test(f)), []); assert.match(near.notes.join(), /Hinges moved to where their pieces meet: bend by \d+ mm/);
  const at = near.joints[0].moves[0].at; assert.ok(Math.abs(at[1]) < 14 && Math.abs(at[2] - 61) < 6, `settled at ${at}`); assert.ok(near.joints[0].moves.every((m) => m.at.join() === at.join()), "everything on the pivot goes with it");
  const spot = await makeDesign(design([0, 0, 61])); assert.ok(!/Hinges moved/.test(spot.notes.join()), "one already in place stays");
  const far = await makeDesign(design([0, 200, 60])); assert.match(far.faults.join(), /its "at" \[0,200,60\] is \d+ mm away from/);
});
