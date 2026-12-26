
// AR-12 one family resolver (Bible step 4). One place answers
// "what family is this asset, and may it be used?" over the
// P0-07 catalog of record: the manifest family is verbatim truth;
// hubkit rows refine through CP-08 classification; organic rows
// through CP-06 role. Licence is preserved on every answer and
// blocked_pending resolves to a refusal, never to a usable
// family. A missing asset is honest missing — the resolver never
// substitutes a fallback asset. Behind cf.assets.familyResolver
// (default OFF).
import { classifyHubKitRow } from "./concordia-hubkit-families.js";
import { organicPrefix, ORGANIC_ROLE, CREATURE_PREFIXES }
  from "./concordia-organic-placement.js";
export function resolveFamily(row) {
  if (!row || !row.path)
    {return { ok: false, reason: "missing", note: "no row; no fallback substituted" };}
  const base = { path: row.path, manifestFamily: row.family ?? null,
    license_class: row.license_class ?? null, source: row.source ?? null };
  if (row.license_class === "blocked_pending")
    {return { ok: false, reason: "blocked_pending", ...base,
      note: "blocked stays blocked; classification never upgrades licence" };}
  if (row.family === "hubkit") {
    const c = classifyHubKitRow(row);
    return { ok: true, family: `hubkit/${c.family}`, rule: c.rule, ...base };
  }
  if (row.family === "models/organic") {
    const prefix = organicPrefix(row);
    const role = ORGANIC_ROLE[prefix]
      || (CREATURE_PREFIXES.includes(prefix) ? "creature" : "unknown");
    return { ok: true, family: `models/organic/${role}`, rule: `prefix:${prefix}`, ...base };
  }
  if (!row.family)
    {return { ok: false, reason: "no-family-in-catalog", ...base };}
  return { ok: true, family: row.family, rule: "manifest-verbatim", ...base };
}
export function resolveByPath(rows, path) {
  const row = (rows || []).find((r) => r.path === path);
  return row ? resolveFamily(row)
    : { ok: false, reason: "missing", path, note: "not in catalog; no fallback substituted" };
}
export function resolutionCensus(rows = []) {
  const byLicence = {}, byReason = {};
  let resolved = 0;
  for (const row of rows) {
    byLicence[row.license_class] = (byLicence[row.license_class] || 0) + 1;
    const r = resolveFamily(row);
    if (r.ok) resolved++;
    else byReason[r.reason] = (byReason[r.reason] || 0) + 1;
  }
  return { total: rows.length, resolved, refused: rows.length - resolved,
    byLicence, byReason };
}
