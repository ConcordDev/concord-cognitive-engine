// server/tests/conkay/validation/materials.cases.js
//
// The material library (lib/conkay/materials/index.js getMaterial) against
// the minimum strengths printed in each material's standard. These are the
// numbers every strength check downstream divides by, so a wrong or mis-
// converted entry would shift every safety factor that uses it.
//
// Sources (the specified minimums):
//   ASTM F3125/F3125M-19, Table 3: Grade A325 Fu 120 ksi, Fy 92 ksi
//     (d ≤ 1 in.); Grade A490 Fu 150 ksi, Fy 130 ksi.
//   ASTM A307-21, Grade A: tensile strength 60 ksi (no yield specified).
//   ISO 3506-1:2020, Table 6: A2-70 Rm 700 MPa, Rp0.2 450 MPa;
//     A4-80 Rm 800 MPa, Rp0.2 600 MPa.
//   ASTM B221-21, Table 2: 6061-T6 extrusions Ftu 38 ksi, Fty 35 ksi.
//   ASTM A36/A36M-19: yield 250 MPa [36 ksi], tensile 400 MPa [58 ksi] minimum.
//   ASTM A992/A992M-22: yield 345 MPa [50 ksi], tensile 450 MPa [65 ksi] minimum.
// ksi → Pa: 1 ksi = 6 894 757.293 Pa (exact by definition of the pound and inch).
// The tolerance is 1e-6 relative: the library must hold the printed number,
// not an approximation of it.

import { getMaterial } from "../../../lib/conkay/materials/index.js";

const KSI = 6894757.293168361;
const SOLVER = "materials.library (lib/conkay/materials/index.js getMaterial)";
const ASSUME = ["specified minimum values (not typical); room temperature; size range of the standard's first row"];

function prop(id, key) {
  const m = getMaterial(id);
  if (!m) throw new Error(`no material ${id}`);
  if (!Number.isFinite(m[key])) throw new Error(`${id}.${key} is not set`);
  return m[key];
}

const mat = (id, key, value, title, source) => ({
  id: `material.${id}.${key === "yieldPa" ? "yield" : "ultimate"}`,
  family: "materials",
  solver: SOLVER,
  title,
  source,
  units: "Pa",
  assumptions: ASSUME,
  tolerance: { rel: 1e-6 },
  expected: () => value,
  run: () => prop(id, key),
});

const F3125 = "ASTM F3125/F3125M-19, Table 3 (minimum tensile and yield strength)";
const ISO3506 = "ISO 3506-1:2020, Table 6 (mechanical properties of austenitic property classes)";

export const MATERIALS_CASES = [
  mat("astm-a325", "ultimatePa", 120 * KSI, "ASTM F3125 Grade A325 bolt: Fu = 120 ksi", F3125),
  mat("astm-a325", "yieldPa", 92 * KSI, "ASTM F3125 Grade A325 bolt: Fy = 92 ksi", F3125),
  mat("astm-a490", "ultimatePa", 150 * KSI, "ASTM F3125 Grade A490 bolt: Fu = 150 ksi", F3125),
  mat("astm-a490", "yieldPa", 130 * KSI, "ASTM F3125 Grade A490 bolt: Fy = 130 ksi", F3125),
  mat("astm-a307", "ultimatePa", 60 * KSI, "ASTM A307 Grade A bolt: tensile strength = 60 ksi", "ASTM A307-21, Grade A (tensile strength minimum)"),
  mat("iso-3506-a2-70", "ultimatePa", 700e6, "ISO 3506-1 A2-70: Rm = 700 MPa", ISO3506),
  mat("iso-3506-a2-70", "yieldPa", 450e6, "ISO 3506-1 A2-70: Rp0.2 = 450 MPa", ISO3506),
  mat("iso-3506-a4-80", "ultimatePa", 800e6, "ISO 3506-1 A4-80: Rm = 800 MPa", ISO3506),
  mat("iso-3506-a4-80", "yieldPa", 600e6, "ISO 3506-1 A4-80: Rp0.2 = 600 MPa", ISO3506),
  mat("aluminum-6061-t6-b221", "ultimatePa", 38 * KSI, "ASTM B221 6061-T6 extrusion: Ftu = 38 ksi", "ASTM B221-21, Table 2 (6061-T6 extruded bar, rod and profiles)"),
  mat("aluminum-6061-t6-b221", "yieldPa", 35 * KSI, "ASTM B221 6061-T6 extrusion: Fty = 35 ksi", "ASTM B221-21, Table 2 (6061-T6 extruded bar, rod and profiles)"),
  mat("steel-a36", "yieldPa", 250e6, "ASTM A36/A36M structural steel: yield = 250 MPa", "ASTM A36/A36M-19, tensile requirements (plates, shapes, bars)"),
  mat("steel-a36", "ultimatePa", 400e6, "ASTM A36/A36M structural steel: tensile = 400 MPa (lower end of 400–550)", "ASTM A36/A36M-19, tensile requirements (plates, shapes, bars)"),
  mat("steel-a992", "yieldPa", 345e6, "ASTM A992/A992M structural shapes: yield = 345 MPa", "ASTM A992/A992M-22, tensile requirements"),
  mat("steel-a992", "ultimatePa", 450e6, "ASTM A992/A992M structural shapes: tensile = 450 MPa", "ASTM A992/A992M-22, tensile requirements"),
];
