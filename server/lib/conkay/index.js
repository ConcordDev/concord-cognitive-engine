// server/lib/conkay/index.js
//
// ConKay physical-system compiler, first slice: Design IR → Design Graph →
// Solver Registry → dependency engine. openDesign() compiles a design, runs
// every applicable solver and returns a session that takes edits (graph ops
// or plain-language sentences) and recomputes only what they affect.

import { DesignGraph } from "./graph/design-graph.js";
import { DesignEngine } from "./graph/engine.js";
import { parseEdit } from "./compiler/edit-parser.js";
import { coverage } from "./verification/coverage.js";
import { buildRealizationPackage } from "./verification/realization.js";
import { hasPendingKernels, settleKernels, KERNEL_PENDING } from "./cad/kernel-queue.js";
import { listSolvers } from "./physics/registry.js";
export { softenDesignIR, formatIrErrors, CONKAY_IR_MINI_EXAMPLE, CONKAY_IR_HINTS } from "./compiler/soften-ir.js";
import "./physics/solvers/mass-cost.js";
import "./physics/solvers/props-material.js";
import "./physics/solvers/refdata-lookup.js";
import "./physics/solvers/mesh-convergence.js";
import "./physics/solvers/math-symbolic.js";
import "./physics/solvers/units-dimensional.js";
import "./physics/solvers/linsolve.js";
import "./physics/solvers/eigen.js";
import "./physics/solvers/svd-lsq.js";
import "./physics/solvers/roots.js";
import "./physics/solvers/quadrature.js";
import "./physics/solvers/dae.js";
import "./physics/solvers/bvp.js";
import "./physics/solvers/pde-fem.js";
import "./physics/solvers/pde-fdm-fvm.js";
import "./physics/solvers/integral-eq.js";
import "./physics/solvers/interp-fit.js";
import "./physics/solvers/transforms.js";
import "./physics/solvers/special.js";
import "./physics/solvers/series-asymptotic.js";
import "./physics/solvers/sde.js";
import "./physics/solvers/dde.js";
import "./physics/solvers/arbitrary-precision.js";
import "./physics/solvers/number-theory.js";
import "./physics/solvers/graph.js";
import "./physics/solvers/logic-sat.js";
import "./physics/solvers/geometry-comp.js";
import "./physics/solvers/tensor-continuum.js";
import "./physics/solvers/verify-mms.js";
import "./physics/solvers/uq-propagate.js";
import "./physics/solvers/surrogate-build.js";
import "./physics/solvers/cosim-fmi.js";
import "./physics/solvers/multiphysics-couple.js";
import "./physics/solvers/design-optimize-loop.js";
import "./physics/solvers/general.js";
import "./geometry/solids.js";
import "./physics/solvers/objects.js";
import "./physics/solvers/bolted-joint.js";
import "./physics/solvers/bracket-plate.js"; // bracket.plate — was domain-only, so registry counted 167 via index vs 168 on the lens surface
import "./physics/solvers/joint-governing-check.js";
import "./physics/solvers/requirements.js";
import "./physics/solvers/structural-members.js";
import "./physics/solvers/engineering-deterministic.js";
import "./physics/solvers/frame-structure.js";
import "./physics/solvers/crush-paths.js";
import "./physics/solvers/hardpoints.js";
import "./physics/solvers/brake-thermal.js";
import "./physics/solvers/coolant-loop.js";
import "./physics/solvers/cooling-opening.js";
import "./physics/solvers/vehicle.js";
import "./physics/solvers/mass-properties.js";
import "./physics/solvers/mass-budget.js";
import "./physics/solvers/geometry-stability.js";
import "./physics/solvers/tube-actuation.js";
import "./physics/solvers/robotics.js";
import "./physics/solvers/dynamics-inverse.js";
import "./physics/solvers/actuation-joint-torque.js";
import "./physics/solvers/stability-dynamic.js";
import "./physics/solvers/gait-footstep-plan.js";
import "./physics/solvers/kinematics-inverse-leg.js";
import "./physics/solvers/kinematics-range-check.js";
import "./physics/solvers/kinematics-self-collision-2d.js";
import "./physics/solvers/gait-preview-control.js";
import "./physics/solvers/actuation-thermal-budget.js";
import "./physics/solvers/dynamics-forward.js";
import "./physics/solvers/gait-footstep-sequence-plan.js";
import "./physics/solvers/gait-capture-point-reachability.js";
import "./physics/solvers/gait-swing-collision-check.js";
import "./physics/solvers/mass-inertia-moment.js";
import "./physics/solvers/stability-push-recovery.js";
import "./physics/solvers/electrical-motor-thermal.js";
import "./physics/solvers/electrical-battery-budget.js";
import "./physics/solvers/graph-adapter.js";
import "./physics/solvers/fea-bone-stance-stress.js";
import "./physics/solvers/joint-bolt-screening.js";
import "./physics/solvers/humanoid-step-pipeline.js";
import "./physics/solvers/robotics-impedance-controller.js";
import "./physics/solvers/gait-slope-walking.js";
import "./physics/solvers/dynamics-full-body-rnea.js";
import "./physics/solvers/dynamics-parameter-id.js";
import "./physics/solvers/stability-pressure-distribution.js";
import "./physics/solvers/electrical.js";
import "./physics/solvers/energy-balance.js";
import "./physics/solvers/powertrain.js";
import "./physics/solvers/traction-battery.js";
import "./physics/solvers/package.js";
import "./physics/solvers/cad-body.js";
import "./physics/solvers/design-surface.js";
import "./physics/solvers/show-solid.js";
import "./physics/solvers/tub-fit.js";
import "./physics/solvers/aero-drag.js";
import "./physics/solvers/aero-shape.js";
import "./physics/solvers/aero-cfd.js";
import "./physics/solvers/aero-lbm.js";
import "./physics/solvers/ga-drawing.js";
import "./physics/solvers/vehicle-assembly.js";
import "./physics/solvers/assembly-ga-drawing.js";
import "./physics/solvers/packaging.js";
import "./physics/solvers/vehicle-acceptance.js";
import "./physics/solvers/material.js";
import "./physics/solvers/material-stiffness.js";
import "./physics/solvers/material-thermal.js";
import "./physics/solvers/material-viscoelastic.js";
import "./physics/solvers/vessel-h2.js";
import "./physics/solvers/material-compatibility.js";
import "./physics/solvers/process-window.js";
import "./physics/solvers/pressure-vessel.js";
import "./physics/solvers/material-basis.js";
import "./physics/solvers/crystal-aggregate.js";
import "./physics/solvers/material-multiphase.js";
import "./physics/solvers/material-conduction.js";
import "./physics/solvers/material-cte-multiphase.js";
import "./physics/solvers/material-viscoelastic-composite.js";
import "./physics/solvers/reacting-chemistry.js";
import "./physics/solvers/science-engines.js";
import "./physics/solvers/solid-stress.js";
import "./physics/solvers/em-fdtd.js";
import "./physics/solvers/em-magnetostatic.js";
import "./physics/solvers/long-term-limit-states.js";
import "./safety-case/solvers.js";

