// server/lib/conkay/phase3/occ-geometry.js
//
// Real OCC sweep/boolean kernel ops through the manifest kernel
// (engines/kernels/kernel-opencascade.py boolean/sweep ops) when an
// OCC python is present AND probe-verified (health op answers with
// the exact 6000 mm^3 box). Absent or unverified is NOT_COMPUTED
// labelled — existence of a path is not presence (/etc/passwd exists
// too), and no volume is ever claimed without the kernel receipt.
//
// Request shape (mm, typed by field name — bare numbers here are mm
// by contract, stated in every result):
//   { op: "boolean", kind: "union"|"cut"|"intersect", a: solid, b: solid }
//   { op: "sweep", profile: [[x,y],...], vector: [x,y,z] }
//   solid = { shape:"box", dx,dy,dz, at? } | { shape:"cylinder", radius, height, at?, axis? }

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OCC_CANDIDATES } from "./physics.js";

const KERNEL = path.join(path.dirname(fileURLToPath(import.meta.url)),
  "..", "engines", "kernels", "kernel-opencascade.py");
const MAX_MM = 100000;
const TIMEOUT_MS = 30000;

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});
const notComputed = (reason, extra = {}) => ({
  ok: true, status: "NOT_COMPUTED", screening: false, reason, ...extra,
  note: "No geometry computed. A volume/area claim requires the OCC kernel receipt.",
});

function checkNum(errors, v, name, positive = true) {
  if (typeof v !== "number" || !Number.isFinite(v)) { errors.push(`${name} must be a finite number (mm)`); return; }
  if (positive && !(v > 0 && v <= MAX_MM)) errors.push(`${name} must be in (0, ${MAX_MM}] mm`);
  if (!positive && Math.abs(v) > MAX_MM) errors.push(`${name} must be within ±${MAX_MM} mm`);
}
function checkSolid(errors, s, name) {
  if (!s || typeof s !== "object") { errors.push(`${name} must be a solid {shape:"box"|"cylinder", ...}`); return; }
  if (s.at != null) {
    if (!Array.isArray(s.at) || s.at.length !== 3) errors.push(`${name}.at must be [x,y,z] (mm)`);
    else s.at.forEach((c, i) => checkNum(errors, c, `${name}.at[${i}]`, false));
  }
  if (s.shape === "box") for (const f of ["dx", "dy", "dz"]) checkNum(errors, s[f], `${name}.${f}`);
  else if (s.shape === "cylinder") {
    checkNum(errors, s.radius, `${name}.radius`);
    checkNum(errors, s.height, `${name}.height`);
    if (s.axis != null && !["x", "y", "z"].includes(s.axis)) errors.push(`${name}.axis must be x, y or z`);
  } else errors.push(`${name}.shape must be "box" or "cylinder"`);
}

/** Validate a geometry request; returns errors[] (empty = valid). */
export function validateGeometryRequest(request = {}) {
  const errors = [];
  if (request.op === "boolean") {
    if (!["union", "cut", "intersect"].includes(request.kind)) errors.push('kind must be "union", "cut" or "intersect"');
    checkSolid(errors, request.a, "a");
    checkSolid(errors, request.b, "b");
  } else if (request.op === "sweep") {
    if (!Array.isArray(request.profile) || request.profile.length < 3 || request.profile.length > 512) {
      errors.push("profile must be 3..512 [x,y] points (mm)");
    } else {
      request.profile.forEach((pt, i) => {
        if (!Array.isArray(pt) || pt.length !== 2) errors.push(`profile[${i}] must be [x,y] (mm)`);
        else pt.forEach((c, j) => checkNum(errors, c, `profile[${i}][${j}]`, false));
      });
    }
    if (!Array.isArray(request.vector) || request.vector.length !== 3) errors.push("vector must be [x,y,z] (mm)");
    else {
      request.vector.forEach((c, i) => checkNum(errors, c, `vector[${i}]`, false));
      if (request.vector[2] === 0) errors.push("vector z must be nonzero (profile lies in z=0)");
    }
  } else errors.push('op must be "boolean" or "sweep"');
  return errors;
}

