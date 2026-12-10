// Behavioral: the duct takeoff through the real server (lens.run →
// conkay_sheetmetal.duct-takeoff). The owner saves a shop chart with duct
// construction rows (save-table → a private DTU); the takeoff, given no
// tableId, finds it the way my-tables lists it and computes. Another user,
// who has saved no chart, is told plainly that a galvanized chart is needed,
// and cannot use the owner's chart by id. The chart is a fixture with made-up
// numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";

const CHART = {
  name: "Fixture galvanized duct chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24", reinforcement: { class: "fixture-B", spacing: 48 } }] },
};
const JOB = {
  pressureClass: 2,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5 },
  stock: { width: 48, length: 120 },
};
const PIECES = [{ kind: "rect_straight", width: 24, height: 12, length: 60 }];

describe("conkay_sheetmetal duct-takeoff on the shop's saved chart", () => {
  let owner, stranger;
  before(async () => {
    const { makeCtx } = await load();
    const userCtx = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    owner = userCtx("sm-duct-owner");
    stranger = userCtx("sm-duct-stranger");
  });

  it("finds the owner's galvanized chart through my-tables and computes the takeoff", async () => {
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: CHART } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.result.table.ductConstruction.rows.length, 1);
    // a newer galvanized chart without duct rows does not hide the one that has them
    const plain = await lensRun("conkay_sheetmetal", "save-table", { params: { table: { ...CHART, name: "Fixture gauge-only chart", ductConstruction: undefined } } }, owner);
    assert.equal(plain.ok, true, JSON.stringify(plain));

    const r = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES } }, owner);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.status, "complete", JSON.stringify(r.result.needs));
    assert.equal(r.result.chart.tableId, saved.result.tableId);
    assert.equal(r.result.chart.source.citation, "fixture: not real data");
    // 2 L-halves, each (23.97 + 11.97 + π/2·0.041) + 1 = 37.0044026 across, 61 along
    const half = r.result.pieces[0].parts[0];
    assert.ok(Math.abs(half.blank.width - 37.0044026) < 1e-6, String(half.blank.width));
    assert.equal(r.result.totals.sheets, 2);
    assert.equal(r.result.pieces[0].reinforcement.intermediateMembers, 1);
  });

  it("a user with no chart is told to save one; the owner's chart is not theirs to use", async () => {
    const r = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES } }, stranger);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.status, "needs_input");
    assert.deepEqual(r.result.needs.map((n) => n.field), ["chart"]);
    assert.match(r.result.message, /^No galvanized steel chart is saved for your shop\./);
    assert.match(r.result.message, /does not use a made-up or built-in table/);
    assert.equal(r.result.pieces, undefined);

    const listed = await lensRun("conkay_sheetmetal", "my-tables", { params: { material: "galvanized" } }, owner);
    const ownersId = listed.result.tables.find((t) => t.name === CHART.name).tableId;
    const byId = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { tableId: ownersId, job: JOB, pieces: PIECES } }, stranger);
    assert.equal(byId.ok, false);
    assert.equal(byId.result.error, "table_not_found");
  });
});
