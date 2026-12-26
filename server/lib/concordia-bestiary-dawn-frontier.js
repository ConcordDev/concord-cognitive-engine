
// SY-C29 Dawn + Frontier bestiary. Frontier derives from the
// real content/world/concord-link-frontier/creatures.json rows
// (archetype/topology verbatim, discovered-only redaction via
// the SY-C28 builder). Dawn: no content/world/dawn directory,
// no dawn meta.json and no dawn creatures/bestiary source exists
// in tree — its bestiary is honest-empty with the missing
// sources named; no Dawn fauna is invented to fill the pair.
// Runner render proof-blocked-runner.
// Behind cf.play.bestiaryDawnFrontier (default OFF).
import { buildLandBestiary }
  from "./concordia-bestiary-crime-grid.js";
export const DAWN_MISSING_SOURCES = Object.freeze([
  "content/world/dawn/ (absent in tree)",
  "dawn meta.json / creatures.json / bestiary.json (absent)",
  "no dawn land in CP-01 settlement specs",
]);
export function dawnFrontierBestiary({ frontierRows = [],
    dawnRows = [], discoveredIds = [] } = {}) {
  return buildLandBestiary({ discoveredIds, lands: [
    { world: "dawn", creatureRows: dawnRows,
      missingSources: [...DAWN_MISSING_SOURCES] },
    { world: "concord-link-frontier", creatureRows: frontierRows,
      missingSources: ["content/world/concord-link-frontier/creatures.json (not supplied)"] },
  ] });
}
