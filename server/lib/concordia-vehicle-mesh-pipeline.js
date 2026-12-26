
// SY-06 vehicle meshes via the FLUX->TRELLIS pipeline. Metadata
// tooling only: manifest over the REAL vehicle kinds in tree
// (world-vehicles DEFAULT_CAPACITY cart/boat/canal_taxi, racing
// allowed classes car/glider), licence classification of supplied
// mesh rows via asset-license-gate. No generation is run, no
// external service called, nothing downloaded. A kind with no
// supplied mesh row is missing-named. Pipeline stages are a
// record of the intended FLUX (image) -> TRELLIS (mesh) route,
// each stage held. Behind cf.vehicle.meshPipeline (default OFF).
import { classifyProvenance } from "./asset-license-gate.js";
import { VEHICLE_CONSTANTS } from "./world-vehicles.js";
export const VEHICLE_KINDS = Object.freeze([
  ...Object.keys(VEHICLE_CONSTANTS.DEFAULT_CAPACITY), "car", "glider"]);
export const PIPELINE_STAGES = Object.freeze([
  { stage: "flux-concept", held: true, external: false },
  { stage: "trellis-mesh", held: true, external: false },
  { stage: "licence-classify", held: false, external: false },
  { stage: "manifest-record", held: false, external: false } ]);
export function vehicleMeshManifest({ meshRows = [] } = {}) {
  const rows = VEHICLE_KINDS.map((kind) => {
    const row = meshRows.find((r) => r?.kind === kind) || null;
    if (!row) {return { kind, mesh: null, present: false,
      missing: `no ${kind} mesh row supplied; missing-named, none generated` };}
    const c = classifyProvenance({ meta: row.meta ?? {},
      data: row.data ?? {} });
    return { kind, mesh: row.meshId ?? null, present: true,
      licenseClass: c.licenseClass,
      usable: c.licenseClass === "tradeable",
      note: c.licenseClass === "tradeable" ? null
        : `licence-${c.licenseClass}-not-usable-not-upgraded` };
  });
  return { rows, stages: PIPELINE_STAGES,
    counts: { kinds: rows.length,
      present: rows.filter((r) => r.present).length,
      usable: rows.filter((r) => r.usable).length,
      missing: rows.filter((r) => !r.present).length },
    missingKinds: rows.filter((r) => !r.present).map((r) => r.kind),
    generated: 0, downloads: 0, externalCalls: 0 };
}
