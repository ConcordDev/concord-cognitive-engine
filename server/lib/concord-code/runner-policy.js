// CC-SBX-11 under Dutch's overlay: the device runner is open to everyone at
// launch (Q2: no staged roles, no paid-minutes cap), but it keeps
//   1. a kill switch the desk can flip without a rebuild, and
//   2. one audit line per run that names the code only by its SHA-256.
//
// The runner is the member's own browser, so the kill switch is enforced in
// two places: the browser asks runnerPolicy() before it runs (the route that
// serves it ships with the server.js PR), and the server refuses to record or
// accept any device result while the switch is on (acceptDeviceRun). A member
// can still run code in their own browser by other means; the switch stops
// Concord offering it and stops Concord counting it.
import crypto from "node:crypto";
import { sha256Hex } from "../receipts/attest.js";

export const KILL_SWITCH_ENV = "CONCORD_CODE_DEVICE_RUNNER_DISABLED";
export const KILL_REASON_ENV = "CONCORD_CODE_DEVICE_RUNNER_DISABLED_REASON";
export const AUDIT_CATEGORY = "concord_code";
export const AUDIT_ACTION = "device_run";
const OUTCOMES = new Set(["passed", "failed", "timed_out", "unavailable", "refused"]);
const LANG_RE = /^[a-z0-9+#.-]{1,24}$/;

/** What the browser is told. `enabled` is false only when the switch is on. */
export function runnerPolicy(env = process.env) {
  const v = String(env[KILL_SWITCH_ENV] ?? "").trim().toLowerCase();
  const disabled = v === "1" || v === "true" || v === "yes" || v === "on";
  if (!disabled) return { enabled: true, label: "ran on your device", reason: null };
  const custom = Array.from(String(env[KILL_REASON_ENV] ?? ""), (c) => (c.charCodeAt(0) < 32 ? " " : c)).join("").trim().slice(0, 200);
  return { enabled: false, label: "ran on your device", reason: custom || "Running code on your device is switched off for now." };
}

/** SHA-256 of the code a run executed, CRLF-normalised. The audit line carries only this. */
export function codeSha(code) {
  if (typeof code !== "string") throw new TypeError("codeSha: code must be a string");
  return sha256Hex(code.replace(/\r\n?/g, "\n"));
}

/**
 * Build the audit line for one run. Takes the SHA, never the code: an input
 * with a `code`, `source`, `patch`, `stdout` or `stderr` field is refused so a
 * caller cannot leak them into the log by accident.
 */
export function auditLine(run) {
  if (!run || typeof run !== "object") throw new TypeError("auditLine: run required");
  for (const k of ["code", "source", "patch", "testCode", "stdout", "stderr", "output"]) {
    if (k in run) throw new TypeError(`auditLine: refuses '${k}'; pass codeSha instead`);
  }
  if (typeof run.codeSha !== "string" || !/^[0-9a-f]{64}$/.test(run.codeSha)) throw new TypeError("auditLine: codeSha must be a sha256 hex");
  const outcome = OUTCOMES.has(run.outcome) ? run.outcome : "refused";
  const language = typeof run.language === "string" && LANG_RE.test(run.language.toLowerCase()) ? run.language.toLowerCase() : "unknown";
  const ms = Number.isFinite(run.deviceMs) && run.deviceMs >= 0 ? Math.min(Math.round(run.deviceMs), 3_600_000) : null;
  return {
    category: AUDIT_CATEGORY,
    action: AUDIT_ACTION,
    userId: typeof run.userId === "string" ? run.userId : null,
    details: {
      codeSha: run.codeSha,
      ticketId: typeof run.ticketId === "string" ? run.ticketId.slice(0, 64) : null,
      language,
      outcome,
      deviceMs: ms,
      execution: "DEVICE_EXECUTED",
      attestedBy: "client",
      refusedReason: typeof run.refusedReason === "string" ? run.refusedReason.slice(0, 64) : null,
    },
  };
}

/** Write one audit line into the core audit_log table (migration 001). */
export function writeAuditLine(db, line, now = () => new Date().toISOString()) {
  const id = `ccaud_${crypto.randomUUID()}`;
  db.prepare("INSERT INTO audit_log (id, timestamp, category, action, user_id, details) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, now(), line.category, line.action, line.userId, JSON.stringify(line.details));
  return id;
}

/**
 * The server side of a device run report: refuse while the switch is on,
 * otherwise write exactly one audit line. Returns what was recorded.
 */
export function acceptDeviceRun(db, run, env = process.env) {
  const policy = runnerPolicy(env);
  if (!policy.enabled) {
    const line = auditLine({ ...run, outcome: "refused", refusedReason: "runner_disabled" });
    writeAuditLine(db, line);
    return { ok: false, reason: "runner_disabled", message: policy.reason };
  }
  const line = auditLine(run);
  const auditId = writeAuditLine(db, line);
  return { ok: true, auditId, line };
}
