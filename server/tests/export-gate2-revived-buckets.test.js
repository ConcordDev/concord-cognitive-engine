// Gate 2 exporter family (CB-0808) — the state leg of the shared
// exporter read only Map-valued and Array-valued bag entries. Panel
// stores (goalsLens, metaLens, ecoLens, schemaLens, …) are Maps keyed
// by userId, and persistence revives them as plain objects — the
// domains defend their own accessors against that revival (goals.js
// §9), the exporter skipped every revived bucket whole, so a persisted
// panel exported nothing. These cases call exportCallerLensState
// directly with both shapes of the same stores.
//
// Fixer-authored gate evidence (BUILDER-RULES §6 flag, as with the
// MST-W1-23 suites).
import { test } from "node:test";
import assert from "node:assert/strict";
import { exportCallerLensState } from "../lib/lens-export.js";

const CALLER = "gate2-caller";
const STRANGER = "gate2-stranger";
const ctx = { actor: { userId: CALLER } };
const rec = (id, title) => ({ id, title, createdAt: "2026-11-17T00:00:00.000Z" });
const titles = (rows) => rows.map((r) => r.title).sort();

test("revived plain-object buckets: the caller's records export, the stranger's never do", () => {
  const state = {
    goalsLens: {
      objectives: { [CALLER]: [rec("g1", "caller objective")], [STRANGER]: [rec("g2", "stranger objective")] },
      checkins: { [CALLER]: [rec("g3", "caller checkin")] },
      seq: { [CALLER]: { obj: 3 } },
    },
  };
  const rows = exportCallerLensState(state, "goals", ctx);
  assert.deepEqual(titles(rows), ["caller checkin", "caller objective"]);
});

test("live Map buckets: identical rows (the fix adds a shape, it does not alter the Map path)", () => {
  const state = {
    goalsLens: {
      objectives: new Map([[CALLER, [rec("g1", "caller objective")]], [STRANGER, [rec("g2", "stranger objective")]]]),
      checkins: new Map([[CALLER, [rec("g3", "caller checkin")]]]),
      seq: new Map([[CALLER, { obj: 3 }]]),
    },
  };
  const rows = exportCallerLensState(state, "goals", ctx);
  assert.deepEqual(titles(rows), ["caller checkin", "caller objective"]);
});

test("revived id-keyed collections: a bucket persisted as { serviceId: record } reads as its records", () => {
  const state = {
    metaLens: {
      services: { [CALLER]: { svc1: rec("m1", "caller service one"), svc2: rec("m2", "caller service two") } },
      deploys: { [CALLER]: [rec("m3", "caller deploy")] },
    },
  };
  const rows = exportCallerLensState(state, "meta", ctx);
  assert.deepEqual(titles(rows), ["caller deploy", "caller service one", "caller service two"]);
});

test("revived Map inside a bucket object: the descended field reads as its values", () => {
  const state = {
    ecoLens: {
      footprintLog: { [CALLER]: [rec("e1", "caller footprint")] },
      savedLocations: { [CALLER]: { loc1: rec("e2", "caller location") } },
    },
  };
  const rows = exportCallerLensState(state, "eco", ctx);
  assert.deepEqual(titles(rows), ["caller footprint", "caller location"]);
});

test("the meta pseudo-bag stays inert: lensStateBag('meta') -> { metaLearning } emits nothing in either shape", () => {
  const live = { metaLearning: { strategies: new Map([[CALLER, [rec("x1", "metalearning strategy")]]]) } };
  assert.deepEqual(exportCallerLensState(live, "meta", ctx), []);
  const revived = { metaLearning: { strategies: { [CALLER]: [rec("x1", "metalearning strategy")] } } };
  assert.deepEqual(exportCallerLensState(revived, "meta", ctx), []);
});

test("anon identities never ride: the minted identity shape (keypair fields, no id/title/name) exports nothing", () => {
  const identity = {
    userId: CALLER, alias: "anon-deadbeef", anonId: "aid_1",
    publicKey: "PUB", privateKey: "PRIV-SECRET", keyCustody: "server",
    fingerprint: "abc123", createdAt: "2026-11-17T00:00:00.000Z",
  };
  for (const identities of [new Map([[CALLER, identity]]), { [CALLER]: identity }]) {
    const rows = exportCallerLensState({ anonLens: { identities, inbox: new Map() } }, "anon", ctx);
    assert.deepEqual(rows, []);
    assert.ok(!JSON.stringify(rows).includes("PRIV-SECRET"));
  }
});

test("signed-out and stranger-only stores are honest zeroes in the revived shape", () => {
  const state = { schemaLens: { registry: { [STRANGER]: [rec("s1", "stranger schema")] } } };
  assert.deepEqual(exportCallerLensState(state, "schema", ctx), []);
  assert.deepEqual(exportCallerLensState(state, "schema", { actor: {} }), []);
  const mine = exportCallerLensState(state, "schema", { actor: { userId: STRANGER } });
  assert.deepEqual(titles(mine), ["stranger schema"]);
});
