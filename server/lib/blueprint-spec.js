// server/lib/blueprint-spec.js
// Extract the full DTU spec/materials/constraints from a decrypted
// personal-locker DTU payload, so POST /api/blueprints/from-dtu can
// generate a recipe FROM the design instead of from its title alone.
//
// A personal DTU's payload has no single canonical shape — different
// lenses store their design differently — so this reads the shapes the
// platform actually produces: a top-level `spec`, a nested `data.spec`,
// top-level `materials` / `constraints` / `properties` / `description`,
// and output type/subtype fields. It returns a flat normalized spec
// (only the fields present), or null when the payload carries nothing
// usable, so the caller can fall back to the title-only prompt.

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function cleanString(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function cleanArray(v) {
  return Array.isArray(v) && v.length > 0 ? v : null;
}

/**
 * Pull the design spec out of a decrypted DTU payload.
 * @param {unknown} payload - the parsed JSON content of a personal DTU
 * @returns {object|null} normalized spec, or null when nothing usable
 */
export function extractDtuSpec(payload) {
  if (!isPlainObject(payload)) return null;

  const spec = isPlainObject(payload.spec)
    ? payload.spec
    : isPlainObject(payload.data?.spec)
      ? payload.data.spec
      : null;

  const out = {};

  // The spec object itself carries the design fields when present.
  if (spec) {
    const name = cleanString(spec.name);
    if (name) out.name = name;
    const outputType = cleanString(spec.output_type || spec.outputType);
    if (outputType) out.output_type = outputType;
    const outputSubtype = cleanString(spec.output_subtype || spec.outputSubtype);
    if (outputSubtype) out.output_subtype = outputSubtype;
    const materials = cleanArray(spec.materials);
    if (materials) out.materials = materials;
    const constraints = cleanArray(spec.constraints);
    if (constraints) out.constraints = constraints;
    const properties = isPlainObject(spec.properties) ? spec.properties : null;
    if (properties) out.properties = properties;
    const enchantments = cleanArray(spec.enchantments);
    if (enchantments) out.enchantments = enchantments;
    const description = cleanString(spec.description);
    if (description) out.description = description;
  }

  // Top-level fields fill in anything the spec object did not carry.
  if (!out.materials) {
    const materials = cleanArray(payload.materials)
      || cleanArray(payload.data?.materials);
    if (materials) out.materials = materials;
  }
  if (!out.constraints) {
    const constraints = cleanArray(payload.constraints)
      || cleanArray(payload.data?.constraints);
    if (constraints) out.constraints = constraints;
    else {
      // A single string constraint is still a constraint.
      const single = cleanString(payload.constraints) || cleanString(payload.data?.constraints);
      if (single) out.constraints = [single];
    }
  }
  if (!out.properties) {
    const properties = isPlainObject(payload.properties)
      ? payload.properties
      : isPlainObject(payload.data?.properties)
        ? payload.data.properties
        : null;
    if (properties) out.properties = properties;
  }
  if (!out.description) {
    const description = cleanString(payload.description)
      || cleanString(payload.summary)
      || cleanString(payload.content)
      || cleanString(payload.data?.description);
    if (description) out.description = description;
  }
  if (!out.output_type) {
    const outputType = cleanString(payload.output_type || payload.outputType);
    if (outputType) out.output_type = outputType;
  }
  if (!out.output_subtype) {
    const outputSubtype = cleanString(payload.output_subtype || payload.outputSubtype);
    if (outputSubtype) out.output_subtype = outputSubtype;
  }

  return Object.keys(out).length > 0 ? out : null;
}
