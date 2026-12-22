// server/lib/conkay/bom/index.js
// ConKay Phase 2 lane C — BOM bridge / procurement (NEXT-GEN-AUDIT item 6).
//
// Bridges the three BOM shapes Concord already has, which were unbridged:
//   1. ops BOM        server/lib/ops-bom.js cleanLines/rollUp lines
//                     {component, quantity, unit, scrapPct, unitCost}
//                     (+ ops-mrp.js shortage method, ops-stock.js on-hand,
//                      ops-shipments.js purchaseOrders shape)
//   2. ConKay ERP BOM server/lib/conkay/erp-bom.js buildErpBom lines
//                     {partNumber, revision, name, qty, uom, material,
//                      vendorId, vendorName, leadTimeDays, unitCostUsd, massKg}
//   3. realization BOM server/lib/conkay/verification/realization.js
//                     manufacturing/bom.csv rows
//                     id,name,kind,parent,material,mass_kg,material_cost_usd,notes
//                     (qty is implicitly 1 per row; "not computed" = unpriced)
//
// What this module is: pure functions over plain data. No STATE, no DB, no
// network, no ledger writes, no order placement. It produces canonical BOM
// lines, MRP shortages, an RFQ shape, a marketplace-cart shape (matching
// server/domains/marketplace.js cart-add params / cart line fields), and a
// checkout *decision* gated by server/economy/money-gate.js. Settling a
// purchase stays with the existing marketplace/economy paths.
//
// Honesty labels:
//   - A line with no price source is unpriced (unitCostUsd: null), never $0.
//     An unpriced cart cannot check out: price-0 must be proven, not assumed
//     (money-gate deliberately passes non-finite amounts to other validators;
//     this module is that validator for carts).
//   - Lead time with no source is DEFAULT_LEAD_DAYS, labelled "assumed".
//   - Supplier scoring exists only as the supplychain.supplierScore lens
//     action (server/domains/supplychain.js, weights quality .3 / on-time .3 /
//     price .2 / responsiveness .2) — it is not an importable lib, and
//     importing a domain module would run its registrations. So scoring is
//     an injected hook here; without a scorer it reports labelled-absent
//     rather than duplicating the weights and drifting from them.
//   - MPN normalization strips case/space/hyphen/underscore only. Dots,
//     slashes and plus signs are kept: they are significant in some
//     manufacturers' numbering, and stripping them would false-merge parts.
//
// Merge semantics (opts.mergeMode):
//   "sum" (default) — every source line is an additive requirement
//     (e.g. the same MPN used by two sub-assemblies). Quantities add.
//   "reconcile" — the sources are alternate views of the SAME design
//     (ERP export + ops BOM + realization package of one assembly), so the
//     same identity across sources is one requirement, not three: within a
//     source quantities add, across sources the largest stands and a
//     quantity disagreement is flagged, never silently summed or averaged.

import { createHash } from "node:crypto";
import { assertPaidPurchaseAllowed, moneyLive } from "../../../economy/money-gate.js";

export const DEFAULT_LEAD_DAYS = 14; // mirrors ops-mrp.js DEFAULT_LEAD_DAYS
const DAY = 86400000;
const r4 = (n) => Math.round(n * 10000) / 10000;
const cents = (n) => Math.round(n * 100) / 100;

