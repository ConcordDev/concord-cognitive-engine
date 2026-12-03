// Concord Code routes: pipeline status, runner policy, device job, change receipt.
//
// Every route needs a signed-in member. Everything except /status answers 404
// unless CONCORD_CODE_PIPELINE is on; the job and receipt routes also need
// CONCORD_CODE_RUNNER and the device-runner kill switch off. All flags are off by default.
//
// The honesty rules (Dutch Q1/Q2):
//   - Concord never runs member code. A job is handed to the member's browser,
//     which runs it in the isolated runner. The server gates the change first
//     (gates.js runs no user code) and holds the patch it issued.
//   - The receipt's patch hash and pin path come from the job the SERVER
//     issued, not from the browser's report. A report for another patch is refused.
//   - The best a receipt can say is DEVICE_EXECUTED / "ran on your device",
//     attested by the client. Nothing here signs EXECUTED, and nothing shells out.
//   - A batch suite (CC-RV-02) also runs in the member's browser. The server
//     issues the suite job, keeps the hash of the edits it issued, and judges the
//     browser's report against THAT hash (batch-suite.js via lanes.settleBatch).
import { codeFlag } from "../lib/concord-code/flags.js";
import { runnerPolicy, acceptDeviceRun, codeSha } from "../lib/concord-code/runner-policy.js";
import { createDeviceJobStore, JOB_TTL_SEC } from "../lib/concord-code/device-job.js";
import { patchHash, composeChangeReceipt, verifyChangeReceipt } from "../lib/concord-code/receipts.js";
import { gateChange } from "../lib/concord-code/gates.js";
import { patchHashOf } from "../lib/concord-code/project-apply.js";
import { settleBatch } from "../lib/concord-code/lanes.js";
import { DEVICE_LABEL } from "../lib/concord-code/receipts.js";

const MAX_ISSUED = 10_000;

function status(env) {
  const pipeline = codeFlag("PIPELINE", env);
  if (!pipeline) return { ok: true, pipeline: false, runner: false, reason: "The fix pipeline is turned off on the server." };
  const policy = runnerPolicy(env);
  if (!codeFlag("RUNNER", env)) return { ok: true, pipeline: true, runner: false, reason: "Device runs are not turned on for this deployment." };
  return { ok: true, pipeline: true, runner: policy.enabled, reason: policy.enabled ? null : policy.reason };
}

/**
 * @param {{ app: import("express").Express, db: import("better-sqlite3").Database,
 *           env?: Record<string,string|undefined>, jobs?: ReturnType<typeof createDeviceJobStore>,
 *           now?: () => number }} a
 */
