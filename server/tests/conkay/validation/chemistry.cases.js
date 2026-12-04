// server/tests/conkay/validation/chemistry.cases.js
//
// Published cases for the chemistry kernel (Cantera, lib/conkay/chem/
// cantera.js runChemistryKernel). The requests, reference values, bands and
// sources are the solver's own reference cases (CHEM_REFERENCE_CASES in
// physics/solvers/reacting-chemistry.js), reused so there is one definition
// of each:
//   - CH4/air φ = 1 adiabatic flame temperature 2226 ± 25 K (Turns, An
//     Introduction to Combustion, 3rd ed., ch. 2)
//   - H2/air φ = 1 adiabatic flame temperature 2380 ± 40 K (Turns)
//   - H2/air φ = 1 laminar flame speed 2.2 ± 0.1 m/s (Kwon & Faeth, Combust.
//     Flame 124 (2001) 230, the measured 2.1–2.3 m/s band)
// The ± band is stated here as the equivalent relative tolerance. The kernel
// needs Python with Cantera; where it is not installed the case is NOT RUN
// with the reason, never a pass.

import { CHEM_REFERENCE_CASES } from "../../../lib/conkay/physics/solvers/reacting-chemistry.js";
import { runChemistryKernel, chemNotComputedReason } from "../../../lib/conkay/chem/cantera.js";
import { NotRunError } from "./harness.js";

const TITLES = {
  "CH4-air-stoichiometric-Tad": "CH4/air, φ = 1, 1 atm: adiabatic flame temperature (equilibrium at constant H, P)",
  "H2-air-stoichiometric-Tad": "H2/air, φ = 1, 1 atm: adiabatic flame temperature (equilibrium at constant H, P)",
  "H2-air-stoichiometric-SL": "H2/air, φ = 1, 298 K, 1 atm: laminar flame speed (h2o2.yaml, mixture-averaged transport)",
};

export const CHEMISTRY_CASES = CHEM_REFERENCE_CASES.map((c) => ({
  id: `chem.${c.id}`,
  family: "chemistry",
  solver: `chem.${c.op} (Cantera, chem/cantera.js runChemistryKernel; mechanism ${c.request.mechanism})`,
  title: TITLES[c.id] || c.id,
  source: c.source,
  units: c.unit,
  assumptions: [`fuel ${c.request.fuel}, oxidizer air, T0 ${c.request.T0} K, P0 ${c.request.P0} Pa`, "ideal gas; the mechanism's own thermodynamic (and, for S_L, transport) data"],
  tolerance: { rel: c.tolerance / c.reference },
  expected: () => c.reference,
  run: async () => {
    const r = await runChemistryKernel(c.op, c.request);
    if (!r.ok) {
      if (r.unavailable) throw new NotRunError(r.unavailable);
      throw new Error(chemNotComputedReason(r));
    }
    return r[c.quantity];
  },
}));