const numOrNull = (v) => {
  if (v == null || v === "" || typeof v === "boolean") return null;
  if (typeof v === "string" && /not computed/i.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const cleanStr = (v) => {
  const s = v == null ? "" : String(v).normalize("NFKC").trim().replace(/\s+/g, " ");
  return s || null;
};

/** MPN identity: case/space/hyphen/underscore-insensitive, punctuation kept. */
export function normalizeMpn(v) {
  const s = cleanStr(v);
  if (!s) return null;
  const n = s.toUpperCase().replace(/[\s\-_]+/g, "");
  return n || null;
}
/** SKU identity: same normalization as MPN (ops SKUs are free-typed). */
export function normalizeSku(v) {
  return normalizeMpn(v);
}
export function normalizeUom(v) {
  const s = (cleanStr(v) || "ea").toLowerCase();
  if (["ea", "each", "pc", "pcs", "piece", "pieces", "unit", "units"].includes(s)) return "ea";
  return s;
}
const normalizeName = (v) => (cleanStr(v) || "").toLowerCase();

/**
 * Spec fingerprint: the fields that make two lines the same part or not.
 * Name is deliberately excluded (same part, renamed, is not a conflict);
 * material / revision / uom / kind / extra spec entries are included.
 */
export function specFingerprint(spec = {}) {
  const extra = spec.extra && typeof spec.extra === "object"
    ? Object.entries(spec.extra)
        .filter(([, v]) => v != null && v !== "")
        .map(([k, v]) => [String(k).toLowerCase(), String(v).trim().toLowerCase()])
        .sort(([a], [b]) => a.localeCompare(b))
    : [];
  return JSON.stringify({
    material: spec.material ? String(spec.material).trim().toLowerCase() : null,
    revision: spec.revision ? String(spec.revision).trim().toUpperCase() : null,
    uom: normalizeUom(spec.uom),
    kind: spec.kind ? String(spec.kind).trim().toLowerCase() : null,
    extra,
  });
}

function canonicalEntry(raw, source, ref) {
  const quantity = numOrNull(raw.quantity);
  const scrapPct = raw.scrapPct == null ? 0 : numOrNull(raw.scrapPct);
  const errors = [];
  if (quantity == null || quantity <= 0) errors.push(`${source} ${ref}: quantity must be a number above 0`);
  if (scrapPct == null || scrapPct < 0 || scrapPct > 90) errors.push(`${source} ${ref}: scrap % must be between 0 and 90`);
  // Negative price/mass/lead is invalid data, not a discount: a negative
  // unit cost flowing into a cart total is a money-gate bypass.
  if (numOrNull(raw.unitCostUsd) != null && numOrNull(raw.unitCostUsd) < 0) errors.push(`${source} ${ref}: unit cost cannot be negative`);
  if (numOrNull(raw.massKg) != null && numOrNull(raw.massKg) < 0) errors.push(`${source} ${ref}: mass cannot be negative`);
  if (numOrNull(raw.leadTimeDays) != null && numOrNull(raw.leadTimeDays) < 0) errors.push(`${source} ${ref}: lead time cannot be negative`);
  const spec = {
    material: cleanStr(raw.material)?.toLowerCase() ?? null,
    revision: cleanStr(raw.revision)?.toUpperCase() ?? null,
    uom: normalizeUom(raw.uom),
    kind: cleanStr(raw.kind)?.toLowerCase() ?? null,
    extra: raw.spec && typeof raw.spec === "object" ? raw.spec : null,
  };
  return {
    errors,
    entry: {
      mpn: cleanStr(raw.mpn),
      mpnNorm: normalizeMpn(raw.mpn),
      sku: cleanStr(raw.sku),
      skuNorm: normalizeSku(raw.sku),
      name: cleanStr(raw.name) || cleanStr(raw.sku) || cleanStr(raw.mpn) || "unnamed part",
      spec,
      specKey: specFingerprint(spec),
      rawQuantity: quantity,
      scrapPct: scrapPct ?? 0,
      // Effective requirement: scrap included, matching ops-bom explode().
      quantity: quantity == null ? null : r4(quantity * (1 + (scrapPct ?? 0) / 100)),
      unitCostUsd: numOrNull(raw.unitCostUsd),
      massKg: numOrNull(raw.massKg),
      leadTimeDays: numOrNull(raw.leadTimeDays),
      supplier: raw.supplierId || raw.supplierName
        ? { id: cleanStr(raw.supplierId), name: cleanStr(raw.supplierName) }
        : null,
      sources: [{ source, ref }],
    },
  };
}

/** ops-bom lines: {component, quantity, unit, scrapPct, unitCost[, mpn, sku, material…]}.
 *  `component` is the ops SKU key (ops-stock findSku matches it verbatim). */
export function fromOpsBom(input) {
  const lines = Array.isArray(input) ? input : input?.lines;
  if (!Array.isArray(lines)) return { entries: [], errors: ["ops BOM: expected a lines array or {lines}"] };
  const out = { entries: [], errors: [] };
  lines.forEach((l, i) => {
    const { entry, errors } = canonicalEntry({
      mpn: l?.mpn ?? l?.manufacturerPartNumber,
      sku: l?.sku ?? l?.component ?? l?.name,
      name: l?.name ?? l?.component,
      quantity: l?.quantity ?? l?.qty,
      scrapPct: l?.scrapPct,
      uom: l?.unit ?? l?.uom,
      unitCostUsd: l?.unitCostUsd ?? l?.unitCost,
      material: l?.material, revision: l?.revision, kind: l?.kind, spec: l?.spec,
      leadTimeDays: l?.leadTimeDays,
      supplierId: l?.supplierId ?? l?.vendorId, supplierName: l?.supplierName ?? l?.vendorName ?? l?.supplier,
    }, "ops", `line ${i + 1}`);
    out.errors.push(...errors);
    if (!errors.length) out.entries.push(entry);
  });
  return out;
}

/** ConKay ERP BOM (buildErpBom result or its lines). partNumber is the
 *  internal SKU; an MPN exists only if the caller recorded one. */
export function fromErpBom(input) {
  const lines = Array.isArray(input) ? input : input?.lines;
  if (!Array.isArray(lines)) return { entries: [], errors: ["ERP BOM: expected a lines array or {lines}"] };
  const out = { entries: [], errors: [] };
  lines.forEach((l, i) => {
    const { entry, errors } = canonicalEntry({
      mpn: l?.mpn ?? l?.manufacturerPartNumber,
      sku: l?.sku ?? l?.partNumber,
      name: l?.name,
      quantity: l?.qty ?? l?.quantity,
      scrapPct: l?.scrapPct,
      uom: l?.uom ?? l?.unit,
      unitCostUsd: l?.unitCostUsd ?? l?.unitCost,
      material: l?.material, revision: l?.revision, kind: l?.kind, spec: l?.spec,
      massKg: l?.massKg,
      leadTimeDays: l?.leadTimeDays,
      supplierId: l?.vendorId ?? l?.supplierId, supplierName: l?.vendorName ?? l?.supplierName,
    }, "erp", l?.partId ? `part ${l.partId}` : `line ${i + 1}`);
    out.errors.push(...errors);
    if (!errors.length) out.entries.push(entry);
  });
  return out;
}

function parseCsvRows(text) {
  const rows = [];
  let cur = [], field = "", q = false;
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      cur.push(field); field = "";
      if (cur.some((x) => x.trim() !== "")) rows.push(cur);
      cur = [];
    } else field += c;
  }
  cur.push(field);
  if (cur.some((x) => x.trim() !== "")) rows.push(cur);
  return rows;
}

