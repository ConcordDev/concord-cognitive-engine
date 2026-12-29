/**
 * Hide seed DTUs that are no longer in the shipped seed packs.
 *
 * Rows are hidden in place (meta.hidden, private scope/visibility),
 * never deleted: citations and lineage rows keep resolving. The prior
 * scope/visibility are stashed on the row so down() restores them
 * exactly. Only seed-origin rows are touched — a seed-shaped id with
 * seed provenance in the stored JSON — so user-created DTUs, citations
 * and lineage rows are untouched.
 */

const KEEP_IDS = new Set([
  "dtu_root_fixed_point",
  "dtu_prediction_resonance_96_79_thz",
  "dtu_008_irreversible_constraint_cones",
  "dtu_010_rate_limited_intelligence",
  "dtu_015_infrastructure_as_metabolism",
  "dtu_020_constraint_phase_transitions",
  "dtu_021_constraint_degeneracy",
  "dtu_022_robust_vs_brittle_constraint_systems",
  "dtu_026_identity_preservation_under_transformation",
  "dtu_033_control_loop_saturation",
  "dtu_034_recursive_overspecification",
  "dtu_038_physics_as_energy_constraint_geometry",
  "dtu_045_failure_as_constraint_violation",
  "dtu_048_efficiency_repair_tradeoff",
  "dtu_049_intelligence_longevity_tension",
  "dtu_051_artificial_systems_without_evolutionary_debt",
  "dtu_052_substrate_independence_criterion",
  "dtu_058_control_bandwidth_limits",
  "dtu_059_repair_throughput_bottlenecks",
  "dtu_061_energy_transduction_constraint_cone_etcc",
  "dtu_071_emergent_intelligence_likelihood_index_eili",
  "dtu_076_noise_dominated_cognitive_collapse",
  "dtu_079_collective_intelligence_thresholds",
  "dtu_081_longevity_feasibility_index_lfi",
  "dtu_082_repair_first_system_architecture",
  "dtu_084_longevity_ceiling_geometry",
  "dtu_087_immortality_as_a_finite_engineering_problem",
  "dtu_088_longevity_without_intelligence",
  "dtu_089_intelligence_induced_aging_acceleration",
  "dtu_091_high_intelligence_low_longevity_regime",
  "dtu_093_high_intelligence_high_longevity_regime",
  "dtu_094_low_intelligence_low_longevity_regime",
  "dtu_102_wet_chemistry_constraint_lock_in",
  "dtu_106_embodiment_driven_cognitive_style",
  "dtu_107_sensory_bandwidth_constraints",
  "dtu_112_environmental_constraint_mapping",
  "dtu_117_low_flux_world_cognition_limits",
  "dtu_120_astrobiology_without_guesswork",
  "dtu_125_tidal_gradient_intelligence",
  "dtu_126_atmospheric_turbulence_intelligence",
  "dtu_127_lithic_substrate_intelligence",
  "dtu_129_chemosynthetic_intelligence",
  "dtu_132_optical_limited_intelligence",
  "dtu_134_pressure_dominant_intelligence",
  "dtu_152_reflex_first_body_design",
  "dtu_157_solid_state_cognitive_bodies",
  "dtu_179_intelligence_density_vs_civilization_scale",
  "dtu_181_civilization_as_a_control_system",
  "dtu_182_civilization_level_constraint_cones",
  "dtu_183_metabolic_civilization_theory",
  "dtu_184_repair_dominant_civilizations",
  "dtu_185_throughput_maximizing_civilizations",
  "dtu_186_civilization_latency_accumulation",
  "dtu_188_distributed_civilization_models",
  "dtu_189_monolithic_civilization_fragility",
  "dtu_190_civilization_phase_transitions",
  "dtu_220_ethics_as_civilization_infrastructure",
  "dtu_231_longevity_first_civilization_design",
  "dtu_232_low_entropy_civilization_architecture",
  "dtu_234_modular_civilization_design",
  "dtu_236_repair_budgeted_civilizations",
  "dtu_238_civilization_identity_preservation",
  "dtu_239_civilization_without_collapse_myth",
  "dtu_240_civilization_as_a_designed_artifact",
  "dtu_242_planetary_energy_budget_theory",
  "dtu_259_climate_aligned_civilization_design",
  "dtu_290_energy_aligned_civilization_scaling",
  "dtu_308_recursive_depth_and_mathematical_difficulty",
  "dtu_312_computational_constraint_geometry",
  "dtu_313_p_np_as_recursive_irreducibility",
  "dtu_343_navier_stokes_regularity_via_energy_cascades",
  "dtu_357_scientific_progress_as_cone_navigation",
  "dtu_361_cognition_as_control_loop_architecture",
  "dtu_367_intelligence_without_self_reflection",
  "dtu_369_cognitive_speed_depth_tradeoff",
  "dtu_481_drug_effects_on_consciousness_as_measurable_manifold_warps",
  "dtu_482_side_effects_as_forced_entropy_debt_repayment",
  "dtu_483_zero_entropy_drug_design_feasibility",
  "dtu_484_lifespan_prediction_via_entropy_debt_accounting",
  "dtu_485_cognition_redistribution_on_death",
  "dtu_487_luck_as_obsolete_unmapped_constraints",
  "dtu_488_infinite_bidirectional_recursion_as_rh_proof_foundation",
  "dtu_489_supervillain_route_as_geometrically_slower",
  "dtu_490_concord_as_post_llm_substrate",
]);

