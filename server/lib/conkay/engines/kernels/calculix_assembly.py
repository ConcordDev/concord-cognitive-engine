"""A whole ConKay assembly as one welded solid on CalculiX (op "assembly" of kernel-calculix.py).

The frame check treats every part as a line. This one builds the parts as real OpenCascade solids, cuts them
into one conformal body where they meet (gmsh/OCC fragment), meshes 10-node tetrahedra and solves with ccx.
Each part keeps its own material. Everything arrives in the request (SI) so the same job runs on another machine.

request:
  parts:  [{ id, name, geometry, axis, rotation?, position, E, nu, size, thin }]   size = target element edge, thin = thinnest metal (m)
  joints: [{ id, at: [x,y,z], r, bound: bool }]       r = the joint's own size; bound = loaded or supported in some case
  cases:  [{ id, supports: [{ joint, fix: ["x",..,"rz"] }], loads: [{ joint, F, M }],
             spread: [{ part, a, b, F }] }]            spread = a member's distributed load, total F, between points a and b
  maxElements, timeoutS
result (SI): { cases: [{ id, joints: { id: [ux..rz] }, parts: { id: { away, peak } } }], elements, nodes, ... }

A bound joint moves as a small rigid block of radius r about its point (linear equations u = U + theta x d), so a
pinned, sliding or moment-carrying support means exactly what it means in the frame check. Stress inside a joint is
mesh-dependent (a sharp welded corner has no finite peak), so each part reports its peak away from joints
(beyond 1.25 r) and its overall peak separately.

ccx runs on one thread. On several, ccx 2.21 now and then returned a wrong answer for a deck it usually solved
correctly (measured 2026-12-22: 73.6 MPa on most runs, 7,900 to 18,700 MPa on others), and it was no faster. Stress is
recovered here from the displacements, and every solve must balance: the work the loads do has to equal the strain
energy in the metal, or the result is refused.
"""
import math
import os
import subprocess
import sys
import tempfile

ONE_THREAD = {k: "1" for k in ("OMP_NUM_THREADS", "CCX_NPROC_STIFFNESS", "CCX_NPROC_EQUATION_SOLVER", "CCX_NPROC_RESULTS", "OPENBLAS_NUM_THREADS")}

HERE = os.path.dirname(os.path.abspath(__file__))
DOFS = {"x": 0, "y": 1, "z": 2, "rx": 3, "ry": 4, "rz": 5}
TET10 = [0, 1, 2, 3, 4, 5, 6, 7, 9, 8]  # gmsh -> C3D10 node order
JOINT_ZONE = 1.25


class Refused(Exception):
    """The job cannot be computed as stated; the message says why."""


def dist(a, b):
    return math.sqrt(sum((a[i] - b[i]) ** 2 for i in range(3)))


# C3D10 edges in node order: mid-side node 4 + k lies between corners EDGES[k]
EDGES = [(0, 1), (1, 2), (0, 2), (0, 3), (1, 3), (2, 3)]
GAUSS_A, GAUSS_B = 0.5854101966249685, 0.1381966011250105


def recover(np, xyz, conn, u, E, nu):
    """Straight-sided 10-node tets: stress at the four corners (n x 4 x 6) and the strain energy."""
    p = xyz[conn[:, :4]]
    jac = np.stack([p[:, 1] - p[:, 0], p[:, 2] - p[:, 0], p[:, 3] - p[:, 0]], axis=1)
    vol = np.abs(np.linalg.det(jac)) / 6
    g = np.linalg.inv(jac)  # columns are the gradients of L1, L2, L3
    dL = np.stack([-g.sum(axis=2), g[:, :, 0], g[:, :, 1], g[:, :, 2]], axis=1)
    ue = u[conn]
    lam, mu = E * nu / ((1 + nu) * (1 - 2 * nu)), E / (2 * (1 + nu))

    def at(L):
        dN = np.empty((len(conn), 10, 3))
        for c in range(4):
            dN[:, c] = (4 * L[c] - 1) * dL[:, c]
        for k, (a, b) in enumerate(EDGES):
            dN[:, 4 + k] = 4 * (L[a] * dL[:, b] + L[b] * dL[:, a])
        grad = np.einsum("eni,enj->eij", ue, dN)
        eps = 0.5 * (grad + grad.transpose(0, 2, 1))
        sig = 2 * mu * eps
        tr = lam * np.trace(eps, axis1=1, axis2=2)
        for c in range(3):
            sig[:, c, c] += tr
        return eps, sig
    energy = 0.0
    for c in range(4):
        L = [GAUSS_B] * 4
        L[c] = GAUSS_A
        eps, sig = at(L)
        energy += float((0.5 * np.einsum("eij,eij->e", eps, sig) * vol / 4).sum())
    corners = np.stack([at([1.0 if k == c else 0.0 for k in range(4)])[1] for c in range(4)], axis=1)
    return corners, energy