/**
 * Realization BOM. Accepts: the manufacturing/bom.csv text, a realization
 * package ({files: {"manufacturing/bom.csv": …}}), an array of row objects
 * {id,name,kind,parent,material,mass_kg|massKg,material_cost_usd,notes[,mpn,sku,qty]},
 * or an array of CSV row arrays including the header.
 * Each row is one part instance (qty 1 unless the row says otherwise);
 * material_cost_usd is that instance's cost, so it is the unit cost.
 */
export function fromRealizationBom(input) {
  let rows = null;
  const csvText = typeof input === "string" ? input : input?.files?.["manufacturing/bom.csv"];
  if (typeof csvText === "string") {
    const parsed = parseCsvRows(csvText);
    if (!parsed.length) return { entries: [], errors: ["realization BOM: empty CSV"] };
    const head = parsed[0].map((h) => h.trim().toLowerCase());
    rows = parsed.slice(1).map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i]])));
  } else if (Array.isArray(input) && input.length && Array.isArray(input[0])) {
    const head = input[0].map((h) => String(h).trim().toLowerCase());
    rows = input.slice(1).map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i]])));
  } else if (Array.isArray(input)) {
    rows = input;
  }
  if (!rows) return { entries: [], errors: ["realization BOM: expected CSV text, package {files}, or rows array"] };
  const out = { entries: [], errors: [] };
  rows.forEach((r, i) => {
    const { entry, errors } = canonicalEntry({
      mpn: r?.mpn ?? r?.manufacturerPartNumber,
      sku: r?.sku ?? r?.partNumber,
      name: r?.name ?? r?.id,
      quantity: r?.qty ?? r?.quantity ?? 1,
      scrapPct: r?.scrapPct,
      uom: r?.uom ?? r?.unit,
      unitCostUsd: r?.unitCostUsd ?? r?.material_cost_usd ?? r?.materialCostUsd,
      material: r?.material, revision: r?.revision, kind: r?.kind, spec: r?.spec,
      massKg: r?.mass_kg ?? r?.massKg,
      leadTimeDays: r?.leadTimeDays,
      supplierId: r?.supplierId ?? r?.vendorId, supplierName: r?.supplierName ?? r?.vendorName,
    }, "realization", r?.id ? `node ${r.id}` : `row ${i + 1}`);
    out.errors.push(...errors);
    if (!errors.length) out.entries.push(entry);
  });
  return out;
}

const ADAPTERS = { ops: fromOpsBom, erp: fromErpBom, realization: fromRealizationBom };

function identityKey(e) {
  if (e.mpnNorm) return `mpn:${e.mpnNorm}|${e.specKey}`;
  if (e.skuNorm) return `sku:${e.skuNorm}|${e.specKey}`;
  return `name:${normalizeName(e.name)}|${e.specKey}`;
}

function mergeInto(acc, e, quantity) {
  acc.rawQuantity = r4(acc.rawQuantity + e.rawQuantity);
  acc.quantity = r4(acc.quantity + quantity);
  if (!acc.mpn && e.mpn) { acc.mpn = e.mpn; acc.mpnNorm = e.mpnNorm; }
  if (!acc.sku && e.sku) { acc.sku = e.sku; acc.skuNorm = e.skuNorm; }
  // First non-null price/lead/supplier stands (input order = priority);
  // a differing later price is flagged, never averaged.
  if (acc.unitCostUsd == null && e.unitCostUsd != null) acc.unitCostUsd = e.unitCostUsd;
  else if (acc.unitCostUsd != null && e.unitCostUsd != null && cents(acc.unitCostUsd) !== cents(e.unitCostUsd)) {
    acc.conflicts.push({ type: "cost_conflict", kept: acc.unitCostUsd, other: e.unitCostUsd, source: e.sources[0]?.source });
  }
  if (acc.massKg == null && e.massKg != null) acc.massKg = e.massKg;
  if (acc.leadTimeDays == null && e.leadTimeDays != null) acc.leadTimeDays = e.leadTimeDays;
  if (!acc.supplier && e.supplier) acc.supplier = e.supplier;
  acc.sources.push(...e.sources);
  return acc;
}

