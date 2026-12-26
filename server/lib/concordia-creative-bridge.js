
// CI-08 ConKay Creative-mode bridge (contract + validation, record-only).
// Two design classes cross into Concordia and must never be confused:
//  - engineering designs: existing conkay/inhabit spawn manifest, verdict
//    verbatim (classifyVerdict reused; unverified refused there).
//  - Creative designs (firearms/spells/benches, SY-C36/G11/G12): NOT
//    physics/engineering artifacts. They carry the explicit label
//    "non-physics Concordia design" and must never claim a ConKay
//    engineering verdict. A Creative record wearing PASS is refused.
// Licence gate: a design with no licence field (or licence "none"/
// "unknown") is refused by name — nothing crosses unlicensed.
// CK-SC-10 (ConKay plan cross-plan gate) is NOT decided here: records
// are stamped ckSc10:"pending-cross-plan-confirmation" and this module
// only validates + records; it spawns nothing, mints nothing, charges
// no CC/Sparks (money off, record-only). Behind cf.creative.conkayBridge.
import { classifyVerdict } from "./conkay/inhabit/manifest.js";
export const CREATIVE_LABEL = "non-physics Concordia design";
export const CREATIVE_KINDS = Object.freeze(
  ["firearm", "spell", "gunsmithing-bench", "spellcrafting-desk", "creative-item"]);
const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
export function validateCreativeDesign(design = {}) {
  const errors = [];
  if (!clean(design.designId)) errors.push("missing-design-id");
  if (!CREATIVE_KINDS.includes(design.kind)) errors.push("unknown-creative-kind");
  if (design.label !== CREATIVE_LABEL) errors.push("missing-non-physics-label");
  const licence = clean(design.licence);
  if (!licence || ["none", "unknown", "unlicensed"].includes(licence.toLowerCase()))
    {errors.push("licence-gate: no licence on design");}
  // Creative designs have no engineering verdict; claiming one is the
  // exact confusion this bridge exists to prevent.
  if (design.verdict !== undefined && design.verdict !== null)
    {errors.push("creative-design-claims-engineering-verdict");}
  if (design.physicsVerified === true)
    {errors.push("creative-design-claims-physics-verification");}
  return { ok: errors.length === 0, errors };
}
/** Record-only bridge entry. Never spawns/mints/charges. */
export function bridgeRecord(design = {}, { nowMs = 0 } = {}) {
  if (design.designClass === "engineering") {
    const cls = classifyVerdict(design.verdict);
    if (cls === "unverified")
      {return { ok: false, reason: "design_unverified", designClass: "engineering" };}
    return { ok: true, record: Object.freeze({
      designId: clean(design.designId), designClass: "engineering",
      verdictClass: cls, label: "ConKay engineering design (verdict verbatim)",
      ckSc10: "pending-cross-plan-confirmation", spawned: false,
      charged: null, recordedAtMs: nowMs }) };
  }
  const v = validateCreativeDesign(design);
  if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
  return { ok: true, record: Object.freeze({
    designId: design.designId, designClass: "creative", kind: design.kind,
    label: CREATIVE_LABEL, licence: design.licence,
    ckSc10: "pending-cross-plan-confirmation", spawned: false,
    charged: null, recordedAtMs: nowMs }) };
}