def nodal_von_mises(np, corners, conn, n_nodes):
    """Corner stresses averaged at each node over this part's own elements, then von Mises (NaN where the part has no corner)."""
    ids = conn[:, :4].ravel()
    count = np.bincount(ids, minlength=n_nodes).astype(float)
    count[count == 0] = np.nan
    six = [np.bincount(ids, weights=corners[:, :, a, b].ravel(), minlength=n_nodes) / count
           for a, b in ((0, 0), (1, 1), (2, 2), (0, 1), (1, 2), (2, 0))]
    a, b, c, d, e, f = six
    return np.sqrt(0.5 * ((a - b) ** 2 + (b - c) ** 2 + (c - a) ** 2) + 3 * (d * d + e * e + f * f))


def read_frd(path):
    """The displacements of every step, in order."""
    steps, cur = [], None
    with open(path) as fh:
        for line in fh:
            if line.startswith(" -4"):
                cur = None
                if line[5:13].strip() == "DISP":
                    cur = {}
                    steps.append(cur)
            elif line.startswith(" -1") and cur is not None:
                body = line.rstrip("\n")
                cur[int(body[3:13])] = [float(body[13 + 12 * i:25 + 12 * i]) for i in range(3)]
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


def held_bodies(gmsh, vols, owner, names, supports):
    """Volumes join face to face; an edge or a point is a hinge, a gap is nothing at all. Bodies that do not touch
    (two shafts in one gearbox) are fine as long as each carries a support of its own."""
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
    for g in groups.values():
        if len(groups) > 1 and not g & supports:
            raise Refused("the parts do not join into one body: nothing holds %s, which is not in face contact with the rest"
                          % ", ".join(sorted(names[i] for i in g)))


# (2D algorithm, element size at a seam as a multiple of the thinnest metal). Where two tubes cross at a shallow
# angle one mesher fails and the next does not; each try takes about a second.
MESH_TRIES = [(5, 2.0), (6, 1.2), (1, 1.2), (5, 0.8), (1, 0.8)]


def mesh_solids(gmsh, vols, owner, parts, per_turn, cap):
    """Linear tets: each part at its own size, finer along the seams where parts meet."""
    opt, field = gmsh.option.setNumber, gmsh.model.mesh.field
    size = {p["id"]: p["size"] * 1000.0 for p in parts}
    thin = min(p["thin"] for p in parts) * 1000.0
    face_vols, seams = {}, set()
    for v in vols:
        for _d, f in gmsh.model.getBoundary([(3, v)], oriented=False):
            face_vols.setdefault(f, []).append(v)
    for f, vs in face_vols.items():
        if len(vs) > 1:
            seams.update(abs(t) for _d, t in gmsh.model.getBoundary([(2, f)], oriented=False))
    opt("Mesh.ElementOrder", 1)
    opt("Mesh.SecondOrderLinear", 1)
    opt("Mesh.MeshSizeFromPoints", 0)
    opt("Mesh.MeshSizeExtendFromBoundary", 0)
    opt("Mesh.MeshSizeFromCurvature", per_turn)  # enough facets that a tube's two walls never cross
    opt("Mesh.MeshSizeMax", max(size.values()))
    fields = []
    for v in vols:
        c = field.add("Constant")
        field.setNumbers(c, "VolumesList", [v])
        field.setNumber(c, "VIn", size[owner[v]])
        field.setNumber(c, "VOut", 1e6)
        fields.append(c)
    near = None
    if seams:
        d = field.add("Distance")
        field.setNumbers(d, "CurvesList", sorted(seams))
        field.setNumber(d, "Sampling", 200)
        near = field.add("Threshold")
        field.setNumber(near, "InField", d)
        field.setNumber(near, "SizeMax", max(size.values()))
        field.setNumber(near, "DistMin", 1.5 * thin)
        field.setNumber(near, "DistMax", 12 * thin)
        fields.append(near)
    least = field.add("Min")
    field.setNumbers(least, "FieldsList", fields)
    field.setAsBackgroundMesh(least)
    too_big = False
    for algorithm, seam in MESH_TRIES:
        gmsh.model.mesh.clear()
        opt("Mesh.Algorithm", algorithm)
        if near is not None:
            field.setNumber(near, "SizeMin", min(seam * thin, max(size.values())))
        try:
            gmsh.model.mesh.generate(2)
            if sum(len(e) for e in gmsh.model.mesh.getElements(2)[1]) > cap:
                too_big = True  # thin parts give about 1.5 tets per surface triangle
                continue
            gmsh.model.mesh.generate(3)
        except Exception:  # noqa: BLE001 - this mesher could not close the shape; the next may
            continue
        n = sum(len(e) for e in gmsh.model.mesh.getElements(3)[1])
        if 0 < n <= cap:
            return n
        too_big = too_big or n > cap
    if too_big:
        raise Refused("too fine a structure for the %d-element limit here (walls this thin over this size need more)" % cap)
    raise Refused("the joined shape could not be meshed: check how its parts meet")


