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
import { runChain, validateChain, solverCatalogue } from "../lib/conkay/compose/chain.js";
import { solveDirect } from "../lib/conkay/compose/direct.js";
import * as ng from "../lib/conkay/nextgen/store.js";
import { researchSourcedValue, requireSourcedInput } from "../lib/conkay/nextgen/research-wiring.js";
import { recordTurn, listTurns, getTurn, verifyTurn } from "../lib/conkay/nextgen/turn-ledger.js";
import { runAgentSolverTool, CONKAY_SOLVER_TOOL } from "../lib/conkay/nextgen/agent-tool.js";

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

export default function registerConkayDesignActions(registerLensActionRaw) {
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
  registerLensAction("conkay_design", "compose", (ctx, _artifact, params) => {
    let steps = params?.steps;
    if (!steps && params?.chainId && ctx?.db) {
      const loaded = ng.loadChain(ctx.db, { chainId: params.chainId, userId: actor(ctx) });
      if (!loaded.ok) return refusal(loaded.error, [loaded.message || loaded.error]);
      steps = loaded.chain.steps;
    }
    // Researched inputs enter only through the sourced gate (locator/tier/hash).
    if (Array.isArray(steps)) {
      steps = JSON.parse(JSON.stringify(steps));
      for (const step of steps) for (const [port, v] of Object.entries(step.inputs || {})) {
        if (v && typeof v === "object" && v.sourcedClaimId) {
          const row = ctx?.db?.prepare("SELECT * FROM conkay_research_claims WHERE id = ? AND user_id = ?").get(String(v.sourcedClaimId), actor(ctx));
          const claim = row ? { status: row.status, value: row.value, unit: row.unit, locator: row.locator, tier: row.tier, evidence_sha: row.evidence_sha } : null;
          const gate = requireSourcedInput(claim);
          if (!gate.ok) return refusal("unsourced_input", [gate.refusal || `input ${step.id}.${port} is not sourced`]);
          step.inputs[port] = `${gate.input.value} ${gate.input.unit}`;
          step.sourcedInputs = { ...(step.sourcedInputs || {}), [port]: gate.input };
        }
      }
    }
    if (!Array.isArray(steps) || !steps.length) return refusal("send steps: [{ id, check, material?, inputs: { port: quantity-with-unit | { from: 'step.output' } } }]");
    const v = validateChain(steps);
    if (!v.ok) return refusal("chain_invalid", v.errors, v.questions);
    const r = runChain(steps);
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
    const r = await researchSourcedValue({ db: ctx?.db, userId, subject: p?.subject, property: p?.property, unit: p?.unit, materialClass: p?.materialClass, query: p?.query });
    return { ok: true, result: r };
  });
  ngAction("turn.record", (db, userId, p) => recordTurn(db, { userId, designId: p.designId, prompt: p.prompt, brain: p.brain, model: p.model, toolCalls: p.toolCalls, plugTrace: p.plugTrace, evidenceSha: p.evidenceSha, receiptIds: p.receiptIds }));
  ngAction("turn.list", (db, userId, p) => ({ ok: true, turns: listTurns(db, { userId, designId: p.designId, limit: p.limit }) }));
  ngAction("turn.verify", (db, userId, p) => { const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(String(p.turnId || "")); if (!row || row.user_id !== userId) return { ok: false, error: "not_found" }; return { ok: true, verification: verifyTurn(row) }; });
  registerLensAction("conkay_design", "agent.solver", async (_ctx, _a, p) => {
    const r = await runAgentSolverTool(p || {});
    return r.ok ? { ok: true, result: r } : r;
  });
  registerLensAction("conkay_design", "agent.tool", () => ({ ok: true, result: { tool: CONKAY_SOLVER_TOOL } }));
}
