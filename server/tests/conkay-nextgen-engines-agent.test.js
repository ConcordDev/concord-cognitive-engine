/**
 * Nextgen Lane D — occ + cantera manifest entries, provisioning check,
 * and the conkay_solver agent/headless tool.
 *
 * Honesty legs: presence is the manifest binary existing; a Python
 * without the library is unhealthy, never present-and-fine; absent
 * engines answer NOT_COMPUTED engine_unavailable:<id>. The occ value
 * leg runs wherever a Python with OCP is discoverable (manifest env
 * or the legacy cad-occ venv) and is skipped — named, not faked —
 * where none is. Cantera's absence leg runs wherever cantera is not
 * importable by the system python3.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  getEngine, listEngines, validateManifestEntry, runEngine,
  engineHealth, engineListReport, resolveEngineBinary,
} from "../lib/conkay/engines/index.js";
import {
  CONKAY_SOLVER_TOOL, CONKAY_AGENT_TOOLS, runAgentSolverTool, headless,
} from "../lib/conkay/nextgen/agent-tool.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const WT = join(HERE, "..", "..");
const ABSENT = { CONKAY_ENGINE_OCC_BIN: "/nonexistent/occ/bin/python",
  CONKAY_ENGINE_CANTERA_BIN: "/nonexistent/cantera/bin/python" };
const LEGACY_VENV = join(os.homedir(), ".zuko", "venvs", "cad-occ", "bin", "python");

function pythonHas(python, module) {
  if (!python || !existsSync(python)) return false;
  return spawnSync(python, ["-c", `import ${module}`], { timeout: 60_000 }).status === 0;
}
const occPython = [process.env.CONKAY_ENGINE_OCC_BIN, process.env.CONKAY_OCC_PYTHON, LEGACY_VENV]
  .find((p) => pythonHas(p, "OCP")) || null;
const systemPythonHasCantera = pythonHas("python3", "cantera");

test("manifest: every entry valid, occ + cantera registered (79 -> 81)", () => {
  const engines = listEngines();
  assert.equal(engines.length, 81);
  for (const e of engines) assert.deepEqual(validateManifestEntry(e), [], e.id);
  const occ = getEngine("occ");
  assert.ok(occ, "occ entry (id matches select.js tiers)");
  assert.equal(occ.version, "8.0.1.1.0");
  assert.equal(occ.linkMode, "process");
  const cantera = getEngine("cantera");
  assert.ok(cantera, "cantera entry");
  assert.equal(cantera.version, "3.2.0");
  assert.deepEqual(cantera.ops, ["health", "equilibrium", "ignition", "flame-speed"]);
});

test("occ/cantera in engine list with honest present flag", async () => {
  const report = engineListReport(ABSENT);
  assert.equal(report.total, 81);
  for (const id of ["occ", "cantera"]) {
    const row = report.engines.find((e) => e.id === id);
    assert.ok(row, `${id} row`);
    assert.equal(row.present, false, `${id} absent under a nonexistent binary`);
    assert.equal(row.engineDependent, true);
    assert.ok(row.kernelHash, `${id} kernel script hashed (exists)`);
    const r = await runEngine(id, "health", {}, { env: ABSENT, fresh: true });
    assert.equal(r.status, "NOT_COMPUTED");
    assert.equal(r.reason, `engine_unavailable:${id}`);
    assert.match(r.failures[0], /not provisioned/);
  }
  // present flag tracks resolveEngineBinary exactly, whatever the host has
  for (const e of listEngines()) {
    const row = report.engines.find((x) => x.id === e.id);
    assert.equal(row.present, resolveEngineBinary(e, ABSENT) != null, e.id);
  }
});

test("occ health passes through a real OCP python; measure-box exact", async (t) => {
  if (!occPython) return t.skip("no Python with OCP on this host — occ stays NOT_COMPUTED, not faked");
  const env = { CONKAY_ENGINE_OCC_BIN: occPython };
  const h = await engineHealth("occ", { env });
  assert.deepEqual({ present: h.present, healthy: h.healthy }, { present: true, healthy: true });
  const r = await runEngine("occ", "measure-box", { dx: 5, dy: 5, dz: 5 }, { env, fresh: true });
  assert.equal(r.status, "PASS", JSON.stringify(r));
  assert.ok(Math.abs(r.outputs.volume - 125) < 1e-9);
  assert.equal(r.outputs.converged, true);
});

test("cantera kernel honestly reports a missing library (exit 3)", async (t) => {
  if (systemPythonHasCantera) return t.skip("cantera importable by system python3 — absence leg not applicable");
  const kernel = join(WT, "server/lib/conkay/engines/kernels/kernel-cantera.py");
  const proc = spawnSync("python3", [kernel], { input: '{"op":"health","request":{}}', encoding: "utf8" });
  assert.equal(proc.status, 3);
  assert.match(proc.stderr, /cantera import failed/);
  assert.equal(proc.stdout.trim(), "", "no result printed for a missing library");
  // A driver python without cantera is present-but-unhealthy, never PASS.
  const h = await engineHealth("cantera", { env: { CONKAY_ENGINE_CANTERA_BIN: "python3" } });
  assert.equal(h.present, false, "bare 'python3' is not a manifest binary path");
  const py3 = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
  const h2 = await engineHealth("cantera", { env: { CONKAY_ENGINE_CANTERA_BIN: py3 } });
  assert.equal(h2.present, true);
  assert.equal(h2.healthy, false);
  assert.match(h2.reason, /engine_failed:cantera:cantera import failed/);
});

test("agent tool descriptor: conkay_solver with mode enum", () => {
  assert.equal(CONKAY_SOLVER_TOOL.name, "conkay_solver");
  assert.deepEqual(CONKAY_SOLVER_TOOL.inputSchema.properties.mode.enum,
    ["compose", "direct", "catalogue"]);
  assert.deepEqual(CONKAY_SOLVER_TOOL.inputSchema.required, ["mode"]);
  assert.equal(CONKAY_AGENT_TOOLS[0], CONKAY_SOLVER_TOOL);
});

test("agent tool catalogue: counts, chainable ports, engines, receipt", async () => {
  const r = await runAgentSolverTool({ mode: "catalogue" });
  assert.equal(r.ok, true);
  assert.ok(r.result.counts.total >= 168, JSON.stringify(r.result.counts));
  assert.ok(r.result.chainable.some((c) => c.id === "geometry.plate-mass"));
  assert.ok(r.result.direct.solvers.some((s) => s.id === "math.linsolve"));
  assert.equal(r.result.engines.total, 81);
  assert.ok(r.receipt.issuedAt && "signature" in r.receipt && r.receipt.paramsSha256);
  const full = await headless.catalogue({ full: true });
  assert.equal(full.result.solvers.length, full.result.counts.total);
});

test("agent tool compose: bracket chain passes with traced plugs", async () => {
  const r = await runAgentSolverTool({ mode: "compose", steps: [
    { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm", holes: 4, holeDiameter: "10 mm" } },
    { id: "cost", check: "cost.material", material: "steel-a36", inputs: { mass: { from: "plate.mass" } } },
  ] });
  assert.equal(r.ok, true, JSON.stringify(r.result));
  assert.equal(r.result.verdict, "PASS");
  assert.ok(r.result.trace.some((x) => x.startsWith("cost.mass ← plate.mass")));
  assert.equal(r.receipt.verdict, "PASS");
});

test("agent tool direct: math.linsolve exact; receipt attached", async () => {
  const r = await headless.direct({ solver: "math.linsolve", target: "solve",
    inputs: { A: [[2, 1], [1, 3]], b: [5, 5] } });
  assert.equal(r.ok, true, JSON.stringify(r.result));
  assert.equal(r.result.result.status, "PASS");
  assert.deepEqual(r.result.result.outputs.x, [2, 1]);
  assert.equal(r.receipt.mode, "direct");
});

test("agent tool refusals: unknown mode/solver, bare numbers, missing steps", async () => {
  const badMode = await runAgentSolverTool({ mode: "teleport" });
  assert.equal(badMode.ok, false);
  assert.equal(badMode.result.error, "mode_unknown");
  const noSteps = await runAgentSolverTool({ mode: "compose" });
  assert.equal(noSteps.ok, false);
  assert.equal(noSteps.result.error, "steps_required");
  const bare = await runAgentSolverTool({ mode: "compose", steps: [
    { id: "b", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: 5000, span: "100 mm", width: "100 mm", thickness: "6 mm" } }] });
  assert.equal(bare.ok, false);
  assert.match(bare.result.errors.join(" "), /bare number 5000.*no unit/);
  const unknownSolver = await runAgentSolverTool({ mode: "direct", solver: "nope", inputs: {} });
  assert.equal(unknownSolver.ok, false);
  assert.equal(unknownSolver.result.error, "solver_unknown");
  for (const r of [badMode, noSteps, bare, unknownSolver]) {
    assert.ok(r.receipt.issuedAt, "refusals carry receipts too");
  }
});

test("provisioning check script runs: priority rows, gmsh unmanifested, no faking", () => {
  const script = join(WT, "scripts/conkay-provision-engines.mjs");
  const proc = spawnSync("node",
    [script, "--json", "--priority", "occ,cantera,calculix,gmsh,prusaslicer"],
    { encoding: "utf8", timeout: 120_000 });
  assert.equal(proc.status, 0, proc.stderr);
  const report = JSON.parse(proc.stdout);
  assert.equal(report.total, 81);
  assert.equal(report.present + report.absent, 81);
  const byId = Object.fromEntries(report.priority.map((p) => [p.id, p]));
  for (const id of ["occ", "cantera", "calculix", "prusaslicer"]) {
    assert.equal(byId[id].manifested, true, id);
    assert.ok(byId[id].installHint.length > 20, `${id} hint`);
    // present only when the binary really resolves
    assert.equal(byId[id].present, resolveEngineBinary(getEngine(id), process.env) != null, id);
  }
  assert.equal(byId.gmsh.manifested, false);
  assert.match(byId.gmsh.installHint, /no manifest entry/);
  // strict mode exits 1 while any priority engine is missing/unhealthy,
  // 0 only when all priority engines are present and healthy
  const strict = spawnSync("node", [script, "--strict", "--priority", "occ,cantera,calculix,gmsh,prusaslicer"],
    { encoding: "utf8", timeout: 120_000 });
  const allOk = report.priority.every((p) => p.present && p.healthy !== false);
  assert.equal(strict.status, allOk ? 0 : 1);
});
