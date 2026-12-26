# ConKay engine provisioning — host steps

The manifest fleet (`server/lib/conkay/engines/`, 81 entries after
occ + cantera landed 2026-12-20; 79 before) declares every external
engine ConKay can drive. An engine is **present** on a host only when
its manifest binary exists: the `CONKAY_ENGINE_<ID>_BIN` env var if
set, else `/opt/concord-engines/<id>/bin/python` (the driver-env
Python). Absent engines are not an error state to paper over — their
solver tiers return `NOT_COMPUTED engine_unavailable:<id>` with the
manifest install hint, and that stays true until a host actually
provisions them.

## Check a host (installs nothing, fakes nothing)

```sh
node scripts/conkay-provision-engines.mjs
node scripts/conkay-provision-engines.mjs --priority occ,cantera,calculix,gmsh,prusaslicer
node scripts/conkay-provision-engines.mjs --json
node scripts/conkay-provision-engines.mjs --strict   # exit 1 if a priority engine is missing/unhealthy
```

The check lists present/missing per manifest entry and, for priority
engines, probes the reality behind the binary: the library import in
the driver Python (occ/cantera), `ccx` on PATH (calculix — its kernel
shells out to it), the PrusaSlicer CLI (prusaslicer, invoked
unmodified), and any legacy ConKay venv that already carries the
library. A driver Python without its library reads **PRESENT but
UNHEALTHY**, never present-and-fine.

State on the dev sandbox at writing (2026-12-20): **0/81
manifest-present**. OpenCascade is nonetheless installed there —
`cadquery-ocp 8.0.1.1.0` in `~/.zuko/venvs/cad-occ`, which the CAD
kernels already use via `CONKAY_OCC_PYTHON` — so occ provisioning on
that host is one env var (below), and its health op passes through
it (10×20×30 mm box volume, exact). Cantera is **not** installed
anywhere on that host (system Python and the cad-occ venv both fail
`import cantera`), despite `chem/cantera.js` describing it as
installed alongside OCP; chemistry tiers are honestly
`NOT_COMPUTED` there until step 2 below runs.

## Testing the solvers on your own machine (CalculiX, FEniCSx, OpenFOAM)

For a computer where the solvers are already installed system-wide (for
example the Dell, with apt's `calculix-ccx`, `fenicsx` and `openfoam2406`
packages), point ConKay at them with environment variables. Nothing is
installed and nothing is guessed:

```sh
# CalculiX: ccx on PATH; the kernel's health, tension and cantilever cases need only Python's standard library
export CONKAY_ENGINE_CALCULIX_BIN=$(command -v python3)
# FEniCSx: the python that can `import dolfinx`
export CONKAY_ENGINE_FENICSX_BIN=$(command -v python3)
# OpenFOAM: any python for the driver, plus OpenFOAM's own bashrc
export CONKAY_ENGINE_OPENFOAM_BIN=$(command -v python3)
export CONKAY_OPENFOAM_BASHRC=/usr/lib/openfoam/openfoam2406/etc/bashrc

node scripts/conkay-provision-engines.mjs --priority calculix,fenicsx,openfoam --health
```

`--health` runs each engine's health case through the same runner builds
use (CalculiX: a bar in tension against the exact answer; FEniCSx: Poisson on
the unit square against a manufactured solution; OpenFOAM: the Re=100 lid-driven cavity
against Ghia, Ghia & Shin 1982) and prints PASS, FAIL or NOT_COMPUTED
with the reason. The check also says when a solver is installed but not
loaded, and which variable to set.

Why `CONKAY_OPENFOAM_BASHRC`: the runner passes a solver only the
`CONKAY_*` variables and `PATH`, so OpenFOAM's own `WM_*`, `FOAM_*` and
library-path variables never reach it, even when the server was started
from a shell that sourced OpenFOAM. With the variable set, the kernel
sources that bashrc before each OpenFOAM tool.

To run the engine suites themselves with the same variables set:

```sh
cd server
node --test tests/conkay/engines/calculix.test.js tests/conkay/engines/fenicsx.test.js tests/conkay/engines/openfoam.test.js
```

Their real legs run only when the engine's variable is set; with it set,
a skipped or failed leg is a real result to look into.

## Engines a build can use

