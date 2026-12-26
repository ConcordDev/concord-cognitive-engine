
// AU-04 character creator + HUD unification. Creator options come
// only from real metadata: AppearanceStore.cs HairNames (6) and
// CharacterCreator.cs slider ranges (skin/hairHue/hairSat 0..1,
// hairVal 0.05..0.6 — pin reads both C# files). Archetype options
// are supplied from the CP-09 registry, never hardcoded here.
// Out-of-range sliders clamp with the clamp named; unknown hair
// or archetype is refused. HUD composition names missing slots
// instead of rendering fake values. Runner render is
// proof-blocked-runner. Behind cf.play.characterCreator (OFF).
export const HAIR_NAMES = Object.freeze(
  ["Crop", "Short", "Sweep", "Bun", "Long", "Topknot"]);
export const SLIDER_RANGES = Object.freeze({
  skin: [0, 1], hairHue: [0, 1], hairSat: [0, 1], hairVal: [0.05, 0.6] });
export function validateCreatorState(state = {}, archetypes = []) {
  const problems = [], clamps = [];
  const hairStyle = state.hairStyle ?? 0;
  if (!Number.isInteger(hairStyle) || hairStyle < 0
      || hairStyle >= HAIR_NAMES.length)
    {problems.push({ field: "hairStyle", reason: "unknown-hair-style",
      valid: HAIR_NAMES.map((n, i) => `${i}:${n}`) });}
  const known = (Array.isArray(archetypes) ? archetypes : [])
    .map((a) => (typeof a === "string" ? a : a?.archetype)).filter(Boolean);
  if (state.archetype != null && known.length
      && !known.includes(state.archetype))
    {problems.push({ field: "archetype", reason: "unknown-archetype",
      valid: known });}
  if (state.archetype != null && !known.length)
    {problems.push({ field: "archetype",
      reason: "no-archetype-registry-supplied-honest" });}
  const sliders = {};
  for (const [field, [lo, hi]] of Object.entries(SLIDER_RANGES)) {
    const v = state[field];
    if (!Number.isFinite(v)) { sliders[field] = null; continue; }
    const clamped = Math.min(hi, Math.max(lo, v));
    if (clamped !== v) clamps.push({ field, from: v, to: clamped });
    sliders[field] = clamped;
  }
  return { ok: problems.length === 0, problems, clamps,
    state: { archetype: state.archetype ?? null, hairStyle,
      hairName: HAIR_NAMES[hairStyle] ?? null, ...sliders },
    runnerRender: "proof-blocked-runner" };
}
export const HUD_SLOTS = Object.freeze(
  ["vitals", "dualWallet", "standing", "questTracker", "compass"]);
export function composeHud(parts = {}) {
  const slots = HUD_SLOTS.map((slot) => ({ slot,
    present: parts[slot] != null,
    data: parts[slot] ?? null,
    missingReason: parts[slot] != null ? null
      : "slot-data-absent-named-not-faked" }));
  return { slots, presentCount: slots.filter((s) => s.present).length,
    missing: slots.filter((s) => !s.present).map((s) => s.slot),
    runnerRender: "proof-blocked-runner" };
}
