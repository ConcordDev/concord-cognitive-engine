"""A whole ConKay assembly as one welded solid on CalculiX (op "assembly" of kernel-calculix.py).

The frame check treats every part as a line. This one builds the parts as real OpenCascade solids, cuts them
into one conformal body where they meet (gmsh/OCC fragment), meshes 10-node tetrahedra and solves with ccx.
Each part keeps its own material. Everything arrives in the request (SI) so the same job runs on another machine.

request:
  parts:  [{ id, name, geometry, axis, rotation?, position, E, nu, size }]   size = target element edge (m)
  joints: [{ id, at: [x,y,z], r, bound: bool }]       r = the joint's own size; bound = loaded or supported in some case
  cases:  [{ id, supports: [{ joint, fix: ["x",..,"rz"] }], loads: [{ joint, F, M }],
             spread: [{ part, a, b, F }] }]            spread = a member's distributed load, total F, between points a and b
  maxElements, timeoutS
result (SI): { cases: [{ id, joints: { id: [ux..rz] }, parts: { id: { away, peak } } }], elements, nodes, ... }

A bound joint moves as a small rigid block of radius r about its point (linear equations u = U + theta x d), so a
pinned, sliding or moment-carrying support means exactly what it means in the frame check. Stress inside a joint is
mesh-dependent (a sharp welded corner has no finite peak), so each part reports its peak away from joints
(beyond 1.25 r) and its overall peak separately.
"""
import math
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
DOFS = {"x": 0, "y": 1, "z": 2, "rx": 3, "ry": 4, "rz": 5}
TET10 = [0, 1, 2, 3, 4, 5, 6, 7, 9, 8]  # gmsh -> C3D10 node order
JOINT_ZONE = 1.25


class Refused(Exception):
    """The job cannot be computed as stated; the message says why."""


def dist(a, b):
    return math.sqrt(sum((a[i] - b[i]) ** 2 for i in range(3)))


def von_mises(s):
    a, b, c, d, e, f = s[:6]
    return math.sqrt(0.5 * ((a - b) ** 2 + (b - c) ** 2 + (c - a) ** 2) + 3 * (d * d + e * e + f * f))


