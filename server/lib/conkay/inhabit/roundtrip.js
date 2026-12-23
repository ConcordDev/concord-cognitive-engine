// server/lib/conkay/inhabit/roundtrip.js
//
// Conversational round-trip (spatial spec Pillar 2): the inhabited
// artifact is edited in place — same artifact id, revision increments,
// the real solver re-runs, and the stale verdict is WITHDRAWN from the
// moment the edit begins until the re-solve lands. Nobody ever sees the
// old PASS attached to the new shape.
//
// State machine (pure values; persistence is the caller's):
//   createArtifact(design)            -> artifact at revision N, verdict current
//   beginEdit(artifact, intent)       -> { withdrawn, pending }
//        withdrawn: same artifact, verdict null, verdictState
//                   "withdrawn-pending-resolve", previousVerdict recorded
//                   as withdrawn (status + revision only, not quotable
//                   as current), manifest null (the old manifest's hash
//                   no longer describes this shape).
//   roundTripEdit(artifact, intent, { solve, onWithdrawn })
//        onWithdrawn(withdrawn) fires BEFORE the solver is awaited, so a
//        UI/socket layer can drop the badge immediately.
//        solve failure/refusal -> { ok:false, artifact: ORIGINAL } — the
//        artifact does not change and the refusal says why (spec: "the
//        artifact does not change and Kay says so").
//        solve success -> revision N+1, same artifactId/designId, new
//        verdict/envelope/mass, new manifest (or a labelled manifest
//        refusal if the re-solve came back unverified), history entry.
//        A GLB the solver did not regenerate is withdrawn, never carried
//        over from the previous revision.

import { buildSpawnManifest, classifyVerdict } from "./manifest.js";
import { defaultSolve } from "./solve.js";

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

/**
 * Create the inhabited artifact state from a design snapshot:
 * { designId, revision, name?, ir?, envelopeM, massKg, verdict, glb?,
 *   material?, gameMaterial?, floors?, openings?, displayScale?,
 *   worldId?, position?, rotationY? }
 * Refuses (labelled) exactly where buildSpawnManifest refuses — an
 * unverified design does not become an inhabited artifact.
 */
export function createArtifact(design = {}) {
  const built = buildSpawnManifest(design);
  if (!built.ok) return built;
  const m = built.manifest;
  return {
    ok: true,
    artifact: {
      artifactId: m.artifactId,
      designId: m.designId,
      revision: m.revision,
      name: m.name,
      ir: design.ir ?? null,
      envelopeM: m.envelopeM,
      massKg: m.massKg,
      verdict: clone(m.engineeringVerdict),
      verdictState: "current",
      glb: clone(m.glb),
      material: design.material ?? null,
      gameMaterial: m.gameMaterial,
      floors: m.floors,
      openings: design.openings ?? null,
      displayScale: m.scale.displayScale,
      worldId: design.worldId ?? null,
      position: design.position ?? null,
      rotationY: design.rotationY ?? 0,
      manifest: m,
      history: [],
    },
  };
}

function validateIntent(intent) {
  if (!intent || typeof intent !== "object") return "intent is required: { text } and/or { edits: [{id, value}] } and/or { chainSteps }";
  const hasText = typeof intent.text === "string" && intent.text.trim().length > 0;
  const hasEdits = Array.isArray(intent.edits) && intent.edits.length > 0;
  const hasChain = Array.isArray(intent.chainSteps) && intent.chainSteps.length > 0;
  if (!hasText && !hasEdits && !hasChain) return "empty intent: send text, edits [{id, value}], or chainSteps — an edit that changes nothing is not an edit";
  return null;
}

/**
 * Begin an edit: withdraw the verdict immediately. Returns the withdrawn
 * artifact state (safe to show: it carries no current verdict and no
 * manifest) plus the pending token roundTripEdit completes.
 */
