/**
 * FIX-garage-001 — garage.mine must return name/spec for the caller's own
 * vehicles (server/domains/garage.js).
 *
 * Runs the REAL macros against a REAL in-memory better-sqlite3 DB built
 * by the real migration runner (the quests-domain-macros.test.js
 * harness shape): a cart spawned with a name + spec persists them, shows
 * them in `garage.list`, and must show them in `garage.mine` — the tab
 * spawn switches to. On pristine bytes `mine` selects no name/spec
 * columns, so every own vehicle renders "unnamed" there.
 *
 * Run: node --test tests/garage-001-mine-name-spec.test.js
 */

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import registerGarageMacros from "../domains/garage.js";
import { runMigrations } from "../migrate.js";

const WORLD = "concordia-hub";
const OWNER = "user_tester_probe";

function buildMacros() {
  const macros = new Map();
  const register = (domain, name, handler) => macros.set(`${domain}.${name}`, handler);
  registerGarageMacros(register);
  return macros;
}

async function freshDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = OFF");
  await runMigrations(db);
  return db;
}

function makeCtx(db, userId) {
  return { db, actor: { userId }, worldId: WORLD };
}

describe("garage — FIX-garage-001 mine returns name/spec", () => {
  let macros;
  before(() => { macros = buildMacros(); });

  it("registers the garage read surface", () => {
    assert.ok(macros.has("garage.spawn"));
    assert.ok(macros.has("garage.mine"));
    assert.ok(macros.has("garage.list"));
  });

  it("a cart spawned with a name/spec shows them in list and in mine", async () => {
    const db = await freshDb();
    const spawned = await macros.get("garage.spawn")(makeCtx(db, OWNER), {
      kind: "cart",
      name: "B7 probe cart",
      spec: "B7 probe spec",
    });
    assert.equal(spawned.ok, true);
    const vehicleId = spawned.vehicleId;

    // The name persisted: the world list shows it.
    const listed = await macros.get("garage.list")(makeCtx(db, OWNER), {});
    assert.equal(listed.ok, true);
    const listedRow = listed.vehicles.find((v) => v.id === vehicleId);
    assert.ok(listedRow, "spawned vehicle is in the world list");
    assert.equal(listedRow.name, "B7 probe cart");
    assert.equal(listedRow.spec, "B7 probe spec");

    // And the owner's own fleet must label it too — this is the leg:
    // spawn switches the lens to the mine tab, where every own vehicle
    // rendered "unnamed" because mine selected no name/spec columns.
    const mine = await macros.get("garage.mine")(makeCtx(db, OWNER), {});
    assert.equal(mine.ok, true);
    const mineRow = mine.vehicles.find((v) => v.id === vehicleId);
    assert.ok(mineRow, "spawned vehicle is in the owner's fleet");
    assert.equal(mineRow.name, "B7 probe cart");
    assert.equal(mineRow.spec, "B7 probe spec");
    db.close();
  });
});
