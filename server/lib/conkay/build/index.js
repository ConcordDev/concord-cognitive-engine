// server/lib/conkay/build/index.js
//
// buildFromBrief: what the person wants → Kay's design graph → every
// applicable solver → a report of what was checked, what wasn't and why, in
// the person's units → a 3D model of the parts. Revising with answers re-plans
// from the previous graph. Builds persist per user (migration 518).

import crypto from "node:crypto";
import { planBuild, checkPlan, PLANNER_TIMEOUT_MS } from "./planner.js";
import { deterministicPlan } from "./deterministic.js";
import { buildReport, show, unitPreferences } from "./report.js";
import { openDesign } from "../index.js";
import { designIrParts } from "../cad-glb.js";
import { repairBuild, REPAIR_BUDGET_MS } from "./repair.js";
import { solidStress, SOLID_TIMEOUT_MS } from "./solid-stress.js";
import { framePoses, localPart, transformPositions } from "./place.js";
import { savedMaterialSpecs } from "./my-materials.js";

/**
 * Model call through the person's brain routing; null when unavailable.
 * Bounded at the planner timeout (180 s default, env CONKAY_BUILD_PLANNER_TIMEOUT_MS): planBuild also
 * races the call, so a provider that ignores its own timeout still cannot
 * hang a build. Budget/limit fields pass through so the planner can tell a
 * terminal budget stop from a transient failure.
 */
export async function defaultChat({ db, userId, timeoutMs = PLANNER_TIMEOUT_MS }) {
  const { brainChat } = await import("../../byo-router.js");
  const boundMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PLANNER_TIMEOUT_MS;
  return async (messages) => {
    try {
      const r = await brainChat({ db, userId, slot: "conscious", messages, opts: { temperature: 0.2, maxTokens: 12000, timeoutMs: boundMs } });
      return r?.ok
        ? { ok: true, text: r.text }
        : { ok: false, error: r?.error || "model unavailable", ...(r?.message ? { message: r.message } : {}), ...(r?.limitNotice ? { limitNotice: r.limitNotice } : {}), ...(r?.budgetReason ? { budgetReason: r.budgetReason } : {}) };
    } catch (e) { return { ok: false, error: e.message }; }
  };
}

export async function defaultLookup(query) {
  const { textbookLookup } = await import("../../openstax-lookup.js");
  return textbookLookup(query, { waitMs: 20000 });
}

/** The parts as one chat mesh artifact (metres) with a range per part. */
export function buildMesh(graph, title) {
  // A frame part is drawn along x at the origin, then turned onto the line between its joints.
  const poses = framePoses(graph.nodes);
  const turned = new Map();
  const { parts, skipped } = designIrParts({ nodes: [...graph.nodes.values()].map((n) => {
    const pose = n.geometry ? poses.get(n.id) : null;
    if (!pose) return n;
    const t = localPart(n, pose);
    turned.set(n.id, t);
    return t.local;
  }) });
  for (const p of parts) {
    const t = turned.get(p.id);
    if (t) p.positions = transformPositions(p.positions, t.cols, t.at.map((v) => v * 1000));
  }
  if (!parts.length) return { artifact: null, skipped };
  const positions = []; const indices = []; const partRanges = [];
  for (const p of parts) {
    const v0 = positions.length / 3, i0 = indices.length;
    // Design coordinates are z-up (frames, heights); the 3D view is y-up: (x, y, z) → (x, z, −y).
    for (let k = 0; k < p.positions.length; k += 3) positions.push(p.positions[k] / 1000, p.positions[k + 2] / 1000, -p.positions[k + 1] / 1000);
    for (const i of p.indices) indices.push(i + v0);
    partRanges.push({ id: p.id, v0, v1: positions.length / 3, i0, i1: indices.length, name: p.name, nodeName: p.nodeName, size_mm: p.size_mm, shape: p.shape });
  }
  // Overall size (display axes, mm) so the view frames the whole build and its grid is to scale.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < positions.length; k++) { const a = k % 3; lo[a] = Math.min(lo[a], positions[k]); hi[a] = Math.max(hi[a], positions[k]); }
  const ext = hi.map((h, a) => Math.round((h - lo[a]) * 1e4) / 10);
  return {
    artifact: {
      kind: "mesh", source: "conkay_build", title: `${title || "build"} model`, meshKind: "build-assembly",
      positions, indices, vertexCount: positions.length / 3, triangleCount: indices.length / 3,
      geometryUnits: "m", units: "mm", partRanges,
      extents_mm: { x: ext[0], y: ext[1], z: ext[2] },
      bbox_mm: { length: ext[0], height: ext[1], width: ext[2] },
    },
    skipped,
  };
}

