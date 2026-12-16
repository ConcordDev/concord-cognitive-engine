// Concord Code lane runtime (CC-PL-09).
//
// One cockpit run per ticket (surface `code_ticket`), started under the member's
// per-tier pool (budgets.js admit), held by a claim lease (claims.js), and
// grouped into batches that stay `held` until every ticket in the batch is
// FIXED_PENDING_VERIFY and the batch suite has passed on the member's device
// (batch-suite.js). Nothing here marks a ticket VERIFIED: that is the pin
// protocol's job. Nothing here runs code on a server: the suite report must say
// DEVICE_EXECUTED (batch-suite.js refuses anything else).
//
// The loop, driven by the cockpit pump (lanePumpHook):
//   1. sweep expired claims (a silent worker fails loudly: claim_failed);
//   2. reconcile live claims with their cockpit run:
//        run alive and making progress -> heartbeat the claim
//        run done, patch recorded      -> ticket FIXED_PENDING_VERIFY, claim released
//        run done, no patch recorded   -> `failure` (done_without_patch), claim released. The first time,
//                                         the ticket is retried once and the lane is told what it said;
//                                         the second time it is NEEDS_HUMAN with the lane's reason (no_patch).
//        run failed                    -> `failure` event, claim released, escalation applied
//        run missing / stalled         -> no heartbeat, so the claim expires and fails loudly
//   3. batch any open, unbatched tickets (grouping.js), then dispatch claimable
//      tickets while the pool admits them.
//
// Library + pump hook only. Flag-gated (CONCORD_CODE_PIPELINE and
// CONCORD_CODE_LANES); the boot wiring that passes the hook to the pump lands in
// the server.js wiring PR.

import crypto from "node:crypto";
import { codeFlag, codeFlagFor, ownerPreviewUserId } from "./flags.js";
import { tablesReady, appendEvent, listEvents, getTicket } from "./ledger.js";
import { claimTicket, heartbeat, releaseClaim, sweepExpired } from "./claims.js";
import { admit, usageByTier, codeTicketBudget } from "./budgets.js";
import { classifyTier, TIERS } from "./tier.js";
import { escalate } from "./escalate.js";
import { groupTickets } from "./grouping.js";
import { hasReleasedHashColumns } from "./edits-hash.js";
import { judgeBatchSuite } from "./batch-suite.js";
import { insertSteps } from "../cockpit/run-store.js";
import { deniedPath } from "./tier-policy.js";

export const SURFACE = "code_ticket";
export const LIVE_RUN = Object.freeze(["planned", "running", "verifying"]);
// A run waiting on a person, or paused with a resume time, is alive but idle on purpose.
export const WAITING_RUN = Object.freeze(["awaiting_confirm", "paused"]);
export const BATCH_STATUS = Object.freeze({ HELD: "held", READY: "ready", RETURNED: "returned" });

const nowSec = () => Math.floor(Date.now() / 1000);

/** The lane runtime runs for everyone only when both flags are on and the ledger tables exist. */
export function lanesEnabled(db, env = process.env) {
  return codeFlag("PIPELINE", env) && codeFlag("LANES", env) && tablesReady(db);
}

/**
 * Whose tickets the lanes may work: everyone's (null) when the flags are on for
 * everyone, the owner's alone under the owner preview, or nobody (false).
 */
export function laneUsers(db, env = process.env) {
  if (lanesEnabled(db, env)) return null;
  const owner = ownerPreviewUserId(env);
  if (owner && codeFlagFor("PIPELINE", owner, env) && codeFlagFor("LANES", owner, env) && tablesReady(db)) return [owner];
  return false;
}

export const MAX_LANE_FILES = 8;

/**
 * The plan a lane run follows: read the ticket's files, then propose the fix
 * (lane-step.js writes it from the whole files; lane-tools.js records it). The run
 * is done only when the fix step is done; a run that ends with no recorded patch
 * is a failure (reconcile).
 */
