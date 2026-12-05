// Behavioral: a shop gauge table saved through the real server (lens.run →
// conkay_sheetmetal.save-table → dtu.create), read back by id by its owner,
// and NOT readable by another user (dtu.get's private-DTU gate). The table is
// a fixture with made-up numbers, not reference data.
//
// The box's DTU sidecar case: a developer machine runs the Rust DTU sidecar
// against its real DB (server/data/concord.db) on the default socket, while
// this test's server writes to its own throwaway DB. The stand-in sidecar
// below plays that sidecar: it serves a different DB file and knows none of
// this test's DTUs. The server must not take reads from it; before that guard,
// dtu.get returned the sidecar's "DTU not found" and the owner could not read
// back the table they had just saved.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, lensRun } from "./_harness.js";

const TABLE = {
  name: "Fixture shop chart",
  material: "galvanized steel",
  units: { thickness: "in" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "20", thickness: 0.04, minInsideRadius: 0.03 }],
};

const SOCK = path.join(os.tmpdir(), `sm-gauge-foreign-sidecar-${process.pid}.sock`);
const asked = [];
const foreignSidecar = http.createServer((req, res) => {
  asked.push(req.url);
  const body = req.url.startsWith("/v1/health")
    ? { ok: true, service: "concord-dtu-sidecar", db: path.join(os.tmpdir(), "some-other-box-db", "concord.db") }
    : req.url.startsWith("/v1/dtus/list")
      ? { ok: true, dtus: [], total: 0 }
      : { ok: false, error: "DTU not found" };
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
});

describe("conkay_sheetmetal gauge table: saved privately, owner-only", () => {
  let owner, stranger;
  before(async () => {
    try { fs.unlinkSync(SOCK); } catch { /* none */ }
    await new Promise((resolve) => foreignSidecar.listen(SOCK, resolve));
    process.env.CONCORD_DTU_SIDECAR_SOCK = SOCK;
    delete process.env.CONCORD_DTU_SIDECAR; // the default: on
    const { makeCtx } = await load();
    const userCtx = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    owner = userCtx("sm-gauge-owner");
    stranger = userCtx("sm-gauge-stranger");
  });
  after(() => new Promise((resolve) => foreignSidecar.close(() => { try { fs.unlinkSync(SOCK); } catch { /* gone */ } resolve(); })));

  it("the owner saves the table and looks a gauge up from it by id; a stranger cannot", async () => {
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: TABLE } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const tableId = saved.result.tableId;
    assert.ok(tableId);

    const mine = await lensRun("conkay_sheetmetal", "gauge", { params: { tableId, gauge: "20" } }, owner);
    assert.equal(mine.ok, true, JSON.stringify(mine));
    assert.equal(mine.result.results.thickness, 0.04);
    assert.equal(mine.result.table.source.citation, "fixture: not real data");

    const checked = await lensRun("conkay_sheetmetal", "check-radius", { params: { tableId, gauge: "20", insideRadius: 0.02 } }, owner);
    assert.equal(checked.ok, true, JSON.stringify(checked));
    assert.equal(checked.result.results.radiusCheck, "below_table_minimum");

    const theirs = await lensRun("conkay_sheetmetal", "gauge", { params: { tableId, gauge: "20" } }, stranger);
    assert.equal(theirs.ok, false);
    assert.equal(theirs.result.error, "table_not_found");

    const listed = await lensRun("conkay_sheetmetal", "my-tables", { params: {} }, owner);
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.deepEqual(listed.result.tables.map((t) => [t.tableId, t.materialKey]), [[tableId, "galvanized"]]);
    assert.deepEqual(listed.result.missing.map((m) => m.key), ["stainless", "aluminum"]);
    const strangers = await lensRun("conkay_sheetmetal", "my-tables", { params: {} }, stranger);
    assert.deepEqual(strangers.result.tables, []);

    // The sidecar serving another DB was probed and never asked for a DTU.
    assert.ok(asked.some((u) => u.startsWith("/v1/health")), `sidecar was not probed: ${JSON.stringify(asked)}`);
    assert.deepEqual(asked.filter((u) => !u.startsWith("/v1/health")), []);
  });

  it("another shop, and a revision, can save a chart under the same name", async () => {
    const theirs = await lensRun("conkay_sheetmetal", "save-table", { params: { table: TABLE } }, stranger);
    assert.equal(theirs.ok, true, JSON.stringify(theirs));
    const revised = await lensRun("conkay_sheetmetal", "save-table", { params: { table: { ...TABLE, rows: [{ gauge: "20", thickness: 0.0396 }] } } }, owner);
    assert.equal(revised.ok, true, JSON.stringify(revised));
    const back = await lensRun("conkay_sheetmetal", "gauge", { params: { tableId: theirs.result.tableId, gauge: "20" } }, stranger);
    assert.equal(back.ok, true, JSON.stringify(back));
    const listed = await lensRun("conkay_sheetmetal", "my-tables", { params: {} }, owner);
    assert.equal(listed.result.tables.length, 2);
  });
});
