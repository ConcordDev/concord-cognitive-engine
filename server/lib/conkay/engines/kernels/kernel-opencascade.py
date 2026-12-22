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
  boolean — request {kind: union|cut|intersect, a: solid, b: solid}
    solid = {shape:"box", dx,dy,dz, at?:[x,y,z]}
          | {shape:"cylinder", radius, height, at?:[x,y,z], axis?:"x|y|z"}
    -> {volume, surfaceArea, bboxMm, expectedVolume|null, converged}
       expectedVolume is analytic for box-box; null otherwise (the
       measured volume stands on BRepGProp, labelled as measured).
  sweep — request {profile: [[x,y],...] (mm, simple polygon, z=0),
                    vector: [x,y,z] (mm, nonzero z)}
    -> prism sweep of the profile along the vector (BRepPrimAPI_MakePrism)
       {volume, surfaceArea, bboxMm, expectedVolume, converged}
       expected = profile area (shoelace) x |vector z|.
All dimensions bounded (0, 100000] mm; invalid input exits 2 naming it.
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


MAX_MM = 100000.0


def _num(v, name, positive=True):
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        fail(2, "%s must be a number (mm), got %r" % (name, v))
    v = float(v)
    if v != v or v in (float("inf"), float("-inf")):
        fail(2, "%s must be finite" % name)
    if positive and not (0 < v <= MAX_MM):
        fail(2, "%s must be in (0, %g] mm, got %r" % (name, MAX_MM, v))
    if not positive and abs(v) > MAX_MM:
        fail(2, "%s must be within +/-%g mm, got %r" % (name, MAX_MM, v))
    return v


def _vec3(v, name):
    if not isinstance(v, (list, tuple)) or len(v) != 3:
        fail(2, "%s must be [x, y, z] (mm)" % name)
    return [_num(c, "%s[%d]" % (name, i), positive=False) for i, c in enumerate(v)]


def _load_geom():
    try:
        from OCP.BRepPrimAPI import (BRepPrimAPI_MakeBox,
                                     BRepPrimAPI_MakeCylinder,
                                     BRepPrimAPI_MakePrism)
        from OCP.BRepAlgoAPI import (BRepAlgoAPI_Fuse, BRepAlgoAPI_Cut,
                                     BRepAlgoAPI_Common)
        from OCP.BRepBuilderAPI import (BRepBuilderAPI_MakeEdge,
                                        BRepBuilderAPI_MakeWire,
                                        BRepBuilderAPI_MakeFace)
        from OCP.gp import gp_Ax2, gp_Pnt, gp_Dir, gp_Vec
        from OCP.BRepGProp import BRepGProp
        from OCP.GProp import GProp_GProps
        from OCP.Bnd import Bnd_Box
        from OCP.BRepBndLib import BRepBndLib
        return locals()
    except Exception as e:
        fail(3, "OpenCascade geometry bindings import failed (%s) - "
                "the occ driver env is not provisioned" % e)


def _measure(g, shape):
    props = g["GProp_GProps"]()
    g["BRepGProp"].VolumeProperties_s(shape, props)
    volume = float(props.Mass())
    sprops = g["GProp_GProps"]()
    g["BRepGProp"].SurfaceProperties_s(shape, sprops)
    box = g["Bnd_Box"]()
    g["BRepBndLib"].Add_s(shape, box)
    lo, hi = box.CornerMin(), box.CornerMax()
    xmin, ymin, zmin = lo.X(), lo.Y(), lo.Z()
    xmax, ymax, zmax = hi.X(), hi.Y(), hi.Z()
    return {"volume": volume, "surfaceArea": float(sprops.Mass()),
            "bboxMm": {"min": [xmin, ymin, zmin], "max": [xmax, ymax, zmax],
                       "dx": xmax - xmin, "dy": ymax - ymin, "dz": zmax - zmin}}