/** Run a planned IR through every solver (and external kernels) and report. */
export async function checkBuild(ir, { text, plan, settle = true, onStage = null, deadlineMs = 0, deepMs = SOLID_TIMEOUT_MS }) {
  const stage = (name, payload) => { if (typeof onStage === "function") { try { onStage(name, payload); } catch { /* a listener never breaks a build */ } } };
  // The plan keeps the person's units; the solvers read SI.
  const ready = checkPlan(ir);
  if (!ready.ok) return { ok: false, error: "compile", errors: ready.errors };
  const opened = openDesign(ready.ir);
  if (!opened.ok) return { ok: false, error: "compile", errors: opened.errors };
  // The shape is known as soon as the design opens: send it before the
  // solvers run, so the person sees the parts while they are being checked.
  const mesh = buildMesh(opened.session.graph, ir.design?.name);
  if (mesh.artifact) stage("shape", { artifact: mesh.artifact });
  let settleStopped = null;
  if (settle) {
    try {
      const settleP = opened.session.settle();
      if (deadlineMs > 0) {
        const left = deadlineMs - Date.now();
        if (left <= 0) throw new Error("deadline exceeded before solver settle");
        let timer = null;
        await Promise.race([settleP, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("solver settle stopped at deadline")), left);
        })]).finally(() => { if (timer) clearTimeout(timer); });
      } else await settleP;
    } catch (e) {
      // Honest partial: report below carries gaps for what never ran;
      // name the deadline stop on the report after it is built.
      settleStopped = String(e?.message || e);
    }
  }
  const told = { ...plan, ir, assumptions: [...(plan?.assumptions || []), ...(ready.joined || [])] };
  let report = buildReport(opened.session, { text, plan: told });
  // The real solids in CalculiX, once the quick checks pass: a design that already fails goes back to Kay first.
  if (settle && report.verdict !== "fails" && report.verdict !== "mismatch") {
    const deepLeft = deadlineMs > 0 ? deadlineMs - Date.now() - 5_000 : deepMs;
    const deep = deepLeft <= 0
      ? { status: "not_run", reason: "deadline exceeded before the solid stress check", frames: [], rows: [] }
      : await solidStress(opened.session, { timeoutMs: Math.min(deepMs, deepLeft), onStart: () => stage("solid", {}) }).catch((e) => ({ status: "not_run", reason: `the solid stress check failed: ${e.message}`, frames: [], rows: [] }));
    if (deep) report = buildReport(opened.session, { text, plan: told, deep });
  }
  if (typeof settleStopped === "string" && settleStopped) {
    report.gaps.push({ target: "solvers", targetName: "Solver settle", reason: `partial: ${settleStopped}` });
    if (report.verdict === "passes_checked") report.verdict = "unchecked";
  }
  stage("checked", { partStatus: report.partStatus || {}, headline: report.headline || "" });
  if (mesh.skipped?.length) for (const s of mesh.skipped) report.gaps.push({ target: s.id, targetName: s.name, reason: `not drawn in 3D: ${s.reason}` });
  return { ok: true, session: opened.session, report, artifact: mesh.artifact };
}

/**
 * brief → plan → solvers → report. deps: { chat, lookup } (injected in tests;
 * defaults route through the person's model and the textbook index).
 */
