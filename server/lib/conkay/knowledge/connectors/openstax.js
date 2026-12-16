// server/lib/conkay/knowledge/connectors/openstax.js
//
// OpenStax connector (CK-RS-05): wraps server/lib/openstax-lookup.js's
// textbookLookup (keyless; books are fetched and indexed into a local
// cache by that library) and turns each result into an evidence
// document in the knowledge layer's shape (fetcher.js documentEvidence
// conventions):
//
//   - locator: the book + section the passage sits in, so a claim can
//     point at exactly where its value lives;
//   - excerpt: the passage, capped at 400 characters (the Sentinel
//     plan's evidence rule) even though the library returns up to 700;
//   - sha256: the hash of the passage as retrieved, so the exact text
//     behind a citation can be re-identified;
//   - license: CC BY 4.0 with the attribution the terms require
//     (book, chapter/section, OpenStax / Rice University).
//
// The lookup is injectable so tests replay recorded results with no
// network and no book cache. A book still indexing is reported as
// pending, never silently dropped; a turned-off or failed lookup is
// an error result, never an empty evidence list dressed as success.

import { createHash } from "node:crypto";
import { textbookLookup } from "../../../openstax-lookup.js";
import { literalRefind, tableRefind } from "../../research/extract.js";

export const OPENSTAX_VERSION = "1.0.0";
export const OPENSTAX_LICENSE = "CC BY 4.0: attribute the book, chapter and section, and OpenStax / Rice University.";

const today = () => new Date().toISOString().slice(0, 10);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** One textbookLookup result -> one evidence document. */
export function openstaxEvidenceDoc(result, retrieved = today()) {
  const passage = String(result.passage ?? "");
  return {
    kind: "url",
    sourceId: "openstax",
    title: `${result.book} — ${result.section}`,
    url: result.url,
    document: null,
    author: "OpenStax (Rice University)",
    date: null,
    retrieved,
    locator: `${result.book}, ${result.section}`,
    excerpt: passage.slice(0, 400),
    sha256: sha256(passage),
    license: OPENSTAX_LICENSE,
    receiptRef: null,
  };
}

/**
 * Look a topic up and return its evidence documents:
 * { ok, query, evidence: [doc...], pending?, note? } | { ok: false, error }.
 */
export async function openstaxEvidence(query, { lookup = textbookLookup } = {}) {
  const res = await lookup(query);
  if (!res || !res.ok) return { ok: false, error: res?.error || "textbook lookup failed" };
  const retrieved = today();
  return {
    ok: true,
    query: String(query),
    evidence: (res.results || []).map((r) => openstaxEvidenceDoc(r, retrieved)),
    ...(res.pending?.length ? { pending: res.pending, note: res.note } : {}),
  };
}

/**
 * Evidence for one number (five-gap 2): the documents from a lookup whose
 * excerpt LITERALLY states the proposed value and unit (the RS-08 refind),
 * or — when the proposal names a table row and property — whose table
 * states it structurally (the CB-1598 table re-find: cell value, row
 * subject, column header carrying property + unit). Otherwise null: a
 * failed lookup, an empty result and a passage about the topic that
 * prints a different value all return null, and the caller's result
 * stays exactly as it was.
 */
export async function openstaxValueEvidence(query, proposal, { lookup = textbookLookup } = {}) {
  const res = await openstaxEvidence(query, { lookup });
  if (!res.ok) return null;
  const kept = [];
  for (const doc of res.evidence) {
    const hit = literalRefind({ value: proposal?.value, unit: proposal?.unit, locator: doc.locator }, [doc]);
    if (hit.ok) { kept.push(doc); continue; }
    // CK-GAP-2's ruled second path (CB-1598): a value stated in a table,
    // where the unit lives in the column heading, counts only through
    // the structured table re-find — never by loosening the literal one.
    if (proposal?.row && proposal?.property) {
      const t = tableRefind({ value: proposal.value, unit: proposal.unit, row: proposal.row, property: proposal.property, locator: doc.locator }, [doc]);
      if (t.ok) kept.push(doc);
    }
  }
  return kept.length ? kept : null;
}