def _solid(g, spec, name):
    if not isinstance(spec, dict):
        fail(2, "%s must be a solid object {shape: box|cylinder, ...}" % name)
    at = _vec3(spec.get("at", [0, 0, 0]), name + ".at")
    shape = spec.get("shape")
    if shape == "box":
        dx = _num(spec.get("dx"), name + ".dx")
        dy = _num(spec.get("dy"), name + ".dy")
        dz = _num(spec.get("dz"), name + ".dz")
        return g["BRepPrimAPI_MakeBox"](
            g["gp_Pnt"](*at), dx, dy, dz).Shape(), ("box", at, [dx, dy, dz])
    if shape == "cylinder":
        r = _num(spec.get("radius"), name + ".radius")
        h = _num(spec.get("height"), name + ".height")
        axis = spec.get("axis", "z")
        dirs = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}
        if axis not in dirs:
            fail(2, "%s.axis must be x, y or z" % name)
        ax = g["gp_Ax2"](g["gp_Pnt"](*at), g["gp_Dir"](*dirs[axis]))
        return g["BRepPrimAPI_MakeCylinder"](ax, r, h).Shape(), ("cylinder", at, [r, h])
    fail(2, "%s.shape must be box or cylinder, got %r" % (name, shape))


def _box_expected(kind, a, b):
    # Analytic box-box boolean volume; None when not both boxes.
    if a[0] != "box" or b[0] != "box":
        return None
    (ax, ay, az), (adx, ady, adz) = a[1], a[2]
    (bx, by, bz), (bdx, bdy, bdz) = b[1], b[2]
    ix = max(0.0, min(ax + adx, bx + bdx) - max(ax, bx))
    iy = max(0.0, min(ay + ady, by + bdy) - max(ay, by))
    iz = max(0.0, min(az + adz, bz + bdz) - max(az, bz))
    inter = ix * iy * iz
    va, vb = adx * ady * adz, bdx * bdy * bdz
    return {"union": va + vb - inter, "cut": va - inter,
            "intersect": inter}[kind]


def boolean_op(request):
    kind = request.get("kind")
    if kind not in ("union", "cut", "intersect"):
        fail(2, "kind must be union, cut or intersect, got %r" % (kind,))
    g = _load_geom()
    a_shape, a_desc = _solid(g, request.get("a"), "a")
    b_shape, b_desc = _solid(g, request.get("b"), "b")
    op_cls = {"union": g["BRepAlgoAPI_Fuse"], "cut": g["BRepAlgoAPI_Cut"],
              "intersect": g["BRepAlgoAPI_Common"]}[kind]
    result_shape = op_cls(a_shape, b_shape).Shape()
    out = _measure(g, result_shape)
    expected = _box_expected(kind, a_desc, b_desc)
    out["expectedVolume"] = expected
    out["absError"] = abs(out["volume"] - expected) if expected is not None else None
    out["converged"] = (expected is not None
                        and abs(out["volume"] - expected) <= 1e-6 * max(expected, 1.0))
    out["kind"] = kind
    return out


def sweep_op(request):
    profile = request.get("profile")
    if not isinstance(profile, list) or not (3 <= len(profile) <= 512):
        fail(2, "profile must be 3..512 [x, y] points (mm)")
    pts = []
    for i, pt in enumerate(profile):
        if not isinstance(pt, (list, tuple)) or len(pt) != 2:
            fail(2, "profile[%d] must be [x, y] (mm)" % i)
        pts.append((_num(pt[0], "profile[%d][0]" % i, positive=False),
                    _num(pt[1], "profile[%d][1]" % i, positive=False)))
    vector = _vec3(request.get("vector"), "vector")
    if vector[2] == 0:
        fail(2, "vector z must be nonzero (profile lies in z=0; a flat sweep has no volume)")
    # Shoelace area; degenerate profile refuses.
    area2 = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        area2 += x1 * y2 - x2 * y1
    area = abs(area2) / 2.0
    if not area > 0:
        fail(2, "profile polygon has zero area")
    g = _load_geom()
    wire = g["BRepBuilderAPI_MakeWire"]()
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        if (x1, y1) == (x2, y2):
            fail(2, "profile has a repeated consecutive point at %d" % i)
        wire.Add(g["BRepBuilderAPI_MakeEdge"](
            g["gp_Pnt"](x1, y1, 0), g["gp_Pnt"](x2, y2, 0)).Edge())
    face = g["BRepBuilderAPI_MakeFace"](wire.Wire()).Face()
    shape = g["BRepPrimAPI_MakePrism"](face, g["gp_Vec"](*vector)).Shape()
    out = _measure(g, shape)
    expected = area * abs(vector[2])
    out["profileAreaMm2"] = area
    out["expectedVolume"] = expected
    out["absError"] = abs(out["volume"] - expected)
    out["converged"] = abs(out["volume"] - expected) <= 1e-6 * max(expected, 1.0)
    return out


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
    elif op == "boolean":
        result = boolean_op(request)
    elif op == "sweep":
        result = sweep_op(request)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
