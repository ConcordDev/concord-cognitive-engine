// Work orders that use stock (Operations dossier step 6).
// Recording production eats the BOM's components from the one stock store and
// adds finished goods; a release reserves components first; reductions put
// stock back. Everything is checked before anything changes, so a refusal
// leaves stock exactly as it was.

import { findSku, ensureSku, stockList } from "./ops-stock.js";
import { findBom, explode } from "./ops-bom.js";

const r4 = (n) => Math.round(n * 10000) / 10000;

function mfgState() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.manufacturingLens || typeof STATE.manufacturingLens !== "object") STATE.manufacturingLens = {};
  return STATE.manufacturingLens;
}

/** Next per-account number: WO-1001, WO-1002, ... (also used for POs and shipments). */
export function nextNumber(userId, kind, prefix, start = 1001) {
  const s = mfgState();
  if (!s) return null;
  if (!(s.seq instanceof Map)) s.seq = new Map();
  const cur = s.seq.get(userId) || {};
  const n = (Number.isFinite(cur[kind]) ? cur[kind] : start - 1) + 1;
  s.seq.set(userId, { ...cur, [kind]: n });
  return `${prefix}-${n}`;
}

/** Components still needed for what has not been made yet. */
export function openRequirements(userId, order) {
  const left = Math.max(0, order.quantity - order.quantityProduced);
  if (left <= 0) return { requirements: new Map() };
  return explode(userId, order.product, left);
}

export function releaseReservation(userId, order) {
  const res = order.reserved || {};
  for (const [sku, qty] of Object.entries(res)) {
    const item = findSku(userId, sku);
    if (item) item.allocated = Math.max(0, r4(item.allocated - qty));
  }
  order.reserved = {};
  order.released = false;
}

/** Reserve the open components. All-or-nothing unless allowShort. */
export function reserveForOrder(userId, order, allowShort = false) {
  if (order.released) return { error: `${order.number} is already released` };
  if (order.status === "complete") return { error: `${order.number} is already complete` };
  if (!findBom(userId, order.product)) return { error: `${order.product} has no saved BOM, so there is nothing to reserve` };
  const need = openRequirements(userId, order);
  if (need.error) return { error: need.error };
  const shortages = [];
  const plan = [];
  for (const [component, qty] of need.requirements) {
    const item = findSku(userId, component);
    const available = item ? r4(item.onHand - item.allocated) : 0;
    if (!item || available < qty) shortages.push({ component, needed: r4(qty), available: Math.max(0, available) });
    plan.push({ component, qty: r4(Math.min(qty, Math.max(0, available))), item });
  }
  if (shortages.length && !allowShort) {
    return { error: `Not enough stock: ${shortages.map((s) => `${s.component} needs ${s.needed}, ${s.available} available`).join("; ")}`, shortages };
  }
  order.reserved = {};
  for (const p of plan) {
    if (!p.item || p.qty <= 0) continue;
    p.item.allocated = r4(p.item.allocated + p.qty);
    order.reserved[p.component] = p.qty;
  }
  order.released = true;
  order.releasedAt = new Date().toISOString();
  return { reserved: { ...order.reserved }, shortages };
}

/**
 * Move stock for a change in quantityProduced. Returns {moved:false, note}
 * when the product has no BOM (nothing is guessed), {error} on a refusal
 * (stock untouched), or {moved:true, consumed, produced}.
 */
export function applyProduction(userId, order, delta) {
  if (!delta) return { moved: false, note: null };
  const bom = findBom(userId, order.product);
  if (!bom) return { moved: false, note: `${order.product} has no saved BOM, so no stock moved. Save a BOM to track components.` };
  if (!stockList(userId)) return { moved: false, note: null };
  const units = Math.abs(delta);
  const need = explode(userId, order.product, units);
  if (need.error) return { error: need.error };
  const fgSku = order.product;

  if (delta > 0) {
    const short = [];
    for (const [component, qty] of need.requirements) {
      const item = findSku(userId, component);
      const onHand = item ? item.onHand : 0;
      if (onHand + 1e-9 < qty) short.push(`${component} needs ${r4(qty)}, ${onHand} on hand`);
    }
    if (short.length) return { error: `Not enough stock to record ${units} made: ${short.join("; ")}` };
    const consumed = {};
    for (const [component, qty] of need.requirements) {
      const item = findSku(userId, component);
      const fromReserve = Math.min(order.reserved?.[component] || 0, qty);
      item.onHand = r4(item.onHand - qty);
      item.allocated = Math.max(0, r4(item.allocated - fromReserve));
      if (order.reserved && fromReserve) order.reserved[component] = r4(order.reserved[component] - fromReserve);
      consumed[component] = r4(qty);
    }
    const fg = ensureSku(userId, fgSku, { name: bom.name, kind: "finished_good", location: "Finished goods" });
    fg.onHand = r4(fg.onHand + units);
    return { moved: true, consumed, produced: { sku: fgSku, quantity: units } };
  }

  // Correction: fewer made than first recorded. Components go back, finished goods leave.
  const fg = findSku(userId, fgSku);
  if (!fg || fg.onHand + 1e-9 < units) return { error: `Cannot take back ${units} ${fgSku}: only ${fg ? fg.onHand : 0} finished goods on hand` };
  fg.onHand = r4(fg.onHand - units);
  const returned = {};
  for (const [component, qty] of need.requirements) {
    const item = ensureSku(userId, component, {});
    item.onHand = r4(item.onHand + qty);
    returned[component] = r4(qty);
  }
  return { moved: true, returned, taken: { sku: fgSku, quantity: units } };
}
