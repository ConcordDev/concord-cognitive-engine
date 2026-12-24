// Carbon (The Ice Core): the tools around the inventory. ZIP to grid, your own
// factors, bills that cross New Year, both Scope 2 totals, imports that can't
// double, factor updates, saved reports, and the links to Finance and Calendar.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEnvironment from "../domains/environment.js";
import registerFinance from "../domains/finance.js";
import registerCalendar from "../domains/calendar.js";

const ACTIONS = new Map();
const register = (domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn);
const as = (id) => ({ actor: { userId: id }, userId: id });
const me = as("carbon_tools"), other = as("someone_else");
const run = (action, input = {}, ctx = me) => ACTIONS.get(action)(ctx, { data: input }, input);
const env = (name, input, ctx) => run(`environment.${name}`, input, ctx);
const good = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const YEAR = new Date().getFullYear(), LAST = YEAR - 1;
let saves = 0, before_;

before(() => { registerEnvironment(register); registerFinance(register); registerCalendar(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves++; };
  globalThis.__concordLensActions = ACTIONS;
  before_ = saves;
});
const saved = () => saves > before_;

describe("which grid serves a ZIP code", () => {
  it("reads EPA's own table", () => {
    const codes = (zip) => good(env("grid-by-zip", { zip })).grids.map((g) => g.grid);
    assert.deepEqual(codes("94103"), ["CAMX"]);
    assert.deepEqual(codes("78701"), ["ERCT"]);
    assert.ok(codes("10001").includes("NYCW"));
    assert.ok(codes("60601").includes("RFCW"));
  });
  it("gives a factor that can be logged, and asks when a ZIP sits on a border", () => {
    const { grids } = good(env("grid-by-zip", { zip: "94103-1234" }));
    const { activity } = good(env("activities-log", { factorKey: grids[0].key, amount: 1000, date: `${LAST}-03-01` }));
    assert.equal(activity.co2eTonnes, 0.19504);
    for (const zip of ["10940", "79901", "14201"]) {
      const r = good(env("grid-by-zip", { zip }));
      assert.equal(r.needsChoice, r.grids.length > 1);
    }
  });
  it("says so when the ZIP is wrong or not in the table", () => {
    assert.match(env("grid-by-zip", { zip: "9410" }).error, /five-digit/);
    assert.match(env("grid-by-zip", { zip: "99999" }).error, /no grid/);
  });
});

describe("your own factors", () => {
  const mine = { label: "Quebec grid", unit: "kWh", scope: 2, co2e: 0.0017, source: "Hydro-Québec 2024 disclosure" };
  it("need a source, belong to one person, and are always marked as theirs", () => {
    assert.match(env("custom-factors-add", { ...mine, source: "" }).error, /where the factor comes from/i);
    assert.match(env("custom-factors-add", { ...mine, co2e: -1 }).error, /more than 0/);
    const { factor } = good(env("custom-factors-add", mine));
    assert.ok(saved());
    const { activity } = good(env("activities-log", { factorKey: factor.key, amount: 10_000, date: `${LAST}-05-01` }));
    assert.equal(activity.co2eTonnes, 0.017);
    assert.equal(activity.factor.own, true);
    assert.equal(good(env("inventory-report", { year: String(LAST) })).report.ownFactorLines, 1);
    assert.equal(env("activities-log", { factorKey: factor.key, amount: 1, date: `${LAST}-05-01` }, other).ok, false);
  });
  it("can be removed without touching the records that used them", () => {
    const { factor } = good(env("custom-factors-add", mine));
    const { activity } = good(env("activities-log", { factorKey: factor.key, amount: 1000, date: `${LAST}-05-01` }));
    good(env("custom-factors-remove", { key: factor.key }));
    assert.equal(good(env("emission-factors-list")).factors.some((f) => f.key === factor.key), false);
    assert.equal(env("custom-factors-remove", { key: factor.key }).ok, false);
    assert.equal(good(env("activities-correct", { id: activity.id, amount: 2000 })).activity.co2eTonnes, 0.0034);
  });
});