function finalizeLine(acc, buildQty) {
  const quantity = r4(acc.quantity * buildQty);
  return {
    key: identityKey(acc),
    mpn: acc.mpn, mpnNorm: acc.mpnNorm,
    sku: acc.sku, skuNorm: acc.skuNorm,
    name: acc.name,
    spec: acc.spec,
    quantity,                                   // effective, scrap + buildQty included
    rawQuantity: r4(acc.rawQuantity * buildQty),
    scrapPct: acc.rawQuantity > 0 ? r4(((acc.quantity / acc.rawQuantity) - 1) * 100) : 0,
    unitCostUsd: acc.unitCostUsd,
    extendedCostUsd: acc.unitCostUsd == null ? null : cents(acc.unitCostUsd * quantity),
    massKg: acc.massKg,
    extendedMassKg: acc.massKg == null ? null : r4(acc.massKg * quantity),
    leadTimeDays: acc.leadTimeDays,
    supplier: acc.supplier,
    sources: acc.sources,
    conflicts: acc.conflicts,
  };
}

/**
 * Unify BOM sources into canonical lines.
 * sources: [{kind:"ops"|"erp"|"realization", data}, …] in priority order
 *          (first source wins price/supplier ties).
 * opts: {buildQty=1, mergeMode="sum"|"reconcile"}
 * Returns {ok, lines, conflicts, errors, rollup}. ok=false only on invalid
 * input lines; conflicts are flagged on lines and listed, and conflicted
 * lines are blocked from RFQ/cart downstream until a human resolves them.
 */
export function unifyBom(sources, opts = {}) {
  const buildQty = numOrNull(opts.buildQty ?? 1);
  const mergeMode = opts.mergeMode === "reconcile" ? "reconcile" : "sum";
  if (buildQty == null || buildQty <= 0) return { ok: false, lines: [], conflicts: [], errors: ["buildQty must be a number above 0"], rollup: null };
  if (!Array.isArray(sources) || !sources.length) return { ok: false, lines: [], conflicts: [], errors: ["at least one BOM source is required"], rollup: null };

  const errors = [];
  const perSource = []; // [{kind, entries}] — within-source aggregation first
  for (const s of sources) {
    const adapter = ADAPTERS[s?.kind];
    if (!adapter) { errors.push(`unknown BOM source kind: ${s?.kind}`); continue; }
    const { entries, errors: errs } = adapter(s.data);
    errors.push(...errs);
    const byKey = new Map();
    for (const e of entries) {
      const k = identityKey(e);
      if (byKey.has(k)) mergeInto(byKey.get(k), e, e.quantity);
      else byKey.set(k, { ...e, conflicts: [] });
    }
    perSource.push({ kind: s.kind, entries: [...byKey.values()] });
  }

  // An unidentified entry (realization node with no MPN/SKU) joins an
  // identified line only on an exact name+spec match, and only if unique.
  const identified = perSource.flatMap((p) => p.entries).filter((e) => e.mpnNorm || e.skuNorm);
  const resolveKey = (e) => {
    if (e.mpnNorm || e.skuNorm) return identityKey(e);
    const matches = identified.filter((x) => normalizeName(x.name) === normalizeName(e.name) && x.specKey === e.specKey);
    const keys = [...new Set(matches.map(identityKey))];
    return keys.length === 1 ? keys[0] : identityKey(e);
  };

  const groups = new Map(); // key -> {acc, perSourceQty: Map<kind, qty>}
  for (const { kind, entries } of perSource) {
    for (const e of entries) {
      const k = resolveKey(e);
      if (!groups.has(k)) {
        groups.set(k, { acc: { ...e, conflicts: [...(e.conflicts || [])] }, perSourceQty: new Map([[kind, e.quantity]]) });
        continue;
      }
      const g = groups.get(k);
      const seenFromKind = g.perSourceQty.get(kind);
      if (mergeMode === "reconcile" && seenFromKind == null) {
        // Alternate view of the same requirement: largest quantity stands.
        const prevQty = g.acc.quantity;
        const prevRaw = g.acc.rawQuantity;
        mergeInto(g.acc, e, 0); // identity/price/sources, no quantity add
        // Largest view stands, with its own raw quantity (scrap basis).
        if (e.quantity > prevQty) { g.acc.quantity = e.quantity; g.acc.rawQuantity = e.rawQuantity; }
        else g.acc.rawQuantity = prevRaw;
        if (r4(e.quantity) !== r4(prevQty)) {
          g.acc.conflicts.push({ type: "quantity_conflict", kept: Math.max(prevQty, e.quantity), other: Math.min(prevQty, e.quantity), source: kind, note: "sources disagree on quantity for the same part; largest stands in reconcile mode" });
        }
        g.perSourceQty.set(kind, e.quantity);
      } else {
        mergeInto(g.acc, e, e.quantity);
        g.perSourceQty.set(kind, r4((seenFromKind || 0) + e.quantity));
      }
    }
  }

  const lines = [...groups.values()].map((g) => finalizeLine(g.acc, buildQty));

  // Identity conflicts: same SKU (or same MPN) carrying different specs, or
  // same SKU claimed by different MPNs. Lines stay separate; both flagged.
  const flag = (a, b, type, detail) => {
    a.conflicts.push({ type, with: b.key, detail });
    b.conflicts.push({ type, with: a.key, detail });
  };
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      const sameSku = a.skuNorm && a.skuNorm === b.skuNorm;
      const sameMpn = a.mpnNorm && a.mpnNorm === b.mpnNorm;
      if (sameSku && a.mpnNorm && b.mpnNorm && a.mpnNorm !== b.mpnNorm) {
        flag(a, b, "identity_conflict", `SKU ${a.sku} is claimed by two MPNs (${a.mpn} vs ${b.mpn})`);
      } else if ((sameSku || sameMpn) && specFingerprint(a.spec) !== specFingerprint(b.spec)) {
        flag(a, b, "spec_conflict", `${sameMpn ? `MPN ${a.mpn}` : `SKU ${a.sku}`} appears with different specs (material/revision/uom/kind)`);
      }
    }
  }
  lines.sort((a, b) => a.key.localeCompare(b.key));
  const conflicts = lines.flatMap((l) => l.conflicts.map((c) => ({ key: l.key, ...c })));

  const priced = lines.filter((l) => l.unitCostUsd != null);
  const rollup = {
    buildQty, mergeMode,
    lineCount: lines.length,
    quantityByUom: lines.reduce((m, l) => { m[l.spec.uom] = r4((m[l.spec.uom] || 0) + l.quantity); return m; }, {}),
    pricedLines: priced.length,
    unpricedLines: lines.length - priced.length,
    // Partial cost is a lower bound over priced lines only, labelled as such;
    // with no priced line there is no cost figure at all (null, never $0).
    extendedCostUsd: priced.length ? cents(priced.reduce((a, l) => a + l.extendedCostUsd, 0)) : null,
    costComplete: lines.length > 0 && priced.length === lines.length,
    extendedMassKg: lines.some((l) => l.extendedMassKg != null)
      ? r4(lines.reduce((a, l) => a + (l.extendedMassKg || 0), 0)) : null,
    conflictedLines: lines.filter((l) => l.conflicts.some((c) => c.type === "identity_conflict" || c.type === "spec_conflict")).length,
  };
  return { ok: errors.length === 0, lines, conflicts, errors, rollup };
}

