// server/lib/conkay/research/crosscheck.js
//
// Cross-check (CK-RS-09; Sentinel plan SS2.3): decide the standing of
// a researched value from its re-found candidates.
//
// A value is SOURCED when
//   - at least two INDEPENDENT sources (distinct sourceIds) agree
//     within tolerance -- the review.js interval rule, each value's
//     interval being its printed precision (parse-values resolution);
//   or
//   - one TIER-A source (NIST, OpenStax, an openly restated standard,
//     or the manufacturer's own datasheet for the exact part) agrees
//     with the plausibility table.
// On conflict the design does not stop: the outcome carries the
// credible interval [min, max] over the in-bounds candidates (checks
// take the worst end) AND the review.js conflict entry for a person.
// A candidate outside its physical bounds is not credible and is
// rejected by name; if every candidate is out of bounds, the value
// is rejected. A single non-tier-A candidate, or a tier-A candidate
// the table cannot corroborate, is UNVERIFIED -- research continues
// (RS-10), it is never quietly promoted.

import { interval, checkClaims } from "../knowledge/connectors/review.js";
import { resolution } from "../knowledge/connectors/parse-values.js";
import { checkPlausibility } from "../knowledge/plausibility.js";

export const TIER_A_SOURCES = Object.freeze(["nist_webbook", "openstax", "manufacturer_datasheet"]);
export const isTierA = (sourceId) => TIER_A_SOURCES.includes(sourceId);

const asClaims = (candidates, subject, property) => candidates.map((c, i) => ({
  id: `candidate-${i}`,
  subject, property,
  value: c.value, unit: c.unit,
  conditions: {},
  uncertainty: { type: "range", low: c.value - resolution(String(c.value)), high: c.value + resolution(String(c.value)) },
  evidence: [{ sourceId: c.sourceId, locator: c.locator }],
  attributedTo: c.sourceId,
}));

/**
 * candidates: [{ value, unit, sourceId, locator }] -- re-found values
 * (RS-08 output shape), all for one subject/property in one unit.
 * Returns one of:
 *   { status: "sourced", value, sourceId, locator, basis }
 *   { status: "conflict", interval: {min, max}, review, basis }
 *   { status: "rejected", reason: "out_of_physical_bounds", rejected }
 *   { status: "unverified_single_source", candidate, basis }
 */
export function crossCheck(candidates, { subject = "subject", property, materialClass = null } = {}) {
  const list = (candidates || []).filter((c) => typeof c?.value === "number" && Number.isFinite(c.value));
  if (!list.length) return { status: "unverified_single_source", candidate: null, basis: "no candidates" };

  // Plausibility gate: out-of-bounds candidates are not credible.
  const checked = list.map((c) => ({ c, p: checkPlausibility(c.value, c.unit, property, materialClass) }));
  const credible = checked.filter((x) => x.p.ok !== false).map((x) => x.c);
  const rejected = checked.filter((x) => x.p.ok === false).map((x) => ({ ...x.c, bounds: x.p.bounds }));
  if (!credible.length) return { status: "rejected", reason: "out_of_physical_bounds", rejected };

  const claims = asClaims(credible, subject, property);
  const reviews = checkClaims(claims);
  const conflict = reviews.find((r) => r.kind === "conflict");
  if (conflict) {
    const values = credible.map((c) => c.value);
    return { status: "conflict", interval: { min: Math.min(...values), max: Math.max(...values) }, review: conflict, basis: "sources disagree beyond printed precision; the design continues on the interval, worst end" };
  }

  // No conflict: every pair agrees within printed precision.
  const sources = [...new Set(credible.map((c) => c.sourceId))];
  if (sources.length >= 2) {
    const pick = credible.find((c) => isTierA(c.sourceId)) || credible[0];
    return { status: "sourced", value: pick.value, sourceId: pick.sourceId, locator: pick.locator, basis: `${sources.length} independent sources agree within printed precision` };
  }

  const only = credible[0];
  if (isTierA(only.sourceId)) {
    const p = checkPlausibility(only.value, only.unit, property, materialClass);
    if (p.ok === true) return { status: "sourced", value: only.value, sourceId: only.sourceId, locator: only.locator, basis: "one tier-A source, corroborated by the plausibility table" };
    return { status: "unverified_single_source", candidate: only, basis: "one tier-A source, but the plausibility table cannot corroborate it" };
  }
  return { status: "unverified_single_source", candidate: only, basis: "a single non-tier-A source cannot source a value alone" };
}
