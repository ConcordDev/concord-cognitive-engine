// CK-RS-02 pin: the sources.js registry carries entries + terms for the
// research layer's sources (Sentinel plan RS table + SS2.2 terms table).
// Plan pin: every source has `license` and `connector` fields; the
// OpenStax entry names CC BY 4.0. On the pre-fix tree openstax, web,
// crossref_openalex, open_meteo, eia and nasa are absent from SOURCES
// entire, and materials_project / manufacturer_datasheet still read
// connector "planned" -- the tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SOURCES } from "../lib/conkay/knowledge/index.js";

const NAMED = ["openstax", "web", "crossref_openalex", "materials_project", "open_meteo", "eia", "nasa", "manufacturer_datasheet"];

describe("CK-RS-02 sources registry", () => {
  it("carries an entry for every source the research layer names", () => {
    for (const id of NAMED) assert.ok(SOURCES[id], `SOURCES.${id} is missing`);
    for (const id of ["pubchem", "nist_webbook"]) assert.ok(SOURCES[id], `SOURCES.${id} regressed`);
  });

  it("every source carries license and connector fields (the plan pin)", () => {
    for (const [id, s] of Object.entries(SOURCES)) {
      assert.equal(typeof s.license, "string", `${id}.license`);
      assert.ok(s.license.length > 0, `${id}.license is empty`);
      assert.equal(typeof s.connector, "string", `${id}.connector`);
      assert.ok(s.connector.length > 0, `${id}.connector is empty`);
      assert.equal(typeof s.name, "string", `${id}.name`);
      assert.equal(typeof s.kind, "string", `${id}.kind`);
    }
  });

  it("the OpenStax entry names CC BY 4.0 with its attribution terms", () => {
    assert.match(SOURCES.openstax.license, /CC BY 4\.0/);
    assert.match(SOURCES.openstax.license, /OpenStax/);
  });

  it("terms match the plan's table for the keyed and computed sources", () => {
    assert.match(SOURCES.materials_project.license, /CC BY 4\.0/);
    assert.match(SOURCES.materials_project.license, /DFT/);
    assert.match(SOURCES.eia.license, /[Pp]ublic-domain/);
    assert.match(SOURCES.nasa.license, /[Pp]ublic domain/);
    assert.match(SOURCES.web.license, /never/i);
    assert.match(SOURCES.manufacturer_datasheet.license, /excerpt \+ locator \+ hash/);
  });

  it("connector fields state where the code lives, by env-var NAME only", () => {
    assert.match(SOURCES.materials_project.connector, /MATERIALS_PROJECT_API_KEY/);
    assert.match(SOURCES.eia.connector, /EIA_API_KEY/);
    assert.match(SOURCES.nasa.connector, /NASA_API_KEY/);
    assert.notEqual(SOURCES.materials_project.connector, "planned");
    assert.notEqual(SOURCES.manufacturer_datasheet.connector, "planned");
  });
});
