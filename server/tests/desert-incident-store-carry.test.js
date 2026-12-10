// Desert F-cycle-1 store-carry pin.
//
// A desertLens store hydrated from a snapshot taken before the
// wildlife/incident families existed carries routes/nodes/tracked/kits
// but no wildlifeSightings or incidentReports field. Before the cure,
// getDesertState only initialised a wholly-absent desertLens, so every
// incident/sighting macro threw on userMap(undefined) and the incident
// list read "0 on file" no matter what was filed. The store now
// backfills (or rebuilds) any missing family store on access.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDesertActions from "../domains/desert.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`desert.${name}`);
  if (!fn) throw new Error(`desert.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

before(() => {
  globalThis._concordSTATE = globalThis._concordSTATE || {};
  registerDesertActions(register);
});

describe("desert store-carry — legacy store without newer family fields", () => {
  it("incidentReport + incidentList round-trip on a pre-incident store shape", () => {
    // The carried shape: older families present, incidentReports absent.
    globalThis._concordSTATE.desertLens = {
      routes: new Map(),
      nodes: new Map(),
      tracked: new Map(),
      kits: new Map(),
    };
    const filed = call("incidentReport", ctxA, {
      category: "washed_out_crossing",
      severity: "high",
      description: "Culvert washed out at the crossing",
      lat: 25,
      lng: 30,
      reportedAt: "2026-11-01",
    });
    assert.equal(filed.ok, true);
    const list = call("incidentList", ctxA, {});
    assert.equal(list.ok, true);
    assert.equal(list.result.count, 1);
    assert.equal(list.result.incidents[0].id, filed.result.id);
  });

  it("sightingSave + sightingList round-trip on a pre-wildlife store shape", () => {
    globalThis._concordSTATE.desertLens = {
      routes: new Map(),
      nodes: new Map(),
      tracked: new Map(),
      kits: new Map(),
    };
    const saved = call("sightingSave", ctxA, { species: "Kit fox", lat: 3, lng: 3 });
    assert.equal(saved.ok, true);
    const list = call("sightingList", ctxA, {});
    assert.equal(list.ok, true);
    assert.equal(list.result.count, 1);
  });

  it("a plain-object carried store keeps its records through the rebuild", () => {
    globalThis._concordSTATE.desertLens = {
      routes: {},
      nodes: {
        user_a: {
          node_kept: {
            id: "node_kept", kind: "water", name: "Kept well", lat: 1, lng: 2,
            notes: "", reliability: "confirmed", severity: null,
            createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
          },
        },
      },
      tracked: {},
      kits: {},
    };
    const list = call("nodeList", ctxA, {});
    assert.equal(list.ok, true);
    assert.equal(list.result.count, 1);
    assert.equal(list.result.nodes[0].name, "Kept well");
  });
});