const matchesLine = (line, row) => {
  const mpn = normalizeMpn(row?.mpn ?? row?.manufacturerPartNumber);
  const sku = normalizeSku(row?.sku ?? row?.item ?? row?.component ?? row?.partNumber);
  return Boolean((line.mpnNorm && mpn && line.mpnNorm === mpn) || (line.skuNorm && sku && line.skuNorm === sku));
};

/**
 * MRP shortage calc, ops-mrp.js method extended with allocated + safety
 * stock + pack rounding:
 *   net = gross + safetyStock − (onHand − allocated) − onOrder(open POs)
 *   orderQty = net rounded up to packSize, at least minOrderQty
 *   orderBy  = needBy − leadTimeDays (line > last PO > stock > assumed 14)
 * stock: ops-stock rows {sku, onHand, allocated, unitCost[, mpn, safetyStock,
 *        packSize, minOrderQty, leadTimeDays]}
 * purchaseOrders: ops-shipments/supplychain PO rows {sku|item, quantity,
 *        receivedQty, stage|status, supplier, createdAt, dueAt[, mpn]}
 * opts: {needBy, now, defaultLeadDays}
 */
export function planShortages(lines, opts = {}) {
  const stock = Array.isArray(opts.stock) ? opts.stock : [];
  const pos = (Array.isArray(opts.purchaseOrders) ? opts.purchaseOrders : [])
    .filter((p) => !["closed", "complete", "cancelled", "canceled"].includes(String(p?.stage ?? p?.status ?? "").toLowerCase()));
  const now = numOrNull(opts.now) ?? Date.now();
  const needByMs = opts.needBy == null ? null : (typeof opts.needBy === "number" ? opts.needBy : Date.parse(opts.needBy));
  const defaultLead = numOrNull(opts.defaultLeadDays) ?? DEFAULT_LEAD_DAYS;

  const shortages = [], covered = [], blocked = [];
  for (const line of lines || []) {
    if (line.conflicts?.some((c) => c.type === "identity_conflict" || c.type === "spec_conflict")) {
      blocked.push({ key: line.key, mpn: line.mpn, mpnNorm: line.mpnNorm, sku: line.sku, skuNorm: line.skuNorm, name: line.name, reason: "identity/spec conflict must be resolved before procurement", conflicts: line.conflicts });
      continue;
    }
    const row = stock.find((x) => matchesLine(line, x)) || null;
    // Negative stock figures are invalid data, clamped at 0: a negative
    // allocated/safety-stock must not manufacture availability and
    // silently suppress a real shortage.
    const onHand = Math.max(0, numOrNull(row?.onHand) ?? 0);
    const allocated = Math.max(0, numOrNull(row?.allocated) ?? 0);
    const available = Math.max(0, onHand - allocated);
    // reorderPoint is a reorder threshold, not safety stock — not substituted.
    const safetyStock = Math.max(0, numOrNull(row?.safetyStock) ?? 0);
    const linePos = pos.filter((p) => matchesLine(line, p));
    const onOrder = r4(linePos.reduce((a, p) => a + Math.max(0, (numOrNull(p.quantity) ?? 0) - (numOrNull(p.receivedQty) ?? 0)), 0));
    const gross = r4(Math.max(0, numOrNull(line.quantity) ?? 0));
    const net = r4(Math.max(0, gross + safetyStock - available - onOrder));
    const base = {
      key: line.key, mpn: line.mpn, mpnNorm: line.mpnNorm, sku: line.sku, skuNorm: line.skuNorm, name: line.name, spec: line.spec,
      uom: line.spec?.uom || "ea", gross, onHand, allocated, available, safetyStock, onOrder,
      unitCostUsd: line.unitCostUsd ?? numOrNull(row?.unitCost),
      supplier: line.supplier || null,
    };
    if (net <= 0) { covered.push({ ...base, net: 0 }); continue; }

    const packSize = numOrNull(row?.packSize ?? row?.orderMultiple);
    const minOrderQty = numOrNull(row?.minOrderQty);
    let orderQty = net;
    if (minOrderQty != null && orderQty < minOrderQty) orderQty = minOrderQty;
    if (packSize != null && packSize > 0) orderQty = Math.ceil(orderQty / packSize) * packSize;
    orderQty = r4(orderQty);

    const lastPo = [...linePos].sort((a, b) => (numOrNull(a.createdAt) ?? Date.parse(a.createdAt) ?? 0) - (numOrNull(b.createdAt) ?? Date.parse(b.createdAt) ?? 0)).pop() || null;
    const poLead = lastPo && lastPo.dueAt && lastPo.createdAt
      ? Math.max(1, Math.round(((numOrNull(lastPo.dueAt) ?? Date.parse(lastPo.dueAt)) - (numOrNull(lastPo.createdAt) ?? Date.parse(lastPo.createdAt))) / DAY))
      : numOrNull(lastPo?.leadTimeDays);
    let leadTimeDays, leadTimeSource;
    if (line.leadTimeDays != null) { leadTimeDays = line.leadTimeDays; leadTimeSource = "bom_line"; }
    else if (poLead != null && Number.isFinite(poLead)) { leadTimeDays = poLead; leadTimeSource = "last_purchase_order"; }
    else if (numOrNull(row?.leadTimeDays) != null) { leadTimeDays = numOrNull(row.leadTimeDays); leadTimeSource = "stock_record"; }
    else { leadTimeDays = defaultLead; leadTimeSource = `assumed ${defaultLead} days`; }

    const orderByMs = needByMs != null && Number.isFinite(needByMs) ? needByMs - leadTimeDays * DAY : null;
    shortages.push({
      ...base, net, orderQty,
      packSize: packSize ?? null, minOrderQty: minOrderQty ?? null,
      extendedCostUsd: base.unitCostUsd == null ? null : cents(base.unitCostUsd * orderQty),
      supplier: base.supplier || (lastPo?.supplier ? { id: null, name: cleanStr(lastPo.supplier) } : null),
      leadTimeDays, leadTimeSource,
      needBy: needByMs != null && Number.isFinite(needByMs) ? new Date(needByMs).toISOString().slice(0, 10) : null,
      orderBy: orderByMs != null ? new Date(orderByMs).toISOString().slice(0, 10) : null,
      late: orderByMs != null && orderByMs < now,
      expediteDays: orderByMs != null && orderByMs < now ? Math.ceil((now - orderByMs) / DAY) : 0,
    });
  }
  shortages.sort((a, b) => (a.orderBy || "9999").localeCompare(b.orderBy || "9999") || a.key.localeCompare(b.key));
  return {
    shortages, covered, blocked,
    method: "Net = gross (scrap + build qty included) + safety stock − (on hand − allocated) − open purchase orders. Order qty rounds up to pack size / minimum order. Order-by = need-by − lead time (BOM line, else last PO, else stock record, else 14 days assumed and labelled). No demand forecast is used.",
  };
}

