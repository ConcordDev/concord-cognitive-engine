// One stock store for Manufacturing, Supply Chain and Logistics (Operations
// dossier step 4). The shop-floor inventory (STATE.manufacturingLens.inventory,
// one list per user) is the only place on-hand quantities live; the Warehouse
// tab, work orders and purchase receiving all read and write it here.

function mfgState() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.manufacturingLens || typeof STATE.manufacturingLens !== "object") STATE.manufacturingLens = {};
  const s = STATE.manufacturingLens;
  if (!(s.inventory instanceof Map)) s.inventory = new Map();
  return s;
}

/** The caller's stock list (created on first use). Null when STATE is unavailable. */
export function stockList(userId) {
  const s = mfgState();
  if (!s) return null;
  if (!s.inventory.has(userId)) s.inventory.set(userId, []);
  return s.inventory.get(userId);
}

export function findSku(userId, sku) {
  const list = stockList(userId);
  const key = String(sku ?? "").trim();
  if (!list || !key) return null;
  return list.find((x) => x.sku === key) || null;
}

/** Create the SKU if it is new (kind/name/location only used on create). */
export function ensureSku(userId, sku, defaults = {}) {
  const list = stockList(userId);
  const key = String(sku ?? "").trim();
  if (!list || !key) return null;
  let item = list.find((x) => x.sku === key);
  if (!item) {
    item = {
      id: `inv_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      sku: key,
      name: defaults.name || key,
      location: defaults.location || "Stockroom",
      kind: defaults.kind || "raw_material",
      onHand: 0, allocated: 0, reorderPoint: 0, unitCost: 0, workOrderId: null,
    };
    list.push(item);
  }
  return item;
}

export function requestSave() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch { /* best effort */ }
  }
}

/** Plain-number quantity: finite and not negative, else null. */
export function qtyOrNull(v) {
  if (v === "" || v == null || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
