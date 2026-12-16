// server/lib/concord-code/grouping.js
//
// Root-cause grouping (CC-PL-05): tickets that share one fix pattern form one
// batch. Pure. The key, in order of strength:
//   1. an explicit root_cause_group (slugged)
//   2. the same codeFailureSignature
//   3. the same primary suspected file
// otherwise the ticket is its own group. A group takes `pattern_id` from
// memory when the injected `patternFor(group)` returns one (memory is wired
// later; without it every group has pattern_id null).

import crypto from "node:crypto";

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function groupKey(t) {
  if (t.root_cause_group && slug(t.root_cause_group)) return `rcg:${slug(t.root_cause_group)}`;
  if (t.signature) return `sig:${t.signature}`;
  const first = Array.isArray(t.suspected_area) ? t.suspected_area[0] : null;
  if (first) return `file:${first}`;
  return `one:${t.id}`;
}

/**
 * @param {object[]} tickets
 * @param {{ patternFor?: (g:{key:string, ticketIds:string[], signatures:string[]})=>string|null, scope?: string }} [opts]
 * @returns {{ id:string, key:string, root_cause_group:string|null, ticketIds:string[], pattern_id:string|null }[]}
 */
export function groupTickets(tickets, { patternFor = null, scope = "" } = {}) {
  const groups = new Map();
  for (const t of tickets || []) {
    const key = groupKey(t);
    if (!groups.has(key)) groups.set(key, { key, ticketIds: [], signatures: new Set(), rcg: t.root_cause_group || null });
    const g = groups.get(key);
    g.ticketIds.push(t.id);
    if (t.signature) g.signatures.add(t.signature);
  }
  return [...groups.values()].map((g) => {
    const view = { key: g.key, ticketIds: [...g.ticketIds], signatures: [...g.signatures] };
    let pattern = null;
    if (typeof patternFor === "function") {
      try { pattern = patternFor(view) || null; } catch { pattern = null; }
    }
    return {
      id: `ccb_${crypto.createHash("sha256").update(`${scope}|${g.key}`).digest("hex").slice(0, 12)}`,
      key: g.key,
      root_cause_group: g.rcg,
      ticketIds: view.ticketIds,
      pattern_id: pattern,
    };
  });
}
