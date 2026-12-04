// Behavioral: a shop gauge table saved through the real server (lens.run →
// conkay_sheetmetal.save-table → dtu.create), read back by id by its owner,
// and NOT readable by another user (dtu.get's private-DTU gate). The table is
// a fixture with made-up numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";

const TABLE = {
  name: "Fixture shop chart",
  material: "galvanized steel",
  units: { thickness: "in" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "20", thickness: 0.04, minInsideRadius: 0.03 }],
};

describe("conkay_sheetmetal gauge table: saved privately, owner-only", () => {
  let owner, stranger;
  before(async () => {
    const { makeCtx } = await load();
    const userCtx = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    owner = userCtx("sm-gauge-owner");
    stranger = userCtx("sm-gauge-stranger");
  });

  it("the owner saves the table and looks a gauge up from it by id; a stranger cannot", async () => {
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: TABLE } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const tableId = saved.result.tableId;
    assert.ok(tableId);

    const mine = await lensRun("conkay_sheetmetal", "gauge", { params: { tableId, gauge: "20" } }, owner);
    assert.equal(mine.ok, true, JSON.stringify(mine));
    assert.equal(mine.result.results.thickness, 0.04);
    assert.equal(mine.result.table.source.citation, "fixture: not real data");

    const theirs = await lensRun("conkay_sheetmetal", "gauge", { params: { tableId, gauge: "20" } }, stranger);
    assert.equal(theirs.ok, false);
    assert.equal(theirs.result.error, "table_not_found");

    const listed = await lensRun("conkay_sheetmetal", "my-tables", { params: {} }, owner);
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.deepEqual(listed.result.tables.map((t) => [t.tableId, t.materialKey]), [[tableId, "galvanized"]]);
    assert.deepEqual(listed.result.missing.map((m) => m.key), ["stainless", "aluminum"]);
    const strangers = await lensRun("conkay_sheetmetal", "my-tables", { params: {} }, stranger);
    assert.deepEqual(strangers.result.tables, []);
  });
});
