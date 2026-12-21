// server/lib/conkay/sheetmetal/shop-output.js
//
// Shop output from a duct takeoff (duct.js#ductTakeoff): a cut list (rows and
// CSV), the flat patterns drawn on their nested sheets (SVG and DXF), and a
// printable job sheet that lists every input, chart, formula, assumption and
// what the estimator still has to confirm. Everything here is a rendering of
// the takeoff's own numbers; nothing is recomputed or added.
//
// Drawing coordinates are the nesting's: x along the stock sheet's length,
// y across its width, origin at the sheet's corner, in the chart's length unit.
// SVG flips y so the drawing reads the same way up as the DXF.

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const num = (x, d = 4) => String(round(x, d));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const csvCell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export class ShopOutputError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const requireComplete = (t) => {
  if (!t || t.status !== "complete") throw new ShopOutputError("takeoff_incomplete", "shop output needs a complete takeoff; supply what the takeoff asks for first");
};

// ── cut list ─────────────────────────────────────────────────────────

export const CUT_LIST_COLUMNS = Object.freeze(["piece", "label", "kind", "part", "qty", "gauge", "thickness", "blankWidth", "blankLength", "area", "bendLines"]);

/** One row per part: what to shear, how many, from which gauge. Plus the cleats and vanes, by length. */
export function cutList(takeoff) {
  requireComplete(takeoff);
  const u = takeoff.units.length;
  const rows = takeoff.pieces.flatMap((p) => p.parts.map((part) => ({
    piece: p.piece, label: p.label ?? "", kind: p.style ? `${p.kind} (${p.style})` : p.kind, part: part.name,
    qty: part.qtyTotal, gauge: p.gauge.gauge, thickness: p.gauge.thickness,
    blankWidth: part.blank.width, blankLength: part.blank.length, area: part.area,
    bendLines: Array.isArray(part.bendLines) ? part.bendLines.length : 0,
  })));
  const vanes = takeoff.pieces.filter((p) => p.vanes).map((p) => ({ piece: p.piece, count: p.vanes.count * p.qty, length: p.vanes.length, rails: { count: p.vanes.rails.count * p.qty, length: p.vanes.rails.length } }));
  const header = CUT_LIST_COLUMNS.map((c) => (["thickness", "blankWidth", "blankLength"].includes(c) ? `${c} (${u})` : c === "area" ? `area (${u}²)` : c));
  const lines = [header.join(","), ...rows.map((r) => CUT_LIST_COLUMNS.map((c) => csvCell(r[c])).join(","))];
  lines.push("");
  lines.push(`cleat,S-slip,${takeoff.cleats.sSlip.count},total length (${u}),${takeoff.cleats.sSlip.totalLength}`);
  lines.push(`cleat,drive,${takeoff.cleats.drive.count},total length (${u}),${takeoff.cleats.drive.totalLength}`);
  for (const v of vanes) lines.push(`vanes,piece ${v.piece},${v.count},each (${u}),${v.length},rails,${v.rails.count},each (${u}),${v.rails.length}`);
  // On a reference chart the label is the first line of the CSV, so it travels with the file.
  if (takeoff.label) lines.unshift(csvCell(takeoff.label));
  return { rows, cleats: takeoff.cleats, vanes, units: takeoff.units, ...(takeoff.label ? { label: takeoff.label } : {}), csv: `${lines.join("\n")}\n` };
}

// ── flat patterns on their sheets ────────────────────────────────────

