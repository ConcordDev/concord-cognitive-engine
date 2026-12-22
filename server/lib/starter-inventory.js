// server/lib/starter-inventory.js
//
// Starter supplies live in player_inventory (one stacked row per
// (user_id, item_id)), not as one dtus row per unit. These helpers are the
// single read/write path for starter crafting, the starter recipe list,
// gathering, the starter inventory listing and death drops.
//
// Legacy material DTUs (type='material', one row per unit) are NOT deleted.
// Each one that has been copied into player_inventory is recorded in
// starter_material_dtu_copies, so:
//   - the migration can run any number of times without double counting;
//   - reads add only the legacy rows that have not been copied yet, so a
//     count is right before, during and after the migration;
//   - consuming legacy rows marks them consumed instead of deleting them,
//     so a later migration run never re-adds what was spent.

const LEDGER_DDL = `
  CREATE TABLE IF NOT EXISTS starter_material_dtu_copies (
    dtu_id      TEXT PRIMARY KEY,
    user_id     TEXT,
    item_id     TEXT,
    quantity    INTEGER NOT NULL DEFAULT 1,
    consumed    INTEGER NOT NULL DEFAULT 0,
    migrated_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`;

function tableExists(db, name) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(name); }
  catch { return false; }
}

function columns(db, table) {
  try { return new Set(db.prepare("SELECT name FROM pragma_table_info(?)").all(table).map((c) => c.name)); }
  catch { return new Set(); }
}

export function ensureStarterLedger(db) {
  db.exec(LEDGER_DDL);
}

function parseData(raw) {
  if (!raw) return {};
  try { const v = JSON.parse(raw); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}

/** Legacy material DTUs of a user that have not been copied into player_inventory yet. */
export function unmigratedMaterialDtus(db, userId) {
  if (!db || !userId) return [];
  const dcols = columns(db, "dtus");
  if (!dcols.has("type")) return [];
  const owner = dcols.has("creator_id") ? "creator_id" : (dcols.has("owner_user_id") ? "owner_user_id" : null);
  if (!owner) return [];
  const dataCol = dcols.has("data") ? "data" : (dcols.has("body_json") ? "body_json" : null);
  const titleCol = dcols.has("title") ? "title" : null;
  const ledger = tableExists(db, "starter_material_dtu_copies");
  // Column and owner names are chosen from fixed literals, never interpolated.
  const selects = {
    "creator_id|title|data": "SELECT id, title AS title, data AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "creator_id|title|body_json": "SELECT id, title AS title, body_json AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "creator_id|title|none": "SELECT id, title AS title, NULL AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "creator_id|none|data": "SELECT id, NULL AS title, data AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "creator_id|none|body_json": "SELECT id, NULL AS title, body_json AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "creator_id|none|none": "SELECT id, NULL AS title, NULL AS data FROM dtus WHERE creator_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|title|data": "SELECT id, title AS title, data AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|title|body_json": "SELECT id, title AS title, body_json AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|title|none": "SELECT id, title AS title, NULL AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|none|data": "SELECT id, NULL AS title, data AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|none|body_json": "SELECT id, NULL AS title, body_json AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
    "owner_user_id|none|none": "SELECT id, NULL AS title, NULL AS data FROM dtus WHERE owner_user_id = ? AND type = 'material' AND id LIKE 'mat_%'",
  };
  let sql = selects[owner + "|" + (titleCol || "none") + "|" + (dataCol || "none")];
  if (ledger) sql += " AND id NOT IN (SELECT dtu_id FROM starter_material_dtu_copies)";
  let rows = [];
  try { rows = db.prepare(sql).all(userId); } catch { return []; }
  return rows.map((r) => {
    const d = parseData(r.data);
    const itemId = typeof d.type === "string" && d.type ? d.type : null;
    const q = Number(d.quantity);
    return { id: r.id, title: r.title, itemId, quantity: Number.isFinite(q) && q > 0 ? Math.floor(q) : 1 };
  }).filter((r) => r.itemId);
}

/** Counts by item id: player_inventory plus legacy material DTUs not yet copied. */
export function materialCounts(db, userId) {
  const have = {};
  if (!db || !userId) return have;
  try {
    const cols = columns(db, "player_inventory");
    const countSql = cols.has("item_type")
      ? "SELECT item_id, COALESCE(SUM(quantity), 0) AS n FROM player_inventory WHERE user_id = ? AND (item_type = 'material' OR item_type IS NULL) GROUP BY item_id"
      : "SELECT item_id, COALESCE(SUM(quantity), 0) AS n FROM player_inventory WHERE user_id = ? GROUP BY item_id";
    for (const r of db.prepare(countSql).all(userId)) {
      if (r.item_id) have[r.item_id] = (have[r.item_id] || 0) + (Number(r.n) || 0);
    }
  } catch { /* player_inventory absent */ }
  for (const r of unmigratedMaterialDtus(db, userId)) {
    have[r.itemId] = (have[r.itemId] || 0) + r.quantity;
  }
  return have;
}

/** Add `quantity` of `itemId` to the user's stacked player_inventory row. */
export function addInventoryItem(db, userId, itemId, name, quantity = 1, itemType = "material") {
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  if (!db || !userId || !itemId || qty === 0) return 0;
  const cols = columns(db, "player_inventory");
  const existing = db.prepare("SELECT quantity FROM player_inventory WHERE user_id = ? AND item_id = ?").get(userId, itemId);
  if (existing) {
    db.prepare("UPDATE player_inventory SET quantity = COALESCE(quantity, 0) + ? WHERE user_id = ? AND item_id = ?").run(qty, userId, itemId);
    return qty;
  }
  const rowId = "inv_" + userId + "_" + itemId;
  const label = name || itemId;
  const hasName = cols.has("item_name");
  const hasType = cols.has("item_type");
  const hasId = cols.has("id");
  if (hasName && hasType && hasId) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_name, item_type, id) VALUES (?, ?, ?, ?, ?, ?)").run(userId, itemId, qty, label, itemType, rowId);
  } else if (hasName && hasType) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_name, item_type) VALUES (?, ?, ?, ?, ?)").run(userId, itemId, qty, label, itemType);
  } else if (hasName && hasId) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_name, id) VALUES (?, ?, ?, ?, ?)").run(userId, itemId, qty, label, rowId);
  } else if (hasType && hasId) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_type, id) VALUES (?, ?, ?, ?, ?)").run(userId, itemId, qty, itemType, rowId);
  } else if (hasName) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_name) VALUES (?, ?, ?, ?)").run(userId, itemId, qty, label);
  } else if (hasType) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, item_type) VALUES (?, ?, ?, ?)").run(userId, itemId, qty, itemType);
  } else if (hasId) {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity, id) VALUES (?, ?, ?, ?)").run(userId, itemId, qty, rowId);
  } else {
    db.prepare("INSERT INTO player_inventory (user_id, item_id, quantity) VALUES (?, ?, ?)").run(userId, itemId, qty);
  }
  return qty;
}

