// server/domains/conkay-sheetmetal-gauge.js
//
// ConKay sheet-metal gauge tables (domain "conkay_sheetmetal").
//   gauge-tables   {}                                   → built-in tables (none yet) and why
//   save-table     { table }                            → validate the shop's chart, save it as a private DTU
//   gauge          { table | tableId, gauge | thickness } → thickness, weight per area, minimum radius, source
//   check-radius   { table | tableId, gauge, insideRadius } → at / below the table minimum, or unknown
// A saved table is a private DTU: only its owner can read it back by id.

import { BUILT_IN_TABLES, BUILT_IN_STATUS, validateTable, lookupGauge, checkBendRadius, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";

const DOMAIN = "conkay_sheetmetal";
const TABLE_TAG = "conkay-sheetmetal-table";

const refuse = (e) => (e instanceof GaugeInputError ? { ok: false, error: e.code, message: e.message } : { ok: false, error: "sheetmetal_failed", message: String(e?.message || e) });

/** The table from params: inline, or a saved one the caller may read. */
async function tableFrom(ctx, params) {
  if (params.table) return params.table;
  const id = String(params.tableId || "");
  if (!id) throw new GaugeInputError("table_required", "give a table, or the tableId of one you saved with save-table");
  if (typeof ctx?.macro?.run !== "function") throw new GaugeInputError("table_store_unavailable", "saved tables cannot be read here; pass the table inline");
  const got = await ctx.macro.run("dtu", "get", { id });
  const dtu = got?.dtu || got?.result?.dtu;
  const table = dtu?.meta?.conkaySheetmetalTable;
  if (!got?.ok || !table) throw new GaugeInputError("table_not_found", `no saved gauge table ${id} that you can read`);
  return table;
}

export default function registerConkaySheetmetalGaugeActions(registerLensAction) {
  registerLensAction(DOMAIN, "gauge-tables", () => ({ ok: true, result: { builtIn: BUILT_IN_TABLES, status: BUILT_IN_STATUS } }));

  registerLensAction(DOMAIN, "save-table", async (ctx, _artifact, params = {}) => {
    let table;
    try { table = validateTable(params.table); } catch (e) { return refuse(e); }
    if (typeof ctx?.macro?.run !== "function") return { ok: false, error: "table_store_unavailable", message: "tables cannot be saved here" };
    const res = await ctx.macro.run("dtu", "create", {
      title: `Gauge table: ${table.name}`,
      creti: `${table.name}\nMaterial: ${table.material}\nSource: ${table.source.citation}\nGauges: ${table.rows.map((r) => `${r.gauge}=${r.thickness} ${table.units.thickness}`).join(", ")}`,
      tags: ["conkay", "sheet-metal", TABLE_TAG],
      source: "conkay-sheetmetal",
      visibility: "private",
      meta: { conkaySheetmetalTable: table },
    });
    if (!res?.ok || !res.dtu?.id) return { ok: false, error: "table_not_saved", message: String(res?.error || "the table could not be saved") };
    return { ok: true, result: { tableId: res.dtu.id, table } };
  });

  registerLensAction(DOMAIN, "gauge", async (ctx, _artifact, params = {}) => {
    try { return { ok: true, result: lookupGauge({ table: await tableFrom(ctx, params), gauge: params.gauge, thickness: params.thickness }) }; } catch (e) { return refuse(e); }
  });

  registerLensAction(DOMAIN, "check-radius", async (ctx, _artifact, params = {}) => {
    try { return { ok: true, result: checkBendRadius({ table: await tableFrom(ctx, params), gauge: params.gauge, insideRadius: params.insideRadius }) }; } catch (e) { return refuse(e); }
  });
}
