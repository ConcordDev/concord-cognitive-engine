// ConKay shop output (server/lib/conkay/sheetmetal/shop-output.js): the cut
// list, the flat patterns on their nested sheets as SVG and DXF, and the
// printable job sheet, all rendered from a duct takeoff. The DXF is read back
// with a small group-code reader written here, so the test checks the file a
// cutting table would load, not the code that wrote it.
//
// FIXTURE is a made-up chart for the arithmetic: not any shop's or standard's values.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ductTakeoff } from "../lib/conkay/sheetmetal/duct.js";
import { validateTable } from "../lib/conkay/sheetmetal/gauge.js";
import { cutList, flatPatternDrawing, placedGeometry, jobSheet, toConfirm, ShopOutputError } from "../lib/conkay/sheetmetal/shop-output.js";

const near = (a, b, tol = 1e-4, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≠ ${b} (±${tol})`);

const TABLE = validateTable({
  name: "Fixture galvanized chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24", reinforcement: { class: "fixture-B", spacing: 48 } }, { shape: "round", pressureClass: 2, maxSize: 24, gauge: "24" }] },
});
const JOB = {
  pressureClass: 2,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5, driveExtra: 2 },
  stock: { width: 48, length: 120 },
  vaneSpacing: 3.25,
  goreAllowance: 0.25,
};
const PIECES = [
  { kind: "rect_straight", width: 24, height: 12, length: 60, label: "main, run A" },
  { kind: "rect_elbow", style: "square_throat", width: 24, height: 12, legIn: 2, legOut: 2 },
  { kind: "round_straight", diameter: 18, length: 30 }, // 57.63 wide × 31: fits 48 × 120 only turned
  { kind: "rect_round_transition", from: { width: 24, height: 12 }, toDiameter: 18, length: 18 },
];
const TAKEOFF = ductTakeoff({ table: TABLE, job: JOB, pieces: PIECES });
const BA = (Math.PI / 2) * (0.03 + 0.44 * 0.025);

/** DXF reader: group-code/value pairs → entities { type, layer, closed, vertices, line?, text? }. */
function readDxf(text) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  assert.equal(lines.length % 2, 0, "group codes and values come in pairs");
  const pairs = [];
  for (let i = 0; i < lines.length; i += 2) pairs.push([Number(lines[i].trim()), lines[i + 1]]);
  const ents = [];
  let cur = null, inEntities = false;
  for (const [code, value] of pairs) {
    if (code === 2 && value === "ENTITIES") { inEntities = true; continue; }
    if (!inEntities) continue;
    if (code === 0) {
      if (value === "VERTEX") { cur = { parent: cur.parent ?? cur, v: [] }; cur.parent.vertices.push(cur.v); continue; }
      if (value === "SEQEND" || value === "ENDSEC" || value === "EOF") { cur = null; if (value !== "SEQEND") inEntities = false; continue; }
      cur = { type: value, vertices: [], line: [0, 0, 0, 0] };
      ents.push(cur);
      continue;
    }
    if (!cur) continue;
    const e = cur.parent ?? cur;
    if (cur.parent) { if (code === 10) cur.v[0] = Number(value); if (code === 20) cur.v[1] = Number(value); continue; }
    if (code === 8) e.layer = value;
    if (code === 70) e.closed = (Number(value) & 1) === 1;
    if (code === 1) e.text = value;
    if (e.type === "LINE") { const k = { 10: 0, 20: 1, 11: 2, 21: 3 }[code]; if (k !== undefined) e.line[k] = Number(value); }
  }
  return ents;
}
const shoelace = (pts) => Math.abs(pts.reduce((s, [x1, y1], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x1 * y2 - x2 * y1; }, 0)) / 2;

describe("cut list", () => {
  it("one row per part with the takeoff's numbers, and a CSV of the same", () => {
    const cl = cutList(TAKEOFF);
    const half = cl.rows.find((r) => r.part === "L-half");
    // 23.97 + 11.97 + BA + pocket 0.75 + flange 0.25 = 37.0044026 across; 60 + 2 · 0.5 = 61 along; 2 halves
    near(half.blankWidth, 35.94 + BA + 1, 1e-6);
    assert.equal(half.blankLength, 61);
    assert.equal(half.qty, 2);
    assert.equal(half.bendLines, 1);
    assert.equal(cl.rows.length, TAKEOFF.pieces.reduce((s, p) => s + p.parts.length, 0));
    const lines = cl.csv.trim().split("\n");
    assert.equal(lines[0], "piece,label,kind,part,qty,gauge,thickness (in),blankWidth (in),blankLength (in),area (in²),bendLines");
    assert.match(lines[1], /^1,"main, run A",rect_straight,L-half,2,24,0\.025,37\.004403,61,/); // a label with a comma is quoted
    assert.ok(lines.some((l) => l.startsWith("cleat,S-slip,")));
    // square elbow: ⌊24√2 / 3.25⌋ = 10 vanes
    assert.ok(lines.some((l) => l.startsWith("vanes,piece 2,10,")));
  });
});

describe("flat patterns on the nested sheets", () => {
  const d = flatPatternDrawing(TAKEOFF, { title: "Fixture job" });
  const ents = readDxf(d.dxf);
  const placements = TAKEOFF.nesting.flatMap((n) => n.placements);

  it("the DXF has one closed sheet outline per sheet and one closed cut outline per placed part", () => {
    assert.equal(ents.filter((e) => e.type === "POLYLINE" && e.layer === "SHEET").length, TAKEOFF.totals.sheets);
    const cuts = ents.filter((e) => e.type === "POLYLINE" && e.layer === "CUT");
    assert.equal(cuts.length, placements.length);
    assert.ok(cuts.every((c) => c.closed && c.vertices.length >= 3));
    assert.equal(d.parts, placements.length);
  });

  it("each cut outline encloses its part's developed area and lies inside its sheet", () => {
    const { placed, sheets } = placedGeometry(TAKEOFF);
    const cuts = ents.filter((e) => e.type === "POLYLINE" && e.layer === "CUT");
    const sheetPolys = ents.filter((e) => e.type === "POLYLINE" && e.layer === "SHEET");
    placed.forEach((p, i) => {
      const part = TAKEOFF.pieces[Number(p.ref.split(":")[0]) - 1].parts.find((x) => x.name === p.ref.split(":")[1].replace(/#\d+$/, ""));
      near(shoelace(cuts[i].vertices), shoelace(part.outline.points), 1e-3, p.ref);
      const s = sheetPolys[sheets.findIndex((x) => x.gauge === p.gauge && x.sheet === p.sheet)].vertices;
      const [x0, y0] = s[0], x1 = s[1][0], y1 = s[2][1];
      assert.ok(cuts[i].vertices.every(([x, y]) => x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= y0 - 1e-6 && y <= y1 + 1e-6), `${p.ref} leaves its sheet`);
    });
  });

  it("the L-half's bend line sits 0.75 + 23.97 + BA/2 from its pocket edge and runs its full length", () => {
    const { placed } = placedGeometry(TAKEOFF);
    const i = placed.findIndex((p) => p.ref.startsWith("1:L-half"));
    const pl = placements.find((p) => p.ref === placed[i].ref);
    assert.equal(pl.rotated, false); // 61 along the sheet's length, 37 across
    const [[ax, ay], [bx, by]] = placed[i].bendLines[0];
    near(ay - pl.y, 0.75 + 23.97 + BA / 2, 1e-6);
    near(by, ay, 1e-9);
    near(Math.abs(bx - ax), 61, 1e-9);
    const bends = ents.filter((e) => e.type === "LINE" && e.layer === "BEND");
    assert.equal(bends.length, placed.reduce((s, p) => s + p.bendLines.length, 0));
  });

  it("a part turned to fit the sheet keeps its shape: the 18 in round body, 57.63 × 31 on a 48 in sheet", () => {
    const { placed } = placedGeometry(TAKEOFF);
    const pl = placements.find((p) => p.ref === "3:round-body");
    assert.equal(pl.rotated, true);
    const pts = placed.find((p) => p.ref === "3:round-body").outline;
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    near(Math.max(...xs) - Math.min(...xs), 2 * Math.PI * 9.0125 + 1, 1e-4); // the circumference runs along the sheet
    near(Math.max(...ys) - Math.min(...ys), 31, 1e-6);
  });

  it("the SVG draws the same sheets and parts, says its units, and escapes text", () => {
    assert.equal((d.svg.match(/<g data-sheet=/g) || []).length, TAKEOFF.totals.sheets);
    assert.equal((d.svg.match(/<path class="cut"/g) || []).length, placements.length);
    assert.equal((d.svg.match(/<line class="bend"/g) || []).length, ents.filter((e) => e.type === "LINE").length);
    assert.match(d.svg, /data-units="in"/);
    assert.match(flatPatternDrawing(TAKEOFF, { title: "<b>&" }).svg, /<title>&lt;b&gt;&amp;<\/title>/);
  });
});

describe("job sheet and what to confirm", () => {
  it("lists every assumption, every formula, the chart's citation and the not-a-certification note", () => {
    const { html } = jobSheet(TAKEOFF, { title: "Fixture job", enteredJob: JOB });
    const plain = html.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    for (const a of TAKEOFF.assumptions) assert.ok(plain.includes(a), `missing assumption: ${a}`);
    for (const p of TAKEOFF.pieces) for (const f of p.formulas) assert.ok(plain.includes(f.formula), `missing formula ${f.name}`);
    assert.ok(plain.includes("fixture: not real data"));
    assert.match(plain, /does not certify a design/);
    assert.match(html, /@media print/);
    assert.ok(plain.includes("37.004403 × 61"));
  });

  it("names what to confirm, and tells a default from a value the estimator gave", () => {
    const items = toConfirm(TAKEOFF, JOB);
    const by = (name) => items.find((c) => c.item === name);
    assert.equal(by("pressure class").value, "2 in.wg");
    assert.match(by("seam type").value, /^pittsburgh, pocket 0\.75 in, flange 0\.25 in$/);
    assert.equal(by("size basis").kind, "default");
    assert.ok(by("turning vanes"));
    assert.equal(toConfirm(TAKEOFF, { ...JOB, sizeBasis: "inside" }).find((c) => c.item === "size basis"), undefined);
  });

  it("an incomplete takeoff gives its needs to confirm and no shop output", () => {
    const needs = ductTakeoff({ table: null, job: {}, pieces: PIECES });
    assert.deepEqual(toConfirm(needs).map((c) => [c.item, c.kind]).slice(0, 2), [["chart", "missing"], ["job.pressureClass", "missing"]]);
    for (const f of [cutList, flatPatternDrawing, jobSheet]) assert.throws(() => f(needs), (e) => e instanceof ShopOutputError && e.code === "takeoff_incomplete");
  });

  it("text from the job is escaped in the job sheet", () => {
    const t = ductTakeoff({ table: TABLE, job: JOB, pieces: [{ kind: "rect_straight", width: 24, height: 12, length: 60, label: "<script>x</script>" }] });
    const { html } = jobSheet(t, { enteredJob: JOB });
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;x&lt;/script&gt;"));
  });
});
