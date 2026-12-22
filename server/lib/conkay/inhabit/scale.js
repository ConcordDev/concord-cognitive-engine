// server/lib/conkay/inhabit/scale.js
//
// Human-scale arithmetic for Concordia inhabit (NEXT-GEN-AUDIT item 5,
// docs/CONKAY_SPATIAL_NEXT_GEN_SPEC.md Pillar 1: "step inside at real
// scale"). Pure functions, no I/O.
//
// Honesty rules enforced here:
//  - World units are metres, 1:1. A design is never silently rescaled to
//    look inhabitable; a display scale other than 1 is labelled as such
//    and the true-scale classification is still reported.
//  - Openings that were not stated are "unknown", never invented. A big
//    envelope with no stated door is "potentially walk-inside — openings
//    unknown", not "walk-inside".
//  - The human dimensions below are labelled design assumptions for the
//    scale check, not a building-code compliance claim.

/** Labelled assumptions the scale check is computed against. */
export const HUMAN_SCALE = Object.freeze({
  heightM: 1.75,
  eyeHeightM: 1.6,
  shoulderWidthM: 0.46,
  minDoorWidthM: 0.8,
  minDoorHeightM: 2.0,
  minHeadroomM: 2.1,
  minClearFootprintM: 0.9, // smallest clear dimension to stand/turn inside
  basis: "design assumptions for scale labelling (1.75 m person, 0.8x2.0 m door, 2.1 m headroom); not a code-compliance check",
});

