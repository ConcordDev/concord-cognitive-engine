#!/usr/bin/env python3
"""OpenCascade (OCC) kernel — engine id "occ".

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. This is the manifest/health face of the
same OpenCascade the CAD kernels drive directly (cad/conkay_body_occ.py
via cad/body-kernel.js, CONKAY_OCC_PYTHON / ~/.zuko/venvs/cad-occ):
those kernels keep their own command protocol; this one exists so the
engine fleet can report presence and health honestly, and so a plain
solid measurement can run through runEngine.

Bindings: OCP (cadquery-ocp, pinned in entries/opencascade.js) first,
pythonocc-core (OCC.Core) as the alternate install shape. Neither
importable is a provisioning defect: exit 3 naming it, never a result.

Ops:
  health — request {}
    -> {volume, expectedVolume, absError, converged}: a 10x20x30 mm
       box measured by BRepGProp volume properties vs the exact
       6000 mm^3 (band 1e-6 relative).
  measure-box — request {dx, dy, dz} (mm, positive)
    -> {volume, expectedVolume, absError, converged} for that box.
"""
import json
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


def load_occ():
    try:
        from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
        from OCP.BRepGProp import BRepGProp
        from OCP.GProp import GProp_GProps
        return BRepPrimAPI_MakeBox, BRepGProp, GProp_GProps, "OCP"
    except Exception as ocp_err:
        try:
            from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox
            from OCC.Core.BRepGProp import brepgprop
            from OCC.Core.GProp import GProp_GProps

            class _Adapter:
                @staticmethod
                def VolumeProperties_s(shape, props):
                    brepgprop.VolumeProperties(shape, props)

            return BRepPrimAPI_MakeBox, _Adapter, GProp_GProps, "OCC.Core"
        except Exception:
            fail(3, "OpenCascade bindings import failed (OCP: %s) - the occ "
                    "driver env is not provisioned" % ocp_err)


def measure_box(dx, dy, dz):
    make_box, brep_gprop, props_cls, _binding = load_occ()
    shape = make_box(float(dx), float(dy), float(dz)).Shape()
    props = props_cls()
    brep_gprop.VolumeProperties_s(shape, props)
    volume = float(props.Mass())
    expected = float(dx) * float(dy) * float(dz)
    return {"volume": volume, "expectedVolume": expected,
            "absError": abs(volume - expected),
            "converged": abs(volume - expected) <= 1e-6 * expected}


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op == "health":
        result = measure_box(10.0, 20.0, 30.0)
    elif op == "measure-box":
        dims = []
        for key in ("dx", "dy", "dz"):
            v = request.get(key)
            if not isinstance(v, (int, float)) or not v > 0:
                fail(2, "%s must be a positive number (mm), got %r" % (key, v))
            dims.append(v)
        result = measure_box(*dims)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
