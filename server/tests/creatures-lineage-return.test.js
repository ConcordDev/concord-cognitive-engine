// Creatures return legs (R4 re-walk): the lineage browser returned
// "No lineage record" for a fresh bred creature, before and after
// publishing. The breed now verifies/repairs its lineage row, and the
// lineage lookup falls back to the blueprint's own id and to blueprint
// DTUs naming the creature. No record is backfilled for any specific
// creature — these pins exercise the paths, not the fixture.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { persistLineageRow, lineageFallback } from "../domains/creatures.js";

function fakeDb({ lineageRows = [], dtus = [] } = {}) {
  const rows = [...lineageRows];
  return {
    rows,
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
          if (sql.includes("FROM creature_lineage WHERE blueprint IS NOT NULL")) {
            return rows.filter((r) => r.blueprint != null);
          }
          if (sql.includes("FROM dtus")) {
            const needle = String(args[0] || "").replaceAll("%", "");
            return dtus.filter((d) => d.body_json.includes(needle));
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

  it("lineageFallback reads parents from a blueprint DTU naming the creature", () => {
    const db = fakeDb({
      dtus: [{
        body_json: JSON.stringify({
          meta: { type: "creature_blueprint", creatureId: "crt_child", generation: 2, stability: 0.7 },
          lineage: { parents: ["crt_a", "crt_b"] },
        }),
      }],
    });
    const found = lineageFallback(db, "crt_child");
    assert.equal(found?.child_id, "crt_child");
    assert.equal(found?.parent_a, "crt_a");
    assert.equal(found?.parent_b, "crt_b");
  });

  it("lineageFallback stays honest when no record exists", () => {
    const db = fakeDb();
    assert.equal(lineageFallback(db, "crt_missing"), null);
  });
});
