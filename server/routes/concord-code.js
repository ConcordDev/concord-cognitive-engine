// Concord Code routes: pipeline status, runner policy, device job, change receipt.
//
// Every route needs a signed-in member. Every flag is read for the caller
// (flags.js codeFlagFor): on for everyone, or on for the owner alone under the
// owner preview. Everything except /status answers 404
// unless CONCORD_CODE_PIPELINE is on for the caller; the job and receipt routes also need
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
import { codeFlag, codeFlagFor, CODE_FLAG_NAMES } from "../lib/concord-code/flags.js";
import { createRequest, openTicket, listTickets, listEvents, tablesReady, getTicket, appendEvent } from "../lib/concord-code/ledger.js";
import { readPinSources, workspaceOf, pinLanguageOf, redCheckDescriptor, readProjectState, sha256Hex } from "../lib/concord-code/pin-sources.js";
import { createProposal, approveProposal, getProposal } from "../lib/code-push-governance.js";
import { planTickets } from "../lib/concord-code/planner.js";
import { runnerPolicy, acceptDeviceRun, codeSha } from "../lib/concord-code/runner-policy.js";
import { createDeviceJobStore, JOB_TTL_SEC } from "../lib/concord-code/device-job.js";
import { patchHash, composeChangeReceipt, verifyChangeReceipt } from "../lib/concord-code/receipts.js";
import { gateChange } from "../lib/concord-code/gates.js";
import { patchHashOf } from "../lib/concord-code/project-apply.js";
import { settleBatch } from "../lib/concord-code/lanes.js";
import { DEVICE_LABEL } from "../lib/concord-code/receipts.js";
import { lanePatchesOfRun, projectFiles, MAX_FILE_BYTES } from "../lib/concord-code/lane-tools.js";
import { isTestPath } from "../domains/code-proof.js";

const MAX_ISSUED = 10_000;

/**
 * The env as it applies to one user: every CONCORD_CODE_* flag that is on for
 * this user (codeFlagFor) reads "1", every other one "0". Everything else,
 * including the device-runner kill switch, is passed through unchanged.
 */
