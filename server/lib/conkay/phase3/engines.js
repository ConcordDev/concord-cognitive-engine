// server/lib/conkay/phase3/engines.js
//
// ConKay Phase 3, lane A — engine provisioning checks.
//
// Honest presence for the priority external engines (OCC, CalculiX,
// Cantera, gmsh, slicer) plus a manifest-wide sweep. This module only
// DETECTS: it never installs anything, never creates a placeholder /
// fake binary, and never reports an engine present on the strength of
// a path existing alone when a probe was requested.
//
// Status vocabulary (per engine):
//   present    — a candidate binary/module was found AND its version
//                probe answered within the timeout.
//   absent     — no candidate found via env vars, the manifest
//                defaultPath, the project cad-occ venv (occ/cantera),
//                or PATH.
//   unverified — a candidate was found but the probe failed, timed
//                out, or was not run (probe:false). A driver Python
//                without its library lands here, never "present".
//
// Absent/unverified engines produce the standing NOT_COMPUTED
// envelope (`engine_unavailable:<id>`) with the provisioning plan —
// the same refusal shape select.js / run-engine.js already use, so a
// caller can surface it verbatim instead of inventing a result.
//
// Provisioning plans are documentation: exact commands a human/host
// runs. `autoInstall: false` on every plan; nothing here executes an
// install command (the only processes spawned are version probes).

import { spawnSync } from "node:child_process";
import { existsSync as fsExistsSync, accessSync, constants } from "node:fs";
import path from "node:path";
import { getEngine, listEngines } from "../engines/index.js";
import { resolveEngineBinary } from "../engines/run-engine.js";
import { engineBinPath } from "../engine-python.js";

export const PHASE3_ENGINE_IDS = Object.freeze(["occ", "calculix", "cantera", "gmsh", "slicer"]);

const ALIASES = Object.freeze({
  opencascade: "occ", occt: "occ", ccx: "calculix",
  prusaslicer: "slicer", "prusa-slicer": "slicer", curaengine: "slicer",
});

export function normalizeEngineId(id) {
  const raw = String(id || "").trim().toLowerCase();
  return ALIASES[raw] || raw;
}