def read_frd(path):
    """Displacement and stress blocks of every step, in order."""
    steps, cur = [], None
    with open(path) as fh:
        for line in fh:
            if line.startswith(" -4"):
                name = line[5:13].strip()
                cur = None
                if name == "DISP":
                    steps.append({"DISP": {}, "STRESS": {}})
                if name in ("DISP", "STRESS") and steps:
                    cur = steps[-1][name]
            elif line.startswith(" -1") and cur is not None:
                body = line.rstrip("\n")
                cur[int(body[3:13])] = [float(body[13 + 12 * i:25 + 12 * i]) for i in range((len(body) - 13) // 12)]
            elif line.startswith(" -3"):
                cur = None
    return steps


def solids_to_brep(parts, path):
    sys.path.insert(0, os.path.join(HERE, "..", "..", "geometry"))
    import conkay_solids_occ as solids
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
    from OCP.BRepTools import BRepTools
    from OCP.TopoDS import TopoDS_Compound
    from OCP.gp import gp_Pnt, gp_Trsf
    comp, bb = TopoDS_Compound(), BRep_Builder()
    bb.MakeCompound(comp)
    mm = gp_Trsf()
    mm.SetScale(gp_Pnt(0, 0, 0), 1000.0)
    for p in parts:
        try:
            shape = solids.build(p)
        except Exception as e:  # noqa: BLE001 - named for the caller
            raise Refused("%s could not be built as a solid: %s" % (p["name"], e))
        bb.Add(comp, BRepBuilderAPI_Transform(shape, mm, True).Shape())
    if not BRepTools.Write_s(comp, path):
        raise Refused("the solids could not be written")


def one_body(gmsh, vols, owner, names):
    """Volumes must join face to face; an edge or a point is a hinge, a gap is nothing at all."""
    face_vols = {}
    for v in vols:
        for _d, f in gmsh.model.getBoundary([(3, v)], oriented=False):
            face_vols.setdefault(f, []).append(v)
    root = {v: v for v in vols}

    def find(v):
        while root[v] != v:
            v = root[v]
        return v
    for vs in face_vols.values():
        for v in vs[1:]:
            root[find(v)] = find(vs[0])
    groups = {}
    for v in vols:
        groups.setdefault(find(v), set()).add(owner[v])
    if len(groups) > 1:
        small = min(groups.values(), key=len)
        raise Refused("the parts do not join into one body: %s is not in face contact with the rest"
                      % ", ".join(sorted(names[i] for i in small)))


def assembly(req, ccx):
    try:
        import gmsh
        import OCP  # noqa: F401
    except Exception as e:  # noqa: BLE001
        print("the calculix engine env needs cadquery-ocp and gmsh for whole assemblies: %s" % e, file=sys.stderr)
        sys.exit(3)
    parts, joints, cases = req["parts"], req["joints"], req["cases"]
    cap = int(req.get("maxElements", 40000))
    names = {p["id"]: p["name"] for p in parts}
    work = os.environ.get("CONKAY_ENGINE_SCRATCH") or tempfile.mkdtemp(prefix="conkay-asm-")
    brep = os.path.join(work, "assembly.brep")
    solids_to_brep(parts, brep)
    gmsh.initialize(["-noenv"])
    try:
        opt = gmsh.option.setNumber
        opt("General.Terminal", 0)
        opt("General.NumThreads", 1)
        gmsh.model.add("assembly")
        dim_tags = [t for t in gmsh.model.occ.importShapes(brep) if t[0] == 3]
        if len(dim_tags) != len(parts):
            raise Refused("expected %d solids, the kernel read %d" % (len(parts), len(dim_tags)))
        owner = {}
        if len(parts) > 1:
            _out, mapping = gmsh.model.occ.fragment(dim_tags[:1], dim_tags[1:])
        else:
            mapping = [dim_tags]
        gmsh.model.occ.synchronize()
        for p, pieces in zip(parts, mapping):
            for d, t in pieces:
                if d == 3:
                    owner.setdefault(t, p["id"])  # where two parts overlap, the first one's metal counts, once
        vols = [t for _d, t in gmsh.model.getEntities(3)]
        one_body(gmsh, vols, owner, names)

        size = {p["id"]: p["size"] * 1000.0 for p in parts}
        opt("Mesh.MeshSizeExtendFromBoundary", 1)
        opt("Mesh.MeshSizeFromCurvature", 8)
        opt("Mesh.ElementOrder", 1)
        opt("Mesh.SecondOrderLinear", 1)
        scale, tets, tried = 1.0, None, []
        for _attempt in range(3):
            gmsh.model.mesh.clear()
            pts = {}
            for v in vols:
                for _d, t in gmsh.model.getBoundary([(3, v)], recursive=True):
                    pts[t] = min(pts.get(t, 1e9), size[owner[v]] * scale)
            for t, s in pts.items():
                gmsh.model.mesh.setSize([(0, t)], s)
            opt("Mesh.MeshSizeMax", max(size.values()) * scale)
            opt("Mesh.MeshSizeMin", min(size.values()) * scale * 0.2)
            gmsh.model.mesh.generate(2)
            tris = sum(len(e) for e in gmsh.model.mesh.getElements(2)[1])
            if tris > 1.5 * cap:  # thin parts give about 1.5 tets per surface triangle: do not mesh what cannot be solved
                tried.append(tris)
                scale *= max(1.2, math.sqrt(tris / cap))
                continue
            gmsh.model.mesh.generate(3)
            n = sum(len(e) for e in gmsh.model.mesh.getElements(3)[1])
            tried.append(n)
            if n <= cap:
                tets = n
                break
            scale *= max(1.2, (n / cap) ** 0.5)
        if not tets or scale > 2.0:
            raise Refused("too fine a structure for the %d-element limit here (walls this thin over this size need more)" % cap)
        gmsh.model.mesh.setOrder(2)
        ntags, xyz, _ = gmsh.model.mesh.getNodes()
        X = {int(t): (xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]) for i, t in enumerate(ntags)}
        elems = {p["id"]: [] for p in parts}
        for v in vols:
            for et, tg, nn in zip(*gmsh.model.mesh.getElements(3, v)):
                if et != 11:
                    raise Refused("unexpected element type %d" % et)
                for k, e in enumerate(tg):
                    g = nn[10 * k:10 * k + 10]
                    elems[owner[v]].append((int(e), [int(g[j]) for j in TET10]))
        used = {n for es in elems.values() for _e, nn in es for n in nn}
        X = {n: p for n, p in X.items() if n in used}

        # bound joints: the nodes inside each follow one reference point
        J = {j["id"]: {"at": [c * 1000.0 for c in j["at"]], "r": j["r"] * 1000.0, "bound": j["bound"]} for j in joints}
        nxt = max(X) + 1
        taken = {}
        eqs = []
        for jid, j in J.items():
            if not j["bound"]:
                continue
            ids = [n for n, p in X.items() if dist(p, j["at"]) <= j["r"]]
            if len(ids) < 4:
                raise Refused("joint %s does not lie in the parts it joins" % jid)
            for n in ids:
                if n in taken:
                    raise Refused("joints %s and %s are too close together for this model" % (taken[n], jid))
                taken[n] = jid
            j["U"], j["T"] = nxt, nxt + 1
            nxt += 2
            for n in ids:
                d = [X[n][i] - j["at"][i] for i in range(3)]
                # u = U + theta x d
                rows = [[(j["U"], 1, 1.0), (j["T"], 2, d[2]), (j["T"], 3, -d[1])],
                        [(j["U"], 2, 1.0), (j["T"], 3, d[0]), (j["T"], 1, -d[2])],
                        [(j["U"], 3, 1.0), (j["T"], 1, d[1]), (j["T"], 2, -d[0])]]
                for i, terms in enumerate(rows):
                    terms = [t for t in terms if abs(t[2]) > 1e-9]
                    row = ["%d,%d,1." % (n, i + 1)] + ["%d,%d,%.9e" % (a, b, -c) for a, b, c in terms]
                    eqs.append("*EQUATION\n%d\n%s\n" % (len(row), ",".join(row)))
        lines = ["*NODE, NSET=NALL\n"]
        for n in sorted(X):
            lines.append("%d,%.9e,%.9e,%.9e\n" % ((n,) + tuple(X[n])))
        for j in J.values():
            if j["bound"]:
                for n in (j["U"], j["T"]):
                    lines.append("%d,%.9e,%.9e,%.9e\n" % ((n,) + tuple(j["at"])))
        masters = [n for j in J.values() if j["bound"] for n in (j["U"], j["T"])]
        for k, p in enumerate(parts):
            if not elems[p["id"]]:
                raise Refused("%s has no volume of its own after joining" % p["name"])
            lines.append("*ELEMENT, TYPE=C3D10, ELSET=P%d\n" % k)
            for e, nn in elems[p["id"]]:
                lines.append("%d,%s,\n%s\n" % (e, ",".join(map(str, nn[:8])), ",".join(map(str, nn[8:]))))
            lines.append("*MATERIAL, NAME=M%d\n*ELASTIC\n%.9e,%.6f\n*SOLID SECTION, ELSET=P%d, MATERIAL=M%d\n"
                         % (k, p["E"] / 1e6, p["nu"], k, k))
        lines.append("*NSET, NSET=MASTERS\n" + "".join("%d,\n" % n for n in masters))
        lines += eqs
        for c in cases:
            lines.append("*STEP\n*STATIC\n*BOUNDARY, OP=NEW\n")
            for s in c["supports"]:
                j = J[s["joint"]]
                for f in s["fix"]:
                    d = DOFS[f]
                    lines.append("%d,%d,%d,0.\n" % (j["U"] if d < 3 else j["T"], d % 3 + 1, d % 3 + 1))
            lines.append("*CLOAD, OP=NEW\n")
            for ld in c["loads"]:
                j = J[ld["joint"]]
                for i in range(3):
                    if ld["F"][i]:
                        lines.append("%d,%d,%.9e\n" % (j["U"], i + 1, ld["F"][i]))
                    if ld["M"][i]:
                        lines.append("%d,%d,%.9e\n" % (j["T"], i + 1, ld["M"][i] * 1000.0))
            for sp in c.get("spread") or []:
                a, b = [v * 1000.0 for v in sp["a"]], [v * 1000.0 for v in sp["b"]]
                L2 = sum((b[i] - a[i]) ** 2 for i in range(3))
                nodal, total = {}, 0.0
                for _e, nn in elems[sp["part"]]:
                    q = [X[n] for n in nn[:4]]
                    m = [sum(v[i] for v in q) / 4 for i in range(3)]
                    s = sum((m[i] - a[i]) * (b[i] - a[i]) for i in range(3)) / L2
                    if not 0 <= s <= 1:
                        continue
                    u, v, w = [[q[k][i] - q[0][i] for i in range(3)] for k in (1, 2, 3)]
                    vol = abs(u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6
                    total += vol
                    for k, n in enumerate(nn):  # consistent loads of a uniform body force on a 10-node tet
                        nodal[n] = nodal.get(n, 0.0) + vol * (-0.05 if k < 4 else 0.2)
                if not total:
                    raise Refused("a distributed load lies on no part of %s" % names[sp["part"]])
                for n, w in nodal.items():
                    for i in range(3):
                        if sp["F"][i]:
                            lines.append("%d,%d,%.9e\n" % (n, i + 1, sp["F"][i] * w / total))
            lines.append("*NODE FILE\nU\n*EL FILE\nS\n*NODE PRINT, NSET=MASTERS\nU\n*END STEP\n")
        with open(os.path.join(work, "job.inp"), "w") as fh:
            fh.writelines(lines)
    finally:
        gmsh.finalize()

    try:
        proc = subprocess.run([ccx, "-i", "job"], cwd=work, capture_output=True, text=True,
                              timeout=float(req.get("timeoutS", 240)))
    except subprocess.TimeoutExpired:
        raise Refused("CalculiX did not finish in %s s" % req.get("timeoutS", 240))
    log = (proc.stdout or "") + (proc.stderr or "")
    frd = os.path.join(work, "job.frd")
    if proc.returncode or "*ERROR" in log or not os.path.exists(frd):
        bad = [l.strip() for l in log.splitlines() if "ERROR" in l] or [l.strip() for l in log.splitlines() if l.strip()][-2:]
        print("ccx failed: %s" % " | ".join(bad[:3]), file=sys.stderr)
        sys.exit(5)
    steps = read_frd(frd)
    dat = masters_by_step(os.path.join(work, "job.dat"))
    if len(steps) != len(cases) or len(dat) != len(cases):
        print("ccx wrote %d of %d load cases" % (len(steps), len(cases)), file=sys.stderr)
        sys.exit(5)
    out = []
    zones = [(j["at"], JOINT_ZONE * j["r"]) for j in J.values()]
    clear = {n: all(dist(p, a) > r for a, r in zones) for n, p in X.items()}
    part_nodes = {pid: {n for _e, nn in es for n in nn} for pid, es in elems.items()}
    for c, st, ref in zip(cases, steps, dat):
        vm = {n: von_mises(s) for n, s in st["STRESS"].items()}

        def top(ids):
            ids = [n for n in ids if n in vm]
            if not ids:
                return None
            n = max(ids, key=vm.get)
            return {"value": vm[n] * 1e6, "at": [v / 1000.0 for v in X[n]]}
        moved = max((math.sqrt(sum(v * v for v in st["DISP"][n][:3])) for n in X if n in st["DISP"]), default=float("nan"))
        if not math.isfinite(moved):
            print("ccx returned no finite displacement", file=sys.stderr)
            sys.exit(5)
        out.append({
            "id": c["id"], "maxDisplacement": moved / 1000.0,
            "joints": {jid: [v / 1000.0 for v in ref[j["U"]]] + list(ref[j["T"]]) for jid, j in J.items() if j["bound"]},
            "parts": {pid: {"away": top([n for n in ids if clear[n]]), "peak": top(ids)} for pid, ids in part_nodes.items()},
        })
    return {"cases": out, "elements": tets, "nodes": len(X), "elementType": "C3D10", "meshScale": scale, "ccxVersion": ccx_version(ccx), "converged": True}


def ccx_version(ccx):
    try:
        out = subprocess.run([ccx, "-v"], capture_output=True, text=True, timeout=10).stdout
        return out.split("Version")[-1].split()[0]
    except Exception:  # noqa: BLE001 - only a label
        return ""


def masters_by_step(path):
    steps = []
    with open(path) as fh:
        for line in fh:
            if "displacements" in line:
                steps.append({})
                continue
            f = line.split()
            if steps and len(f) == 4:
                steps[-1][int(f[0])] = [float(v) for v in f[1:]]
    return steps
