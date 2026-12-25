/**
 * The ConKay kernels against the library versions people install today.
 *
 * CI has none of these libraries, so each kernel runs for real under python3
 * against a small stand-in that keeps the part of the current API the kernel
 * leans on, including what the library refuses.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KERNELS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..",
  "lib", "conkay", "engines", "kernels");

/** Run a kernel's health op with `files` as the only extra Python modules. */
function runKernel(id, files, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), `kernel-${id}-`));
  try {
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), body);
    }
    return spawnSync("python3", [join(KERNELS, `kernel-${id}.py`)], {
      env: { PATH: process.env.PATH, PYTHONPATH: dir, PYTHONDONTWRITEBYTECODE: "1", ...env },
      input: JSON.stringify({ op: "health", request: {} }),
      encoding: "utf8",
      timeout: 60_000,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The whole of stdout must be one JSON object: that is what the runner parses. */
function result(r) {
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// Just enough numpy for the kernels below.
const NUMPY = `
import math
pi = math.pi
cos, sin = math.cos, math.sin
class A(list):
    def __truediv__(self, o): return A(a / b for a, b in zip(self, o))
def array(x, dtype=None): return A(x)
asarray = array
`;

test("chrono: gravity is set through the current API and the period is a pendulum's", () => {
  const out = result(runKernel("chrono", {
    "pychrono.py": `
import math
class ChVector3d:
    def __init__(self, x=0, y=0, z=0): self.x, self.y, self.z = x, y, z
class ChQuaterniond:
    def __init__(self, *a): self.t = 0.0
    def SetFromAngleAxis(self, t, axis): self.t = t
    def Rotate(self, v):
        c, s = math.cos(self.t), math.sin(self.t)
        return ChVector3d(c * v.x - s * v.y, s * v.x + c * v.y, v.z)
class ChFramed:
    def __init__(self, *a): pass
class ChLinkLockRevolute:
    def Initialize(self, *a): pass
class ChBody:
    fixed = False
    def SetFixed(self, f): self.fixed = f
    def SetMass(self, m): self.m = m
    def SetInertiaXX(self, i): self.i = i.z
    def SetPos(self, p): self.p = p
    def GetPos(self): return self.p
    def SetRot(self, q): self.t, self.w = q.t, 0.0
    def TransformPointLocalToParent(self, v):
        q = ChQuaterniond(); q.t = self.t; r = q.Rotate(v)
        return ChVector3d(self.p.x + r.x, self.p.y + r.y, 0)
class ChSystemNSC:  # 9.0.1: no Set_G_acc
    def __init__(self): self.bodies = []
    def SetGravitationalAcceleration(self, g): self.g = -g.y
    def Add(self, b):
        if isinstance(b, ChBody) and not b.fixed:
            self.bodies.append(b)
    def DoStepDynamics(self, dt):  # a rigid body swinging about the origin
        for b in self.bodies:
            r = math.hypot(b.p.x, b.p.y)
            b.w -= dt * b.m * self.g * r * math.sin(b.t) / (b.i + b.m * r * r)
            b.t += dt * b.w
            b.p = ChVector3d(r * math.sin(b.t), -r * math.cos(b.t), 0)
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
  assert.ok(Math.abs(out.periodS - 2.011) < 0.01, `period ${out.periodS}`);
});

test("openmm: openmm.app is imported by name, and Topology comes from it", () => {
  const out = result(runKernel("openmm", {
    "openmm/__init__.py": `
import math
class Vec3(tuple):
    def __new__(cls, *a): return tuple.__new__(cls, a)
class System:
    def addParticle(self, m): self.m = m
    def addForce(self, f): self.k = f.k
class CustomExternalForce:
    def __init__(self, e): pass
    def addGlobalParameter(self, n, v): self.k = v
    def addParticle(self, i, p): pass
class VerletIntegrator:
    def __init__(self, dt): self.dt, self.t = dt, 0.0
    def step(self, n): self.t += n * self.dt
class Platform:
    @staticmethod
    def getPlatformByName(n): return n
`,
    "openmm/unit.py": "nanometer = 1.0\n",
    "openmm/app/__init__.py": `
import math
class Topology: pass
class Simulation:
    def __init__(self, top, system, integ, platform):
        assert isinstance(top, Topology)
        self.w, self.i, self.context = math.sqrt(system.k / system.m), integ, self
    def setPositions(self, p): self.x0 = p[0][0]
    def setVelocitiesToTemperature(self, t): pass
    def getState(self, getPositions): return self
    def getPositions(self, asNumpy): return [[self.x0 * math.cos(self.w * self.i.t), 0, 0]]
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

for (const pkg of ["orekit_jpype", "orekit"]) {
  test(`orekit: works from the ${pkg} package, starting Java before its helpers`, () => {
    const r = runKernel("orekit", {
      [`${pkg}/__init__.py`]: "started = False\ndef initVM():\n    global started\n    started = True\n",
      [`${pkg}/pyhelpers.py`]: `
import ${pkg}
if not ${pkg}.started:
    raise ImportError("the JVM is not running")
def setup_orekit_curdir(path):
    raise RuntimeError("stand-in: data folder opened")
`,
    }, { OREKIT_DATA: tmpdir() });
    assert.match(r.stderr, /stand-in: data folder opened/);
  });
}

for (const pkg of ["bempp_cl", "bempp"]) {
  test(`bempp-cl: works from the ${pkg} package and marks its callback`, () => {
    const r = runKernel("bempp-cl", {
      "numpy.py": NUMPY,
      [`${pkg}/__init__.py`]: "",
      [`${pkg}/api/__init__.py`]: `
class shapes:
    @staticmethod
    def sphere(r, h): return "grid"
def function_space(*a): return "space"
def complex_callable(f):
    f.bempp_type = "complex"
    return f
class GridFunction:
    def __init__(self, space, fun): fun.bempp_type
class linalg:
    @staticmethod
    def gmres(*a, **k): raise RuntimeError("stand-in: solver reached")
`,
      [`${pkg}/api/operators/__init__.py`]: "",
      [`${pkg}/api/operators/boundary/__init__.py`]: "",
      [`${pkg}/api/operators/boundary/helmholtz.py`]: "def single_layer(*a): return 'slp'\n",
      [`${pkg}/api/operators/potential/__init__.py`]: "",
      [`${pkg}/api/operators/potential/helmholtz.py`]: "def single_layer(*a): return 'pot'\n",
    });
    assert.match(r.stderr, /stand-in: solver reached/);
  });
}

test("meep: the 1-D run lies along z with Ex, and stdout carries only the result", () => {
  const out = result(runKernel("meep", {
    "numpy.py": NUMPY,
    "meep.py": `
import atexit, math
print("Using MPI version 4.1, 1 processes")
atexit.register(lambda: print("Elapsed run time = 0.2 s"))
inf = 1e20
X, Y, Z = "X", "Y", "Z"
Ex, Ey, Ez = "Ex", "Ey", "Ez"
class Vector3:
    def __init__(self, x=0, y=0, z=0): self.x, self.y, self.z = x, y, z
class Medium:
    def __init__(self, index): self.index = index
class Block:
    def __init__(self, size, center, material): self.size, self.material = size, material
def PML(t, direction): return direction
def GaussianSource(f, fwidth): return f
def FluxRegion(center): return center
def stop_when_fields_decayed(dt, c, pt, by): return c
class Source:
    def __init__(self, src, component, center): self.component, self.center = component, center
class Simulation:
    def __init__(self, cell_size, boundary_layers, geometry, sources, resolution, dimensions):
        assert dimensions == 1
        if cell_size.x or cell_size.y or not cell_size.z or boundary_layers != [Z]:
            raise ValueError("a 1-D cell runs along z")
        if any(s.component != Ex or s.center.x for s in sources):
            raise RuntimeError("meep: Ez is not a component of a 1-D grid")
        self.geometry = geometry
    def add_flux(self, fcen, df, n, region):
        assert region.z and not region.x
        self.freqs = [fcen - df / 2 + df * i / (n - 1) for i in range(n)]
        return self
    def run(self, until_after_sources):
        if until_after_sources != Ex:
            raise RuntimeError("meep: no such field in a 1-D grid")
        print("run 0 finished at t = 100.0")
    def reset_meep(self): pass
def get_flux_freqs(sim): return sim.freqs
def get_fluxes(sim):
    if not sim.geometry:
        return [1.0] * len(sim.freqs)
    n, d = sim.geometry[0].material.index, sim.geometry[0].size.z
    r = (n - 1) / (n + 1)  # the slab's exact transmission (Airy formula)
    F = 4 * r * r / (1 - r * r) ** 2
    return [1 / (1 + F * math.sin(2 * math.pi * f * n * d) ** 2) for f in sim.freqs]
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
  assert.ok(out.maxAbsDiff < 1e-9);
});
