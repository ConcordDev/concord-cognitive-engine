// server/domains/conkay-sheetmetal-duct.js
//
// ConKay HVAC duct takeoff (domain "conkay_sheetmetal").
//   duct-takeoff { job, pieces, tableId? } → flat patterns, gauge and reinforcement, cleats, sheets, weight, scrap;
//                or status "needs_input" with what to supply.
//   duct-shop-output { job, pieces, tableId?, title? }
//                → the takeoff's cut list (rows + CSV), flat patterns on their sheets (SVG + DXF) and a printable
//                job sheet with what to confirm. Computes only; nothing is saved.
//   save-duct-output { job, pieces, tableId?, title?, forSale? }
//                → the same, each output saved as a private DTU the caller owns (tagged bom / drawing / spec, the
//                takeoff's machine-readable parts in meta). Its license carries marketplace_sale unless forSale is
//                false, so the owner can price it with marketplace.list; publishing goes through the usual public
//                gates, not around them. A separate action so the write is classified as one (mcp bridge risk).
// The chart is the shop's own: tableId when given (one the caller may read), otherwise the newest
// galvanized chart the caller saved that has duct construction rows (from the list my-tables shows). With none, the result says so
// plainly and asks for it; no built-in or made-up table stands in.

import { ductTakeoff, DuctInputError } from "../lib/conkay/sheetmetal/duct.js";
import { validateTable, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";
import { cutList, flatPatternDrawing, jobSheet, toConfirm, ShopOutputError } from "../lib/conkay/sheetmetal/shop-output.js";
import { listMyTables, macroRunner } from "./conkay-sheetmetal-gauge.js";

const DOMAIN = "conkay_sheetmetal";
export const NO_GALVANIZED_CHART =
  "No galvanized steel chart is saved for your shop. Save your shop's galvanized chart (gauges, and the duct construction rows by size and pressure class) with save-table, then run the takeoff again. ConKay does not use a made-up or built-in table.";

const refuse = (e) => (e instanceof DuctInputError || e instanceof GaugeInputError || e instanceof ShopOutputError
  ? { ok: false, error: e.code, message: e.message }
  : { ok: false, error: "duct_takeoff_failed", message: String(e?.message || e) });

/** The shop chart for the takeoff: { table, chartRef } or { table: null, why }. */
async function chartFor(ctx, params) {
  const run = macroRunner(ctx);
  if (!run) throw new GaugeInputError("table_store_unavailable", "saved charts cannot be read here");
  if (params.tableId) {
    const id = String(params.tableId);
    const got = await run("dtu", "get", { id });
    const t = (got?.dtu || got?.result?.dtu)?.meta?.conkaySheetmetalTable;
    if (!got?.ok || !t) throw new GaugeInputError("table_not_found", `no saved gauge table ${id} that you can read`);
    return { table: validateTable(t), chartRef: { tableId: id, from: "tableId" } };
  }
  const mine = await listMyTables(ctx, "galvanized");
  if (!mine.length) return { table: null, why: NO_GALVANIZED_CHART };
  // The newest one with duct construction rows; if none has them, the newest, so the result asks for the rows.
  const pick = mine.find((t) => t.table.ductConstruction) ?? mine[0];
  return { table: validateTable(pick.table), chartRef: { tableId: pick.tableId, from: pick.table.ductConstruction ? "your newest galvanized chart with duct construction rows" : "your newest galvanized chart", savedAt: pick.createdAt } };
}

/** The takeoff on the caller's chart, with the plain no-chart message when they have none. */
export async function runDuctTakeoff(ctx, params = {}) {
  const { table, chartRef, why } = await chartFor(ctx, params);
  const result = ductTakeoff({ table, chartRef, job: params.job, pieces: params.pieces, missingChartMessage: why });
  return table ? result : { ...result, message: `${NO_GALVANIZED_CHART} ${result.message}` };
}

const OUTPUT_TAG = "conkay-sheetmetal-output";

/** Machine-readable parts for a consumer (pricing, a structural check): material, gauge, thickness, blank and outline. */
function partsPayload(takeoff) {
  return takeoff.pieces.flatMap((p) => p.parts.map((part) => ({
    piece: p.piece, kind: p.kind, part: part.name, qty: part.qtyTotal, material: takeoff.chart.material,
    gauge: p.gauge.gauge, thickness: p.gauge.thickness, blank: part.blank, area: part.area, outline: part.outline.points,
  })));
}

async function saveOutput(ctx, { kind, title, tags, creti, format, content, takeoff, forSale }) {
  const res = await macroRunner(ctx)("dtu", "create", {
    title, creti,
    tags: ["conkay", "sheet-metal", OUTPUT_TAG, ...tags],
    source: "user",
    visibility: "private",
    // the owner may list their own output for sale (marketplace.list checks this scope); listing is still their call
    scopes: forSale ? ["private", "marketplace_sale"] : ["private"],
    meta: {
      conkaySheetmetalOutput: {
        kind, format, content, units: takeoff.units,
        chart: takeoff.chart, inputs: takeoff.inputs, totals: takeoff.totals, parts: partsPayload(takeoff),
        note: "estimating takeoff from the shop's own chart; not a check against any construction standard and not a certification",
      },
    },
  });
  if (!res?.ok || !res.dtu?.id) throw new ShopOutputError("output_not_saved", `the ${kind.replace(/_/g, " ")} could not be saved: ${String(res?.error || "unknown error")}`);
  return { kind, dtuId: res.dtu.id, title };
}

/** The takeoff and its shop output (cut list, drawing, job sheet), or the takeoff's needs. */
export async function shopOutput(ctx, params = {}) {
  const takeoff = await runDuctTakeoff(ctx, params);
  if (takeoff.status !== "complete") return { status: takeoff.status, needs: takeoff.needs, message: takeoff.message, toConfirm: toConfirm(takeoff, params.job) };
  const title = typeof params.title === "string" && params.title.trim() ? params.title.trim().slice(0, 120) : "Duct job";
  const sheet = jobSheet(takeoff, { title: `${title}: job sheet`, enteredJob: params.job });
  return { status: "complete", title, takeoff, cutList: cutList(takeoff), drawing: flatPatternDrawing(takeoff, { title: `${title}: flat patterns` }), jobSheet: sheet, toConfirm: sheet.toConfirm };
}

export default function registerConkaySheetmetalDuctActions(registerLensAction) {
  registerLensAction(DOMAIN, "duct-takeoff", async (ctx, _artifact, params = {}) => {
    try { return { ok: true, result: await runDuctTakeoff(ctx, params) }; } catch (e) { return refuse(e); }
  });

  registerLensAction(DOMAIN, "duct-shop-output", async (ctx, _artifact, params = {}) => {
    try { return { ok: true, result: await shopOutput(ctx, params) }; } catch (e) { return refuse(e); }
  });

  registerLensAction(DOMAIN, "save-duct-output", async (ctx, _artifact, params = {}) => {
    try {
      const out = await shopOutput(ctx, params);
      if (out.status !== "complete") return { ok: true, result: { ...out, saved: [] } };
      const { takeoff, title, cutList: cuts, drawing, jobSheet: sheet } = out;
      const u = takeoff.units.length;
      const summary = `${takeoff.pieces.length} pieces, ${takeoff.totals.sheets} sheets of ${takeoff.inputs.job.stock.width} × ${takeoff.inputs.job.stock.length} ${u}, chart ${takeoff.chart.name}`;
      const saved = [];
      const items = [
        { kind: "cut_list", title: `Duct cut list: ${title}`, tags: ["bom"], creti: `${title}: cut list\n${summary}\n\n${cuts.csv}`, format: "text/csv", content: cuts.csv },
        { kind: "flat_pattern", title: `Duct flat patterns: ${title}`, tags: ["drawing"], creti: `${title}: flat patterns on ${drawing.sheets} sheets (SVG and DXF R12, layers ${Object.keys(drawing.layers).join(", ")})\n${summary}`, format: "image/svg+xml; application/dxf", content: { svg: drawing.svg, dxf: drawing.dxf } },
        { kind: "job_sheet", title: `Duct job sheet: ${title}`, tags: ["spec"], creti: `${title}: job sheet\n${summary}\nTo confirm: ${sheet.toConfirm.map((c) => c.item).join(", ")}`, format: "text/html", content: sheet.html },
      ];
      for (const item of items) {
        try { saved.push(await saveOutput(ctx, { ...item, takeoff, forSale: params.forSale !== false })); } catch (e) {
          // Say what was saved before the failure, so nothing is saved twice on a retry.
          return { ok: false, error: e.code || "output_not_saved", message: String(e.message || e), saved };
        }
      }
      return { ok: true, result: { ...out, saved } };
    } catch (e) { return refuse(e); }
  });
}