export async function buildFromBrief({ brief, answers = [], previous = null, db = null, userId = null, chat = null, lookup = null, settle = true, onStage = null, timeoutMs = PLANNER_TIMEOUT_MS, repairBudgetMs = REPAIR_BUDGET_MS, deadlineMs = 0 }) {
  const text = [brief, ...answers.map((a) => a.answer)].join("\n");
  const stage = (name, payload) => { if (typeof onStage === "function") { try { onStage(name, payload); } catch { /* a listener never breaks a build */ } } };
  stage("planning", {});
  // Known families stated in full (plate/bracket, box, I-beam) are read from
  // the brief deterministically, before the planner: they build with the
  // brains off, and no model invents their geometry. A contradictory brief
  // is refused with the conflict named. Novel or incomplete briefs, and
  // revisions of a previous plan, fall through to the planner unchanged.
  if (!previous) {
    const det = deterministicPlan({ brief, answers });
    if (det && !det.ok) return det;
    if (det?.ok) {
      stage("planned", { name: det.ir?.design?.name || "", parts: (det.ir?.nodes || []).length });
      const ran = await checkBuild(det.ir, { text, plan: det, settle, onStage, deadlineMs });
      if (!ran.ok) return { ok: false, error: "compile", errors: ran.errors };
      return { ok: true, summary: det.summary, ir: det.ir, plan: det, report: ran.report, artifact: ran.artifact, session: ran.session,
        route: { kind: "deterministic", brain: null, note: "known family read from the brief; no model call" } };
    }
  }
  const model = chat || (await defaultChat({ db, userId, timeoutMs }));
  // The person's own materials (a blend they mixed, a filament they measured), usable by id in any build.
  const saved = db && userId ? savedMaterialSpecs(db, userId) : {};
  const savedMaterials = Object.keys(saved).length ? saved : null;
  const plannerBudgetMs = deadlineMs > 0 ? Math.max(1, deadlineMs - Date.now() - 5_000) : null;
  const plan = await planBuild({ brief, answers, previous,
    timeoutMs: plannerBudgetMs ? Math.min(timeoutMs, plannerBudgetMs) : timeoutMs,
    ...(plannerBudgetMs ? { budgetMs: plannerBudgetMs } : {}),
    chat: model, lookup: lookup === null ? defaultLookup : lookup, savedMaterials });
  if (!plan.ok) return plan;
  stage("planned", { name: plan.ir?.design?.name || "", parts: (plan.ir?.nodes || []).length });
  const ran = await checkBuild(plan.ir, { text, plan, settle, onStage, deadlineMs });
  if (!ran.ok) return { ok: false, error: "compile", errors: ran.errors };
  // What the solvers found goes back to Kay until it passes or she can say what stops it. A question
  // only the person can answer comes first: no point sizing around a missing fact.
  const waiting = plan.questions.some((q) => q.blocking);
  const repairMs = deadlineMs > 0 ? Math.min(repairBudgetMs, deadlineMs - Date.now()) : repairBudgetMs;
  const best = waiting || !(repairMs > 0) ? { plan, ran, repair: null } : await repairBuild({
    first: { plan, ran }, onStage: stage, budgetMs: repairMs,
    revise: async (previousIr, findings, left) => {
      const next = await planBuild({ brief, answers, previous: previousIr, findings, budgetMs: left, timeoutMs, chat: model, lookup: lookup === null ? defaultLookup : lookup, savedMaterials });
      return next.ok ? { ...next, sources: [...plan.sources, ...next.sources], summary: next.summary || plan.summary } : next;
    },
    check: (next) => checkBuild(next.ir, { text, plan: next, settle, onStage, deadlineMs }),
  });
  if (best.repair) best.ran.report.repair = best.repair;
  return { ok: true, summary: best.plan.summary, ir: best.plan.ir, plan: best.plan, report: best.ran.report, artifact: best.ran.artifact, session: best.ran.session,
    route: { kind: "planner", brain: "conscious", note: "Kay planner (conscious brain slot) proposed the graph; solvers checked it" } };
}