describe("a bill period", () => {
  it("stays one record inside a year", () => {
    const r = good(env("activities-log", { factorKey: "natural_gas_therm", amount: 100, periodStart: `${LAST}-03-05`, periodEnd: `${LAST}-04-03` }));
    assert.equal(r.split, false);
    assert.equal(r.activity.date, `${LAST}-04-03`);
    assert.equal(r.activity.co2eTonnes, 0.53115);
  });
  it("is shared out by days when it crosses New Year", () => {
    // 17 to 31 December is 15 days and 1 to 15 January is 15: half each.
    const r = good(env("activities-log", { factorKey: "natural_gas_therm", amount: 100, periodStart: `${LAST - 1}-12-17`, periodEnd: `${LAST}-01-15` }));
    assert.equal(r.split, true);
    assert.deepEqual(r.activities.map((a) => [a.date, a.amount]), [[`${LAST - 1}-12-31`, 50], [`${LAST}-01-15`, 50]]);
  });
  it("must be real, in order, and over", () => {
    const log = (periodStart, periodEnd) => env("activities-log", { factorKey: "natural_gas_therm", amount: 1, periodStart, periodEnd });
    assert.equal(log(`${LAST}-02-30`, `${LAST}-03-03`).ok, false);
    assert.match(log(`${LAST}-04-01`, `${LAST}-03-01`).error, /before it starts/);
    assert.equal(log(`${YEAR}-01-01`, `${YEAR + 2}-01-31`).ok, false);
  });
});

describe("both Scope 2 totals", () => {
  const electricity = (amount) => good(env("activities-log", { factorKey: "electricity_kwh_us_avg", amount, date: `${LAST}-06-01` }));
  const certificates = (mwh) => {
    const { rec } = good(env("recs-purchase", { mwh, vintage: LAST }));
    good(env("recs-retire", { id: rec.id, retireDate: `${LAST}-12-31` }));
  };
  const summary = () => good(env("inventory-report", { year: String(LAST) })).report.summary;
  it("match without certificates", () => {
    electricity(100_000);
    assert.equal(summary().scope2.locationTonnes, 34.97);
    assert.equal(summary().scope2.marketTonnes, 34.97);
  });
  it("differ by the electricity the retired certificates cover, and gross never moves", () => {
    electricity(100_000);
    const gross = summary().grossEmissionsTonnes;
    good(env("recs-purchase", { mwh: 50, vintage: LAST })); // held, not retired: changes nothing
    certificates(40);
    const s = summary();
    assert.equal(s.scope2.marketTonnes, 20.98); // 60 of 100 MWh left × 0.34967
    assert.equal(s.scope2.locationTonnes, 34.97);
    assert.equal(s.grossEmissionsTonnes, gross);
  });
  it("never go below zero, never cover steam, and say what went unused", () => {
    electricity(10_000);
    good(env("activities-log", { factorKey: "steam_mmbtu", amount: 100, date: `${LAST}-06-01` }));
    certificates(25);
    const { scope2 } = summary();
    assert.equal(scope2.marketTonnes, 6.64); // the steam: 100 × 66.398 kg
    assert.equal(scope2.unusedRecMwh, 15);
    assert.match(scope2.note, /15 MWh/);
  });
});

