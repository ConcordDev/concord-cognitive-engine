
// CI-11 lens districts + portals. Substrate: lens-portal-registry
// LENS_PORTALS (20 priority lenses mapped to portal buildings with
// district + requiredSkillLevel). Every portal lensId must exist
// in the real lens registry ids supplied by the caller (pin parses
// concord-frontend/lib/lens-registry.ts); a portal for an unknown
// lens is refused, and registry lenses with no portal are counted
// as honest not-configured, never silently portalised. Transition
// validation enforces requiredSkillLevel. Placement/look is
// editor work, labelled. Behind cf.economy.lensDistricts (OFF).
import { LENS_PORTALS } from "./lens-portal-registry.js";
export function lensDistrictRegistry({ lensIds = [],
  portals = LENS_PORTALS } = {}) {
  const known = new Set(lensIds);
  const valid = [], refused = [];
  for (const p of portals) {
    if (!known.has(p.lensId)) {
      refused.push({ lensId: p.lensId, reason: "lens-not-in-registry" });
      continue;
    }
    valid.push({ lensId: p.lensId, label: p.label ?? null,
      district: p.district ?? null,
      buildingType: p.buildingType ?? null,
      requiredSkillLevel: p.requiredSkillLevel ?? 0 });
  }
  const districts = {};
  for (const v of valid) {
    const d = v.district ?? "unassigned";
    (districts[d] ??= []).push(v.lensId);
  }
  const portalised = new Set(valid.map((v) => v.lensId));
  const notConfigured = lensIds.filter((id) => !portalised.has(id));
  return { portals: valid, refused, districts,
    counts: { registryLenses: lensIds.length,
      portalised: valid.length, refused: refused.length,
      notConfigured: notConfigured.length },
    notConfiguredSample: notConfigured.slice(0, 10),
    notConfiguredReason: "registry lens has no portal row — honest, "
      + "not auto-portalised",
    placementProof: "proof-blocked-editor (portal placement/look)" };
}
export function validatePortalTransition(registry, { lensId,
  skillLevel = 0 } = {}) {
  const portal = registry?.portals?.find((p) => p.lensId === lensId);
  if (!portal)
    {return { ok: false, lensId, reason: "lens-not-configured-no-portal" };}
  if (!Number.isFinite(skillLevel) || skillLevel < portal.requiredSkillLevel)
    {return { ok: false, lensId, reason: "skill-level-too-low",
      requiredSkillLevel: portal.requiredSkillLevel,
      skillLevel: Number.isFinite(skillLevel) ? skillLevel : null };}
  return { ok: true, lensId, district: portal.district,
    transition: "portal-descriptor-validated",
    note: "scene transition itself is client/editor proof-blocked" };
}
