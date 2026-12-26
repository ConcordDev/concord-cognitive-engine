// The public world fleet hides QA probe carts from everyone but their owner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerGarageMacros from "../domains/garage.js";
import { isQaProbeName } from "../lib/qa-probe-names.js";

function collectMacros() {
  const map = new Map();
  registerGarageMacros((_domain, name, handler) => {
    map.set(name, handler);
  });
  return map;
}

// world_vehicles + vehicle_occupants at their post-migration shape (mig 177 —
// the columns lib/world-vehicles.js writes/reads). Built inline so the test
// doesn't depend on the full migration chain.
function freshDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE world_vehicles (
      id            TEXT    PRIMARY KEY,
      world_id      TEXT    NOT NULL,
      kind          TEXT    NOT NULL CHECK (kind IN ('cart','boat','canal_taxi')),
      owner_kind    TEXT    NOT NULL CHECK (owner_kind IN ('player','realm','npc','none')),
      owner_id      TEXT    NOT NULL DEFAULT '',
      capacity      INTEGER NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 12),
      fare_cc       INTEGER NOT NULL DEFAULT 0 CHECK (fare_cc >= 0),
      route_id      TEXT,
      pos_x         REAL    NOT NULL DEFAULT 0,
      pos_y         REAL    NOT NULL DEFAULT 0,
      pos_z         REAL    NOT NULL DEFAULT 0,
      heading       REAL    NOT NULL DEFAULT 0,
      condition_pct INTEGER NOT NULL DEFAULT 100 CHECK (condition_pct BETWEEN 0 AND 100),
      name          TEXT    NOT NULL DEFAULT '',
      spec          TEXT    NOT NULL DEFAULT '',
      created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE vehicle_occupants (
      vehicle_id    TEXT    NOT NULL,
      occupant_kind TEXT    NOT NULL CHECK (occupant_kind IN ('player','npc')),
      occupant_id   TEXT    NOT NULL,
      seat          INTEGER NOT NULL DEFAULT 0,
      boarded_at    INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (vehicle_id, occupant_kind, occupant_id)
    );
  `);
  return db;
}

function ctxFor(db, userId) {
  return { db, actor: { userId } };
}

describe("QA probe names", () => {
  it("matches the probe names the walks found", () => {
    for (const n of ["PR4 Garage Probe 2026-12-06", "QA Garage 0107 Cart", "QA Garage 0107B Cart", "B6 W3 probe cart",
      "B6 Named Cart", "B7 garage probe cart EDITED", "Whiteboard: PR2WB Board 1203", "Whiteboard: FIX-whiteboard-004 test",
      "PR5MK1 probe", "PR2MKT-LISTING-1203", "PR3MKT-PROBE-1201", "CB1451 walker lot", "F0 Scope A CC Listing 58316"]) {
      assert.equal(isQaProbeName(n), true, n);
    }
  });
  it("leaves ordinary names alone", () => {
    for (const n of ["Red cart", "B2 Bomber", "Probate guide", "Prius", "QA-free tour", "F1 replica", "The Fix", "", null, "Prof cart"]) {
      assert.equal(isQaProbeName(n), false, String(n));
    }
  });
});

describe("garage.list hides probe carts", () => {
  it("a visitor sees only the real cart; the owner still sees their own probe", async () => {
    const db = freshDb();
    const macros = collectMacros();
    const spawn = macros.get("spawn");
    const a = await spawn(ctxFor(db, "qa1"), { worldId: "concordia-hub", kind: "cart", name: "PR4 Garage Probe 2026-12-06" });
    const b = await spawn(ctxFor(db, "real1"), { worldId: "concordia-hub", kind: "cart", name: "Red cart" });
    assert.equal(a.ok, true); assert.equal(b.ok, true);

    const visitor = await macros.get("list")(ctxFor(db, "someone"), { worldId: "concordia-hub" });
    assert.equal(visitor.ok, true);
    assert.deepEqual(visitor.vehicles.map((v) => v.name), ["Red cart"]);
    assert.equal(visitor.hidden, 1);

    const owner = await macros.get("list")(ctxFor(db, "qa1"), { worldId: "concordia-hub" });
    assert.deepEqual(owner.vehicles.map((v) => v.name).sort(), ["PR4 Garage Probe 2026-12-06", "Red cart"]);
    assert.equal(owner.hidden, 0);

    const mine = await macros.get("mine")(ctxFor(db, "qa1"), { worldId: "concordia-hub" });
    assert.equal(mine.vehicles.length, 1);
  });
});
