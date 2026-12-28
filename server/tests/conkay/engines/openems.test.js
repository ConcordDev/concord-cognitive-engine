/**
 * SXE-17 — openEMS entry + kernel suite (built under SXE-54).
 *
 * Locally provable legs: registration + report shape, the
 * engine_unavailable absence, schema refusal before spawn,
 * unknown-op refusal, and the kernel's provisioning-defect
 * shape (engine absent on this machine: the kernel must exit
 * naming it, never print a result). The value legs run in the
 * CI lane (conkay-engine-openems.yml, manual dispatch per F8),
 * which fails if this suite skips there.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  getEngine, validateManifestEntry, runEngine, engineListReport,
} from "../../../lib/conkay/engines/index.js";
import { validateAgainstSpec } from "../../../lib/conkay/engines/run-engine.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const KERNEL = join(HERE, "..", "..", "..", "lib", "conkay", "engines", "kernels", "kernel-openems.py");
const ABSENT = { CONKAY_ENGINE_OPENEMS_BIN: "/nonexistent/openems/bin/python" };

test("openems entry is registered, valid, and reported engine-dependent", () => {
  const entry = getEngine("openems");
  assert.ok(entry, "openems entry registered");
  assert.equal(entry.version, "0.0.35");
  assert.equal(entry.licence, "GPL-3.0-only");
  assert.equal(entry.linkMode, "process");
  assert.deepEqual(validateManifestEntry(entry), []);
  const row = engineListReport(ABSENT).engines.find((e) => e.id === "openems");
  assert.ok(row, "report carries the openems row");
  assert.equal(row.engineDependent, true);
  assert.equal(row.present, false);
});

test("absent env answers NOT_COMPUTED engine_unavailable:openems", async () => {
  const r = await runEngine("openems", "health", {}, { env: ABSENT, fresh: true });
  assert.equal(r.status, "NOT_COMPUTED");
  assert.equal(r.reason, "engine_unavailable:openems");
  assert.equal(r.provenance.version, "0.0.35");
});

test("malformed request is refused before spawn; unknown op is refused", async () => {
  const bad = await runEngine("openems", "dipole-impedance", { freqGHz: "high" }, { env: ABSENT, fresh: true });
  assert.equal(bad.status, "FAIL");
  assert.equal(bad.reason, "engine_request_invalid:openems");
  const noOp = await runEngine("openems", "solve-everything", {}, { env: ABSENT, fresh: true });
  assert.equal(noOp.status, "FAIL");
  assert.equal(noOp.reason, "engine_unknown_op:openems:solve-everything");
});

test("kernel: unprovisioned engine is named, never fabricated around", () => {
  const r = spawnSync("/usr/bin/python3", [KERNEL], {
    env: { ...process.env, PATH: "/nonexistent-bin" },
    input: JSON.stringify({ op: "health", request: {} }),
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /openEMS import failed/);
});

test("real lane: openEMS health (CI lane only)", async (t) => {
  if (!process.env.CONKAY_ENGINE_OPENEMS_BIN) {
    t.skip("CONKAY_ENGINE_OPENEMS_BIN unset — real openEMS legs run in the CI lane");
    return;
  }
  const h = await runEngine("openems", "health", {}, { fresh: true });
  assert.equal(h.status, "PASS", JSON.stringify(h));
  assert.ok(Number.isFinite(h.outputs.resistanceOhm), "openEMS serves a finite dipole resistance (completion-class case)");
});

test("kernel plan: resolvable wire, graded mesh, centred excitation, honest convergence", () => {
  const script = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('k', sys.argv[1])",
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "def _partial(m):",
    "    try:",
    "        m.build_result(70.0, 5.0, '73.0', None); return 'accepted'",
    "    except Exception as e:",
    "        return type(e).__name__",
    "p = m.dipole_plan(1.0)",
    "print(json.dumps({'resFrac': p['res']/p['lam'], 'radiusCells': p['radius']/p['res'],",
    " 'exciteCenterHz': p['exciteCenterHz'], 'f0': p['f0'], 'pmlCells': p['pmlCells'],",
    " 'halfExtentFrac': p['halfExtent']/p['lam'], 'lineCounts': [len(x) for x in p['lines']],",
    " 'maxGapFrac': max(max(b-a for a,b in zip(x,x[1:])) for x in p['lines'])/p['lam'],",
    " 'noRef': m.assess_convergence(70.0, 5.0, None, None),",
    " 'inBand': m.assess_convergence(70.0, 5.0, 73.0, 5.0),",
    " 'drifted': m.assess_convergence(15.0, 5.0, 73.0, 5.0),",
    " 'completionOnly': m.build_result(70.0, 5.0, None, None),",
    " 'banded': m.build_result(70.0, 5.0, '73.0', '5.0'),",
    " 'partialRef': _partial(m)}))",
  ].join("\n");
  const r = spawnSync("/usr/bin/python3", ["-c", script, KERNEL], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.ok(p.resFrac <= 1 / 20, "fine cell at most lambda/20");
  assert.ok(p.radiusCells >= 0.5, "wire radius resolvable by the mesh, not sub-cell");
  assert.equal(p.exciteCenterHz, p.f0, "excitation centred on the design frequency");
  assert.ok(p.pmlCells >= 12 && p.halfExtentFrac >= 0.8, "absorbing boundary in low-field space");
  assert.ok(p.maxGapFrac <= 0.13, "graded lines never coarser than ~lambda/8");
  assert.equal(p.noRef, null, "no recorded reference -> convergence not assessed, not false");
  assert.equal(p.inBand, true);
  assert.equal(p.drifted, false, "drifted resistance fails the reference band");
  // Completion != convergence: without a reference the run can PASS as a
  // completion case (converged omitted, never false -> NOT_COMPUTED), and
  // it must not claim convergence either.
  assert.deepEqual(p.completionOnly, { resistanceOhm: 70, reactanceOhm: 5,
    completed: true, assessment: "completion_only" });
  assert.deepEqual(p.banded, { resistanceOhm: 70, reactanceOhm: 5,
    completed: true, assessment: "reference_band", converged: true });
  assert.notEqual(p.partialRef, "accepted",
    "a half-recorded reference is a provisioning defect, not completion-only");
});

test("openems result schema: converged optional, typed when present", () => {
  const spec = getEngine("openems").opSchemas.health.result;
  const base = { resistanceOhm: 70, reactanceOhm: 5, completed: true,
    assessment: "completion_only" };
  assert.deepEqual(validateAgainstSpec(base, spec, "result"), []);
  assert.deepEqual(validateAgainstSpec({ ...base, converged: true }, spec, "result"), []);
  assert.ok(validateAgainstSpec({ ...base, converged: "yes" }, spec, "result").length > 0);
  assert.ok(validateAgainstSpec({ resistanceOhm: 70 }, spec, "result").length > 0);
});
