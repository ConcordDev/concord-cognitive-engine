// server/lib/conkay/knowledge/connectors/materials-project.js
//
// Materials Project connector (CK-RS-07): the summary record for one
// material, fetched through the RS-04 guarded getter and bound to the
// API's own host. Mirrors the in-tree domain action's endpoint and
// field list (server/domains/materials.js mp-search / mp-material).
//
// Terms (sources.js): CC BY 4.0 data, and every value is DFT-COMPUTED
// -- claims sourced from here carry the computed standing, never
// measured. The license text on the evidence document says so.
//
// The API key travels as the X-API-KEY header. defaultMpGetter builds
// the keyed getter from the environment (the variable's NAME is all
// this module knows) and returns null when no key is set, so callers
// report the connector unavailable (see connector-inventory.js)
// instead of fetching keyless and failing obscurely.

import { documentEvidence, liveGetter, withHostAllowlist } from "./fetcher.js";
import { fetchPublicUrl } from "../../../public-fetch.js";

export const MP_VERSION = "1.0.0";
export const MP_HOSTS = Object.freeze(["api.materialsproject.org"]);
export const MP_LICENSE = "CC BY 4.0 (Materials Project). Values are DFT-computed: claims carry the computed standing, never measured.";
const MP_BASE = "https://api.materialsproject.org";
const FIELDS = "material_id,formula_pretty,nelements,symmetry,density,band_gap,formation_energy_per_atom,energy_above_hull,is_stable,is_magnetic,total_magnetization";

/** Bind any getter to the Materials Project host (refused before DNS). */
export const mpGetter = (get) => withHostAllowlist(get, MP_HOSTS);

export const mpUrls = {
  byMaterialId: (materialId) => `${MP_BASE}/materials/summary/?material_ids=${encodeURIComponent(materialId)}&_fields=${FIELDS}`,
  byFormula: (formula) => `${MP_BASE}/materials/summary/?formula=${encodeURIComponent(formula)}&_fields=${FIELDS}`,
};

/** A keyed, guarded getter for the live API, or null when unkeyed. */
export function defaultMpGetter({ store = null, env = process.env } = {}) {
  const key = env.MATERIALS_PROJECT_API_KEY;
  if (!key) return null;
  const keyed = (u, init = {}) => fetchPublicUrl(u, { ...init, headers: { ...(init.headers || {}), "X-API-KEY": key, Accept: "application/json" } });
  return mpGetter(liveGetter({ fetch: keyed, store }));
}

const shape = (m) => ({
  materialId: m.material_id,
  formula: m.formula_pretty,
  elementCount: m.nelements,
  crystalSystem: m.symmetry?.crystal_system ?? null,
  spaceGroup: m.symmetry?.symbol ?? null,
  density: m.density ?? null,
  bandGapEv: m.band_gap ?? null,
  formationEnergyPerAtomEv: m.formation_energy_per_atom ?? null,
  energyAboveHullEv: m.energy_above_hull ?? null,
  isStable: m.is_stable ?? null,
  isMagnetic: m.is_magnetic ?? null,
  totalMagnetization: m.total_magnetization ?? null,
});

/** Fetch + parse the summary record for one material_id. */
export async function materialsProjectRecord(materialId, get) {
  get = mpGetter(get);
  const doc = await get(mpUrls.byMaterialId(materialId));
  if (!doc.ok) return { ok: false, error: doc.error, doc };
  if (doc.notFound) return { ok: false, notFound: true, doc };
  let rows;
  try { rows = JSON.parse(doc.body).data || []; } catch { return { ok: false, error: "materials project returned unparseable JSON", doc }; }
  if (!rows.length) return { ok: false, notFound: true, doc };
  return { ok: true, record: shape(rows[0]), doc };
}

/** The record as an evidence document (locator = the material_id). */
export async function materialsProjectEvidence(materialId, get) {
  const out = await materialsProjectRecord(materialId, get);
  if (!out.ok) return out;
  const r = out.record;
  const excerpt = `${r.formula} (${r.materialId}): density ${r.density} g/cm3, band gap ${r.bandGapEv} eV, formation energy ${r.formationEnergyPerAtomEv} eV/atom, energy above hull ${r.energyAboveHullEv} eV/atom, ${r.isStable ? "stable" : "not stable"}; ${r.crystalSystem || ""} ${r.spaceGroup || ""}`.trim();
  return {
    ok: true,
    record: r,
    evidence: documentEvidence(out.doc, {
      sourceId: "materials_project",
      title: `Materials Project ${r.materialId} (${r.formula})`,
      locator: r.materialId,
      excerpt,
      license: MP_LICENSE,
    }),
  };
}
