// server/migrations/583_evo_assets_fal_huggingface_source.js
//
// Admit 'fal' and 'huggingface' as evo_assets sources. Remote 3D
// generation (lib/asset-gen/organic/remote-3d.js) falls back from the
// primary provider to fal TRELLIS, then Hugging Face TRELLIS; those
// generations register under their provider name so the licence gate
// can classify them blocked_pending by source (no evidenced licence
// class in-repo) instead of the legacy bare 'trellis' source, which
// read tradeable when a row's licence tag was absent. Existing
// 'trellis' rows are kept and classify blocked_pending in the gate.
// The rebuild itself lives in ./_evo-assets-source-rebuild.js.

import { ensureEvoAssetSources } from "./_evo-assets-source-rebuild.js";
import { SOURCES_452 } from "./452_evo_assets_trellis_source.js";

export const SOURCES_583 = Object.freeze([...SOURCES_452, "fal", "huggingface"]);

export function up(db) {
  ensureEvoAssetSources(db, SOURCES_583, "evo_assets_v7");
}

export function down() {
  // Forward-only: narrowing the CHECK back would reject fal/huggingface rows.
}

export const description = "Admit 'fal' and 'huggingface' as evo_assets sources for remote 3D fallback generations";
