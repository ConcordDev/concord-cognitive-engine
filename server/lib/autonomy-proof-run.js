// server/lib/autonomy-proof-run.js
//
// One run, asked for by an admin, that shows what Concord makes by itself: a
// tested theory, a picture, a piece of music and, if asked, one use of an app.
// Then one summary with the id of each result.
//
// A step passes only when what it says it made is found in the database. A step
// that makes nothing is a failed step with its reason, and the run goes on.
// Nothing here is scheduled, and it answers only with CONCORD_PROOF_RUN=1.

import { recordRun } from "./autonomy/runs.js";

const JOB = "proof";
export const proofRunEnabled = (env = process.env) => env.CONCORD_PROOF_RUN === "1";

/** Each step is that job's own normal run, told that somebody asked for it. */
const STEPS = {
  theory: async (db) => (await import("../emergent/solver-research-cycle.js")).runSolverResearch({ db, triggered: true }),
  art: async (db) => (await import("../emergent/art-cycle.js")).runArt({ db, triggered: true }),
  music: async (db) => (await import("../emergent/music-cycle.js")).runMusic({ db, triggered: true }),
  lens: async (db) => (await import("../emergent/use-lens-cycle.js")).runUseLens({ db, triggered: true }),
};

const has = (db, sql, ...args) => Boolean(db.prepare(sql).get(...args));
const isDtu = (db, id) => has(db, "SELECT 1 FROM dtu_store WHERE id = ?", id);
const isMedia = (db, id, artifactId, kind) => has(db, "SELECT 1 FROM media_index WHERE id = ? AND media_type = ? AND size_bytes > 0", id, kind)
  && has(db, "SELECT 1 FROM creative_artifacts WHERE id = ? AND dtu_id = ?", artifactId, id);

/** What each step made, or what is missing. Paths are where an admin opens it. */
const CHECKS = {
  theory(db, r) {
    if (!["supported", "refuted"].includes(r.status)) return { missing: r.reason || r.status || "no_result" };
    if (!r.evidenceSha) return { missing: "no_solver_evidence" };
    if (!r.dtuId || !isDtu(db, r.dtuId)) return { missing: r.reason || "dtu_not_saved" };
    return { dtuId: r.dtuId, claimId: r.claimId, verdict: r.status, engine: r.engine, evidenceSha256: r.evidenceSha, open: `/dtu/${r.dtuId}` };
  },
  art: (db, r) => media(db, r, "image"),
  music(db, r) {
    const m = media(db, r, "audio");
    return m.missing || r.projectId ? { ...m, ...(m.missing ? {} : { projectId: r.projectId }) } : { missing: "project_not_saved" };
  },
  lens(db, r) {
    if (r.status !== "done") return { missing: r.reason || r.status || "no_result" };
    if (!r.outputId || !isDtu(db, r.outputId)) return { missing: "dtu_not_saved" };
    return { dtuId: r.outputId, citizenId: r.citizenId, use: r.use, open: `/dtu/${r.outputId}` };
  },
};
function media(db, r, kind) {
  if (r.status !== "done") return { missing: r.reason || r.status || "no_result" };
  if (!isMedia(db, r.mediaId, r.artifactId, kind)) return { missing: "file_not_saved" };
  return { mediaId: r.mediaId, artifactId: r.artifactId, fileHash: r.fileHash, open: `/api/media/${r.mediaId}/stream` };
}

async function step(name, db, run) {
  const from = Date.now();
  const close = (rest) => ({ step: name, ...rest, tookMs: Date.now() - from });
  try {
    const r = await run(db);
    if (!r || r.skipped) return close({ pass: false, reason: r?.skipped ? `skipped_${r.skipped}` : "no_result" });
    const { missing, ...made } = CHECKS[name](db, r);
    return close(missing ? { pass: false, reason: missing } : { pass: true, ...made });
  } catch (err) {
    const reason = err?.code === "ERR_MODULE_NOT_FOUND" ? "this_part_is_not_installed" : String(err?.message || err).slice(0, 200);
    return close({ pass: false, reason });
  }
}

/** Repairs written down as successes during the run that nobody had checked. */
async function repairCheck(db, since) {
  const { recordRepairAttempt } = await import("./repair-memory-store.js");
  // Before repairs wrote down their attempts there is nothing here to look at.
  if (typeof recordRepairAttempt !== "function") return { pass: false, reason: "repairs_do_not_record_attempts_yet" };
  const unverifiedSuccesses = db.prepare("SELECT COUNT(*) AS n FROM repair_history WHERE success = 1 AND verified = 0 AND unixepoch(created_at) >= ?").get(Math.floor(since / 1000)).n;
  return { pass: unverifiedSuccesses === 0, unverifiedSuccesses };
}

let current = null; // { startedAt, by } while a run is going

/**
 * @param {object} opts
 * @param {object} opts.db
 * @param {string} opts.by         the admin who asked
 * @param {boolean} [opts.lens]    also have a citizen use one app
 * @param {object} [opts.steps]    seam for tests
 */
export async function runProof({ db, by, lens = false, steps = STEPS }) {
  if (!proofRunEnabled()) return { ok: false, reason: "proof_run_is_off" };
  if (current) return { ok: false, reason: "already_running" };
  current = { startedAt: Date.now(), by };
  try {
    const { startedAt } = current, results = [];
    for (const name of ["theory", "art", "music", ...(lens ? ["lens"] : [])]) results.push(await step(name, db, steps[name]));
    const repairs = await repairCheck(db, startedAt);
    const pass = repairs.pass && results.every((s) => s.pass);
    const summary = { pass, by, startedAt, finishedAt: Date.now(), steps: results, repairs };
    const { id } = recordRun(db, { job: JOB, actorId: by, status: pass ? "done" : "failed", reason: pass ? null : [...results, { step: "repairs", ...repairs }].filter((s) => !s.pass).map((s) => s.step).join(","), detail: summary });
    return { ok: true, id, ...summary };
  } finally { current = null; }
}

/** The newest summary, passed or not. */
export function lastProof(db) {
  const row = db.prepare("SELECT id, detail_json FROM autonomy_runs WHERE job = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(JOB);
  return row ? { id: row.id, ...JSON.parse(row.detail_json) } : null;
}

/** POST starts a run and answers at once; GET shows the run in progress and the newest summary. */
export function mountProofRunRoutes(app, { requireRole, getDb, log = () => {}, steps }) {
  const gate = requireRole("owner", "admin", "founder");
  app.post("/api/admin/autonomy-proof-run", gate, (req, res) => {
    if (!proofRunEnabled()) return res.status(409).json({ ok: false, error: "The proof run is off. Set CONCORD_PROOF_RUN=1 to allow it." });
    if (current) return res.status(409).json({ ok: false, error: "A proof run is already going.", running: current });
    const by = String(req.user?.id || "admin"), lens = req.body?.lens === true;
    log("info", "autonomy_proof_run_started", { by, lens });
    runProof({ db: getDb(), by, lens, steps })
      .then((r) => log("info", "autonomy_proof_run_finished", { id: r.id, pass: r.pass }))
      .catch((err) => log("warn", "autonomy_proof_run_error", { error: String(err?.message || err) }));
    return res.status(202).json({ ok: true, running: current });
  });
  app.get("/api/admin/autonomy-proof-run", gate, (_req, res) => {
    try { return res.json({ ok: true, enabled: proofRunEnabled(), running: current, last: lastProof(getDb()) }); }
    catch (err) { return res.status(500).json({ ok: false, error: String(err?.message || err) }); }
  });
}
