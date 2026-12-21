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
python3 -m venv /opt/concord-engines/calculix   # driver env (stdlib only)
# ccx 2.23: distro package (apt install calculix-ccx) or upstream build;
# put ccx on PATH, or set CONKAY_CCX_BIN to its path.
```

Verify: `--priority calculix --strict` (probes `ccx` on PATH).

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