export function lanePlan(runId, t) {
  const paths = (Array.isArray(t.suspected_area) ? t.suspected_area : [])
    .filter((p) => typeof p === "string" && p && !deniedPath(p)).slice(0, MAX_LANE_FILES);
  if (!paths.length) return null;
  const read = `${runId}-read`;
  return [
    { id: read, goal: "Read the ticket's files", tool: "read_file", args: { paths }, expects: [{ kind: "ok" }] },
    { id: `${runId}-fix`, goal: "Write the fix", tool: "propose_patch", args: null, dependsOn: [read], expects: [{ kind: "ok" }] },
  ];
}

function cockpitReady(db) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cockpit_runs'").get(); } catch { return false; }
}

/** The tier the ticket started at: its first recorded tier, else the classifier. */
function startTier(t) {
  if (TIERS.includes(t.start_tier)) return t.start_tier;
  if (TIERS.includes(t.tier)) return t.tier;
  return classifyTier({ files: t.suspected_area || [], tags: t.tags || [], repro: (t.repro_steps || [])[0] || t.repro || "" }).tier;
}

/**
 * Re-apply the escalation rule after a failure, claim_failed or kick-back.
 * Writes an `update` with the new tier (an `update` is not counted by escalate),
 * or moves the ticket to NEEDS_HUMAN.
 */
export function applyEscalation(db, { ticketId, userId }) {
  const t = getTicket(db, ticketId, userId);
  if (!t) return { ok: false, reason: "unknown_ticket" };
  const base = startTier(t);
  const events = listEvents(db, ticketId, userId).map((e) => ({ kind: e.kind, payload: e.data || {} }));
  const r = escalate(base, events);
  const patch = {};
  if (r.tier !== t.tier) patch.tier = r.tier;
  if (r.status === "NEEDS_HUMAN" && t.status !== "NEEDS_HUMAN") patch.status = "NEEDS_HUMAN";
  if (!Object.keys(patch).length) return { ok: true, tier: r.tier, status: t.status, changed: false };
  const w = appendEvent(db, { ticketId, userId, kind: "update", data: { ...patch, escalation: r.history.at(-1) || null } });
  return w.ok ? { ok: true, tier: r.tier, status: w.ticket.status, changed: true } : w;
}

/**
 * Put every OPEN or REOPENED ticket of a member that has no batch into a held batch.
 * Grouping is grouping.js's (root cause, signature, primary file).
 */
