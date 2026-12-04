// EV-F1 (Pair 3 Draw 6, Review 5, 2026-12-03) — the EJScreen lookup
// failed live with the raw transport text "EJScreen unreachable:
// fetch failed". Premise settled at the source: the EPA removed
// EJScreen from public access on 2025-02-05 and discontinued the
// tool; ejscreen.epa.gov no longer serves the REST broker (direct
// probes from this machine die at the transport — empty reply —
// the same failure the live build reports). There is no successor
// EPA endpoint to repoint at. The macro now answers every failure
// with the named, honest unavailability, and the fetch is bounded
// so the dead host cannot stall the panel. On the pre-cure handler
// both failure legs leak the raw transport/status text instead.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEnvironmentActions from "../domains/environment.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`environment.${name}`);
  if (!fn) throw new Error(`environment.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerEnvironmentActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("EV-F1 — EJScreen answers with its named unavailability", () => {
  it("a transport failure names the discontinuation, not 'fetch failed'", async () => {
    globalThis.fetch = async () => { throw new Error("fetch failed"); };
    const r = await call("epa-ejscreen", ctxA, { lat: 41.7, lng: -73.9, radiusMiles: 1 });
    assert.equal(r.ok, false);
    assert.match(r.error, /discontinued EJScreen in February 2025/);
    assert.doesNotMatch(r.error, /fetch failed|unreachable/);
  });

  it("an HTTP refusal names the discontinuation, not the raw status", async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
    const r = await call("epa-ejscreen", ctxA, { lat: 41.7, lng: -73.9, radiusMiles: 1 });
    assert.equal(r.ok, false);
    assert.match(r.error, /discontinued EJScreen in February 2025/);
    assert.doesNotMatch(r.error, /EJScreen 404/);
  });

  it("the fetch is timeout-bounded (guard)", async () => {
    let seenSignal = null;
    globalThis.fetch = async (_url, opts) => { seenSignal = opts?.signal || null; throw new Error("fetch failed"); };
    await call("epa-ejscreen", ctxA, { lat: 41.7, lng: -73.9, radiusMiles: 1 });
    assert.ok(seenSignal instanceof AbortSignal, "fetch received an AbortSignal");
  });

  it("a 200 still returns the broker payload (guard)", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { EJSCREEN: "payload" } }) });
    const r = await call("epa-ejscreen", ctxA, { lat: 41.7, lng: -73.9, radiusMiles: 2 });
    assert.equal(r.ok, true);
    assert.equal(r.result.source, "EPA EJScreen REST API (ejscreen.epa.gov)");
  });
});
