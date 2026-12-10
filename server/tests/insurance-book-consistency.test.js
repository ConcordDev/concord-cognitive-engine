/**
 * FIX-insurance-002: the Agency Workbench and the book disagreed.
 * (a) FNOL intake wrote only to the AMS store — claim-list never saw
 *     the claim. (b) The renewal pipeline froze daysUntil/stage at
 *     build time, so a past-due row still read "renews in 1d".
 * (c) client-add stored free text ('whenever') as a birth date.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const actions = new Map();
registerInsuranceActions((domain, action, handler) => actions.set(`${domain}:${action}`, handler));
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const run = (action, params = {}, artifact = null) => actions.get(`insurance:${action}`)(ctx, artifact, params);
const DAY = 86400000;
const dayStr = (t) => new Date(t).toISOString().slice(0, 10);

describe("insurance book consistency", () => {
  beforeEach(() => { globalThis._concordSTATE = {}; });

  it("FNOL intake files a linked claim in the book", () => {
    const pol = run("policy-add", { carrier: "Acme Mutual", policyNumber: "P-1", kind: "auto", annualPremium: 1200 });
    assert.equal(pol.ok, true);
    const f = run("fnol-intake", { policyId: pol.result.policy.id, description: "Rear-ended at a light", estimatedLoss: 3000 });
    assert.equal(f.ok, true);
    assert.ok(f.result.fnol.claimId);
    const claims = run("claim-list").result.claims;
    assert.equal(claims.length, 1);
    assert.equal(claims[0].fnolId, f.result.fnol.id);
    assert.equal(claims[0].claimAmount, 3000);
    assert.equal(claims[0].policyNumber, "P-1");
    // The AMS list still shows exactly the one FNOL (no double count).
    assert.equal(run("fnol-list").result.count, 1);
  });

  it("renewal list recomputes a stale row: past-due reads lapsed, not 'renews in 1d'", () => {
    const S = globalThis._concordSTATE;
    S.insAms = { renewalPipeline: new Map([["u1", [
      { id: "rnw_1", policyId: "pol_1", renewalDate: dayStr(Date.now()), daysUntil: 1, stage: "to_quote" },
      { id: "rnw_2", policyId: "pol_2", renewalDate: dayStr(Date.now() + 10 * DAY), daysUntil: 99, stage: "quoted" },
    ]]]) };
    const list = run("renewal-pipeline-list").result;
    const stale = list.pipeline.find((r) => r.id === "rnw_1");
    assert.equal(stale.daysUntil, Math.floor((new Date(stale.renewalDate + "T00:00:00Z").getTime() - Date.now()) / DAY));
    assert.ok(stale.daysUntil < 0);
    assert.equal(stale.stage, "lapsed");
    const future = list.pipeline.find((r) => r.id === "rnw_2");
    assert.equal(future.daysUntil, 9);
    assert.equal(future.stage, "quoted");
    assert.equal(list.byStage.lapsed, 1);
  });

  it("client-add refuses a non-date dob and stores a real one", () => {
    const bad = run("client-add", { name: "Sam", dob: "whenever" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /dob must be a real date/);
    const good = run("client-add", { name: "Sam", dob: "1990-05-17" });
    assert.equal(good.ok, true);
    assert.equal(good.result.client.dob, "1990-05-17");
    const none = run("client-add", { name: "Jo" });
    assert.equal(none.result.client.dob, null);
  });
});