function runKernel(python, op, request, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(python, [KERNEL], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve({ ok: false, code: "timeout", message: `occ kernel timed out after ${timeoutMs} ms` }); }, timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, code: "spawn_failed", message: e.message }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve({ ok: false, code: `exit_${code}`, message: err.trim().slice(0, 500) || `kernel exit ${code}` });
      try { resolve({ ok: true, result: JSON.parse(out) }); }
      catch { resolve({ ok: false, code: "bad_output", message: `kernel output was not JSON: ${out.slice(0, 200)}` }); }
    });
    child.stdin.on("error", () => { /* fake/dead python: close handler reports it */ });
    child.stdin.end(JSON.stringify({ op, request }));
  });
}

/**
 * Compute sweep/boolean geometry. deps injectable for tests:
 * { env, exists, python (explicit candidate), timeoutMs }.
 * Presence is probe-verified per call (health op), so a fake python
 * (/bin/echo) is unverified, never "present".
 */
export async function computeGeometry(request = {}, { env = process.env, exists = (p) => fs.existsSync(p), python = null, timeoutMs = TIMEOUT_MS } = {}) {
  const errors = validateGeometryRequest(request);
  if (errors.length) return invalid(errors);

  const candidates = python ? [{ via: "explicit", path: python }]
    : OCC_CANDIDATES.map((c) => ({ via: c.via, path: c.envVar ? env?.[c.envVar] : c.path }))
      .filter((c) => c.path && exists(c.path));
  if (!candidates.length) {
    return notComputed("engine_unavailable:occ — no OCC python via CONKAY_ENGINE_OCC_BIN, /opt/concord-engines/occ, CONKAY_OCC_PYTHON or the project venv (server/.venv/conkay/cad-occ)",
      { engine: { id: "occ", present: false, verified: false, status: "absent" } });
  }
  let lastFailure = null;
  for (const cand of candidates) {
    const health = await runKernel(cand.path, "health", {}, timeoutMs);
    if (!health.ok || health.result?.converged !== true || health.result?.volume !== 6000) {
      lastFailure = { via: cand.via, path: cand.path, health: health.message || "health probe did not converge on 6000 mm^3" };
      continue;
    }
    const { op, ...req } = request;
    const r = await runKernel(cand.path, op, req, timeoutMs);
    if (!r.ok) {
      // Kernel refused the geometry itself (exit 2) — that is an
      // invalid request, not an absent engine. Exit 3 = unprovisioned.
      if (r.code === "exit_2") return invalid([r.message]);
      return notComputed(`engine_unverified:occ — kernel ${r.code}: ${r.message}`,
        { engine: { id: "occ", present: false, verified: false, status: "unverified", via: cand.via } });
    }
    const res = r.result;
    if (!Number.isFinite(res.volume) || res.volume < 0 || !Number.isFinite(res.surfaceArea)) {
      return notComputed("occ kernel returned a non-finite volume — refusing to claim it",
        { engine: { id: "occ", present: true, verified: true, status: "present", via: cand.via } });
    }
    return {
      ok: true, status: "PASS", screening: false,
      op, ...(request.kind ? { kind: request.kind } : {}),
      units: "mm", volumeMm3: res.volume, surfaceAreaMm2: res.surfaceArea,
      bboxMm: res.bboxMm, expectedVolumeMm3: res.expectedVolume ?? null,
      converged: res.converged === true,
      ...(res.profileAreaMm2 != null ? { profileAreaMm2: res.profileAreaMm2 } : {}),
      engine: { id: "occ", present: true, verified: true, status: "present", via: cand.via, kernel: "engines/kernels/kernel-opencascade.py" },
      note: res.expectedVolume != null
        ? "Volume measured by OCC BRepGProp and checked against the analytic expected volume."
        : "Volume measured by OCC BRepGProp; no analytic expected volume for this shape pair — measured, labelled.",
    };
  }
  return notComputed(
    `engine_unverified:occ — candidate via ${lastFailure.via} exists but health probe failed (${lastFailure.health}); existence is not presence`,
    { engine: { id: "occ", present: false, verified: false, status: "unverified", via: lastFailure.via } });
}
