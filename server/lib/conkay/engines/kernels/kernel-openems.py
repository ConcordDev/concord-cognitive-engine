#!/usr/bin/env python3
"""openEMS kernel — SXE-17.

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. GPL-3 code driven as a separate process
(the kernel imports the openEMS Python bindings inside its own
process only; nothing of openEMS is linked into the server).

Health case: a centre-fed half-wave dipole in free space at the
request frequency, simulated with a graded FDTD mesh (lambda/24
at the wire, geometric growth to the absorbing boundary). This is
a COMPLETION-class case with a finite-value check, named as such:
the kernel requires the run to finish and the lumped port to
yield a finite input impedance at the design frequency; no closed
form exists for a thick-wire FDTD dipole at this mesh, so the
stored-reference shape applies — when the lane has recorded
CONKAY_OPENEMS_REF_R / CONKAY_OPENEMS_REF_X from a verified run,
the kernel also enforces a 15% band around them, and only then
reports converged (True in band, False drifted). Completion and
convergence are different claims: without a recorded reference
the result is {completed: True, assessment: "completion_only"}
with converged OMITTED — a single mesh is not evidence of
convergence, but a finished finite run is not a non-converged
one either (the harness maps converged: false to NOT_COMPUTED,
which would make this completion case unpassable). A
half-recorded or malformed reference is a provisioning defect
(exit 6), never silently completion-only.

Ops:
  health / dipole-impedance — request {freqGHz} (default 1.0)
    -> {resistanceOhm, reactanceOhm, completed, assessment
        [, converged]}.

No openEMS bindings in the driver env is a provisioning defect:
exit 3.
"""
import json
import math
import os
import sys
import tempfile


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


def dipole_plan(freq_ghz, c0=299792458.0):
    """Pure geometry/excitation plan (unit-testable without openEMS).

    Defects this replaces: a uniform lambda/12 mesh whose cell was
    ~17x the wire diameter (sub-cell wire), SmoothMeshLines(0, 1.0)
    smoothing only one axis with a 1-metre cap (a no-op at these
    wavelengths), a Gaussian excitation centred at 0 Hz with
    cutoff f0/2 (weak spectral energy at the design frequency), an
    8-cell PML starting only lambda from the centre, and a
    converged flag that defaulted to True with no evidence.

    The plan: fine cell lambda/24 at the wire, wire radius half a
    fine cell (resolvable by the mesh), explicit graded lines
    (growth <= 1.35) out to a half-extent of 0.85 lambda so the
    12-cell PML sits in coarse, low-field space, port gap exactly
    one fine cell, excitation centred on f0.
    """
    f0 = freq_ghz * 1e9
    lam = c0 / f0
    res = lam / 24.0
    length = 0.48 * lam
    radius = res / 2.0
    half_extent = 0.85 * lam

    def graded_axis(special):
        pos = [0.0]
        step = res
        x = 0.0
        while x < half_extent:
            x = min(x + step, half_extent)
            pos.append(x)
            step = min(step * 1.35, lam / 8.0)
        for v in special:
            if 0 < v < half_extent and all(
                    abs(v - u) > res * 0.25 for u in pos):
                pos.append(v)
        pos = sorted(set(pos))
        return [-v for v in reversed(pos[1:])] + pos

    lines_xy = graded_axis([radius])
    lines_z = graded_axis([res / 2.0, length / 2.0])
    return {
        "f0": f0, "lam": lam, "res": res, "length": length,
        "radius": radius, "halfExtent": half_extent,
        "pmlCells": 12, "exciteCenterHz": f0,
        "exciteCutoffHz": f0 / 2.0,
        "lines": [lines_xy, lines_xy, lines_z],
        "portGap": res, "endCriteria": 1e-5, "nrTS": 60000,
    }