const SEED_SOURCES = new Set([
  "seed",
  "user",
  "concord_brain_index",
  "user_uploaded_text",
  "user_preregistered_prediction",
]);

const SEED_ID_RE = /^dtu_(?:\d{3}_|root_|prediction_)/;

function parseJson(value) {
  if (!value || typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isSeedOrigin(id, doc) {
  if (!SEED_ID_RE.test(id)) return false;
  if (doc?.seedOrigin === true) return true;
  if (doc?.meta && typeof doc.meta === "object" && doc.meta.seedSource) return true;
  return SEED_SOURCES.has(doc?.source) && (doc?.tier === "core" || doc?.meta?.seedSource || doc?.source !== "user");
}

function tableColumns(db, table) {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return new Set(rows.map((r) => r.name));
}

// The live store is dtu_store; dtus is the legacy table some rows
// still sit in. Both are hidden/restored the same way.
const TABLES = [
  { name: "dtu_store", jsonCols: ["data"] },
  { name: "dtus", jsonCols: ["body_json", "data"] },
];

function upTable(db, { name, jsonCols: wanted }) {
  const cols = tableColumns(db, name);
  if (!cols.has("id")) return;
  const jsonCols = wanted.filter((c) => cols.has(c));
  if (!jsonCols.length) return;
  const extra = ["visibility", "scope"].filter((c) => cols.has(c));
  const rows = db.prepare(`SELECT ${["id", ...jsonCols, ...extra].join(", ")} FROM ${name}`).all();
  for (const row of rows) {
    if (KEEP_IDS.has(row.id)) continue;
    const docs = jsonCols.map((c) => [c, parseJson(row[c])]).filter(([, doc]) => doc);
    if (!docs.some(([, doc]) => isSeedOrigin(row.id, doc))) continue;
    const sets = [];
    const params = [];
    for (const [col, doc] of docs) {
      if (!doc.meta || typeof doc.meta !== "object") doc.meta = {};
      if (doc.meta.seedTrimHidden) continue;
      doc.meta.seedTrimPrior = {
        scope: doc.scope,
        visibility: doc.visibility,
        hidden: doc.meta.hidden,
        columnScope: cols.has("scope") ? row.scope : undefined,
        columnVisibility: cols.has("visibility") ? row.visibility : undefined,
      };
      doc.meta.hidden = true;
      doc.meta.seedTrimHidden = true;
      doc.scope = "private";
      doc.visibility = "private";
      sets.push(`${col} = ?`);
      params.push(JSON.stringify(doc));
    }
    // Re-running up re-asserts the columns even when the JSON marker
    // is already present (e.g. a column was manually reverted).
    if (!sets.length && !docs.some(([, doc]) => doc.meta?.seedTrimHidden)) continue;
    if (cols.has("visibility")) sets.push("visibility = 'private'");
    if (cols.has("scope")) sets.push("scope = 'private'");
    db.prepare(`UPDATE ${name} SET ${sets.join(", ")} WHERE id = ?`).run(...params, row.id);
  }
}

function downTable(db, { name, jsonCols: wanted }) {
  const cols = tableColumns(db, name);
  if (!cols.has("id")) return;
  const jsonCols = wanted.filter((c) => cols.has(c));
  if (!jsonCols.length) return;
  const rows = db.prepare(`SELECT ${["id", ...jsonCols].join(", ")} FROM ${name}`).all();
  for (const row of rows) {
    const sets = [];
    const params = [];
    let columnScope;
    let columnVisibility;
    for (const col of jsonCols) {
      const doc = parseJson(row[col]);
      if (!doc?.meta?.seedTrimHidden) continue;
      const prior = doc.meta.seedTrimPrior || {};
      if (prior.scope !== undefined) doc.scope = prior.scope; else delete doc.scope;
      if (prior.visibility !== undefined) doc.visibility = prior.visibility; else delete doc.visibility;
      if (prior.hidden !== undefined) doc.meta.hidden = prior.hidden; else delete doc.meta.hidden;
      if ("columnScope" in prior) columnScope = prior.columnScope;
      if ("columnVisibility" in prior) columnVisibility = prior.columnVisibility;
      delete doc.meta.seedTrimHidden;
      delete doc.meta.seedTrimPrior;
      sets.push(`${col} = ?`);
      params.push(JSON.stringify(doc));
    }
    if (!sets.length) continue;
    if (cols.has("scope") && columnScope !== undefined) {
      // columnScope may be SQL NULL from before the hide; restore it as-is.
      sets.push("scope = ?");
      params.push(columnScope);
    }
    if (cols.has("visibility") && columnVisibility !== undefined) {
      sets.push("visibility = ?");
      params.push(columnVisibility);
    }
    db.prepare(`UPDATE ${name} SET ${sets.join(", ")} WHERE id = ?`).run(...params, row.id);
  }
}

export function up(db) {
  for (const table of TABLES) upTable(db, table);
}

export function down(db) {
  for (const table of TABLES) downTable(db, table);
}
