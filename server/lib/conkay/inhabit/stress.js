// server/lib/conkay/inhabit/stress.js
//
// In-world stress: run the existing deterministic district load model
// (domains/world.js runDistrictStressTest, the world.stress-test action)
// against one inhabited artifact and write a receipt back.
//
// Label separation is the whole point (audit item 5: "labelled game-load
// vs engineering verdict"; spatial spec honesty rules):
//  - The game result lives under `gameLoad` and is labelled GAME-LOAD on
//    every surface. Its status (passed/marginal/failed in game units) is
//    never called a verdict and never overwrites, merges with, or
//    "updates" the engineering verdict.
//  - The engineering verdict is carried separately, verbatim (deep
//    clone), under `engineeringVerdict`, with its own label.
//  - A game-load failure on an engineering-PASS design (and vice versa)
//    is a representable, expected outcome — the two models answer
//    different questions and the receipt says so.
//  - Unknown game material refuses by name; floors/health assumptions
//    are labelled, never silent.

import { runDistrictStressTest } from "../../../domains/world.js";
import { canonicalStringify, sha256Hex } from "../nextgen/store.js";
import { classifyVerdict, verdictLabel, verdictStatus } from "./manifest.js";
import { gameMaterialFor } from "./scale.js";

export const STRESS_RECEIPT_KIND = "conkay.inhabit.stress-receipt";
export const GAME_LOAD_LABEL = "GAME-LOAD — deterministic district load model in game units; NOT an engineering verdict";

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

/**
 * Run one in-world stress scenario against an artifact or manifest.
 *
 * runInWorldStress(source, { scenario, magnitude, gameMaterial?, floors?,
 *                            healthPct?, runStress? })
 *   source: artifact (roundtrip.js) or manifest (manifest.js) — anything
 *           carrying artifactId/designId, revision, verdict/
 *           engineeringVerdict, and material/gameMaterial/floors.
 *   runStress: injectable seam, defaults to the real
 *           runDistrictStressTest(buildings, scenario, magnitude).
 * -> { ok: true, receipt } | { ok: false, error, label, message }
 */
export function runInWorldStress(source = {}, {
  scenario, magnitude, gameMaterial = null, floors = null, healthPct = null,
  runStress = runDistrictStressTest,
} = {}) {
  const artifactId = source.artifactId ?? source.designId ?? null;
  const revision = source.revision ?? null;
  const verdict = source.engineeringVerdict ?? source.verdict ?? null;
  if (!artifactId || !Number.isInteger(revision)) {
    return { ok: false, error: "invalid_artifact", label: "REFUSED: no artifact", message: "an inhabited artifact or spawn manifest (artifactId + revision) is required" };
  }
  // Any unverified verdict refuses — withdrawn, absent, NOT_COMPUTED,
  // ERROR, or stale. A FAIL verdict is verified and may be stressed.
  if (source.verdictState === "withdrawn-pending-resolve" || classifyVerdict(verdict) === "unverified") {
    return {
      ok: false, error: "design_unverified",
      label: `UNVERIFIED — stress receipt refused: ${verdictLabel(verdict)}`,
      message: "re-solve first: a game-load receipt must never be the only verdict-shaped thing attached to a design",
      artifactId, revision,
    };
  }
  const gm = gameMaterialFor({
    gameMaterial: gameMaterial ?? source.gameMaterial ?? null,
    material: source.material ?? null,
  });
  if (!gm.gameMaterial) {
    return {
      ok: false, error: "unknown_game_material",
      label: `REFUSED: ${gm.source} — game material is not invented`,
      message: "state a gameMaterial the world stress model knows (thatch, wood, stone, steel, glass) or a design material that maps to one",
      artifactId, revision,
    };
  }
  const floorsUsed = Number.isInteger(floors) && floors > 0 ? floors
    : Number.isInteger(source.floors) && source.floors > 0 ? source.floors : 1;
  const floorsSource = floorsUsed === floors && floors != null ? "stated for this run"
    : floorsUsed === source.floors && source.floors != null ? "stated on the design/manifest"
    : "assumed 1 (floors not stated — labelled assumption, affects game load)";
  const health = Number.isFinite(Number(healthPct)) && healthPct != null
    ? Math.max(0.2, Math.min(1, Number(healthPct))) : 1;
  const healthSource = healthPct == null ? "assumed undamaged (health_pct 1)"
    : health !== Number(healthPct) ? `stated ${healthPct}, clamped to ${health} (model range 0.2–1)`
    : "stated for this run";

  const building = {
    id: artifactId,
    name: source.name ?? artifactId,
    material: gm.gameMaterial,
    floors: floorsUsed,
    health_pct: health,
  };
  const run = runStress([building], String(scenario || ""), magnitude);
  if (!run?.ok) {
    return {
      ok: false, error: "stress_scenario_refused",
      label: `GAME-LOAD REFUSED: ${run?.error || "scenario did not run"}`,
      message: run?.error || "scenario did not run",
      artifactId, revision,
    };
  }
  const detail = run.result.details.find((d) => d.buildingId === artifactId) || run.result.details[0];
  if (!detail) {
    return {
      ok: false, error: "stress_skipped",
      label: "GAME-LOAD SKIPPED: the stress model did not test this building (unknown material in model)",
      message: "the district stress model skipped this building; no game-load result is claimed",
      artifactId, revision,
    };
  }

  const receipt = {
    kind: STRESS_RECEIPT_KIND,
    version: 1,
    artifactId,
    designId: source.designId ?? artifactId,
    revision,
    manifestHash: source.manifest?.manifestHash ?? source.manifestHash ?? null,
    label: GAME_LOAD_LABEL,
    gameLoad: {
      label: GAME_LOAD_LABEL,
      source: "world.stress-test runDistrictStressTest (server/domains/world.js)",
      model: run.result.model,
      scenario: run.result.scenario,
      magnitude: run.result.magnitude,
      gameMaterial: gm.gameMaterial,
      gameMaterialSource: gm.source,
      floors: floorsUsed,
      floorsSource,
      healthPct: health,
      healthSource,
      // Game status, deliberately NOT named "verdict".
      status: detail.status,
      state: detail.state,
      stressGameUnits: detail.stress,
      ratioToUltimate: detail.ratio,
    },
    // Carried separately, verbatim. Game-load never touches this.
    engineeringVerdict: clone(verdict),
    engineeringVerdictStatus: verdictStatus(verdict),
    engineeringVerdictClass: classifyVerdict(verdict),
    engineeringVerdictLabel: verdictLabel(verdict),
    separation: "gameLoad answers 'does the game district model break it'; engineeringVerdict answers 'did ConKay's solvers verify it'. Neither overrides the other; a game-load failure does not fail the engineering verdict and an engineering PASS does not make the game load pass.",
  };
  receipt.receiptHash = sha256Hex(canonicalStringify(receipt));
  return { ok: true, receipt };
}

/** Verify a stress receipt's hash (tamper-evidence over both labels). */
export function verifyStressReceipt(receipt) {
  if (!receipt || typeof receipt.receiptHash !== "string") return false;
  const { receiptHash, ...body } = receipt;
  return sha256Hex(canonicalStringify(body)) === receiptHash;
}
