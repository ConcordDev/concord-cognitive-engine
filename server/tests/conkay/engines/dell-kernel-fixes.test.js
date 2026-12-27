/**
 * Dell kernel fixes (2026-12-26) — regression pins for the three
 * kernels corrected against the live Dell engines:
 * radiance (glow material arity), aermod (runstream/met format +
 * summary-table maximum, never the input echo), openradioss
 * (cycle-table energy balance, the shape the shipped engine
 * actually prints).
 *
 * These legs drive the kernels with fake engine binaries that
 * capture their inputs and emit recorded-shape outputs. They pin
 * the adapter contracts; they do NOT prove the real binaries —
 * live Dell/CI-lane health runs remain the value proof, and no
 * 81/81 claim is made from these mocks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const KERNELS = join(HERE, "..", "..", "..", "lib", "conkay", "engines", "kernels");

function fakeBin(dir, name, body) {
  const p = join(dir, name);
  writeFileSync(p, `#!/usr/bin/env python3\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
}

function runKernel(kernel, payload, env) {
  return spawnSync("/usr/bin/python3", [join(KERNELS, kernel)], {
    env: { ...process.env, ...env },
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 60_000,
  });
}

test("radiance: glow material carries its fourth argument (max radius)", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radiance-"));
  const capture = join(dir, "scene.rad");
  fakeBin(dir, "oconv", `
import shutil, sys
shutil.copy(sys.argv[1], ${JSON.stringify(capture)})
sys.stdout.buffer.write(b"octree")
`);
  fakeBin(dir, "rtrace", `print("1.0 1.0 1.0")`);
  const r = runKernel("kernel-radiance.py", { op: "health", request: {} },
    { PATH: `${dir}:/usr/bin:/bin` });
  assert.equal(r.status, 0, r.stderr);
  const scene = readFileSync(capture, "utf8");
  // Radiance glow takes 4 real arguments: r g b maxrad. The old
  // 3-argument line made oconv reject/misread the scene on the Dell.
  assert.match(scene, /void glow src\n0\n0\n4 1\.0 1\.0 1\.0 0\n/);
  const out = JSON.parse(r.stdout);
  assert.equal(out.converged, true);
  assert.equal(out.relError, 0);
});

const AERMOD_SUMMARY_OUT = `
 *** AERMOD - VERSION 26135 ***

   EMISSION RATE = 0.10000E+07  (input echo, not a concentration)

 *** THE SUMMARY OF HIGHEST 1-HR RESULTS ***
  ALL      HIGH   1ST HIGH VALUE IS       6.14953  ON 92050101: AT (  100.0,    0.0)
  ALL      HIGH   2ND HIGH VALUE IS       4.00000  ON 92050102: AT (  200.0,    0.0)
 *** RECEPTOR TYPES ***
 AERMOD Finishes Successfully
`;

const AERMOD_GRID_OUT = `
   EMISSION RATE = 0.10000E+07  (input echo, not a concentration)
 |   3.42869 (92050111)   1.25000 (92050112) |
 |   0.50000 (92050113)   2.75000 (92050114) |
 AERMOD Finishes Successfully
`;

function aermodRun(mode) {
  const dir = mkdtempSync(join(tmpdir(), "dell-aermod-"));
  const scratch = join(dir, "scratch");
  mkdirSync(scratch);
  fakeBin(dir, "aermod", `
import os, shutil
cap = os.environ["CAPTURE_DIR"]
for name in ("aermod.inp", "health.sfc", "health.pfl"):
    shutil.copy(name, os.path.join(cap, name))
out = ${JSON.stringify(AERMOD_SUMMARY_OUT)} if os.environ.get("FAKE_MODE") != "grid" else ${JSON.stringify(AERMOD_GRID_OUT)}
open("aermod.out", "w").write(out)
`);
  const r = runKernel("kernel-aermod.py", { op: "health", request: {} }, {
    PATH: `${dir}:/usr/bin:/bin`,
    CONKAY_ENGINE_SCRATCH: scratch,
    CAPTURE_DIR: dir,
    FAKE_MODE: mode,
  });
  return { r, dir };
}

test("aermod: maximum comes from the summary table, never the input echo", () => {
  const { r, dir } = aermodRun("summary");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  // The old whole-report scientific-notation scan reported the
  // emission factor 0.10000E+07 as 1000000 ug/m^3.
  assert.equal(out.maxConcUgM3, 6.14953);
  assert.equal(out.converged, true);

  const inp = readFileSync(join(dir, "aermod.inp"), "utf8");
  assert.match(inp, /CO POLLUTID {2}OTHER/);
  assert.match(inp, /RE GRIDPOLR {2}GRD1 STA/);
  assert.match(inp, /RE GRIDPOLR {2}GRD1 ORIG 0\.0 0\.0/);
  assert.match(inp, /ME SURFDATA {2}14737 1992/);
  assert.match(inp, /ME UAIRDATA {2}14735 1992/);
  assert.match(inp, /ME STARTEND {2}1992 5 1 1992 5 1/);
  assert.match(inp, /OU RECTABLE {2}1 FIRST/);
  assert.doesNotMatch(inp, /POLRGRID|FLAGPOLE|ALLAVE/);

  const sfc = readFileSync(join(dir, "health.sfc"), "utf8").trim().split("\n");
  assert.match(sfc[0], /UA_ID: 00014735 {2}SF_ID: 14737/);
  assert.equal(sfc.length, 25); // header + 24 hours
  assert.match(sfc[1], /^1992 {2}5 {2}1 122/);

  const pfl = readFileSync(join(dir, "health.pfl"), "utf8").trim().split("\n");
  assert.equal(pfl.length, 48); // 24 hours x (level + top-of-profile)
  assert.match(pfl[1], /500\.0 1 {3}180\.0/);
});

test("aermod: gridded receptor cells are the fallback maximum", () => {
  const { r } = aermodRun("grid");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.maxConcUgM3, 3.42869);
});

function radiossRun(engineOut, starterOut = "starter ok\n") {
  const dir = mkdtempSync(join(tmpdir(), "dell-radioss-"));
  const home = join(dir, "home");
  const qa = join(home, "qa");
  mkdirSync(join(home, "exec"), { recursive: true });
  mkdirSync(qa, { recursive: true });
  writeFileSync(join(qa, "bar_impact_0000.rad"), "deck\n");
  writeFileSync(join(qa, "bar_impact_0001.rad"), "deck\n");
  fakeBin(join(home, "exec"), "starter_linux64", `
open("bar_impact_0000.out", "w").write(${JSON.stringify(starterOut)})
`);
  fakeBin(join(home, "exec"), "engine_linux64", `
open("bar_impact_0001.out", "w").write(${JSON.stringify(engineOut)})
`);
  return runKernel("kernel-openradioss.py", { op: "health", request: {} }, {
    CONKAY_OPENRADIOSS_HOME: home,
    CONKAY_OPENRADIOSS_QA: qa,
  });
}

const CYCLE_TABLE = `
  CYCLE    TIME      TIME-STEP  ELEMENT          ERROR
  I-ENERGY    K-ENERGY T  K-ENERGY R  EXT-WORK
        0  0.0000E+00  0.1000E-05 SHELL    1   0.0%  0.0000E+00  0.0000E+00  0.0000E+00  0.0000E+00
    16550  0.1972E-01  0.1191E-05 SHELL   65  -0.0%  0.4852E-02  0.1206E-02  0.1147E-03  0.6174E-02
  NORMAL TERMINATION
`;

test("openradioss: cycle-table energy balance is read and converged", () => {
  const r = radiossRun(CYCLE_TABLE);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.energySource, "cycle-table");
  assert.equal(out.normalTermination, true);
  assert.equal(out.cycles, 16550);
  assert.ok(Math.abs(out.finalEnergy - 0.0061727) < 1e-9, out.finalEnergy);
  assert.equal(out.externalWork, 0.006174);
  assert.ok(out.relDrift <= 0.10, out.relDrift);
  assert.equal(out.converged, true);
});

test("openradioss: unbalanced cycle table is not converged", () => {
  const bad = CYCLE_TABLE.replace("0.6174E-02", "0.3000E-02");
  const r = radiossRun(bad);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.relDrift > 0.10, out.relDrift);
  assert.equal(out.converged, false);
});

test("openradioss: literal TOTAL ENERGY shape still works", () => {
  const r = radiossRun(
    "TOTAL ENERGY 10.5\nNORMAL TERMINATION\n",
    "TOTAL ENERGY 10.0\n");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.energySource, "total-energy");
  assert.equal(out.initialEnergy, 10.0);
  assert.equal(out.finalEnergy, 10.5);
  assert.equal(out.converged, true);
});

test("openradioss: garbled output is rejected, never guessed", () => {
  const r = radiossRun("no energy here\n");
  assert.equal(r.status, 5);
  assert.match(r.stderr, /no parseable energy/);
});

// --- Audit-1 hardening pins (adapter fixes beyond the Dell patch) ---

test("openradioss: engine writing nothing never borrows starter energy", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radioss-"));
  const home = join(dir, "home"); const qa = join(home, "qa");
  mkdirSync(join(home, "exec"), { recursive: true }); mkdirSync(qa, { recursive: true });
  writeFileSync(join(qa, "bar_impact_0000.rad"), "deck\n");
  writeFileSync(join(qa, "bar_impact_0001.rad"), "deck\n");
  // stale engine report from a previous good run
  writeFileSync(join(qa, "bar_impact_0002.out"), CYCLE_TABLE);
  fakeBin(join(home, "exec"), "starter_linux64",
    `open("bar_impact_0000.out","w").write("TOTAL ENERGY 10.0\\n")`);
  fakeBin(join(home, "exec"), "engine_linux64", `import sys; sys.exit(9)`);
  const r = runKernel("kernel-openradioss.py", { op: "health", request: {} },
    { CONKAY_OPENRADIOSS_HOME: home, CONKAY_OPENRADIOSS_QA: qa });
  assert.equal(r.status, 5, r.stdout + r.stderr);
});

test("openradioss: cycle table without NORMAL TERMINATION is not converged", () => {
  const r = radiossRun(CYCLE_TABLE.replace("NORMAL TERMINATION", "STOPPED EARLY"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).converged, false);
});

test("aermod: stale report beside a failed binary is not converged", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-aermod-"));
  const scratch = join(dir, "scratch");
  mkdirSync(join(scratch, "aermod-health"), { recursive: true });
  writeFileSync(join(scratch, "aermod-health", "aermod.out"), AERMOD_SUMMARY_OUT);
  fakeBin(dir, "aermod", `import sys; sys.exit(9)`);
  const r = runKernel("kernel-aermod.py", { op: "health", request: {} }, {
    PATH: `${dir}:/usr/bin:/bin`, CONKAY_ENGINE_SCRATCH: scratch, CAPTURE_DIR: dir,
  });
  assert.notEqual(r.status, 0);
});

test("aermod: D-exponent summary and bad reference env do not crash", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-aermod-"));
  const scratch = join(dir, "scratch"); mkdirSync(scratch);
  const out = AERMOD_SUMMARY_OUT.replace("6.14953", "0.614953D+01");
  fakeBin(dir, "aermod", `open("aermod.out","w").write(${JSON.stringify(out)})`);
  const env = { PATH: `${dir}:/usr/bin:/bin`, CONKAY_ENGINE_SCRATCH: scratch, CAPTURE_DIR: dir };
  const r = runKernel("kernel-aermod.py", { op: "health", request: {} }, env);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Math.abs(JSON.parse(r.stdout).maxConcUgM3 - 6.14953) < 1e-9);
  const bad = runKernel("kernel-aermod.py", { op: "health", request: {} },
    { ...env, CONKAY_AERMOD_REF_CONC: "garbage" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /CONKAY_AERMOD_REF_CONC/);
});

test("radiance: non-finite radiance is rejected, never emitted as NaN JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radiance-"));
  fakeBin(dir, "oconv", `import sys; sys.stdout.buffer.write(b"octree")`);
  fakeBin(dir, "rtrace", `print("nan nan nan")`);
  const r = runKernel("kernel-radiance.py", { op: "health", request: {} },
    { PATH: `${dir}:/usr/bin:/bin` });
  assert.equal(r.status, 6);
  assert.match(r.stderr, /non-finite/);
});

test("aermod: success banner with failed exit is not converged", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-aermod-"));
  const scratch = join(dir, "scratch"); mkdirSync(scratch);
  fakeBin(dir, "aermod",
    `open("aermod.out","w").write(${JSON.stringify(AERMOD_SUMMARY_OUT)}); import sys; sys.exit(9)`);
  const r = runKernel("kernel-aermod.py", { op: "health", request: {} }, {
    PATH: `${dir}:/usr/bin:/bin`, CONKAY_ENGINE_SCRATCH: scratch, CAPTURE_DIR: dir,
  });
  assert.equal(r.status, 6);
});

test("openradioss: balanced terminated table with failed exit is not converged", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radioss-"));
  const home = join(dir, "home"); const qa = join(home, "qa");
  mkdirSync(join(home, "exec"), { recursive: true }); mkdirSync(qa, { recursive: true });
  writeFileSync(join(qa, "bar_impact_0000.rad"), "deck\n");
  writeFileSync(join(qa, "bar_impact_0001.rad"), "deck\n");
  fakeBin(join(home, "exec"), "starter_linux64",
    `open("bar_impact_0000.out","w").write("starter ok\\n")`);
  fakeBin(join(home, "exec"), "engine_linux64",
    `open("bar_impact_0001.out","w").write(${JSON.stringify(CYCLE_TABLE)}); import sys; sys.exit(9)`);
  const r = runKernel("kernel-openradioss.py", { op: "health", request: {} },
    { CONKAY_OPENRADIOSS_HOME: home, CONKAY_OPENRADIOSS_QA: qa });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).converged, false);
});

test("openradioss: contradictory cycle table outranks literal TOTAL ENERGY", () => {
  const bad = CYCLE_TABLE.replace("0.6174E-02", "0.3000E-02");
  const r = radiossRun("TOTAL ENERGY 10.0\n" + bad, "TOTAL ENERGY 10.0\n");
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.energySource, "cycle-table");
  assert.equal(out.converged, false);
});

test("radiance: overflowing triplet never emits Infinity JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radiance-"));
  fakeBin(dir, "oconv", `import sys; sys.stdout.buffer.write(b"octree")`);
  fakeBin(dir, "rtrace", `print("1e308 1e308 1e308")`);
  const r = runKernel("kernel-radiance.py", { op: "health", request: {} },
    { PATH: `${dir}:/usr/bin:/bin` });
  assert.equal(r.status, 6);
  assert.match(r.stderr, /non-finite/);
});

test("radiance: relError overflow at envelope floor never emits Infinity JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "dell-radiance-"));
  fakeBin(dir, "oconv", `import sys; sys.stdout.buffer.write(b"octree")`);
  fakeBin(dir, "rtrace", `print("5.9e307 5.9e307 5.9e307")`);
  const r = runKernel("kernel-radiance.py",
    { op: "trace", request: { intensity: 0.1 } },
    { PATH: `${dir}:/usr/bin:/bin` });
  assert.equal(r.status, 6);
  assert.match(r.stderr, /non-finite/);
});
