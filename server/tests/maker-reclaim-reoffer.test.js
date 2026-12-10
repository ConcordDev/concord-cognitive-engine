// Maker F-cycle-1 (R4 re-walk): importing the one remaining legacy
// listing removed it, and deleting the bench copy restored nothing —
// the reclaim stamp outlived the copy it named. Deleting a reclaimed
// bench copy now re-offers its App Maker record, and a stamp whose
// copy is already gone no longer hides the record.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerMakerMacros from "../domains/maker.js";

// Minimal in-memory stand-in for the maker_pieces table, covering
// the statements reclaim/reclaimables/delete issue.
function fakeDb() {
  const rows = new Map();
  return {
    prepare(sql) {
      return {
        get(...args) {
          if (sql.includes("WHERE id = ? AND user_id = ?")) {
            const row = rows.get(args[0]);
            return row && row.user_id === args[1] ? { id: row.id } : undefined;
          }
          return undefined;
        },
        run(...args) {
          if (sql.startsWith("INSERT INTO maker_pieces")) {
            const [id, user_id, name, spec, created_at, updated_at] = args;
            rows.set(id, { id, user_id, name, spec, created_at, updated_at });
            return { changes: 1 };
          }
          if (sql.startsWith("DELETE FROM maker_pieces")) {
            const row = rows.get(args[0]);
            if (row && row.user_id === args[1]) {
              rows.delete(args[0]);
              return { changes: 1 };
            }
            return { changes: 0 };
          }
          return { changes: 0 };
        },
      };
    },
  };
}

describe("maker reclaim re-offer", () => {
  let db, macros;

  before(() => {
    db = fakeDb();
    macros = new Map();
    registerMakerMacros((domain, name, fn) => macros.set(`${domain}.${name}`, fn));
    globalThis._concordSTATE = {
      appMakerLens: {
        projects: new Map([
          ["user_a", [{ id: "proj_legacy", name: "Legacy Lamp", createdAt: "2026-11-01T00:00:00Z" }]],
        ]),
      },
    };
  });

  function call(name, userId, input = {}) {
    return macros.get(`maker.${name}`)({ db, actor: { userId }, userId }, input);
  }

  it("reclaim stamps the source; deleting the bench copy re-offers it", async () => {
    const offered = await call("reclaimables", "user_a");
    assert.equal(offered.ok, true);
    assert.deepEqual(offered.projects.map((p) => p.id), ["proj_legacy"]);

    const reclaimed = await call("reclaim", "user_a", { projectId: "proj_legacy" });
    assert.equal(reclaimed.ok, true);

    const hidden = await call("reclaimables", "user_a");
    assert.deepEqual(hidden.projects, []);

    const del = await call("delete", "user_a", { id: reclaimed.make.id });
    assert.equal(del.ok, true);

    const reoffered = await call("reclaimables", "user_a");
    assert.deepEqual(reoffered.projects.map((p) => p.id), ["proj_legacy"]);
  });

  it("a stamp whose bench copy is already gone does not hide the record", async () => {
    const proj = globalThis._concordSTATE.appMakerLens.projects.get("user_a")[0];
    proj.reclaimedAsMake = "make_gone";
    const offered = await call("reclaimables", "user_a");
    assert.deepEqual(offered.projects.map((p) => p.id), ["proj_legacy"]);

    const reclaimed = await call("reclaim", "user_a", { projectId: "proj_legacy" });
    assert.equal(reclaimed.ok, true);
  });
});
