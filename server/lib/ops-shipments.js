// One shipments store for Supply Chain (Control Tower) and Logistics
// (Operations dossier step 8). Both lenses read and write the same records,
// which live in STATE.logisticsLens.shipments (Map: account key -> list).
// A record carries the fields both screens need. An inbound shipment can be
// made from a purchase order; an outbound one carries stock lines, and the
// stock leaves the shelf once, when the shipment goes out.

import { nextNumber } from "./ops-production.js";
import { findSku, requestSave } from "./ops-stock.js";

export const SHIPMENT_STATUSES = [
  "booked", "label_created", "picked_up", "in_transit", "customs",
  "out_for_delivery", "delivered", "exception", "returned",
];
const MOVING = new Set(["picked_up", "in_transit", "customs", "out_for_delivery", "delivered"]);
const DAY = 86400000;

function logState() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.logisticsLens || typeof STATE.logisticsLens !== "object") STATE.logisticsLens = {};
  return STATE.logisticsLens;
}

/** Bucket in the Logistics store (shipments, shipmentEvents, ...). */
export function bucket(key, name) {
  const s = logState();
  if (!s) return null;
  if (!(s[name] instanceof Map)) s[name] = new Map();
  if (!s[name].has(key)) s[name].set(key, []);
  return s[name].get(key);
}

export function shipmentList(key) { return bucket(key, "shipments"); }

export function findShipment(key, ref) {
  const list = shipmentList(key);
  const k = String(ref ?? "").trim();
  if (!list || !k) return null;
  return list.find((x) => x.id === k || x.reference === k || (x.trackingNumber && x.trackingNumber === k)) || null;
}

/** Purchase orders live with Supply Chain; read them by number. */
export function purchaseOrders(key) {
  const STATE = globalThis._concordSTATE;
  const m = STATE?.supplychainLens?.workOrders;
  return m instanceof Map ? (m.get(key) || []) : [];
}

const toMs = (v) => (typeof v === "number" ? v : Date.parse(v));

/** Fold shipments an older version kept in the Supply Chain store into the one store. */
export function adoptLegacy(legacyMap) {
  if (!(legacyMap instanceof Map)) return;
  for (const [key, arr] of legacyMap) {
    if (!Array.isArray(arr) || !arr.length) continue;
    const mine = shipmentList(key);
    if (!mine) return;
    for (const sh of arr) {
      if (mine.some((x) => x.id === sh.id)) continue;
      mine.push({
        mode: "parcel", weightLbs: 0, items: [], carrierId: "", direction: "outbound", ...sh,
        estimatedDelivery: sh.estimatedDelivery ?? (sh.etaAt ? new Date(sh.etaAt).toISOString().slice(0, 10) : null),
      });
    }
  }
  legacyMap.clear();
}

/**
 * Build and store a shipment. `source` is "control-tower" or "logistics" and
 * only picks the starting status. Returns { ok, shipment } or { ok:false, error }.
 */