export function envForUser(env, userId) {
  const out = { ...env };
  for (const n of CODE_FLAG_NAMES) out[`CONCORD_CODE_${n}`] = codeFlagFor(n, userId, env) ? "1" : "0";
  return out;
}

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
export function mountConcordCodeRoutes({ app, db, env = process.env, jobs = createDeviceJobStore({ db }), now = () => Math.floor(Date.now() / 1000), model = null, workspace = () => workspaceOf(globalThis._concordSTATE), lensAction = (key) => globalThis.__concordLensActions?.get?.(key), runLensFor = (...a) => globalThis.__concordRunLensFor?.(...a) }) {
  // What the server issued per job id (the patch, its gate and its owner) lives
  // with the job until it expires, so the receipt is checked against the
  // server's copy. With migration 535 that is a row, and a backend restart
  // between "Run pin" and the device's receipt loses nothing.
  const sweep = () => { jobs.sweep(); };
  const member = (req, res) => {
    const id = req.user?.id;
    if (!id) { res.status(401).json({ ok: false, error: "auth_required" }); return null; }
    return String(id);
  };
  const pipelineOn = (res, userId) => {
    if (codeFlagFor("PIPELINE", userId, env)) return true;
    res.status(404).json({ ok: false, error: "pipeline_off" });
    return false;
  };
  const runnerOn = (res, userId) => {
    const s = status(envForUser(env, userId));
    if (s.runner) return true;
    res.status(409).json({ ok: false, error: "runner_off", reason: s.reason });
    return false;
  };

  app.get("/api/concord-code/status", (req, res) => {
    const userId = member(req, res);
    if (!userId) return;
    res.json(status(envForUser(env, userId)));
  });

  // ── Ask, streamed ────────────────────────────────────────────────────────
  // POST { projectId, message, history?, mentionedFiles? } → text/event-stream:
  //   event: context  { contextFiles, missingFiles, filesIndexed, retrieval }
  //   event: delta    { text }   (zero or more; a model that cannot stream sends none)
  //   event: done     the code.codebase-chat result, exactly as /api/lens/run's
  //                   lens action returns it ({ ok, result } or { ok:false, error, message })
  // Behind CONCORD_CODE_ASK_STREAM (404 when off, so the client uses the
  // non-streaming macro). Closing the request cancels the model call.
  app.post("/api/concord-code/ask/stream", async (req, res) => {
    const userId = member(req, res);
    if (!userId) return;
    if (!codeFlagFor("ASK_STREAM", userId, env)) return res.status(404).json({ ok: false, error: "ask_stream_off" });
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const params = {
      projectId: String(b.projectId || ""),
      message: String(b.message || ""),
      ...(Array.isArray(b.history) ? { history: b.history.slice(-8) } : {}),
      ...(Array.isArray(b.mentionedFiles) ? { mentionedFiles: b.mentionedFiles.slice(0, 32).map(String) } : {}),
    };
    if (!params.projectId || !params.message.trim()) return res.status(400).json({ ok: false, error: "projectId + message required" });
    const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    });
    res.flushHeaders?.();
    const send = (event, data) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // A comment line now and then keeps proxies from closing a quiet stream
    // while a big model is still thinking. It carries no data.
    const keepAlive = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(": keep-alive\n\n"); }, 15000);
    keepAlive.unref?.();
    try {
      const raw = await runLensFor(req, "code", "codebase-chat", params, {
        stream: {
          onDelta: (text) => send("delta", { text }),
          onContext: (c) => send("context", c),
          signal: ac.signal,
        },
      });
      if (raw == null) send("done", { ok: false, error: "unavailable", message: "Ask is not available on this server." });
      else {
        const { status: _s, ...body } = raw;
        send("done", body);
      }
    } catch (e) {
      send("done", { ok: false, error: "ask_failed", message: `Ask failed: ${String(e?.message || e).slice(0, 200)}` });
    } finally {
      clearInterval(keepAlive);
      if (!res.writableEnded) res.end();
    }
  });

  app.get("/api/concord-code/runner-policy", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId)) return;
    const uenv = envForUser(env, userId);
    res.json({ ok: true, flag: codeFlag("RUNNER", uenv), ...runnerPolicy(uenv) });
  });

  // Create a device job: gate the change on the server (no user code runs),
  // then hand the browser a one-time token. Body:
  //   { ticketId, patch, pinPath?, language?, changed: [{path, content}], context?: [{path, content}] }
  app.post("/api/concord-code/jobs", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !runnerOn(res, userId)) return;
    sweep();
    const b = req.body || {};
    if (typeof b.ticketId !== "string" || !b.ticketId) return res.status(400).json({ ok: false, error: "ticketId_required" });
    if (typeof b.patch !== "string" || !b.patch) return res.status(400).json({ ok: false, error: "patch_required" });
    if (jobs.openIssued() >= MAX_ISSUED) return res.status(503).json({ ok: false, error: "too_many_open_jobs" });
    const pinPath = typeof b.pinPath === "string" && b.pinPath ? b.pinPath : null;
    const changed = Array.isArray(b.changed) ? b.changed : [];
    const context = Array.isArray(b.context) ? b.context : [];
    const gate = gateChange({ changed, context, pinPath });
    const ph = patchHash(b.patch);
    const made = jobs.create({ userId, ticketId: b.ticketId, blobHash: ph, pinPath, language: b.language, payload: { patch: b.patch, changed } });
    if (!made.ok) return res.status(400).json({ ok: false, error: made.reason, at: made.at });
    jobs.setIssued(made.job.id, { ticketId: b.ticketId, patch: b.patch, changed, pinPath, gate, language: b.language ?? null });
    res.json({ ok: true, job: made.job, token: made.token, gate, patchHash: ph, ttlSec: JOB_TTL_SEC });
  });

  // The member's browser redeems the token once to receive the job.
  app.post("/api/concord-code/jobs/:id/redeem", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !runnerOn(res, userId)) return;
    const r = jobs.redeem(String(req.params.id), req.body?.token, userId);
    if (!r.ok) return res.status(r.reason === "no_job" || r.reason === "not_owner" ? 404 : 409).json({ ok: false, error: r.reason });
    res.json({ ok: true, job: r.job });
  });

  // The browser reports its run; the server checks it against the job it issued,
  // writes one audit line and returns the signed change receipt.
  app.post("/api/concord-code/jobs/:id/receipt", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId)) return;
    sweep();
    const j = jobs.issued(String(req.params.id));
    if (!j || j.userId !== userId) return res.status(404).json({ ok: false, error: "no_job" });
    if (j.receipted) return res.status(409).json({ ok: false, error: "receipt_already_issued" });
    if (j.kind === "pin_red") return res.status(409).json({ ok: false, error: "red_check_has_no_receipt" });
    const device = req.body?.device ?? null;
    const outcome = device?.fixed?.ran === true ? (device.fixed.failed === 0 ? "passed" : "failed") : "unavailable";
    const audit = acceptDeviceRun(db, { userId, codeSha: codeSha(j.patch), ticketId: j.ticketId, language: j.language ?? device?.language, outcome, deviceMs: device?.elapsedMs }, envForUser(env, userId));
    if (!audit.ok) return res.status(409).json({ ok: false, error: audit.reason, reason: audit.message });
    const receipt = composeChangeReceipt({ ticketId: j.ticketId, patch: j.patch, pinPath: j.pinPath ?? undefined, gate: j.gate, device, edits: j.changed });
    if (!jobs.markReceipted(String(req.params.id))) return res.status(409).json({ ok: false, error: "receipt_already_issued" });
    const ticket = j.kind === "pin" ? recordPin(j, receipt) : null;
    res.json({ ok: true, receipt, check: verifyChangeReceipt(receipt), auditId: audit.auditId, ...(ticket ? { ticket } : {}) });
  });

  // ── A ticket's pin, run on the member's device (CC-RV-01 from the board) ──
  // The pin runs on files the SERVER reads from the member's Concord project:
  // the target file as committed at HEAD (pristine), as saved now (the fix), and
  // the pin test as saved now. The browser redeems the job, runs the pin twice
  // (must fail on pristine, must pass on the fix), and reports to /receipt above.
  // Only a receipt that says DEVICE_EXECUTED with the pin held moves the ticket
  // to VERIFIED; the board shows it as "ran on your device", client-attested.
  const PINNABLE = ["OPEN", "REOPENED", "FIXED_PENDING_VERIFY"];
  function recordPin(j, receipt) {
    if (!tablesReady(db)) return null;
    const held = receipt.execution === "DEVICE_EXECUTED" && receipt.device?.pinHeld === true;
    const digest = receipt.signature?.digest || null;
    const pin = {
      held, execution: receipt.execution, refused: receipt.deviceRefused ?? null,
      path: j.path, pin_path: j.pinPath, head: j.headId, patch_hash: receipt.patchHash, receipt_digest: digest,
      // What was verified, file by file: apply and push refuse files that changed since.
      pristine_sha: j.shas?.pristine ?? null, fixed_sha: j.shas?.fixed ?? null, pin_sha: j.shas?.pin ?? null,
    };
    let w = appendEvent(db, { ticketId: j.ticketId, userId: j.userId, kind: "pin", data: { pin } });
    if (!w.ok) return null;
    if (held) {
      if (w.ticket.status !== "FIXED_PENDING_VERIFY") {
        w = appendEvent(db, { ticketId: j.ticketId, userId: j.userId, kind: "status", data: { status: "FIXED_PENDING_VERIFY", patch_hash: receipt.patchHash } });
      }
      if (w.ok) w = appendEvent(db, { ticketId: j.ticketId, userId: j.userId, kind: "receipt", data: { status: "VERIFIED", verification: "DEVICE_EXECUTED", receipt_id: digest, patch_hash: receipt.patchHash } });
    }
    return w.ok ? { id: w.ticket.id, status: w.ticket.status } : null;
  }

  // The checks a pin job and a red check share. Answers the request and returns
  // null on any refusal.
  function pinPrecheck(req, res, { requireChange }) {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !runnerOn(res, userId) || !ledgerReady(res)) return null;
    sweep();
    const t = getTicket(db, String(req.params.id), userId);
    if (!t) { res.status(404).json({ ok: false, error: "no_ticket" }); return null; }
    if (!PINNABLE.includes(t.status)) { res.status(409).json({ ok: false, error: "ticket_not_pinnable", status: t.status }); return null; }
    const b = req.body || {};
    // The pin reads a Concord project. A ticket planned against a GitHub repo has
    // no project to read, and a ticket planned against one project is not pinned
    // with another project's files.
    if (t.repo_kind === "github") { res.status(409).json({ ok: false, error: "pin_concord_projects_only" }); return null; }
    if (t.repo_kind === "concord" && t.repo_id && String(t.repo_id) !== String(b.projectId ?? "")) { res.status(409).json({ ok: false, error: "wrong_project" }); return null; }
    const language = pinLanguageOf(b.path);
    if (!language) { res.status(400).json({ ok: false, error: "unsupported_language" }); return null; }
    if (pinLanguageOf(b.pinPath) !== language) { res.status(400).json({ ok: false, error: "pin_language_mismatch" }); return null; }
    const src = readPinSources(workspace(), { userId, projectId: b.projectId, path: b.path, pinPath: b.pinPath, requireChange });
    if (!src.ok) { res.status(src.reason === "no_project" ? 404 : 409).json({ ok: false, error: src.reason }); return null; }
    if (jobs.openIssued() >= MAX_ISSUED) { res.status(503).json({ ok: false, error: "too_many_open_jobs" }); return null; }
    return { userId, t, language, src, path: String(b.path), pinPath: String(b.pinPath) };
  }

  // Body: { projectId, path, pinPath }
  app.post("/api/concord-code/tickets/:id/pin-job", (req, res) => {
    const p = pinPrecheck(req, res, { requireChange: true });
    if (!p) return;
    const { userId, t, language, src, path, pinPath } = p;
    const changed = [{ path, content: src.fixed }, { path: pinPath, content: src.pinTest }];
    const gate = gateChange({ changed, context: [], pinPath });
    const ph = patchHash(src.change);
    const made = jobs.create({ userId, ticketId: t.id, blobHash: ph, pinPath, language, payload: { kind: "pin", path, pinPath, language, pristine: src.pristine, fixed: src.fixed, pinTest: src.pinTest } });
    if (!made.ok) return res.status(400).json({ ok: false, error: made.reason, at: made.at });
    jobs.setIssued(made.job.id, { ticketId: t.id, patch: src.change, changed, pinPath, gate, language, kind: "pin", path, headId: src.headId, shas: src.shas });
    res.json({ ok: true, job: made.job, token: made.token, gate, patchHash: ph, headId: src.headId, ttlSec: JOB_TTL_SEC });
  });

  // ── The red check: does the pin fail on the committed code? ──────────────
  // Run before (or without) a fix: the browser runs the pin once, against the
  // file at the project's last commit. The result is recorded on the ticket as a
  // device observation ("ran on your device", client-attested). It is not a
  // receipt and moves no status: only a held pin on a fix verifies a ticket.
  // Body: { projectId, path, pinPath }
  app.post("/api/concord-code/tickets/:id/pin-red-job", (req, res) => {
    const p = pinPrecheck(req, res, { requireChange: false });
    if (!p) return;
    const { userId, t, language, src, path, pinPath } = p;
    const descriptor = redCheckDescriptor({ path, pinPath, headId: src.headId, shas: src.shas });
    const ph = patchHash(descriptor);
    const made = jobs.create({ userId, ticketId: t.id, blobHash: ph, pinPath, language, payload: { kind: "pin_red", path, pinPath, language, pristine: src.pristine, pinTest: src.pinTest } });
    if (!made.ok) return res.status(400).json({ ok: false, error: made.reason, at: made.at });
    jobs.setIssued(made.job.id, { ticketId: t.id, patch: descriptor, pinPath, language, kind: "pin_red", path, headId: src.headId, shas: src.shas });
    res.json({ ok: true, job: made.job, token: made.token, patchHash: ph, headId: src.headId, ttlSec: JOB_TTL_SEC });
  });

  // Body: { device: { execution:"DEVICE_EXECUTED", runner:"browser", language, pinPath, patchHash, pristine:{ran,total,passed,failed}, elapsedMs } }
  app.post("/api/concord-code/jobs/:id/red-report", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    sweep();
    const j = jobs.issued(String(req.params.id));
    if (!j || j.userId !== userId || j.kind !== "pin_red") return res.status(404).json({ ok: false, error: "no_job" });
    if (j.receipted) return res.status(409).json({ ok: false, error: "already_reported" });
    const d = req.body?.device;
    const int = (v) => Number.isInteger(v) && v >= 0;
    if (!d || d.execution !== "DEVICE_EXECUTED" || d.runner !== "browser") return res.status(400).json({ ok: false, error: "not_device_executed" });
    if (d.patchHash !== patchHash(j.patch)) return res.status(409).json({ ok: false, error: "patch_mismatch" });
    if (d.pinPath !== j.pinPath) return res.status(409).json({ ok: false, error: "pin_path_mismatch" });
    const leg = d.pristine;
    if (!leg || typeof leg.ran !== "boolean" || !int(leg.total) || !int(leg.passed) || !int(leg.failed) || leg.passed + leg.failed > leg.total) {
      return res.status(400).json({ ok: false, error: "malformed_leg" });
    }
    const fails = leg.ran && leg.total > 0 && leg.failed >= 1;
    const audit = acceptDeviceRun(db, { userId, codeSha: codeSha(j.patch), ticketId: j.ticketId, language: j.language, outcome: leg.ran ? (leg.failed === 0 ? "passed" : "failed") : "unavailable", deviceMs: d.elapsedMs }, envForUser(env, userId));
    if (!audit.ok) return res.status(409).json({ ok: false, error: audit.reason, reason: audit.message });
    if (!jobs.markReceipted(String(req.params.id))) return res.status(409).json({ ok: false, error: "already_reported" });
    const red = {
      fails, ran: leg.ran, total: leg.total, passed: leg.passed, failed: leg.failed,
      execution: "DEVICE_EXECUTED", attested_by: "client",
      path: j.path, pin_path: j.pinPath, head: j.headId, pristine_sha: j.shas.pristine, pin_sha: j.shas.pin,
    };
    const w = appendEvent(db, { ticketId: j.ticketId, userId, kind: "pin_red", data: { pin_red: red } });
    if (!w.ok) return res.status(409).json({ ok: false, error: w.reason || "not_recorded" });
    res.json({ ok: true, red, label: DEVICE_LABEL, auditId: audit.auditId, ticket: { id: w.ticket.id, status: w.ticket.status } });
  });

  // ── Ship a verified fix: commit it to the project, or push it to GitHub ──
  // Only a VERIFIED ticket, and only the exact files its held pin ran on: the
  // pin event recorded their sha256 (fixed file + pin test); a file changed
  // since is refused. Applying commits through the code lens's own git actions.
  // Pushing is the governed proposal path (lib/code-push-governance.js): a
  // proposal from what GitHub had to the verified content, onto a NEW branch,
  // pushed only when the member approves it, with their own GitHub connection.
  function verifiedPin(t, userId) {
    if (t.status !== "VERIFIED") return { error: "not_verified", status: t.status };
    const ev = listEvents(db, t.id, userId).filter((e) => e.kind === "pin" && e.data?.pin?.held === true).pop();
    const pin = ev?.data?.pin;
    if (!pin) return { error: "no_held_pin" };
    if (!pin.fixed_sha || !pin.pin_sha) return { error: "verified_before_shas_were_kept" };
    return { pin };
  }
  function shipPrecheck(req, res) {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return null;
    const t = getTicket(db, String(req.params.id), userId);
    if (!t) { res.status(404).json({ ok: false, error: "no_ticket" }); return null; }
    const b = req.body || {};
    if (t.repo_kind === "github") { res.status(409).json({ ok: false, error: "concord_projects_only" }); return null; }
    if (t.repo_kind === "concord" && t.repo_id && String(t.repo_id) !== String(b.projectId ?? "")) { res.status(409).json({ ok: false, error: "wrong_project" }); return null; }
    const v = verifiedPin(t, userId);
    if (v.error) { res.status(409).json({ ok: false, error: v.error, ...(v.status ? { status: v.status } : {}) }); return null; }
    // A lane's fix ships only after the project's tests passed on it on the
    // member's device (the batch suite, CC-RV-02): its batch must be `ready`.
    // The pin proves the ticket's bug is fixed; the suite proves nothing else broke.
    if (t.batch_id) {
      const batch = db.prepare("SELECT status FROM cc_batches WHERE id = ? AND user_id = ?").get(String(t.batch_id), String(userId));
      if (batch?.status !== "ready") { res.status(409).json({ ok: false, error: "suite_not_passed", batch_id: String(t.batch_id), batch_status: batch?.status ?? null }); return null; }
    }
    const { pin } = v;
    const st = readProjectState(workspace(), { userId, projectId: b.projectId, paths: [pin.path, pin.pin_path] });
    if (!st.ok) { res.status(st.reason === "no_project" ? 404 : 409).json({ ok: false, error: st.reason }); return null; }
    const changed = [[pin.path, pin.fixed_sha], [pin.pin_path, pin.pin_sha]]
      .filter(([p, h]) => st.contents[p] == null || sha256Hex(st.contents[p]) !== h).map(([p]) => p);
    if (changed.length) { res.status(409).json({ ok: false, error: "changed_since_verified", paths: changed }); return null; }
    return { userId, t, pin, st, projectId: String(b.projectId), b };
  }

  // Body: { projectId }
  app.post("/api/concord-code/tickets/:id/apply", async (req, res) => {
    const c = shipPrecheck(req, res);
    if (!c) return;
    const { userId, t, pin, st, projectId } = c;
    const mine = [pin.path, pin.pin_path];
    const others = st.uncommitted.filter((p) => !mine.includes(p));
    if (others.length) return res.status(409).json({ ok: false, error: "other_changes_pending", paths: others });
    const toCommit = mine.filter((p) => st.uncommitted.includes(p));
    if (!toCommit.length) return res.status(409).json({ ok: false, error: "nothing_to_commit" });
    const stage = lensAction("code.git-stage"), commit = lensAction("code.git-commit");
    if (typeof stage !== "function" || typeof commit !== "function") return res.status(503).json({ ok: false, error: "code_lens_unavailable" });
    const ctx = { actor: { userId }, userId, db };
    const blank = { id: null, data: {}, meta: {} };
    const s1 = await stage(ctx, blank, { projectId, paths: toCommit });
    if (!s1?.ok) return res.status(409).json({ ok: false, error: "stage_failed", detail: s1?.error ?? null });
    const receiptId = String(pin.receipt_digest || "");
    const message = `${t.title} [${t.id}]; pin held on your device, receipt ${receiptId.slice(0, 16)}`;
    const c1 = await commit(ctx, blank, { projectId, message });
    if (!c1?.ok) return res.status(409).json({ ok: false, error: "commit_failed", detail: c1?.error ?? null });
    const made = c1.result?.commit || {};
    const applied = { commit_id: made.id ?? null, number: made.number ?? null, paths: toCommit, receipt_id: receiptId, project_id: projectId };
    const w = appendEvent(db, { ticketId: t.id, userId, kind: "applied", data: { applied } });
    res.json({ ok: true, applied, ticket: w.ok ? { id: w.ticket.id, status: w.ticket.status } : null });
  });

  const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
  // Body: { projectId, branchName? }
  app.post("/api/concord-code/tickets/:id/push-proposal", (req, res) => {
    const c = shipPrecheck(req, res);
    if (!c) return;
    const { userId, t, pin, st, b } = c;
    if (!st.remote) return res.status(409).json({ ok: false, error: "no_github_remote" });
    if (!st.remote.baseRef) return res.status(409).json({ ok: false, error: "no_base_ref" });
    const branchName = typeof b.branchName === "string" && b.branchName.trim() ? b.branchName.trim() : `concord-code/${t.id.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`;
    if (!BRANCH_RE.test(branchName) || branchName.includes("..") || branchName.endsWith("/") || branchName.endsWith(".lock")) return res.status(400).json({ ok: false, error: "invalid_branch_name" });
    if (branchName === st.remote.baseRef || branchName === st.remote.defaultBranch) return res.status(409).json({ ok: false, error: "branch_is_base" });
    const edits = [pin.path, pin.pin_path]
      .map((p) => ({ filename: p, before: typeof st.remote.base[p] === "string" ? st.remote.base[p] : "", after: st.contents[p], reason: `${t.title} (${t.id}, pin held on device)` }))
      .filter((e) => e.after !== e.before);
    if (!edits.length) return res.status(409).json({ ok: false, error: "nothing_to_push" });
    // Opt-in: a pull request into the base branch, opened only after every file lands.
    // Its body says what the receipt says and no more (a device run, client-attested).
    const pullRequest = b.openPullRequest === true ? {
      title: `${t.title} (${t.id})`.slice(0, 250),
      body: [
        `Concord Code ticket ${t.id}: ${t.title}`,
        "",
        `The pin test (\`${pin.pin_path}\`) failed on the old code and passed on this fix when it ran on the member's device${pin.receipt_digest ? `; receipt ${String(pin.receipt_digest).slice(0, 16)}` : ""}.`,
        "",
        "Files:",
        ...edits.map((e) => `- \`${e.filename}\``),
      ].join("\n"),
    } : null;
    const proposal = createProposal({ userId, repo: st.remote.repo, baseRef: st.remote.baseRef, branchName, edits, pullRequest });
    const proposed = { proposal_id: proposal.id, repo: st.remote.repo, base: st.remote.baseRef, branch: branchName, paths: edits.map((e) => e.filename), receipt_id: pin.receipt_digest ?? null, pull_request: proposal.pullRequest ?? null };
    appendEvent(db, { ticketId: t.id, userId, kind: "push_proposed", data: { push_proposed: proposed } });
    res.json({ ok: true, proposal, proposed });
  });

  // The member approves the proposal they were shown. Body: { proposalId }
  app.post("/api/concord-code/tickets/:id/push-approve", async (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const t = getTicket(db, String(req.params.id), userId);
    if (!t) return res.status(404).json({ ok: false, error: "no_ticket" });
    const proposalId = String(req.body?.proposalId || "");
    const last = listEvents(db, t.id, userId).filter((e) => e.kind === "push_proposed").pop()?.data?.push_proposed;
    if (!proposalId || !last || last.proposal_id !== proposalId) return res.status(409).json({ ok: false, error: "not_this_tickets_proposal" });
    if (!getProposal(proposalId, userId)) return res.status(404).json({ ok: false, error: "no_proposal" });
    // The GitHub connector macros, called directly with the member's own identity.
    const runMacro = async (domain, name, params) => {
      const h = lensAction(`${domain}.${name}`);
      if (typeof h !== "function") return { ok: false, error: `${domain}.${name}_unavailable` };
      return h({ actor: { userId }, userId, db }, { id: null, data: {}, meta: {} }, params);
    };
    const r = await approveProposal(proposalId, userId, runMacro, { actor: { userId }, userId, db });
    const result = r?.pushResult || r?.result?.proposal?.pushResult || null;
    const outcome = {
      proposal_id: proposalId, repo: last.repo, branch: last.branch, ok: r?.ok === true,
      error: r?.ok ? null : (r?.error || "push_failed"),
      committed: (result?.committed || []).map((x) => ({ path: x.filename, commit_sha: x.commitSha ?? null, url: x.htmlUrl ?? null })),
      conflicts: (result?.conflicts || []).map((x) => x.filename), failed: (result?.failed || []).map((x) => ({ path: x.filename, stage: x.stage, error: x.error })),
      ...(result?.pullRequest ? { pull_request: result.pullRequest } : {}),
    };
    if (r?.error !== "wrong_state") appendEvent(db, { ticketId: t.id, userId, kind: r?.ok ? "pushed" : "push_failed", data: { push: outcome } });
    res.status(r?.ok ? 200 : 409).json({ ok: r?.ok === true, push: outcome, ...(r?.status ? { status: r.status } : {}) });
  });

  // ── A lane's fix, taken into the project by the member ───────────────────
  // A lane run holds its fix on the ticket (lane_patch events, lanes/lane-tools.js);
  // it never writes the project. This route writes that fix into the member's
  // project as saved, uncommitted changes, through the code lens's own
  // files-write. The ticket stays FIXED_PENDING_VERIFY: only the pin run on the
  // member's device, with its receipt, verifies it. Body: { projectId }
  app.post("/api/concord-code/tickets/:id/take-lane-fix", async (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const t = getTicket(db, String(req.params.id), userId);
    if (!t) return res.status(404).json({ ok: false, error: "no_ticket" });
    const b = req.body || {};
    if (t.repo_kind !== "concord" || !t.repo_id) return res.status(409).json({ ok: false, error: "concord_projects_only" });
    if (String(t.repo_id) !== String(b.projectId ?? "")) return res.status(409).json({ ok: false, error: "wrong_project" });
    if (t.status !== "FIXED_PENDING_VERIFY") return res.status(409).json({ ok: false, error: "no_lane_fix_pending", status: t.status });
    // The fix of the run that moved the ticket to FIXED_PENDING_VERIFY.
    const events = listEvents(db, t.id, userId);
    const runId = events.filter((e) => e.kind === "status" && e.data?.status === "FIXED_PENDING_VERIFY" && typeof e.data?.run_id === "string").pop()?.data.run_id;
    const patches = runId ? lanePatchesOfRun(db, t.id, userId, runId) : [];
    if (!patches.length) return res.status(409).json({ ok: false, error: "no_lane_fix" });
    const files = projectFiles(workspace(), userId, String(b.projectId));
    if (!files) return res.status(404).json({ ok: false, error: "no_project" });
    const toWrite = [];
    const changed = [];
    for (const p of patches) {
      const now = files.get(p.path)?.content;
      if (typeof now !== "string") { changed.push(p.path); continue; }
      if (now === p.content) continue; // already taken
      if (sha256Hex(now) !== p.base_sha) changed.push(p.path);
      else toWrite.push(p);
    }
    // The file moved on since the lane read it: writing the lane's text would drop that work.
    if (changed.length) return res.status(409).json({ ok: false, error: "changed_since_lane_read", paths: changed });
    if (!toWrite.length) return res.status(409).json({ ok: false, error: "already_taken", paths: patches.map((p) => p.path) });
    const write = lensAction("code.files-write");
    if (typeof write !== "function") return res.status(503).json({ ok: false, error: "code_lens_unavailable" });
    const ctx = { actor: { userId }, userId, db };
    for (const p of toWrite) {
      const r = await write(ctx, { id: null, data: {}, meta: {} }, { projectId: String(b.projectId), path: p.path, content: p.content });
      if (!r?.ok) return res.status(409).json({ ok: false, error: "write_failed", path: p.path, detail: r?.error ?? null });
    }
    const taken = { run_id: runId, paths: toWrite.map((p) => p.path) };
    const w = appendEvent(db, { ticketId: t.id, userId, kind: "lane_fix_taken", data: { lane_fix_taken: taken } });
    res.json({ ok: true, taken, ticket: w.ok ? { id: w.ticket.id, status: w.ticket.status } : null });
  });

  // ── Hand a ticket back to the lanes ──────────────────────────────────────
  // A ticket a lane could not fix (no patch twice, or escalated past STRONG) waits
  // for a person. The member can send it back: it reopens at its current tier and
  // the lanes get their tries afresh. Nothing else leaves NEEDS_HUMAN.
  app.post("/api/concord-code/tickets/:id/reopen", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const t = getTicket(db, String(req.params.id), userId);
    if (!t) return res.status(404).json({ ok: false, error: "no_ticket" });
    if (t.status !== "NEEDS_HUMAN") return res.status(409).json({ ok: false, error: "not_waiting_for_a_person", status: t.status });
    const w = appendEvent(db, { ticketId: t.id, userId, kind: "status", data: { status: "OPEN", to: "OPEN", reopened_by: "member" } });
    if (!w.ok) return res.status(409).json({ ok: false, error: w.reason || "not_recorded" });
    res.json({ ok: true, ticket: { id: w.ticket.id, status: w.ticket.status } });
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

  // The suite from the server's copy of the project, so it runs on the bytes
  // that apply / push will ship. Edits = every file a batch ticket's fix
  // touched: the latest lane fix's files, which must be in the project as the
  // lane wrote them or as a held pin verified them, plus each held pin's
  // fixed file. Tests = the project's test files (code-proof isTestPath).
  // Context = the project's other source files.
  const SUITE_SOURCE_RE = /\.(py|[cm]?[jt]sx?|json)$/i;
  const SUITE_MAX_BYTES = 5_000_000;
  function suiteFromProject(userId, batchId, projectId) {
    const proj = projectFiles(workspace(), userId, projectId);
    if (!proj) return { status: 404, error: "no_project" };
    const text = (p) => { const c = proj.get(p)?.content; return typeof c === "string" ? c : null; };
    const tickets = db.prepare("SELECT id FROM cc_tickets WHERE batch_id = ? AND user_id = ? ORDER BY id").all(batchId, userId).map((r) => r.id);
    const editPaths = new Set();
    const notInProject = [];
    for (const id of tickets) {
      const t = getTicket(db, id, userId);
      if (t?.repo_kind !== "concord" || String(t.repo_id) !== projectId) return { status: 409, error: "wrong_project" };
      const events = listEvents(db, id, userId);
      const pin = events.filter((e) => e.kind === "pin" && e.data?.pin?.held === true).pop()?.data?.pin;
      if (pin?.path) editPaths.add(pin.path);
      const runId = events.filter((e) => e.kind === "status" && e.data?.status === "FIXED_PENDING_VERIFY" && typeof e.data?.run_id === "string").pop()?.data.run_id;
      for (const lp of runId ? lanePatchesOfRun(db, id, userId, runId) : []) {
        const now = text(lp.path);
        const pinned = pin && pin.path === lp.path && now !== null && sha256Hex(now) === pin.fixed_sha;
        if (now !== lp.content && !pinned) { notInProject.push(lp.path); continue; }
        editPaths.add(lp.path);
      }
    }
    if (notInProject.length) return { status: 409, error: "lane_fix_not_in_project", paths: [...new Set(notInProject)] };
    const edits = [];
    for (const path of [...editPaths].sort()) {
      const c = text(path);
      if (c === null) return { status: 409, error: "edit_file_missing", paths: [path] };
      edits.push({ path, content: c });
    }
    if (!edits.length) return { status: 409, error: "no_fix_to_test" };
    const testFiles = [...proj.keys()].filter((p) => isTestPath(p) && text(p) !== null).sort();
    if (!testFiles.length) return { status: 409, error: "no_test_files" };
    const context = [];
    let bytes = edits.reduce((n, f) => n + f.content.length, 0);
    for (const path of [...proj.keys()].sort()) {
      if (editPaths.has(path) || !SUITE_SOURCE_RE.test(path)) continue;
      const c = text(path);
      if (c === null || c.length > MAX_FILE_BYTES) continue;
      bytes += c.length;
      if (bytes > SUITE_MAX_BYTES) return { status: 413, error: "project_too_large", maxBytes: SUITE_MAX_BYTES };
      context.push({ path, content: c });
    }
    const py = testFiles.every((p) => /\.py$/i.test(p)), js = testFiles.every((p) => !/\.py$/i.test(p));
    return { edits, context, testFiles, language: py ? "python" : js ? "javascript" : null };
  }

  // Body: { projectId } (the suite from the server's copy of the project), or
  // { edits: [{path, content}], context?: [{path, content}], testFiles: [path], diff?, language? }
  // edits = the batch's changed files (hashed); context = unchanged files the suite needs.
  app.post("/api/concord-code/batches/:id/suite-job", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !runnerOn(res, userId)) return;
    sweep(); sweepSuites();
    const batchId = String(req.params.id);
    const b = db.prepare("SELECT status FROM cc_batches WHERE id = ? AND user_id = ?").get(batchId, userId);
    if (!b) return res.status(404).json({ ok: false, error: "no_batch" });
    if (b.status !== "held") return res.status(409).json({ ok: false, error: "batch_not_held", status: b.status });
    let body = req.body || {};
    if (body.projectId !== undefined) {
      const built = suiteFromProject(userId, batchId, String(body.projectId));
      if (built.error) { const { status, ...rest } = built; return res.status(status).json({ ok: false, ...rest }); }
      body = { ...built, diff: body.diff };
    }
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
    res.json({ ok: true, job: { id: made.job.id, expiresAt: made.job.expiresAt }, token: made.token, patchHash: editsHash, diffHash, ttlSec: JOB_TTL_SEC,
      ...(req.body?.projectId !== undefined ? { built: { edits: edits.map((f) => f.path), testFiles, contextFiles: context.length } } : {}) });
  });

  // The browser reports its suite run. The judge (batch-suite.js) compares it
  // with the hash the SERVER issued; the batch becomes ready, returns its
  // tickets to the lanes, or stays held. One audit line, no code in it.
  app.post("/api/concord-code/batches/:id/suite-report", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId)) return;
    sweepSuites();
    const s = suites.get(String(req.body?.jobId ?? ""));
    if (!s || s.userId !== userId || s.batchId !== String(req.params.id)) return res.status(404).json({ ok: false, error: "no_job" });
    if (s.reported) return res.status(409).json({ ok: false, error: "report_already_received" });
    const report = req.body?.report && typeof req.body.report === "object" && !Array.isArray(req.body.report) ? req.body.report : null;
    const counted = report?.execution === "DEVICE_EXECUTED" && Number.isInteger(report.total) && Number.isInteger(report.failed);
    const outcome = !counted ? "unavailable" : report.total > 0 && report.failed === 0 ? "passed" : "failed";
    const audit = acceptDeviceRun(db, { userId, codeSha: s.editsHash, ticketId: `batch:${s.batchId}`, language: s.language ?? undefined, outcome, deviceMs: report?.elapsedMs }, envForUser(env, userId));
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
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId)) return;
    const receipt = req.body?.receipt;
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return res.status(400).json({ ok: false, error: "receipt_required" });
    let check;
    try { check = verifyChangeReceipt(receipt); } catch { check = { valid: false, reason: "malformed_receipt" }; }
    res.json({ ok: true, check });
  });

  // ── Requests and tickets (CC-PL-02/03 server side) ───────────────────────
  // A request names a GitHub repo ("github", "owner/name") or a Concord project
  // ("concord", project id). Planning sends the request and the repo's file
  // list to the planner's model; the tickets it keeps go into the ledger as
  // OPEN, each with a PENDING pin spec. The server never runs a pin.
  const ledgerReady = (res) => {
    if (tablesReady(db)) return true;
    res.status(503).json({ ok: false, error: "ledger_missing" });
    return false;
  };
  // The planner's model: injected, else the member's own planner route
  // (byo-router plannerBrainChat: their BYO key, High Power, the planner model,
  // or the conscious brain). A failed call is an honest model_error.
  const plannerModel = model || ((userId) => async ({ system, user }) => {
    const { plannerBrainChat } = await import("../lib/byo-router.js");
    const r = await plannerBrainChat({ db, userId, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
    if (!r?.ok || !r.text) throw new Error(String(r?.error || "no answer from the planner model"));
    return r.text;
  });
  // Plan previews per request, until started or expired (in memory: a restart means planning again).
  const PLAN_TTL_SEC = 3600;
  const plans = new Map();
  const sweepPlans = () => { const t = now(); for (const [id, p] of plans) if (t >= p.expiresAt) plans.delete(id); };
  const reqRow = (id, userId) => db.prepare("SELECT id, repo_kind, repo_ref, request, status, created_at FROM cc_requests WHERE id = ? AND user_id = ?").get(id, userId);

  app.post("/api/concord-code/requests", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const b = req.body || {};
    const r = createRequest(db, { userId, repoKind: b.repoKind, repoRef: typeof b.repoRef === "string" ? b.repoRef.trim() : "", request: typeof b.request === "string" ? b.request.trim() : "" });
    if (!r.ok) return res.status(400).json({ ok: false, error: r.reason });
    res.json({ ok: true, request: reqRow(r.id, userId) });
  });

  app.get("/api/concord-code/requests", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const rows = db.prepare("SELECT id, repo_kind, repo_ref, request, status, created_at FROM cc_requests WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 100").all(userId);
    res.json({ ok: true, requests: rows });
  });

  // Body: { files: [{ path }] } — the repo snapshot's paths, as the member's
  // workbench holds them. The planner drops any ticket naming a path not in it.
  app.post("/api/concord-code/requests/:id/plan", async (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    if (!codeFlagFor("PLANNER", userId, env)) return res.status(409).json({ ok: false, error: "planner_off" });
    const r = reqRow(String(req.params.id), userId);
    if (!r) return res.status(404).json({ ok: false, error: "no_request" });
    const files = Array.isArray(req.body?.files) ? req.body.files.filter((f) => f && typeof f.path === "string" && f.path).slice(0, 20000).map((f) => ({ path: f.path })) : [];
    let plan;
    try {
      // The repo id carries the request id so two requests never share ticket ids.
      plan = await planTickets({ request: r.request, repo: { id: `${r.id}|${r.repo_ref}`, files }, model: plannerModel(userId), env: envForUser(env, userId) });
    } catch (e) {
      plan = { ok: false, reason: "model_error", detail: String(e?.message || e).slice(0, 300) };
    }
    if (!plan.ok) return res.json({ ok: false, reason: plan.reason, detail: plan.detail ?? null, dropped: plan.dropped ?? [] });
    // A preview: nothing is written until the member starts the tickets they kept.
    sweepPlans();
    plans.set(r.id, { userId, tickets: plan.tickets, expiresAt: now() + PLAN_TTL_SEC });
    res.json({ ok: true, tickets: plan.tickets.map((t) => ({ id: t.id, key: t.key, title: t.title, tier: t.tier, suspected_area: t.suspected_area, pin: t.pin })), dropped: plan.dropped, order: plan.order });
  });

  // A request planned straight from the GitHub repo picker names the repo as
  // "owner/name@ref tree:sha" (githubRepoRef in the board's githubSource.ts).
  const githubSourceOf = (ref) => {
    const m = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([^\s]+)(?:\s+tree:\S+)?$/.exec(String(ref || "").trim());
    return m ? { repo: m[1], ref: m[2] } : null;
  };
  // Pull a GitHub repo into a new Concord project through the member's connected
  // account (code.github-import: their own token, the pulled files as the
  // project's first commit). Lanes, pins, apply and push all work on that project.
  async function importForRequest(userId, src) {
    const imp = lensAction("code.github-import");
    if (typeof imp !== "function") return { ok: false, reason: "import_unavailable" };
    const ctx = { actor: { userId }, userId, db };
    ctx.runMacro = async (domain, name, params, c) => {
      const h = lensAction(`${domain}.${name}`);
      if (typeof h !== "function") return { ok: false, error: `${domain}.${name}_unavailable` };
      return h(c || ctx, { id: null, data: {}, meta: {} }, params);
    };
    let out;
    try { out = await imp(ctx, { id: null, data: {}, meta: {} }, { repo: src.repo, ref: src.ref }); }
    catch (e) { return { ok: false, reason: "import_failed", message: String(e?.message || e).slice(0, 300) }; }
    if (!out?.ok || !out.result?.project?.id) return { ok: false, reason: out?.error || "import_failed", message: out?.message ?? null };
    const p = out.result.project;
    return { ok: true, project: { id: String(p.id), name: p.name ?? null, number: p.number ?? null }, repo: src.repo, ref: out.result.ref ?? src.ref, imported: out.result.imported ?? 0, skipped: out.result.skipped ?? [], commit: out.result.commit ?? null };
  }

  // Start the tickets the member kept from the last plan. Body: { tickets: [{ id, title }] }.
  // Only ids from the server's own plan are accepted; the member may only retitle them.
  // Tickets planned from a GitHub repo are started on a Concord project: the repo
  // is imported first, the request is re-pointed at that project, and a failed
  // import starts nothing and says why.
  app.post("/api/concord-code/requests/:id/start", async (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const r = reqRow(String(req.params.id), userId);
    if (!r) return res.status(404).json({ ok: false, error: "no_request" });
    sweepPlans();
    const p = plans.get(r.id);
    if (!p || p.userId !== userId) return res.status(409).json({ ok: false, error: "plan_expired" });
    const picks = Array.isArray(req.body?.tickets) ? req.body.tickets : [];
    const byId = new Map(p.tickets.map((t) => [t.id, t]));
    const chosen = [];
    for (const k of picks) {
      const t = byId.get(String(k?.id ?? ""));
      const title = typeof k?.title === "string" ? k.title.trim().slice(0, 200) : "";
      if (!t || !title) return res.status(400).json({ ok: false, error: "unknown_or_untitled_ticket", id: k?.id ?? null });
      chosen.push({ ...t, title });
    }
    if (!chosen.length) return res.status(400).json({ ok: false, error: "no_tickets" });
    let repoKind = r.repo_kind, repoId = r.repo_ref, imported = null;
    if (r.repo_kind === "github") {
      const src = githubSourceOf(r.repo_ref);
      if (!src) return res.status(409).json({ ok: false, error: "bad_repo_ref" });
      const imp = await importForRequest(userId, src);
      if (!imp.ok) return res.status(409).json({ ok: false, error: "import_failed", reason: imp.reason, message: imp.message ?? null });
      // The plan may have been dropped meanwhile (another start for the same request).
      if (plans.get(r.id) !== p) return res.status(409).json({ ok: false, error: "plan_expired" });
      db.prepare("UPDATE cc_requests SET repo_kind = 'concord', repo_ref = ?, updated_at = unixepoch() WHERE id = ? AND user_id = ?").run(imp.project.id, r.id, userId);
      repoKind = "concord"; repoId = imp.project.id;
      imported = { from: `${imp.repo}@${imp.ref}`, project: imp.project, files: imp.imported, skipped: imp.skipped, commit: imp.commit };
    }
    const kept = new Set(chosen.map((t) => t.id));
    const opened = [];
    const failed = [];
    for (const t of chosen) {
      // A dependency on a ticket the member dropped is kept visible, never silently cut.
      const depends_on = t.depends_on.filter((d) => kept.has(d));
      const dropped_after = t.depends_on.filter((d) => !kept.has(d));
      const o = openTicket(db, { userId, ticket: { ...t, depends_on, dropped_after, request_id: r.id, repo_id: repoId, repo_kind: repoKind, ...(imported ? { imported_from: imported.from } : {}) } });
      if (o.ok) opened.push(t.id); else failed.push({ id: t.id, reason: o.reason });
    }
    plans.delete(r.id);
    res.json({ ok: opened.length > 0, opened, failed, ...(imported ? { imported } : {}) });
  });

  app.get("/api/concord-code/requests/:id/tickets", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    if (!reqRow(String(req.params.id), userId)) return res.status(404).json({ ok: false, error: "no_request" });
    res.json({ ok: true, tickets: listTickets(db, userId, { requestId: String(req.params.id) }) });
  });

  app.get("/api/concord-code/tickets/:id/events", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const events = listEvents(db, String(req.params.id), userId);
    if (!events.length) return res.status(404).json({ ok: false, error: "no_ticket" });
    res.json({ ok: true, events: events.map((e) => ({ ticketId: String(req.params.id), seq: e.seq, kind: e.kind, at: e.at, data: e.data })) });
  });

  app.get("/api/concord-code/batches", (req, res) => {
    const userId = member(req, res);
    if (!userId || !pipelineOn(res, userId) || !ledgerReady(res)) return;
    const rows = db.prepare("SELECT id, request_id, root_cause_group, status, created_at, updated_at FROM cc_batches WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 200").all(userId);
    const tickets = db.prepare("SELECT id, title, status FROM cc_tickets WHERE batch_id = ? AND user_id = ? ORDER BY id");
    res.json({ ok: true, batches: rows.map((b) => ({ ...b, tickets: tickets.all(b.id, userId) })) });
  });

  return { jobs, sweep, suites, plans };
}
