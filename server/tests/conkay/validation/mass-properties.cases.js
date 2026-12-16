// server/tests/conkay/validation/mass-properties.cases.js
//
// Published cases for the mass-properties solver (lib/conkay/physics/solvers/
// mass-inertia-moment.js, inertiaMoment: per-part inertia, rotation, parallel
// axis theorem, assembly tensor). SI units (kg, m).
//
// Source [BJ]: F. P. Beer, E. R. Johnston, Vector Mechanics for Engineers:
// Statics (McGraw-Hill), ch. 9: mass moments of inertia of common geometric
// shapes (the table in §9.12: sphere 2/5 m r²; cylinder ½ m a² about its axis,
// m(3a² + L²)/12 about a centroidal transverse axis; rectangular prism
// m(b² + c²)/12) and the parallel-axis theorem (§9.13), I = Ī + m d².
//
// Inputs are chosen for the case, not reference data.

import { inertiaMoment } from "../../../lib/conkay/physics/solvers/mass-inertia-moment.js";

const SOLVER = "mass.inertia-moment (physics/solvers/mass-inertia-moment.js inertiaMoment)";
const SRC = "Beer & Johnston, Vector Mechanics for Engineers: Statics, ch. 9, §9.12 (mass moments of inertia of common shapes)";
const ASSUME = ["homogeneous rigid bodies; moments about the assembly centre of mass"];

function tensor(parts, transforms) {
  const r = inertiaMoment({ parts, transforms });
  if (r.status !== "ok") throw new Error(r.reason || r.status);
  return r.assemblyTensor;
}

const mp = (o) => ({ family: "mass-properties", solver: SOLVER, units: "kg·m²", assumptions: ASSUME, tolerance: { rel: 1e-9 }, ...o });

export const MASS_PROPERTIES_CASES = [
  mp({
    id: "inertia.sphere",
    title: "Solid sphere m = 5 kg, r = 0.1 m: I = 2/5 m r²",
    source: SRC,
    expected: () => (2 / 5) * 5 * 0.1 ** 2,
    run: () => tensor([{ id: "s", massKg: 5, shape: "sphere", dims: { r: 0.1 }, comLocal: [0, 0, 0] }])[0][0],
  }),
  mp({
    id: "inertia.cylinder.axial",
    title: "Solid cylinder m = 4 kg, a = 0.05 m, L = 0.3 m: I about its axis = ½ m a²",
    source: SRC,
    expected: () => 0.5 * 4 * 0.05 ** 2,
    run: () => tensor([{ id: "c", massKg: 4, shape: "cylinder", dims: { r: 0.05, h: 0.3 }, comLocal: [0, 0, 0] }])[2][2],
  }),
  mp({
    id: "inertia.cylinder.transverse",
    title: "Solid cylinder m = 4 kg, a = 0.05 m, L = 0.3 m: I about a centroidal transverse axis = m(3a² + L²)/12",
    source: SRC,
    expected: () => (4 * (3 * 0.05 ** 2 + 0.3 ** 2)) / 12,
    run: () => tensor([{ id: "c", massKg: 4, shape: "cylinder", dims: { r: 0.05, h: 0.3 }, comLocal: [0, 0, 0] }])[0][0],
  }),
  mp({
    id: "inertia.prism",
    title: "Rectangular prism m = 12 kg, 0.4 × 0.2 × 0.1 m: Ixx = m(b² + c²)/12",
    source: SRC,
    expected: () => (12 * (0.2 ** 2 + 0.1 ** 2)) / 12,
    run: () => tensor([{ id: "b", massKg: 12, shape: "box", dims: { x: 0.4, y: 0.2, z: 0.1 }, comLocal: [0, 0, 0] }])[0][0],
  }),
  mp({
    id: "inertia.cylinder.rotated",
    title: "Cylinder turned 90° about x (axis along world y): Iyy = ½ m a²",
    source: `${SRC}; rotation of the inertia tensor, I' = R I Rᵀ`,
    expected: () => 0.5 * 4 * 0.05 ** 2,
    run: () => tensor(
      [{ id: "c", massKg: 4, shape: "cylinder", dims: { r: 0.05, h: 0.3 } }],
      { c: { position: [0, 0, 0], rotation3x3: [[1, 0, 0], [0, 0, -1], [0, 1, 0]] } },
    )[1][1],
  }),
  mp({
    id: "inertia.parallel-axis.two-spheres",
    title: "Two spheres m = 2 kg, r = 0.05 m, centres 0.5 m apart: Izz = 2(2/5 m r² + m d²), d = 0.25 m",
    source: "Beer & Johnston, Vector Mechanics for Engineers: Statics, ch. 9, §9.13 (parallel-axis theorem) and §9.12 (sphere)",
    expected: () => 2 * ((2 / 5) * 2 * 0.05 ** 2 + 2 * 0.25 ** 2),
    run: () => tensor([
      { id: "a", massKg: 2, shape: "sphere", dims: { r: 0.05 }, comLocal: [-0.25, 0, 0] },
      { id: "b", massKg: 2, shape: "sphere", dims: { r: 0.05 }, comLocal: [0.25, 0, 0] },
    ])[2][2],
  }),
];
