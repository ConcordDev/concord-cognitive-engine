// server/domains/conkay-sheetmetal-duct.js
//
// ConKay HVAC duct takeoff (domain "conkay_sheetmetal").
//   duct-takeoff { job, pieces, tableId? } → flat patterns, gauge and reinforcement, cleats, sheets, weight, scrap;
//                or status "needs_input" with what to supply.
// The chart is the shop's own: tableId when given (one the caller may read), otherwise the newest
// galvanized chart the caller saved that has duct construction rows (from the list my-tables shows). With none, the result says so
// plainly and asks for it; no built-in or made-up table stands in.

import { ductTakeoff, DuctInputError } from "../lib/conkay/sheetmetal/duct.js";
import { validateTable, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";
import { listMyTables } from "./conkay-sheetmetal-gauge.js";

const DOMAIN = "conkay_sheetmetal";
export const NO_GALVANIZED_CHART =
  "No galvanized steel chart is saved for your shop. Save your shop's galvanized chart (gauges, and the duct construction rows by size and pressure class) with save-table, then run the takeoff again. ConKay does not use a made-up or built-in table.";

const refuse = (e) => (e instanceof DuctInputError || e instanceof GaugeInputError
  ? { ok: false, error: e.code, message: e.message }
  : { ok: false, error: "duct_takeoff_failed", message: String(e?.message || e) });

/** The shop chart for the takeoff: { table, chartRef } or { table: null, why }. */
async function chartFor(ctx, params) {
  if (typeof ctx?.macro?.run !== "function") throw new GaugeInputError("table_store_unavailable", "saved charts cannot be read here");
  if (params.tableId) {
    const id = String(params.tableId);
    const got = await ctx.macro.run("dtu", "get", { id });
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

export default function registerConkaySheetmetalDuctActions(registerLensAction) {
  registerLensAction(DOMAIN, "duct-takeoff", async (ctx, _artifact, params = {}) => {
    try {
      const { table, chartRef, why } = await chartFor(ctx, params);
      const result = ductTakeoff({ table, chartRef, job: params.job, pieces: params.pieces, missingChartMessage: why });
      return { ok: true, result: table ? result : { ...result, message: `${NO_GALVANIZED_CHART} ${result.message}` } };
    } catch (e) { return refuse(e); }
  });
}
