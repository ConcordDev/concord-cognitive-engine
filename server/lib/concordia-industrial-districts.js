
// CP-W05 industrial + riverside + landing pads + forge + Creative
// bench anchors, derived from the real city-layout.json
// (industrial 16, riverside 5, landing pads 3). The forge anchor
// is the layout's real service-forge building; its panel is
// SY-G09 behind cf.gear.forgePanel. The Creative bench anchor
// derives from the real station-workshop building and is labelled
// a non-physics Concordia design space (CI-08): designs made
// there never wear a ConKay engineering verdict and the licence
// gate applies. Backing-less services stay not-configured.
// Behind cf.hub.industrialDistricts (default OFF).
import { serviceStatus } from "./concordia-academy-observatory.js";
export function industrialAnchors(layout) {
  const buildings = layout?.buildings || [];
  const inDistricts = buildings.filter((b) =>
    ["concordia-hub:industrial", "concordia-hub:riverside"]
      .includes(b.district_id));
  const anchors = inDistricts.map((b) => ({
    anchorId: `anchor:${b.id}`, buildingId: b.id, name: b.name,
    district_id: b.district_id, building_type: b.building_type,
    position: b.position, ...serviceStatus(b) }));
  const forge = anchors.find((a) => a.buildingId === "service-forge");
  if (forge) {Object.assign(forge, { role: "forge",
    integrationFlags: ["cf.gear.forgePanel"],
    note: "SY-G09 forge panel; anchor only, no craft executed here" });}
  const bench = anchors.find((a) => a.buildingId === "station-workshop");
  if (bench) {Object.assign(bench, { role: "creative-bench",
    integrationFlags: ["cf.creative.conkayBridge",
      "cf.creative.gunsmithingBench", "cf.creative.spellcraftingDesk"],
    designClass: "non-physics Concordia design",
    note: "CI-08: licence gate applies; never an engineering verdict" });}
  const pads = (layout?.landingPads || []).map((p) => ({
    anchorId: `anchor:${p.id}`, buildingId: p.id, name: p.name,
    district_id: p.district_id, building_type: "landing-pad",
    position: p.position, radius_m: p.radius_m, status: "landing-pad" }));
  const all = [...anchors, ...pads]
    .sort((a, b) => a.anchorId.localeCompare(b.anchorId));
  return { anchors: all,
    counts: { industrial: inDistricts.filter((b) =>
        b.district_id.endsWith("industrial")).length,
      riverside: inDistricts.filter((b) =>
        b.district_id.endsWith("riverside")).length,
      landingPads: pads.length, total: all.length,
      notConfigured: all.filter((a) => a.status === "not-configured").length },
    editorProof: "proof-blocked-editor (district look); registry/table only" };
}
