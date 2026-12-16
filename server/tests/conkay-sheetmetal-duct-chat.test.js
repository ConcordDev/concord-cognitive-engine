// ConKay chat duct requests (server/lib/conkay/sheetmetal/duct-chat.js): the
// words are read deterministically into takeoff pieces and job values, and
// anything not said comes back as a need, never a default.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectDuctRequest, parseDuctRequest, ductChatTurn } from "../lib/conkay/sheetmetal/duct-chat.js";

const EXAMPLE = "make me a 24x12 duct with a 90 and a transition to 18 round";
const FULL = "make me a 24x12 duct 10 ft long with a 90 radius elbow, 6 in throat radius, and a 18 in long transition to 18 round. "
  + "2 in. w.g., pittsburgh pocket 0.75 flange 0.25, slip and drive end allowance 0.5, 48x120 sheets";
const strip = (ps) => ps.map(({ words: _w, missing: _m, ...p }) => p);

describe("detectDuctRequest", () => {
  it("needs the word duct and a duct size", () => {
    assert.equal(detectDuctRequest(EXAMPLE), true);
    assert.equal(detectDuctRequest("an 18\" round duct, 20 ft"), true);
    assert.equal(detectDuctRequest("ductile iron 3 x 4"), false);
    assert.equal(detectDuctRequest("a 24x12 steel beam"), false);
    assert.equal(detectDuctRequest(""), false);
  });
});

describe("parseDuctRequest", () => {
  it("the example: three pieces in the order said, sizes carried forward, and everything unsaid asked for", () => {
    const p = parseDuctRequest(EXAMPLE);
    assert.deepEqual(strip(p.pieces), [
      { kind: "rect_straight", width: 24, height: 12, length: null },
      { kind: "rect_elbow", style: null, width: 24, height: 12, angleDeg: 90 },
      { kind: "rect_round_transition", from: { width: 24, height: 12 }, toDiameter: 18, length: null },
    ]);
    assert.deepEqual(p.job, {});
    assert.deepEqual(p.needs.map((n) => n.field), [
      "piece 1 (24x12 straight): length", "piece 2 (24x12 90° elbow): elbow style", "piece 3 (24x12 to 18 round transition): length",
      "job.pressureClass", "job.seam", "job.connector", "job.stock",
    ]);
  });

  it("a fully stated request: lengths go to the piece they were said with; feet become inches", () => {
    const p = parseDuctRequest(FULL);
    assert.deepEqual(strip(p.pieces), [
      { kind: "rect_straight", width: 24, height: 12, length: 120 }, // 10 ft
      { kind: "rect_elbow", style: "radius", width: 24, height: 12, angleDeg: 90, throatRadius: 6 },
      { kind: "rect_round_transition", from: { width: 24, height: 12 }, toDiameter: 18, length: 18 },
    ]);
    assert.deepEqual(p.job, { stock: { width: 48, length: 120 }, pressureClass: 2, seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 }, connector: { type: "slip_drive", endAllowance: 0.5 } });
    assert.deepEqual(p.needs, []);
    assert.ok(p.understood.some((u) => u.what === "length of 24x12 straight" && u.from === "10 ft long"));
  });

  it("square-throat elbows with vanes, rect-to-rect transitions and stock in feet", () => {
    const p = parseDuctRequest("24\"x12\" duct, 5' long, square throat 90 elbow with vanes at 3.25, transition to 12x12 12 in long, pressure class 3, snap lock pocket 0.5 flange 0.25, s&drive end allowance 0.5, 4'x10' sheets");
    assert.deepEqual(strip(p.pieces).map((x) => [x.kind, x.style ?? null, x.length ?? null]), [["rect_straight", null, 60], ["rect_elbow", "square_throat", null], ["rect_transition", null, 12]]);
    assert.deepEqual(p.job.stock, { width: 48, length: 120 });
    assert.equal(p.job.vaneSpacing, 3.25);
    assert.equal(p.job.seam.type, "snap_lock");
    assert.deepEqual(p.needs, []);
  });

  it("asks rather than guesses: a seam type without allowances, a radius elbow without its throat, millimetres, offsets", () => {
    const p = parseDuctRequest("24x12 duct 10 ft long with a 90 radius elbow, pittsburgh seam, 2 in wg");
    assert.deepEqual(p.needs.map((n) => n.field), ["piece 2 (24x12 90° elbow): throat radius", "job.seam", "job.connector", "job.stock"]);
    assert.match(p.needs.find((n) => n.field === "job.seam").why, /heard pittsburgh/);
    assert.equal(parseDuctRequest("600x300 mm duct").needs[0].field, "units");
    assert.ok(parseDuctRequest("24x12 duct with an offset").needs.some((n) => n.field === "offset"));
  });

  it("\"fittings only\" leaves out the straight run", () => {
    const p = parseDuctRequest("24x12 duct, fittings only: a 90 square throat");
    assert.deepEqual(p.pieces.map((x) => x.kind), ["rect_elbow"]);
  });
});

describe("ductChatTurn", () => {
  it("with pieces missing it does not run the takeoff, and says plainly when the shop has no chart", async () => {
    let ran = false;
    const t = await ductChatTurn({ text: EXAMPLE, runOutput: async () => { ran = true; return {}; }, listCharts: async () => [], noChartMessage: "No galvanized steel chart is saved for your shop." });
    assert.equal(ran, false);
    assert.equal(t.status, "needs_input");
    assert.equal(t.needs[0].field, "chart");
    assert.equal(t.message, "No galvanized steel chart is saved for your shop.");
    assert.ok(t.toConfirm.some((c) => c.item === "job.pressureClass"));
  });

  it("with everything stated it runs the shop output on exactly the parsed pieces and job (in inches)", async () => {
    let got = null;
    const t = await ductChatTurn({ text: FULL, runOutput: async (params) => { got = params; return { status: "needs_input", needs: [{ field: "chart", why: "none saved" }], message: "none saved" }; }, listCharts: async () => [], noChartMessage: "x" });
    assert.equal(got.job.units, "in");
    assert.equal(got.pieces.length, 3);
    assert.ok(got.pieces.every((p) => !("missing" in p) && !("words" in p)));
    assert.equal(t.status, "needs_input");
    assert.deepEqual(t.needs.map((n) => n.field), ["chart"]);
  });
});