// ── persistence ──────────────────────────────────────────────────────────────
const has = (db) => { try { return !!db?.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='conkay_builds'").get(); } catch { return false; } };

export function saveBuild(db, { id = null, userId, brief, answers, result }) {
  if (!has(db) || !userId) return null;
  const bid = id || `bld_${crypto.randomBytes(8).toString("hex")}`;
  const planJson = result?.ok ? JSON.stringify({ ir: result.ir, summary: result.summary, questions: result.plan.questions, assumptions: result.plan.assumptions, sources: result.plan.sources }) : null;
  const reportJson = result?.ok ? JSON.stringify(result.report) : null;
  const status = !result?.ok ? "failed" : result.plan.questions.some((q) => q.blocking) ? "needs_answers" : result.report.verdict;
  db.prepare(`INSERT INTO conkay_builds (id, user_id, brief, answers_json, plan_json, report_json, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET answers_json = excluded.answers_json, plan_json = COALESCE(excluded.plan_json, conkay_builds.plan_json),
      report_json = COALESCE(excluded.report_json, conkay_builds.report_json), status = excluded.status, updated_at = unixepoch()`)
    .run(bid, userId, String(brief).slice(0, 4000), JSON.stringify(answers || []), planJson, reportJson, status);
  return bid;
}

export function loadBuild(db, id, userId) {
  if (!has(db)) return null;
  const row = db.prepare("SELECT * FROM conkay_builds WHERE id = ? AND user_id = ?").get(String(id), String(userId));
  if (!row) return null;
  const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
  return { id: row.id, brief: row.brief, answers: parse(row.answers_json, []), plan: parse(row.plan_json, null), report: parse(row.report_json, null), status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}

export function listBuilds(db, userId, limit = 20) {
  if (!has(db)) return [];
  return db.prepare("SELECT id, brief, status, updated_at, json_extract(plan_json, '$.ir.design.name') AS name, json_extract(report_json, '$.headline') AS headline FROM conkay_builds WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?").all(String(userId), Math.min(100, Math.max(1, limit | 0)))
    .map((r) => ({ id: r.id, name: r.name || null, brief: r.brief, headline: r.headline || null, status: r.status, updatedAt: r.updated_at }));
}

/**
 * Edit a saved build (no model): apply the person's values, re-run every
 * solver, save the new graph and report. Returns the same shape as a build.
 */
export async function editBuild(db, { id, userId, edits, settle = true }) {
  const r = await solveEdit(db, { id, userId, edits, settle });
  if (!r.ok) return r;
  const { build: b, ran, applied, result } = r;
  saveBuild(db, { id: b.id, userId, brief: b.brief, answers: b.answers, result });
  return { ...result, id: b.id, applied, artifact: ran.artifact ? { ...ran.artifact, buildId: b.id, report: ran.report, summary: b.plan.summary } : { kind: "build", source: "conkay_build", title: result.ir.design?.name || "build", buildId: b.id, report: ran.report, summary: b.plan.summary } };
}

/** The same edit solved and not saved: what the design would be. */
export async function tryEdit(db, { id, userId, edits, settle = true }) {
  const r = await solveEdit(db, { id, userId, edits, settle });
  return r.ok ? { ok: true, id: r.build.id, applied: r.applied, report: r.result.report } : r;
}

async function solveEdit(db, { id, userId, edits, settle }) {
  const { applyEdits } = await import("./edit.js");
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir) return { ok: false, error: "no_plan", message: "This build has no design yet; ask Kay to plan it first." };
  const ed = applyEdits(b.plan.ir, edits);
  if (!ed.ok) return { ok: false, error: "invalid_edit", errors: ed.errors };
  const text = [b.brief, ...b.answers.map((a) => a.answer), ...edits.map((e) => String(e.value))].join("\n");
  const ran = await checkBuild(ed.ir, { text, plan: { ...b.plan, ir: ed.ir }, settle, deepMs: 20_000 });
  if (!ran.ok) return { ok: false, error: "compile", errors: ran.errors };
  return { ok: true, build: b, ran, applied: ed.applied, result: { ok: true, summary: b.plan.summary, ir: ed.ir, plan: { questions: b.plan.questions || [], assumptions: b.plan.assumptions || [], sources: b.plan.sources || [] }, report: ran.report } };
}

/**
 * Reopen a saved build: its stored report (exactly what was checked when it
 * was saved) and its 3D parts rebuilt from the saved graph.
 */
export function openBuild(db, id, userId) {
  const b = loadBuild(db, id, userId);
  if (!b) return null;
  let artifact = null;
  if (b.plan?.ir && b.report) {
    const ready = checkPlan(b.plan.ir);
    const opened = ready.ok ? openDesign(ready.ir) : null;
    const mesh = opened?.ok ? buildMesh(opened.session.graph, b.plan.ir.design?.name) : null;
    artifact = { ...(mesh?.artifact || { kind: "build", source: "conkay_build", title: b.plan.ir.design?.name || "build" }), buildId: b.id, report: b.report, summary: b.plan.summary };
  }
  return { build: b, artifact };
}

/**
 * The build as one STEP file of real B-rep solids (OpenCascade). The graph is
 * recompiled from the saved plan, so the file is exactly the saved design.
 */
export async function buildStepFile(db, id, userId) {
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir) return { ok: false, error: "no_plan" };
  const ready = checkPlan(b.plan.ir);
  if (!ready.ok) return { ok: false, error: "compile", errors: ready.errors };
  const opened = openDesign(ready.ir);
  if (!opened.ok) return { ok: false, error: "compile", errors: opened.errors };
  const { buildStep } = await import("../geometry/solids.js");
  const r = await buildStep(opened.session.graph);
  return r.ok ? { ok: true, step: r.step, name: (b.plan.ir.design?.name || "build").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "build", parts: r.parts } : { ok: false, error: "kernel", message: r.error };
}

/**
 * Size a saved build (no model): the person or Kay names what may change and
 * within what bounds; the lightest design on which every check passes is
 * found, re-checked in full, and saved. Returns the build shape plus the
 * sizing receipt.
 */
export async function sizeSavedBuild(db, { id, userId, variables, settle = true }) {
  const { sizeBuild } = await import("./size.js");
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir) return { ok: false, error: "no_plan" };
  const sized = sizeBuild(b.plan.ir, { variables });
  if (!sized.ok) return { ok: false, error: sized.error, errors: sized.errors };
  if (!sized.feasible) return { ok: true, id: b.id, feasible: false, sizing: sized };
  const text = [b.brief, ...b.answers.map((a) => a.answer), ...sized.changes.map((c) => c.to)].join("\n");
  const plan = { ...b.plan, ir: sized.ir };
  const ran = await checkBuild(sized.ir, { text, plan, settle, deepMs: 20_000 });
  if (!ran.ok) return { ok: false, error: "compile", errors: ran.errors };
  const result = { ok: true, summary: b.plan.summary, ir: sized.ir, plan: { questions: b.plan.questions || [], assumptions: b.plan.assumptions || [], sources: b.plan.sources || [] }, report: ran.report };
  saveBuild(db, { id: b.id, userId, brief: b.brief, answers: b.answers, result });
  const { ir: _ir, ...receipt } = sized;
  return { ok: true, id: b.id, feasible: true, sizing: receipt, report: ran.report,
    artifact: { ...(ran.artifact || { kind: "build", source: "conkay_build", title: sized.ir.design?.name || "build" }), buildId: b.id, report: ran.report, summary: b.plan.summary, sizing: receipt } };
}

