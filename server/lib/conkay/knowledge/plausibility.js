// server/lib/conkay/knowledge/plausibility.js
//
// The plausibility table (CK-RS-09; Sentinel plan SS2.3): per-property
// PHYSICAL bounds, each cited. This is not a table of typical values
// -- it is the envelope outside which a value cannot be the thing it
// claims to be (a "metal" denser than osmium, a steel stiffer than
// any steel). The cross-check uses it two ways: a lone tier-A value
// is SOURCED when it sits inside its bound, and any candidate outside
// its bound is rejected as not credible, whatever its source says.
//
// Keys are property names, optionally qualified by a material class
// ("youngs_modulus.steel"); a lookup tries the qualified key first,
// then the bare property. A property with no entry gets NO opinion
// (checkPlausibility returns ok: null) -- absence of a bound is never
// treated as a pass or a failure.

export const PLAUSIBILITY_VERSION = "1.1.0";

export const PLAUSIBILITY_BOUNDS = {
  "density.metal": {
    min: 0.5, max: 23, unit: "g/cm3",
    citation: "Sentinel plan SS2.3; standard references: lithium, the lightest metal, is 0.53 g/cm3 and osmium, the densest, is 22.6 g/cm3.",
  },
  "youngs_modulus.steel": {
    min: 180, max: 220, unit: "GPa",
    citation: "Widened 2026-12-02 on the desk's GB-1664 note (was 190-215, the typical cluster, too tight for a physical bound). Published steel moduli: carbon and alloy steels 200-210 GPa (AISC design value 200 GPa / 29,000 ksi); austenitic stainless grades run lower, ~180-200 GPa (ASM Metals Handbook); no published steel exceeds ~215 GPa. 180-220 is the envelope outside which a value cannot be steel.",
  },
  "youngs_modulus.metal": {
    min: 20, max: 450, unit: "GPa",
    citation: "Standard references: magnesium alloys ~45 GPa at the low end; tungsten ~400 GPa and osmium ~450 GPa at the top; no metal exceeds ~450 GPa.",
  },
  "specific_energy.li-ion": {
    min: 50, max: 350, unit: "Wh/kg",
    citation: "Sentinel plan SS2.3; commercial Li-ion cells span roughly 100-265 Wh/kg, with research cells approaching 350 Wh/kg.",
  },
};

/** The bounds entry for a property (+ optional material class), or null. */
export function plausibilityFor(property, materialClass = null) {
  if (materialClass) {
    const qualified = PLAUSIBILITY_BOUNDS[`${property}.${materialClass}`];
    if (qualified) return { key: `${property}.${materialClass}`, ...qualified };
  }
  const bare = PLAUSIBILITY_BOUNDS[property];
  return bare ? { key: property, ...bare } : null;
}

/**
 * Check one value against the table.
 * { ok: true, bounds } inside · { ok: false, reason, bounds } outside
 * (units must match the entry's unit; a different unit is no opinion)
 * · { ok: null, reason: "no_bounds_recorded" } when the table is silent.
 */
export function checkPlausibility(value, unit, property, materialClass = null) {
  const bounds = plausibilityFor(property, materialClass);
  if (!bounds) return { ok: null, reason: "no_bounds_recorded" };
  if (unit !== bounds.unit) return { ok: null, reason: "unit_not_in_table", bounds };
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, reason: "not_a_number", bounds };
  if (value < bounds.min || value > bounds.max) return { ok: false, reason: "out_of_physical_bounds", bounds };
  return { ok: true, bounds };
}
