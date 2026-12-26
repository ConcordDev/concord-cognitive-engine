
// CI-05 DTUs as in-world objects. Descriptor derivation only: the
// licence class comes from asset-license-gate classifyProvenance
// (P0-07/CI-17 substrate) — raw Mixamo (in_game_only raw asset)
// and blocked_pending are refused as placeable objects, unknown
// provenance is refused rather than guessed, ConKay Creative
// designs need their label. Placement anchors must exist in the
// caller-supplied anchor registry (B8 market-plaza anchors / hub
// districts); an unknown anchor is refused, not defaulted. The
// descriptor is record-only: no scene placement is claimed
// (editor, proof-blocked-editor). Behind cf.economy.dtuWorldObjects.
import { classifyProvenance } from "./asset-license-gate.js";
export function describeWorldObject(dtu, { anchorId = null,
  anchorIds = [] } = {}) {
  if (!dtu?.id) return { ok: false, reason: "missing-dtu-id" };
  const c = classifyProvenance(dtu);
  if (c.licenseClass === "blocked_pending")
    {return { ok: false, dtuId: dtu.id,
      reason: "licence-blocked-pending-refused", licenseClass: c.licenseClass };}
  if (c.isRawAsset && c.licenseClass === "in_game_only")
    {return { ok: false, dtuId: dtu.id,
      reason: "raw-mixamo-in-game-only-refused-as-object",
      licenseClass: c.licenseClass };}
  if (c.licenseClass === "unknown")
    {return { ok: false, dtuId: dtu.id,
      reason: "licence-unknown-never-guessed", licenseClass: "unknown" };}
  if (c.isCreative && !c.hasCreativeLabel)
    {return { ok: false, dtuId: dtu.id,
      reason: "creative-label-required", licenseClass: c.licenseClass };}
  const anchors = new Set(anchorIds);
  if (anchorId !== null && !anchors.has(anchorId))
    {return { ok: false, dtuId: dtu.id, reason: "unknown-anchor",
      anchorId, knownAnchors: anchors.size };}
  return { ok: true, descriptor: { dtuId: dtu.id,
    title: dtu.title ?? dtu.meta?.title ?? null,
    kind: dtu.meta?.kind ?? dtu.data?.kind ?? "dtu-object",
    licenseClass: c.licenseClass, isRawAsset: c.isRawAsset,
    isCreative: c.isCreative, anchorId,
    anchorValidated: anchorId !== null,
    recordOnly: true,
    placementProof: "proof-blocked-editor (descriptor only)" } };
}
export function describeWorldObjects(dtus = [], opts = {}) {
  const placed = [], refused = [];
  for (const dtu of dtus) {
    const r = describeWorldObject(dtu, opts);
    if (r.ok) placed.push(r.descriptor);
    else refused.push({ dtuId: r.dtuId ?? null, reason: r.reason });
  }
  return { placed, refused,
    empty: placed.length === 0,
    emptyReason: placed.length === 0
      ? "no-placeable-dtus-honest-empty" : null };
}