def assess_convergence(r_ohm, x_ohm, ref_r, ref_x):
    """True/False against a recorded reference band; None when no
    reference is recorded (convergence not assessed)."""
    if ref_r is None and ref_x is None:
        return None
    if ref_r is None or ref_x is None:
        raise ValueError("recorded openEMS reference is half-set: "
                         "CONKAY_OPENEMS_REF_R and "
                         "CONKAY_OPENEMS_REF_X must both be set")
    try:
        ref_r, ref_x = float(ref_r), float(ref_x)
    except (TypeError, ValueError):
        raise ValueError("recorded openEMS reference is not numeric")
    if not (math.isfinite(ref_r) and math.isfinite(ref_x)):
        raise ValueError("recorded openEMS reference is not finite")
    return (abs(r_ohm - ref_r) <= 0.15 * abs(ref_r)
            and abs(x_ohm - ref_x) <= 0.15 * max(1.0, abs(ref_x)))


def build_result(r_ohm, x_ohm, ref_r, ref_x):
    """Completion result; converged only when a reference assessed it."""
    converged = assess_convergence(r_ohm, x_ohm, ref_r, ref_x)
    result = {"resistanceOhm": r_ohm, "reactanceOhm": x_ohm,
              "completed": True,
              "assessment": ("completion_only" if converged is None
                             else "reference_band")}
    if converged is not None:
        result["converged"] = converged
    return result


def run_dipole(freq_ghz):
    try:
        import numpy as np
        from CSXCAD import ContinuousStructure
        from openEMS import openEMS
        from openEMS.physical_constants import C0
    except Exception as e:
        fail(3, "openEMS import failed (%s) - the openEMS driver "
                "env is not provisioned" % e)
    plan = dipole_plan(freq_ghz, C0)
    f0, res = plan["f0"], plan["res"]
    length, radius = plan["length"], plan["radius"]
    with tempfile.TemporaryDirectory(prefix="conkay-openems-") as td:
        fdtd = openEMS(NrTS=plan["nrTS"],
                       EndCriteria=plan["endCriteria"])
        fdtd.SetGaussExcite(plan["exciteCenterHz"],
                            plan["exciteCutoffHz"])
        fdtd.SetBoundaryCond(["PML_%d" % plan["pmlCells"]] * 6)
        csx = ContinuousStructure()
        fdtd.SetCSX(csx)
        mesh = csx.GetGrid()
        mesh.SetDeltaUnit(1.0)
        for axis in range(3):
            mesh.AddLines(axis, plan["lines"][axis])
        port = fdtd.AddLumpedPort(1, 50.0, [0, 0, -res / 2],
                                  [0, 0, res / 2], "z", 1.0,
                                  priority=10)
        metal = csx.AddMetal("dipole")
        metal.AddBox([-radius, -radius, -length / 2],
                     [radius, radius, -res / 2], priority=10)
        metal.AddBox([-radius, -radius, res / 2],
                     [radius, radius, length / 2], priority=10)
        fdtd.Run(td, cleanup=True)
        f = np.linspace(f0 * 0.8, f0 * 1.2, 81)
        port.CalcPort(td, f)
        uf = port.uf_tot
        inf = port.if_tot
        idx = int(np.argmin(np.abs(f - f0)))
        if inf[idx] == 0:
            fail(6, "openEMS port current vanished at the design "
                    "frequency - the run did not excite the dipole")
        z = uf[idx] / inf[idx]
        r_ohm, x_ohm = float(z.real), float(z.imag)
    if not (math.isfinite(r_ohm) and math.isfinite(x_ohm)):
        fail(6, "openEMS served a non-finite dipole impedance")
    try:
        return build_result(r_ohm, x_ohm,
                            os.environ.get("CONKAY_OPENEMS_REF_R"),
                            os.environ.get("CONKAY_OPENEMS_REF_X"))
    except ValueError as e:
        fail(6, str(e))


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op in ("health", "dipole-impedance"):
        freq = request.get("freqGHz", 1.0)
        if not isinstance(freq, (int, float)) or not (0.1 <= freq <= 10):
            fail(2, "freqGHz must be a number in [0.1, 10], "
                    "got %r" % (freq,))
        result = run_dipole(float(freq))
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
