// Creatures return legs (R4 re-walk): the lineage browser returned
// "No lineage record" for a fresh bred creature, before and after
// publishing. The breed now verifies/repairs its lineage row, and the
// lineage lookup falls back to the blueprint's own id and to blueprint
// DTUs naming the creature. No record is backfilled for any specific
// creature — these pins exercise the paths, not the fixture.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { persistLineageRow, lineageFallback } from "../domains/creatures.js";

function fakeDb({ lineageRows = [] } = {}) {
  const rows = [...lineageRows];
  const queries = [];
  return {
    rows,
    queries,
    exec() {},
    prepare(sql) {
      return {
        get(...args) {
          if (sql.includes("WHERE child_id = ?")) {
            return rows.find((r) => r.child_id === args[0]);
          }
          return undefined;
        },
        all(...args) {
          queries.push({ sql, args });
          if (sql.includes("FROM creature_lineage WHERE blueprint LIKE")) {
            const needle = String(args[0] || "").replace(/^%|%$/g, "").replace(/\\(.)/g, "$1");
            return rows.filter((r) => typeof r.blueprint === "string" && r.blueprint.includes(needle));
          }
          return [];
        },
        run(...args) {
          if (sql.includes("INSERT INTO creature_lineage")) {
            rows.push({
              child_id: args[0], parent_a: args[1], parent_b: args[2],
              generation: args[3], stability: args[4], cross_world: args[5],
              blueprint: args[6],
            });
            return { changes: 1 };
          }
          return { changes: 0 };
        },
      };
    },
  };
}

describe("creatures lineage return legs", () => {
  it("persistLineageRow writes the row when generateHybrid's best-effort write missed", () => {
    const db = fakeDb();
    const ok = persistLineageRow(db, {
      hybrid: { id: "crt_child", species_id: "wolf_deer_hybrid" },
      parents: ["crt_a", "crt_b"],
      generation: 1,
      stability: 0.8,
      crossWorld: false,
    });
    assert.equal(ok, true);
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].child_id, "crt_child");
    assert.equal(db.rows[0].parent_a, "crt_a");
  });

  it("persistLineageRow is a no-op when the row already stands", () => {
    const db = fakeDb({ lineageRows: [{ child_id: "crt_child", parent_a: "crt_a", parent_b: "crt_b", blueprint: "{}" }] });
    const ok = persistLineageRow(db, {
      hybrid: { id: "crt_child" }, parents: ["crt_a", "crt_b"], generation: 1, stability: 0.8, crossWorld: false,
    });
    assert.equal(ok, true);
    assert.equal(db.rows.length, 1);
  });

  it("lineageFallback finds the row by the blueprint's own id", () => {
    const db = fakeDb({
      lineageRows: [{
        child_id: "crt_other", parent_a: "crt_a", parent_b: "crt_b",
        blueprint: JSON.stringify({ id: "crt_child" }),
      }],
    });
    const found = lineageFallback(db, "crt_child");
    assert.equal(found?.child_id, "crt_other");
  });

  it("lineageFallback is bounded: escaped LIKE prefilter with LIMIT, no dtus scan", () => {
    const db = fakeDb({
      lineageRows: [{
        child_id: "crt_other", parent_a: "crt_a", parent_b: "crt_b",
        blueprint: JSON.stringify({ id: "crt_100%_x" }),
      }],
    });
    const found = lineageFallback(db, "crt_100%_x");
    assert.equal(found?.child_id, "crt_other");
    assert.equal(db.queries.length, 1);
    assert.ok(db.queries[0].sql.includes("LIMIT 50"), "blueprint parse is row-bounded");
    assert.ok(!db.queries[0].sql.includes("FROM dtus"), "no dtus table scan");
    assert.equal(db.queries[0].args[0], "%crt\\_100\\%\\_x%", "LIKE wildcards escaped");
  });

  it("lineageFallback stays honest when no record exists", () => {
    const db = fakeDb();
    assert.equal(lineageFallback(db, "crt_missing"), null);
  });
});
