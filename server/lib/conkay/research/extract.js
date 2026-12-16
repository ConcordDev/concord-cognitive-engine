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

/**
 * Structured table re-find (CK-GAP-2, the desk's ruled path, CB-1598):
 * the literal matcher is NOT loosened — a value printed in a table,
 * where the unit lives in the column heading instead of beside the
 * number, counts only through structure. All of it inside the cited
 * passage:
 *   - a header row carries a cell naming the PROPERTY and the UNIT
 *     together (e.g. "Young's modulus (GPa)") — that cell's column is
 *     the value column;
 *   - a data row's first cell names the proposal's ROW subject (the
 *     material the value is claimed for);
 *   - the cell at their intersection is exactly the proposed number
 *     (the whole cell, numeric equality — the RS-08 discipline).
 * Anything less refuses: no header, a header without the unit, the
 * wrong row, the wrong column, a value that appears only in prose.
 * A computed value earns nothing here: it must sit in the table as a
 * source-stated cell, under its own row and column, or it refuses.
 *
 * The passage shape is the lookup's own flattening (openstax-lookup
 * pageText): cells joined by " | ", rows closed by ". ".
 * proposal: { value, unit, row, property, locator? }.
 * Returns literalRefind's shape plus via: "table", or { ok: false,
 * reason } with reason in no_evidence / locator_not_found /
 * no_table_header / row_not_found / value_not_in_table.
 */
export function parseTableRows(text) {
  return String(text || "")
    .split(". ")
    .map((seg) => seg.split(" | ").map((c) => c.trim()).filter((c) => c.length))
    .filter((cells) => cells.length >= 2);
}

const _normLabel = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
function _labelMatch(cell, label) {
  const a = _normLabel(cell);
  const b = _normLabel(label);
  if (!a || !b) return false;
  if (a === b) return true;
  const at = new Set(a.split(" "));
  const bt = new Set(b.split(" "));
  return [...at].every((t) => bt.has(t)) || [...bt].every((t) => at.has(t));
}
function _cellNumber(cell) {
  const t = String(cell || "").replace(/,/g, "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
function _unitInCell(cell, unit) {
  // The unit as a whole token of the header cell ("GPa" in "(GPa)"),
  // never a substring of a different unit ("Pa" inside "GPa").
  const esc = String(unit).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9µ°])${esc}([^A-Za-z0-9µ°]|$)`).test(String(cell || ""));
}

export function tableRefind(proposal, evidenceDocs) {
  const docs = (evidenceDocs || []).filter((d) => d && typeof d.excerpt === "string");
  if (!docs.length) return { ok: false, reason: "no_evidence" };
  const { value, unit = null, row = null, property = null, locator = null } = proposal || {};
  if (unit == null || !row || !property) return { ok: false, reason: "no_table_header" };
  const scoped = locator == null ? docs : docs.filter((d) => d.locator === locator);
  if (!scoped.length) return { ok: false, reason: "locator_not_found", locator };
  const propCue = _normLabel(property);
  let refusal = null;
  for (const doc of scoped) {
    const rows = parseTableRows(doc.excerpt);
    let col = -1;
    let headerAt = -1;
    for (let i = 0; i < rows.length; i++) {
      const j = rows[i].findIndex((c) => _normLabel(c).includes(propCue) && _unitInCell(c, unit));
      if (j !== -1) { col = j; headerAt = i; break; }
    }
    if (col === -1) { refusal = refusal || { ok: false, reason: "no_table_header", locator: doc.locator }; continue; }
    let rowSeen = false;
    for (let i = headerAt + 1; i < rows.length; i++) {
      if (!_labelMatch(rows[i][0], row)) continue;
      rowSeen = true;
      const n = _cellNumber(rows[i][col]);
      if (n !== null && n === Number(value)) {
        return { ok: true, value: n, unit, locator: doc.locator, sha256: doc.sha256 || null, excerpt: doc.excerpt, via: "table" };
      }
    }
    refusal = refusal || { ok: false, reason: rowSeen ? "value_not_in_table" : "row_not_found", locator: doc.locator };
  }
  return refusal || { ok: false, reason: "no_table_header", locator: locator ?? scoped[0].locator };
}
