// Saved bills of materials (Operations dossier step 5).
// A BOM is one product with numbered versions; each version is a table of
// lines {component, quantity, unit, scrapPct, unitCost}. A component that is
// itself a product with a BOM is a sub-assembly: it is costed and exploded
// through its own current BOM. Stock unit costs win over typed ones, so the
// roll-up follows the one stock store (lib/ops-stock.js).

import { findSku } from "./ops-stock.js";

function mfgState() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.manufacturingLens || typeof STATE.manufacturingLens !== "object") STATE.manufacturingLens = {};
  const s = STATE.manufacturingLens;
  if (!(s.boms instanceof Map)) s.boms = new Map();
  return s;
}

export function bomList(userId) {
  const s = mfgState();
  if (!s) return null;
  if (!s.boms.has(userId)) s.boms.set(userId, []);
  return s.boms.get(userId);
}

export function findBom(userId, key) {
  const k = String(key ?? "").trim();
  const list = bomList(userId);
  if (!list || !k) return null;
  return list.find((b) => b.id === k || b.product === k) || null;
}

const cents = (n) => Math.round(n * 100) / 100;
const MAX_LINES = 500;
const MAX_DEPTH = 8;

/** Validate and normalise lines. Returns {lines} or {error}. */
export function cleanLines(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "A BOM needs at least one line" };
  if (raw.length > MAX_LINES) return { error: `A BOM can have at most ${MAX_LINES} lines` };
  const seen = new Set();
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] || {};
    const row = `Line ${i + 1}`;
    const component = String(r.component ?? r.name ?? r.sku ?? "").trim();
    if (!component) return { error: `${row}: component is required` };
    if (seen.has(component)) return { error: `${row}: ${component} is listed twice; combine the quantities` };
    seen.add(component);
    const quantity = typeof r.quantity === "boolean" || r.quantity === "" || r.quantity == null ? NaN : Number(r.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return { error: `${row}: quantity must be a number above 0` };
    const scrapRaw = r.scrapPct == null || r.scrapPct === "" ? 0 : Number(r.scrapPct);
    if (!Number.isFinite(scrapRaw) || scrapRaw < 0 || scrapRaw > 90) return { error: `${row}: scrap % must be between 0 and 90` };
    const costRaw = r.unitCost == null || r.unitCost === "" ? null : Number(r.unitCost);
    if (costRaw != null && (!Number.isFinite(costRaw) || costRaw < 0)) return { error: `${row}: unit cost must be zero or more` };
    lines.push({ component, quantity, unit: String(r.unit ?? "ea").trim() || "ea", scrapPct: scrapRaw, unitCost: costRaw });
  }
  return { lines };
}

function currentVersion(bom) {
  return bom.versions.find((v) => v.version === bom.currentVersion) || bom.versions[bom.versions.length - 1];
}

/** Cost one unit of `product` through its current (or named) version. */
export function rollUp(userId, product, versionNo = null, stack = []) {
  const bom = findBom(userId, product);
  if (!bom) return null;
  if (stack.includes(bom.product)) return { error: `${[...stack, bom.product].join(" → ")} loops back on itself` };
  if (stack.length >= MAX_DEPTH) return { error: "Sub-assemblies are nested too deep" };
  const ver = versionNo == null ? currentVersion(bom) : bom.versions.find((v) => v.version === Number(versionNo));
  if (!ver) return { error: `Version ${versionNo} not found` };
  const rows = [];
  let total = 0;
  for (const l of ver.lines) {
    const withScrap = l.quantity * (1 + l.scrapPct / 100);
    let unitCost = 0, source = "none", subAssembly = false;
    const sub = findBom(userId, l.component);
    if (sub && sub.product !== bom.product) {
      const r = rollUp(userId, sub.product, null, [...stack, bom.product]);
      if (r?.error) return r;
      unitCost = r.unitCost; source = "sub-assembly"; subAssembly = true;
    } else {
      const stock = findSku(userId, l.component);
      if (stock && Number.isFinite(stock.unitCost) && stock.unitCost > 0) { unitCost = stock.unitCost; source = "stock"; }
      else if (l.unitCost != null) { unitCost = l.unitCost; source = "typed"; }
    }
    const lineCost = cents(withScrap * unitCost);
    total += lineCost;
    rows.push({ component: l.component, quantity: l.quantity, unit: l.unit, scrapPct: l.scrapPct, quantityWithScrap: Math.round(withScrap * 10000) / 10000, unitCost: cents(unitCost), costSource: source, subAssembly, lineCost });
  }
  return { product: bom.product, version: ver.version, lines: rows, unitCost: cents(total), missingCost: rows.filter((r) => r.costSource === "none").map((r) => r.component) };
}

/** Flat purchased/raw requirements to make `qty` of `product` (sub-assemblies expanded). */
export function explode(userId, product, qty, stack = [], out = new Map()) {
  const bom = findBom(userId, product);
  if (!bom) return { error: `${product} has no saved BOM` };
  if (stack.includes(bom.product)) return { error: `${[...stack, bom.product].join(" → ")} loops back on itself` };
  if (stack.length >= MAX_DEPTH) return { error: "Sub-assemblies are nested too deep" };
  for (const l of currentVersion(bom).lines) {
    const need = qty * l.quantity * (1 + l.scrapPct / 100);
    const sub = findBom(userId, l.component);
    if (sub && sub.product !== bom.product) {
      const r = explode(userId, sub.product, need, [...stack, bom.product], out);
      if (r.error) return r;
    } else {
      out.set(l.component, (out.get(l.component) || 0) + need);
    }
  }
  return { requirements: out };
}

/** Would adding `lines` to `product` create a loop? */
export function wouldLoop(userId, product, lines) {
  const seen = new Set();
  const walk = (name) => {
    if (name === product) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    const b = findBom(userId, name);
    if (!b) return false;
    return currentVersion(b).lines.some((l) => walk(l.component));
  };
  return lines.some((l) => walk(l.component));
}

export { currentVersion };

/** Tiny CSV reader: header row, quoted fields, comma separated. */
export function parseBomCsv(text) {
  const rows = [];
  let cur = [], field = "", q = false;
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; cur.push(field); field = ""; if (cur.some((x) => x.trim() !== "")) rows.push(cur); cur = []; }
    else field += c;
  }
  cur.push(field); if (cur.some((x) => x.trim() !== "")) rows.push(cur);
  if (rows.length < 2) return { error: "The CSV needs a header row and at least one line" };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (names) => head.findIndex((h) => names.includes(h));
  const ci = col(["component", "part", "item", "sku", "name"]);
  const qi = col(["quantity", "qty"]);
  if (ci < 0 || qi < 0) return { error: "The header row needs component and quantity columns" };
  const ui = col(["unit", "uom"]), si = col(["scrap", "scrap %", "scrap%", "scrappct", "scrap_pct"]), pi = col(["unit cost", "unitcost", "cost", "price"]);
  return { lines: rows.slice(1).map((r) => ({ component: r[ci], quantity: r[qi], unit: ui >= 0 ? r[ui] : undefined, scrapPct: si >= 0 ? r[si] : undefined, unitCost: pi >= 0 ? r[pi] : undefined })) };
}
