// healthcare-code-search-012.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-healthcare-012 — two legs:
//  (a) icd10-search returned ClinicalTables' order verbatim, in which
//      the canonical code for a plain term is buried: 'hypertension'
//      returned I10 "Essential (primary) hypertension" 8th. The
//      handler now re-ranks (exact code → canonical form → starts /
//      ends / whole-word), API order holding inside tiers. The fixture
//      below is the API's real response for 'hypertension', captured
//      live on 2026-11-30.
//  (b) No procedure-code search existed. cpt-search queries the NLM
//      HCPCS table (fixture likewise captured live: 'wheelchair').
// On the pristine domain the ranking case fails (I10 sits 8th) and
// cpt-search is not registered.
//
// Run: node --test server/tests/healthcare-code-search-012.test.js

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import registerHealthcareActions from "../domains/healthcare.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

// cpt-search goes through the SSRF-guarded fetchPublicUrl; route its
// transport to the globalThis.fetch stub this file installs.
__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, params = {}) {
  const fn = ACTIONS.get(`healthcare.${name}`);
  assert.ok(fn, `healthcare.${name} not registered`);
  return fn({}, { id: null, data: {}, meta: {} }, params);
}

const HYPERTENSION = [80, ["I15.0", "I1A.0", "I97.3", "K76.6", "P29.2", "G93.2", "H40.053", "I10", "I15.8", "I15.9", "I27.0", "I27.20", "H40.051", "H40.052", "H40.059", "I27.21", "I27.24", "I27.29", "P29.30", "I15.2"], null, [["I15.0", "Renovascular hypertension"], ["I1A.0", "Resistant hypertension"], ["I97.3", "Postprocedural hypertension"], ["K76.6", "Portal hypertension"], ["P29.2", "Neonatal hypertension"], ["G93.2", "Benign intracranial hypertension"], ["H40.053", "Ocular hypertension, bilateral"], ["I10", "Essential (primary) hypertension"], ["I15.8", "Other secondary hypertension"], ["I15.9", "Secondary hypertension, unspecified"], ["I27.0", "Primary pulmonary hypertension"], ["I27.20", "Pulmonary hypertension, unspecified"], ["H40.051", "Ocular hypertension, right eye"], ["H40.052", "Ocular hypertension, left eye"], ["H40.059", "Ocular hypertension, unspecified eye"], ["I27.21", "Secondary pulmonary arterial hypertension"], ["I27.24", "Chronic thromboembolic pulmonary hypertension"], ["I27.29", "Other secondary pulmonary hypertension"], ["P29.30", "Pulmonary hypertension of newborn"], ["I15.2", "Hypertension secondary to endocrine disorders"]]];
const WHEELCHAIR = [325, ["E2210", "K0001", "K0003"], null, [["E2210", "Wheelchair bearings"], ["K0001", "Standard wheelchair"], ["K0003", "Lightweight wheelchair"]]];

const realFetch = globalThis.fetch;
before(() => {
  registerHealthcareActions(register);
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => (String(url).includes("hcpcs") ? WHEELCHAIR : HYPERTENSION),
  });
});
after(() => { globalThis.fetch = realFetch; });

describe("FIX-healthcare-012 — code search ranking + CPT/HCPCS", () => {
  it("'hypertension' ranks the canonical I10 first", async () => {
    const r = await call("icd10-search", { q: "hypertension" });
    assert.equal(r.ok, true);
    assert.equal(r.result.matches[0].code, "I10");
    assert.equal(r.result.matches.length, 20);
  });

  it("an exact code query ranks that code first", async () => {
    const r = await call("icd10-search", { q: "I10" });
    assert.equal(r.result.matches[0].code, "I10");
  });

  it("cpt-search returns HCPCS matches with the source named", async () => {
    const r = await call("cpt-search", { q: "wheelchair" });
    assert.equal(r.ok, true);
    assert.equal(r.result.matches[0].code, "E2210");
    assert.match(r.result.source, /HCPCS/);
  });
});