/**
 * Supplier scoring hook. Scoring logic lives in the supplychain.supplierScore
 * lens action, not an importable lib — inject it (or any scorer) here.
 * scorer(suppliers) -> scored array (its shape passes through).
 * Without a scorer: labelled absent, suppliers returned unscored.
 */
export function scoreSuppliers(suppliers, scorer = null) {
  const list = Array.isArray(suppliers) ? suppliers : [];
  if (typeof scorer !== "function") {
    return {
      status: "absent",
      label: "Supplier scoring exists only as the supplychain.supplierScore lens action (server/domains/supplychain.js); no importable lib scorer was injected, so suppliers are unscored here.",
      suppliers: list.map((s) => ({ ...s, totalScore: null, tier: null })),
    };
  }
  return { status: "scored", label: "Scored by injected scorer (wire to supplychain.supplierScore).", suppliers: scorer(list) };
}

/**
 * RFQ shape from shortages: quote-only, grouped by known supplier.
 * An RFQ moves no money and is always allowed while money is off.
 * opts: {rfqId, buyerId, needBy, supplierScorer, suppliers}
 */
export function buildRfq(shortages, opts = {}) {
  const groups = new Map();
  for (const s of shortages || []) {
    const supplierKey = s.supplier?.id || s.supplier?.name || "unassigned";
    if (!groups.has(supplierKey)) groups.set(supplierKey, { supplier: s.supplier || null, lines: [] });
    groups.get(supplierKey).lines.push({
      mpn: s.mpn, sku: s.sku, name: s.name, spec: s.spec,
      qty: s.orderQty, uom: s.uom, needBy: s.needBy ?? opts.needBy ?? null, orderBy: s.orderBy,
      targetUnitPriceUsd: s.unitCostUsd ?? null, // null = asking for a price, not $0
    });
  }
  const scoring = opts.suppliers || opts.supplierScorer
    ? scoreSuppliers(opts.suppliers || [...groups.values()].map((g) => g.supplier).filter(Boolean), opts.supplierScorer || null)
    : scoreSuppliers([], null);
  return {
    kind: "rfq",
    schema: "conkay.bom.rfq.v1",
    rfqId: opts.rfqId || null,
    buyerId: opts.buyerId || null,
    quoteOnly: true,
    groups: [...groups.values()],
    lineCount: (shortages || []).length,
    supplierScoring: scoring,
    note: "Quote request only — no order is placed and no money moves. Paid checkout stays gated by money-gate until founder ruling.",
  };
}

