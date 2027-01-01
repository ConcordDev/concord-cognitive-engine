// server/domains/conkay-design.js
//
// Lens actions for the ConKay physical-system compiler (lib/conkay/index.js).
// A design belongs to the user who opened it. It is stored as its Design IR
// plus its edit log (migration 470); results are rebuilt by replaying both,
// so what you see after a restart is exactly what was computed before.
//
//   conkay_design.open      { ir }                  → new design, every applicable solver run
//   conkay_design.get       { designId }            → results, coverage, graph, history
//   conkay_design.edit      { designId, text }      → a sentence ("make bolt B1 stainless")
//                           { designId, ops }       → or graph ops [{ node, path, value (SI) }]
//   conkay_design.list      {}                      → your designs
//   conkay_design.solvers   {}                      → the solver registry
//   conkay_design.solve     { text }                → one-shot sizing check: hand calc + FEA + safety factor pass/fail (not saved).
//                           Stated dims/material/support/load are honoured and echoed (stated, verify for
//                           brackets); defaults only when unstated and labelled assumed (materialAssumed /
//                           materialCarried / materialNote); contradictory specs refuse by name
//                           (code contradictory_spec + conflicts), nothing invented to fill them.
//   conkay_design.solve.direct { solver, target, inputs, tier? } → one direct-call solver (targets []) through its typed
//                           port schema and solver.select tiers (not saved; same no-sign-in gate as compose/solve).
//                           Unknown solver/target/input refused by name; missing required inputs are questions;
//                           NOT_COMPUTED (incl. engine_unavailable) is a labelled result, not an error.
//   conkay_design.parse-brief { brief }             → numeric targets + unparsed intent
//   conkay_design.feasibility { brief, bounds? }    → physics bound on whether any design could meet it
//   conkay_design.from-brief  { brief }             → open a design: system tree + wired requirements
//   conkay_design.export      { designId }          → the Realization Package (files as text)
//   conkay_design.export-local { designId }         → propose the Realization Package (text files) into the bound workspace
//   conkay_design.car-acceptance { brief }          → the brief built from the component library: mass by state, critical-placeholder gate, tyre and top-speed status (computed, not saved)
//   conkay_design.from-duct-output { dtuId, material? } → open a design from a saved sheet-metal duct output (its cut list,
//                           job sheet or flat patterns; conkay_sheetmetal.save-duct-output) without re-entering it:
//                           one shell part per duct part, with the output's evidence trail (see ductOutputDesign)

import crypto from "node:crypto";
import { attestReceipt, attestReport } from "../lib/receipts/attest.js";
import { openDesign, listSolvers } from "../lib/conkay/index.js";
import { solveDesignText, summarizeDesignSolve } from "../lib/conkay/nlp-design-intent.js";
import { parseBrief } from "../lib/conkay/compiler/requirement-parser.js";
import { checkFeasibility } from "../lib/conkay/compiler/feasibility.js";
import { compileBrief } from "../lib/conkay/compiler/architectures.js";
// bracket.plate registers via lib/conkay/index.js (imported above) — one registry, one count.
import { carAcceptanceAsync } from "../lib/conkay/compiler/car-from-library.js";
import { getMaterial } from "../lib/conkay/materials/index.js";
import { actorId } from "../lib/lens-authz.js";
import { bindingFor, executorForBinding, lensInvalidations } from "../lib/concord-local/bindings.js";
import { isTextContent, packageFromProvider, proposePackage, PACKAGE_LIMITS, registerPackageProvider } from "../lib/concord-local/package.js";
import { runChainAsync, validateChain, solverCatalogue } from "../lib/conkay/compose/chain.js";
import { solveDirect } from "../lib/conkay/compose/direct.js";
import * as ng from "../lib/conkay/nextgen/store.js";
import { researchSourcedValue, requireSourcedInput, makeConnectorRetrieve } from "../lib/conkay/nextgen/research-wiring.js";
import { liveGetter } from "../lib/conkay/knowledge/connectors/fetcher.js";
import { recordTurn, listTurns, getTurn, verifyTurn } from "../lib/conkay/nextgen/turn-ledger.js";
import { runAgentSolverTool, CONKAY_SOLVER_TOOL } from "../lib/conkay/nextgen/agent-tool.js";
import { optimizeChain, optimizeContinuous, runUQ } from "../lib/conkay/optimize/index.js";
import { createArtifact, roundTripEdit, runInWorldStress, solveDesignSnapshot, spawnArtifact } from "../lib/conkay/inhabit/index.js";
import { checkWorldPhysics, placeableWorlds, readWorldPhysics, placeWorldPhysics } from "../lib/conkay/inhabit/world-physics.js";
import {
  ensureConkayState, putAssignment, getAssignment, putBranch, getBranch,
  putSubmission, listSubmissions, putCertificate, getCertificate,
  putBomPlan, getBomPlan, listBomPlans, putTwinDesign, getTwinDesign,
  putToolRecord, listToolRecords, putArtifact, getArtifact, listArtifacts, putGlb,
} from "../lib/conkay/durable/state-store.js";
import { makeCheapPropose, defaultCheapChat, CHEAP_BRAIN_SLOT } from "../lib/conkay/nextgen/kay-turn.js";
import { dragEdit } from "../lib/conkay/build/drag.js";
import { defaultLookup } from "../lib/conkay/build/index.js";
import { unifyBom, planShortages, buildRfq, buildMarketplaceCart, attemptCheckout, bomRevisionReceipt } from "../lib/conkay/bom/index.js";
import { unifiedCatalog, listPacks, evaluatePack } from "../lib/conkay/standards/index.js";
import { createAssignment, createStudentBranch, makeSubmission, autograde, issueCertificate, verifyCertificate, rankCohort } from "../lib/conkay/education/labs.js";
import { checkEngines, provisioningPlan } from "../lib/conkay/phase3/engines.js";
import { parseSTL, sliceSTL, nestParts, nestPolygons } from "../lib/conkay/phase3/cam.js";
import { validateTelemetryPoints, detectDrift, driftResponse, restoreTwin } from "../lib/conkay/phase3/twin.js";
import { computeGeometry } from "../lib/conkay/phase3/occ-geometry.js";
import { createScriptDtu, runScript, firmwareSkeleton } from "../lib/conkay/phase3/codecad.js";
import { createToolRegistry } from "../lib/conkay/phase3/toolauthoring.js";
import { fatigueScreening, toleranceStack, dfmChecks, modalScreening, geometryDescriptor } from "../lib/conkay/phase3/physics.js";
import {
  overnightPrepare, startOvernightRun, getOvernightRun, listOvernightRuns,
  pauseOvernightRun, resumeOvernightRun, cancelOvernightRun, openOvernightWinner,
} from "../lib/conkay/build/overnight.js";
import {
  setBuildSharing, familySettings, listSharedBuilds, copyBuildVersion, familyTree, sharedDesignView,
} from "../lib/conkay/build/family-tree.js";
import {
  prepareIdea, startIdeaLine, getIdeaLine, listIdeaLines, printChoices, pressIdeaStep, undoIdeaStep,
} from "../lib/handoff/idea-line.js";
import { sculptExamples, sculptExample, startSculpt, openSculpt, listSculpts, undoSculpt, removeSculpt } from "../lib/conkay/sculpt/index.js";

const SESSION_CACHE_MAX = 64;
const sessions = new Map(); // designId -> session (LRU by insertion order)

const actor = (ctx) => ctx?.actor?.userId || ctx?.userId || null;
const nowIso = () => new Date().toISOString();

function cache(id, session) {
  sessions.delete(id);
  sessions.set(id, session);
  while (sessions.size > SESSION_CACHE_MAX) sessions.delete(sessions.keys().next().value);
}

function loadRow(db, id, userId, need = "read") {
  const row = db.prepare("SELECT * FROM conkay_designs WHERE id = ?").get(String(id || ""));
  if (!row || !userId) return null;
  let role = row.owner_id === userId ? "owner" : null;
  if (!role) { try { role = ng.roleFor(db, "design", row.id, userId, row.owner_id); } catch { role = null; } }
  if (!role) return null; // unshared design reads as not found
  if (need === "edit" && role === "viewer") return null;
  return { ...row, _role: role };
}

/** Rebuild a session from the stored IR and edit log. */
function sessionFor(db, row) {
  const hit = sessions.get(row.id);
  if (hit) { cache(row.id, hit); return { ok: true, session: hit }; }
  const opened = openDesign(JSON.parse(row.ir_json));
  if (!opened.ok) return { ok: false, error: `stored design no longer compiles: ${opened.errors.join("; ")}` };
  const edits = db.prepare("SELECT * FROM conkay_design_edits WHERE design_id = ? ORDER BY revision").all(row.id);
  for (const e of edits) {
    const r = opened.session.engine.applyEdits(JSON.parse(e.ops_json), { source: e.source, text: e.text });
    if (!r.ok) return { ok: false, error: `edit ${e.revision} no longer applies: ${r.error}` };
  }
  cache(row.id, opened.session);
  return { ok: true, session: opened.session };
}

function view(id, row, session) {
  return {
    designId: id,
    name: row.name,
    summary: session.summary(),
    results: session.results().map((envelope) => attestReceipt(envelope)),
    coverage: session.coverage(),
    graph: session.graph.toJSON(),
  };
}