export function mountConcordCodeRoutes({ app, db, env = process.env, jobs = createDeviceJobStore(), now = () => Math.floor(Date.now() / 1000) }) {
  // What the server issued per job id: the patch, its gate and its owner. Kept
  // until the job expires so the receipt is checked against the server's copy.
  const issued = new Map();
  const sweep = () => {
    const t = now();
    for (const [id, j] of issued) if (t >= j.expiresAt) issued.delete(id);
    jobs.sweep();
  };
  const member = (req, res) => {
    const id = req.user?.id;
    if (!id) { res.status(401).json({ ok: false, error: "auth_required" }); return null; }
    return String(id);
  };
  const pipelineOn = (res) => {
    if (codeFlag("PIPELINE", env)) return true;
    res.status(404).json({ ok: false, error: "pipeline_off" });
    return false;
  };
  const runnerOn = (res) => {
    const s = status(env);
    if (s.runner) return true;
    res.status(409).json({ ok: false, error: "runner_off", reason: s.reason });
    return false;
  };

  app.get("/api/concord-code/status", (req, res) => {
    if (!member(req, res)) return;
    res.json(status(env));
  });

  app.get("/api/concord-code/runner-policy", (req, res) => {
    if (!member(req, res) || !pipelineOn(res)) return;
    res.json({ ok: true, flag: codeFlag("RUNNER", env), ...runnerPolicy(env) });
  });

  // Create a device job: gate the change on the server (no user code runs),
  // then hand the browser a one-time token. Body:
  //   { ticketId, patch, pinPath?, language?, changed: [{path, content}], context?: [{path, content}] }
  app.post("/api/concord-code/jobs", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res) || !runnerOn(res)) return;
    sweep();
    const b = req.body || {};
    if (typeof b.ticketId !== "string" || !b.ticketId) return res.status(400).json({ ok: false, error: "ticketId_required" });
    if (typeof b.patch !== "string" || !b.patch) return res.status(400).json({ ok: false, error: "patch_required" });
    if (issued.size >= MAX_ISSUED) return res.status(503).json({ ok: false, error: "too_many_open_jobs" });
    const pinPath = typeof b.pinPath === "string" && b.pinPath ? b.pinPath : null;
    const changed = Array.isArray(b.changed) ? b.changed : [];
    const context = Array.isArray(b.context) ? b.context : [];
    const gate = gateChange({ changed, context, pinPath });
    const ph = patchHash(b.patch);
    const made = jobs.create({ userId, ticketId: b.ticketId, blobHash: ph, pinPath, language: b.language, payload: { patch: b.patch, changed } });
    if (!made.ok) return res.status(400).json({ ok: false, error: made.reason, at: made.at });
    issued.set(made.job.id, { userId, ticketId: b.ticketId, patch: b.patch, changed, pinPath, gate, language: b.language ?? null, expiresAt: made.job.expiresAt, receipted: false });
    res.json({ ok: true, job: made.job, token: made.token, gate, patchHash: ph, ttlSec: JOB_TTL_SEC });
  });

  // The member's browser redeems the token once to receive the job.
  app.post("/api/concord-code/jobs/:id/redeem", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res) || !runnerOn(res)) return;
    const r = jobs.redeem(String(req.params.id), req.body?.token, userId);
    if (!r.ok) return res.status(r.reason === "no_job" || r.reason === "not_owner" ? 404 : 409).json({ ok: false, error: r.reason });
    res.json({ ok: true, job: r.job });
  });

  // The browser reports its run; the server checks it against the job it issued,
  // writes one audit line and returns the signed change receipt.
  app.post("/api/concord-code/jobs/:id/receipt", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res)) return;
    sweep();
    const j = issued.get(String(req.params.id));
    if (!j || j.userId !== userId) return res.status(404).json({ ok: false, error: "no_job" });
    if (j.receipted) return res.status(409).json({ ok: false, error: "receipt_already_issued" });
    const device = req.body?.device ?? null;
    const outcome = device?.fixed?.ran === true ? (device.fixed.failed === 0 ? "passed" : "failed") : "unavailable";
    const audit = acceptDeviceRun(db, { userId, codeSha: codeSha(j.patch), ticketId: j.ticketId, language: j.language ?? device?.language, outcome, deviceMs: device?.elapsedMs }, env);
    if (!audit.ok) return res.status(409).json({ ok: false, error: audit.reason, reason: audit.message });
    const receipt = composeChangeReceipt({ ticketId: j.ticketId, patch: j.patch, pinPath: j.pinPath ?? undefined, gate: j.gate, device, edits: j.changed });
    j.receipted = true;
    res.json({ ok: true, receipt, check: verifyChangeReceipt(receipt), auditId: audit.auditId });
  });

  // ── Batch suite on the member's device (CC-RV-02, browser half) ──────────
  // What the server issued per suite job: the batch, the hash of the edits it
  // handed out and (optionally) the diff hash. One report per job.
  const suites = new Map();
  const sweepSuites = () => { const t = now(); for (const [id, s] of suites) if (t >= s.expiresAt) suites.delete(id); };
  const files = (v) => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) return null;
    const out = [];
    for (const f of v) {
      if (!f || typeof f.path !== "string" || !f.path || typeof f.content !== "string") return null;
      out.push({ path: f.path, content: f.content });
    }
    return out;
  };

  // Body: { edits: [{path, content}], context?: [{path, content}], testFiles: [path], diff?, language? }
  // edits = the batch's changed files (hashed); context = unchanged files the suite needs.
  app.post("/api/concord-code/batches/:id/suite-job", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res) || !runnerOn(res)) return;
    sweep(); sweepSuites();
    const batchId = String(req.params.id);
    const b = db.prepare("SELECT status FROM cc_batches WHERE id = ? AND user_id = ?").get(batchId, userId);
    if (!b) return res.status(404).json({ ok: false, error: "no_batch" });
    if (b.status !== "held") return res.status(409).json({ ok: false, error: "batch_not_held", status: b.status });
    const body = req.body || {};
    const edits = files(body.edits), context = files(body.context);
    if (!edits?.length) return res.status(400).json({ ok: false, error: "edits_required" });
    if (!context) return res.status(400).json({ ok: false, error: "bad_context" });
    const testFiles = Array.isArray(body.testFiles) ? [...new Set(body.testFiles.filter((p) => typeof p === "string" && p))] : [];
    if (!testFiles.length) return res.status(400).json({ ok: false, error: "tests_required" });
    const have = new Set([...edits, ...context].map((f) => f.path));
    const missing = testFiles.filter((p) => !have.has(p));
    if (missing.length) return res.status(400).json({ ok: false, error: "test_file_missing", missing });
    if (suites.size >= MAX_ISSUED) return res.status(503).json({ ok: false, error: "too_many_open_jobs" });
    const editsHash = patchHashOf(edits);
    const diffHash = typeof body.diff === "string" && body.diff ? patchHash(body.diff) : null;
    const language = typeof body.language === "string" ? body.language : null;
    const made = jobs.create({ userId, ticketId: `batch:${batchId}`, blobHash: editsHash, language, payload: { batchId, edits, context, testFiles } });
    if (!made.ok) return res.status(400).json({ ok: false, error: made.reason, at: made.at });
    suites.set(made.job.id, { userId, batchId, editsHash, diffHash, language, expiresAt: made.job.expiresAt, reported: false });
    res.json({ ok: true, job: { id: made.job.id, expiresAt: made.job.expiresAt }, token: made.token, patchHash: editsHash, diffHash, ttlSec: JOB_TTL_SEC });
  });

  // The browser reports its suite run. The judge (batch-suite.js) compares it
  // with the hash the SERVER issued; the batch becomes ready, returns its
  // tickets to the lanes, or stays held. One audit line, no code in it.
  app.post("/api/concord-code/batches/:id/suite-report", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res)) return;
    sweepSuites();
    const s = suites.get(String(req.body?.jobId ?? ""));
    if (!s || s.userId !== userId || s.batchId !== String(req.params.id)) return res.status(404).json({ ok: false, error: "no_job" });
    if (s.reported) return res.status(409).json({ ok: false, error: "report_already_received" });
    const report = req.body?.report && typeof req.body.report === "object" && !Array.isArray(req.body.report) ? req.body.report : null;
    const counted = report?.execution === "DEVICE_EXECUTED" && Number.isInteger(report.total) && Number.isInteger(report.failed);
    const outcome = !counted ? "unavailable" : report.total > 0 && report.failed === 0 ? "passed" : "failed";
    const audit = acceptDeviceRun(db, { userId, codeSha: s.editsHash, ticketId: `batch:${s.batchId}`, language: s.language ?? undefined, outcome, deviceMs: report?.elapsedMs }, env);
    if (!audit.ok) return res.status(409).json({ ok: false, error: audit.reason, reason: audit.message });
    s.reported = true;
    const r = settleBatch(db, { userId, batchId: s.batchId, patchHash: s.editsHash, diffHash: s.diffHash, report });
    if (!r.ok) return res.status(409).json({ ok: false, error: r.reason, status: r.status ?? null });
    res.json({
      ok: true, status: r.status, verdict: r.verdict ?? null, why: r.why ?? null, pending: r.pending ?? [],
      patchHash: s.editsHash, attestedBy: "client", label: DEVICE_LABEL, auditId: audit.auditId,
    });
  });

  // Anyone signed in can check a receipt they were handed.
  app.post("/api/concord-code/receipts/verify", (req, res) => {
    if (!member(req, res) || !pipelineOn(res)) return;
    const receipt = req.body?.receipt;
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return res.status(400).json({ ok: false, error: "receipt_required" });
    let check;
    try { check = verifyChangeReceipt(receipt); } catch { check = { valid: false, reason: "malformed_receipt" }; }
    res.json({ ok: true, check });
  });

  return { issued, jobs, sweep, suites };
}