export { listSolvers };

export function openDesign(ir) {
  const built = DesignGraph.fromIR(ir);
  if (!built.ok) return { ok: false, errors: built.errors, ...(built.warnings ? { warnings: built.warnings } : {}) };
  const engine = new DesignEngine(built.graph);
  engine.runAll();
  return { ok: true, session: new DesignSession(engine), ...(built.warnings ? { warnings: built.warnings } : {}) };
}

export class DesignSession {
  constructor(engine) {
    this.engine = engine;
    this.graph = engine.graph;
  }

  results() {
    return this.engine.results();
  }

  result(runId) {
    return this.engine.result(runId);
  }

  coverage() {
    return coverage(this.graph, this.engine.results());
  }

  /** Edit with explicit ops: [{ node, path, value }] (SI values). */
  edit(ops) {
    return this.engine.applyEdits(ops, { source: "ops" });
  }

  /** The same edit through the yielding recompute — for request-path callers
   * (the Workbench knob path), so a wide closure cannot freeze the event loop. */
  async editAsync(ops) {
    return this.engine.applyEditsAsync(ops, { source: "ops" });
  }

  /** Edit with a sentence. The parsed ops are returned with the report. */
  editText(text) {
    const p = parseEdit(text, this.graph);
    if (!p.ok) return { ok: false, error: p.error };
    const r = this.engine.applyEdits(p.ops, { source: "text", text });
    return r.ok ? { ...r, parsed: { ops: p.ops, notes: p.notes } } : r;
  }

  /**
   * Run every external kernel the solvers are waiting for (asynchronously, off the request path), then rerun those
   * solvers and their dependents; repeat until nothing is pending (a drawing waits for the body it projects).
   * Returns { rounds, kernels, rerun }.
   */
  async settle({ maxRounds = 6 } = {}) {
    let rounds = 0, kernels = 0;
    const rerun = new Set();
    while (hasPendingKernels() && rounds < maxRounds) {
      kernels += await settleKernels();
      rounds += 1;
      const waiting = this.engine.results().filter((e) => e?.status === "NOT_COMPUTED" && typeof e.reason === "string" && e.reason.startsWith(KERNEL_PENDING)).map((e) => e.runId);
      for (const id of this.engine.rerun(waiting)) rerun.add(id);
    }
    return { rounds, kernels, rerun: [...rerun], pending: hasPendingKernels() };
  }

  /** The Realization Package: { files: { path: text } }. */
  realizationPackage() {
    return buildRealizationPackage(this);
  }

  summary() {
    const env = this.results();
    const count = (s) => env.filter((e) => e?.status === s).length;
    return {
      design: this.graph.design,
      revision: this.graph.revision,
      runs: env.length,
      pass: count("PASS"), warn: count("WARN"), fail: count("FAIL"),
      notComputed: count("NOT_COMPUTED"), error: count("ERROR"),
    };
  }
}