`calculix` (stress in the real solids), `pybamm` (`battery.pack`), `phreeqc`
(`chem.water`) and, through `engine.run`, any other installed engine's own
operations. On a compute machine:

```sh
for e in pybamm:pybamm phreeqc:phreeqpython rdkit:rdkit; do
  python3 -m venv /opt/concord-engines/${e%%:*}
  /opt/concord-engines/${e%%:*}/bin/pip install ${e##*:}
done
```

An engine that is missing is listed on the build under "Not checked".

## Priority engines

### 1. occ — OpenCascade (pin cadquery-ocp 8.0.1.1.0)

Already-installed shape (dev host): point the manifest at the
existing venv; no install, no copy.

```sh
export CONKAY_ENGINE_OCC_BIN="$HOME/.zuko/venvs/cad-occ/bin/python"
```

Fresh host: create the driver env at the default path.

```sh
python3 -m venv /opt/concord-engines/occ
/opt/concord-engines/occ/bin/pip install "cadquery-ocp==8.0.1.1.0"
```

Verify: `node scripts/conkay-provision-engines.mjs --priority occ --strict`
(exit 0), or `engineHealth("occ")` → `{present: true, healthy: true}`.
Note the CAD kernels resolve their own Python
(`CONKAY_OCC_PYTHON`, else the cad-occ venv) independently of this
entry; provisioning occ does not reroute them, it makes the five
`occ` solver tiers in `select.js` report manifested/available
truthfully.

### 2. cantera — Cantera (pin 3.2.0)

```sh
python3 -m venv /opt/concord-engines/cantera
/opt/concord-engines/cantera/bin/pip install "cantera==3.2.0"
```

Or install into an existing venv and set
`CONKAY_ENGINE_CANTERA_BIN=<that python>`. The chemistry solvers
resolve `CONKAY_CANTERA_PYTHON` / `CONKAY_OCC_PYTHON` / the cad-occ
venv separately (`chem/cantera.js`); to make both faces live on one
install, install cantera into the cad-occ venv and set both
`CONKAY_ENGINE_CANTERA_BIN` and (if not already resolving there)
`CONKAY_CANTERA_PYTHON` to its python. The engine kernel delegates
to the same validated `chem/cantera_kernel.py`, so health
(stoichiometric CH₄/air adiabatic flame temperature vs ~2226 K)
exercises the production chemistry path.

Verify: `--priority cantera --strict`, or `engineHealth("cantera")`.

### 3. calculix — CalculiX FEA (pin 2.23)

Needs both halves: the driver env **and** the `ccx` binary the kernel
shells out to (GPL-2, separate process only).

```sh
python3 -m venv /opt/concord-engines/calculix   # driver env
# whole assemblies as solids (op "assembly") also need these; the other ops are stdlib only
/opt/concord-engines/calculix/bin/pip install cadquery-ocp gmsh numpy
apt install libglu1-mesa libgl1                 # gmsh loads these on a headless box
# ccx 2.23: distro package (apt install calculix-ccx) or upstream build;
# put ccx on PATH, or set CONKAY_CCX_BIN to its path.
```

Verify: `--priority calculix --strict` (probes `ccx` on PATH), then
`node --test tests/conkay-machines.test.js tests/conkay-solid-assembly-live.test.js`
from `server/`: with the engine found, five whole machines are solved as solids.

Checked with ccx 2.21 (the Ubuntu package). ConKay always runs ccx on one
thread: 2.21 on several threads sometimes returned wrong stresses for a deck it
otherwise solved correctly. Every assembly solve must also balance work against
strain energy, or its result is refused.

### 4. gmsh — mesher (no manifest entry yet)

