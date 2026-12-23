// server/lib/conkay/inhabit/solve.js
//
// The re-solve seams for the conversational round-trip, bound to the real
// deterministic machinery — no model in this path:
//
//  - solveDesignSnapshot(ir): openDesign (lib/conkay/index.js) runs every
//    applicable solver; the verdict is derived from the session summary
//    counts, mass from the mass.part solver outputs, the envelope from
//    the tessellated parts (lib/conkay/cad-glb.js designIrParts over the
//    compiled graph, whose geometry is SI), and the GLB descriptor from
//    designIrToGlb bytes (sha256 content address).
//  - defaultSolve({ ir, intent }): intent.edits ([{id, value}] parameter
//    edits) go through build/edit.js applyEdits (only listed parameters,
//    unit-checked) then re-solve; intent.chainSteps go through
//    compose/chain.js runChain. A text-only intent refuses by name: text
//    needs the planner/edit-text seam upstream to become edits — a
//    cosmetic tweak pretending to be a re-solve is exactly what the
//    spatial spec forbids. Callers may inject their own solver fn
//    (mockable seam) with the same result shape.
//
// Solver result shape (what roundtrip.js consumes):
//   { ok: true, ir?, envelopeM, envelopeSource, massKg, massSource,
//     verdict, glb?, applied?, material? }
//   { ok: false, error, message, errors? }

import crypto from "node:crypto";
import { openDesign } from "../index.js";
import { designIrParts, designIrToGlb, positionsBBox } from "../cad-glb.js";
import { applyEdits } from "../build/edit.js";
import { runChain } from "../compose/chain.js";

const r6 = (n) => Math.round(n * 1e6) / 1e6;

/** Verdict object from an openDesign session summary + result envelopes. */
export function verdictFromSession(session) {
  const summary = session.summary();
  const results = session.results();
  const byStatus = (s) => results.filter((e) => e?.status === s)
    .map((e) => ({ solver: e.solver?.id ?? null, target: e.target ?? null }));
  let status;
  if (summary.fail > 0) status = "FAIL";
  else if (summary.error > 0) status = "ERROR";
  else if (summary.runs === 0) status = "NOT_COMPUTED";
  else if (summary.notComputed > 0) status = "NOT_COMPUTED";
  else if (summary.warn > 0) status = "WARN";
  else status = "PASS";
  return {
    status,
    source: "openDesign solver summary (lib/conkay/index.js DesignSession.summary)",
    summary,
    failing: byStatus("FAIL"),
    notComputed: byStatus("NOT_COMPUTED"),
    errors: byStatus("ERROR"),
    ...(summary.runs === 0 ? { reason: "no solver ran on this design — nothing was verified" } : {}),
  };
}

/**
 * Envelope + mass from a compiled graph JSON (SI geometry).
 * CAD axis mapping is labelled: designIrParts positions are millimetres
 * with the part's length on x, width on y, height/thickness on z for
 * box/plate primitives, so envelope width=x, depth=y, height=z.
 */
export function envelopeAndMassFromGraph(graphJson) {
  const { parts, skipped } = designIrParts(graphJson);
  let min = null, max = null;
  for (const part of parts) {
    const b = positionsBBox(part.positions);
    if (!b) continue;
    if (!min) { min = [b.minX, b.minY, b.minZ]; max = [b.maxX, b.maxY, b.maxZ]; }
    else {
      min = [Math.min(min[0], b.minX), Math.min(min[1], b.minY), Math.min(min[2], b.minZ)];
      max = [Math.max(max[0], b.maxX), Math.max(max[1], b.maxY), Math.max(max[2], b.maxZ)];
    }
  }
  const envelopeM = min ? {
    widthM: r6((max[0] - min[0]) / 1000),
    depthM: r6((max[1] - min[1]) / 1000),
    heightM: r6((max[2] - min[2]) / 1000),
  } : null;
  const partMasses = parts.map((p) => p.massKg);
  const massKg = parts.length && partMasses.every((m) => Number.isFinite(m))
    ? r6(partMasses.reduce((s, m) => s + m, 0)) : null;
  return { envelopeM, massKg, parts, skipped };
}

/**
 * Solve one design IR end to end: verdict, envelope, mass, GLB descriptor.
 * Async because GLB generation is. GLB bytes themselves are not retained
 * in the descriptor — ref is content-addressed by sha256; the caller that
 * persists/serves the mesh stores the bytes under that ref.
 */