const pos = (v) => (typeof v !== "boolean" && v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const r3 = (n) => Math.round(n * 1000) / 1000;

/** Normalize an envelope given as {widthM,depthM,heightM} or {x,y,z} (metres). */
export function normalizeEnvelopeM(envelope) {
  if (!envelope || typeof envelope !== "object") return null;
  const widthM = pos(envelope.widthM ?? envelope.x);
  const depthM = pos(envelope.depthM ?? envelope.y);
  const heightM = pos(envelope.heightM ?? envelope.z);
  if (widthM == null || depthM == null || heightM == null) return null;
  return { widthM, depthM, heightM };
}

function classify(env, door, headroomM, human) {
  const tooSmall = env.heightM < human.heightM
    || Math.min(env.widthM, env.depthM) < human.shoulderWidthM;
  if (tooSmall) return "inspect-only";
  if (!door) return "potentially-walk-inside-openings-unknown";
  const doorOk = door.widthM >= human.minDoorWidthM && door.heightM >= human.minDoorHeightM;
  const headOk = headroomM == null ? null : headroomM >= human.minHeadroomM;
  if (doorOk && headOk !== false
    && Math.min(env.widthM, env.depthM) >= human.minClearFootprintM) return "walk-inside";
  return "not-walk-inside";
}

const CLASS_LABEL = {
  "walk-inside": "WALK-INSIDE at true scale: door, headroom and footprint clear human scale",
  "potentially-walk-inside-openings-unknown": "POTENTIALLY WALK-INSIDE: envelope clears human scale but no door/opening was stated — entry is not verified, nothing invented",
  "not-walk-inside": "NOT WALK-INSIDE at true scale: stated door/headroom/footprint is below human scale",
  "inspect-only": "INSPECT-ONLY at true scale: smaller than a person — orbit/inspect it, you cannot walk inside it",
};

/**
 * Scale / walk-inside check for one envelope.
 *
 * walkInsideCheck({ envelopeM, openings?, displayScale?, human? })
 *   envelopeM: { widthM, depthM, heightM } true size in metres
 *   openings:  { door: { widthM, heightM }, ceilingHeightM } — only what
 *              the design actually states; omit what it does not.
 *   displayScale: world display multiplier (default 1 = true scale).
 * Returns the ratios, per-check pass/fail/unknown, and the classification
 * at true scale and (if scaled) at display scale, each labelled.
 */
export function walkInsideCheck({ envelopeM, openings = null, displayScale = 1, human = HUMAN_SCALE } = {}) {
  const env = normalizeEnvelopeM(envelopeM);
  if (!env) return { ok: false, error: "invalid_envelope", message: "envelopeM {widthM, depthM, heightM} in metres, all > 0, is required — dimensions are never invented" };
  const scale = pos(displayScale);
  if (scale == null) return { ok: false, error: "invalid_display_scale", message: "displayScale must be a positive number (1 = true scale)" };

  const doorRaw = openings?.door;
  const door = doorRaw && pos(doorRaw.widthM) != null && pos(doorRaw.heightM) != null
    ? { widthM: pos(doorRaw.widthM), heightM: pos(doorRaw.heightM) } : null;
  const ceilingM = pos(openings?.ceilingHeightM ?? openings?.headroomM);
  // Headroom falls back to envelope height only as a labelled upper bound:
  // the inside cannot be taller than the outside.
  const headroomM = ceilingM ?? env.heightM;
  const headroomSource = ceilingM != null ? "stated ceiling height" : "envelope height (upper bound; interior ceiling not stated)";

  const check = (name, actualM, requiredM, source) => ({
    name,
    actualM: actualM == null ? null : r3(actualM),
    requiredM,
    status: actualM == null ? "unknown" : actualM >= requiredM ? "pass" : "fail",
    source,
  });
  const checks = [
    check("door-width", door?.widthM ?? null, human.minDoorWidthM, door ? "stated door" : "no door stated"),
    check("door-height", door?.heightM ?? null, human.minDoorHeightM, door ? "stated door" : "no door stated"),
    check("headroom", headroomM, human.minHeadroomM, headroomSource),
    check("clear-footprint", Math.min(env.widthM, env.depthM), human.minClearFootprintM, "smallest envelope footprint dimension"),
    check("envelope-height-vs-person", env.heightM, human.heightM, "envelope height vs assumed person height"),
  ];

  const trueClass = classify(env, door, headroomM, human);
  const displayEnv = { widthM: env.widthM * scale, depthM: env.depthM * scale, heightM: env.heightM * scale };
  const displayDoor = door ? { widthM: door.widthM * scale, heightM: door.heightM * scale } : null;
  const displayClass = scale === 1 ? trueClass
    : classify(displayEnv, displayDoor, headroomM * scale, human);

  return {
    ok: true,
    unit: "m",
    worldUnitsPerMetre: 1,
    trueScale: scale === 1,
    displayScale: scale,
    envelopeM: { widthM: r3(env.widthM), depthM: r3(env.depthM), heightM: r3(env.heightM) },
    displayEnvelopeM: { widthM: r3(displayEnv.widthM), depthM: r3(displayEnv.depthM), heightM: r3(displayEnv.heightM) },
    human: { ...human },
    ratios: {
      heightVsPerson: r3(env.heightM / human.heightM),
      widthVsShoulder: r3(env.widthM / human.shoulderWidthM),
      depthVsShoulder: r3(env.depthM / human.shoulderWidthM),
      eyeHeightFractionOfHeight: r3(human.eyeHeightM / env.heightM),
    },
    door: door ? { ...door, source: "stated" } : null,
    headroom: { heightM: r3(headroomM), source: headroomSource },
    checks,
    classification: trueClass,
    label: CLASS_LABEL[trueClass],
    ...(scale === 1 ? {} : {
      displayClassification: displayClass,
      displayLabel: `DISPLAYED AT x${scale} — NOT TRUE SCALE. At display size: ${CLASS_LABEL[displayClass]}. True-scale classification above still governs what the design is.`,
    }),
  };
}

// Game-load material vocabulary (lib/materials/stress.js MATERIALS keys,
// plus the brick->stone alias world.js applies). A ConKay material with no
// honest game analogue (polymer, composite, ...) maps to null and the
// stress run refuses by name instead of inventing a material.
export const GAME_MATERIALS = Object.freeze(["thatch", "wood", "stone", "steel", "glass"]);
const GAME_MATERIAL_ALIAS = { brick: "stone" };
const MATERIAL_PATTERNS = [
  [/thatch|straw/, "thatch"],
  [/wood|timber|fir|pine|oak|bamboo/, "wood"],
  [/concrete|stone|brick|masonry|granite|marble/, "stone"],
  [/steel|stainless|iron|alumin|titanium|copper|metal/, "steel"],
  [/glass/, "glass"],
];

/**
 * Map a design material (or an explicitly stated game material) onto the
 * game-load vocabulary. Returns { gameMaterial, source } or
 * { gameMaterial: null, source } when there is no honest mapping.
 */
export function gameMaterialFor({ gameMaterial = null, material = null } = {}) {
  if (gameMaterial != null && String(gameMaterial).trim() !== "") {
    const g = String(gameMaterial).trim().toLowerCase();
    const resolved = GAME_MATERIAL_ALIAS[g] || g;
    if (GAME_MATERIALS.includes(resolved)) {
      return { gameMaterial: resolved, source: `stated game material "${g}"${resolved !== g ? ` (alias of ${resolved} in the world stress model)` : ""}` };
    }
    return { gameMaterial: null, source: `stated game material "${g}" is not in the world stress model (${GAME_MATERIALS.join(", ")})` };
  }
  if (material != null && String(material).trim() !== "") {
    const m = String(material).trim().toLowerCase();
    for (const [re, g] of MATERIAL_PATTERNS) {
      if (re.test(m)) return { gameMaterial: g, source: `mapped from design material "${material}" to game material "${g}" (game-load approximation, labelled)` };
    }
    return { gameMaterial: null, source: `design material "${material}" has no analogue in the world stress model (${GAME_MATERIALS.join(", ")})` };
  }
  return { gameMaterial: null, source: "no material stated on the design" };
}
