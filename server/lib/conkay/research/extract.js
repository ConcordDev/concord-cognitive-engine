// server/lib/conkay/research/extract.js
//
// Literal re-find (CK-RS-08) -- the research pipeline's
// anti-hallucination gate (Sentinel plan SS2.1). A model may PROPOSE
// { value, unit, locator } from what it read, but the number enters a
// claim only if a deterministic matcher finds that exact value and
// unit in the stored evidence excerpt AT the named locator:
//
//   - the locator binds the search: a value sitting in a different
//     document does not rescue a proposal that names the wrong one;
//   - the comparison is literal (parse-values.js findValueInText):
//     exact number, exact unit as printed, token boundaries both
//     sides -- 69 proposed against an excerpt saying 70 is refused,
//     however plausible 69 sounds;
//   - a refusal names its reason (no_evidence / locator_not_found /
//     value_not_in_excerpt) and carries NO value: a refused proposal
//     can never leak its number downstream by accident.

import { findValueInText } from "../knowledge/connectors/parse-values.js";

/**
 * Re-find a proposed value in the evidence.
 * proposal: { value, unit?, locator? } -- when locator is given, only
 * the document carrying it is searched.
 * Returns { ok: true, value, unit, locator, sha256, excerpt } or
 * { ok: false, reason }.
 */
export function literalRefind(proposal, evidenceDocs) {
  const docs = (evidenceDocs || []).filter((d) => d && typeof d.excerpt === "string");
  if (!docs.length) return { ok: false, reason: "no_evidence" };
  const { value, unit = null, locator = null } = proposal || {};
  const scoped = locator == null ? docs : docs.filter((d) => d.locator === locator);
  if (!scoped.length) return { ok: false, reason: "locator_not_found", locator };
  for (const doc of scoped) {
    const hit = findValueInText(doc.excerpt, value, unit);
    if (hit) {
      return { ok: true, value: hit.value, unit: hit.unit ?? unit, locator: doc.locator, sha256: doc.sha256 || null, excerpt: doc.excerpt };
    }
  }
  return { ok: false, reason: "value_not_in_excerpt", locator: locator ?? scoped[0].locator };
}