export function formBatches(db, { userId, requestId = null, now = nowSec() } = {}) {
  if (!userId) return { ok: false, reason: "invalid_input" };
  const ids = db.prepare(
    `SELECT id FROM cc_tickets WHERE user_id = ? AND status IN ('OPEN','REOPENED') AND batch_id IS NULL ${requestId ? "AND request_id = ?" : ""} ORDER BY created_at, id`,
  ).all(...[String(userId), requestId].filter((v) => v !== null)).map((r) => r.id);
  if (!ids.length) return { ok: true, batches: [] };
  const tickets = ids.map((id) => getTicket(db, id, userId)).filter(Boolean);
  const salt = crypto.randomBytes(4).toString("hex");
  const groups = groupTickets(tickets, { scope: `${userId}|${requestId || ""}|${now}|${salt}` });
  const made = db.transaction(() => groups.map((g) => {
    db.prepare("INSERT INTO cc_batches (id, user_id, request_id, root_cause_group, status, pattern_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(g.id, String(userId), requestId, g.root_cause_group, BATCH_STATUS.HELD, g.pattern_id, now, now);
    for (const ticketId of g.ticketIds) {
      const t = tickets.find((x) => x.id === ticketId);
      const tier = TIERS.includes(t.tier) ? t.tier : startTier(t);
      appendEvent(db, { ticketId, userId, kind: "batched", data: { batch_id: g.id, tier, ...(t.start_tier ? {} : { start_tier: tier }) } });
    }
    return { id: g.id, ticketIds: g.ticketIds };
  }))();
  return { ok: true, batches: made };
}

/** Claimable tickets of a member, in batch order, that no live claim holds. */
function claimable(db, userId) {
  return db.prepare(
    `SELECT t.id, t.tier, t.batch_id FROM cc_tickets t
       JOIN cc_batches b ON b.id = t.batch_id AND b.status = 'held'
       LEFT JOIN cc_claims c ON c.ticket_id = t.id
      WHERE t.user_id = ? AND t.status IN ('OPEN','REOPENED') AND c.ticket_id IS NULL
      ORDER BY b.created_at, t.created_at, t.id`,
  ).all(String(userId));
}

/**
 * Start a cockpit run for each claimable ticket the pool admits. A refusal is a
 * queue, never a failure.
 * @param {{ userId:string, workerId:string, createRun:Function, now?:number, env?:object }} a
 * @returns {{ ok:true, started:object[], queued:object[] }}
 */
export function dispatch(db, { userId, workerId, createRun, now = nowSec(), env = process.env } = {}) {
  if (!userId || !workerId || typeof createRun !== "function") return { ok: false, reason: "invalid_input" };
  const started = [];
  const queued = [];
  // Statements prepared once per dispatch, not per ticket. Lazy, so a missing
  // cockpit table still fails inside the try that guards its use.
  let cancelRunStmt = null;
  const cancelRun = () => (cancelRunStmt ??= db.prepare("UPDATE cockpit_runs SET status = 'cancelled', status_reason = ? WHERE id = ?"));
  const setClaimRun = db.prepare("UPDATE cc_claims SET run_id = ? WHERE ticket_id = ? AND worker_id = ?");
  for (const row of claimable(db, userId)) {
    const tier = TIERS.includes(row.tier) ? row.tier : "STRONG";
    const u = usageByTier(db, userId, now);
    const a = admit({ tier, activeByTier: u.activeByTier, tokensTodayByTier: u.tokensTodayByTier, now, env });
    if (!a.ok) { queued.push({ ticketId: row.id, tier, reason: a.reason, resumeAt: a.resumeAt ?? null }); continue; }
    const t = getTicket(db, row.id, userId);
    // Lanes read a Concord project; a GitHub ticket is planned only (no lane, no claim).
    if (t?.repo_kind !== "concord" || !t.repo_id) { queued.push({ ticketId: row.id, tier, reason: "concord_projects_only" }); continue; }
    const c = claimTicket(db, { ticketId: row.id, userId, workerId, now });
    if (!c.ok) { queued.push({ ticketId: row.id, tier, reason: `claim:${c.reason}` }); continue; }
    let r;
    try {
      r = createRun(db, {
        userId, surface: SURFACE, goal: `Fix ${t.id}: ${t.title}`.slice(0, 2000), budget: codeTicketBudget(tier),
        lensContext: JSON.stringify({ ccTicketId: t.id, ccBatchId: row.batch_id, tier }),
      });
    } catch (e) { r = { ok: false, reason: "run_create_threw", error: String(e?.message || e) }; }
    if (!r?.ok || !r.run?.id) {
      releaseClaim(db, { ticketId: row.id, workerId, outcome: "run_not_started", now });
      // A run the cockpit will not start now is a queue, like a pool refusal: no run was made, nothing to count.
      queued.push({ ticketId: row.id, tier, reason: `run:${r?.reason || "unknown"}` });
      continue;
    }
    // A run with no steps would finish at once with nothing done: give it its plan, or stop it here.
    const plan = lanePlan(r.run.id, t);
    const steps = plan ? insertSteps(db, r.run.id, 1, plan) : [];
    if (steps.length !== (plan?.length ?? -1)) {
      try { cancelRun().run(plan ? "plan_not_saved" : "no_files", r.run.id); } catch { /* the claim release below is what matters */ }
      releaseClaim(db, { ticketId: row.id, workerId, outcome: "run_not_started", now });
      if (!plan) {
        // Nothing for a lane to read: no retry can change that. Say so and stop.
        markNoPatch(db, { ticketId: row.id, userId, reason: "The ticket names no file in the project for a lane to read.", tries: 0 });
      } else {
        appendEvent(db, { ticketId: row.id, userId, kind: "failure", data: { run_id: r.run.id, run_status: "cancelled", run_reason: "plan_not_saved" } });
        applyEscalation(db, { ticketId: row.id, userId });
      }
      queued.push({ ticketId: row.id, tier, reason: plan ? "run:plan_not_saved" : "no_files" });
      continue;
    }
    setClaimRun.run(r.run.id, row.id, workerId);
    started.push({ ticketId: row.id, tier, runId: r.run.id, batchId: row.batch_id });
  }
  return { ok: true, started, queued };
}

const SHA256 = /^(sha256:)?[0-9a-f]{64}$/;

/**
 * Record the patch a lane run proposed for its ticket: what the `propose_patch`
 * tool writes. Only the hash and the paths go into the ledger. A run that ends
 * `done` moves its ticket to FIXED_PENDING_VERIFY only if this run recorded one
 * (reconcile below), so a ticket never reads "Fixed" with no fix behind it.
 * @returns {{ok:true, ticket:object}|{ok:false, reason:string}}
 */
export function recordProposedPatch(db, { ticketId, userId, runId, patchHash, files = [] } = {}) {
  if (!ticketId || !userId || !runId) return { ok: false, reason: "invalid_input" };
  if (typeof patchHash !== "string" || !SHA256.test(patchHash)) return { ok: false, reason: "bad_patch_hash" };
  const paths = Array.isArray(files) ? files.filter((f) => typeof f === "string" && f).slice(0, 200) : [];
  if (!paths.length) return { ok: false, reason: "no_files" };
  return appendEvent(db, { ticketId, userId, kind: "update", data: { proposed_patch: { run_id: String(runId), patch_hash: patchHash, files: paths } } });
}

/** The patch this run recorded for the ticket, or null. */
function patchFromRun(db, ticketId, userId, runId) {
  let found = null;
  for (const e of listEvents(db, ticketId, userId)) {
    const p = e.kind === "update" ? e.data?.proposed_patch : null;
    if (p && p.run_id === runId && typeof p.patch_hash === "string") found = p;
  }
  return found;
}

/** How many tries a lane gets before an honest no-patch: the first, and one retry with its reason fed back. */
export const NO_PATCH_TRIES = 2;
export const NO_PATCH_DEFAULT_REASON = "The lane finished without proposing a fix.";

/** Lane runs that ended without a patch since the ticket was last (re)opened by a person. */
export function noPatchSinceReopen(events) {
  const out = [];
  for (const e of events) {
    const d = e.data || {};
    if (e.kind === "status" && d.to === "OPEN") out.length = 0;
    else if (e.kind === "failure" && d.run_reason === "done_without_patch") out.push(d);
  }
  return out;
}

/**
 * The end of the line for a ticket no lane can fix: NEEDS_HUMAN, with the reason
 * on the ticket. Never re-dispatched until a person reopens it.
 */
function markNoPatch(db, { ticketId, userId, reason, tries }) {
  return appendEvent(db, { ticketId, userId, kind: "status", data: { status: "NEEDS_HUMAN", no_patch: { reason: String(reason || NO_PATCH_DEFAULT_REASON).slice(0, 300), tries } } });
}

/** The lane's own words when it gave up ("no_patch: ..." from lane-step.js), else null. */
function laneSaid(db, runId) {
  try {
    const rows = db.prepare("SELECT result_json FROM cockpit_steps WHERE run_id = ? AND status = 'done' ORDER BY seq DESC").all(runId);
    for (const r of rows) {
      const s = JSON.parse(r.result_json || "null")?.summary;
      if (typeof s === "string" && s.startsWith("no_patch:")) return s.slice(9).trim().slice(0, 300) || null;
    }
  } catch { /* no steps table or bad row: say nothing */ }
  return null;
}

/**
 * Bring each live claim in line with its cockpit run. A claim is heartbeated only
 * when its run shows life: a live pump lease, progress since the last beat, or an
 * explicit wait for a person. A run that is gone or stalled gets no heartbeat, so
 * the claim expires and fails loudly at the next sweep.
 */
export function reconcile(db, { now = nowSec() } = {}) {
  const out = { beat: [], fixed: [], failed: [], silent: [] };
  if (!cockpitReady(db)) return out;
  const claims = db.prepare("SELECT * FROM cc_claims WHERE run_id IS NOT NULL ORDER BY ticket_id").all();
  const runForClaim = db.prepare("SELECT status, status_reason, lease_until, updated_at, finished_at FROM cockpit_runs WHERE id = ? AND user_id = ?");
  for (const c of claims) {
    const run = runForClaim.get(c.run_id, c.user_id);
    if (!run) { out.silent.push({ ticketId: c.ticket_id, why: "run_missing" }); continue; }
    if (run.status === "done") {
      const patch = patchFromRun(db, c.ticket_id, c.user_id, c.run_id);
      if (!patch) {
        // The run says it is done but left no patch: that is not a fix. Keep what the lane said, if anything.
        const said = laneSaid(db, c.run_id);
        appendEvent(db, { ticketId: c.ticket_id, userId: c.user_id, kind: "failure", data: { run_id: c.run_id, run_status: "done", run_reason: "done_without_patch", lane_said: said } });
        releaseClaim(db, { ticketId: c.ticket_id, workerId: c.worker_id, outcome: "run_done_without_patch", now });
        // One retry, told what it said (lane-step.js reads the failure back); then an honest no-patch.
        const tries = noPatchSinceReopen(listEvents(db, c.ticket_id, c.user_id)).length;
        if (tries >= NO_PATCH_TRIES) {
          const w = markNoPatch(db, { ticketId: c.ticket_id, userId: c.user_id, reason: said, tries });
          out.failed.push({ ticketId: c.ticket_id, runId: c.run_id, reason: "no_patch", status: w.ok ? w.ticket.status : null });
        } else {
          out.failed.push({ ticketId: c.ticket_id, runId: c.run_id, reason: "done_without_patch", retry: true });
        }
        continue;
      }
      const w = appendEvent(db, { ticketId: c.ticket_id, userId: c.user_id, kind: "status", data: { status: "FIXED_PENDING_VERIFY", run_id: c.run_id, patch_hash: patch.patch_hash } });
      releaseClaim(db, { ticketId: c.ticket_id, workerId: c.worker_id, outcome: "run_done", now });
      out.fixed.push({ ticketId: c.ticket_id, runId: c.run_id, ok: w.ok, reason: w.ok ? undefined : w.reason });
      continue;
    }
    if (run.status === "failed" || run.status === "cancelled") {
      appendEvent(db, { ticketId: c.ticket_id, userId: c.user_id, kind: "failure", data: { run_id: c.run_id, run_status: run.status, run_reason: run.status_reason || null } });
      releaseClaim(db, { ticketId: c.ticket_id, workerId: c.worker_id, outcome: `run_${run.status}`, now });
      out.failed.push({ ticketId: c.ticket_id, runId: c.run_id, escalation: applyEscalation(db, { ticketId: c.ticket_id, userId: c.user_id }) });
      continue;
    }
    const alive = WAITING_RUN.includes(run.status)
      || (LIVE_RUN.includes(run.status) && ((run.lease_until ?? 0) > now || (run.updated_at ?? 0) > c.heartbeat_at));
    if (alive && heartbeat(db, { ticketId: c.ticket_id, workerId: c.worker_id, now }).ok) out.beat.push(c.ticket_id);
    else out.silent.push({ ticketId: c.ticket_id, why: `run_${run.status}_stalled` });
  }
  return out;
}

/**
 * Decide a held batch with the device's suite report. It stays held while any
 * ticket is not fixed (FIXED_PENDING_VERIFY, or VERIFIED when the member ran
 * its pin before the suite). Then batch-suite.js judges the report:
 * a pass makes the batch `ready` (ready to propose or apply; nothing VERIFIED),
 * a failure kicks every ticket back to the lanes and the batch is `returned`.
 * `patchHash` is the hash of the batch patch as the SERVER built it; the report
 * must carry the same hash. Without it the batch stays held (patch_mismatch).
 * On release the batch records that hash (released_edits_hash) and, when given,
 * `diffHash`, the diff-text hash a change receipt carries (released_diff_hash),
 * so applying it can check the edits are the ones that passed (migration 524).
 * A VERIFIED ticket in a failed batch goes back as REOPENED (the ledger allows
 * VERIFIED -> REOPENED only); the lanes pick it up like an OPEN one.
 */
export function settleBatch(db, { userId, batchId, patchHash = "", diffHash = null, report, now = nowSec() } = {}) {
  const b = db.prepare("SELECT * FROM cc_batches WHERE id = ? AND user_id = ?").get(batchId, String(userId));
  if (!b) return { ok: false, reason: "not_found" };
  if (b.status !== BATCH_STATUS.HELD) return { ok: false, reason: "not_held", status: b.status };
  const tickets = db.prepare("SELECT id, status FROM cc_tickets WHERE batch_id = ? AND user_id = ? ORDER BY id").all(batchId, String(userId));
  const pending = tickets.filter((t) => t.status !== "FIXED_PENDING_VERIFY" && t.status !== "VERIFIED").map((t) => t.id);
  const verified = new Set(tickets.filter((t) => t.status === "VERIFIED").map((t) => t.id));
  if (!tickets.length || pending.length) return { ok: true, status: BATCH_STATUS.HELD, why: tickets.length ? "tickets_pending" : "empty_batch", pending };
  const j = judgeBatchSuite({ id: batchId, patchHash: typeof patchHash === "string" ? patchHash : "", ticketIds: tickets.map((t) => t.id) }, report, { now: () => now * 1000 });
  if (j.verdict === "not_run") return { ok: true, status: BATCH_STATUS.HELD, why: j.why, pending: [] };
  if (j.release) {
    const recorded = hasReleasedHashColumns(db);
    if (recorded) {
      db.prepare("UPDATE cc_batches SET status = ?, updated_at = ?, released_edits_hash = ?, released_diff_hash = ?, released_at = ? WHERE id = ?")
        .run(BATCH_STATUS.READY, now, patchHash, typeof diffHash === "string" && diffHash ? diffHash : null, now, batchId);
    } else {
      db.prepare("UPDATE cc_batches SET status = ?, updated_at = ? WHERE id = ?").run(BATCH_STATUS.READY, now, batchId);
    }
    return { ok: true, status: BATCH_STATUS.READY, verdict: j.verdict, releasedHashRecorded: recorded };
  }
  db.transaction(() => {
    for (const e of j.events) {
      const data = e.kind === "status" && verified.has(e.ticketId) ? { ...e.data, status: "REOPENED" } : e.data;
      appendEvent(db, { ticketId: e.ticketId, userId, kind: e.kind, data });
    }
    db.prepare("UPDATE cc_batches SET status = ?, updated_at = ? WHERE id = ?").run(BATCH_STATUS.RETURNED, now, batchId);
  })();
  for (const t of tickets) applyEscalation(db, { ticketId: t.id, userId });
  return { ok: true, status: BATCH_STATUS.RETURNED, verdict: j.verdict, why: j.why };
}

/** One lane tick across all members with lane work. Never throws. */
export function laneTick(db, { createRun, workerId = `lanes:${process.pid}`, now = nowSec(), env = process.env, onClaimFailed = null } = {}) {
  const out = { swept: [], reconciled: null, batched: 0, started: [], queued: [] };
  const only = laneUsers(db, env);
  if (only === false) return { ...out, skipped: "disabled" };
  try {
    out.swept = sweepExpired(db, { now, onFailed: onClaimFailed });
    for (const f of out.swept) applyEscalation(db, { ticketId: f.ticketId, userId: f.userId });
    out.reconciled = reconcile(db, { now });
    const users = db.prepare("SELECT DISTINCT user_id FROM cc_tickets WHERE status IN ('OPEN','REOPENED')").all().map((r) => r.user_id)
      .filter((u) => only === null || only.includes(String(u)));
    for (const userId of users) {
      out.batched += formBatches(db, { userId, now }).batches?.length || 0;
      if (typeof createRun === "function" && cockpitReady(db)) {
        const d = dispatch(db, { userId, workerId, createRun, now, env });
        out.started.push(...d.started);
        out.queued.push(...d.queued);
      }
    }
  } catch (e) { out.error = String(e?.message || e); }
  return out;
}

/** The hook the cockpit pump calls each tick (pump.js `hooks`). */
export function lanePumpHook({ createRun, env = process.env, onClaimFailed = null } = {}) {
  return ({ db, now }) => laneTick(db, { createRun, now: now ?? nowSec(), env, onClaimFailed });
}