export function beginEdit(artifact, intent) {
  const problem = validateIntent(intent);
  if (problem) return { ok: false, error: "invalid_intent", message: problem };
  if (!artifact?.artifactId || !Number.isInteger(artifact.revision)) {
    return { ok: false, error: "invalid_artifact", message: "artifact from createArtifact is required" };
  }
  const withdrawn = {
    ...artifact,
    verdict: null,
    verdictState: "withdrawn-pending-resolve",
    previousVerdict: {
      revision: artifact.revision,
      status: artifact.verdict?.status ?? artifact.verdict?.verdict ?? null,
      withdrawn: true,
      label: `verdict from revision ${artifact.revision} WITHDRAWN pending re-solve — do not quote it for the edited shape`,
    },
    manifest: null,
    manifestWithdrawn: {
      revision: artifact.revision,
      manifestHash: artifact.manifest?.manifestHash ?? null,
      label: "previous spawn manifest withdrawn; it described the pre-edit shape",
    },
  };
  return {
    ok: true,
    withdrawn,
    pending: {
      artifactId: artifact.artifactId,
      designId: artifact.designId,
      fromRevision: artifact.revision,
      toRevision: artifact.revision + 1,
      intent: clone(intent),
    },
  };
}

/**
 * Complete one conversational edit round-trip.
 * solve: injectable solver fn ({ artifact, intent, ir, designId,
 * revision }) -> solver result (see solve.js for the shape). Defaults to
 * the real deterministic/compose seams.
 */
export async function roundTripEdit(artifact, intent, { solve = defaultSolve, onWithdrawn = null } = {}) {
  const begun = beginEdit(artifact, intent);
  if (!begun.ok) return { ...begun, artifact };
  const { withdrawn, pending } = begun;
  if (typeof onWithdrawn === "function") onWithdrawn(withdrawn);

  let result;
  try {
    result = await solve({
      artifact: withdrawn, intent: pending.intent,
      ir: artifact.ir ?? null, designId: artifact.designId, revision: pending.toRevision,
    });
  } catch (e) {
    result = { ok: false, error: "solver_threw", message: String(e?.message || e) };
  }
  if (!result?.ok) {
    return {
      ok: false,
      error: result?.error || "resolve_failed",
      message: result?.message || "re-solve failed; the artifact is unchanged",
      errors: result?.errors || [],
      ...(result?.questions ? { questions: result.questions } : {}),
      artifact, // original, verdict current again — nothing changed
      withdrawnWasTransient: true,
      label: "EDIT REFUSED — artifact unchanged at revision " + artifact.revision + "; the withdrawn verdict is restored because the shape never changed",
    };
  }

  const next = {
    ...artifact,
    revision: pending.toRevision,
    ir: result.ir ?? artifact.ir ?? null,
    // Envelope/mass the solver did not regenerate are withdrawn, never
    // carried onto the new shape (same rule as the GLB below): a chain
    // re-solve returns a verdict only, so its manifest refuses labelled
    // instead of spawning the old envelope under the new verdict.
    envelopeM: result.envelopeM ?? null,
    massKg: result.massKg !== undefined ? result.massKg : null,
    verdict: clone(result.verdict ?? null),
    verdictState: classifyVerdict(result.verdict ?? null) === "unverified" ? "unverified" : "current",
    // Never carry a stale mesh onto a new shape.
    glb: result.glb !== undefined ? clone(result.glb) : null,
    material: result.material !== undefined ? result.material : artifact.material,
    history: [...(artifact.history || []), {
      fromRevision: pending.fromRevision,
      toRevision: pending.toRevision,
      intent: clone(intent),
      applied: result.applied ?? null,
      verdictBefore: artifact.verdict?.status ?? artifact.verdict?.verdict ?? null,
      verdictAfter: result.verdict?.status ?? result.verdict?.verdict ?? null,
    }],
  };
  delete next.previousVerdict;
  delete next.manifestWithdrawn;

  const built = buildSpawnManifest({
    designId: next.designId, revision: next.revision, name: next.name,
    envelopeM: next.envelopeM,
    envelopeSource: result.envelopeSource || undefined,
    massKg: next.massKg, massSource: result.massSource || undefined,
    verdict: next.verdict, glb: next.glb,
    material: next.material, gameMaterial: artifact.gameMaterial ?? undefined,
    floors: next.floors ?? undefined, openings: next.openings ?? undefined,
    displayScale: next.displayScale, worldId: next.worldId ?? undefined,
    position: next.position ?? undefined, rotationY: next.rotationY,
  });
  next.manifest = built.ok ? built.manifest : null;
  return {
    ok: true,
    artifact: next,
    applied: result.applied ?? null,
    manifestRefusal: built.ok ? null : { error: built.error, label: built.label, message: built.message },
    label: built.ok
      ? `re-solved at revision ${next.revision}; verdict ${next.verdict?.status ?? next.verdict?.verdict ?? "unknown"} is current for this shape`
      : `re-solved at revision ${next.revision} but no spawn manifest (${built.error}): ${built.label}`,
  };
}
