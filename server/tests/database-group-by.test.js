// Dec 25 walk: "SELECT material, SUM(grams) AS g FROM filament GROUP BY
// material ORDER BY g DESC" failed with "Unsupported SELECT syntax (at
// character 0)". SELECTs the small interpreter can't read now run on a
// throwaway in-memory SQLite copy of the workspace tables.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const CTX = { actor: { userId: "u-groupby" } };
let connId;
const q = (s) => run("query-run", CTX, { connectionId: connId, sql: s });

describe("Database — GROUP BY and aggregates", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    connId = run("connection-create", CTX, { name: "Shop", readOnly: false }).result.connection.id;
    run("dataset-create", CTX, { connectionId: connId, name: "filament", columns: [
      { name: "material", type: "text" }, { name: "colour", type: "text" }, { name: "grams", type: "integer" },
    ] });
    for (const [m, c, g] of [["PLA", "black", 750], ["PLA", "white", 1000], ["PETG", "black", 500], ["TPU", "red", 250]]) {
      q(`INSERT INTO filament (material, colour, grams) VALUES ('${m}', '${c}', ${g})`);
    }
  });

  it("answers the walk's exact query", async () => {
    const r = await q("SELECT material, SUM(grams) AS g FROM filament GROUP BY material ORDER BY g DESC;");
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.result.columns, ["material", "g"]);
    assert.deepEqual(r.result.rows, [{ material: "PLA", g: 1750 }, { material: "PETG", g: 500 }, { material: "TPU", g: 250 }]);
    assert.equal(r.result.editable, false);
  });

  it("handles COUNT, AVG, HAVING and DISTINCT", async () => {
    const r = await q("SELECT material, COUNT(*) AS n, AVG(grams) AS avg FROM filament GROUP BY material HAVING n > 1");
    assert.deepEqual(r.result.rows, [{ material: "PLA", n: 2, avg: 875 }]);
    assert.deepEqual((await q("SELECT DISTINCT colour FROM filament ORDER BY colour")).result.rows.map((x) => x.colour), ["black", "red", "white"]);
  });

  it("plain queries still go through the editable path", async () => {
    const r = await q("SELECT material FROM filament WHERE grams > 600");
    assert.equal(r.ok, true);
    assert.notEqual(r.result.editable, false);
    assert.equal(r.result.rows.length, 2);
  });

  it("names the problem instead of 'character 0', and refuses recursion", async () => {
    const bad = await q("SELECT material, SUM(nope) FROM filament GROUP BY material");
    assert.match(String(bad.error || bad.result?.error), /nope/);
    const rec = await q("WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x) SELECT n FROM x");
    assert.ok(rec.ok === false || rec.result?.error);
  });

  it("the copy can't change the workspace", async () => {
    await q("SELECT material, SUM(grams) FROM filament GROUP BY material");
    assert.equal((await q("SELECT COUNT(*) FROM filament")).result.rows[0].count, 4);
  });

  it("stops a query that would run forever, and the server stays responsive", async () => {
    // Two rows become 16, then 4,096, then 68 billion, with no table read more than four times in one step.
    const bomb = "WITH a AS (SELECT 1 AS n UNION ALL SELECT 2), b AS MATERIALIZED (SELECT a1.n FROM a a1, a a2, a a3, a a4), "
      + "c AS MATERIALIZED (SELECT b1.n FROM b b1, b b2, b b3) SELECT SUM(c1.n + c2.n * c3.n) AS s FROM c c1, c c2, c c3";
    let ticks = 0;
    const beat = setInterval(() => { ticks += 1; }, 50);
    const r = await q(bomb);
    clearInterval(beat);
    assert.equal(r.result.success, false);
    assert.match(r.result.error, /took longer than 5 seconds/);
    assert.ok(ticks > 20, `the event loop kept running (${ticks} ticks)`);
    assert.equal((await q("SELECT MAX(grams) AS m FROM filament")).result.rows[0].m, 1000);
  });
});
