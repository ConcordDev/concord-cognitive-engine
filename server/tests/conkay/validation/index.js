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

export const ALL_CASES = [...FRAME_FE_CASES, ...CONDUCTION_CASES, ...PRESSURE_VESSEL_CASES, ...SOLID_FEA_CASES];

// Known results, reviewed. A case listed here is expected to FAIL against its
// cited band; the reason says why. The gate test fails if a case's status
// changes in either direction, so a fix (or a regression) has to update this.
export const KNOWN_FAILURES = {
  "vessel.thin-wall.t-over-r-0.05.axial": "wallStress's thin-wall axial stress uses the mean radius, p(a + t/2)/(2t), which over-predicts Lamé's exact closed-end value p a²/(b² − a²) by about t/r (5.1 % here); conservative, but outside the 4 % thin-wall band",
  "vessel.thin-wall.t-over-r-0.10.axial": "same mean-radius axial formula, at the thin-wall limit: 10.3 % over Lamé's exact value",
};

// Not covered in this suite, with the reason (reported in the results file).
export const LEFT_OUT = [
  { what: "bolted-joint, joint-bolt-screening, joint-governing-check", reason: "Muse's builders are auditing units and limits on these solvers in Phase A; not duplicated here" },
  { what: "robotics, kinematics, dynamics, gait and actuation solvers", reason: "Muse's builders are auditing units and limits on these solvers in Phase A; not duplicated here" },
  { what: "the 27 dead engine workflows", reason: "Muse's builders own the retire-or-wire pass" },
  { what: "NAFEMS LE/FV/NL benchmarks", reason: "the NAFEMS target values are in licensed documents not available here; no case is added without a value read from its source" },
  { what: "membrane-fe (QM6 sheet) stress concentration", reason: "the membrane solver returns stiffness and displacements, not stresses; Kt is checked on the CalculiX solid path instead" },
  { what: "truss2d, aero (drag, LBM, CFD), electromagnetics, chemistry, materials, mass properties", reason: "not yet covered: no cases written in this first cut" },
];
