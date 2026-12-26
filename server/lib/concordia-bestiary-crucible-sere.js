
// SY-C30 Crucible + Sere bestiary. Crucible entries derive from
// the real content/world/lattice-crucible/creatures.json rows;
// Sere has NO creatures.json — its source of record is the real
// content/world/sere/bestiary.json registry (creatures[] with
// kind/habitats/power_tier/lore), fed as registry rows so the
// registry fields survive verbatim. Discovered-only redaction via
// the SY-C28 builder; a land with no rows is honest-empty with
// missing sources named. No fauna/stats invented. Runner render
// proof-blocked-runner. Behind cf.play.bestiaryCrucibleSere (OFF).
import { buildLandBestiary }
  from "./concordia-bestiary-crime-grid.js";
export function crucibleSereBestiary({ crucibleRows = [],
    sereRegistry = [], discoveredIds = [] } = {}) {
  return buildLandBestiary({ discoveredIds, lands: [
    { world: "lattice-crucible", creatureRows: crucibleRows,
      missingSources: ["content/world/lattice-crucible/creatures.json (not supplied)"] },
    { world: "sere", registryRows: sereRegistry,
      missingSources: ["content/world/sere/bestiary.json creatures[] (not supplied)",
        "content/world/sere/creatures.json (absent in tree; registry is source of record)"] },
  ] });
}
