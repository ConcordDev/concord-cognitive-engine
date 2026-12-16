// Audit finding 9 — Ask honesty (FIX-healthcare-005).
//
// The healthcare chart's conversational search (EpicAskBar →
// healthcare ai-chart-search) required the WHOLE question to appear as a
// substring of one chart item. A natural question — "What allergies does
// the patient have?" — could never match the allergy item "Penicillin
// rash (severe)", so the lens answered "No findings matched" while the
// chart showed Allergies (1). The search must understand the question:
// match its significant words against the chart, and match section names
// ("allergies", "medications") to their sections.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerHealthcareActions from "../domains/healthcare.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`healthcare.${name}`);
  assert.ok(fn, `healthcare.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerHealthcareActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

function makePatientWithChart() {
  const p = call("patients-create", ctxA, { firstName: "Allergy", lastName: "Pt" }).result.patient;
  call("allergies-add", ctxA, { patientId: p.id, allergen: "Penicillin", reaction: "rash", severity: "severe" });
  call("problems-add", ctxA, { patientId: p.id, name: "Type 2 Diabetes Mellitus", icd10: "E11.9" });
  call("medications-add", ctxA, { patientId: p.id, name: "Atorvastatin", dose: "20mg", schedule: "daily" });
  return p;
}

describe("healthcare ai-chart-search (finding 9)", () => {
  it("a natural question about allergies finds the allergy the chart shows", async () => {
    const p = makePatientWithChart();
    const r = await call("ai-chart-search", ctxA, { patientId: p.id, query: "What allergies does the patient have?" });
    assert.equal(r.ok, true);
    assert.ok(r.result.findings.some((f) => f.label === "allergy"), "expected an allergy finding");
    assert.ok(r.result.findings.some((f) => f.display.includes("Penicillin")), "expected the Penicillin allergy");
  });

  it("a natural question about medications finds the medication", async () => {
    const p = makePatientWithChart();
    const r = await call("ai-chart-search", ctxA, { patientId: p.id, query: "What medications is the patient on?" });
    assert.equal(r.ok, true);
    assert.ok(r.result.findings.some((f) => f.label === "medication"), "expected a medication finding");
    assert.ok(r.result.findings.some((f) => f.display.includes("Atorvastatin")));
  });

  it("a single-word query still matches as before", async () => {
    const p = makePatientWithChart();
    const r = await call("ai-chart-search", ctxA, { patientId: p.id, query: "penicillin" });
    assert.equal(r.ok, true);
    assert.ok(r.result.findings.some((f) => f.label === "allergy"));
  });

  it("a question about something absent honestly returns no findings", async () => {
    const p = makePatientWithChart();
    const r = await call("ai-chart-search", ctxA, { patientId: p.id, query: "What surgeries has the patient had?" });
    assert.equal(r.ok, true);
    assert.equal(r.result.findings.length, 0);
  });
});
