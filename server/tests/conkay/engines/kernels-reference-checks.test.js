/**
 * What the ConKay kernels check their answers against, and how they call the
 * libraries behind them.
 *
 * CI has none of these libraries, so each kernel runs for real under python3
 * against a small stand-in that behaves as the current release does: the same
 * units, sample delays and pixel sizes, and the same refusals.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KERNELS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..",
  "lib", "conkay", "engines", "kernels");

/** Run a kernel op with `files` as the only extra Python modules and tools. */
function runKernel(id, files, ask = { op: "health", request: {} }) {
  const dir = mkdtempSync(join(tmpdir(), `kernel-${id}-`));
  try {
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), body, { mode: 0o755 });
    }
    return spawnSync("python3", [join(KERNELS, `kernel-${id}.py`)], {
      env: {
        PATH: dir + delimiter + process.env.PATH, PYTHONPATH: dir,
        PYTHONDONTWRITEBYTECODE: "1", CONKAY_ENGINE_SCRATCH: dir,
      },
      input: JSON.stringify(ask),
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
import builtins, cmath, math
pi = math.pi
class A(list):
    size = property(len)
    def __sub__(self, o): return A(a - b for a, b in zip(self, o)) if isinstance(o, list) else A(a - o for a in self)
    def __abs__(self): return A(builtins.abs(a) for a in self)
    def __gt__(self, o): return A(a > o for a in self)
    def __getitem__(self, i): r = list.__getitem__(self, i); return A(r) if isinstance(i, slice) else r
    def mean(self): return sum(self) / len(self)
def array(x, dtype=None): return A(x) if isinstance(x, list) else x
asarray = array
abs, max = builtins.abs, builtins.max
def mean(x): return sum(x) / len(x)
def argmax(x): return list(x).index(builtins.max(x))
class fft:
    @staticmethod
    def rfft(x):
        n = len(x)
        return A(sum(v * cmath.exp(-2j * pi * k * i / n) for i, v in enumerate(x)) for k in range(n // 2 + 1))
    @staticmethod
    def rfftfreq(n, d): return [k / (n * d) for k in range(n // 2 + 1)]
`;

test("astropy: Earth's real distance on 2026-01-01 is accepted, a wrong one is not", () => {
  const files = (au) => ({
    "astropy/__init__.py": "",
    "astropy/time.py": "def Time(s, scale): return s\n",
    "astropy/coordinates.py": `
class solar_system_ephemeris:
    @staticmethod
    def set(name):
        if name != "builtin": raise OSError("not downloaded")
class Q:
    def __init__(self, km): self.km = km
    def to_value(self, unit): return self.km
class P:
    x, y, z = Q(${au} * 149597870.7), Q(0.0), Q(0.0)
def get_body_barycentric_posvel(body, t): return P, None
`,
  });
  assert.equal(result(runKernel("astropy", files(0.9784))).converged, true);
  assert.equal(result(runKernel("astropy", files(1.0244))).converged, true);
  assert.equal(result(runKernel("astropy", files(0.95))).converged, false);
  assert.equal(result(runKernel("astropy", files(1.05))).converged, false);
});

test("pyscf and psi4: the water energy they check against is the STO-3G one", () => {
  const energy = -74.96314677; // PySCF 2.15.1, RHF/STO-3G, the kernel's geometry
  const pyscf = result(runKernel("pyscf", {
    "pyscf/__init__.py": "",
    "pyscf/gto.py": "def M(atom, basis, verbose):\n    assert basis == 'sto-3g' and 'O' in atom\n",
    "pyscf/scf.py": `
class RHF:
    converged, e_tot = True, ${energy}
    def __init__(self, mol): pass
    def run(self): return self
`,
  }));
  assert.equal(pyscf.converged, true, JSON.stringify(pyscf));
  const psi4 = result(runKernel("psi4", {
    "psi4.py": `
class core:
    @staticmethod
    def be_quiet(): pass
def geometry(g): return g
def energy(method, molecule, return_wfn):
    assert method == "scf/sto-3g"
    return ${energy}, None
`,
  }));
  assert.equal(psi4.converged, true, JSON.stringify(psi4));
  assert.equal(psi4.expectedHartree, pyscf.expectedHartree);
});

test("pvlib: the clear-sky models get a Series, and Solis gets elevation", () => {
  const out = result(runKernel("pvlib", {
    "pandas.py": `
class Series:
    def __init__(self, v): self.v = v; self.iloc = [v]
    def __rsub__(self, o): return Series(o - self.v)
    def __float__(self): return float(self.v)
def Timestamp(s, tz): return s
`,
    "pvlib.py": `
import math
from pandas import Series
def like(x, v): return {"ghi": Series(v) if isinstance(x, Series) else v}
class solarposition:
    @staticmethod
    def get_solarposition(when, lat, lon): return {"apparent_zenith": Series(18.88)}
class atmosphere:
    get_relative_airmass = staticmethod(lambda z: z)
    get_absolute_airmass = staticmethod(lambda a: a)
class clearsky:
    @staticmethod
    def ineichen(zenith, am, tl, altitude): return like(zenith, 1047.4 * math.cos(math.radians(float(zenith))))
    @staticmethod
    def simplified_solis(elevation): return like(elevation, 1074.1 * math.sin(math.radians(float(elevation))))
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("pysam: every system-design field it sets exists", () => {
  const out = result(runKernel("pysam", {
    "PySAM/__init__.py": "",
    "PySAM/Pvwattsv8.py": `
FIELDS = {"system_capacity", "module_type", "array_type", "azimuth", "tilt", "losses", "dc_ac_ratio", "gcr", "inv_eff"}
class Model:
    class SolarResource:
        assign = staticmethod(lambda d: None)
    class SystemDesign:
        @staticmethod
        def assign(d):
            for k in d:
                if k not in FIELDS: raise AttributeError("SystemDesign attribute error '%s'" % k)
            Model.kw = d["system_capacity"]
    class Outputs: pass
    def execute(self, v): self.Outputs.ac = [0.0, 700.0 * self.kw]
def new(): return Model()
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("rayoptics: the lens is built through OpticalModel, without the desktop package", () => {
  const out = result(runKernel("rayoptics", {
    "rayoptics/__init__.py": "",
    "rayoptics/environment.py": "raise ImportError('no Qt here')\n",
    "rayoptics/elem/__init__.py": "",
    "rayoptics/elem/elements.py": "",
    "rayoptics/raytr/__init__.py": "",
    "rayoptics/raytr/opticalspec.py": "def WvlSpec(w, ref_wl): return w\ndef PupilSpec(osp, key, value): return value\n",
    "rayoptics/optical/__init__.py": "",
    "rayoptics/optical/opticalmodel.py": `
class Obj: pass
class Seq:
    def __init__(self): self.gaps, self.surfs = [Obj()], []
    def add_surface(self, data): self.surfs.append(data)
class OpticalModel:
    radius_mode = False
    def __init__(self): self.optical_spec, self.seq_model = Obj(), Seq()
    def __getitem__(self, k): return {"parax_data": self.data}
    def update_model(self):
        (a, t, n, v), (b, _) = self.seq_model.surfs
        c1, c2 = (1 / a, 1 / b) if self.radius_mode else (a, b)
        self.data = Obj(); self.data.fod = Obj()
        self.data.fod.efl = 1 / ((n - 1) * (c1 - c2 + (n - 1) * t * c1 * c2 / n))
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("hcipy: the propagator is given a focal-plane grid", () => {
  const r = runKernel("hcipy", {
    "numpy.py": NUMPY,
    "hcipy.py": `
class Grid:
    def scaled(self, s): return self
def make_pupil_grid(n, d): return Grid()
def make_focal_grid(q, num_airy, spatial_resolution):
    assert abs(spatial_resolution - 650e-9 * 50.0) < 1e-12
    return Grid()
def make_circular_aperture(d): return lambda grid: "aperture"
circular_aperture = make_circular_aperture
def Wavefront(a, w): return a
class FraunhoferPropagator:
    def __init__(self, input_grid, output_grid, focal_length=1):
        output_grid.scaled(focal_length)
        raise RuntimeError("stand-in: propagator accepted at f=%g" % focal_length)
`,
  });
  assert.match(r.stderr, /stand-in: propagator accepted at f=50/);
});

test("mpb: found inside meep, one polarisation, and stdout carries only the result", () => {
  const out = result(runKernel("mpb", {
    "numpy.py": NUMPY,
    "meep/__init__.py": `
import atexit
atexit.register(lambda: print("Elapsed run time = 0.02 s"))
inf = 1e20
def Vector3(*a): return a
def Lattice(size): return size
def Medium(epsilon): return epsilon
class Block:
    def __init__(self, size, center, material): self.size = size
`,
    "meep/mpb.py": `
class ModeSolver:
    def __init__(self, num_bands, k_points, geometry, geometry_lattice, resolution):
        self.flat = any(0 in b.size for b in geometry)
    def run(self):
        print("Solving for bands")
        self.all_freqs = [[0.15702, 0.15909 if self.flat else 0.15702, 0.2652, 0.27734]]
    def run_tm(self):
        self.run()
        self.all_freqs = [[0.15909, 0.27734] if self.flat else [0.15702, 0.2652]]
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("warpx: the inputs file is complete, the plasma moves, and the energy table is read", () => {
  const out = result(runKernel("warpx", {
    "numpy.py": NUMPY,
    "warpx.1d": `#!/usr/bin/env python3
import math, os, sys
p = dict((s.strip() for s in l.split("=", 1)) for l in open(sys.argv[1]) if "=" in l)
def need(k):
    if k not in p: sys.exit("ParmParse::getval(): %s not found in database" % k)
    return p[k]
need("amr.max_level"); need("amr.n_cell")
for s in ("electrons", "ions"):
    need(s + ".profile"); need(s + ".density")
moving = p["electrons.momentum_distribution_type"] == "parse_momentum_function" and "z" in need("electrons.momentum_function_uz(x,y,z)")
w = math.sqrt(float(p["electrons.density"]) * 1.602176634e-19 ** 2 / (8.8541878128e-12 * 9.1093837015e-31))
dt, sep, out = float(need("warpx.const_dt")), p.get("EF.separator", " "), p["EF.path"]
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, "EF." + p.get("EF.extension", "txt")), "w") as fh:
    fh.write("#[0]step()" + sep + "[1]time(s)" + sep + "[2]total_lev0(J)\\n")
    for i in range(0, int(p["max_step"]) + 1, int(p["EF.intervals"])):
        fh.write("%d%s%.14e%s%.14e\\n" % (i, sep, i * dt, sep, 200 * math.sin(w * i * dt) ** 2 if moving else 0.0))
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("pyroomacoustics: the arrival time allows for the delay filter's own length", () => {
  const out = result(runKernel("pyroomacoustics", {
    "numpy.py": NUMPY,
    "pyroomacoustics.py": `
import math
constants = {"frac_delay_length": 81}
def Material(a): return a
class ShoeBox:
    def __init__(self, dims, fs, materials, max_order): self.fs = fs
    def add_source(self, p): self.s = p
    def add_microphone(self, p): self.m = p
    def compute_rir(self):
        at = math.dist(self.s, self.m) / 343.0 * self.fs + 40
        sinc = lambda t: 1.0 if t == 0 else math.sin(math.pi * t) / (math.pi * t)
        self.rir = [[[sinc(i - at) if abs(i - at) <= 40 else 0.0 for i in range(400)]]]
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("poppy: the pixel size comes from the image, which is oversampled", () => {
  const out = result(runKernel("poppy", {
    "numpy.py": NUMPY,
    "poppy.py": `
class Image:  # a dark ring at 0.1636 arcsec
    shape = (1024, 1024)
    header = {"PIXELSCL": 0.01}
    def __init__(self): self.data = self
    def __getitem__(self, at): return [abs(i * 0.01 - 0.1636) for i in range(512)]
def CircularAperture(radius): return radius
class OpticalSystem:
    def add_pupil(self, p): pass
    def add_detector(self, pixelscale, fov_pixels): assert pixelscale == 0.02
    def calc_psf(self, wavelength): return [Image()]
`,
  }));
  assert.equal(out.converged, true, JSON.stringify(out));
});

test("climlab: temperatures are Celsius and area-weighted, and solarFactor reaches the sun", () => {
  const files = {
    "numpy.py": NUMPY,
    "climlab.py": `
class Sun: S0 = 1365.2
class State: Ts = None
class EBM:
    def __init__(self):
        self.param, self.subprocess, self.state = {"S0": 1365.2}, {"insolation": Sun()}, State()
    def step_forward(self):
        warm = 150.0 * (self.subprocess["insolation"].S0 / 1365.2 - 1)
        self.state.Ts = [-16.0 + warm, 24.4 + warm, -16.0 + warm]
def global_mean(ts): return 0.125 * ts[0] + 0.75 * ts[1] + 0.125 * ts[2]
`,
  };
  const now = result(runKernel("climlab", files));
  assert.equal(now.converged, true, JSON.stringify(now));
  assert.ok(Math.abs(now.globalMeanTsK - 287.45) < 0.01, `${now.globalMeanTsK}`);
  const brighter = result(runKernel("climlab", files, { op: "ebm", request: { solarFactor: 1.02 } }));
  assert.ok(Math.abs(brighter.globalMeanTsK - now.globalMeanTsK - 3) < 0.01);
});