// Per-engine detection + provisioning spec. `manifestId` is null for
// gmsh (named only in select.js tier bases — no manifest entry, no
// kernel, so no solver may claim a gmsh result until both land) and
// "prusaslicer" for the slicer lane (curaengine is the alternate
// manifested slicer, probed on PATH as a fallback candidate).
const SPECS = {
  occ: {
    label: "OpenCascade (OCP B-rep kernel)",
    manifestId: "occ",
    pythonModule: "OCP",
    versionProbe: {
      kind: "python",
      code: "import importlib.metadata as m\ntry:\n print(m.version('cadquery-ocp'))\nexcept Exception:\n import OCP; print(getattr(OCP,'__version__','OCP importable, version unknown'))",
    },
    versionPattern: /^\d+\.\d+\.\d+(?:\.\d+)*$/,
    envVars: ["CONKAY_ENGINE_OCC_BIN", "CONKAY_OCC_PYTHON"],
    toolEnvVars: [],
    pathNames: [],
    projectVenv: true,
    plan: [
      { step: "Already-installed shape (dev host): point the manifest at the existing venv; no install, no copy.",
        commands: ['export CONKAY_ENGINE_OCC_BIN="server/.venv/conkay/cad-occ/bin/python"'] },
      { step: "Fresh host: create the driver env at the manifest default path (pin cadquery-ocp 8.0.1.1.0).",
        commands: ["python3 -m venv /opt/concord-engines/occ",
          '/opt/concord-engines/occ/bin/pip install "cadquery-ocp==8.0.1.1.0"'] },
      { step: "Verify (check-only).",
        commands: ["node scripts/conkay-provision-engines.mjs --phase3 --priority occ --strict"] },
    ],
  },
  calculix: {
    label: "CalculiX FEA (ccx)",
    manifestId: "calculix",
    pythonModule: null,
    versionProbe: { kind: "argv", args: ["-v"] },
    versionPattern: /CalculiX\s+(?:Version\s+)?(\d+\.\d+(?:\.\d+)?)/i,
    envVars: ["CONKAY_ENGINE_CALCULIX_BIN", "CONKAY_CCX_BIN"],
    toolEnvVars: ["CONKAY_CCX_BIN"],
    pathNames: ["ccx"],
    projectVenv: false,
    // The manifest binary is the driver-env Python; the kernel shells
    // out to ccx. Both halves must answer for "present".
    needsTool: "ccx",
    plan: [
      { step: "Driver env (stdlib only) at the manifest default path.",
        commands: ["python3 -m venv /opt/concord-engines/calculix"] },
      { step: "ccx 2.23 (GPL-2, separate process only): distro package or upstream build; on PATH or via CONKAY_CCX_BIN.",
        commands: ["apt install calculix-ccx   # or build CalculiX 2.23 upstream",
          "export CONKAY_CCX_BIN=/path/to/ccx   # only if ccx is not on PATH"] },
      { step: "Verify (check-only).",
        commands: ["node scripts/conkay-provision-engines.mjs --phase3 --priority calculix --strict"] },
    ],
  },
  cantera: {
    label: "Cantera reacting-flow chemistry",
    manifestId: "cantera",
    pythonModule: "cantera",
    versionProbe: { kind: "python", code: "import cantera; print(cantera.__version__)" },
    versionPattern: /^\d+\.\d+\.\d+(?:\.\d+)*$/,
    envVars: ["CONKAY_ENGINE_CANTERA_BIN", "CONKAY_CANTERA_PYTHON", "CONKAY_OCC_PYTHON"],
    toolEnvVars: [],
    pathNames: [],
    projectVenv: true,
    plan: [
      { step: "Driver env at the manifest default path (pin cantera 3.2.0).",
        commands: ["python3 -m venv /opt/concord-engines/cantera",
          '/opt/concord-engines/cantera/bin/pip install "cantera==3.2.0"'] },
      { step: "Or install into an existing venv and point both faces at it (engine manifest + chem solvers).",
        commands: ['export CONKAY_ENGINE_CANTERA_BIN="<that python>"',
          'export CONKAY_CANTERA_PYTHON="<that python>"'] },
      { step: "Verify (check-only).",
        commands: ["node scripts/conkay-provision-engines.mjs --phase3 --priority cantera --strict"] },
    ],
  },
  gmsh: {
    label: "gmsh mesher (UNMANIFESTED — no manifest entry or kernel yet)",
    manifestId: null,
    pythonModule: null,
    versionProbe: { kind: "argv", args: ["--version"] },
    versionPattern: /(?:gmsh[^\d\n]*(\d+\.\d+(?:\.\d+)?)|^(\d+\.\d+\.\d+)\s*$)/im,
    envVars: ["CONKAY_GMSH_BIN", "CONKAY_ENGINE_GMSH_BIN"],
    toolEnvVars: ["CONKAY_GMSH_BIN", "CONKAY_ENGINE_GMSH_BIN"],
    pathNames: ["gmsh"],
    projectVenv: false,
    plan: [
      { step: "Host prep only. Until a manifest entry + kernel land, no solver may claim a gmsh result even if the binary exists.",
        commands: ["apt install gmsh   # or: pip install gmsh into the calculix/fenicsx driver env"] },
      { step: "Verify (check-only).",
        commands: ["node scripts/conkay-provision-engines.mjs --phase3 --priority gmsh"] },
    ],
  },
  slicer: {
    label: "Additive slicer (PrusaSlicer CLI, unmodified; CuraEngine alternate)",
    manifestId: "prusaslicer",
    pythonModule: null,
    versionProbe: { kind: "argv", args: ["--version"] },
    versionPattern: /(?:PrusaSlicer|Cura_?SteamEngine|CuraEngine)[^\d\n]*(\d+\.\d+\.\d+)/i,
    envVars: ["CONKAY_SLICER_BIN", "CONKAY_PRUSASLICER_BIN", "CONKAY_ENGINE_PRUSASLICER_BIN"],
    toolEnvVars: ["CONKAY_SLICER_BIN", "CONKAY_PRUSASLICER_BIN"],
    pathNames: ["prusa-slicer", "PrusaSlicer", "prusaslicer", "CuraEngine", "curaengine"],
    projectVenv: false,
    needsTool: "prusa-slicer",
    plan: [
      { step: "Install the stock PrusaSlicer 2.9.0 CLI unmodified (AGPL; manifest enforces unmodified: true) so prusa-slicer is on PATH, or set CONKAY_SLICER_BIN.",
        commands: ["# install PrusaSlicer 2.9.0 AppImage/distro package, unmodified",
          "export CONKAY_SLICER_BIN=/path/to/prusa-slicer   # only if not on PATH"] },
      { step: "Driver env at the manifest default path.",
        commands: ["python3 -m venv /opt/concord-engines/prusaslicer"] },
      { step: "Verify (check-only). Note: phase3/cam.js screening G-code needs no slicer binary and is not printer-certified; a real slicer tier stays NOT_COMPUTED until this provisions.",
        commands: ["node scripts/conkay-provision-engines.mjs --phase3 --priority slicer --strict"] },
    ],
  },
};

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_ENGINE_IDS = 32;
// Driver-env Python probe for two-half engines (calculix/slicer): the
// driver must actually be a Python, not /bin/echo or /bin/true.
const DRIVER_PROBE_CODE = "import sys; print('.'.join(map(str, sys.version_info[:3])))";
const DRIVER_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

