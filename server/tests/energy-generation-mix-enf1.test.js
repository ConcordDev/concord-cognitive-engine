// EN-F1 (Pair 3 Draw 6, Review 5, 2026-12-03) — the generation mix
// was degenerate: "Load mix" for region US returned a single row,
// "Other: 100.0%". The handler read `fueltypeDescription`/`fueltype`
// off the EIA v2 rows, but the real rows carry `fueltypeid` and
// `fuelTypeDescription` — every row fell into the "Other" bucket.
// The real response also mixes rollups with leaves (ALL is the
// total, FOS/REN are subtotals, BIT/SUB are coal ranks inside COW),
// so the mix is now the partition set shared against EIA's own ALL
// total. This fixture is the REAL response shape, aggregates and
// subcategories included; on the pre-cure handler it collapses to
// the single "Other: 100%" row.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEnergyActions from "../domains/energy.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
async function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`energy.${name}`);
  if (!fn) throw new Error(`energy.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerEnergyActions(register); });
beforeEach(() => {
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
  delete process.env.EIA_API_KEY;
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

function eiaOk(rows) {
  return async () => ({ ok: true, json: async () => ({ response: { data: rows } }) });
}

// Latest period 2026-04, US — partition sums exactly to the ALL row.
const REAL_ROWS = [
  { period: "2026-04", fueltypeid: "ALL", fuelTypeDescription: "all fuels", generation: "400000" },
  { period: "2026-04", fueltypeid: "FOS", fuelTypeDescription: "fossil fuels", generation: "230000" },
  { period: "2026-04", fueltypeid: "REN", fuelTypeDescription: "renewables", generation: "100000" },
  { period: "2026-04", fueltypeid: "COW", fuelTypeDescription: "coal", generation: "60000" },
  { period: "2026-04", fueltypeid: "BIT", fuelTypeDescription: "bituminous coal", generation: "35000" },
  { period: "2026-04", fueltypeid: "SUB", fuelTypeDescription: "subbituminous coal", generation: "20000" },
  { period: "2026-04", fueltypeid: "NG", fuelTypeDescription: "natural gas", generation: "150000" },
  { period: "2026-04", fueltypeid: "NUC", fuelTypeDescription: "nuclear", generation: "70000" },
  { period: "2026-04", fueltypeid: "HYC", fuelTypeDescription: "conventional hydroelectric", generation: "20000" },
  { period: "2026-04", fueltypeid: "HPS", fuelTypeDescription: "hydroelectric pumped storage", generation: "-2000" },
  { period: "2026-04", fueltypeid: "WND", fuelTypeDescription: "wind", generation: "40000" },
  { period: "2026-04", fueltypeid: "SUN", fuelTypeDescription: "solar", generation: "40000" },
  { period: "2026-04", fueltypeid: "GEO", fuelTypeDescription: "geothermal", generation: "5000" },
  { period: "2026-04", fueltypeid: "BIO", fuelTypeDescription: "biomass", generation: "10000" },
  { period: "2026-04", fueltypeid: "PEL", fuelTypeDescription: "petroleum liquids", generation: "3000" },
  { period: "2026-04", fueltypeid: "PC", fuelTypeDescription: "petroleum coke", generation: "1000" },
  { period: "2026-04", fueltypeid: "ORW", fuelTypeDescription: "other renewables", generation: "500" },
  { period: "2026-04", fueltypeid: "OTH", fuelTypeDescription: "other", generation: "500" },
  // Older period — filtered out.
  { period: "2026-03", fueltypeid: "NG", fuelTypeDescription: "natural gas", generation: "140000" },
];

describe("EN-F1 — the generation mix breaks down by fuel", () => {
  it("real-shaped rows: partition mix against the ALL total, no lumped Other", async () => {
    process.env.EIA_API_KEY = "test-key";
    globalThis.fetch = eiaOk(REAL_ROWS);
    const r = await call("eia-generation-mix", ctxA, { region: "US" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.latestPeriod, "2026-04");
    assert.equal(r.result.totalMWh, 400000);
    assert.ok(r.result.mix.length >= 10, `mix had ${r.result.mix.length} rows`);
    assert.equal(r.result.mix[0].fuel, "Natural gas");
    assert.equal(r.result.mix[0].sharePct, 37.5);
    const fuels = r.result.mix.map((m) => m.fuel);
    for (const absent of ["All fuels", "Fossil fuels", "Renewables", "Bituminous coal", "Subbituminous coal", "Hydroelectric pumped storage"]) {
      assert.ok(!fuels.includes(absent), `${absent} must not appear as a mix row`);
    }
    const coal = r.result.mix.find((m) => m.fuel === "Coal");
    assert.equal(coal.sharePct, 15);
    const shareSum = r.result.mix.reduce((s, m) => s + m.sharePct, 0);
    assert.ok(Math.abs(shareSum - 100) < 1, `shares summed to ${shareSum}`);
    // Renewables: solar 10 + wind 10 + hydro 5 + geothermal 1.3 + biomass 2.5 + other renewables 0.1
    assert.ok(r.result.renewableSharePct > 28 && r.result.renewableSharePct < 30, `renewableSharePct ${r.result.renewableSharePct}`);
  });

  it("without an ALL row the total falls back to the partition sum", async () => {
    process.env.EIA_API_KEY = "test-key";
    globalThis.fetch = eiaOk([
      { period: "2026-04", fueltypeid: "NG", fuelTypeDescription: "natural gas", generation: "300" },
      { period: "2026-04", fueltypeid: "COW", fuelTypeDescription: "coal", generation: "100" },
    ]);
    const r = await call("eia-generation-mix", ctxA, { region: "WY" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.totalMWh, 400);
    assert.equal(r.result.mix[0].sharePct, 75);
    assert.equal(r.result.mix[1].sharePct, 25);
  });
});