gmsh is named only in `select.js` FEA tier bases ("gmsh tet mesh +
CalculiX"); there is no manifest entry or kernel, so no solver may
claim a gmsh result. The provisioning check reports it as
UNMANIFESTED rather than inventing presence. Host prep when its
entry lands: `apt install gmsh`, or `pip install gmsh` into the
calculix/fenicsx driver env.

### 5. prusaslicer — PrusaSlicer (pin 2.9.0, AGPL, unmodified)

Install the stock PrusaSlicer 2.9.0 CLI (AppImage/distro package,
unmodified — the manifest validator enforces `unmodified: true` for
AGPL) so `prusa-slicer` is on PATH, plus the driver env:

```sh
python3 -m venv /opt/concord-engines/prusaslicer
```

Verify: `--priority prusaslicer --strict` (probes the CLI on PATH).

## The rest of the fleet

Every other entry follows the same shape: driver venv at
`/opt/concord-engines/<id>` with the pinned package, or
`CONKAY_ENGINE_<ID>_BIN` pointing at a Python that has it; per-engine
notes live in `docs/conkay/engines/<id>.md` and the manifest
`installHint` is surfaced verbatim in `engine_unavailable` results.
Provision in priority order, re-run the check after each, and never
mark an engine present by hand — presence is the binary existing,
health is its health op passing.

## Phase 3 (lane A: engines + CAM)

`server/lib/conkay/phase3/engines.js` is the probe-verified check for
the five priority engines — occ, calculix, cantera, gmsh, slicer
(PrusaSlicer manifest entry, CuraEngine alternate on PATH) — plus a
manifest-wide sweep. It detects via env vars
(`CONKAY_ENGINE_<ID>_BIN`, `CONKAY_OCC_PYTHON`, `CONKAY_CANTERA_PYTHON`,
`CONKAY_CCX_BIN`, `CONKAY_GMSH_BIN`, `CONKAY_SLICER_BIN`), the manifest
`defaultPath`, the legacy `~/.zuko/venvs/cad-occ` venv (occ/cantera),
and PATH, then runs a version probe with a timeout (Python
import+version for occ/cantera; `ccx -v`, `gmsh --version`,
`prusa-slicer --version` for tools). Status vocabulary:

- **present** — candidate found AND probe answered;
- **unverified** — candidate found but probe failed/timed out/not run
  (a driver Python without its library lands here, never present);
- **absent** — no candidate found.

Absent/unverified engines return the standing `NOT_COMPUTED
engine_unavailable:<id>` envelope with the provisioning plan
(`notComputedEnvelope`). Plans are documented commands only —
`autoInstall: false`, nothing is ever auto-installed, and no fake or
placeholder binary is created. gmsh stays UNMANIFESTED: even a found
gmsh binary authorizes no solver result until a manifest entry +
kernel land.

```sh
node scripts/conkay-provision-engines.mjs --phase3
node scripts/conkay-provision-engines.mjs --phase3 --priority occ,slicer --json
node scripts/conkay-provision-engines.mjs --phase3 --priority occ --strict
```

State on the dev sandbox at writing (2026-12-21, `--phase3` run):
**occ present** — verified through `~/.zuko/venvs/cad-occ/bin/python`,
`cadquery-ocp 8.0.1.1.0`, matching the manifest pin (the manifest
binary itself is still unset there; `CONKAY_ENGINE_OCC_BIN` pointing
at that python is the one-env-var provisioning above). **cantera
unverified** — the cad-occ venv Python exists but `import cantera`
fails there. **calculix, gmsh, slicer absent** (no `ccx`/`gmsh`/
`prusa-slicer` on PATH, no driver envs). Manifest sweep: 81 entries,
0 binary-present, 81 absent.

CAM (`server/lib/conkay/phase3/cam.js`) needs no engine binary and
claims none: STL parse (ASCII+binary, declared units required,
degenerate/truncated refusal), layer slicing with per-layer
contour area/perimeter and **screening G-code** (perimeter-only,
temperatures labelled defaults-to-confirm, moves bounded to the
stated build volume, oversize part refused — explicitly not
printer-certified and not a slicer result), and 2.5D CNC shelf
nesting with kerf/spacing/margin, utilization, overlap-free check,
and R12 DXF (SHEET/CUT/TEXT, the shop-output convention). Every
dimensional input is unit-explicit; bare numbers refuse. Pins:
`server/tests/conkay-phase3-engines-cam.test.js`.

## A whole compute machine in one go (Ubuntu)

```sh
sudo apt-get install -y git
git clone --depth 1 --filter=blob:none --sparse https://github.com/ConcordDev/concord-cognitive-engine
cd concord-cognitive-engine && git sparse-checkout set server/lib/conkay server/scripts
sudo bash server/scripts/conkay-engine-host-setup.sh
```

It installs CalculiX, PyBaMM, PHREEQC and RDKit, checks each on a known answer,
starts the engine host at boot as its own user, and prints the two settings for
the Concord server. Run it again after `git pull` to update.
