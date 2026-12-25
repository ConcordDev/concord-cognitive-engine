#!/usr/bin/env python3
"""ConKay engine kernel: rayoptics (SXE-33).

Thin adapter over the rayoptics sequential ray-trace library
(BSD-3). The kernel builds a symmetric biconvex singlet through
rayoptics' paraxial model and serves its effective focal length;
acceptance is the thick-lens lensmaker equation computed
in-kernel from the same curvatures, thickness, and refractive
index (the index value 1.5168 is the N-BK7 d-line index as
tabulated by refractiveindex.info, the plan's data source for
this row).

Protocol: one JSON object on stdin {"op": ..., "request": {...}},
one JSON object on stdout. Exit codes: 2 = the request itself is
out of envelope (the wrapper never sees those; validation here is
defence in depth), 3 = provisioning defect (engine absent or
unusable on this host), 6 = the engine ran but failed.
"""
import json
import math
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


def lensmaker_mm(n, radius_mm, thickness_mm):
    """Thick-lens lensmaker power for a symmetric biconvex lens
    with R1 = +R, R2 = -R: Phi = (n-1)[1/R1 - 1/R2 +
    (n-1)d / (n R1 R2)], focal length 1/Phi in mm."""
    r1 = radius_mm
    r2 = -radius_mm
    power = (n - 1.0) * (1.0 / r1 - 1.0 / r2
                         + (n - 1.0) * thickness_mm / (n * r1 * r2))
    return 1.0 / power


def rayoptics_efl_mm(n, radius_mm, thickness_mm):
    """Build the singlet in rayoptics and read the paraxial EFL."""
    # rayoptics 0.9.3 imports itself in a circle: asked for first, opticalmodel
    # fails half-loaded. Loading elem.elements before it breaks the circle.
    import rayoptics.elem.elements  # noqa: F401
    from rayoptics.optical.opticalmodel import OpticalModel
    from rayoptics.raytr.opticalspec import PupilSpec, WvlSpec

    opm = OpticalModel()
    osp = opm.optical_spec
    osp.spectral_region = WvlSpec([(587.5618, 1.0)], ref_wl=0)  # the d line
    osp.pupil = PupilSpec(osp, key=["object", "epd"], value=radius_mm / 20.0)
    sm = opm.seq_model
    opm.radius_mode = True  # surfaces are given as radii, not curvatures
    sm.gaps[0].thi = 1.0e10
    # Object and image surfaces are there already; add the lens between them.
    # The last number is the Abbe number, which one wavelength never uses.
    sm.add_surface([radius_mm, thickness_mm, n, 64.17])
    sm.add_surface([-radius_mm, radius_mm])
    opm.update_model()
    parax = opm["analysis_results"]["parax_data"]
    if parax is None:
        fail(6, "rayoptics paraxial model exposed no focal length")
    return abs(float(parax.fod.efl))


def focal_length(request):
    n = float(request.get("indexN", 1.5168))
    radius = float(request.get("radiusMm", 100.0))
    thickness = 5.0
    if not (1.4 <= n <= 2.0):
        fail(2, "indexN out of envelope [1.4, 2.0]")
    if not (20.0 <= radius <= 500.0):
        fail(2, "radiusMm out of envelope [20, 500]")
    try:
        efl = rayoptics_efl_mm(n, radius, thickness)
    except ImportError as exc:
        fail(3, "rayoptics import failed: %s" % exc)
    except SystemExit:
        raise
    except Exception as exc:  # engine ran but failed
        fail(6, "rayoptics build failed: %s" % exc)
    expected = lensmaker_mm(n, radius, thickness)
    rel = abs(efl - expected) / expected
    return {
        "focalLengthMm": efl,
        "expectedFocalLengthMm": expected,
        "relError": rel,
        "converged": bool(rel <= 0.01),
    }


def main():
    try:
        spec = json.load(sys.stdin)
    except Exception:
        fail(2, "unparsable request")
    op = spec.get("op")
    request = spec.get("request") or {}
    if op == "health":
        result = focal_length({})
    elif op == "focal-length":
        result = focal_length(request)
    else:
        fail(2, "unknown op: %s" % op)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
