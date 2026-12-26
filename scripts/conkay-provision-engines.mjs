#!/usr/bin/env node
// scripts/conkay-provision-engines.mjs
//
// Engine provisioning check for the ConKay manifest fleet
// (server/lib/conkay/engines). Check mode only: this script NEVER
// installs anything and NEVER reports an engine present that is not.
// Presence means exactly what engineListReport means — the manifest
// binary (env var override, else defaultPath) exists on this host.
// For priority engines it additionally probes whether the library /
// tool behind that binary actually answers (a driver-env Python
// without the library is "present but unhealthy", said plainly),
// and whether a legacy ConKay venv already carries the library so
// provisioning is one env var, not an install.
//
// Usage:
//   node scripts/conkay-provision-engines.mjs [--check]
//   node scripts/conkay-provision-engines.mjs --priority occ,cantera,calculix,gmsh,prusaslicer
//   node scripts/conkay-provision-engines.mjs --json [--priority ...]
//   node scripts/conkay-provision-engines.mjs --strict   (exit 1 if a priority engine is missing/unhealthy)
//   node scripts/conkay-provision-engines.mjs --priority calculix,fenicsx,openfoam --health
//     --health also runs each present priority engine's health case (a
//     small solve with a known exact or published answer) through the same
//     runner builds use, and prints PASS / FAIL / NOT_COMPUTED with why.
//   node scripts/conkay-provision-engines.mjs --phase3 [--priority occ,slicer,...] [--json] [--strict]
//     Phase 3 lane A check (server/lib/conkay/phase3/engines.js):
//     present = candidate found AND version probe answered within a
//     timeout; unverified = candidate found but probe failed/timed
//     out; absent = nothing found. Prints the provisioning plan for
//     anything not present. Still check-only: installs nothing.
//
// Host install steps: docs/conkay/engines-provisioning.md.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { listEngines, resolveEngineBinary, engineHealth } from "../server/lib/conkay/engines/index.js";
import { checkEngines, checkManifestEngines, PHASE3_ENGINE_IDS } from "../server/lib/conkay/phase3/engines.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const strict = args.includes("--strict");
const phase3 = args.includes("--phase3");
const runHealth = args.includes("--health");
const priorityArg = args.find((a) => a.startsWith("--priority"));
const priority = priorityArg
  ? (priorityArg.includes("=") ? priorityArg.split("=")[1] : args[args.indexOf(priorityArg) + 1] || "")
      .split(",").map((s) => s.trim()).filter(Boolean)
  : ["occ", "cantera", "calculix", "gmsh", "prusaslicer"];

if (phase3) {
  const ids = priorityArg ? priority : [...PHASE3_ENGINE_IDS];
  const report = { phase3: checkEngines(ids), manifest: checkManifestEngines() };
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("ConKay Phase 3 engines (present = probe-verified; check-only, installs nothing):");
    for (const row of report.phase3.engines) {
      console.log(`  ${row.engine}: ${row.status.toUpperCase()}${row.pinnedVersion ? ` (pin ${row.pinnedVersion})` : ""}${row.binary ? ` — ${row.binary}` : ""}${row.version ? `, version ${row.version}` : ""}`);
      console.log(`    ${row.detail}`);
      for (const probe of row.probes || []) {
        console.log(`    probe ${probe.via} ${probe.candidate}: ${probe.ok === null ? "found" : probe.ok ? "ok" : "NO"} — ${probe.detail}`);
      }
      if (row.status !== "present" && row.plan) {
        console.log("    provisioning plan (documented commands; never auto-installed):");
        for (const step of row.plan.steps) {
          console.log(`      - ${step.step}`);
          for (const cmd of step.commands) console.log(`          ${cmd}`);
        }
      }
    }
    console.log(`\nManifest sweep: ${report.manifest.total} entries, ${report.manifest.unverified} binary-present-but-unprobed (unverified), ${report.manifest.absent} absent.`);
    console.log(report.phase3.note);
    console.log("Host steps: docs/conkay/engines-provisioning.md (Phase 3 section)");
  }
  if (strict && report.phase3.engines.some((r) => r.status !== "present")) process.exit(1);
  process.exit(0);
}

// Priority names that are not manifest ids: what to probe and how a
// host gets them. gmsh has no manifest entry (it is named only in
// select.js tier bases: "gmsh tet mesh + CalculiX"); reporting it
// here keeps that gap visible instead of inventing an entry.
const UNMANIFESTED = {
  gmsh: {
    probe: () => which("gmsh"),
    hint: "gmsh has no manifest entry yet (named in select.js FEA tier bases only). Host: apt install gmsh (or pip install gmsh into the calculix/fenicsx driver env). Until a manifest entry + kernel land, no solver may claim a gmsh result.",
  },
};
const ALIASES = { opencascade: "occ", "prusa-slicer": "prusaslicer" };

