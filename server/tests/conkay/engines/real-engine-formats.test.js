/**
 * What the real programs accept and print, for five engine kernels.
 *
 * Each stand-in below refuses exactly what the real program refused
 * and prints a copy of what it printed (OpenFOAM 2412, Code_Aster
 * 18.2.1, Elmer 9.0, EPA SWMM 5.2.4). Geant4's lines are copied from
 * the B1 example's source at 11.3 and 11.5. They stand in for the
 * file formats only: the physics is checked in the engines' own lanes.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KERNELS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "lib", "conkay", "engines", "kernels");
const ROOT = mkdtempSync(join(tmpdir(), "engine-formats-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));

let n = 0;
/** Runs a kernel with stand-in programs (Python bodies) first on PATH. */
function run(kernel, programs, { op = "health", request = {}, env = {}, setup } = {}) {
  const dir = join(ROOT, `run${n++}`);
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!/usr/bin/python3\nimport os, re, sys\n${body}`, { mode: 0o755 });
  }
  setup?.(dir);
  const r = spawnSync("/usr/bin/python3", [join(KERNELS, `kernel-${kernel}.py`)], {
    input: JSON.stringify({ op, request }),
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, CONKAY_ENGINE_SCRATCH: dir,
      ...(typeof env === "function" ? env(dir) : env) },
    encoding: "utf8", timeout: 60_000,
  });
  return { dir, status: r.status, stderr: r.stderr, out: r.status === 0 ? JSON.parse(r.stdout) : null };
}

// ── OpenFOAM ──────────────────────────────────────────────────────────

const ICOFOAM = `
print("| =========                 |")
print("|  \\\\\\\\    /   O peration     | OpenFOAM: The Open Source CFD Toolbox           |")
piso = re.search(r"PISO\\s*\\{(.*?)\\}", open("system/fvSolution").read(), re.S).group(1)
if "pRefCell" not in piso and "pRefPoint" not in piso:
    print("--> FOAM FATAL IO ERROR: (openfoam-2412)")
    print("Unable to set reference cell for field p")
    sys.exit(1)
c = open("system/controlDict").read()
get = lambda k: re.search(r"^" + k + r"\\s+([^;]+);", c, re.M).group(1)
end, dt, every = float(get("endTime")), float(get("deltaT")), float(get("writeInterval"))
if (every * dt if get("writeControl") == "timeStep" else every) <= end:
    os.makedirs("%g" % end)
`;
// Samples every saved time, 0 included, as postProcess does.
const POSTPROCESS = `
for t in [d for d in os.listdir(".") if re.fullmatch(r"[0-9.]+", d)]:
    os.makedirs("postProcessing/sample/" + t)
    with open("postProcessing/sample/%s/centreline_U.xy" % t, "w") as f:
        for y, u in [(0, 0), (0.1, -0.06), (0.1719, -0.10150), (0.3, -0.16), (0.4531, -0.20581), (0.6172, -0.13641), (0.75, 0.02), (0.8516, 0.23151), (0.95, 0.68), (1, 1)] + [(1, 1)] * 20:
            f.write("%g %g 0 0\\n" % (y, u if float(t) > 0 else (1 if y == 1 else 0)))
`;

test("openfoam: the closed cavity names a pressure reference and samples the finished flow", () => {
  const r = run("openfoam", { blockMesh: "", icoFoam: ICOFOAM, postProcess: POSTPROCESS });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.out.maxDeviation < 0.01, `read the final time, not the still start (${r.out.maxDeviation})`);
  assert.equal(r.out.converged, true);
});

test("openfoam: a failure says why, not the program's banner", () => {
  const r = run("openfoam", { blockMesh: "", postProcess: "", icoFoam: `
print("|  O peration     | OpenFOAM: The Open Source CFD Toolbox  |")
print("--> FOAM FATAL ERROR: (openfoam-2412)")
print("cannot find patch lid")
sys.exit(1)
` });
  assert.equal(r.status, 5);
  assert.match(r.stderr, /cannot find patch lid/);
});

// ── Code_Aster ────────────────────────────────────────────────────────

const RUN_ASTER = `
units, mail = {}, None
for line in open([a for a in sys.argv[1:] if not a.startswith("-")][0]):
    w = line.split()
    if not w: continue
    if w[0] == "P": continue
    if w[0] != "F" or len(w) != 5 or w[3] not in ("D", "R"):
        print("WARNING: unknown parameter: '%s'" % w[0]); sys.exit(1)
    units[int(w[4])] = w[2]
comm, mail = open(units[1]).read(), open(units[20]).read().split("\\n")
if "DDL_IMPOSED" in comm: print("<F> unknown keyword DDL_IMPOSED"); sys.exit(1)
blocks, cur = [], None
for l in mail:
    s = l.strip()
    if s == "FIN": break
    if s == "FINSF": cur = None; continue
    if cur is None: cur = [s]; blocks.append(cur)
    else: cur.append(s)
heads = [b[0] for b in blocks]
if heads[:3] != ["TITRE", "COOR_3D", "HEXA8"] or not all(re.fullmatch(r"GROUP_(MA|NO) NOM = \\w+", h) for h in heads[3:]):
    print("<F> bad mesh: %s" % heads); sys.exit(1)
groups = {b[0].split(" = ")[1]: " ".join(b[1:]).split() for b in blocks[3:]}
held = {"DX": set(), "DY": set(), "DZ": set()}
for g, rest in re.findall(r"_F\\(GROUP_NO='(\\w+)',\\s*(D[XYZ][^)]*)\\)", comm):
    for d in re.findall(r"D[XYZ]", rest): held[d] |= set(groups[g])
# A face held sideways cannot thin: the real answer is then 9.2035e-4.
dx = "9.20352882769916E-04" if len(held["DY"]) > 2 else "1.00000000000000E-03"
with open(units[21], "w") as f:
    f.write(" CHAMP AUX NOEUDS DE NOM SYMBOLIQUE  DEPL\\n NOEUD                 DX                    DY                    DZ\\n")
    for i in range(1, 9):
        f.write(" %-8d  %s  0.00000000000000E+00  0.00000000000000E+00\\n" % (i, dx if i > 4 else "0.00000000000000E+00"))
open(units[6], "w").write("ok")
`;

test("code-aster: mesh, export and commands are what 18.2 reads, and the bar is free to thin", () => {
  const r = run("code-aster", { run_aster: RUN_ASTER });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Math.abs(r.out.tipDisplacement - 1e-3) < 1e-9, `tip ${r.out.tipDisplacement} is PL/(EA)`);
  assert.equal(r.out.expectedDisplacement, 1e-3);
  assert.equal(r.out.converged, true);
});

// ── Elmer ─────────────────────────────────────────────────────────────

const ELMERGRID = `
assert sys.argv[1:3] == ["1", "2"]
os.makedirs(sys.argv[3]); open(sys.argv[3] + "/mesh.header", "w").write("1 1 1")
`;
const elmerSolver = (extra) => `
if not os.path.exists("coils/mesh.header"): print("ERROR:: LoadMesh: no mesh"); sys.exit(1)
print("ELMER SOLVER STARTED")
${extra}
`;
const NORMS = (verdict) => `
print("CompareToReferenceSolution: Solver 2 PASSED:  Norm = 1.33989643E-01  RefNorm = 1.33989643E-01")
print("CompareToReferenceSolution: Solver 3 ${verdict}:  Norm = 2.28759224E-01  RefNorm = 2.28759224E-01")
`;
const elmerCase = (sif = "") => ({
  env: (dir) => ({ CONKAY_ELMER_TESTS: join(dir, "tests") }),
  setup: (dir) => {
    const c = join(dir, "tests", "mgdyn_steady_coils");
    mkdirSync(c, { recursive: true });
    writeFileSync(join(c, "coils.grd"), "grid");
    writeFileSync(join(c, "case.sif"), `Header\n  Mesh DB "." "coils"\nEnd\nSolver 1\n  Procedure = "MagnetoDynamics" "WhitneyAVSolver"\nEnd\n${sif}`);
  },
});

test("elmer: runs the case Elmer ships, builds its mesh, and serves its checked norm", () => {
  const programs = { ElmerGrid: ELMERGRID, ElmerSolver: elmerSolver(NORMS("PASSED")) };
  const r = run("elmer", programs, elmerCase());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out, { case: "mgdyn_steady_coils", scalar: 0.228759224, converged: true });
  const bad = run("elmer", { ...programs, ElmerSolver: elmerSolver(NORMS("FAILED")) }, elmerCase());
  assert.equal(bad.out.converged, false, "a norm Elmer itself fails is not a pass");
});

test("elmer: reads the file SaveScalars was told to write, whatever its ending", () => {
  const sif = 'Solver 2\n  Procedure = "SaveData" "SaveScalars"\n  Filename = "coilSums.txt"\nEnd\n';
  const save = `
open("coilsums.txt", "w").write("   1.412828964956E+000   1.391364282499E+001\\n")
open("coilsums.txt.names", "w").write("Elmer version: 9.0\\n 1: res 99\\n")
open("other.dat", "w").write("7.0\\n")
${NORMS("PASSED")}`;
  const r = run("elmer", { ElmerGrid: ELMERGRID, ElmerSolver: elmerSolver(save) }, elmerCase(sif));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.scalar, 13.91364282499);
});

test("elmer: a run that saved and checked nothing is still refused", () => {
  const r = run("elmer", { ElmerGrid: ELMERGRID, ElmerSolver: elmerSolver("") }, elmerCase());
  assert.equal(r.status, 5);
});

// ── Geant4 ────────────────────────────────────────────────────────────

const b1 = (...lines) => run("geant4", { exampleB1: lines.map((l) => `print(${JSON.stringify(l)})`).join("\n") },
  { env: (dir) => ({ CONKAY_GEANT4_B1: join(dir, "bin", "exampleB1") }) });

test("geant4: reads the dose line of 11.5 and of 11.3, in any unit", () => {
  const cases = [
    [" Absorbed dose per run in scoring volume = edep/mass = 48.1235 picoGy; rms = 3.2 picoGy", 48.1235e-6],
    [" Absorbed dose per run in scoring volume = edep/mass = 2.5 nanoGy; rms = 1 picoGy", 2.5e-3],
    [" Absorbed dose per run in scoring volume = edep/mass = 1.5 milliGy; rms = 1 microGy", 1500],
    [" Absorbed dose per run in scoring volume = edep/mass = 2 Gy; rms = 1 microGy", 2e6],
    [" Cumulated dose per run, in scoring volume : 7.25 microGy rms = 0.5 microGy", 7.25],
  ];
  for (const [line, want] of cases) {
    const r = b1(line);
    assert.equal(r.status, 0, `${line}: ${r.stderr}`);
    assert.ok(Math.abs(r.out.doseMicroGy / want - 1) < 1e-9, `${line} → ${r.out.doseMicroGy}`);
  }
});

test("geant4: with several threads the whole run's dose is served, not one thread's", () => {
  const line = (v) => `Absorbed dose per run in scoring volume = edep/mass = ${v} picoGy; rms = 1 picoGy`;
  const r = b1(`G4WT0 >  ${line(10)}`, "--------------------End of Global Run-----------------------", ` ${line(40)}`);
  assert.ok(Math.abs(r.out.doseMicroGy - 40e-6) < 1e-12);
});

test("geant4: no dose line is still refused", () => {
  assert.equal(b1(" The run is 1000 gamma of 6 MeV").status, 5);
});

// ── SWMM ──────────────────────────────────────────────────────────────

const RUNSWMM = `
sec, rows = None, {}
for l in open(sys.argv[1]):
    l = l.split(";")[0].strip()
    if not l: continue
    if l[0] == "[": sec = l.strip("[]").upper(); continue
    rows.setdefault(sec, []).append(l.split())
sub = rows["SUBCATCHMENTS"][0]
if len(sub) > 9 or (len(sub) == 9 and sub[8] not in [r[0] for r in rows.get("SNOWPACKS", [])]):
    open(sys.argv[2], "w").write("  ERROR 209: undefined object %s at line 23 of [SUBCATCHMENT] section:\\n" % sub[-1]); sys.exit(1)
# A rain rate holds for the gage's interval from each row's time.
mm = sum(float(r[-1]) for r in rows["TIMESERIES"])
litres = "%.3f" % (float(sub[3]) * 10 * mm * 1.002 / 1000)
open(sys.argv[2], "w").write("""
  **************************        Volume        Volume
  Flow Routing Continuity        hectare-m      10^6 ltr
  **************************     ---------     ---------
  Wet Weather Inflow .......         0.025         %s
  External Inflow ..........         0.000         0.000
  External Outflow .........         0.025         %s
  Flooding Loss ............         0.000         0.000
""" % (litres, litres))
open(sys.argv[3], "w").write("out")
`;

test("swmm: one hour of 25 mm rain on a hectare gives 250 m3, from input 5.2.4 accepts", () => {
  const r = run("swmm", { runswmm: RUNSWMM });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.expectedVolumeM3, 250);
  assert.ok(Math.abs(r.out.outfallVolumeM3 - 250) < 5, `${r.out.outfallVolumeM3} m3, not two hours' worth`);
  assert.equal(r.out.converged, true);
  const inp = readFileSync(join(r.dir, "swmm-health", "health.inp"), "utf8");
  assert.equal([...inp.matchAll(/^TS1\s+\d\d:\d\d\s+25/gm)].length, 1, "it rains in one interval only");
});
