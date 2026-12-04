// server/tests/conkay/validation/index.js
//
// The published-benchmark suite: every case, and the solvers deliberately not
// covered yet with the reason. Run it with
//   node scripts/conkay-validation.mjs [--json out.json] [--md out.md]
// and its gate is tests/conkay-validation-suite.test.js.

import { FRAME_FE_CASES } from "./frame-fe.cases.js";
import { CONDUCTION_CASES } from "./conduction.cases.js";
import { PRESSURE_VESSEL_CASES } from "./pressure-vessel.cases.js";
import { SOLID_FEA_CASES } from "./solid-fea.cases.js";
import { TRUSS2D_CASES } from "./truss2d.cases.js";
import { MASS_PROPERTIES_CASES } from "./mass-properties.cases.js";
import { MATERIALS_CASES } from "./materials.cases.js";
import { AERO_CASES } from "./aero.cases.js";
import { CHEMISTRY_CASES } from "./chemistry.cases.js";
import { EM_CASES } from "./em.cases.js";

export const ALL_CASES = [
  ...FRAME_FE_CASES, ...CONDUCTION_CASES, ...PRESSURE_VESSEL_CASES, ...SOLID_FEA_CASES,
  ...TRUSS2D_CASES, ...MASS_PROPERTIES_CASES, ...MATERIALS_CASES, ...AERO_CASES, ...CHEMISTRY_CASES, ...EM_CASES,
];

// Known results, reviewed. A case listed here is expected to FAIL against its
// cited band; the reason says why. The gate test fails if a case's status
// changes in either direction, so a fix (or a regression) has to update this.
export const KNOWN_FAILURES = {
  "chem.H2-air-stoichiometric-SL": "h2o2.yaml with mixture-averaged transport gives ~2.31 m/s (grid-converged), just above the measured 2.1–2.3 m/s band (Kwon & Faeth 2001). This is the mechanism/transport model's spread against experiment, not a code error in ConKay; the band is not widened to hide it",
};

// Not covered in this suite, with the reason (reported in the results file).
export const LEFT_OUT = [
  { what: "bolted-joint, joint-bolt-screening, joint-governing-check", reason: "Muse's builders are auditing units and limits on these solvers in Phase A; not duplicated here" },
  { what: "robotics, kinematics, dynamics, gait and actuation solvers", reason: "Muse's builders are auditing units and limits on these solvers in Phase A; not duplicated here" },
  { what: "the 27 dead engine workflows", reason: "Muse's builders own the retire-or-wire pass" },
  { what: "NAFEMS LE/FV/NL benchmarks", reason: "the NAFEMS target values are in licensed documents not available here; no case is added without a value read from its source" },
  { what: "membrane-fe (QM6 sheet) stress concentration", reason: "the membrane solver returns stiffness and displacements, not stresses; Kt is checked on the CalculiX solid path instead" },
  { what: "aero.drag-buildup skin-friction correlations (Prandtl–Schlichting, Schoenherr, Blasius)", reason: "the solver evaluates the published formula itself; a case would compare the formula with itself (an identity, not a benchmark). Covered by tests/conkay-aero.test.js" },
  { what: "aero.calibrated-drag on the Ahmed body (SAE 840300)", reason: "its coefficients are calibrated on the same Ahmed data, so the comparison is circular" },
  { what: "cfd (OpenFOAM) Ahmed-body drag", reason: "no settled OpenFOAM run exists (cfd/validation.js AHMED_CFD_VALIDATION is \"pending\"); a case needs a converged result to compare" },
  { what: "aero.lbm (OpenLB)", reason: "OpenLB is not installed in CI or here, and no published-value case is defined for the solver yet" },
  { what: "chemistry ignition delay", reason: "only a qualitative check exists (delay falls with T0); no single published value is claimed for those states" },
  { what: "em.magnetostatic iron shell, gapped core, current-sheet pair; em.fdtd Fabry–Pérot slab", reason: "closed-form (textbook-derived) references inside the solver's own tests; this cut keeps the two cases with a direct textbook formula. Same kernels, NOT RUN here either" },
  { what: "materials not checked (elastic moduli, densities, and entries cited only to the internal library)", reason: "moduli and densities are 'typical' values with no specified minimum to compare against; only specified minimum strengths are cases" },
];