const MAX_DUCT_PARTS = 400;
const AREA_TO_SI = { in: "in^2", mm: "mm^2" };

/**
 * The Design IR for a saved duct output (meta.conkaySheetmetalOutput, written by
 * conkay_sheetmetal.save-duct-output), and the evidence trail it came from.
 * One Plate node per duct part, a shell of the part's true area times its total quantity
 * (the design graph has no part count) at the chart's thickness. Nothing is re-entered and
 * nothing is filled in: the material is a ConKay library material only when the caller names
 * one by id (the chart's own material, e.g. galvanized sheet, has no library entry, so with
 * none the parts carry no material and the checks that need one say so).
 */
export function ductOutputDesign(dtu, { material = null } = {}) {
  const out = dtu?.meta?.conkaySheetmetalOutput;
  if (!out || !Array.isArray(out.parts) || !out.parts.length) return { ok: false, error: "not_duct_output", message: "that DTU is not a saved duct output (conkay_sheetmetal.save-duct-output) with parts" };
  if (out.parts.length > MAX_DUCT_PARTS) return { ok: false, error: "too_many_parts", message: `at most ${MAX_DUCT_PARTS} parts` };
  const lu = out.units?.length;
  if (!AREA_TO_SI[lu]) return { ok: false, error: "duct_output_units", message: `the saved output's length unit (${lu}) is not in or mm` };
  let mat = null;
  if (material !== null && material !== undefined && material !== "") {
    mat = getMaterial(String(material));
    if (!mat) return { ok: false, error: "material_not_in_library", message: `${String(material)} is not a ConKay material library id; name one exactly (nothing is matched by a loose name)` };
  }
  const nodes = [{ id: "duct_job", kind: "Assembly", name: String(dtu.title || "Duct job").slice(0, 200) }];
  const edges = [];
  out.parts.forEach((p, i) => {
    const id = `part_${i + 1}`;
    const qty = Number(p.qty) || 1;
    nodes.push({
      id, kind: "Plate", name: `piece ${p.piece} ${p.part} ×${qty}`,
      ...(mat ? { material: mat.id } : {}),
      geometry: { shape: "shell", area: `${p.area * qty} ${AREA_TO_SI[lu]}`, thickness: `${p.thickness} ${lu}` },
      props: { fromDtu: dtu.id, sourcePart: `piece ${p.piece}: ${p.part}`, quantity: qty, gauge: p.gauge, chartMaterial: p.material, blank: p.blank, areaEach: p.area, units: lu },
    });
    edges.push({ type: "CONTAINS", from: "duct_job", to: id });
  });
  const ir = { design: { id: `duct_${String(dtu.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60)}`, name: `Duct job from ${String(dtu.title || dtu.id).slice(0, 160)}` }, nodes, edges };
  const evidence = {
    source: { dtuId: dtu.id, title: dtu.title ?? null, kind: out.kind, format: out.format, ownerOnly: true },
    chart: out.chart ?? null,
    ...(out.label ? { label: out.label } : {}),
    inputs: out.inputs ?? null,
    totals: out.totals ?? null,
    note: out.note ?? null,
    parts: out.parts.map((p, i) => ({ node: `part_${i + 1}`, piece: p.piece, part: p.part, qty: p.qty, gauge: p.gauge, thickness: p.thickness, areaEach: p.area, blank: p.blank })),
    mapping: [
      `each duct part is one Plate node: a shell of area = the part's area × its total quantity, at the chart thickness (${lu}); the design graph has no part count`,
      mat ? `material: ConKay library ${mat.id} (${mat.label}), named by the caller; the chart's own material is ${out.chart?.material ?? "not stated"}` : `no material: the chart's material is ${out.chart?.material ?? "not stated"}, which has no entry in ConKay's material library, so checks that need one say so; name a library material by id to run them on it`,
      "no loads: the saved output carries no load case, so structural checks that need one do not apply and the coverage says so",
    ],
  };
  return { ok: true, ir, evidence, material: mat ? { id: mat.id, label: mat.label, source: mat.source } : null };
}

/** Tests only: drop cached sessions so the next read replays from the database. */
export function _resetDesignSessionCache() {
  sessions.clear();
}