function which(cmd) {
  const r = spawnSync("sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Import probe in a given Python; returns {ok, detail}. Never throws. */
function pythonImport(python, module) {
  if (!python || !existsSync(python)) return { ok: false, detail: "python not found" };
  const r = spawnSync(python, ["-c", `import ${module}`], { encoding: "utf8", timeout: 60_000 });
  if (r.status === 0) return { ok: true, detail: `${module} importable` };
  const last = (r.stderr || "").trim().split("\n").pop() || `exit ${r.status}`;
  return { ok: false, detail: last.slice(0, 160) };
}

const LEGACY_VENV_PYTHON = path.join(os.homedir(), ".zuko", "venvs", "cad-occ", "bin", "python");

// Per-priority deep probes: library/tool reality behind the binary.
const PROBES = {
  occ(entry, binary) {
    const probes = [];
    if (binary) probes.push({ where: "manifest binary", ...pythonImport(binary, "OCP") });
    const legacy = process.env.CONKAY_OCC_PYTHON || LEGACY_VENV_PYTHON;
    if (legacy !== binary && existsSync(legacy)) {
      const p = pythonImport(legacy, "OCP");
      probes.push({ where: `legacy CAD venv (${legacy})`, ...p,
        ...(p.ok && !binary ? { fix: `set ${entry.envVar}=${legacy} (or symlink its env to ${path.dirname(path.dirname(entry.defaultPath))}) — no install needed` } : {}) });
    }
    return probes;
  },
  cantera(entry, binary) {
    const probes = [];
    if (binary) probes.push({ where: "manifest binary", ...pythonImport(binary, "cantera") });
    const legacy = process.env.CONKAY_CANTERA_PYTHON || process.env.CONKAY_OCC_PYTHON || LEGACY_VENV_PYTHON;
    if (legacy !== binary && existsSync(legacy)) {
      const p = pythonImport(legacy, "cantera");
      probes.push({ where: `legacy chemistry venv (${legacy})`, ...p,
        ...(p.ok && !binary ? { fix: `set ${entry.envVar}=${legacy} — no install needed` } : {}) });
    }
    return probes;
  },
  calculix(entry, binary) {
    const ccx = process.env.CONKAY_CCX_BIN || which("ccx");
    const sys = which("python3");
    // health, tension and cantilever need only Python's standard library; whole-build assemblies also need cadquery-ocp, gmsh and numpy
    return [{ where: "ccx on PATH (kernel shells out to it)", ok: Boolean(ccx),
      detail: ccx || "ccx not found — the calculix kernel exits 3 without it",
      ...(ccx && !binary && sys ? { fix: `set ${entry.envVar}=${sys} to run the health, tension and cantilever cases now (whole-build assemblies also need cadquery-ocp, gmsh and numpy in that python)` } : {}) }];
  },
  fenicsx(entry, binary) {
    const probes = [];
    if (binary) probes.push({ where: "manifest binary", ...pythonImport(binary, "dolfinx") });
    // apt's fenicsx package (and a conda env on PATH) puts dolfinx in the system python
    const sys = which("python3");
    if (sys && sys !== binary) {
      const p = pythonImport(sys, "dolfinx");
      probes.push({ where: `python3 on PATH (${sys})`, ...p, ...(p.ok && !binary ? { fix: `set ${entry.envVar}=${sys} — no install needed` } : {}) });
    }
    return probes;
  },
  openfoam(entry) {
    const bashrc = process.env.CONKAY_OPENFOAM_BASHRC || null;
    if (bashrc) {
      if (!existsSync(bashrc)) return [{ where: "CONKAY_OPENFOAM_BASHRC", ok: false, required: true, detail: `${bashrc} does not exist` }];
      const r = spawnSync("bash", ["-c", 'set +eu; . "$1" >/dev/null 2>&1; for t in blockMesh icoFoam postProcess; do command -v "$t" >/dev/null || { echo "$t"; exit 1; }; done', "probe", bashrc], { encoding: "utf8", timeout: 60_000 });
      return [{ where: `tools after sourcing ${bashrc}`, ok: r.status === 0, required: true,
        detail: r.status === 0 ? "blockMesh, icoFoam and postProcess found" : `${(r.stdout || "").trim() || "a tool"} not found after sourcing it` }];
    }
    const onPath = ["blockMesh", "icoFoam", "postProcess"].filter((t) => which(t));
    const known = ["/usr/lib/openfoam/openfoam2406/etc/bashrc", "/opt/openfoam2406/etc/bashrc", "/opt/openfoam12/etc/bashrc", "/opt/openfoam11/etc/bashrc"].find((f) => existsSync(f));
    return [{ where: "OpenFOAM tools (the kernel runs blockMesh, icoFoam, postProcess)", ok: onPath.length === 3, required: true,
      detail: onPath.length === 3 ? "all on PATH" : known ? `not loaded; OpenFOAM is installed at ${known}` : "not on PATH, and no OpenFOAM bashrc in the usual places",
      ...(onPath.length < 3 && known ? { fix: `set CONKAY_OPENFOAM_BASHRC=${known} (the kernel sources it before each tool; the runner does not pass OpenFOAM's own variables through)` } : {}) }];
  },
  prusaslicer() {
    const cli = which("prusa-slicer") || which("PrusaSlicer") || which("prusaslicer");
    return [{ where: "PrusaSlicer CLI on PATH (kernel invokes it unmodified)", ok: Boolean(cli),
      detail: cli || "no prusa-slicer CLI found" }];
  },
};

const engines = listEngines();
const byId = new Map(engines.map((e) => [e.id, e]));
const rows = engines.map((entry) => {
  const binary = resolveEngineBinary(entry, process.env);
  return { id: entry.id, version: entry.version, present: binary != null,
    binary, envVar: entry.envVar, defaultPath: entry.defaultPath,
    installHint: entry.installHint };
});

const priorityRows = priority.map((raw) => {
  const id = ALIASES[raw] || raw;
  const entry = byId.get(id);
  if (!entry) {
    const un = UNMANIFESTED[id];
    const found = un ? un.probe() : null;
    return { requested: raw, id, manifested: false, present: Boolean(found),
      binary: found, probes: [],
      installHint: un ? un.hint : `"${raw}" is not a manifest engine id and has no provisioning probe — check the spelling against the manifest list below.` };
  }
  const binary = resolveEngineBinary(entry, process.env);
  const probes = PROBES[id] ? PROBES[id](entry, binary) : [];
  const healthy = binary != null && probes.every((p) => (p.where !== "manifest binary" && !p.required) || p.ok)
    && (id !== "calculix" || probes[0]?.ok) && (id !== "prusaslicer" || probes[0]?.ok);
  return { requested: raw, id, manifested: true, version: entry.version,
    present: binary != null, healthy, binary, envVar: entry.envVar,
    defaultPath: entry.defaultPath, probes, installHint: entry.installHint };
});

// --health: the engine's own health case through the same runner builds use (a real solve, compared with its known answer).
if (runHealth) {
  for (const p of priorityRows) {
    if (!p.manifested || !p.present) continue;
    try {
      const h = await engineHealth(p.id, { timeoutMs: 15 * 60_000 });
      p.health = { status: h.status || (h.present ? "FAIL" : "NOT_COMPUTED"), reason: h.reason || null };
    } catch (e) {
      p.health = { status: "FAIL", reason: `health run threw: ${e.message}` };
    }
    if (p.health.status !== "PASS") p.healthy = false;
  }
}

const presentCount = rows.filter((r) => r.present).length;
const report = {
  total: rows.length, present: presentCount, absent: rows.length - presentCount,
  priority: priorityRows, engines: rows,
  note: "present = manifest binary exists on this host (engineListReport semantics). Absent engines' tiers are NOT_COMPUTED engine_unavailable:<id>; this check installs nothing and fakes nothing.",
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`ConKay engines: ${presentCount}/${rows.length} present on this host (manifest binary exists)`);
  console.log(`\nPriority (${priority.join(", ")}):`);
  for (const p of priorityRows) {
    const state = !p.manifested ? (p.present ? "UNMANIFESTED, tool found" : "UNMANIFESTED, missing")
      : p.present ? (p.healthy ? "PRESENT, probes ok" : "PRESENT but UNHEALTHY") : "MISSING";
    console.log(`  ${p.id}: ${state}${p.version ? ` (pin ${p.version})` : ""}${p.binary ? ` — ${p.binary}` : ""}`);
    for (const probe of p.probes || []) {
      console.log(`    probe ${probe.where}: ${probe.ok ? "ok" : "NO"} — ${probe.detail}`);
      if (probe.fix) console.log(`    fix: ${probe.fix}`);
    }
    if (p.health) console.log(`    health case: ${p.health.status}${p.health.reason ? ` — ${p.health.reason}` : ""}`);
    else if (runHealth && p.manifested && !p.present) console.log("    health case: not run (engine not present)");
    if (!p.present || p.healthy === false) console.log(`    hint: ${p.installHint}`);
  }
  const missing = rows.filter((r) => !r.present);
  console.log(`\nAbsent (${missing.length}): ${missing.map((r) => r.id).join(", ") || "none"}`);
  const present = rows.filter((r) => r.present);
  console.log(`Present (${present.length}): ${present.map((r) => r.id).join(", ") || "none"}`);
  console.log(`\n${report.note}\nHost steps: docs/conkay/engines-provisioning.md`);
}

if (strict && priorityRows.some((p) => !p.present || p.healthy === false)) process.exit(1);
