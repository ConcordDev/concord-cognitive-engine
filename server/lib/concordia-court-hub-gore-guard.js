
// MA-10 Court/Hub gore regression guard. One choke point: every
// mature presentation decision (MA-05 ragdoll, MA-06 corpse,
// SY-C17 death) routes its zone through here first. In Court/Hub,
// gore is suppressed regardless of account eligibility, stored
// settings, or flags — no combination upgrades it. Zone ids are
// normalized across the names in tree ("court", "hub",
// "concordia-hub", "sovereign-court" style ids containing the
// token). MA-02 (editor gore presentation) remains
// proof-blocked-editor; this guard is the headless regression pin.
// Behind cf.mature.courtHubGoreGuard (default OFF) — note the guard
// itself only ever suppresses; flag off keeps MA-06's built-in
// Court/Hub suppression, so safety never depends on this flag.
export function normalizeZone(zone) {
  if (typeof zone !== "string" || !zone.trim()) return null;
  const z = zone.trim().toLowerCase();
  if (z === "court" || z.endsWith("-court") || z.endsWith("_court")
      || z.includes("sovereign-court")) return "court";
  if (z === "hub" || z === "concordia-hub" || z.endsWith("-hub")
      || z.endsWith("_hub")) return "hub";
  return z;
}
export function goreSuppressedInZone(zone) {
  const z = normalizeZone(zone);
  return z === "court" || z === "hub";
}
/** Apply guard to any presentation decision {presentation, gore,...}. */
export function guardPresentation(decision, zone) {
  if (!goreSuppressedInZone(zone)) return decision;
  return { ...decision, presentation: "fade", gore: "off",
    reason: "court-hub-gore-suppressed-ma10",
    suppressedFrom: decision?.presentation ?? null,
    editorPresentation: "proof-blocked-editor (MA-02)" };
}