function defaultRunner(cmd, args, timeoutMs) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: timeoutMs });
  const timedOut = Boolean(r.error && r.error.code === "ETIMEDOUT");
  return {
    status: r.status, stdout: r.stdout || "", stderr: r.stderr || "",
    timedOut, error: r.error ? String(r.error.message || r.error) : null,
  };
}

function whichOnPath(name, env, exists) {
  const dirs = String(env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

function isExecutable(p) {
  try { accessSync(p, constants.X_OK); return true; } catch { return false; }
}

/** Provisioning plan for one engine: documented commands, never auto-run. */
export function provisioningPlan(id) {
  const engineId = normalizeEngineId(id);
  const spec = SPECS[engineId];
  if (!spec) {
    const entry = getEngine(engineId);
    if (!entry) return null;
    return {
      engine: engineId, label: engineId, manifested: true,
      pinnedVersion: entry.version, autoInstall: false,
      steps: [
        { step: `Provision the driver env at ${path.dirname(path.dirname(entry.defaultPath))} with the pinned package, or set ${entry.envVar} to a Python that has it.`,
          commands: [`python3 -m venv ${path.dirname(path.dirname(entry.defaultPath))}`,
            `# install the pinned ${engineId} ${entry.version} package into that env (see docs/conkay/engines/${engineId}.md)`] },
        { step: "Verify (check-only).",
          commands: [`node scripts/conkay-provision-engines.mjs --phase3 --priority ${engineId} --strict`] },
      ],
      installHint: entry.installHint,
    };
  }
  const entry = spec.manifestId ? getEngine(spec.manifestId) : null;
  return {
    engine: engineId, label: spec.label,
    manifested: Boolean(entry), manifestId: spec.manifestId,
    pinnedVersion: entry?.version ?? null,
    envVars: [...spec.envVars],
    defaultPath: entry?.defaultPath ?? null,
    autoInstall: false,
    steps: spec.plan.map((s) => ({ step: s.step, commands: [...s.commands] })),
    installHint: entry?.installHint
      ?? `${spec.label}: no manifest entry yet — host prep only, no solver may claim its result.`,
  };
}

/**
 * Check one Phase 3 engine.
 * opts: { env, venvRoot, probe=true, timeoutMs, runner, existsSync }
 * runner/existsSync are injectable so pins never depend on the host.
 */
export function checkEngine(id, opts = {}) {
  const engineId = normalizeEngineId(id);
  const spec = SPECS[engineId];
  const env = opts.env ?? process.env;
  const exists = opts.existsSync ?? fsExistsSync;
  const runner = opts.runner ?? defaultRunner;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const probe = opts.probe !== false;

  if (!spec) {
    // Any other manifest engine: binary existence + optional --version
    // probe of the driver Python is meaningless, so existence alone is
    // "unverified" unless the caller accepts manifest semantics.
    const entry = getEngine(engineId);
    if (!entry) {
      return { engine: engineId, status: "absent", manifested: false, binary: null,
        version: null, probes: [], plan: null,
        detail: `"${id}" is not a Phase 3 engine and has no manifest entry` };
    }
    const binary = resolveEngineBinary(entry, env);
    return { engine: engineId, status: binary ? "unverified" : "absent",
      manifested: true, manifestId: entry.id, pinnedVersion: entry.version,
      binary, version: null, probes: [],
      detail: binary
        ? "manifest binary exists; library health not probed by the Phase 3 check (use engineHealth)"
        : "manifest binary not found",
      plan: provisioningPlan(engineId) };
  }

  const entry = spec.manifestId ? getEngine(spec.manifestId) : null;
  const candidates = []; // {path, via, kind: "python"|"tool"}
  const seen = new Set();
  const add = (p, via, kind) => {
    if (p && !seen.has(p)) { seen.add(p); candidates.push({ path: p, via, kind }); }
  };

  for (const varName of spec.envVars) {
    if (env[varName]) {add(env[varName], `env:${varName}`,
      spec.toolEnvVars.includes(varName) ? "tool" : "python");}
  }
  if (entry) add(entry.defaultPath, "manifest defaultPath", "python");
  if (spec.projectVenv) {
    add(engineBinPath("cad-occ", "python", opts.venvRoot ? { ...env, CONKAY_VENV_ROOT: opts.venvRoot } : env),
      "project venv server/.venv/conkay/cad-occ", "python");
  }
  for (const name of spec.pathNames) {
    const found = whichOnPath(name, env, exists);
    if (found) add(found, `PATH:${name}`, "tool");
  }

  const probes = [];
  let verifiedTool = null; // {binary, via, version} — tool/python-module half
  let verifiedDriver = null; // {binary, via, version} — driver Python half
  let foundAny = false;

  for (const cand of candidates) {
    if (!exists(cand.path)) {
      probes.push({ candidate: cand.path, via: cand.via, ok: false, detail: "path does not exist" });
      continue;
    }
    foundAny = true;
    if (!probe) {
      probes.push({ candidate: cand.path, via: cand.via, ok: null, detail: "found, probe not run" });
      continue;
    }
    // Presence requires a version-pattern match, never exit 0 alone:
    // /bin/echo (echoes its argv) and /bin/true (silent) both exit 0
    // and must read unverified for every engine. Two-half engines
    // (calculix/slicer) additionally require BOTH halves verified:
    // a real driver Python AND the tool answering its version probe.
    if (cand.kind === "python" && spec.versionProbe.kind === "python") {
      const r = runner(cand.path, ["-c", spec.versionProbe.code], timeoutMs);
      const version = (r.stdout || "").trim().split("\n").filter(Boolean).pop() || null;
      const ok = r.status === 0 && !r.timedOut && version !== null
        && spec.versionPattern.test(version);
      probes.push({ candidate: cand.path, via: cand.via, ok,
        detail: r.timedOut ? `version probe timed out after ${timeoutMs}ms`
          : ok ? `${spec.pythonModule} importable, version ${version}`
          : r.status === 0 ? `probe answered without a ${spec.pythonModule} version (got ${JSON.stringify((version || "").slice(0, 80))}) — not verified`
          : ((r.stderr || r.error || `exit ${r.status}`).trim().split("\n").pop() || "").slice(0, 200) });
      if (ok && !verifiedTool) verifiedTool = { binary: cand.path, via: cand.via, version };
    } else if (cand.kind === "tool" && spec.versionProbe.kind === "argv") {
      const r = runner(cand.path, spec.versionProbe.args, timeoutMs);
      const text = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
      const m = text.match(spec.versionPattern);
      const version = m ? (m[1] ?? m[2] ?? m[0]) : null;
      // ccx -v / slicer --version exit codes vary by build; a named
      // version-pattern match inside the timeout is the signal.
      const ok = !r.timedOut && version !== null;
      probes.push({ candidate: cand.path, via: cand.via, ok,
        detail: r.timedOut ? `version probe timed out after ${timeoutMs}ms`
          : ok ? `answered ${spec.versionProbe.args.join(" ")} with version ${version}`
          : `no ${engineId} version pattern in probe output — not verified` });
      if (ok && !verifiedTool) verifiedTool = { binary: cand.path, via: cand.via, version };
    } else if (cand.kind === "python" && spec.needsTool) {
      const r = runner(cand.path, ["-c", DRIVER_PROBE_CODE], timeoutMs);
      const version = (r.stdout || "").trim().split("\n").filter(Boolean).pop() || null;
      const ok = r.status === 0 && !r.timedOut && version !== null
        && DRIVER_VERSION_PATTERN.test(version);
      probes.push({ candidate: cand.path, via: cand.via, ok,
        detail: r.timedOut ? `driver probe timed out after ${timeoutMs}ms`
          : ok ? `driver-env Python verified, version ${version}`
          : "driver candidate did not answer as a Python — not verified" });
      if (ok && !verifiedDriver) verifiedDriver = { binary: cand.path, via: cand.via, version };
    } else {
      probes.push({ candidate: cand.path, via: cand.via, ok: false,
        detail: "candidate kind does not match this engine's probe shape — not verified" });
    }
  }

  const verified = spec.needsTool
    ? (verifiedTool && verifiedDriver ? verifiedTool : null)
    : verifiedTool;
  const status = verified ? "present" : foundAny ? "unverified" : "absent";
  const manifestBinary = entry ? resolveEngineBinary(entry, env) : null;
  return {
    engine: engineId,
    label: spec.label,
    status,
    manifested: Boolean(entry),
    manifestId: spec.manifestId,
    pinnedVersion: entry?.version ?? null,
    binary: verified?.binary ?? null,
    via: verified?.via ?? null,
    version: verified?.version ?? null,
    versionMatchesPin: verified && entry
      ? String(verified.version || "").includes(entry.version) : null,
    manifestBinary,
    manifestPresent: manifestBinary != null,
    executable: verified ? isExecutable(verified.binary) : null,
    probes,
    detail: status === "present"
      ? `${spec.label} verified via ${verified.via} (${verified.binary}), version ${verified.version}`
      : status === "unverified"
        ? `${spec.label}: candidate found but not verified${spec.needsTool ? ` (tool ${verifiedTool ? "verified" : "unverified"}, driver Python ${verifiedDriver ? "verified" : "unverified"} — both halves required)` : ""} — treat as unavailable, never present`
        : `${spec.label}: no candidate via ${spec.envVars.join(", ")}, manifest defaultPath, ${spec.projectVenv ? "project cad-occ venv, " : ""}or PATH`,
    plan: provisioningPlan(engineId),
  };
}

/** Check several Phase 3 engines (default: all five). */
export function checkEngines(ids = PHASE3_ENGINE_IDS, opts = {}) {
  const refusedIds = (failure) => ({ status: "REFUSED", reason: "engines_input",
    failures: [failure], engines: [], present: [], absent: [], unverified: [] });
  if (!Array.isArray(ids)) {
    return refusedIds(`ids must be an array of engine id strings, got ${ids === null ? "null" : typeof ids}`);
  }
  if (ids.length > MAX_ENGINE_IDS) {
    return refusedIds(`ids: ${ids.length} entries exceeds the ${MAX_ENGINE_IDS}-id check cap`);
  }
  if (ids.some((id) => typeof id !== "string" || !id.trim())) {
    return refusedIds("ids: every entry must be a non-empty engine id string");
  }
  const deduped = [...new Set(ids.map((id) => normalizeEngineId(id)))];
  const rows = deduped.map((id) => checkEngine(id, opts));
  return {
    engines: rows,
    present: rows.filter((r) => r.status === "present").map((r) => r.engine),
    absent: rows.filter((r) => r.status === "absent").map((r) => r.engine),
    unverified: rows.filter((r) => r.status === "unverified").map((r) => r.engine),
    note: "present = candidate found AND version probe answered; unverified/absent tiers are NOT_COMPUTED engine_unavailable:<id>. This check installs nothing and fakes nothing.",
  };
}

/**
 * Manifest-wide sweep (all entries): existence only, so an existing
 * binary reads "unverified" (health is engineHealth's job), a missing
 * one "absent". Never claims "present" without a probe.
 */
export function checkManifestEngines(opts = {}) {
  const env = opts.env ?? process.env;
  const rows = listEngines().map((entry) => {
    const binary = resolveEngineBinary(entry, env);
    return { engine: entry.id, pinnedVersion: entry.version,
      status: binary ? "unverified" : "absent", binary,
      envVar: entry.envVar, defaultPath: entry.defaultPath };
  });
  return { total: rows.length,
    unverified: rows.filter((r) => r.status === "unverified").length,
    absent: rows.filter((r) => r.status === "absent").length,
    engines: rows };
}

/**
 * The NOT_COMPUTED envelope for an absent/unverified engine — same
 * shape as run-engine.js (`status`, `reason: engine_unavailable:<id>`,
 * failures carrying the install hint), plus the provisioning plan.
 * Returns null when the engine is verified present.
 */
export function notComputedEnvelope(id, opts = {}) {
  const check = opts.check ?? checkEngine(id, opts);
  if (check.status === "present") return null;
  const engineId = check.manifestId || check.engine;
  return {
    status: "NOT_COMPUTED",
    reason: `engine_unavailable:${engineId}`,
    engine: check.engine,
    engineStatus: check.status,
    failures: [`engine ${check.engine} is ${check.status} on this host. ${check.plan?.installHint || check.detail}`],
    provisioningPlan: check.plan,
    provenance: { engine: engineId, version: check.pinnedVersion ?? null, kernelHash: null },
  };
}
