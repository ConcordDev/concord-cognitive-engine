// Lab Bench pins — signing integrity, step runner, PubChem safety,
// ConKay test-plan/results handoffs. Failing-first for the redesign.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLabActions from "../domains/lab.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => ACTIONS.get(`lab.${name}`)(ctx, { id: null, data: {} }, params);
before(() => registerLabActions(register));
beforeEach(() => { globalThis._concordSTATE = {}; });
const A = { actor: { userId: "user_a", displayName: "Ada" }, userId: "user_a" };
const B = { actor: { userId: "user_b", displayName: "Ben" }, userId: "user_b" };

describe("lab bench — signing integrity", () => {
  it("signer name comes from account, typed name ignored; witness must differ and follow signing", () => {
    const id = call("notebook-create", A, { title: "TEST titration", body: "notes" }).result.entry.id;
    assert.equal(call("notebook-sign", B, { id, role: "witness" }).ok, false, "witness before sign refused (also not in personal store)");
    const sig = call("notebook-sign", A, { id, role: "author", name: "Dr Fake" });
    assert.equal(sig.ok, true);
    assert.notEqual(sig.result.entry.signedBy, "Dr Fake");
    assert.equal(call("notebook-sign", A, { id, role: "witness", name: "Someone Else" }).ok, false, "same account cannot witness");
    assert.equal(call("notebook-update", A, { id, body: "edit" }).ok, false, "signed locks edits");
    assert.equal(call("notebook-sign", A, { id, role: "author" }).ok, false, "double sign refused");
  });
});

describe("lab bench — protocol step runner", () => {
  it("run advances step by step, skip needs reason, completes", () => {
    const p = call("protocol-create", A, { name: "TEST SOP", steps: [{ text: "Weigh" }, { text: "Dissolve" }, { text: "Record" }] }).result.protocol;
    const run = call("protocol-run", A, { id: p.id }).result.run;
    assert.equal(run.currentStep, 1);
    assert.equal(call("protocol-run-step", A, { runId: run.id, action: "skip" }).ok, false, "skip without reason refused");
    let r = call("protocol-run-step", A, { runId: run.id, action: "complete", reading: "0.2043 g" });
    assert.equal(r.ok, true); assert.equal(r.result.run.currentStep, 2);
    assert.equal(r.result.run.steps[0].reading, "0.2043 g");
    r = call("protocol-run-step", A, { runId: run.id, action: "skip", reason: "pre-dissolved" });
    assert.equal(r.result.run.steps[1].skipped, true);
    r = call("protocol-run-step", A, { runId: run.id, action: "complete" });
    assert.equal(r.result.run.status, "completed");
    assert.equal(call("protocol-run-step", A, { runId: run.id, action: "complete" }).ok, false);
  });
});

describe("lab bench — PubChem safety, never regex", () => {
  it("not-found shows nothing, no invented classes", async () => {
    const ctx = { ...A, fetchJson: async () => { throw Object.assign(new Error("404"), { status: 404 }); } };
    const r = await call("safety-lookup", ctx, { name: "unobtainium-xyz" });
    assert.equal(r.ok, true);
    assert.equal(r.result.found, false);
    assert.deepEqual(r.result.hazardStatements, []);
    assert.deepEqual(r.result.pictograms, []);
  });
  it("found returns sourced GHS with retrieved date", async () => {
    const ctx = { ...A, fetchJson: async (url) => url.includes("/cids/")
      ? { IdentifierList: { CID: [962] } }
      : { Record: { Section: [{ TOCHeading: "GHS Classification", Information: [
          { Name: "Pictogram(s)", Value: { StringWithMarkup: [{ String: "          ", Markup: [{ Start: 0, Length: 1, URL: "https://pubchem.ncbi.nlm.nih.gov/images/ghs/GHS05.svg", Type: "Icon", Extra: "Corrosive" }] }] } },
          { Name: "Signal", Value: { StringWithMarkup: [{ String: "Danger" }] } },
          { Name: "GHS Hazard Statements", Value: { StringWithMarkup: [{ String: "H314: Causes severe skin burns" }] } },
        ] }] } } };
    const r = await call("safety-lookup", ctx, { name: "sodium hydroxide" });
    assert.equal(r.ok, true); assert.equal(r.result.found, true);
    assert.deepEqual(r.result.pictograms, [{ code: "GHS05", name: "Corrosive" }]);
    assert.equal(r.result.classified, true);
    assert.equal(r.result.signalWord, "Danger");
    assert.ok(r.result.hazardStatements[0].includes("H314"));
    assert.equal(r.result.source, "PubChem GHS");
    assert.ok(r.result.retrievedAt);
  });
});

describe("lab bench — PubChem answers that are not a hazard record", () => {
  it("a compound with no hazard record is found and unclassified, never called safe", async () => {
    const ctx = { ...A, fetchJson: async (url) => { if (url.includes("/cids/")) return { IdentifierList: { CID: [1] } }; throw Object.assign(new Error("HTTP 404"), { status: 404 }); } };
    const r = (await call("safety-lookup", ctx, { name: "water" })).result;
    assert.equal(r.found, true); assert.equal(r.classified, false); assert.match(r.url, /compound\/1$/);
  });
  it("PubChem being down is said, not shown as not found", async () => {
    const r = await call("safety-lookup", { ...A, fetchJson: async () => { throw new Error("connect ECONNREFUSED"); } }, { name: "water" });
    assert.equal(r.ok, false); assert.equal(r.error, "pubchem_unreachable");
  });
});

describe("lab bench — safety interlocks record", () => {
  it("persists verbatim checks with who/when; refuses unknown run and malformed checks", () => {
    const p = call("protocol-create", A, { name: "TEST SOP safety", steps: [{ text: "Weigh" }] }).result.protocol;
    const run = call("protocol-run", A, { id: p.id }).result.run;
    assert.equal(call("run-safety", A, { runId: "run_nope", checks: [{ label: "Gloves on", confirmed: true }] }).ok, false);
    assert.equal(call("run-safety", A, { runId: run.id, checks: [] }).ok, false, "empty refused");
    assert.equal(call("run-safety", A, { runId: run.id, checks: Array.from({ length: 13 }, (_, i) => ({ label: `c${i}`, confirmed: true })) }).ok, false, "max 12");
    assert.equal(call("run-safety", A, { runId: run.id, checks: [{ label: "  ", confirmed: true }] }).ok, false, "blank label refused");
    const r = call("run-safety", A, { runId: run.id, checks: [
      { label: "Fume hood on", confirmed: true },
      { label: "Gloves on", confirmed: true },
      { label: "Waste container ready", confirmed: false },
    ] });
    assert.equal(r.ok, true);
    assert.equal(r.result.safety.allConfirmed, false, "unconfirmed shown plainly");
    assert.ok(r.result.safety.at);
    assert.ok(r.result.safety.confirmedBy, "who recorded");
    const listed = call("run-list", A, {}).result.runs.find(x => x.id === run.id);
    assert.equal(listed.safetyChecks.checks.length, 3);
    assert.equal(listed.safetyChecks.checks[2].confirmed, false);
    // completed runs may still record (verbatim, after the fact)
    call("protocol-run-step", A, { runId: run.id, action: "complete" });
    const r2 = call("run-safety", A, { runId: run.id, checks: [{ label: "Waste container ready", confirmed: true }] });
    assert.equal(r2.ok, true);
    assert.equal(r2.result.safety.allConfirmed, true);
  });
});