/**
 * How sure the checks are: Monte Carlo over material scatter, load scatter and
 * size tolerances (build/uncertainty.js). Read-only: the design is not changed.
 * With a stated safety factor, a second run with it set to 1 gives the chance a
 * part actually fails, beside the chance a check as written is not met.
 */
export async function uncertaintyForSavedBuild(db, { id, userId, samples, seed, loadCoV, dimensionCoV, scatter } = {}) {
  const { propagate } = await import("./uncertainty.js");
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir) return { ok: false, error: "no_plan" };
  const opts = { samples, seed, loadCoV, dimensionCoV, scatter };
  for (const k of Object.keys(opts)) if (opts[k] == null) delete opts[k];
  const asWritten = await propagate(b.plan.ir, opts);
  if (!asWritten.ok) return { ok: false, error: asWritten.error, errors: asWritten.errors };
  const real = await propagate(b.plan.ir, { ...opts, withoutSafetyFactors: true });
  return { ok: true, id: b.id, asWritten, withoutSafetyFactors: real.ok ? real : null };
}

/** Summary for the chat model: numbers only from the report. */
export function buildToolSummary(result) {
  const r = result.report;
  return {
    summary: result.summary,
    verdict: r.verdict, headline: r.headline,
    ...(r.repair ? { fixedAndRetried: { solved: r.repair.solved, changes: r.repair.changes, stillWrong: r.repair.remaining.slice(0, 6), ...(r.repair.blocker ? { blocker: r.repair.blocker } : {}) } } : {}),
    ...(r.deepCheck ? { solidStressCheck: r.deepCheck } : {}),
    parts: r.parts, masses: r.masses,
    checked: r.checked.map((c) => ({ part: c.targetName, check: c.check, demand: c.demand, capacity: c.capacity, pass: c.pass, basis: c.basis })),
    notChecked: r.gaps.slice(0, 12).map((g) => ({ part: g.targetName, why: g.reason })),
    computed: r.computed.slice(0, 8).map((c) => ({ part: c.targetName, solver: c.solver, outputs: c.outputs, note: c.note })),
    questions: r.questions, assumptions: r.assumptions,
    sources: r.sources.map((s) => ({ for: s.for, book: s.book, section: s.section, url: s.url })),
  };
}

