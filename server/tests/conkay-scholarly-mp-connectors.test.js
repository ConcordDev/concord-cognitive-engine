// CK-RS-07 pin: the Materials Project and Crossref/OpenAlex
// connectors (Sentinel plan RS table). Plan pin: the MP connector's
// claims are status COMPUTED, never measured -- pinned here as the
// license text every MP evidence document carries, plus the parsed
// record. Getters are replay seams: no network in tests. On the
// pre-fix tree neither module exists -- every test fails at import.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { materialsProjectEvidence, materialsProjectRecord, defaultMpGetter, mpUrls } from "../lib/conkay/knowledge/connectors/materials-project.js";
import { crossrefEvidence, openalexEvidence } from "../lib/conkay/knowledge/connectors/scholarly.js";

const docOf = (url, obj) => ({ ok: true, url, status: 200, body: JSON.stringify(obj), sha256: "a".repeat(64), retrieved: "2026-12-02", contentType: "application/json", attempts: 1 });
const replay = (routes) => async (url) => {
  for (const [frag, obj] of Object.entries(routes)) if (url.includes(frag)) return docOf(url, obj);
  return { ok: false, url, error: "unrecorded URL", attempts: 0 };
};

const MP_BODY = { data: [{ material_id: "mp-149", formula_pretty: "Si", nelements: 1, symmetry: { crystal_system: "Cubic", symbol: "Fd-3m" }, density: 2.329, band_gap: 1.11, formation_energy_per_atom: 0, energy_above_hull: 0, is_stable: true, is_magnetic: false, total_magnetization: 0 }] };
const CR_BODY = { message: { items: [{ DOI: "10.1103/PhysRevB.47.1", title: ["Electronic structure of silicon"], "container-title": ["Physical Review B"], "published-print": { "date-parts": [[1993]] }, publisher: "APS", URL: "https://doi.org/10.1103/PhysRevB.47.1" }] } };
const OA_BODY = { results: [{ id: "https://openalex.org/W123", doi: "https://doi.org/10.1103/PhysRevB.47.1", title: "Electronic structure of silicon", publication_year: 1993, primary_location: { source: { display_name: "Physical Review B" } } }] };

describe("CK-RS-07 Materials Project connector", () => {
  it("record + evidence: parsed fields, locator = material_id, CC BY + DFT license", async () => {
    const get = replay({ "materials/summary": MP_BODY });
    const out = await materialsProjectEvidence("mp-149", get);
    assert.equal(out.ok, true);
    assert.equal(out.record.formula, "Si");
    assert.equal(out.record.density, 2.329);
    assert.equal(out.evidence.sourceId, "materials_project");
    assert.equal(out.evidence.locator, "mp-149");
    assert.match(out.evidence.license, /CC BY 4\.0/);
    assert.match(out.evidence.license, /DFT-computed/);
    assert.match(out.evidence.license, /never measured/);
    assert.match(out.evidence.excerpt, /density 2\.329/);
  });

  it("an unknown material_id is notFound, never a record", async () => {
    const out = await materialsProjectRecord("mp-999999", replay({ "materials/summary": { data: [] } }));
    assert.equal(out.ok, false);
    assert.equal(out.notFound, true);
  });

  it("defaultMpGetter is null without the key (name known, value never required to exist)", () => {
    assert.equal(defaultMpGetter({ env: {} }), null);
    assert.equal(typeof defaultMpGetter({ env: { MATERIALS_PROJECT_API_KEY: "x" } }), "function");
    assert.match(mpUrls.byMaterialId("mp-149"), /material_ids=mp-149/);
  });

  it("the allowlist binder refuses an off-host URL before the getter runs", async () => {
    const { mpGetter } = await import("../lib/conkay/knowledge/connectors/materials-project.js");
    let called = false;
    const spy = async () => { called = true; return docOf("x", {}); };
    const out = await mpGetter(spy)("https://evil.example.org/materials/summary/");
    assert.equal(out.ok, false);
    assert.match(out.error, /allowlist/);
    assert.equal(called, false, "the transport was called for an off-host URL");
  });
});

describe("CK-RS-07 scholarly connectors", () => {
  it("crossref: the top work's evidence carries locator = DOI", async () => {
    const out = await crossrefEvidence("electronic structure of silicon", replay({ "api.crossref.org": CR_BODY }));
    assert.equal(out.ok, true);
    assert.equal(out.work.doi, "10.1103/PhysRevB.47.1");
    assert.equal(out.work.year, 1993);
    assert.equal(out.evidence.locator, "10.1103/PhysRevB.47.1");
    assert.equal(out.evidence.sourceId, "crossref_openalex");
    assert.match(out.evidence.excerpt, /Physical Review B/);
  });

  it("openalex: the top work's evidence carries locator = DOI and its venue", async () => {
    const out = await openalexEvidence("electronic structure of silicon", replay({ "api.openalex.org": OA_BODY }));
    assert.equal(out.ok, true);
    assert.equal(out.evidence.locator, "https://doi.org/10.1103/PhysRevB.47.1");
    assert.equal(out.work.venue, "Physical Review B");
  });

  it("no matches is notFound on both scholarly connectors", async () => {
    assert.equal((await crossrefEvidence("zzz", replay({ "api.crossref.org": { message: { items: [] } } }))).notFound, true);
    assert.equal((await openalexEvidence("zzz", replay({ "api.openalex.org": { results: [] } }))).notFound, true);
  });
});