/**
 * Marketplace cart shape from shortages, matched against real listings the
 * caller supplies ({id|listingId, sellerId, title, priceUsd, shippingCostUsd,
 * mpn, sku, status}). No listing is invented: unmatched shortages come back
 * as rfqLines. cartAddParams match marketplace cart-add; cartLines match
 * the stored cart line fields.
 */
export function buildMarketplaceCart(shortages, listings = []) {
  const published = (Array.isArray(listings) ? listings : []).filter((l) => !l?.status || l.status === "published");
  const cartAddParams = [], cartLines = [], rfqLines = [];
  for (const s of shortages || []) {
    const listing = published.find((l) => matchesLine(s, l));
    if (!listing) { rfqLines.push(s); continue; }
    const listingId = String(listing.listingId ?? listing.id);
    const sellerId = String(listing.sellerId ?? "");
    const qty = Math.max(1, Math.ceil(s.orderQty));
    cartAddParams.push({ sellerId, listingId, qty });
    // Unknown shipping is unpriced, not $0 shipping; a negative price or
    // shipping figure is invalid data, not a discount.
    const price = numOrNull(listing.priceUsd);
    const shipping = numOrNull(listing.shippingCostUsd);
    cartLines.push({
      listingId, listingTitle: listing.title || s.name, listingKind: listing.kind || "part",
      variationId: "", variationLabel: "",
      qty,
      unitPriceUsd: price != null && price >= 0 ? price : null,
      shippingCostUsd: shipping != null && shipping >= 0 ? shipping : null,
      mpn: s.mpn, sku: s.sku, sellerId,
    });
  }
  const unpriced = cartLines.filter((l) => l.unitPriceUsd == null || l.shippingCostUsd == null);
  return {
    kind: "marketplace_cart",
    schema: "conkay.bom.cart.v1",
    cartAddParams, cartLines, rfqLines,
    totalUsd: unpriced.length || !cartLines.length ? null : cents(cartLines.reduce((a, l) => a + l.qty * (l.unitPriceUsd + l.shippingCostUsd), 0)),
    unpricedLines: unpriced.length,
    note: "Shape only — nothing is added to a cart or ordered here. Wire cartAddParams to marketplace cart-add, then gate checkout with attemptCheckout().",
  };
}

/**
 * Checkout decision for a cart/RFQ shape. Never settles anything.
 *   - RFQ / quote mode: always allowed (no money moves).
 *   - Total exactly 0 (every line proven price-0): allowed, money on or off.
 *   - Any unpriced line: refused "unpriced_lines" — free must be proven.
 *   - Total > 0: money-gate decides; while money is off, refused
 *     {ok:false, error:"money_off"} before any ledger/cart write.
 * opts: {env, mode:"checkout"|"quote"}
 */
