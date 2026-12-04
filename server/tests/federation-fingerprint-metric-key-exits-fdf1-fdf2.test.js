// FD-F1 + FD-F2, domain half (Pair 3 Draw 6, Review 5, 2026-12-03).
//
// FD-F1 — the actor-key verifier rejected the fingerprint exactly as
// the lens displays it: the row renders "fp: 83:63:…" (with the
// prefix) while verifyActorSignature compared the presented string
// verbatim against the stored colon form. The comparison now
// normalizes both sides to bare hex, so the displayed form, the
// colon form, and bare hex all verify — and a wrong fingerprint
// still fails.
//
// FD-F2 — two of the lens's record types had no delete path in this
// domain: metric samples (recordMetric appended id-less samples the
// dashboard only charted) and actor keys (no remove macro at all).
// Samples now carry ids and deleteMetric removes one; removeActorKey
// removes a registered key. (Communes, the third type, are pinned in
// tests/depth/federation-commune-exits-fdf2.test.js — those macros
// live in server.js.)
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFederationActions from "../domains/federation.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(name, fn); }
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`federation.${name} not registered`);
  return fn(ctx, { id: null, domain: "federation", type: "domain_action", data: {}, meta: {} }, input);
}

before(() => { registerFederationActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; });

const ctxA = { actor: { userId: "fed_user_a" } };
const PUBKEY = "-----BEGIN PUBLIC KEY----- MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A -----END PUBLIC KEY-----";

async function registerKey() {
  const r = await call("registerActorKey", ctxA, { domain: "peer.example", keyId: "peer#main-key", publicKey: PUBKEY });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.entry;
}

describe("FD-F1 — the verifier accepts the fingerprint as displayed", () => {
  it("the displayed 'fp: …' form verifies", async () => {
    const entry = await registerKey();
    const r = await call("verifyActorSignature", ctxA, { domain: "peer.example", keyId: "peer#main-key", signedFingerprint: `fp: ${entry.fingerprint}` });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.fingerprintMatch, true);
    assert.equal(r.result.verified, true);
  });

  it("bare hex (no colons, lowercase) verifies", async () => {
    const entry = await registerKey();
    const bare = entry.fingerprint.replace(/:/g, "").toLowerCase();
    const r = await call("verifyActorSignature", ctxA, { domain: "peer.example", signedFingerprint: bare });
    assert.equal(r.result.fingerprintMatch, true);
    assert.equal(r.result.verified, true);
  });

  it("a wrong fingerprint still fails (guard)", async () => {
    await registerKey();
    const r = await call("verifyActorSignature", ctxA, { domain: "peer.example", signedFingerprint: "fp: 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF" });
    assert.equal(r.result.fingerprintMatch, false);
    assert.equal(r.result.verified, false);
  });
});

describe("FD-F2 — metric samples and actor keys have exits", () => {
  it("recordMetric samples carry ids; deleteMetric removes exactly one", async () => {
    const a = await call("recordMetric", ctxA, { inbound: 5, outbound: 3, label: "PR5FD6 Sample" });
    const b = await call("recordMetric", ctxA, { inbound: 1, outbound: 1, label: "keep me" });
    assert.ok(a.result.sample.id, "sample carries an id");
    const del = await call("deleteMetric", ctxA, { sampleId: a.result.sample.id });
    assert.equal(del.ok, true, JSON.stringify(del));
    assert.equal(del.result.total, 1);
    const dash = await call("metricsDashboard", ctxA, {});
    assert.deepEqual(dash.result.series.map((s) => s.label), ["keep me"]);
    const again = await call("deleteMetric", ctxA, { sampleId: a.result.sample.id });
    assert.equal(again.ok, false);
    assert.match(again.error, /not found/);
    assert.ok(b.result.sample.id);
  });

  it("removeActorKey removes the registration; a second remove refuses by name", async () => {
    await registerKey();
    const rm = await call("removeActorKey", ctxA, { domain: "peer.example" });
    assert.equal(rm.ok, true, JSON.stringify(rm));
    const list = await call("listActorKeys", ctxA, {});
    assert.equal(list.result.total, 0);
    const again = await call("removeActorKey", ctxA, { domain: "peer.example" });
    assert.equal(again.ok, false);
    assert.match(again.error, /no registered key/);
  });
});