export default function registerConkayDesignActions(registerLensActionRaw, deps = {}) {
  const actions = {};
  const registerLensAction = (domain, name, fn) => { actions[name] = fn; return registerLensActionRaw(domain, name, fn); };
  registerLensAction("conkay_design", "solvers", () => ({ ok: true, result: { solvers: listSolvers(), catalogue: solverCatalogue() } }));
  // Refusals carry message + result:{errors,questions}: the frontend
  // lensRun unwrap keeps those, but drops bare errors/questions fields
  // on a terminal { ok:false, error } node.
  const refusal = (error, errors = [], questions = []) => ({
    ok: false, error, errors, questions,
    message: [...errors, ...questions.map((q) => q.ask)].join(" ") || error,
    result: { errors, questions },
  });
  // Durable ConKay store on STATE (conkayLens allowlist). ctx.state is
  // injectable for tests; production reads globalThis._concordSTATE.
  // With no STATE at all, an ephemeral per-register store keeps the
  // actions working and is labelled non-durable — never dressed up.
  const fallbackState = {};
  const getStore = (ctx) => {
    const STATE = (ctx?.state && typeof ctx.state === "object") ? ctx.state
      : (globalThis._concordSTATE && typeof globalThis._concordSTATE === "object")
        ? globalThis._concordSTATE : null;
    const store = ensureConkayState(STATE || fallbackState);
    return { store, durable: !!STATE,
      persistence: STATE ? "state-snapshot" : "ephemeral-no-state (non-durable)" };
  };
  const signedIn = (ctx) => { const a = actor(ctx); return a && a !== "anon" ? a : null; };
  registerLensAction("conkay_design", "store.status", (ctx) => {
    const { store, durable, persistence } = getStore(ctx);
    const counts = {};
    for (const [k, m] of Object.entries({
      assignments: store.labs.assignments, branches: store.labs.branches,
      submissions: store.labs.submissions, certificates: store.labs.certificates,
      bomPlans: store.bom.plans, twinDesigns: store.twin.designs,
      tools: store.tools.records, artifacts: store.inhabit.artifacts, glb: store.inhabit.glb,
    })) counts[k] = m.size;
    return { ok: true, result: { durable, persistence, counts,
      hydrateReport: store._hydrateReport || null,
      note: "Validated hydrate: tampered records are quarantined and named in hydrateReport.refused, never repaired." } };
  });
  registerLensAction("conkay_design", "compose", async (ctx, _artifact, params) => {
    let steps = params?.steps;
    if (!steps && params?.chainId && ctx?.db) {
      const loaded = ng.loadChain(ctx.db, { chainId: params.chainId, userId: actor(ctx) });
      if (!loaded.ok) return refusal(loaded.error, [loaded.message || loaded.error]);
      steps = loaded.chain.steps;
    }
    // Researched inputs enter only through the sourced gate (locator/tier/hash).
    if (Array.isArray(steps)) {
      steps = JSON.parse(JSON.stringify(steps));
      for (const step of steps) {for (const [port, v] of Object.entries(step.inputs || {})) {
        if (v && typeof v === "object" && v.sourcedClaimId) {
          const row = ctx?.db?.prepare("SELECT * FROM conkay_research_claims WHERE id = ? AND user_id = ?").get(String(v.sourcedClaimId), actor(ctx));
          const claim = row ? { status: row.status, value: row.value, unit: row.unit, locator: row.locator, tier: row.tier, evidence_sha: row.evidence_sha } : null;
          const gate = requireSourcedInput(claim);
          if (!gate.ok) return refusal("unsourced_input", [gate.refusal || `input ${step.id}.${port} is not sourced`]);
          step.inputs[port] = `${gate.input.value} ${gate.input.unit}`;
          step.sourcedInputs = { ...(step.sourcedInputs || {}), [port]: gate.input };
        }
      }}
    }
    if (!Array.isArray(steps) || !steps.length) return refusal("send steps: [{ id, check, material?, inputs: { port: quantity-with-unit | { from: 'step.output' } } }]");
    const v = validateChain(steps);
    if (!v.ok) return refusal("chain_invalid", v.errors, v.questions);
    const r = await runChainAsync(steps);
    return r.ok ? { ok: true, result: r } : refusal(r.error || "chain_invalid", r.errors || [], r.questions || []);
  });

  registerLensAction("conkay_design", "solve.direct", async (_ctx, _artifact, params) => {
    if (!params?.solver) return { ok: false, error: "send solver, target and inputs, e.g. { solver: \"math.linsolve\", target: \"solve\", inputs: { A: [[2,1],[1,3]], b: [5,5] } } — conkay_design.solvers lists every direct solver with its typed ports" };
    const r = await solveDirect({ solver: params.solver, target: params.target, inputs: params.inputs || {}, tier: params.tier });
    if (r.ok) return { ok: true, result: r.result, plugs: r.plugs };
    const errors = r.errors || [], questions = r.questions || [];
    return { ...r, errors, questions,
      message: r.message || [...errors, ...questions.map((q) => q.ask)].join(" ") || r.error,
      result: { errors, questions } };
  });

  registerLensAction("conkay_design", "solve", (_ctx, _artifact, params) => {
    const text = String(params?.text || params?.brief || params?.prompt || "").slice(0, 4000);
    if (!text.trim()) return { ok: false, error: "send the design in words, e.g. \"steel cantilever 2 m, 10 kN at the tip, safety factor 2\"" };
    const r = summarizeDesignSolve(solveDesignText(text));
    return r.ok ? { ok: true, result: r } : r;
  });

  registerLensAction("conkay_design", "parse-brief", (_ctx, _artifact, params) => {
    const brief = String(params?.brief || "").slice(0, 4000);
    if (!brief.trim()) return { ok: false, error: "send a brief" };
    return { ok: true, result: parseBrief(brief) };
  });

  registerLensAction("conkay_design", "feasibility", (_ctx, _artifact, params) => {
    const brief = String(params?.brief || "").slice(0, 4000);
    if (!brief.trim()) return { ok: false, error: "send a brief" };
    const parsed = parseBrief(brief);
    const bounds = params?.bounds && typeof params.bounds === "object" ? params.bounds : {};
    return { ok: true, result: { parsed, feasibility: checkFeasibility(parsed, bounds) } };
  });

  registerLensAction("conkay_design", "open", async (ctx, _artifact, params) => {
    const userId = actor(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "sign in to save a design" };
    const db = ctx?.db;
    if (!db) return { ok: false, error: "no database" };
    const ir = params?.ir;
    const opened = openDesign(ir);
    if (!opened.ok) return { ok: false, error: "the design did not compile", errors: opened.errors };
    const id = `dsg_${crypto.randomUUID()}`;
    const ts = nowIso();
    const name = String(opened.session.graph.design.name).slice(0, 200);
    db.prepare("INSERT INTO conkay_designs (id, owner_id, name, ir_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, userId, name, JSON.stringify(ir), ts, ts);
    cache(id, opened.session);
    await opened.session.settle(); // external kernels (CAD body, drawing) run off the request path
    return { ok: true, result: view(id, { name }, opened.session) };
  });

  registerLensAction("conkay_design", "from-brief", async (ctx, artifact, params) => {
    const brief = String(params?.brief || "").slice(0, 4000);
    if (!brief.trim()) return { ok: false, error: "send a brief" };
    const c = compileBrief(brief);
    if (c.error) return { ok: false, error: c.error, parsed: c.parsed, ...(c.supportedParts ? { supportedParts: c.supportedParts } : {}) };
    const opened = await actions.open(ctx, artifact, { ir: c.ir });
    const solvedFields = c.solve ? {
      assumed: c.assumed, assumptions: c.assumptions, solve: c.solve, mesh: c.mesh,
    } : {};
    if (!opened.ok) {
      if (c.solve && /sign in|no database/i.test(String(opened.error || ""))) {
        return { ok: true, result: { architecture: c.architecture, parsed: c.parsed, ...solvedFields, saved: false, saveError: opened.error } };
      }
      return opened;
    }
    return { ok: true, result: { ...opened.result, architecture: c.architecture, parsed: c.parsed, unmapped: c.unmapped, ...solvedFields, saved: true } };
  });

  registerLensAction("conkay_design", "from-duct-output", async (ctx, artifact, params) => {
    const id = String(params?.dtuId || "").trim();
    if (!id) return { ok: false, error: "give the dtuId of a saved duct output (its cut list, job sheet or flat patterns)" };
    // Read it as the caller: dtu.get applies the owner check, so someone else's private output reads as not found.
    const run = typeof ctx?.macro?.run === "function" ? (d, n, i) => ctx.macro.run(d, n, i)
      : typeof ctx?.runMacro === "function" ? (d, n, i) => ctx.runMacro(d, n, i, ctx) : null;
    if (!run) return { ok: false, error: "saved outputs cannot be read here" };
    const got = await run("dtu", "get", { id });
    const dtu = got?.dtu || got?.result?.dtu;
    if (!got?.ok || !dtu) return { ok: false, error: "duct_output_not_found", message: `no saved duct output ${id} that you can read` };
    const built = ductOutputDesign(dtu, { material: params?.material });
    if (!built.ok) return built;
    const opened = await actions.open(ctx, artifact, { ir: built.ir });
    if (!opened.ok) return opened;
    const structural = opened.result.coverage.flatMap((c) => c.domains.filter((d) => /^structural/.test(d.domain)).map((d) => ({ node: c.node, ...d })));
    return {
      ok: true,
      result: {
        ...opened.result,
        evidence: built.evidence,
        material: built.material,
        structural: {
          ran: structural.filter((d) => !/not computed/i.test(String(d.status))),
          notApplicable: structural.filter((d) => /not computed/i.test(String(d.status))),
          note: "ConKay's structural checks run on what the saved output carries. It carries part geometry and the chart, not a load case, so a check that needs a load reports not computed with its reason. Nothing here certifies the duct.",
        },
      },
    };
  });

  registerLensAction("conkay_design", "car-acceptance", async (_ctx, _artifact, params) => {
    const brief = String(params?.brief || "").slice(0, 4000);
    if (!brief.trim()) return { ok: false, error: "send a brief" };
    const r = await carAcceptanceAsync(brief);
    if (!r.ok) return { ok: false, error: r.error, ...(r.errors ? { errors: r.errors } : {}) };
    return { ok: true, result: attestReport(r.report) };
  });

  registerLensAction("conkay_design", "get", async (ctx, _artifact, params) => {
    const db = ctx?.db;
    const row = db && loadRow(db, params?.designId, actor(ctx));
    if (!row) return { ok: false, error: "design not found" };
    const s = sessionFor(db, row);
    if (!s.ok) return { ok: false, error: s.error };
    await s.session.settle();
    return { ok: true, result: view(row.id, row, s.session) };
  });

  registerLensAction("conkay_design", "edit", async (ctx, _artifact, params) => {
    const db = ctx?.db;
    const row = db && loadRow(db, params?.designId, actor(ctx), "edit");
    if (!row) return { ok: false, error: "design not found" };
    const s = sessionFor(db, row);
    if (!s.ok) return { ok: false, error: s.error };
    const { session } = s;
    let report;
    if (typeof params?.text === "string" && params.text.trim()) report = session.editText(params.text.slice(0, 500));
    else if (Array.isArray(params?.ops) && params.ops.length) report = session.edit(params.ops);
    else return { ok: false, error: "send text or ops" };
    if (!report.ok) return { ok: false, error: report.error };
    const entry = session.graph.history.at(-1);
    const ts = nowIso();
    db.transaction(() => {
      db.prepare("INSERT INTO conkay_design_edits (design_id, revision, source, text, ops_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(row.id, entry.revision, entry.source, entry.text, JSON.stringify(entry.ops.map((o) => o.replay)), ts);
      db.prepare("UPDATE conkay_designs SET updated_at = ? WHERE id = ?").run(ts, row.id);
    })();
    const settled = await session.settle();
    return { ok: true, result: { designId: row.id, ...report, ...(settled.kernels ? { kernelRerun: settled.rerun } : {}), summary: session.summary() } };
  });

  registerLensAction("conkay_design", "export", async (ctx, _artifact, params) => {
    const db = ctx?.db;
    const row = db && loadRow(db, params?.designId, actor(ctx));
    if (!row) return { ok: false, error: "design not found" };
    const s = sessionFor(db, row);
    if (!s.ok) return { ok: false, error: s.error };
    await s.session.settle();
    return { ok: true, result: { designId: row.id, revision: s.session.graph.revision, ...s.session.realizationPackage() } };
  });

  // ConKay package provider: the Concord Local provider seam. The
  // binding route (POST /api/local/bindings/conkay_design/package-provider)
  // and export-local below both resolve the Realization Package
  // through here; validation + propose still run in package.js.
  // Text files propose as diffs; binary geometry supplied as
  // binaryFiles [{path, contentBase64}] (STEP/STL/GLB/PDF…) transfers
  // in hash-verified chunks to the Tier 2 device. Binary named in the
  // text package without bytes is skipped and reported, not faked.
  // Ownership: loadRow reads the design as the calling user only.
  registerPackageProvider("conkay_design", async ({ userId, designId, binaryFiles, db } = {}) => {
    const row = db && loadRow(db, designId, userId);
    if (!row) return { ok: false, code: "design_not_found", error: "design not found" };
    const s = sessionFor(db, row);
    if (!s.ok) return { ok: false, code: "design_unavailable", error: s.error };
    await s.session.settle();
    const pkg = s.session.realizationPackage();
    const BINARY_EXT = /\.(step|stp|stl|glb|gltf|pdf|png|jpe?g|gif|webp|zip|bin|dwg|dxf)$/i;
    const files = [];
    const skipped = [];
    for (const [path, content] of Object.entries(pkg?.files || {})) {
      if (BINARY_EXT.test(path) || !isTextContent(content)) {
        skipped.push({ path, reason: "non_text", note: "Binary named in the text package without bytes; supply binaryFiles [{path, contentBase64}] for chunked Tier 2 transfer." });
      } else if (Buffer.byteLength(content, "utf8") > PACKAGE_LIMITS.maxFileBytes) {
        skipped.push({ path, reason: "file_too_large", note: `Exceeds the ${PACKAGE_LIMITS.maxFileBytes}-byte per-file text cap; not proposed.` });
      } else {
        files.push({ path, content });
      }
    }
    for (const bf of Array.isArray(binaryFiles) ? binaryFiles.slice(0, 50) : []) {
      if (bf && typeof bf.path === "string" && typeof bf.contentBase64 === "string") {
        files.push({ path: bf.path, contentBase64: bf.contentBase64 });
      } else {
        skipped.push({ path: String(bf?.path || "?"), reason: "bad_binary_file", note: "binaryFiles entries need {path, contentBase64}." });
      }
    }
    if (!files.length) {
      return { ok: false, code: "no_text_files", error: "The Realization Package has no files within the size caps to propose.", meta: { skipped } };
    }
    return {
      name: `conkay-${row.name || row.id}-r${s.session.graph.revision}`,
      files,
      meta: { designId: row.id, revision: s.session.graph.revision, skipped },
    };
  });

  registerLensAction("conkay_design", "export-local", async (ctx, _artifact, params) => {
    const userId = actorId(ctx);
    if (!userId) return { ok: false, error: "auth_required", code: "auth_required", status: 401, message: "Sign in to export a design into a bound workspace." };
    // Guard order: design ownership, then binding, then provider
    // resolve (which settles the design) — a missing binding must
    // refuse before any solver work runs.
    const row = ctx?.db && loadRow(ctx.db, params?.designId, userId);
    if (!row) return { ok: false, error: "design not found", code: "design_not_found" };
    const executor = executorForBinding(userId, "conkay_design");
    if (!executor) {
      return {
        ok: false, error: "binding_not_found", code: "binding_not_found",
        message: "No workspace is bound to ConKay yet. Bind one of your granted project folders in Settings \u2192 Local files, then retry. Nothing was proposed.",
      };
    }
    const resolved = await packageFromProvider("conkay_design", {
      userId, designId: params?.designId, binaryFiles: params?.binaryFiles, db: ctx?.db ?? null,
    });
    if (!resolved.ok) {
      return {
        ok: false, error: resolved.error || resolved.code || "package_failed",
        code: resolved.code || "package_failed",
        message: resolved.error, skipped: resolved.meta?.skipped ?? [],
      };
    }
    const proposed = await proposePackage(executor, resolved.package);
    return {
      ok: proposed.ok,
      ...(proposed.ok ? {} : { error: proposed.code || "package_failed", code: proposed.code || "package_failed" }),
      result: {
        designId: resolved.meta?.designId ?? params?.designId ?? null,
        revision: resolved.meta?.revision ?? null,
        binding: bindingFor(userId, "conkay_design"),
        package: proposed,
        skipped: resolved.meta?.skipped ?? [],
        limits: "Text 1 MiB/file proposed as diffs; binary up to 32 MiB/file chunked to a Tier 2 device with manifest approval (browser grants refuse binary honestly). Nothing applies without your approval in Concord Local.",
      },
    };
  });

  registerLensAction("conkay_design", "local-changes", (ctx, _artifact, params) => {
    const userId = actorId(ctx);
    if (!userId) return { ok: false, error: "auth_required", code: "auth_required", status: 401, message: "Sign in to see workspace changes." };
    const r = lensInvalidations({ userId, since: Number(params?.since) || 0, lensId: "conkay_design" });
    if (!r.ok) return { ok: false, error: r.code, code: r.code, message: r.error };
    const { ok: _ok, ...result } = r;
    return { ok: true, result: { lensId: "conkay_design", ...result } };
  });

  registerLensAction("conkay_design", "list", (ctx) => {
    const db = ctx?.db;
    const userId = actor(ctx);
    if (!db || !userId) return { ok: true, result: { designs: [] } };
    let designs;
    try {
      designs = db.prepare(`SELECT d.id, d.name, d.created_at, d.updated_at,
        CASE WHEN d.owner_id = ? THEN 'owner' ELSE s.role END AS role
        FROM conkay_designs d LEFT JOIN conkay_shares s
          ON s.resource_type='design' AND s.resource_id=d.id AND s.user_id=?
        WHERE d.owner_id = ? OR s.user_id IS NOT NULL
        ORDER BY d.updated_at DESC LIMIT 100`).all(userId, userId, userId);
    } catch {
      designs = db.prepare("SELECT id, name, created_at, updated_at FROM conkay_designs WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100").all(userId);
    }
    return { ok: true, result: { designs } };
  });

  // ── Next-gen blockers: chains/ACL/branch/pins/sign-off/room/telemetry ──
  const ngAction = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    const userId = actor(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "sign in" };
    if (!ctx?.db) return { ok: false, error: "no database" };
    try { const r = await fn(ctx.db, userId, params || {}); return r?.ok === false ? r : { ok: true, result: r }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  ngAction("chain.save", (db, userId, p) => ng.saveChain(db, { ownerId: userId, name: p.name, steps: p.steps, designId: p.designId }));
  ngAction("chain.load", (db, userId, p) => ng.loadChain(db, { chainId: p.chainId, userId }));
  ngAction("chain.update", (db, userId, p) => ng.updateChain(db, { chainId: p.chainId, userId, steps: p.steps, name: p.name }));
  ngAction("chain.list", (db, userId, p) => ng.listChains(db, { userId, designId: p.designId }));
  ngAction("chain.versions", (db, userId, p) => ng.chainVersions(db, { chainId: p.chainId, userId }));
  ngAction("chain.share", (db, userId, p) => ng.shareResource(db, { resourceType: "chain", resourceId: p.chainId, grantedBy: userId, userId: p.userId, role: p.role }));
  ngAction("chain.unshare", (db, userId, p) => ng.unshareResource(db, { resourceType: "chain", resourceId: p.chainId, grantedBy: userId, userId: p.userId }));
  ngAction("design.share", (db, userId, p) => ng.shareResource(db, { resourceType: "design", resourceId: p.designId, grantedBy: userId, userId: p.userId, role: p.role }));
  ngAction("design.unshare", (db, userId, p) => ng.unshareResource(db, { resourceType: "design", resourceId: p.designId, grantedBy: userId, userId: p.userId }));
  ngAction("design.shares", (db, userId, p) => ng.listShares(db, { resourceType: "design", resourceId: p.designId, userId }));
  ngAction("branch.fork", (db, userId, p) => ng.forkDesign(db, { sourceId: p.designId, userId, name: p.name, baseRevision: p.baseRevision }));
  ngAction("branch.merge", async (db, userId, p) => {
    const r = ng.mergeBranch(db, { branchId: p.branchId, userId });
    if (!r.ok) return r;
    sessions.delete(r.branch.source_design_id); // replay merged log on next read; failure surfaces there
    const row = loadRow(db, r.branch.source_design_id, userId);
    const s = row && sessionFor(db, row);
    return { ...r, replayOk: !!(s && s.ok), ...(s && !s.ok ? { replayError: s.error } : {}) };
  });
  ngAction("branch.list", (db, userId, p) => ng.listBranches(db, { sourceDesignId: p.designId, userId }));
  ngAction("pin.add", (db, userId, p) => ng.addCommentPin(db, { designId: p.designId, userId, body: p.body, nodeId: p.nodeId, revision: p.revision }));
  ngAction("pin.list", (db, userId, p) => ng.listCommentPins(db, { designId: p.designId, userId, includeResolved: p.includeResolved !== false }));
  ngAction("pin.resolve", (db, userId, p) => ng.resolveCommentPin(db, { pinId: p.pinId, userId }));
  ngAction("signoff.add", (db, userId, p) => ng.addSignoff(db, { designId: p.designId, userId, note: p.note, revision: p.revision }));
  ngAction("signoff.list", (db, userId, p) => ng.listSignoffs(db, { designId: p.designId, userId }));
  ngAction("signoff.verify", (db, userId, p) => ng.verifySignoff(db, { signoffId: p.signoffId, userId }));
  ngAction("room", (db, userId, p) => {
    const access = ng.designAccess(db, p.designId, userId);
    if (!access.ok) return access;
    const shares = { ok: true, shares: db.prepare("SELECT user_id, role FROM conkay_shares WHERE resource_type='design' AND resource_id=?").all(p.designId) };
    return { ok: true, room: { roomId: `collab:conkay-design:${p.designId}`, designId: p.designId, role: access.role,
      members: [{ userId: access.row.owner_id, role: "owner" }, ...(shares.ok ? shares.shares.map((s) => ({ userId: s.user_id, role: s.role })) : [])],
      pins: ng.listCommentPins(db, { designId: p.designId, userId }).pins || [],
      note: "Design room: share-gated membership + part-anchored pins; live presence rides the collab session room of the same id." } };
  });
  ngAction("telemetry.ingest", (db, userId, p) => ng.ingestTelemetry(db, { designId: p.designId, userId, points: p.points }));
  ngAction("telemetry.query", (db, userId, p) => ng.queryTelemetry(db, { designId: p.designId, userId, sensorId: p.sensorId, from: p.from, to: p.to, limit: p.limit }));
  ngAction("telemetry.latest", (db, userId, p) => ng.latestTelemetry(db, { designId: p.designId, userId, sensorId: p.sensorId }));
  ngAction("telemetry.drift", (db, userId, p) => ng.telemetryDrift(db, { designId: p.designId, userId, sensorId: p.sensorId, from: p.from, to: p.to }));
  registerLensAction("conkay_design", "research.value", async (ctx, _a, p) => {
    const userId = actor(ctx);
    if (!userId || userId === "anon") return { ok: false, error: "sign in" };
    // Cheap-brain propose seam: the utility slot proposes values from
    // retrieved excerpts; literal refind + crosscheck + sanity decide.
    // deps.research {chat, retrieve, propose} injectable for mock pins.
    const rd = deps.research || {};
    const chat = rd.chat || await defaultCheapChat({ db: ctx?.db, userId });
    const propose = rd.propose || makeCheapPropose({ chat, subject: p?.subject, property: p?.property, unit: p?.unit });
    const r = await researchSourcedValue({ db: ctx?.db, userId, subject: p?.subject, property: p?.property,
      unit: p?.unit, materialClass: p?.materialClass, query: p?.query,
      // The real connectors by default: without them no document is ever read,
      // so no value could pass the gate.
      retrieve: rd.retrieve || makeConnectorRetrieve({ lookup: defaultLookup, get: liveGetter({ maxAttempts: 2, retryDelayMs: 1000 }) }), propose });
    return { ok: true, result: { ...r,
      propose: { brainSlot: CHEAP_BRAIN_SLOT, lastError: propose.lastError ?? null,
        note: "Model proposes only; a value enters a solver only through the sourced gate (locator/tier/evidence_sha)." } } };
  });
  ngAction("turn.record", (db, userId, p) => recordTurn(db, { userId, designId: p.designId, prompt: p.prompt, brain: p.brain, model: p.model, toolCalls: p.toolCalls, plugTrace: p.plugTrace, evidenceSha: p.evidenceSha, receiptIds: p.receiptIds }));
  ngAction("turn.list", (db, userId, p) => ({ ok: true, turns: listTurns(db, { userId, designId: p.designId, limit: p.limit }) }));
  ngAction("turn.verify", (db, userId, p) => { const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(String(p.turnId || "")); if (!row || row.user_id !== userId) return { ok: false, error: "not_found" }; return { ok: true, verification: verifyTurn(row) }; });
  registerLensAction("conkay_design", "agent.solver", async (_ctx, _a, p) => {
    const r = await runAgentSolverTool(p || {});
    return r.ok ? { ok: true, result: r } : r;
  });
  registerLensAction("conkay_design", "agent.tool", () => ({ ok: true, result: { tool: CONKAY_SOLVER_TOOL } }));
  // ── Phase 2: optimize/UQ, inhabit, BOM, standards, education labs ──
  const stepsFrom = (ctx, params) => {
    if (Array.isArray(params?.steps) && params.steps.length) return { steps: params.steps };
    if (params?.chainId && ctx?.db) {
      const loaded = ng.loadChain(ctx.db, { chainId: params.chainId, userId: actor(ctx) });
      if (!loaded.ok) return { error: loaded };
      return { steps: loaded.chain.steps };
    }
    return { error: refusal("send steps (or chainId)") };
  };
  registerLensAction("conkay_design", "optimize", (ctx, _a, params) => {
    const got = stepsFrom(ctx, params); if (got.error) return got.error;
    const r = optimizeChain({ steps: got.steps, vary: params.vary, objectives: params.objectives,
      constraints: params.constraints, requirePass: params.requirePass,
      maxCandidates: params.maxCandidates, select: params.select });
    if (!r.ok) return refusal("optimize_refused", r.errors || [r.error]);
    const result = { ...r, candidates: (r.candidates || []).map(({ result: _run, ...c }) => c) };
    if (params.uq && r.winner) {
      const uq = runUQ({ steps: r.winner.steps, ...params.uq });
      result.winnerUQ = uq.ok ? uq : { ok: false, errors: uq.errors };
    }
    return { ok: true, result };
  });
  registerLensAction("conkay_design", "optimize.continuous", (ctx, _a, params) => {
    const got = stepsFrom(ctx, params); if (got.error) return got.error;
    const r = optimizeContinuous({ steps: got.steps, vary: params.vary, objectives: params.objectives,
      constraints: params.constraints, requirePass: params.requirePass,
      maxEvaluations: params.maxEvaluations, tolerance: params.tolerance });
    return r.ok ? { ok: true, result: r } : refusal("optimize_refused", r.errors || [r.error]);
  });
  registerLensAction("conkay_design", "uq", (ctx, _a, params) => {
    const got = stepsFrom(ctx, params); if (got.error) return got.error;
    const r = runUQ({ steps: got.steps, distributions: params.distributions, correlations: params.correlations,
      samples: params.samples, seed: params.seed });
    return r.ok ? { ok: true, result: r } : refusal("uq_refused", r.errors || [r.error]);
  });
  registerLensAction("conkay_design", "standards.catalog", () => ({ ok: true, result: unifiedCatalog() }));
  registerLensAction("conkay_design", "standards.packs", () => ({ ok: true, result: { packs: listPacks() } }));
  registerLensAction("conkay_design", "standards.evaluate", (_ctx, _a, params) => {
    try { return { ok: true, result: evaluatePack(params?.packId, { values: params?.values || {},
      chainSteps: params?.chainSteps || null, chainResult: params?.chainResult || null, stepMap: params?.stepMap || {} }) }; }
    catch (e) { return refusal("standards_refused", [String(e?.message || e)]); }
  });
  registerLensAction("conkay_design", "bom.plan", (ctx, _a, params) => {
    try {
      const unified = unifyBom(params?.sources || [], { buildQty: params?.buildQty, mergeMode: params?.mergeMode });
      const plan = planShortages(unified.lines, { stock: params?.stock || [], purchaseOrders: params?.purchaseOrders || [], needBy: params?.needBy });
      const rfq = buildRfq(plan.shortages, { buyerId: actor(ctx) });
      const cart = buildMarketplaceCart(plan.shortages, params?.listings || []);
      const receipt = bomRevisionReceipt(unified.lines, { designId: params?.designId, revision: params?.revision });
      const me = signedIn(ctx);
      let planRecord = null;
      if (me) {
        const { store, persistence } = getStore(ctx);
        const record = { id: `bom_${crypto.randomUUID()}`, ownerId: me,
          designId: params?.designId ?? null, revision: params?.revision ?? null,
          lines: unified.lines, receipt, shortages: plan.shortages,
          createdAt: nowIso() };
        const put = putBomPlan(store, record);
        planRecord = put.ok ? { id: record.id, persistence, durable: persistence === "state-snapshot" }
          : { id: null, persistence, error: put.message };
      }
      return { ok: true, result: { unified, plan, rfq, cart, checkout: attemptCheckout(cart, {}),
        receipt, planRecord,
        note: "Quote/RFQ only while money is off; checkout decision settles nothing."
          + (me ? " Plan persisted to the durable store (receipt-validated on hydrate)." : " Anonymous: not persisted.") } };
    } catch (e) { return refusal("bom_refused", [String(e?.message || e)]); }
  });
  registerLensAction("conkay_design", "bom.get", (ctx, _a, params) => {
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const { store } = getStore(ctx);
    const plan = getBomPlan(store, params?.id || params?.planId);
    if (!plan || plan.ownerId !== me) return { ok: false, error: "not_found" };
    return { ok: true, result: { plan } };
  });
  registerLensAction("conkay_design", "bom.list", (ctx) => {
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const { store, persistence } = getStore(ctx);
    return { ok: true, result: { persistence,
      plans: listBomPlans(store, me).map(({ lines: _l, shortages: _s, ...p }) => p) } };
  });
  // F6 hardening: a client-supplied artifact/verdict is never evidence.
  // Inhabit actions load the stored, owner-checked record server-side.
  const clientArtifactRefusal = (params) => (params?.artifact || params?.verdict)
    ? { ok: false, error: "client_artifact_refused",
        message: "send the stored artifactId (or your saved design/build id) — a client-supplied artifact or verdict is not accepted" }
    : null;
  const storedArtifact = (ctx, params) => {
    const me = signedIn(ctx); if (!me) return { error: { ok: false, error: "sign in" } };
    const bad = clientArtifactRefusal(params); if (bad) return { error: bad };
    const { store, persistence } = getStore(ctx);
    const artifact = params?.artifactId ? getArtifact(store, params.artifactId, params.revision ?? null) : null;
    if (!artifact || artifact.ownerId !== me) return { error: { ok: false, error: "not_found" } };
    return { me, store, persistence, artifact };
  };
  registerLensAction("conkay_design", "inhabit.manifest", async (ctx, _a, params) => {
    const bad = clientArtifactRefusal(params); if (bad) return bad;
    const db = ctx?.db; const row = db && params?.designId && !params?.ir ? loadRow(db, params.designId, actor(ctx)) : null;
    const me = signedIn(ctx);
    const { store, persistence } = getStore(ctx);
    let snap, ir = params?.ir, revision = params?.revision ?? 0, name = params?.name;
    // A saved design id is only claimed by its owner; a shared viewer
    // cannot mint an artifact wearing the owner's design identity.
    if (row && row._role !== "owner") return { ok: false, error: "not_found" };
    if (row) {
      const s2 = sessionFor(db, row); if (!s2.ok) return { ok: false, error: s2.error };
      await s2.session.settle(); ir = JSON.parse(row.ir_json); revision = s2.session.graph.revision; name = row.name;
      snap = await solveDesignSnapshot(ir, { designId: row.id, revision, includeGlbBytes: !!me });
    } else if (ir) {
      // Client IR is unsaved work: its identity is namespaced to the
      // caller + IR hash. A supplied designId is never claimed, so it
      // cannot impersonate a saved/other owner's design (audit 1 #1).
      const irHash = crypto.createHash("sha256").update(JSON.stringify(ir)).digest("hex").slice(0, 16);
      snap = await solveDesignSnapshot(ir, { designId: `unsaved:${me || "anon"}:${irHash}`, revision, includeGlbBytes: !!me });
    } else return refusal("send designId (saved design) or ir to solve");
    if (!snap.ok) return refusal(snap.error || "inhabit_refused", [snap.message || snap.error]);
    // Persist GLB bytes content-addressed; manifest glb gains the
    // serving url. Anonymous runs keep the ref only, labelled.
    let glbStored = null;
    if (me && snap.glbBytes?.length) {
      const put = putGlb(store, snap.glbBytes);
      if (put.ok) { snap = { ...snap, glb: { ...snap.glb, ...put.glb } }; glbStored = put.glb; }
      else glbStored = { error: put.message };
    }
    const { glbBytes: _bytes, ...snapClean } = snap;
    const made = createArtifact({ designId: row?.id || snap.designId, revision, name, ir, ...snapClean,
      worldId: params?.worldId, position: params?.position, openings: params?.openings });
    if (!made.ok) return refusal(made.error || "inhabit_refused", [made.message || made.error]);
    const artifact = { ...made.artifact, ownerId: me };
    const put = me ? putArtifact(store, artifact) : null;
    return { ok: true, result: { artifact, persistence: me ? persistence : "not persisted (anonymous)",
      stored: put?.ok ?? false, ...(put && !put.ok ? { storeError: put.message } : {}),
      glbStored,
      note: "Artifact + GLB persisted to the durable store when signed in; spawn via inhabit.spawn, GLB served at artifact.glb.url (auth, hash-verified). Godot/Unity first-person rigs and interior collision meshes remain hand gaps, labelled in BUILD-STATE." } };
  });
  registerLensAction("conkay_design", "inhabit.spawn", (ctx, _a, params) => {
    const got = storedArtifact(ctx, params); if (got.error) return got.error;
    const { me, store, persistence, artifact } = got;
    const r = spawnArtifact(ctx?.db, { artifact, ownerId: me,
      worldId: params?.worldId, position: params?.position, emit: deps.emit || null });
    if (!r.ok) return refusal(r.error || "spawn_refused", [r.message || r.error]);
    putArtifact(store, { ...artifact, worldId: r.worldId,
      position: params?.position || artifact.position || null, buildingId: r.buildingId });
    return { ok: true, result: { ...r, persistence } };
  });
  registerLensAction("conkay_design", "inhabit.get", (ctx, _a, params) => {
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const { store } = getStore(ctx);
    const artifact = getArtifact(store, params?.artifactId, params?.revision ?? null);
    if (!artifact || artifact.ownerId !== me) return { ok: false, error: "not_found" };
    return { ok: true, result: { artifact } };
  });
  registerLensAction("conkay_design", "inhabit.list", (ctx) => {
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const { store, persistence } = getStore(ctx);
    return { ok: true, result: { persistence, artifacts: listArtifacts(store, me)
      .map(({ ir: _ir, ...a }) => a) } };
  });
  registerLensAction("conkay_design", "inhabit.edit", async (ctx, _a, params) => {
    const got = storedArtifact(ctx, params); if (got.error) return got.error;
    const r = await roundTripEdit(got.artifact, { text: params.text, edits: params.edits, chainSteps: params.chainSteps });
    if (!r.ok) return refusal(r.error || "inhabit_edit_refused", [r.message || r.error]);
    if (r.artifact) putArtifact(got.store, { ...r.artifact, ownerId: got.me });
    return { ok: true, result: r };
  });
  registerLensAction("conkay_design", "inhabit.stress", (ctx, _a, params) => {
    const got = storedArtifact(ctx, params); if (got.error) return got.error;
    const r = runInWorldStress(got.artifact, { scenario: params.scenario, magnitude: params.magnitude });
    return r.ok ? { ok: true, result: r } : refusal(r.error || "stress_refused", [r.message || r.error]);
  });
  // F6 real physics: stated load -> engineering check on the owner's
  // own build; result stored; placement requires a current check.
  registerLensAction("conkay_design", "inhabit.physics-check", async (ctx, _a, params) => {
    const bad = clientArtifactRefusal(params); if (bad) return bad;
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const r = await checkWorldPhysics(ctx?.db, { ownerId: me, buildId: params?.buildId || params?.designId,
      worldId: params?.worldId, scenario: params?.scenario,
      inputs: { people: params?.people }, idempotencyKey: params?.idempotencyKey });
    return r.ok ? { ok: true, result: { alreadyChecked: r.alreadyChecked, result: r.result } } : refusal(r.error, [r.message || r.error]);
  });
  registerLensAction("conkay_design", "inhabit.physics-result", (ctx, _a, params) => {
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const r = readWorldPhysics(ctx?.db, { ownerId: me, buildId: params?.buildId || params?.designId, worldId: params?.worldId });
    return r.ok ? { ok: true, result: { state: r.state, result: r.result, history: r.history,
      historyTotal: r.historyTotal, historyTruncated: r.historyTruncated, message: r.message, worlds: placeableWorlds(ctx?.db) } }
      : refusal(r.error, [r.message || r.error]);
  });
  registerLensAction("conkay_design", "inhabit.physics-place", async (ctx, _a, params) => {
    const bad = clientArtifactRefusal(params); if (bad) return bad;
    const me = signedIn(ctx); if (!me) return { ok: false, error: "sign in" };
    const r = await placeWorldPhysics(ctx?.db, { ownerId: me, buildId: params?.buildId || params?.designId,
      worldId: params?.worldId, position: params?.position, emit: deps.emit || null });
    return r.ok ? { ok: true, result: { buildingId: r.buildingId, state: r.state, worldId: r.worldId,
      position: r.position, moved: r.moved, result: r.result } } : refusal(r.error, [r.message || r.error]);
  });
  registerLensAction("conkay_design", "lab.assignment", (ctx, _a, params) => {
    const me = signedIn(ctx);
    const r = createAssignment({ ...(params || {}), instructorId: me || params?.instructorId });
    if (!r.ok) return refusal(r.error || "lab_refused", [r.message || r.error]);
    const { store, persistence } = getStore(ctx);
    const put = me ? putAssignment(store, r.assignment) : null;
    return { ok: true, result: { ...r, persistence: me ? persistence : "not persisted (anonymous)",
      stored: put?.ok ?? false, ...(put && !put.ok ? { storeError: put.message } : {}),
      note: "Assignment persisted to the durable store when signed in; LMS enrolment join is not written (named gap)." } };
  });
  registerLensAction("conkay_design", "lab.get", (ctx, _a, params) => {
    const { store } = getStore(ctx);
    const assignment = getAssignment(store, params?.assignmentId || params?.id);
    if (!assignment) return { ok: false, error: "not_found" };
    return { ok: true, result: { assignment } };
  });
  registerLensAction("conkay_design", "lab.branch", (ctx, _a, params) => {
    const { store, persistence } = getStore(ctx);
    const assignment = params?.assignment
      || getAssignment(store, params?.assignmentId || params?.id);
    if (!assignment) return refusal("send assignment, or assignmentId of a stored assignment");
    const r = createStudentBranch(assignment, { ...(params || {}),
      studentId: params?.studentId || signedIn(ctx) });
    if (!r.ok) return refusal(r.error || "lab_refused", [r.message || r.error]);
    const put = signedIn(ctx) ? putBranch(store, r.branch) : null;
    return { ok: true, result: { ...r, persistence: signedIn(ctx) ? persistence : "not persisted (anonymous)",
      stored: put?.ok ?? false, ...(put && !put.ok ? { storeError: put.message } : {}) } };
  });
  registerLensAction("conkay_design", "lab.grade", (ctx, _a, params) => {
    const { store, persistence } = getStore(ctx);
    const assignment = params?.assignment || getAssignment(store, params?.assignmentId);
    if (!assignment) return refusal("send assignment, or assignmentId of a stored assignment");
    const branch = params?.branch
      || getBranch(store, assignment.id, params?.studentId || signedIn(ctx));
    if (!branch) return refusal("send branch, or studentId with a stored branch");
    const sub = makeSubmission(assignment, branch, params?.submission || {});
    if (!sub.ok) return refusal(sub.error || "lab_refused", [sub.message || sub.error]);
    const submission = sub.submission || sub;
    const grade = autograde(assignment, submission);
    const cert = grade?.ok !== false && (grade.grade?.pass ?? grade.pass)
      ? issueCertificate(assignment, submission, grade.grade || grade) : null;
    const me = signedIn(ctx);
    const stored = {};
    if (me) {
      stored.submission = putSubmission(store, submission).ok;
      if (cert?.certificate) stored.certificate = putCertificate(store, cert.certificate).ok;
    }
    return { ok: true, result: { submission, grade, certificate: cert,
      persistence: me ? persistence : "not persisted (anonymous)", stored,
      note: "Submission/certificate persisted to the durable store when signed in (digest-validated on hydrate); certificate attestation is unsigned-content-digest until the Ed25519 signing seam lands." } };
  });
  registerLensAction("conkay_design", "lab.verify", (ctx, _a, params) => {
    const { store } = getStore(ctx);
    const certificate = params?.certificate
      || getCertificate(store, params?.certificateDigest || params?.digest);
    if (!certificate) return { ok: false, error: "not_found" };
    const assignment = params?.assignment || getAssignment(store, certificate.assignmentId);
    return { ok: true, result: verifyCertificate(certificate,
      { assignment: assignment || undefined, submission: params?.submission }) };
  });
  registerLensAction("conkay_design", "lab.cohort", (ctx, _a, params) => {
    if (Array.isArray(params?.grades) && params.grades.length) {
      return { ok: true, result: rankCohort(params.grades, { passingOnly: !!params?.passingOnly }) };
    }
    const { store } = getStore(ctx);
    const assignment = getAssignment(store, params?.assignmentId || params?.id);
    if (!assignment) return refusal("send grades, or assignmentId of a stored assignment");
    const grades = listSubmissions(store, assignment.id)
      .map((sub) => autograde(assignment, sub)).filter((g) => g.ok).map((g) => g.grade);
    return { ok: true, result: { ...rankCohort(grades, { passingOnly: !!params?.passingOnly }),
      source: "stored submissions re-graded", submissions: grades.length } };
  });

  // ── Phase 3: engines, CAM, twin, code+CAD, tool-authoring, physics ──
  // Tool registry is hydrated from the durable store per action and
  // saved back after mutation (validated both ways); identity stays
  // actor-only. No STATE -> ephemeral store, labelled.
  const loadToolRegistry = (ctx) => {
    const { store, persistence } = getStore(ctx);
    const registry = createToolRegistry({ persistence });
    const hydrated = registry.hydrate(listToolRecords(store));
    return { registry, store, persistence, hydrated };
  };
  const saveToolRegistry = (store, registry) => {
    const results = registry.serialize().map((r) => putToolRecord(store, r));
    const bad = results.find((r) => !r.ok);
    return bad ? { ok: false, message: bad.message } : { ok: true, records: results.length };
  };
  // A refusal must never be masked as ok:true — not when the lib
  // returns status REFUSED / NOT_COMPUTED without an ok flag (CAM),
  // and not when the refusal is nested one level down in a composite
  // result (twin drift invalid, codecad stale run). Arrays are not
  // scanned: a list containing a refused probe/sensor is data, the
  // composite verdict is the top level's.
  const isRefusal = (x) => !!x && typeof x === "object" && !Array.isArray(x) &&
    (x.ok === false || x.status === "REFUSED" || x.status === "NOT_COMPUTED");
  const p3 = (name, fn) => registerLensAction("conkay_design", name, (ctx, _a, params) => {
    try {
      const r = fn(ctx, params || {});
      const nested = r && typeof r === "object" && !Array.isArray(r)
        ? Object.entries(r).find(([, v]) => isRefusal(v)) : null;
      if (isRefusal(r) || nested) {
        const bad = isRefusal(r) ? r : nested[1];
        const errors = bad.errors || bad.failures ||
          [bad.message || bad.reason || bad.error || `${nested ? `${nested[0]}: ` : ""}refused`];
        return { ...refusal(bad.error || bad.reason || "phase3_refused", errors),
          status: bad.status || "REFUSED", result: r };
      }
      return { ok: true, result: r };
    } catch (e) { return refusal("phase3_refused", [String(e?.message || e)]); }
  });
  const p3Async = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    try {
      const r = await fn(ctx, params || {});
      if (isRefusal(r)) {
        const errors = r.errors || r.failures || [r.message || r.reason || r.error || "refused"];
        return { ...refusal(r.error || r.reason || "phase3_refused", errors),
          status: r.status || "REFUSED", result: r };
      }
      return { ok: true, result: r };
    } catch (e) { return refusal("phase3_refused", [String(e?.message || e)]); }
  });
  // Tool governance identity comes from the authenticated actor ONLY.
  // Caller-asserted author/by/approver params are ignored, never
  // honoured — otherwise anyone can declare as someone else or
  // approve their own tool under a spoofed approver name.
  const toolActor = (ctx) => {
    const a = actor(ctx);
    return a != null && String(a).trim() ? String(a).trim() : null;
  };
  const noActor = () => ({ ok: false, error: "unauthenticated",
    message: "tool governance needs an authenticated actor — identity is never taken from params" });
  p3("engines.check", (_c, p) => ({ ...checkEngines(p.ids), plans: (p.ids || ["occ","calculix","cantera","gmsh","slicer"]).map((id) => provisioningPlan(id)),
    note: "Probe-verified presence only; absent/unverified = NOT_COMPUTED, never faked. Provisioning is host work, autoInstall false." }));
  p3("cam.parse", (_c, p) => parseSTL(p.stl, { units: p.units }));
  p3("cam.slice", (_c, p) => (typeof p.stl === "string" || Buffer.isBuffer(p.stl))
    ? sliceSTL(p.stl, p)
    : { ok: false, error: "invalid", message: `stl must be a string or Buffer, got ${p.stl === null ? "null" : Array.isArray(p.stl) ? "array" : typeof p.stl} — objects are refused, not coerced` });
  p3("cam.nest", (_c, p) => nestParts(p));
  p3("cam.nest-polygons", (_c, p) => nestPolygons(p));
  p3Async("geometry.compute", (_c, p) => computeGeometry(p, deps.geometry || {}));
  registerLensAction("conkay_design", "drag.edit", (_ctx, _a, params) => {
    if (!params?.ir) return refusal("send ir plus parameterId and delta (typed length, e.g. \"12 mm\")");
    const r = dragEdit(params.ir, params);
    return r.ok ? { ok: true, result: r } : refusal(r.error || "drag_refused", r.errors || [r.message]);
  });
  const twinOwnerGuard = (ctx, designId) => {
    const { store, persistence } = getStore(ctx);
    const existing = designId ? getTwinDesign(store, designId) : null;
    const me = signedIn(ctx);
    if (existing?.ownerId && me && existing.ownerId !== me) return { error: "not_found" };
    return { store, persistence, existing, me };
  };
  p3("twin.ingest", (ctx, p) => {
    const me = signedIn(ctx);
    if (!me) return { ok: false, error: "unauthenticated", message: "sign in to persist twin telemetry" };
    if (!p.designId) return { ok: false, error: "invalid", message: "designId is required" };
    const g = twinOwnerGuard(ctx, p.designId);
    if (g.error) return { ok: false, error: g.error };
    const restored = restoreTwin({ designId: p.designId, points: g.existing?.points || [] });
    if (!restored.ok) return restored;
    const r = restored.twin.ingest(p.points || []);
    if (!r.ok) return r;
    const snap = restored.twin.snapshot();
    const put = putTwinDesign(g.store, p.designId, snap.points,
      { ownerId: g.existing?.ownerId || me, updatedAt: nowIso() });
    if (!put.ok) return { ok: false, error: put.error, message: put.message };
    return { ...r, persistence: g.persistence, totalPoints: snap.points.length,
      note: "Persisted to the durable store (unit-fixed-per-sensor validated on hydrate)." };
  });
  p3("twin.query", (ctx, p) => {
    const g = twinOwnerGuard(ctx, p.designId);
    if (g.error) return { ok: false, error: g.error };
    if (!g.existing) return { ok: false, error: "not_found", message: `no stored twin for ${p.designId}` };
    const restored = restoreTwin(g.existing);
    if (!restored.ok) return restored;
    return { ...restored.twin.query(p), persistence: g.persistence };
  });
  p3("twin.latest", (ctx, p) => {
    const g = twinOwnerGuard(ctx, p.designId);
    if (g.error) return { ok: false, error: g.error };
    if (!g.existing) return { ok: false, error: "not_found", message: `no stored twin for ${p.designId}` };
    const restored = restoreTwin(g.existing);
    if (!restored.ok) return restored;
    return { ...restored.twin.latest(p), persistence: g.persistence,
      sensors: restored.twin.sensors() };
  });
  p3("twin.evaluate", (ctx, p) => {
    let points = p.points;
    let persistence = "stateless (points supplied)";
    if (!Array.isArray(points) && p.designId) {
      const g = twinOwnerGuard(ctx, p.designId);
      if (g.error) return { ok: false, error: g.error };
      if (!g.existing) return { ok: false, error: "not_found", message: `no stored twin for ${p.designId}` };
      points = g.existing.points;
      persistence = g.persistence;
    }
    const v = validateTelemetryPoints(points || [], { knownUnits: p.knownUnits || {} });
    if (!v.ok) return v;
    const drift = detectDrift({ points: v.points || points, baselines: p.baselines || {}, thresholds: p.thresholds || {} });
    return { validation: v, drift, response: driftResponse(drift, { designId: p.designId, revision: p.revision, chainSteps: p.chainSteps || null, sensorBindings: p.sensorBindings || {} }),
      persistence,
      note: "Drift response is a descriptor + NCR, executes nothing itself. Stored series via twin.ingest/query/latest." };
  });
  p3("codecad.run", (_c, p) => {
    const dtu = createScriptDtu(p.script || {});
    if (!dtu.ok) return dtu;
    const run = runScript(dtu.dtu || dtu, { values: p.values || {}, currentRevision: p.currentRevision, currentDigest: p.currentDigest || null });
    return { dtu: dtu.dtu || dtu, run, firmware: p.firmware ? firmwareSkeleton(dtu.dtu || dtu, { target: p.target }) : null };
  });
  p3("tool.declare", (ctx, p) => {
    const me = toolActor(ctx);
    if (!me) return noActor();
    const { author: _a, by: _b, approver: _c, ...decl } = p;
    const { registry, store, persistence } = loadToolRegistry(ctx);
    const r = registry.declare({ ...decl, author: me });
    if (!r.ok) return r;
    const saved = saveToolRegistry(store, registry);
    return saved.ok ? { ...r, persistence } : { ok: false, error: "store_refused", message: saved.message };
  });
  p3("tool.review", (ctx, p) => {
    const me = toolActor(ctx);
    if (!me) return noActor();
    const { registry, store, persistence } = loadToolRegistry(ctx);
    let r;
    if (p.op === "submit") r = registry.submitForReview(p.id, { by: me });
    else if (p.op === "approve") r = registry.approve(p.id, { approver: me, note: p.note });
    else if (p.op === "reject") r = registry.reject(p.id, { by: me, note: p.note });
    else if (p.op === "revoke") r = registry.revoke(p.id, { by: me, note: p.note });
    else return { ok: false, error: "send op submit|approve|reject|revoke" };
    if (!r.ok) return r;
    const saved = saveToolRegistry(store, registry);
    return saved.ok ? { ...r, persistence } : { ok: false, error: "store_refused", message: saved.message };
  });
  // Approved tools only (registry refuses anything else as
  // NOT_COMPUTED); the acting identity is recorded on the result.
  p3("tool.run", (ctx, p) => {
    const me = toolActor(ctx);
    if (!me) return noActor();
    const { registry, persistence } = loadToolRegistry(ctx);
    return { ...registry.run(p.id, { values: p.values || {}, version: p.version, actor: me }), persistence };
  });
  p3("tool.list", (ctx) => {
    const { registry, persistence, hydrated } = loadToolRegistry(ctx);
    return { ...registry.list(), persistence, hydrateRefused: hydrated.refused,
      note: "Durable registry (STATE snapshot, validated hydrate); unapproved/revoked tools never run." };
  });
  p3("physics.fatigue", (_c, p) => fatigueScreening(p));
  p3("physics.tolerance", (_c, p) => toleranceStack(p));
  p3("physics.dfm", (_c, p) => dfmChecks(p));
  p3("physics.modal", (_c, p) => modalScreening(p));
  p3("geometry.descriptor", (_c, p) => geometryDescriptor(p));

  // ── Overnight inventions (wild sweep F1) ─────────────────────────────────
  // One action set for the button and for Kay. Starting a run is ask-first
  // for an agent (lib/ask-first.js): Kay prepares the exact start, the
  // person presses it. Every action checks the signed-in owner server-side
  // in lib/conkay/build/overnight.js; someone else's run reads as not found.
  const overnight = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    const me = signedIn(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to improve a design overnight." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "No database is available for overnight runs." };
    const r = await fn(ctx.db, me, params || {});
    return r.ok ? { ok: true, result: r } : { ...r, result: { errors: r.errors || (r.message ? [r.message] : []) } };
  });
  overnight("overnight-prepare", (db, me, p) => overnightPrepare(db, { userId: me, buildId: p.buildId }));
  overnight("overnight-start", (db, me, p) => startOvernightRun(db, {
    userId: me, buildId: p.buildId,
    input: { goal: p.goal, cap: p.cap, seed: p.seed, variables: p.variables },
    idempotencyKey: p.idempotencyKey || p.idempotency_key || null,
  }));
  overnight("overnight-get", (db, me, p) => getOvernightRun(db, { userId: me, runId: p.runId }));
  overnight("overnight-list", (db, me, p) => listOvernightRuns(db, { userId: me, buildId: p.buildId || null, limit: p.limit }));
  overnight("overnight-pause", (db, me, p) => pauseOvernightRun(db, { userId: me, runId: p.runId }));
  overnight("overnight-resume", (db, me, p) => resumeOvernightRun(db, { userId: me, runId: p.runId }));
  overnight("overnight-cancel", (db, me, p) => cancelOvernightRun(db, { userId: me, runId: p.runId }));
  overnight("overnight-open-winner", (db, me, p) => openOvernightWinner(db, { userId: me, runId: p.runId, versionId: p.versionId }));

  // ── Family tree of inventions (wild sweep F2) ─────────────────────────────
  // One action set for the button and for Kay. Sharing (publishing) and
  // making a version are ask-first for an agent (lib/ask-first.js): Kay
  // prepares the exact press, the person takes it. Every action checks
  // ownership/permission server-side in lib/conkay/build/family-tree.js;
  // a private design reads as not found and shows in trees only as
  // "a private design". Credit only, never amounts.
  const family = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    const me = signedIn(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to use the family tree." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "No database is available for the family tree." };
    const r = await fn(ctx.db, me, params || {});
    return r.ok ? { ok: true, result: r } : { ...r, result: { errors: r.errors || (r.message ? [r.message] : []) } };
  });
  family("family-settings", (db, me, p) => familySettings(db, { userId: me, buildId: p.buildId }));
  family("family-share", (db, me, p) => setBuildSharing(db, {
    userId: me, buildId: p.buildId, shared: p.shared, allowVersions: p.allowVersions,
  }));
  family("family-shared-list", (db, me, p) => listSharedBuilds(db, { userId: me, limit: p.limit, offset: p.offset }));
  family("family-copy", (db, me, p) => copyBuildVersion(db, { userId: me, buildId: p.buildId, another: p.another })); // strict boolean in lib: "false" never copies
  family("family-tree", (db, me, p) => familyTree(db, { userId: me, buildId: p.buildId }));
  // Read-only shared view (sanitized allowlist, view-only included): no
  // ask-first — reading a design someone shared publishes/contacts nothing.
  family("family-shared-view", (db, me, p) => sharedDesignView(db, { userId: me, buildId: p.buildId }));

  // ── One idea, whole business (wild sweep F3) ─────────────────────────────
  // One action set for the button and for Kay. Starting a line, pressing
  // any step, printing and undoing are ask-first for an agent
  // (lib/ask-first.js): Kay prepares the
  // exact press, the person takes it. A failed design stops the line;
  // nothing is sent or published; there is no selling step. Ownership is
  // checked server-side in lib/handoff/idea-line.js — someone else's line
  // reads as not found.
  const idea = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    const me = signedIn(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to carry an idea through." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "No database is available for idea lines." };
    const r = await fn(ctx.db, me, params || {}, ctx);
    return r.ok ? { ok: true, result: r } : { ...r, result: { errors: r.errors || (r.message ? [r.message] : []), ...(r.line ? { line: r.line } : {}) } };
  });
  idea("idea-prepare", (_db, _me, p) => prepareIdea({ idea: p.idea }));
  idea("idea-start", (db, me, p) => startIdeaLine(db, { userId: me, idea: p.idea, idempotencyKey: p.idempotencyKey || null }));
  idea("idea-get", (db, me, p) => getIdeaLine(db, { userId: me, lineId: p.lineId }));
  idea("idea-list", (db, me, p) => listIdeaLines(db, { userId: me, limit: p.limit }));
  idea("idea-print-choices", (db, me, p, ctx) => printChoices(db, { userId: me, lineId: p.lineId, ctx }));
  // Generic press is ask-first for an agent and refuses print outright;
  // download/music/launch/design-retry ride it, print is idea-print only.
  idea("idea-press", (db, me, p, ctx) => pressIdeaStep(db, { userId: me, lineId: p.lineId, step: p.step, input: p.input || {}, ctx, generic: true }));
  // The print press as its own action, so ask-first can name it exactly:
  // an agent prepares it, only the person presses it.
  idea("idea-print", (db, me, p, ctx) => pressIdeaStep(db, { userId: me, lineId: p.lineId, step: "print", input: p.input || {}, ctx }));
  idea("idea-undo", (db, me, p, ctx) => undoIdeaStep(db, { userId: me, lineId: p.lineId, ctx }));

  // ── Shapes from scratch (lib/conkay/sculpt) ───────────────────────────────
  // The examples need no account and no AI. Making and changing need both, and
  // answer at once with an id to ask after; the shape belongs to who made it.
  registerLensAction("conkay_design", "sculpt.examples", () => ({ ok: true, result: { examples: sculptExamples() } }));
  registerLensAction("conkay_design", "sculpt.example", async (_ctx, _a, p) => { const r = await sculptExample(String(p?.id || "")); return r.ok ? { ok: true, result: r } : r; });
  const sculpt = (name, fn) => registerLensAction("conkay_design", name, async (ctx, _a, params) => {
    const me = signedIn(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to make your own." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "Shapes can't be saved right now." };
    const r = await fn(ctx.db, me, params || {});
    return r.ok ? { ok: true, result: r } : r;
  });
  const begun = ({ done, ...r }) => r; // the work goes on; the page asks after it
  sculpt("sculpt.make", (db, me, p) => begun(startSculpt(db, { userId: me, words: p.words })));
  sculpt("sculpt.change", (db, me, p) => (p.id ? begun(startSculpt(db, { userId: me, words: p.words, id: String(p.id) })) : { ok: false, error: "id_required", message: "Which shape?" }));
  sculpt("sculpt.get", (db, me, p) => openSculpt(db, { userId: me, id: p.id }));
  sculpt("sculpt.list", (db, me, p) => listSculpts(db, { userId: me, limit: p.limit }));
  sculpt("sculpt.undo", (db, me, p) => undoSculpt(db, { userId: me, id: p.id }));
  sculpt("sculpt.remove", (db, me, p) => removeSculpt(db, { userId: me, id: p.id }));
}