/** The parts of the takeoff keyed by the nesting's refs ("piece:part" or "piece:part#n"). */
function partsByRef(takeoff) {
  const m = new Map();
  for (const p of takeoff.pieces) for (const part of p.parts) m.set(`${p.piece}:${part.name}`, { piece: p, part });
  return (ref) => m.get(ref.replace(/#\d+$/, ""));
}

/**
 * Every placed part as sheet geometry: { gauge, sheet, outline: [[x,y]...], bendLines: [[[x,y],[x,y]]...], label, at }.
 * The part's outline sits centred in its blank; its width axis runs across the sheet unless rotated.
 */
export function placedGeometry(takeoff) {
  requireComplete(takeoff);
  const find = partsByRef(takeoff);
  const sheets = [], placed = [];
  for (const n of takeoff.nesting) {
    for (let s = 1; s <= n.sheets; s++) sheets.push({ gauge: n.gauge, sheet: s, width: n.sheet.width, length: n.sheet.length });
    for (const pl of n.placements) {
      const hit = find(pl.ref);
      if (!hit) throw new ShopOutputError("nesting_mismatch", `the nesting names ${pl.ref}, which is not a part of this takeoff`);
      const { part } = hit;
      const pts = part.outline.points;
      const ow = Math.max(...pts.map((q) => q[0])), ol = Math.max(...pts.map((q) => q[1]));
      const du = (part.blank.width - ow) / 2, dv = (part.blank.length - ol) / 2;
      // (u across the blank's width, v along its length) → sheet (x, y)
      const map = ([u, v]) => (pl.rotated ? [pl.x + u, pl.y + v] : [pl.x + v, pl.y + u]);
      const outline = pts.map(([u, v]) => map([u + du, v + dv]));
      const bendLines = (part.bendLines || []).map((b) => (b.from === "pocket edge"
        ? [map([b.at, 0]), map([b.at, part.blank.length])]
        : [map([0, b.at]), map([part.blank.width, b.at])]));
      placed.push({ gauge: n.gauge, sheet: pl.sheet, ref: pl.ref, outline, bendLines, at: [pl.x, pl.y, pl.dx, pl.dy] });
    }
  }
  return { sheets, placed };
}

const GAP = 0.1; // the gap between drawn sheets, as a fraction of the larger sheet side

/** SVG and DXF of every nested sheet: sheet outlines, part cut outlines, bend lines (dashed / layer BEND), part labels. */
export function flatPatternDrawing(takeoff, { title = "Duct flat patterns" } = {}) {
  const { sheets, placed } = placedGeometry(takeoff);
  const u = takeoff.units.length;
  const maxW = Math.max(...sheets.map((s) => s.width)), maxL = Math.max(...sheets.map((s) => s.length));
  const step = maxW * (1 + GAP);
  const offsetOf = (gauge, sheet) => sheets.findIndex((s) => s.gauge === gauge && s.sheet === sheet) * step;
  const shift = (pts, oy) => pts.map(([x, y]) => [x, y + oy]);
  const sheetRects = sheets.map((s) => { const oy = offsetOf(s.gauge, s.sheet); return { ...s, pts: [[0, oy], [s.length, oy], [s.length, oy + s.width], [0, oy + s.width]], oy }; });
  const parts = placed.map((p) => { const oy = offsetOf(p.gauge, p.sheet); return { ...p, outline: shift(p.outline, oy), bendLines: p.bendLines.map((l) => shift(l, oy)), label: [p.at[0] + p.at[2] / 2, oy + p.at[1] + p.at[3] / 2] }; });
  const H = sheets.length ? (sheets.length - 1) * step + maxW : 0;
  const textH = Math.max(0.5, Math.min(maxW, maxL) / 40);

  // SVG (y up, by flipping)
  const fy = (y) => round(H - y);
  const path = (pts) => `M${pts.map(([x, y]) => `${round(x)} ${fy(y)}`).join(" L")} Z`;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-textH} ${-textH} ${round(maxL + 2 * textH)} ${round(H + 2 * textH)}" width="${round(maxL + 2 * textH)}${u}" height="${round(H + 2 * textH)}${u}" data-units="${esc(u)}">`,
    `<title>${esc(title)}</title>`,
    ...(takeoff.label ? [`<text class="reference-label" x="0" y="${round(-textH / 4)}" font-size="${round(textH)}" fill="#a00">${esc(takeoff.label)}</text>`] : []),
    ...sheetRects.map((s) => `<g data-sheet="${esc(s.gauge)}:${s.sheet}"><path d="${path(s.pts)}" fill="none" stroke="#999" stroke-width="${round(textH / 10)}"/><text x="${round(textH)}" y="${fy(s.oy + s.width) + round(textH * 1.5)}" font-size="${round(textH)}">gauge ${esc(s.gauge)} sheet ${s.sheet} (${num(s.width)} × ${num(s.length)} ${esc(u)})</text></g>`),
    ...parts.map((p) => [
      `<g data-part="${esc(p.ref)}">`,
      `<path class="cut" d="${path(p.outline)}" fill="none" stroke="#000" stroke-width="${round(textH / 8)}"/>`,
      ...p.bendLines.map(([a, b]) => `<line class="bend" x1="${round(a[0])}" y1="${fy(a[1])}" x2="${round(b[0])}" y2="${fy(b[1])}" stroke="#c00" stroke-width="${round(textH / 10)}" stroke-dasharray="${round(textH)} ${round(textH / 2)}"/>`),
      `<text x="${round(p.label[0])}" y="${fy(p.label[1])}" font-size="${round(textH)}" text-anchor="middle">${esc(p.ref)}</text>`,
      "</g>",
    ].join("")),
    "</svg>",
  ].join("\n");

  // DXF R12 (ASCII): layers SHEET, CUT, BEND, TEXT.
  const out = ["999", `ConKay duct flat patterns; units: ${u}`, "0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const f = (x) => num(x, 6);
  const poly = (layer, pts) => {
    out.push("0", "POLYLINE", "8", layer, "66", "1", "70", "1", "10", "0", "20", "0", "30", "0");
    for (const [x, y] of pts) out.push("0", "VERTEX", "8", layer, "10", f(x), "20", f(y), "30", "0");
    out.push("0", "SEQEND", "8", layer);
  };
  const dxfText = (x, y, s) => out.push("0", "TEXT", "8", "TEXT", "10", f(x), "20", f(y), "30", "0", "40", f(textH), "1", String(s).replace(/[\r\n]/g, " "));
  if (takeoff.label) dxfText(0, H + textH * 1.5, takeoff.label);
  for (const s of sheetRects) { poly("SHEET", s.pts); dxfText(0, s.oy - textH * 1.5, `gauge ${s.gauge} sheet ${s.sheet}`); }
  for (const p of parts) {
    poly("CUT", p.outline);
    for (const [a, b] of p.bendLines) out.push("0", "LINE", "8", "BEND", "10", f(a[0]), "20", f(a[1]), "30", "0", "11", f(b[0]), "21", f(b[1]), "31", "0");
    dxfText(p.label[0], p.label[1], p.ref);
  }
  out.push("0", "ENDSEC", "0", "EOF");

  return { svg, dxf: `${out.join("\n")}\n`, sheets: sheets.length, parts: placed.length, units: u, ...(takeoff.label ? { label: takeoff.label } : {}), layers: { SHEET: "stock sheet outlines", CUT: "part cut outlines", BEND: "bend lines", TEXT: "labels" } };
}

// ── what to confirm ──────────────────────────────────────────────────

/**
 * What the estimator still has to confirm or supply, from the takeoff and the job as they entered it
 * (enteredJob: the job object before defaults, so a default is told apart from a value they gave).
 */
export function toConfirm(takeoff, enteredJob = {}) {
  const j = enteredJob && typeof enteredJob === "object" ? enteredJob : {};
  if (takeoff?.status === "needs_input") return takeoff.needs.map((n) => ({ item: n.field, kind: "missing", why: n.why }));
  if (!takeoff || takeoff.status !== "complete") return [];
  const pu = takeoff.units.pressure, u = takeoff.units.length;
  // Values as actually used (entered, or explicitly-requested defaults the
  // takeoff labelled in defaultsApplied — never shown as entered values).
  const eff = takeoff.inputs?.job || j;
  const defaulted = new Set((takeoff.defaultsApplied || []).map((d) => d.field));
  const kindFor = (...fields) => (fields.some((f) => defaulted.has(f)) ? "default" : "confirm");
  const items = [
    { item: "pressure class", kind: kindFor("job.pressureClass"), value: `${eff.pressureClass} ${pu}`, why: `it picks the gauge${takeoff.label ? "" : " and reinforcement"} row in the ${takeoff.label ? "reference" : "shop"} chart; confirm it against the job's duct specification` },
    { item: "seam type", kind: kindFor("job.seam.type", "job.seam.pocket", "job.seam.flange"), value: `${eff.seam?.type}, pocket ${eff.seam?.pocket} ${u}, flange ${eff.seam?.flange} ${u}`, why: "confirm the allowances against the shop's seam machine" },
    { item: "connector", kind: kindFor("job.connector.type", "job.connector.endAllowance", "job.connector.driveExtra"), value: `${eff.connector?.type}, end allowance ${eff.connector?.endAllowance} ${u}${eff.connector?.driveExtra === undefined ? ", no drive turn-over" : `, drive extra ${eff.connector.driveExtra} ${u}`}`, why: "added at every piece end and to every drive" },
    takeoff.label ? { item: "shop chart", kind: "missing", value: takeoff.label, why: `the gauges are from "${takeoff.chart?.name}" (${takeoff.chart?.source?.citation}), not the shop's chart; confirm them against the shop's own chart before fabrication` } : { item: "shop chart", kind: takeoff.validation?.shop?.status === "shop_chart" ? "confirm" : "missing", value: `${takeoff.chart?.name} (${takeoff.chart?.source?.citation})`, why: takeoff.validation?.shop?.status === "shop_chart" ? "the gauge, weight and reinforcement come only from this chart; confirm it is the current one" : "the chart is not marked as the shop's own; load the shop's chart" },
  ];
  const itemised = new Set(["job.pressureClass", "job.seam.type", "job.seam.pocket", "job.seam.flange", "job.connector.type", "job.connector.endAllowance", "job.connector.driveExtra", "job.sizeBasis", "job.construction", "job.bend.rollKFactor"]);
  for (const d of takeoff.defaultsApplied || []) {
    if (!itemised.has(d.field)) items.push({ item: d.field, kind: "default", value: String(d.value), why: d.why });
  }
  if (j.sizeBasis === undefined) items.push({ item: "size basis", kind: "default", value: "inside (airway) dimensions", why: "sizes were read as inside dimensions; say sizeBasis \"outside\" if they are outside" });
  if (j.construction === undefined && takeoff.pieces.some((p) => p.kind === "rect_straight")) items.push({ item: "straight duct construction", kind: "default", value: "two L-shaped halves", why: "say construction \"one_piece\" if the shop wraps it in one piece" });
  if (j.bend?.rollKFactor === undefined && takeoff.pieces.some((p) => /round|elbow|offset/.test(p.kind))) items.push({ item: "rolled arc K-factor", kind: "default", value: "0.5", why: "rolled arcs (round duct, wrappers, gores) are developed on mid-thickness" });
  const fromChart = [...new Set(takeoff.pieces.filter((p) => (p.gauge.radiusFrom === "chart minInsideRadius" || p.gauge.kFactorFrom === "chart kFactor")).map((p) => p.gauge.gauge))];
  if (fromChart.length) items.push({ item: "brake radius and K-factor", kind: "confirm", value: `from the chart for gauge ${fromChart.join(", ")}`, why: "confirm they match the brake tooling the job runs on" });
  if (takeoff.pieces.some((p) => p.vanes)) items.push({ item: "turning vanes", kind: "confirm", value: "count = ⌊diagonal ÷ spacing⌋", why: "confirm the vane count and spacing convention with the shop" });
  const roundedUp = takeoff.pieces.filter((p) => p.gauge.chartRow?.roundedUp || p.gauge.chartRow?.pressureRoundedUp);
  if (roundedUp.length) items.push({ item: "rounded up to a printed row", kind: "default", value: roundedUp.map((p) => `piece ${p.piece}: ${[p.gauge.chartRow.roundedUp, p.gauge.chartRow.pressureRoundedUp].filter(Boolean).join("; ")}`).join(" / "), why: "the reference does not print this size or pressure; the next heavier printed row was used, never a lighter one" });
  const minima = [...new Map(takeoff.pieces.filter((p) => p.gauge.chartRow?.minThickness !== undefined).map((p) => [`${p.gauge.gauge}|${p.gauge.chartRow.minThickness}`, p])).values()];
  if (minima.length) items.push({ item: "sheet thickness against the printed minimum", kind: "confirm", value: minima.map((p) => `gauge ${p.gauge.gauge} (${p.gauge.thickness} ${u} nominal) for a printed minimum of ${p.gauge.chartRow.minThickness} ${u}${p.gauge.chartRow.lightestGauge ? ` (one gauge heavier than ${p.gauge.chartRow.lightestGauge}, the lightest meeting it)` : ""}`).join("; "), why: "nominal gauge thickness is not a delivered minimum: rolling tolerance can put a sheet under it; confirm the actual or ordered-to thickness meets the minimum" });
  if (takeoff.totals.weight?.unavailable) items.push({ item: "weight", kind: "missing", value: "unavailable", why: takeoff.totals.weight.reason });
  if (takeoff.totals.doesNotFit?.length) items.push({ item: "parts larger than the stock sheet", kind: "missing", value: takeoff.totals.doesNotFit.join(", "), why: "they are not in the sheet count; use a larger sheet or split the part" });
  return items;
}

// ── job sheet ────────────────────────────────────────────────────────

/** A printable HTML job sheet: every input, the chart, each piece's parts and formulas, cleats, sheets, weight, scrap, every assumption and what to confirm. */
export function jobSheet(takeoff, { title = "Duct job sheet", enteredJob = {} } = {}) {
  requireComplete(takeoff);
  const u = takeoff.units.length;
  const confirm = toConfirm(takeoff, enteredJob);
  const cl = cutList(takeoff);
  const t = takeoff.totals;
  const row = (cells, tag = "td") => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join("")}</tr>`;
  const job = takeoff.inputs.job;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
body{font:11pt/1.35 system-ui,sans-serif;margin:16px;color:#111;background:#fff}
h1{font-size:16pt;margin:0 0 4px}h2{font-size:12pt;margin:16px 0 4px;border-bottom:1px solid #999}
table{border-collapse:collapse;width:100%;margin:4px 0}td,th{border:1px solid #bbb;padding:2px 6px;text-align:left;vertical-align:top}
th{background:#eee}.note{font-size:9.5pt;color:#333}code{font-size:9.5pt}
@media print{body{margin:0}h2{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid}}
</style></head><body>
<h1>${esc(title)}</h1>
${takeoff.label ? `<p class="reference-label" style="border:2px solid #a00;padding:6px;font-weight:600">${esc(takeoff.label)}.</p>\n` : ""}<p class="note">An estimating takeoff from ${takeoff.label ? "a reference chart, not the shop's own chart" : "the shop's own chart"}. It is not a check that the duct meets any construction standard, and it does not certify a design.</p>
<h2>To confirm</h2>
<table>${row(["item", "status", "value", "why"], "th")}${confirm.map((c) => row([c.item, c.kind, c.value ?? "", c.why])).join("")}</table>
<h2>Job inputs</h2>
<table>${row(["input", "value"], "th")}${[
    ["pressure class", `${job.pressureClass} ${takeoff.units.pressure}`],
    ["seam", `${job.seam.type}: pocket ${job.seam.pocket} ${u}, flange ${job.seam.flange} ${u}`],
    ["connector", `${job.connector.type}: end allowance ${job.connector.endAllowance} ${u}${job.connector.driveExtra === undefined ? "" : `, drive extra ${job.connector.driveExtra} ${u}`}`],
    ["stock sheet", `${job.stock.width} × ${job.stock.length} ${u}`],
    ["size basis", job.sizeBasis], ["straight construction", job.construction],
    ["rolled arc K-factor", job.bend.rollKFactor],
    ...(job.bend.insideRadius !== undefined ? [["brake inside radius", `${job.bend.insideRadius} ${u}`]] : []),
    ...(job.bend.kFactor !== undefined ? [["brake K-factor", job.bend.kFactor]] : []),
    ...(job.vaneSpacing !== undefined ? [["vane spacing", `${job.vaneSpacing} ${u}`]] : []),
    ...(job.goreAllowance !== undefined ? [["gore allowance", `${job.goreAllowance} ${u}`]] : []),
  ].map((r) => row(r)).join("")}</table>
<h2>${takeoff.label ? "Reference chart (not the shop's chart)" : "Shop chart"}</h2>
<p>${takeoff.label ? `${esc(takeoff.label)}. ` : ""}${esc(takeoff.chart.name)} (${esc(takeoff.chart.material)}). Source: ${esc(takeoff.chart.source.kind)}, ${esc(takeoff.chart.source.citation)}.${takeoff.chart.tableId ? ` Saved chart ${esc(takeoff.chart.tableId)}.` : ""}</p>
<h2>Pieces</h2>
<table>${row(["#", "piece", "qty", "gauge", "thickness", "radius / K", "reinforcement", "chart row"], "th")}${takeoff.pieces.map((p) => row([
    p.piece, `${p.label ? `${p.label}: ` : ""}${p.kind}${p.style ? ` (${p.style})` : ""}`, p.qty, p.gauge.gauge, `${p.gauge.thickness} ${u}`,
    `R ${p.gauge.insideRadius} ${u} (${p.gauge.radiusFrom}), K ${p.gauge.kFactor} (${p.gauge.kFactorFrom})`,
    p.reinforcement.none ? "none listed" : [p.reinforcement.class, p.reinforcement.spacing ? `every ${p.reinforcement.spacing} ${u}` : null, p.reinforcement.intermediateMembers !== undefined ? `${p.reinforcement.intermediateMembers} intermediate` : null, p.reinforcement.note].filter(Boolean).join(", "),
    `${p.gauge.chartRow.shape} at ${p.gauge.chartRow.pressureClass} ${p.gauge.chartRow.pressureUnits}, ${p.gauge.chartRow.band ?? `up to ${p.gauge.chartRow.maxSize}`} ${u}${p.gauge.chartRow.minThickness !== undefined ? `; printed minimum ${p.gauge.chartRow.minThickness} ${u}` : ""}${[p.gauge.chartRow.roundedUp, p.gauge.chartRow.pressureRoundedUp].filter(Boolean).map((x) => `; ${x}`).join("")}`,
  ])).join("")}</table>
${takeoff.pieces.filter((p) => p.solution).map((p) => `<p class="note">Piece ${p.piece}: elbow angle ${p.solution.elbowAngleDeg}°, straight between elbows ${p.solution.straightLength} ${u}.</p>`).join("")}
<h2>Cut list</h2>
<table>${row(["#", "part", "qty", "gauge", `blank (${u})`, `area (${u}²)`, "bend lines"], "th")}${cl.rows.map((r) => row([r.piece, r.part, r.qty, r.gauge, `${r.blankWidth} × ${r.blankLength}`, r.area, r.bendLines])).join("")}</table>
<p>Cleats: ${takeoff.cleats.sSlip.count} S-slips (total ${takeoff.cleats.sSlip.totalLength} ${u}); ${takeoff.cleats.drive.count} drives (total ${takeoff.cleats.drive.totalLength} ${u}). ${esc(takeoff.cleats.basis)}</p>
${cl.vanes.map((v) => `<p>Piece ${v.piece}: ${v.count} vanes, ${v.length} ${u} each; ${v.rails.count} rails, ${v.rails.length} ${u} each.</p>`).join("")}
<h2>Sheets, weight, scrap</h2>
<table>${row(["gauge", "sheets", `part area (${u}²)`, `sheet area (${u}²)`, "scrap", "weight"], "th")}${takeoff.nesting.map((n) => row([n.gauge, n.sheets, n.partArea, n.sheetArea, `${n.scrapPercent} %`, n.weight.unavailable ? `unavailable: ${n.weight.reason}` : `parts ${n.weight.parts} ${n.weight.units}, sheets ${n.weight.sheets} ${n.weight.units}`])).join("")}</table>
<p>Total: ${t.sheets} sheets; scrap ${t.scrapPercent} %; ${t.weight.unavailable ? `weight unavailable (${esc(t.weight.reason)})` : `parts ${t.weight.parts} ${esc(t.weight.units)}, sheets bought ${t.weight.sheets} ${esc(t.weight.units)}`}.${t.doesNotFit ? ` Not in the sheet count (larger than the stock sheet): ${esc(t.doesNotFit.join(", "))}.` : ""}</p>
<h2>Formulas</h2>
<ul>${[...new Map(takeoff.pieces.flatMap((p) => p.formulas).concat(Object.entries(takeoff.formulas).map(([name, formula]) => ({ name, formula }))).map((f) => [f.name, f])).values()].map((f) => `<li><b>${esc(f.name)}</b>: <code>${esc(f.formula)}</code></li>`).join("")}</ul>
<h2>Assumptions</h2>
<ul>${[...new Set([...takeoff.assumptions, ...takeoff.pieces.flatMap((p) => p.assumptions.map((a) => `piece ${p.piece}: ${a}`))])].map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
<h2>How it was checked</h2>
<ul>${Object.entries(takeoff.validation).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v.status)}${v.by ? ` (${esc(v.by)})` : ""}${v.reason ? `: ${esc(v.reason)}` : ""}${v.citation ? `: ${esc(v.citation)}` : ""}${v.note ? `: ${esc(v.note)}` : ""}</li>`).join("")}</ul>
</body></html>
`;
  return { html, toConfirm: confirm };
}