// ── making it, and learning from it ──────────────────────────────────────────

/** A saved build compiled and solved again, without the long checks. */
async function reopenSaved(db, id, userId) {
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir || !b.report) return { ok: false, error: "no_plan", message: "This build has no design yet; ask Kay to plan it first." };
  const ready = checkPlan(b.plan.ir);
  const opened = ready.ok ? openDesign(ready.ir) : null;
  if (!opened?.ok) return { ok: false, error: "compile", errors: opened?.errors || ready.errors };
  return { ok: true, build: b, session: opened.session, text: [b.brief, ...b.answers.map((a) => a.answer)].join("\n") };
}

/**
 * Everything needed to make a saved build: { pack, files, name }. With `step`, the whole build as one
 * STEP file joins the pack when the CAD kernel is here; without it the pack says so.
 */
export async function makePackForBuild(db, { id, userId, step = false }) {
  const { makePack } = await import("./make.js");
  const o = await reopenSaved(db, id, userId);
  if (!o.ok) return o;
  const title = o.build.plan.ir.design?.name || "build";
  let stepText = null;
  if (step) { const r = await buildStepFile(db, id, userId).catch(() => null); if (r?.ok) stepText = r.step; }
  const { pack, files } = makePack({ session: o.session, report: o.build.report, name: title, text: o.text, summary: o.build.plan.summary || "", step: step ? stepText : undefined });
  return { ok: true, id: o.build.id, pack, files, name: title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "build" };
}

const measured = (db, id, userId) => db.prepare("SELECT * FROM conkay_build_measurements WHERE build_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50").all(String(id), String(userId))
  .map((r) => ({ id: r.id, quantity: r.quantity, share: r.share, note: r.note, createdAt: r.created_at, ...JSON.parse(r.finding_json), applied: r.applied_json ? JSON.parse(r.applied_json) : null }));

