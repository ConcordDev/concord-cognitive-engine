// server/lib/system-dtu-visibility.js
// One visibility predicate for search/chat/list: shadow tier/tag and
// internal kinds are unreachable; system/generated sources are
// filtered; megas/hypers stay visible (consolidated knowledge) unless
// shadow or internal/system-scoped (those hide every tier).
// Privacy/ownership is applied separately by callers.

export const SYSTEM_DTU_SOURCES = new Set([
  "repair_cortex", "concord_brain_index", "system_guardian",
  "guardian_monitor", "lattice_audit", "self_repair",
  "system", "concord-mesh", "system.analogize", "auto",
  "autogen", "system.autogen", "autogen.pipeline", "system_tick",
  "heartbeat", "system_repair", "concord_system", "background",
  "internal", "migration", "embedding_backfill", "consolidation",
  "evolution", "system.dream", "system.evolution", "system.synthesize",
  "dream", "synth", "synthesize", "subconscious", "cognitive-worker",
  "governor", "autonomous",
]);

export const INTERNAL_DTU_KINDS = new Set([
  "shadow", "pattern_shadow", "repair_record", "royalty_record",
  "session_context", "linguistic_map", "audit_trail", "system_metric",
  "repair_dtu", "client_error",
]);

export function isShadowDtu(d) {
  if (!d || typeof d !== "object") return false;
  if (String(d.tier || "").toLowerCase() === "shadow") return true;
  const tags = Array.isArray(d.tags) ? d.tags : [];
  return tags.some((t) => String(t).trim().toLowerCase() === "shadow");
}

export function isMegaHyper(d) {
  const tier = String(d?.tier || "").toLowerCase();
  return tier === "mega" || tier === "hyper";
}

/** Hidden from user-facing search/chat/list (privacy applied separately). */
export function isHiddenSystemDtu(d) {
  if (!d || typeof d !== "object") return true;
  if (isShadowDtu(d)) return true;
  if (INTERNAL_DTU_KINDS.has(String(d.machine?.kind || "").toLowerCase())) return true;
  // visibility "internal" is the ownership boundary and scope
  // "system" is explicit: both hide EVERY tier, mega/hyper included
  // (consistency with by-id read access). Megas/hypers are exempt
  // only from the system-source filter below.
  if (d.scope === "system" || d.visibility === "internal") return true;
  if (isMegaHyper(d)) return false;
  return SYSTEM_DTU_SOURCES.has(d.source) || SYSTEM_DTU_SOURCES.has(d.creatorType);
}

/** Would-hide tally over a corpus. Pure; deletes nothing. */
export function countWouldHide(rows) {
  const out = { total: 0, wouldHide: 0, visible: 0, shadow: 0,
    systemSource: 0, internalKind: 0, internalVisibility: 0,
    megaHyperVisible: 0, bySource: {} };
  for (const d of rows || []) {
    if (!d || typeof d !== "object") continue;
    out.total += 1;
    if (isShadowDtu(d)) out.shadow += 1;
    if (SYSTEM_DTU_SOURCES.has(d.source) || SYSTEM_DTU_SOURCES.has(d.creatorType)) out.systemSource += 1;
    if (INTERNAL_DTU_KINDS.has(String(d.machine?.kind || "").toLowerCase())) out.internalKind += 1;
    if (d.visibility === "internal" || d.scope === "system") out.internalVisibility += 1;
    if (isHiddenSystemDtu(d)) {
      out.wouldHide += 1;
      const src = String(d.source || d.creatorType || "(none)");
      out.bySource[src] = (out.bySource[src] || 0) + 1;
    } else {
      out.visible += 1;
      if (isMegaHyper(d)) out.megaHyperVisible += 1;
    }
  }
  return out;
}
