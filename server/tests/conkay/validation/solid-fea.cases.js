// server/tests/conkay/validation/solid-fea.cases.js
//
// Published cases for fea.solid3d (gmsh + CalculiX, lib/conkay/fea/calculix.js
// runSolidStatic). The requests, references and tolerances are the solver's
// own reference cases (SOLID_REFERENCE_CASES in physics/solvers/
// solid-stress.js), reused here so there is one definition of each:
//   - solid cantilever tip deflection vs PL³/3EI (2 %)
//   - plate with a central hole, gross-section Kt vs Heywood's finite-width
//     fit (Peterson's Stress Concentration Factors, 3rd ed., ch. 4): 3.032 at
//     d/W = 0.1, ±0.10 absolute (stated here as the equivalent relative band)
// Units: mm, N, MPa. The kernel needs Python with gmsh and CalculiX ccx; where
// they are not installed the case is NOT RUN with the reason, never a pass.

import { SOLID_REFERENCE_CASES } from "../../../lib/conkay/physics/solvers/solid-stress.js";
import { runSolidStatic, feaNotComputedReason } from "../../../lib/conkay/fea/calculix.js";
import { NotRunError } from "./harness.js";

const TITLES = {
  "cantilever-tip-deflection": "Solid cantilever 100 × 10 × 10 mm, end load 100 N: tip deflection δ = PL³/3EI",
  "plate-hole-Kt": "Plate 400 × 200 × 5 mm with a 20 mm hole, remote tension: gross-section Kt",
};
const UNITS = { "cantilever-tip-deflection": "mm", "plate-hole-Kt": "dimensionless" };

export const SOLID_FEA_CASES = SOLID_REFERENCE_CASES.map((c) => ({
  id: `fea.solid3d.${c.id}`,
  family: "solid-fea",
  solver: "fea.solid3d (gmsh C3D10 + CalculiX)",
  title: TITLES[c.id] || c.quantity,
  source: c.source,
  units: UNITS[c.id] || c.unit,
  assumptions: ["linear elastic, isotropic, small strain; E = 210 GPa, ν = 0.3", c.id === "plate-hole-Kt" ? "quarter model with symmetry planes; local refinement at the hole (0.5 mm)" : "fully clamped root face (Poisson restraint at the root is inside the band)"],
  tolerance: { rel: c.relTolerance ?? c.absTolerance / c.reference },
  expected: () => c.reference,
  run: async () => {
    const r = await runSolidStatic(c.request);
    if (!r.ok) {
      if (r.unavailable) throw new NotRunError(r.unavailable);
      throw new Error(feaNotComputedReason(r));
    }
    return c.value(r);
  },
}));
