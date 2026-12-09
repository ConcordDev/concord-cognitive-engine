import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`insurance.${name}`);
  assert.ok(fn, `insurance.${name} not registered`);
  return fn(ctx, params);
}

before(() => { registerInsuranceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctx = { actor: { userId: "user_a" }, userId: "user_a" };

function makeEnvelope() {
  const e = call("esign-create", ctx, {
    title: "Auto application", docType: "application",
    signers: [
      { name: "Insured One", email: "one@example.com", role: "applicant" },
      { name: "Agent Two", email: "two@example.com", role: "producer" },
    ],
  });
  assert.equal(e.ok, true);
  return e.result.envelope;
}

describe("insurance.esign-sign requires the signer's own token (FIX-insurance-011)", () => {
  it("signs with the token shared at creation and completes the envelope", () => {
    const env = makeEnvelope();
    const first = call("esign-sign", ctx, { id: env.id, signerName: "Insured One", token: env.signers[0].signToken });
    assert.equal(first.ok, true);
    const final = call("esign-sign", ctx, { id: env.id, signerName: "Agent Two", token: env.signers[1].signToken });
    assert.equal(final.ok, true);
    assert.equal(final.result.status, "completed");
  });

  it("refuses a sign with no token — the displayed name alone signs nothing", () => {
    const env = makeEnvelope();
    const r = call("esign-sign", ctx, { id: env.id, signerName: "Insured One" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "signing_token_required");
    assert.equal(call("esign-list", ctx, {}).result.envelopes[0].status, "awaiting_signatures");
  });

  it("refuses a sign with another signer's token", () => {
    const env = makeEnvelope();
    const r = call("esign-sign", ctx, { id: env.id, signerName: "Insured One", token: env.signers[1].signToken });
    assert.equal(r.ok, false);
    assert.equal(r.error, "invalid_signing_token");
  });

  it("refuses a sign with a made-up token", () => {
    const env = makeEnvelope();
    const r = call("esign-sign", ctx, { id: env.id, signerName: "Insured One", token: "sgn_made_up" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "invalid_signing_token");
  });

  it("the list never returns signing tokens", () => {
    const env = makeEnvelope();
    assert.ok(env.signers[0].signToken);
    const listed = call("esign-list", ctx, {}).result.envelopes[0];
    assert.equal(listed.signers[0].signToken, undefined);
    assert.equal(listed.signers[0].name, "Insured One");
  });

  it("voided envelopes and already-signed signers still refuse", () => {
    const env = makeEnvelope();
    const token = env.signers[0].signToken;
    assert.equal(call("esign-sign", ctx, { id: env.id, signerName: "Insured One", token }).ok, true);
    assert.equal(call("esign-sign", ctx, { id: env.id, signerName: "Insured One", token }).error, "signer has already signed");
    const env2 = makeEnvelope();
    assert.equal(call("esign-void", ctx, { id: env2.id }).ok, true);
    assert.equal(call("esign-sign", ctx, { id: env2.id, signerName: "Insured One", token: env2.signers[0].signToken }).error, "envelope is voided");
  });
});
