// server/tests/conkay/validation/em.cases.js
//
// Published cases for the electromagnetics kernels:
//   - em.fdtd (Meep, lib/conkay/em/meep.js runStack1d): reflectance at normal
//     incidence from vacuum onto n = 2, R = ((n1 − n2)/(n1 + n2))² = 1/9
//     (Born & Wolf, Principles of Optics, §1.5.3; Hecht, Optics, §4.6).
//     The solver's own limit is 5e-3 absolute over the source band; stated
//     here as the equivalent relative band on the worst band frequency.
//   - em.magnetostatic (FEniCSx, lib/conkay/em/fenicsx.js runPlanar2d): long
//     straight round conductor, a = 10 mm, I = 100 A: B = μ0 I r / (2π a²)
//     inside and μ0 I / (2π r) outside (Ampère's law; Griffiths, Introduction
//     to Electrodynamics, ch. 5), 1 % tolerance.
// Requests and limits are the solvers' own reference cases (physics/solvers/
// em-fdtd.js and em-magnetostatic.js). Meep and FEniCSx are conda-only
// installs; where the Python is missing the case is NOT RUN with the reason.

import { fresnelRequest, FRESNEL_R, bandIndices } from "../../../lib/conkay/physics/solvers/em-fdtd.js";
import { wireRequest, wireB } from "../../../lib/conkay/physics/solvers/em-magnetostatic.js";
import { runStack1d, emNotComputedReason } from "../../../lib/conkay/em/meep.js";
import { runPlanar2d, magNotComputedReason } from "../../../lib/conkay/em/fenicsx.js";
import { NotRunError } from "./harness.js";

async function kernel(run, request, reason) {
  const r = await run(request);
  if (!r.ok) {
    if (r.unavailable) throw new NotRunError(r.unavailable);
    throw new Error(reason(r));
  }
  return r;
}

let wire = null; // one FEniCSx solve serves all the probes
const wireSolve = () => (wire ??= kernel(runPlanar2d, wireRequest(), magNotComputedReason));
const probe = async (name) => {
  const p = (await wireSolve()).probes.find((x) => x.name === name);
  if (!p) throw new Error(`no probe ${name}`);
  return p.B;
};

const WIRE_SRC = "Griffiths, Introduction to Electrodynamics, ch. 5 (Ampère's law for a long straight conductor of uniform current density)";
const WIRE_ASSUME = ["2-D planar A_z, infinite straight conductor, uniform current density, A_z = 0 on the outer boundary r = 0.5 m, μr = 1"];
const wireCase = (name, r, where) => ({
  id: `em.magnetostatic.wire.${name.replace(/[^a-z0-9]+/gi, "-")}`,
  family: "em",
  solver: "em.magnetostatic (FEniCSx, em/fenicsx.js runPlanar2d)",
  title: `Straight conductor a = 10 mm, I = 100 A: B ${where} at ${name}`,
  source: WIRE_SRC,
  units: "T",
  assumptions: WIRE_ASSUME,
  tolerance: { rel: 1e-2 },
  expected: () => wireB(r),
  run: () => probe(name),
});

export const EM_CASES = [
  {
    id: "em.fdtd.fresnel-normal-incidence-n2",
    family: "em",
    solver: "em.fdtd (Meep, em/meep.js runStack1d)",
    title: "Normal incidence, vacuum → n = 2, resolution 40: R = 1/9 (worst frequency in the source band)",
    source: "Born & Wolf, Principles of Optics, §1.5.3; Hecht, Optics, §4.6 (Fresnel equations at normal incidence)",
    units: "dimensionless",
    assumptions: ["1-D, lossless, non-dispersive half-space; limit 5e-3 absolute (the solver's stated criterion)"],
    tolerance: { rel: 5e-3 / FRESNEL_R },
    expected: () => FRESNEL_R,
    run: async () => {
      const r = await kernel(runStack1d, fresnelRequest(40), emNotComputedReason);
      let worst = FRESNEL_R;
      for (const i of bandIndices(r)) if (Math.abs(r.R[i] - FRESNEL_R) > Math.abs(worst - FRESNEL_R)) worst = r.R[i];
      return worst;
    },
  },
  wireCase("r=a/2", 0.005, "inside, μ0 I r / (2π a²),"),
  wireCase("r=2a", 0.02, "outside, μ0 I / (2π r),"),
  wireCase("r=10a", 0.1, "outside, μ0 I / (2π r),"),
];
