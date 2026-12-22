// Operations step 3 (dossier B9/S2): every action a lens manifest advertises
// must have a handler, and Logistics must not wear the "Simulated" tier over
// the user's own saved fleet and shipments.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import registerManufacturing from "../domains/manufacturing.js";
import registerLogistics from "../domains/logistics.js";
import registerSupplychain from "../domains/supplychain.js";

const manifest = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../../concord-frontend/lib/lenses/manifest.ts"), "utf8");
const handlers = new Set();
const reg = (d, n) => handlers.add(`${d}.${n}`);
registerManufacturing(reg); registerLogistics(reg); registerSupplychain(reg);

function block(domain) {
  const i = manifest.indexOf(`domain: '${domain}',`);
  assert.ok(i >= 0, `${domain} not in manifest`);
  return manifest.slice(i, manifest.indexOf("\n  },", i));
}

describe("Operations manifests advertise only actions that exist", () => {
  for (const domain of ["manufacturing", "logistics"]) {
    it(`${domain}: every manifest action has a handler`, () => {
      const m = block(domain).match(/actions:\s*\[([^\]]*)\]/);
      assert.ok(m, "no actions list");
      const names = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
      assert.ok(names.length > 0);
      for (const n of names) assert.ok(handlers.has(`${domain}.${n}`), `${domain}.${n} has no handler`);
    });
  }
  it("logistics is not tiered as simulated", () => {
    assert.doesNotMatch(block("logistics"), /dataTier:\s*'SIM_GRADE_A'/);
  });
});
