
// CP-10 activity density compiler. Compiles REAL per-land counts
// handed in from tree sources (CP-01 settlements, authored NPC /
// quest / creature files) into densities: per settlement and per
// authored territory area (sum of pi*r^2 over spec territoryRadius,
// authored units). Density TARGETS: no plan section 4.11 target
// table exists in tree (searched), so targets are caller-supplied
// labelled estimates only — with none supplied, no gap verdict is
// fabricated. Missing sources per land are named by the caller and
// carried through, never zero-filled silently: a null count stays
// null with its missing-source note. Behind
// cf.content.activityDensity (default OFF).
export function compileActivityDensity(lands = [],
    { targets = null } = {}) {
  const rows = (Array.isArray(lands) ? lands : []).map((land) => {
    const settlements = land.settlements ?? null;
    const area = Array.isArray(land.territoryRadii)
      ? land.territoryRadii.reduce((sum, r) =>
          sum + Math.PI * r * r, 0) : null;
    const density = (count) => count === null || count === undefined
      ? null : {
          perSettlement: settlements ? count / settlements : null,
          per1000AreaUnits: area ? count / area * 1000 : null };
    const counts = { settlements,
      npcs: land.npcs ?? null, quests: land.quests ?? null,
      creatures: land.creatures ?? null, anchors: land.anchors ?? null };
    const gaps = [];
    if (targets) {for (const [key, target] of Object.entries(targets)) {
      const actual = counts[key];
      if (actual === null || actual === undefined)
        {gaps.push({ key, target, actual: null,
          note: "source missing; gap not computable, not zero-filled" });}
      else if (actual < target)
        {gaps.push({ key, target, actual, shortfall: target - actual });}
    }}
    return { land: land.land, counts,
      territoryAreaUnits2: area,
      densities: { npcs: density(counts.npcs),
        quests: density(counts.quests),
        creatures: density(counts.creatures),
        anchors: density(counts.anchors) },
      missingSources: land.missingSources ?? [], gaps };
  }).sort((a, b) => String(a.land).localeCompare(String(b.land)));
  const sum = (key) => rows.reduce((n, r) =>
    n + (r.counts[key] ?? 0), 0);
  return { lands: rows,
    totals: { settlements: sum("settlements"), npcs: sum("npcs"),
      quests: sum("quests"), creatures: sum("creatures"),
      anchors: sum("anchors"),
      landsWithMissingSources: rows
        .filter((r) => r.missingSources.length).length },
    targetsBasis: targets
      ? "caller-supplied labelled estimates (no plan 4.11 target table in tree)"
      : "no targets supplied; no gap verdict fabricated (no plan 4.11 target table in tree)",
    provenance: "compiled from tree counts handed in; null stays null with missing-source note" };
}
