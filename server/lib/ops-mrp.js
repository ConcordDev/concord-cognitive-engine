// Material requirements planning (Operations dossier step 10).
// For every open work order: break its BOM down to purchased parts, add them
// up per SKU, take away what is on hand and what is already on order, and
// suggest a purchase for the rest, dated from the need-by date and the
// supplier's lead time. Nothing here is a forecast: it only multiplies the
// orders you have by the BOMs you saved.

import { stockList } from "./ops-stock.js";
import { openRequirements } from "./ops-production.js";
import { purchaseOrders } from "./ops-shipments.js";

const DAY = 86400000;
export const DEFAULT_LEAD_DAYS = 14;
const r4 = (n) => Math.round(n * 10000) / 10000;

function workOrders(userId) {
  const m = globalThis._concordSTATE?.manufacturingLens?.workOrders;
  return m instanceof Map ? (m.get(userId) || []) : [];
}

export function runMrp(userId, now = Date.now()) {
  const need = new Map(); // component -> { gross, needBy(ms), orders:Set }
  const skipped = [];
  let open = 0;
  for (const wo of workOrders(userId)) {
    if (wo.status === "complete" || wo.quantityProduced >= wo.quantity) continue;
    open += 1;
    const r = openRequirements(userId, wo);
    if (r.error) { skipped.push({ order: wo.number || wo.id, product: wo.product, reason: r.error }); continue; }
    const due = wo.dueDate ? Date.parse(wo.dueDate) : null;
    for (const [component, qty] of r.requirements) {
      const cur = need.get(component) || { gross: 0, needBy: null, orders: new Set() };
      cur.gross += qty;
      if (Number.isFinite(due) && (cur.needBy == null || due < cur.needBy)) cur.needBy = due;
      cur.orders.add(wo.number || wo.id);
      need.set(component, cur);
    }
  }
  const stock = stockList(userId) || [];
  const pos = purchaseOrders(userId).filter((p) => p.stage !== "closed");
  const suggestions = [];
  const covered = [];
  for (const [component, n] of need) {
    const row = stock.find((x) => x.sku === component);
    const onHand = row ? row.onHand : 0;
    const matching = pos.filter((p) => (p.sku || p.item) === component);
    const onOrder = matching.reduce((a, p) => a + Math.max(0, p.quantity - (p.receivedQty || 0)), 0);
    const gross = r4(n.gross);
    const net = r4(Math.max(0, gross - onHand - onOrder));
    const base = { sku: component, gross, onHand, onOrder, forOrders: [...n.orders].sort() };
    if (net <= 0) { covered.push(base); continue; }
    const history = purchaseOrders(userId).filter((p) => (p.sku || p.item) === component).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const prev = history[history.length - 1] || null;
    const leadDays = prev && prev.dueAt && prev.createdAt ? Math.max(1, Math.round((prev.dueAt - prev.createdAt) / DAY)) : DEFAULT_LEAD_DAYS;
    const orderBy = n.needBy != null ? n.needBy - leadDays * DAY : null;
    suggestions.push({
      ...base, quantity: net,
      supplier: prev?.supplier || null,
      unitCost: row?.unitCost || prev?.unitCost || 0,
      leadTimeDays: leadDays,
      leadTimeSource: prev && prev.dueAt && prev.createdAt ? "last purchase order" : "assumed 14 days",
      needBy: n.needBy != null ? new Date(n.needBy).toISOString().slice(0, 10) : null,
      orderBy: orderBy != null ? new Date(orderBy).toISOString().slice(0, 10) : null,
      late: orderBy != null && orderBy < now,
    });
  }
  suggestions.sort((a, b) => (a.orderBy || "9999").localeCompare(b.orderBy || "9999") || a.sku.localeCompare(b.sku));
  return {
    openOrders: open, suggestions, covered, skipped,
    method: "Gross need = open work orders x saved BOMs (scrap included). Net = gross - on hand - open purchase orders. Order-by = need-by date - lead time (last PO for that SKU, else 14 days assumed). No demand forecast is used.",
  };
}
