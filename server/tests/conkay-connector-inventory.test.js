// CK-RS-03 pin: the connector inventory answers availability BY
// ENV-VAR NAME ONLY (Sentinel plan RS table). Plan pin: the output
// contains names and booleans only; a value-shaped string in the
// output fails the test. On the pre-fix tree the module does not
// exist -- every test fails at import.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONNECTOR_KEYS, connectorInventory, connectorAvailability } from "../lib/conkay/knowledge/connector-inventory.js";

const CANARY = "sk-CANARY-VALUE-9f8e7d6c5b";
const envWith = (over = {}) => ({
  MATERIALS_PROJECT_API_KEY: CANARY,
  NASA_API_KEY: CANARY,
  BRAVE_API_KEY: CANARY,
  ...over,
});

function* stringsOf(v) {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* stringsOf(x);
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* stringsOf(x);
}

describe("CK-RS-03 connector inventory (names only, never values)", () => {
  it("reports keyed availability from presence, and keyless services as available", () => {
    const inv = connectorInventory(envWith());
    const byId = Object.fromEntries(inv.map((r) => [r.id, r]));
    assert.equal(byId.materials_project.available, true);
    assert.equal(byId.nasa.available, true);
    assert.equal(byId.eia.available, false);
    assert.deepEqual(byId.eia.missing, ["EIA_API_KEY"]);
    assert.equal(byId.web.available, true, "any-of: BRAVE_API_KEY alone suffices");
    assert.equal(byId.openstax.available, true);
    assert.equal(byId.openstax.keyless, true);
    assert.equal(byId.crossref_openalex.available, true, "keyless; the mailto never gates");
  });

  it("an empty env leaves every keyed connector unavailable and keyless ones available", () => {
    const avail = connectorAvailability({});
    assert.equal(avail.materials_project, false);
    assert.equal(avail.eia, false);
    assert.equal(avail.nasa, false);
    assert.equal(avail.web, false);
    assert.equal(avail.pubchem, true);
    assert.equal(avail.open_meteo, true);
  });

  it("the output contains names and booleans only -- a seeded canary value never appears", () => {
    const inv = connectorInventory(envWith({ EIA_API_KEY: CANARY, OPENALEX_MAILTO: "canary@example.org" }));
    const json = JSON.stringify(inv);
    assert.ok(!json.includes(CANARY), "a key VALUE leaked into the inventory output");
    assert.ok(!json.includes("canary@example.org"), "an env VALUE leaked into the inventory output");
    const ids = new Set(CONNECTOR_KEYS.map((c) => c.id));
    const names = new Set(CONNECTOR_KEYS.flatMap((c) => [...c.envVars, ...(c.optionalEnvVars || [])]));
    for (const s of stringsOf(inv)) {
      assert.ok(ids.has(s) || names.has(s), `unexpected string in the output: ${JSON.stringify(s)}`);
    }
    for (const row of inv) assert.equal(typeof row.available, "boolean");
  });

  it("the table covers the research layer's keyed services by name", () => {
    const all = CONNECTOR_KEYS.flatMap((c) => c.envVars);
    for (const n of ["MATERIALS_PROJECT_API_KEY", "EIA_API_KEY", "NASA_API_KEY", "BRAVE_API_KEY", "CONCORD_WEB_SEARCH_BING"]) {
      assert.ok(all.includes(n), `${n} missing from the inventory table`);
    }
  });
});
