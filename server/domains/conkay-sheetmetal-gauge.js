// server/domains/conkay-sheetmetal-gauge.js
//
// ConKay sheet-metal gauge tables (domain "conkay_sheetmetal").
//   gauge-tables   {}                                   → built-in tables (none) and the pilot load order
//   my-tables      { material? }                        → your saved charts, and which pilot materials still need one
//   save-table     { table }                            → validate the shop's chart, save it as a private DTU
//   gauge          { table | tableId, gauge | thickness } → thickness, weight per area, minimum radius, source
//   check-radius   { table | tableId, gauge, insideRadius, alloy?, temper? } → at / below the table minimum, or unknown;
//                  for an aluminum chart with alloy + temper, the FAA reference rows follow, labelled reference
//   reference-bend-radius { alloy, temper, thicknessIn } → FAA aluminum reference rows (never a shop value)
// A saved table is a private DTU: only its owner can read it back by id.

import { referenceSummary, referenceBendRadius, referenceRadiusCheck } from "../lib/conkay/sheetmetal/reference.js";
import { BUILT_IN_TABLES, BUILT_IN_STATUS, PILOT_MATERIALS, materialKey, validateTable, lookupGauge, checkBendRadius, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";

const DOMAIN = "conkay_sheetmetal";
const TABLE_TAG = "conkay-sheetmetal-table";

/**
 * How these actions call another macro as the caller: the lens ctx's macro.run, or, where the
 * ctx has none (the MCP execution bridge, chat's run_lens_action), ctx.runMacro with this ctx,
 * so the call still runs as ctx.actor. Null when neither is there.
 */
export function macroRunner(ctx) {
  if (typeof ctx?.macro?.run === "function") return (d, n, i) => ctx.macro.run(d, n, i);
  if (typeof ctx?.runMacro === "function") return (d, n, i) => ctx.runMacro(d, n, i, ctx);
  return null;
}

const refuse = (e) => (e instanceof GaugeInputError ? { ok: false, error: e.code, message: e.message } : { ok: false, error: "sheetmetal_failed", message: String(e?.message || e) });

/** The table from params: inline, or a saved one the caller may read. */
async function tableFrom(ctx, params) {
  if (params.table) return params.table;
  const id = String(params.tableId || "");
  if (!id) throw new GaugeInputError("table_required", "give a table, or the tableId of one you saved with save-table");
  const run = macroRunner(ctx);
  if (!run) throw new GaugeInputError("table_store_unavailable", "saved tables cannot be read here; pass the table inline");
  const got = await run("dtu", "get", { id });
  const dtu = got?.dtu || got?.result?.dtu;
  const table = dtu?.meta?.conkaySheetmetalTable;
  if (!got?.ok || !table) throw new GaugeInputError("table_not_found", `no saved gauge table ${id} that you can read`);
  return table;
}

/**
 * The caller's own saved charts (dtu.list mine:true), newest first, optionally for one material;
 * each with its validated table (the duct takeoff reads the newest galvanized one).
 */
export async function listMyTables(ctx, material) {
  const out = await macroRunner(ctx)("dtu", "list", { tags: TABLE_TAG, mine: true, limit: 200 });
  const rows = out?.dtus || out?.result?.dtus || [];
  const want = material ? materialKey(material) || String(material).toLowerCase() : null;
  return (Array.isArray(rows) ? rows : [])
    .filter((d) => d?.meta?.conkaySheetmetalTable)
    .map((d) => {
      const t = d.meta.conkaySheetmetalTable;
      return { tableId: d.id, name: t.name, material: t.material, materialKey: t.materialKey ?? materialKey(t.material), source: t.source, gauges: t.rows.map((r) => r.gauge), createdAt: d.createdAt ?? null, table: t };
    })
    .filter((t) => !want || t.materialKey === want || String(t.material).toLowerCase().includes(want))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

export default function registerConkaySheetmetalGaugeActions(registerLensAction) {
  registerLensAction(DOMAIN, "gauge-tables", () => ({ ok: true, result: { builtIn: BUILT_IN_TABLES, status: BUILT_IN_STATUS, loadOrder: PILOT_MATERIALS, reference: referenceSummary() } }));

  registerLensAction(DOMAIN, "reference-bend-radius", (_ctx, _artifact, params = {}) => {
    const r = referenceBendRadius({ alloy: params.alloy, temper: params.temper, thicknessIn: params.thicknessIn });
    if (!r.available) return { ok: false, error: "reference_unavailable", message: r.reason };
    if (r.error) return { ok: false, error: "reference_lookup_input", message: r.error };
    return { ok: true, result: r };
  });

  registerLensAction(DOMAIN, "my-tables", async (ctx, _artifact, params = {}) => {
    if (!macroRunner(ctx)) return { ok: false, error: "table_store_unavailable", message: "saved tables cannot be listed here" };
    const tables = (await listMyTables(ctx, params.material)).map(({ table: _t, ...summary }) => summary);
    const missing = PILOT_MATERIALS.filter((m) => !tables.some((t) => t.materialKey === m.key)).map((m) => ({ ...m }));
    return { ok: true, result: { tables, missing, loadOrder: PILOT_MATERIALS } };
  });

  registerLensAction(DOMAIN, "save-table", async (ctx, _artifact, params = {}) => {
    let table;
    try { table = validateTable(params.table); } catch (e) { return refuse(e); }
    const run = macroRunner(ctx);
    if (!run) return { ok: false, error: "table_store_unavailable", message: "tables cannot be saved here" };
    const res = await run("dtu", "create", {
      title: `Gauge table: ${table.name}`,
      creti: `${table.name}\nMaterial: ${table.material}\nSource: ${table.source.citation}\nGauges: ${table.rows.map((r) => `${r.gauge}=${r.thickness} ${table.units.thickness}`).join(", ")}`,
      tags: ["conkay", "sheet-metal", TABLE_TAG],
      // "user": the shop entered this chart. dtu.create's title dedupe applies
      // only to system-generated sources and is global, so any other source
      // would refuse a second shop's chart (or a revision) with the same name.
      source: "user",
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
    try {
      const table = await tableFrom(ctx, params);
      const r = checkBendRadius({ table, gauge: params.gauge, insideRadius: params.insideRadius });
      // The shop chart's verdict stands. For an aluminum chart, the FAA reference rows come after it, labelled reference.
      if (materialKey(r.table.material) !== "aluminum" || !params.alloy || !params.temper) return { ok: true, result: r };
      const toIn = r.units.thickness === "mm" ? 1 / 25.4 : 1;
      const ref = referenceBendRadius({ alloy: params.alloy, temper: params.temper, thicknessIn: r.results.thickness * toIn });
      const reference = ref.available && !ref.error ? { ...ref, checks: referenceRadiusCheck(params.insideRadius * toIn, ref) } : ref;
      return { ok: true, result: { ...r, reference } };
    } catch (e) { return refuse(e); }
  });
}