export async function solveDesignSnapshot(ir, { designId = null, revision = null, withGlb = true, includeGlbBytes = false } = {}) {
  const opened = openDesign(ir);
  if (!opened.ok) {
    return { ok: false, error: "design_did_not_compile", message: `the design did not compile: ${(opened.errors || []).join("; ")}`, errors: opened.errors || [] };
  }
  const { session } = opened;
  const verdict = verdictFromSession(session);
  const graphJson = session.graph.toJSON();
  const { envelopeM, massKg, skipped } = envelopeAndMassFromGraph(graphJson);
  // Prefer the solver's own mass outputs when present (same numbers the
  // verdict rests on); fall back to summed part masses, labelled.
  const solverMass = session.results()
    .filter((e) => e?.solver?.id === "mass.part" && Number.isFinite(e.outputs?.mass?.value))
    .reduce((s, e) => s + e.outputs.mass.value, 0);
  const hasSolverMass = session.results().some((e) => e?.solver?.id === "mass.part" && Number.isFinite(e.outputs?.mass?.value));

  let glb = null, glbBytes = null;
  if (withGlb) {
    const { glb: bytes, skipped: glbSkipped } = await designIrToGlb(graphJson);
    if (bytes?.length) {
      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      glb = {
        ref: `conkay-glb:sha256:${sha256}`,
        sha256,
        bytes: bytes.length,
        units: "mm",
        source: "designIrToGlb (lib/conkay/cad-glb.js) over the compiled graph; 1 GLB unit = 1 mm; ref is the content hash — durable store persists bytes under it, served at /api/conkay/inhabit/glb/<sha256>",
        ...(glbSkipped?.length ? { skipped: glbSkipped } : {}),
      };
      if (includeGlbBytes) glbBytes = bytes;
    }
  }
  const materials = [...new Set((graphJson.nodes || []).map((n) => n.material).filter(Boolean))];
  return {
    ok: true,
    ir,
    designId, revision,
    verdict,
    envelopeM,
    envelopeSource: envelopeM
      ? "union bounding box of tessellated parts (designIrParts over compiled graph, mm -> m; width=x, depth=y, height=z)"
      : null,
    massKg: hasSolverMass ? r6(solverMass) : massKg,
    massSource: hasSolverMass ? "mass.part solver outputs" : massKg != null ? "summed tessellated part masses" : null,
    glb,
    ...(glbBytes ? { glbBytes } : {}),
    skippedParts: skipped,
    material: materials.length === 1 ? materials[0] : null,
    materials,
  };
}

/** Re-solve via the compose seam: typed solver chain (compose/chain.js). */
export function solveWithChain(chainSteps) {
  const r = runChain(chainSteps);
  if (!r.ok) {
    return { ok: false, error: r.error || "chain_invalid", message: r.message || (r.errors || []).join("; ") || "chain did not run", errors: r.errors || [], questions: r.questions || [] };
  }
  return {
    ok: true,
    verdict: {
      status: r.verdict,
      source: "compose runChain verdict (lib/conkay/compose/chain.js)",
      order: r.order,
      steps: r.steps.map((s) => ({ id: s.id, check: s.check, status: s.status })),
      trace: r.trace,
    },
    chain: r,
  };
}

/**
 * Default round-trip solver. intent:
 *   { edits: [{ id, value }] }  parameter edits (build/edit.js ids)
 *   { chainSteps: [...] }       compose chain re-solve (verdict only;
 *                               envelope/mass/glb must come from the
 *                               caller or stay withdrawn — see roundtrip)
 *   { text: "..." }             refuses: planner seam required upstream
 */
export async function defaultSolve({ ir = null, intent = {}, designId = null, revision = null } = {}) {
  if (Array.isArray(intent.chainSteps) && intent.chainSteps.length) {
    return solveWithChain(intent.chainSteps);
  }
  if (Array.isArray(intent.edits) && intent.edits.length) {
    if (!ir) return { ok: false, error: "no_design_ir", message: "parameter edits need the design IR to edit" };
    const applied = applyEdits(ir, intent.edits);
    if (!applied.ok) {
      return { ok: false, error: "edit_refused", message: `edit refused: ${(applied.errors || []).join("; ")}`, errors: applied.errors || [] };
    }
    const snap = await solveDesignSnapshot(applied.ir, { designId, revision });
    return snap.ok ? { ...snap, applied: applied.applied } : snap;
  }
  if (typeof intent.text === "string" && intent.text.trim()) {
    return {
      ok: false, error: "planner_seam_required",
      message: "a text-only edit intent needs the planner / edit-text seam to become parameter edits or a chain first; the artifact is unchanged — no cosmetic tweak pretending to be a re-solve",
    };
  }
  return { ok: false, error: "empty_intent", message: "send edits [{id, value}], chainSteps, or text (via a planner-backed solver)" };
}
