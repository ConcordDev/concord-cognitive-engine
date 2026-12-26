// The OpenFOAM kernel loads OpenFOAM's own environment from the bashrc named
// by CONKAY_OPENFOAM_BASHRC. The engine runner passes the kernel only CONKAY_*
// variables and PATH, so OpenFOAM's WM_* / FOAM_* / library-path variables from
// the server's shell never reach it; sourcing the bashrc per tool is how a
// host that installed OpenFOAM (a Dell with the openfoam2406 package) runs it.
// These tests stand a fake OpenFOAM in a temp dir: each fake tool refuses to
// run unless the fake bashrc was sourced, so they prove the sourcing, not
// OpenFOAM's numbers (the real case runs on the host or in the CI lane).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KERNEL = join(dirname(fileURLToPath(import.meta.url)), "../../../lib/conkay/engines/kernels/kernel-openfoam.py");
// Ghia, Ghia & Shin (1982) Table 1 stations plus the walls: a profile the kernel reads back exactly.
const PROFILE = [[0, 0], [0.1, -0.06], [0.1719, -0.1015], [0.3, -0.16], [0.4531, -0.2109], [0.5, -0.19], [0.6172, -0.13641], [0.7, -0.05], [0.8516, 0.23151], [0.95, 0.6], [1, 1]];

function fakeOpenFoam({ withPostProcess = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "fake-openfoam-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const guard = '[ "$FAKE_FOAM_LOADED" = 1 ] || { echo "FOAM FATAL ERROR"; echo "environment not loaded"; exit 1; }\n';
  const tool = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${guard}${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool("blockMesh", "mkdir -p constant/polyMesh");
  tool("icoFoam", "mkdir -p 10");
  if (withPostProcess) {
    const rows = PROFILE.map(([y, u]) => `${y} ${u} 0 0`).join("\\n");
    tool("postProcess", `[ "$1 $2 $3" = "-func sample -latestTime" ] || exit 2\nmkdir -p postProcessing/sample/10\nprintf '${rows}\\n' > postProcessing/sample/10/centreline_U.xy`);
  }
  const bashrc = join(root, "bashrc");
  writeFileSync(bashrc, `export PATH="${bin}:$PATH"\nexport FAKE_FOAM_LOADED=1\n`);
  return { root, bashrc };
}

const run = (env) => spawnSync("/usr/bin/python3", [KERNEL], {
  input: JSON.stringify({ op: "health", request: {} }),
  env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8", timeout: 60_000,
});

test("with CONKAY_OPENFOAM_BASHRC the tools run inside OpenFOAM's environment and the profile is read back", (t) => {
  const f = fakeOpenFoam();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const scratch = mkdtempSync(join(tmpdir(), "of-scratch-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const r = run({ CONKAY_OPENFOAM_BASHRC: f.bashrc, CONKAY_ENGINE_SCRATCH: scratch });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.uY08516, 0.23151);
  assert.equal(out.uY01719, -0.1015);
  assert.equal(out.uLid, 1);
  assert.equal(out.maxDeviation, 0);
  assert.equal(out.converged, true);
});

test("without it, the same fake tools on PATH fail with OpenFOAM's own error: nothing is assumed loaded", (t) => {
  const f = fakeOpenFoam();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const r = run({ PATH: `${join(f.root, "bin")}:/usr/bin:/bin`, CONKAY_ENGINE_SCRATCH: f.root });
  assert.equal(r.status, 5);
  assert.match(r.stderr, /blockMesh failed: FOAM FATAL ERROR environment not loaded/);
});

test("a bashrc path that isn't a file is named, not guessed around", () => {
  const r = run({ CONKAY_OPENFOAM_BASHRC: "/nonexistent/etc/bashrc" });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /CONKAY_OPENFOAM_BASHRC is set but \/nonexistent\/etc\/bashrc is not a file/);
});

test("a tool the sourced environment still lacks is named", (t) => {
  const f = fakeOpenFoam({ withPostProcess: false });
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const r = run({ CONKAY_OPENFOAM_BASHRC: f.bashrc, CONKAY_ENGINE_SCRATCH: f.root });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /postProcess not found after sourcing/);
});