def assembly(req, ccx):
    try:
        import gmsh
        import numpy as np
        import OCP  # noqa: F401
    except Exception as e:  # noqa: BLE001
        print("the calculix engine env needs cadquery-ocp, gmsh and numpy for whole assemblies: %s" % e, file=sys.stderr)
        sys.exit(3)
    parts, joints, cases = req["parts"], req["joints"], req["cases"]
    cap = int(req.get("maxElements", 80000))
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
        held_bodies(gmsh, vols, owner, names, set(req["supported"]))

        tets = mesh_solids(gmsh, vols, owner, parts, float(req.get("perTurn", 12)), cap)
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
            body = c["_nodal"] = []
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
                            body.append((n, i, sp["F"][i] * w / total))
                            lines.append("%d,%d,%.9e\n" % (n, i + 1, sp["F"][i] * w / total))
            lines.append("*NODE FILE\nU\n*NODE PRINT, NSET=MASTERS\nU\n*END STEP\n")
        with open(os.path.join(work, "job.inp"), "w") as fh:
            fh.writelines(lines)
    finally:
        gmsh.finalize()

    try:
        proc = subprocess.run([ccx, "-i", "job"], cwd=work, env={**os.environ, **ONE_THREAD}, capture_output=True, text=True,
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
    order = sorted(X)
    index = {n: i for i, n in enumerate(order)}
    xyz = np.array([X[n] for n in order])
    free = np.array([clear[n] for n in order])
    conn = {pid: np.array([[index[n] for n in nn] for _e, nn in es]) for pid, es in elems.items()}
    stiff = {p["id"]: (p["E"] / 1e6, p["nu"]) for p in parts}
    for c, st, ref in zip(cases, steps, dat):
        if any(n not in st for n in order):
            print("ccx left nodes without a displacement", file=sys.stderr)
            sys.exit(5)
        u = np.array([st[n] for n in order])
        if not np.isfinite(u).all():
            print("ccx returned no finite displacement", file=sys.stderr)
            sys.exit(5)
        stored, result = 0.0, {}
        for pid, cn in conn.items():
            corners, energy = recover(np, xyz, cn, u, *stiff[pid])
            stored += energy
            vm = nodal_von_mises(np, corners, cn, len(order))

            def top(values):
                if np.isnan(values).all():
                    return None
                k = int(np.nanargmax(values))
                return {"value": float(values[k]) * 1e6, "at": [float(v) / 1000.0 for v in xyz[k]]}
            result[pid] = {"away": top(np.where(free, vm, np.nan)), "peak": top(vm)}
        work = sum(f * st[n][i] for n, i, f in c["_nodal"])
        for ld in c["loads"]:
            j = J[ld["joint"]]
            work += sum(ld["F"][i] * ref[j["U"]][i] + 1000.0 * ld["M"][i] * ref[j["T"]][i] for i in range(3))
        balance = abs(0.5 * work - stored) / max(abs(0.5 * work), 1e-12)
        if balance > 0.01:
            raise Refused("the solve did not balance: the loads do %.4g mJ of work but the metal stores %.4g mJ" % (0.5 * work, stored))
        out.append({
            "id": c["id"], "maxDisplacement": float(np.linalg.norm(u, axis=1).max()) / 1000.0, "energyBalance": balance,
            "joints": {jid: [v / 1000.0 for v in ref[j["U"]]] + list(ref[j["T"]]) for jid, j in J.items() if j["bound"]},
            "parts": result,
        })
    return {"cases": out, "elements": tets, "nodes": len(X), "elementType": "C3D10", "ccxVersion": ccx_version(ccx), "converged": True}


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
