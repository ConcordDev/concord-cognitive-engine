// Copy legacy starter/gathered material DTUs (type='material', one row per
// unit) into player_inventory as stacked quantities. Idempotent: copied DTU
// ids are recorded in starter_material_dtu_copies. Does NOT delete any dtus row.

import { migrateStarterMaterials } from "../lib/starter-inventory.js";

export function up(db) {
  migrateStarterMaterials(db);
}

export function down(_db) {
  // forward-only; legacy material DTUs are untouched
}

export const description = "Copy legacy material DTU counts into player_inventory (no DTU deletion)";
