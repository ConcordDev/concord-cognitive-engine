
// AR-14 replace continent prim Presents (S6), headless half:
// inventory + replacement PLAN only. Prim sites are parsed from
// real continent C# source text (CreatePrimitive / HubLook.Prim
// with a literal PrimitiveType; dynamic-type sites are counted
// separately, never guessed). Replacement mapping is caller-
// supplied {PrimitiveType: manifestPath} and every candidate is
// validated through the AR-12 family resolver: blocked_pending
// is excluded/refused, missing assets and unmapped types are
// named, no fallback asset is substituted. This module edits no
// scene/prefab/C# — applying the plan is editor placement
// (proof-blocked-editor). Behind cf.assets.primReplacement (OFF).
import { resolveByPath } from "./concordia-family-resolver.js";
const PRIM_RE = /(?:CreatePrimitive|HubLook\.Prim)\s*\([^)]*?PrimitiveType\.(\w+)/g;
const DYNAMIC_RE = /HubLook\.Prim\s*\(\s*[^,]+,\s*prim\b/g;
export function primInventory(sources = []) {
  const sites = [];
  let dynamicSites = 0;
  for (const { file, text } of sources ?? []) {
    const lines = String(text ?? "").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(PRIM_RE))
        {sites.push({ file, line: i + 1, primitiveType: m[1] });}
      dynamicSites += [...line.matchAll(DYNAMIC_RE)].length;
    });
  }
  const byType = {};
  for (const s of sites) {byType[s.primitiveType] =
    (byType[s.primitiveType] ?? 0) + 1;}
  return { sites, byType, dynamicSites,
    counts: { literalSites: sites.length, dynamicSites,
      files: (sources ?? []).length },
    note: "dynamic PrimitiveType sites counted, type never guessed",
    placement: "proof-blocked-editor" };
}
export function replacementPlan(inventory, mapping = {},
    manifestRows = []) {
  const plan = [], refused = [], unmapped = [];
  for (const [primitiveType, count] of
      Object.entries(inventory?.byType ?? {})) {
    const assetPath = mapping?.[primitiveType];
    if (!assetPath) { unmapped.push({ primitiveType, sites: count,
      reason: "no caller mapping; prim stays, none substituted" });
      continue; }
    const resolved = resolveByPath(manifestRows, assetPath);
    if (!resolved.ok) { refused.push({ primitiveType, sites: count,
      assetPath, reason: resolved.reason,
      note: resolved.note ?? "resolver refused; excluded from plan" });
      continue; }
    plan.push({ primitiveType, sites: count, assetPath,
      family: resolved.family, license_class: resolved.license_class,
      action: "editor placement replaces prim sites (proof-blocked-editor)" });
  }
  return { plan, refused, unmapped,
    counts: { plannedTypes: plan.length,
      plannedSites: plan.reduce((n, p) => n + p.sites, 0),
      refusedTypes: refused.length, unmappedTypes: unmapped.length,
      literalSites: inventory?.counts?.literalSites ?? 0,
      dynamicSites: inventory?.counts?.dynamicSites ?? 0 },
    sceneEdits: "none; plan only, no scene/prefab/C# modified" };
}
