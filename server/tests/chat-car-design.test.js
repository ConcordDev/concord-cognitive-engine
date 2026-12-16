// A car ask in chat is a car (live 2026-11-04: "make me a car" came back as a
// 3D I-beam). conkay_design builds ConKay's vehicle concept assembly instead of
// the single-part solver's "unsupported part" → re-described-as-a-beam retry.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeToolCall } from "../lib/chat-agent.js";
import { buildCarChatAssembly } from "../lib/conkay/car-chat-assembly.js";
import { layoutWouldSubstitute } from "../lib/chat/route-3d-ask.js";

const run = (text, userPrompt) => executeToolCall({ userPrompt }, null, new Map(), { tool: "conkay_design", params: { text } });

describe("buildCarChatAssembly", () => {
  it("makes a Y-up body-and-tyres mesh sized like a car", () => {
    const car = buildCarChatAssembly("make me a car");
    assert.equal(car.kind, "car-assembly");
    assert.deepEqual(car.parts.map((p) => p.name), ["body", "tire fl", "tire fr", "tire rl", "tire rr"]);
    const { length, height, width } = car.bbox_mm;
    assert.ok(length > 3000 && length < 6500, `length ${length}`);
    assert.ok(height > 900 && height < 2200, `height ${height}`);
    assert.ok(width > 1400 && width < 2600, `width ${width}`);
    assert.ok(length > width && width > height * 0.9, "x is length, y is up");
    const m = car.mesh;
    assert.equal(m.positions.length, m.vertexCount * 3);
    assert.equal(m.indices.length, m.triangleCount * 3);
    assert.ok(m.triangleCount > 1000 && m.triangleCount < 200000);
    assert.ok(m.indices.every((i) => i >= 0 && i < m.vertexCount));
    // tyres sit on the ground plane
    let minY = Infinity;
    for (let i = 1; i < m.positions.length; i += 3) minY = Math.min(minY, m.positions[i]);
    assert.ok(Math.abs(minY) < 0.02, `ground at ${minY}`);
    assert.equal(m.parts.length, 5);
  });
});

describe("chat conkay_design for a car", () => {
  it("returns the car concept mesh, not an unsupported-part error", async () => {
    const r = await run("make me a car", "make me a car");
    assert.equal(r.ok, true, r.error);
    assert.equal(r.key, "conkay_design.car-assembly");
    assert.equal(r.artifact.kind, "mesh");
    assert.equal(r.artifact.meshKind, "car-assembly");
    assert.ok(r.artifact.positions.length > 0);
    assert.match(r.result.instruction, /car concept/);
  });

  it("the user's car stays a car when the model rewrote it as an I-beam", async () => {
    const r = await run("steel I-beam 4 m span, 5 kN", "make me a 3d model of a car");
    assert.equal(r.ok, true, r.error);
    assert.equal(r.key, "conkay_design.car-assembly");
    assert.notEqual(r.artifact.meshKind, "i-beam");
  });

  it("a beam ask is still a beam", async () => {
    const r = await run("steel cantilever beam 2 m long, 10 kN at the tip, safety factor of 2", "size a steel cantilever beam 2 m, 10 kN tip load, SF 2");
    assert.notEqual(r.key, "conkay_design.car-assembly");
  });

  it("the car layout is not treated as a substitute for the user's car", () => {
    assert.equal(layoutWouldSubstitute("make me a 3d model of a car", "car-assembly"), false);
  });
});

// Live 2026-12-10: "a 900 mm wall shelf on two brackets" came back as a stock
// 800 x 1200 x 300 mm bookcase, presented as the design.
import { statedSizesMm, layoutIgnoresSizes } from "../lib/chat/route-3d-ask.js";
describe("a stock concept layout never stands in for the person's sizes", () => {
  const shelf = "Design a wall shelf for my books: a 900 mm long pine board on two steel L-brackets screwed into a stud wall, holding 25 kg of books spread along it. Build it in 3D and check it holds.";
  it("reads sizes in the person's units and ignores loads", () => {
    assert.deepEqual(statedSizesMm(shelf), [900]);
    assert.deepEqual(statedSizesMm('a 3 ft shelf 10" deep').map(Math.round), [914, 254]);
  });
  it("a layout that matches none of the stated sizes is refused, with a pointer to the builder", async () => {
    assert.equal(layoutIgnoresSizes(shelf, { length: 800, height: 1200, width: 300 }), true);
    assert.equal(layoutIgnoresSizes(shelf, { length: 900, height: 200, width: 250 }), false);
    assert.equal(layoutIgnoresSizes("design a bookshelf", { length: 800, height: 1200, width: 300 }), false, "no sizes stated: the concept may show");
    const r = await run(shelf, shelf);
    if (r.ok) {
      // A layout came back: it must carry the person's 900 mm.
      const b = r.artifact.bbox_mm;
      assert.ok([b.length, b.height, b.width].some((e) => Math.abs(e - 900) <= 45), JSON.stringify(b));
    } else {
      assert.equal(r.reason, "layout_ignores_sizes");
      assert.match(r.retryHint, /conkay_build/);
    }
  });
});