/**
 * Remove `quantity` of `itemId` from the user. Spends legacy material DTUs
 * that were never copied first (marking them consumed in the ledger, never
 * deleting them), then player_inventory. Returns the amount removed.
 */
export function consumeMaterial(db, userId, itemId, quantity) {
  let need = Math.max(0, Math.floor(Number(quantity) || 0));
  if (!need) return 0;
  let removed = 0;
  const legacy = unmigratedMaterialDtus(db, userId).filter((r) => r.itemId === itemId);
  if (legacy.length) {
    ensureStarterLedger(db);
    const mark = db.prepare(`INSERT OR IGNORE INTO starter_material_dtu_copies (dtu_id, user_id, item_id, quantity, consumed)
                             VALUES (?, ?, ?, ?, 1)`);
    for (const r of legacy) {
      if (need <= 0) break;
      mark.run(r.id, userId, itemId, r.quantity);
      need -= r.quantity;
      removed += r.quantity;
    }
  }
  if (need > 0) {
    const rows = db.prepare("SELECT rowid AS rid, quantity FROM player_inventory WHERE user_id = ? AND item_id = ? AND quantity > 0").all(userId, itemId);
    const takeFrom = db.prepare("UPDATE player_inventory SET quantity = quantity - ? WHERE rowid = ?");
    for (const row of rows) {
      if (need <= 0) break;
      const take = Math.min(need, Number(row.quantity) || 0);
      takeFrom.run(take, row.rid);
      need -= take;
      removed += take;
    }
    db.prepare("DELETE FROM player_inventory WHERE user_id = ? AND item_id = ? AND quantity <= 0").run(userId, itemId);
  }
  return removed;
}

/**
 * Copy legacy material DTU counts into player_inventory. Idempotent: every
 * copied DTU id is recorded in starter_material_dtu_copies and skipped on
 * later runs. Never deletes or updates dtus.
 */
export function migrateStarterMaterials(db) {
  if (!db || !tableExists(db, "dtus") || !tableExists(db, "player_inventory")) {
    return { ok: true, skipped: "tables_missing", copied: 0, units: 0 };
  }
  ensureStarterLedger(db);
  const dcols = columns(db, "dtus");
  const owner = dcols.has("creator_id") ? "creator_id" : (dcols.has("owner_user_id") ? "owner_user_id" : null);
  if (!owner || !dcols.has("type")) return { ok: true, skipped: "dtus_shape", copied: 0, units: 0 };
  const owners = owner === "owner_user_id"
    ? db.prepare("SELECT DISTINCT owner_user_id AS u FROM dtus WHERE type = 'material' AND id LIKE 'mat_%' AND owner_user_id IS NOT NULL").all()
    : db.prepare("SELECT DISTINCT creator_id AS u FROM dtus WHERE type = 'material' AND id LIKE 'mat_%' AND creator_id IS NOT NULL").all();
  let copied = 0;
  let units = 0;
  const record = db.prepare(`INSERT OR IGNORE INTO starter_material_dtu_copies (dtu_id, user_id, item_id, quantity, consumed)
                             VALUES (?, ?, ?, ?, 0)`);
  const run = db.transaction(() => {
    for (const { u } of owners) {
      const byItem = new Map();
      for (const r of unmigratedMaterialDtus(db, u)) {
        if (!byItem.has(r.itemId)) byItem.set(r.itemId, { name: r.title, rows: [] });
        byItem.get(r.itemId).rows.push(r);
      }
      for (const [itemId, g] of byItem) {
        let q = 0;
        for (const r of g.rows) {
          if (record.run(r.id, u, itemId, r.quantity).changes === 1) { q += r.quantity; copied++; }
        }
        if (q > 0) { addInventoryItem(db, u, itemId, g.name, q); units += q; }
      }
    }
  });
  run();
  return { ok: true, copied, units, users: owners.length };
}

/** Display names for material item ids, from player_inventory and legacy DTU titles. */
export function materialNames(db, userId) {
  const names = {};
  if (!db || !userId) return names;
  try {
    const cols = columns(db, "player_inventory");
    if (cols.has("item_name")) {
      for (const r of db.prepare("SELECT item_id, item_name FROM player_inventory WHERE user_id = ?").all(userId)) {
        if (r.item_id && r.item_name) names[r.item_id] = r.item_name;
      }
    }
  } catch { /* absent */ }
  for (const r of unmigratedMaterialDtus(db, userId)) {
    if (r.itemId && r.title && !names[r.itemId]) names[r.itemId] = r.title;
  }
  return names;
}
