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
//   conkay_design.solve     { text }                → one-shot sizing check: hand calc + FEA + safety factor pass/fail (not saved)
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
// Registers bracket.plate before any design is opened. Kept off index.js so
// this solver does not collide with in-flight ConKay solver PRs.
import "../lib/conkay/physics/solvers/bracket-plate.js";
import { carAcceptanceAsync } from "../lib/conkay/compiler/car-from-library.js";
import { getMaterial } from "../lib/conkay/materials/index.js";
import { actorId } from "../lib/lens-authz.js";
import { bindingFor, executorForBinding, lensInvalidations } from "../lib/concord-local/bindings.js";
import { isTextContent, packageFromProvider, proposePackage, PACKAGE_LIMITS, registerPackageProvider } from "../lib/concord-local/package.js";

const SESSION_CACHE_MAX = 64;
const sessions = new Map(); // designId -> session (LRU by insertion order)

const actor = (ctx) => ctx?.actor?.userId || ctx?.userId || null;
const nowIso = () => new Date().toISOString();

function cache(id, session) {
  sessions.delete(id);
  sessions.set(id, session);
  while (sessions.size > SESSION_CACHE_MAX) sessions.delete(sessions.keys().next().value);
}

function loadRow(db, id, userId) {
  const row = db.prepare("SELECT * FROM conkay_designs WHERE id = ?").get(String(id || ""));
  if (!row || row.owner_id !== userId) return null; // someone else's design reads as not found
  return row;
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
  registerLensAction("conkay_design", "solvers", () => ({ ok: true, result: { solvers: listSolvers() } }));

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
    const row = db && loadRow(db, params?.designId, actor(ctx));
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
    const designs = db.prepare("SELECT id, name, created_at, updated_at FROM conkay_designs WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100").all(userId);
    return { ok: true, result: { designs } };
  });
}
