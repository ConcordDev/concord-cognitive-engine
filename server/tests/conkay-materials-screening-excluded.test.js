// The ConKay materials registry takes the general engineering library's entries
// as properties of record. An entry the engine marks assumed-bounded (screening
// values, e.g. blend-d-composite) must not enter it: ConKay carries Blend D as
// the formulated usb-blend-d, whose unknown properties stay null with a reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MATERIAL_LIBRARY } from "../lib/asset-gen/mass-properties.js";
import { MATERIALS } from "../lib/conkay/materials/index.js";

test("sourced library plastics reach ConKay; assumed-bounded screening entries do not", () => {
  assert.equal(MATERIAL_LIBRARY["blend-d-composite"]?.status, "assumed-bounded");
  assert.equal(MATERIALS["blend-d-composite"], undefined);
  for (const id of ["hdpe", "pet", "recycled-pp"]) {
    assert.ok(MATERIALS[id], `${id} should be in the ConKay registry`);
    assert.equal(MATERIALS[id].densityKgM3, MATERIAL_LIBRARY[id].density);
  }
  assert.equal(MATERIALS["usb-blend-d"].youngsModulusPa, null);
});

test("every other general library entry still reaches ConKay", () => {
  for (const [id, m] of Object.entries(MATERIAL_LIBRARY)) {
    if (m.status === "assumed-bounded") continue;
    assert.ok(MATERIALS[id], `${id} missing from the ConKay registry`);
  }
});
