// server/lib/conkay/inhabit/index.js
//
// Concordia inhabit (NEXT-GEN-AUDIT item 5; spatial spec Pillars 1-2):
// spawn a solved ConKay design into the world at true scale with its
// engineering verdict attached, edit it conversationally in place
// (same artifact id, revision increments, stale verdict withdrawn until
// the real solver re-runs), and run in-world game-load stress whose
// receipt is labelled GAME-LOAD and never merged with the engineering
// verdict. Unverified designs refuse to spawn, labelled.
//
// This module is pure/state-value only — no DB, no socket, no shared-file
// edits. Wiring (returned to the parent lane, not applied here):
//
//   import { createArtifact, roundTripEdit, runInWorldStress,
//            solveDesignSnapshot } from "../lib/conkay/inhabit/index.js";
//
//   // conkay_design.inhabit.spawn { designId, worldId, position, openings? }
//   //   loadRow(db, designId, actor) + sessionFor(...) as in the edit
//   //   action; snap = await solveDesignSnapshot(irFromSession, {...});
//   //   made = createArtifact({ designId, revision: session.graph.revision,
//   //     name, ir, ...snap, worldId, position, openings });
//   //   if (!made.ok) return made; // labelled refusal (unverified etc.)
//   //   overlap-check + INSERT world_buildings from
//   //   made.artifact.manifest.worldBuilding and mint the blueprint DTU
//   //   from .worldBuilding.blueprint, following gamedesign
//   //   building-publish steps 3-6 (overlap PAD check, dtus insert,
//   //   world_buildings insert, world:building-spawned emit) — plus
//   //   persist the artifact state (designId, revision, manifestHash)
//   //   so inhabit.edit/stress can reload it; emit manifest + labels.
//   // conkay_design.inhabit.edit { designId, text?|edits?|chainSteps? }
//   //   roundTripEdit(artifact, intent, { onWithdrawn: (w) =>
//   //     emit("conkay:inhabit-verdict-withdrawn", w) }) — text intents
//   //   need a planner-backed solve fn injected; edits/chainSteps use
//   //   the deterministic default. On ok, persist the new revision via
//   //   the existing conkay_design_edits log + update the world row dims.
//   // conkay_design.inhabit.stress { designId, scenario, magnitude }
//   //   runInWorldStress(artifact, { scenario, magnitude }) -> receipt;
//   //   store/emit the receipt as-is (game-load label intact).
//
// Wired since: spawn insert/emit (spawn.js), artifact + GLB persistence
// (durable/state-store.js) with a GLB serving route
// (/api/conkay/inhabit/glb/<sha256>), per-design GLB in
// BuildingRenderer3D, and inhabit camera/collision shape in the
// frontend (lib/conkay/inhabit-camera.ts). Hand gaps that remain,
// labelled: the Godot/Unity clients' first-person rigs are not rewired
// to this manifest, and collision is envelope+openings, not interior
// collision meshes.

export { HUMAN_SCALE, GAME_MATERIALS, normalizeEnvelopeM, walkInsideCheck, gameMaterialFor } from "./scale.js";
export {
  MANIFEST_KIND, MANIFEST_VERSION, buildSpawnManifest, manifestHashOf,
  verifyManifestHash, verdictStatus, classifyVerdict, verdictLabel,
} from "./manifest.js";
export { solveDesignSnapshot, solveWithChain, defaultSolve, verdictFromSession, envelopeAndMassFromGraph } from "./solve.js";
export { createArtifact, beginEdit, roundTripEdit } from "./roundtrip.js";
export { STRESS_RECEIPT_KIND, GAME_LOAD_LABEL, runInWorldStress, verifyStressReceipt } from "./stress.js";
export { spawnArtifact } from "./spawn.js";