describe("importing", () => {
  const rows = [{ factorKey: "diesel_gallon", amount: 20, date: `${LAST}-02-01` }, { factorKey: "diesel_gallon", amount: 20, date: `${LAST}-02-01` }];
  it("the same file twice adds nothing, though twins inside one file are kept", () => {
    assert.equal(good(env("activities-import", { rows })).importedCount, 2);
    const again = good(env("activities-import", { rows }));
    assert.equal(again.importedCount, 0);
    assert.ok(again.errors.every((e) => e.duplicate));
    assert.equal(good(env("activities-import", { rows, allowDuplicates: true })).importedCount, 2);
  });
  it("names a factor EPA has retired", () => {
    assert.match(good(env("activities-import", { rows: [{ factorKey: "steam_lb", amount: 1, date: `${LAST}-02-01` }] })).errors[0].error, /steam_lb'\. \S+/);
  });
});

describe("factors that have changed since a record was saved", () => {
  it("are listed, then updated as corrections that keep the old figure", () => {
    const { activity } = good(env("activities-log", { factorKey: "diesel_gallon", amount: 100, date: `${LAST}-02-01` }));
    assert.deepEqual(good(env("factor-updates")).rows, []);
    // As saved before the 2025 tables: 10.21 kg a gallon.
    const row = globalThis._concordSTATE.environmentLens.activities.get("carbon_tools")[0];
    Object.assign(row, { co2eTonnes: 1.021, factor: { ...row.factor, co2ePerUnit: 10.21 } });
    const due = good(env("factor-updates", { year: String(LAST) }));
    assert.deepEqual([due.rows.length, due.rows[0].nowTonnes], [1, 1.0243]);
    assert.equal(good(env("factor-updates-apply", { year: String(LAST) })).updated, 1);
    const list = good(env("activities-list")).activities;
    assert.equal(list.find((a) => a.id === activity.id).status, "corrected");
    assert.equal(list.find((a) => a.supersedesId === activity.id).co2eTonnes, 1.0243);
    assert.equal(env("factor-updates-apply").ok, false);
  });
});

describe("saved reports", () => {
  it("stay as they were when the inventory changes, and belong to one person", () => {
    assert.match(env("inventory-save", { year: String(LAST) }).error, /nothing logged/);
    good(env("activities-log", { factorKey: "diesel_gallon", amount: 100, date: `${LAST}-02-01` }));
    const { saved: kept } = good(env("inventory-save", { year: String(LAST), organization: "North Shop", note: "Sent to the bank" }));
    good(env("activities-log", { factorKey: "diesel_gallon", amount: 900, date: `${LAST}-02-02` }));
    assert.equal(good(env("inventory-saved", { id: kept.id })).saved.report.summary.grossEmissionsTonnes, 1.02);
    assert.equal(good(env("inventory-saved")).reports[0].organization, "North Shop");
    assert.equal(env("inventory-saved", { id: kept.id }, other).ok, false);
    assert.equal(env("inventory-saved-delete", { id: kept.id }, other).ok, false);
    good(env("inventory-saved-delete", { id: kept.id }));
    assert.deepEqual(good(env("inventory-saved")).reports, []);
  });
});

describe("bills from Finance and a monthly reminder", () => {
  it("lists each payment of an energy bill once, until it's logged", () => {
    good(run("finance.bills-add", { name: "City Electric", amount: 180, dueDay: 3 }));
    good(run("finance.bills-add", { name: "Rent", amount: 1800, dueDay: 1 }));
    assert.deepEqual(good(env("carbon-bills-to-log")).bills, [], "an unpaid bill has no date yet");
    for (const b of good(run("finance.bills-list")).bills) good(run("finance.bills-pay", { id: b.id }));
    const { bills } = good(env("carbon-bills-to-log"));
    assert.deepEqual(bills.map((b) => [b.name, b.usd, b.unit]), [["City Electric", 180, "kWh"]]);
    assert.deepEqual(good(env("carbon-bills-to-log", {}, other)).bills, []);
    const entry = { factorKey: bills[0].suggestedFactorKey, amount: 900, date: bills[0].date, sourceRef: bills[0].ref };
    good(env("activities-log", entry));
    assert.deepEqual(good(env("carbon-bills-to-log")).bills, []);
    assert.match(env("activities-log", entry).error, /already in your inventory/);
  });
  it("puts a repeating event in the person's own Calendar", () => {
    good(env("carbon-bill-reminder", { dayOfMonth: 5, what: "electric bill" }));
    const text = JSON.stringify([...(globalThis._concordSTATE.calendarLens?.events?.values?.() || [])]);
    assert.match(text, /Log electric bill in Carbon/);
    assert.match(text, /monthly/);
  });
  it("say so when Finance or Calendar isn't there", () => {
    globalThis.__concordLensActions = new Map();
    assert.deepEqual(good(env("carbon-bills-to-log")).bills, []);
    assert.equal(env("carbon-bill-reminder").ok, false);
  });
});
