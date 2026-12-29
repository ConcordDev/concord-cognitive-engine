// server/lib/conkay/engine-python.js
//
// Where external engine interpreters live. Resolution order for every
// engine: its specific environment variable(s) first, then a project
// virtual environment under server/.venv/conkay/<name>/bin/. The root is
// overridable with CONKAY_VENV_ROOT. No default points into a home
// directory, so a fresh checkout behaves the same on every host; a host
// that keeps its environments elsewhere sets the variables.

import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// server/lib/conkay -> server/.venv/conkay
export const PROJECT_VENV_ROOT = path.resolve(HERE, "..", "..", ".venv", "conkay");

export function engineVenvRoot(env = process.env) {
  return env.CONKAY_VENV_ROOT || PROJECT_VENV_ROOT;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function segment(value, what) {
  if (typeof value !== "string" || !SEGMENT.test(value) || value.includes("..")) {
    throw new Error(`invalid engine ${what}: ${JSON.stringify(value)}`);
  }
  return value;
}

/** Project-venv path for one engine binary, e.g. engineBinPath("cad-occ"). */
export function engineBinPath(name, bin = "python", env = process.env) {
  return path.join(engineVenvRoot(env), segment(name, "name"), "bin", segment(bin, "binary"));
}

/**
 * Resolve an engine binary: first set variable in `envVars`, else the
 * project venv. Returns the path unchecked; callers probe existence and
 * report the engine unavailable when it is absent.
 */
export function resolveEngineBin(name, { bin = "python", envVars = [], env = process.env } = {}) {
  for (const v of envVars) {
    if (env[v]) return env[v];
  }
  return engineBinPath(name, bin, env);
}