export function createShipment(key, p = {}, source = "logistics") {
  const list = shipmentList(key);
  if (!list) return { ok: false, error: "STATE unavailable" };
  const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
  const direction = p.direction === "inbound" ? "inbound" : "outbound";
  let items = (Array.isArray(p.items) ? p.items : []).map((it) => ({
    description: clean(it?.description, 120),
    quantity: Math.max(0, Number(it?.quantity) || 0),
    ...(clean(it?.sku, 60) ? { sku: clean(it.sku, 60) } : {}),
  })).filter((it) => (it.description || it.sku) && it.quantity > 0).slice(0, 50);
  let poNumber = clean(p.poNumber, 40);
  let origin = clean(p.origin, 160);
  let destination = clean(p.destination, 160);
  let carrier = clean(p.carrier, 80);
  if (poNumber) {
    const po = purchaseOrders(key).find((o) => o.poNumber === poNumber || o.id === poNumber);
    if (!po && direction === "inbound") {
      return { ok: false, error: "po_not_found", message: `There is no purchase order ${poNumber}. Pick one from your orders.` };
    }
    if (po) {
      poNumber = po.poNumber;
      if (direction === "inbound") {
        if (!items.length) items = [{ description: po.item, quantity: Math.max(0, po.quantity - (po.receivedQty || 0)), ...(po.sku ? { sku: po.sku } : {}) }].filter((it) => it.quantity > 0);
        if (!origin) origin = clean(po.supplier, 160);
        if (!carrier) carrier = "";
      }
    }
  }
  for (const it of items) {
    if (it.sku && direction === "outbound" && !findSku(key, it.sku)) {
      return { ok: false, error: "unknown_sku", message: `There is no stock item ${it.sku}. Add it on the Stock tab first.` };
    }
  }
  let estimatedDelivery = null;
  const planned = Math.max(1, Number(p.plannedEtaDays) || 14);
  if (p.estimatedDelivery != null && String(p.estimatedDelivery).trim() !== "") {
    const raw = String(p.estimatedDelivery).trim();
    const parsed = new Date(raw);
    const year = parsed.getUTCFullYear();
    if (Number.isNaN(parsed.getTime()) || year < 2000 || year > new Date().getFullYear() + 10) {
      return { ok: false, error: "invalid_input", message: "Estimated delivery must be a valid date." };
    }
    estimatedDelivery = raw;
  }
  const now = Date.now();
  const etaAt = estimatedDelivery ? Date.parse(estimatedDelivery) : now + planned * DAY;
  const status = source === "control-tower" ? "booked" : "label_created";
  const shipment = {
    id: `${source === "control-tower" ? "ship" : "shp"}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    reference: clean(p.reference, 40) || nextNumber(key, "shipment", "SH", 1001),
    trackingNumber: clean(p.trackingNumber, 40) || null,
    origin, destination, carrier,
    carrierId: clean(p.carrierId, 80),
    mode: ["parcel", "ltl", "ftl", "ocean", "air", "intermodal", "drayage"].includes(p.mode) ? p.mode : "parcel",
    weightLbs: Math.max(0, Number(p.weightLbs) || 0),
    items, direction, poNumber,
    consignee: clean(p.consignee, 120),
    dimensions: p.dimensions || null,
    serviceLevel: clean(p.serviceLevel, 40) || "standard",
    value: Number.isFinite(Number(p.value)) ? Number(p.value) : 0,
    plannedEtaDays: estimatedDelivery ? Math.max(1, Math.round((etaAt - now) / DAY)) : planned,
    status, stockMoved: false, statusByHand: true,
    createdAt: new Date(now).toISOString(), etaAt, estimatedDelivery, actualDelivery: null,
    checkpoints: [{ at: now, status, location: origin || "origin" }],
  };
  list.unshift(shipment);
  requestSave();
  return { ok: true, shipment };
}

/** Take the shipment's stock lines off the shelf, once. All-or-nothing. */
export function moveStockOut(key, shp) {
  if (shp.stockMoved || shp.direction === "inbound") return { ok: true, moved: [] };
  const lines = (shp.items || []).filter((it) => it.sku);
  const short = [];
  for (const it of lines) {
    const row = findSku(key, it.sku);
    const free = row ? row.onHand - (row.allocated || 0) : 0;
    if (!row || free < it.quantity) short.push(`${it.sku} (need ${it.quantity}, ${Math.max(0, free)} free)`);
  }
  if (short.length) {
    return { ok: false, error: "insufficient_stock", message: `Not enough stock to ship ${shp.reference}: ${short.join(", ")}.` };
  }
  const moved = [];
  for (const it of lines) {
    const row = findSku(key, it.sku);
    row.onHand -= it.quantity;
    moved.push({ sku: it.sku, quantity: it.quantity });
  }
  shp.stockMoved = true;
  return { ok: true, moved };
}

/**
 * Change a shipment's status. Going out moves outbound stock first. `byHand`
 * records whether a person typed the change or a carrier event did.
 */
export function setStatus(key, shp, status, { location = "", byHand = true } = {}) {
  if (!SHIPMENT_STATUSES.includes(status)) return { ok: false, error: "invalid status" };
  let moved = [];
  let warning = null;
  if (MOVING.has(status) && !shp.stockMoved && shp.direction !== "inbound") {
    const r = moveStockOut(key, shp);
    if (!r.ok) {
      // A person's change is refused. A carrier event is a fact about the
      // world, so it is recorded and the stock shortfall is named.
      if (byHand) return r;
      warning = r.message;
    } else moved = r.moved;
  }
  const now = Date.now();
  shp.status = status;
  shp.statusByHand = byHand;
  if (status === "delivered") { shp.deliveredAt = now; shp.actualDelivery = new Date(now).toISOString(); }
  if (!Array.isArray(shp.checkpoints)) shp.checkpoints = [];
  shp.checkpoints.push({ at: now, status, location: String(location || "").trim().slice(0, 160) || "in transit", byHand });
  bucket(key, "shipmentEvents")?.push({
    id: `evt_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`, shipmentId: shp.id, kind: status,
    timestamp: new Date(now).toISOString(), location: String(location || ""), byHand,
  });
  requestSave();
  return { ok: true, shipment: shp, moved, ...(warning ? { warning } : {}) };
}

export function createdMs(sh) { return toMs(sh.createdAt); }

/** Carrier status words (ShipEngine codes, EasyPost words) -> our statuses; null when unknown. */
export function carrierStatus(raw) {
  const k = String(raw ?? "").trim().toLowerCase();
  if (SHIPMENT_STATUSES.includes(k)) return k;
  const map = {
    ny: "label_created", pre_transit: "label_created", ac: "picked_up", accepted: "picked_up",
    it: "in_transit", transit: "in_transit", in_transit: "in_transit",
    out_for_delivery: "out_for_delivery", available_for_pickup: "out_for_delivery",
    de: "delivered", delivered: "delivered",
    ex: "exception", at: "exception", failure: "exception", error: "exception", delivery_attempt: "exception",
    return_to_sender: "returned", returned: "returned",
  };
  return map[k] || null;
}