/** What can be measured on this build, and what already was. */
export async function measurementsForBuild(db, { id, userId }) {
  const { listPredictions } = await import("./learn.js");
  const o = await reopenSaved(db, id, userId);
  if (!o.ok) return o;
  try { await o.session.settle(); } catch { /* an engine that is off leaves its numbers out of the list */ }
  const prefs = unitPreferences(o.text);
  return { ok: true, id: o.build.id, history: measured(db, o.build.id, userId),
    quantities: listPredictions(o.session.graph, o.session.results()).map((p) => ({ id: p.id, label: p.label, predicted: show(p.value, p.unit, prefs), partialLoad: !!p.share })) };
}

/** Record one measurement of the real thing beside its prediction, with the causes that would explain a difference. */
export async function measureBuild(db, { id, userId, quantity, value, share = 1, note = "" }) {
  const { explain } = await import("./learn.js");
  const b = loadBuild(db, id, userId);
  if (!b) return { ok: false, error: "not_found" };
  if (!b.plan?.ir) return { ok: false, error: "no_plan" };
  const f = await explain(b.plan.ir, { id: String(quantity || ""), measured: String(value ?? ""), share, text: [b.brief, ...b.answers.map((a) => a.answer)].join("\n") });
  if (!f.ok) return f;
  const mid = `msr_${crypto.randomBytes(8).toString("hex")}`;
  const { ok: _ok, id: q, ...finding } = f;
  db.prepare(`INSERT INTO conkay_build_measurements (id, build_id, user_id, quantity, label, unit, share, predicted_si, measured_si, note, finding_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(mid, b.id, String(userId), q, f.label, f.unit, f.share, f.predictedSi, f.measuredSi, String(note || "").slice(0, 1000), JSON.stringify(finding));
  return { ok: true, buildId: b.id, measurementId: mid, ...finding };
}

/** Accept one cause of a recorded measurement: that input is corrected, every solver re-runs, the build is saved. */
export async function correctBuild(db, { id, userId, measurementId, cause, settle = true }) {
  const { correct } = await import("./learn.js");
  const b = loadBuild(db, id, userId);
  if (!b?.plan?.ir) return { ok: false, error: "not_found" };
  const row = db.prepare("SELECT * FROM conkay_build_measurements WHERE id = ? AND build_id = ? AND user_id = ?").get(String(measurementId), b.id, String(userId));
  if (!row) return { ok: false, error: "not_found" };
  if (row.applied_json) return { ok: false, error: "already_applied", message: "That measurement already corrected this build." };
  const picked = JSON.parse(row.finding_json).causes?.[Number(cause)];
  if (!picked) return { ok: false, error: "no_such_cause", message: "Pick one of the listed causes." };
  const fixed = correct(b.plan.ir, picked, `measured on the real build: ${row.label}`);
  if (!fixed.ok) return fixed;
  const text = [b.brief, ...b.answers.map((a) => a.answer)].join("\n"), plan = { ...b.plan, ir: fixed.ir };
  const ran = await checkBuild(fixed.ir, { text, plan, settle, deepMs: 20_000 });
  if (!ran.ok) return { ok: false, error: "compile", errors: ran.errors };
  const result = { ok: true, summary: b.plan.summary, ir: fixed.ir, plan: { questions: b.plan.questions || [], assumptions: b.plan.assumptions || [], sources: b.plan.sources || [] }, report: ran.report };
  db.transaction(() => {
    saveBuild(db, { id: b.id, userId, brief: b.brief, answers: b.answers, result });
    db.prepare("UPDATE conkay_build_measurements SET applied_json = ? WHERE id = ?").run(JSON.stringify({ cause: picked.text, changes: fixed.applied, before: b.report?.headline || null, after: ran.report.headline }), row.id);
  })();
  return { ...result, id: b.id, applied: fixed.applied, cause: picked.text,
    artifact: { ...(ran.artifact || { kind: "build", source: "conkay_build", title: fixed.ir.design?.name || "build" }), buildId: b.id, report: ran.report, summary: b.plan.summary } };
}