export function attemptCheckout(cartOrRfq, opts = {}) {
  const env = opts.env ?? process.env;
  if (!cartOrRfq || typeof cartOrRfq !== "object") return { ok: false, error: "invalid_cart", settled: false };
  if (cartOrRfq.kind === "rfq" || cartOrRfq.quoteOnly || opts.mode === "quote") {
    return { ok: true, kind: "quote", settled: false, moneyLive: moneyLive(env), note: "Quote only — no money moves; allowed while money is off." };
  }
  const lines = cartOrRfq.cartLines || cartOrRfq.lines || [];
  if (!lines.length) return { ok: false, error: "cart_empty", settled: false };
  // Explicitly-null shipping is unknown shipping (unpriced); an absent
  // shipping field on a generic line means no shipping concept, i.e. 0.
  const unpriced = lines.filter((l) => numOrNull(l.unitPriceUsd) == null || l.shippingCostUsd === null);
  if (unpriced.length) {
    return { ok: false, error: "unpriced_lines", settled: false, unpricedLines: unpriced.length, message: "Checkout refused: unpriced lines cannot be proven price-0. Request a quote (RFQ) instead." };
  }
  // Negative price/shipping/qty is invalid, never a discount that offsets
  // a paid line down to a "free" total while money is off.
  const invalid = lines.filter((l) => !(numOrNull(l.qty) > 0)
    || numOrNull(l.unitPriceUsd) < 0
    || (l.shippingCostUsd !== undefined && !(numOrNull(l.shippingCostUsd) >= 0)));
  if (invalid.length) {
    return { ok: false, error: "invalid_lines", settled: false, invalidLines: invalid.length, message: "Checkout refused: every line needs qty above 0 and non-negative price/shipping." };
  }
  // Gate on the raw total: a sub-cent paid total rounds to $0.00 but is
  // not price-0, and must not pass as free while money is off.
  const rawTotalUsd = lines.reduce((a, l) => a + numOrNull(l.qty) * (numOrNull(l.unitPriceUsd) + (numOrNull(l.shippingCostUsd) ?? 0)), 0);
  const totalUsd = r4(rawTotalUsd);
  const gate = assertPaidPurchaseAllowed(rawTotalUsd, env);
  if (!gate.ok) return { ...gate, settled: false, totalUsd };
  return {
    ok: true, kind: rawTotalUsd > 0 ? "paid" : "free", settled: false, totalUsd,
    moneyLive: gate.moneyLive,
    note: rawTotalUsd > 0
      ? "Gate passed; settlement itself stays with the existing marketplace/economy path — this module moves no money."
      : "Price-0 cart: allowed while money is off; no ledger value moves.",
  };
}

function stableStringify(v) {
  if (v == null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(",")}}`;
}

/**
 * BOM revision receipt: sha256 digest over the revision-defining fields
 * (identity, name, spec, quantity) in canonical order — order-independent,
 * and unchanged by price/supplier/lead-time edits, which are procurement
 * state, not design revision. Totals and conflicts ride along unhashed.
 */
export function bomRevisionReceipt(lines, opts = {}) {
  const canonical = [...(lines || [])]
    .map((l) => ({
      mpnNorm: l.mpnNorm ?? normalizeMpn(l.mpn),
      skuNorm: l.skuNorm ?? normalizeSku(l.sku),
      name: normalizeName(l.name),
      spec: JSON.parse(specFingerprint(l.spec || {})),
      quantity: r4(l.quantity),
    }))
    .sort((a, b) => stableStringify(a).localeCompare(stableStringify(b)));
  const digest = createHash("sha256").update(stableStringify(canonical)).digest("hex");
  const priced = (lines || []).filter((l) => l.unitCostUsd != null);
  return {
    schema: "conkay.bom.receipt.v1",
    designId: opts.designId || null,
    revision: opts.revision || null,
    parentDigest: opts.parentDigest || null,
    digest,
    lineCount: canonical.length,
    quantityByUom: (lines || []).reduce((m, l) => { const u = l.spec?.uom || "ea"; m[u] = r4((m[u] || 0) + l.quantity); return m; }, {}),
    extendedCostUsd: priced.length ? cents(priced.reduce((a, l) => a + (l.extendedCostUsd ?? l.unitCostUsd * l.quantity), 0)) : null,
    costComplete: (lines || []).length > 0 && priced.length === (lines || []).length,
    conflictedLines: (lines || []).filter((l) => l.conflicts?.length).length,
    createdAt: opts.createdAt || new Date().toISOString(),
    note: "Digest covers identity/name/spec/quantity only; price, supplier and lead-time changes do not mint a new design revision.",
  };
}

/** Recompute and compare — a tampered or drifted BOM fails verification. */
export function verifyBomReceipt(lines, receipt) {
  if (!receipt?.digest) return { ok: false, error: "receipt_missing_digest" };
  const recomputed = bomRevisionReceipt(lines, { designId: receipt.designId, revision: receipt.revision, parentDigest: receipt.parentDigest, createdAt: receipt.createdAt });
  return recomputed.digest === receipt.digest
    ? { ok: true, digest: receipt.digest }
    : { ok: false, error: "digest_mismatch", expected: receipt.digest, actual: recomputed.digest };
}

export default {
  normalizeMpn, normalizeSku, normalizeUom, specFingerprint,
  fromOpsBom, fromErpBom, fromRealizationBom, unifyBom,
  planShortages, scoreSuppliers, buildRfq, buildMarketplaceCart,
  attemptCheckout, bomRevisionReceipt, verifyBomReceipt, DEFAULT_LEAD_DAYS,
};
