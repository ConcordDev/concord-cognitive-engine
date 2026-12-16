// CO-F2 (server half, re-walk 2026-12-04) — End Session never closed
// the record live: the frontend's raw PUT /api/lens/collab/:id was
// refused 403 CSRF_FAILED, so the session stood "Open" forever and
// never reached History, while the macro-level lens.update path was
// clean. The close now rides the collab sessionClose macro — the
// same lens-action path sessionJoin/sessionLeave use. Host-only,
// idempotent, stamps endedAt + filesShared on the record.
//
// On the pre-cure code the macro is not registered and every test
// here fails at the call.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCollabActions from "../domains/collab.js";

const macros = new Map();
function registerLensAction(domain, name, fn) {
  macros.set(`${domain}.${name}`, fn);
}
function call(name, ctx, params) {
  const fn = macros.get(name);
  assert.ok(fn, `${name} registered`);
  return fn(ctx, null, params);
}
const HOST = { actor: { userId: "u-host", name: "Host" } };
const OTHER = { actor: { userId: "u-other", name: "Other" } };

before(() => {
  registerCollabActions(registerLensAction);
  globalThis._concordREALTIME = { io: { to: () => ({ emit: () => {} }) } };
});
beforeEach(() => {
  globalThis._concordSTATE = { lensArtifacts: new Map() };
});

function seedSession() {
  const id = "lart_cof2session";
  globalThis._concordSTATE.lensArtifacts.set(id, {
    id, domain: "collab", type: "session", ownerId: "u-host",
    title: "CO-F2 probe session",
    data: {
      name: "CO-F2 probe session", status: "open",
      host: { id: "u-host", name: "Host" },
      participants: [{ id: "u-host" }], maxCapacity: 6, startedAt: 1000,
    },
    meta: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: 1,
  });
  return id;
}

describe("CO-F2 — sessionClose ends the session on the record", () => {
  it("the host closes: status closed with end stamp and files shared", () => {
    const id = seedSession();
    const r = call("collab.sessionClose", HOST, { sessionId: id, endedAt: 2000, filesShared: 3 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.status, "closed");
    const art = globalThis._concordSTATE.lensArtifacts.get(id);
    assert.equal(art.data.status, "closed");
    assert.equal(art.data.endedAt, 2000);
    assert.equal(art.data.filesShared, 3);
  });

  it("a non-host is refused by name and the session stays open", () => {
    const id = seedSession();
    const r = call("collab.sessionClose", OTHER, { sessionId: id });
    assert.equal(r.ok, false);
    assert.match(r.error, /only the host/);
    assert.equal(globalThis._concordSTATE.lensArtifacts.get(id).data.status, "open");
  });

  it("closing twice is idempotent and keeps the first end stamp", () => {
    const id = seedSession();
    call("collab.sessionClose", HOST, { sessionId: id, endedAt: 2000, filesShared: 1 });
    const r = call("collab.sessionClose", HOST, { sessionId: id, endedAt: 3000, filesShared: 9 });
    assert.equal(r.ok, true);
    const art = globalThis._concordSTATE.lensArtifacts.get(id);
    assert.equal(art.data.status, "closed");
    assert.equal(art.data.endedAt, 2000);
    assert.equal(art.data.filesShared, 1);
  });

  it("an unknown session is refused, not invented", () => {
    const r = call("collab.sessionClose", HOST, { sessionId: "lart_missing" });
    assert.equal(r.ok, false);
    assert.match(r.error, /not found/);
  });
});
