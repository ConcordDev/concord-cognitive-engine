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

  it("answers the walk's exact query", () => {
    const r = q("SELECT material, SUM(grams) AS g FROM filament GROUP BY material ORDER BY g DESC;");
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.result.columns, ["material", "g"]);
    assert.deepEqual(r.result.rows, [{ material: "PLA", g: 1750 }, { material: "PETG", g: 500 }, { material: "TPU", g: 250 }]);
    assert.equal(r.result.editable, false);
  });

  it("handles COUNT, AVG, HAVING and DISTINCT", () => {
    const r = q("SELECT material, COUNT(*) AS n, AVG(grams) AS avg FROM filament GROUP BY material HAVING n > 1");
    assert.deepEqual(r.result.rows, [{ material: "PLA", n: 2, avg: 875 }]);
    assert.deepEqual(q("SELECT DISTINCT colour FROM filament ORDER BY colour").result.rows.map((x) => x.colour), ["black", "red", "white"]);
  });

  it("plain queries still go through the editable path", () => {
    const r = q("SELECT material FROM filament WHERE grams > 600");
    assert.equal(r.ok, true);
    assert.notEqual(r.result.editable, false);
    assert.equal(r.result.rows.length, 2);
  });

  it("names the problem instead of 'character 0', and refuses recursion", () => {
    const bad = q("SELECT material, SUM(nope) FROM filament GROUP BY material");
    assert.match(String(bad.error || bad.result?.error), /nope/);
    const rec = q("WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x) SELECT n FROM x");
    assert.ok(rec.ok === false || rec.result?.error);
  });

  it("the copy can't change the workspace", () => {
    q("SELECT material, SUM(grams) FROM filament GROUP BY material");
    assert.equal(q("SELECT COUNT(*) FROM filament").result.rows[0].count, 4);
  });
});
