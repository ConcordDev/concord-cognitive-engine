// Carbon (The Ice Core) honesty pins — 2026-12-23 redesign.
// Each pin encodes a product-sheet blocker that the old GHG desk /
// forestry credit registry violated:
//  1. Credits are reported separately and NEVER subtracted from gross.
//  2. Concord never issues credits, never verifies them, and never
//     generates a registry serial — serials are user-typed only.
//  3. Self-verification is "self-reviewed", never "verified".
//  4. ONE carbon store: environment.emissions-log reads the same GHG
//     activities bucket the desk writes.
//  5. eGRID factors match the cited edition (NYUP ≠ whole New York).
//  6. *-purchase actions are record-only (no buying, no money moves).
//  7. Targets / YoY compare like-for-like periods, periods stated.
//  8. Date validation on activity + credit dates.
//  9. Corrections keep the original (drill mark); delete voids, never
//     makes a record vanish.

import { describe, it, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import registerEnvironmentActions from "../domains/environment.js";
import registerForestryActions from "../domains/forestry.js";
// A fixed day, so dates earlier "this year" or "this month" are always in the past.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-20T12:00:00Z") });


const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(domain, name, ctx, input = {}) {
  const fn = ACTIONS.get(`${domain}.${name}`);
  if (!fn) throw new Error(`${domain}.${name} not registered`);
  const artifact = { id: null, domain, type: "domain_action", data: input, meta: {} };
  return fn(ctx, artifact, input);
}
const env = (name, ctx, input) => call("environment", name, ctx, input);
const fr = (name, ctx, input) => call("forestry", name, ctx, input);
const ctx = { actor: { userId: "carbon_user" }, userId: "carbon_user" };
const YEAR = new Date().getFullYear();
const today = new Date().toISOString().slice(0, 10);

before(() => { registerEnvironmentActions(register); registerForestryActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});

function logDiesel(amount = 100, date = `${YEAR}-01-15`, extra = {}) {
  const r = env("activities-log", ctx, { factorKey: "diesel_gallon", amount, date, ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.activity;
}

describe("carbon honesty — credits never subtracted (blocker 2)", () => {
  it("dashboard + inventory report gross only, no net field, retirements filtered to the year", () => {
    logDiesel(100); // 100 gal × 10.243 kg = 1.02 t
    const off = env("offsets-purchase", ctx, { tonnes: 5, project: "TEST forest", serialNumber: "TEST-SERIAL-1", vintage: String(YEAR - 1) });
    assert.equal(off.ok, true, JSON.stringify(off));
    const retire = env("offsets-retire", ctx, { id: off.result.offset.id, retireDate: `${YEAR}-02-01` });
    assert.equal(retire.ok, true, JSON.stringify(retire));
    // A retirement dated last year must not count toward this year.
    const off2 = env("offsets-purchase", ctx, { tonnes: 7, project: "TEST old", serialNumber: "TEST-SERIAL-2", vintage: String(YEAR - 2) });
    env("offsets-retire", ctx, { id: off2.result.offset.id, retireDate: `${YEAR - 1}-06-01` });

    const dash = env("dashboard-summary", ctx, {}).result;
    assert.equal(dash.ytdTotalCo2eTonnes, 1.02);
    assert.equal("netEmissionsTonnes" in dash, false, "net must not exist");
    assert.equal(dash.creditsRetiredThisYearTonnes, 5);
    assert.match(dash.creditsNote, /never subtracted/i);

    const rep = env("inventory-report", ctx, { year: String(YEAR) }).result.report;
    assert.equal(rep.summary.grossEmissionsTonnes, 1.02);
    assert.equal("netEmissionsTonnes" in rep.summary, false);
    assert.equal(rep.summary.retiredOffsetsTonnes, 5, "only retirements in the reporting year");
    assert.match(rep.summary.creditsNote, /never subtracted/i);
  });
});

describe("carbon honesty — no self-issued / self-verified credits (blocker 1)", () => {
  it("forestry issue + verify paths refuse; record requires a user-typed serial and keeps it verbatim", () => {
    const issue = fr("carbon-credit-issue", ctx, { projectName: "TEST woods", tonsCO2: 10, vintageYear: YEAR - 1 });
    assert.equal(issue.ok, false);
    assert.match(issue.error, /does not issue/i);

    const noSerial = fr("carbon-credit-record", ctx, { projectName: "TEST woods", tonsCO2: 10, vintageYear: YEAR - 1, registry: "Verra" });
    assert.equal(noSerial.ok, false);
    assert.match(noSerial.error, /serial/i);

    const rec = fr("carbon-credit-record", ctx, {
      projectName: "TEST woods", tonsCO2: 10, vintageYear: YEAR - 1, registry: "Verra",
      serialNumber: "TEST-USER-TYPED-123",
    });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.equal(rec.result.credit.serialNumber, "TEST-USER-TYPED-123");
    assert.equal(rec.result.credit.status, "recorded");
    assert.equal(rec.result.credit.checkedByConcord, false);
    assert.match(rec.result.credit.provenance, /recorded by you, not checked/i);
    assert.equal(rec.result.credit.pricePerTon, null, "no invented default price");
    assert.equal(rec.result.credit.estimatedValue, null);

    const verify = fr("carbon-credit-verify", ctx, { id: rec.result.credit.id, verifier: "Me" });
    assert.equal(verify.ok, false);
    assert.match(verify.error, /cannot verify|does not verify/i);

    const selfReview = fr("carbon-credit-self-review", ctx, { id: rec.result.credit.id, note: "checked my registry email" });
    assert.equal(selfReview.ok, true, JSON.stringify(selfReview));
    assert.ok(selfReview.result.credit.selfReviewedAt);
    assert.equal(selfReview.result.credit.status, "recorded", "self-review never becomes verified");

    const list = fr("carbon-credit-list", ctx, {}).result;
    assert.equal("verifiedTons" in list, false);
    assert.equal(list.recordedTons, 10);
  });

  it("offsets/recs purchase actions are record-only with user-typed serials", () => {
    const off = env("offsets-purchase", ctx, { tonnes: 2, serialNumber: "TEST-OFF-9", vintage: String(YEAR - 1) });
    assert.equal(off.result.offset.status, "recorded");
    assert.equal(off.result.offset.serialNumber, "TEST-OFF-9");
    assert.equal(off.result.offset.checkedByConcord, false);
    assert.match(off.result.note, /record/i);
    assert.match(off.result.note, /no (purchase|money|buying)/i);

    const rec = env("recs-purchase", ctx, { mwh: 3, certificateNumber: "TEST-REC-9", vintage: String(YEAR - 1) });
    assert.equal(rec.result.rec.status, "recorded");
    assert.equal(rec.result.rec.checkedByConcord, false);
    assert.match(rec.result.note, /record/i);
  });
});

describe("carbon honesty — self-review, never verified (blocker 3)", () => {
  it("legacy 'verified' input lands as self_reviewed; rollups carry no verified count", () => {
    const a = logDiesel(10);
    assert.equal(a.reviewStatus, "not_reviewed");
    const v = env("activity-set-verification", ctx, { id: a.id, status: "verified", verifier: "Me" });
    assert.equal(v.ok, true, JSON.stringify(v));
    assert.equal(v.result.activity.reviewStatus, "self_reviewed");
    assert.notEqual(v.result.activity.verificationStatus, "verified");

    const trail = env("audit-trail", ctx, {}).result;
    assert.equal(trail.statusRollup.self_reviewed, 1);
    assert.equal("verified" in trail.statusRollup, false);

    const bd = env("footprint-breakdown", ctx, { year: String(YEAR) }).result;
    assert.equal("verifiedTonnes" in bd, false);
    assert.ok(bd.selfReviewedTonnes > 0);
  });
});

describe("carbon honesty — one store (blocker 4)", () => {
  it("desk write → emissions-log read agree on the same bucket", () => {
    const a = logDiesel(50);
    const log = env("emissions-log", ctx, {});
    assert.equal(log.ok, true, JSON.stringify(log));
    assert.equal(log.result.total, 1);
    assert.equal(log.result.entries[0].id, a.id);
    assert.equal(a.co2eTonnes, 0.51215); // 50 gal × 10.243 kg
    assert.equal(log.result.grossTonnes, 0.51, "totals are rounded, rows are not");
    assert.match(log.result.source, /same/i);
  });
});

describe("carbon honesty — eGRID factors match the cited edition (blocker 5)", () => {
  it("NYUP is 0.11012 kg/kWh and labelled Upstate NY, not all of New York; CAMX/ERCT/US corrected", () => {
    const list = env("emission-factors-list", ctx, {}).result.factors;
    const by = Object.fromEntries(list.map((f) => [f.key, f]));
    // eGRID2023 total output, kg CO2e/MWh ÷ 1000: NYUP 110.12, CAMX 195.04,
    // ERCT 334.14. US average 770.9 lb/MWh × 0.453592 = 349.67.
    assert.equal(by.electricity_kwh_new_york.co2e, 0.11012);
    assert.match(by.electricity_kwh_new_york.label, /NYUP/);
    assert.match(by.electricity_kwh_new_york.label, /upstate/i);
    assert.equal(by.electricity_kwh_california.co2e, 0.19504);
    assert.equal(by.electricity_kwh_texas.co2e, 0.33414);
    assert.equal(by.electricity_kwh_us_avg.co2e, 0.34967);
    for (const f of list) {
      assert.ok(f.label, `${f.key} needs a human label`);
      assert.ok(f.source, `${f.key} needs a source`);
      assert.ok(f.edition, `${f.key} needs an edition`);
    }
  });
});

describe("carbon honesty — like-for-like periods (blocker 7)", () => {
  it("dashboard YoY compares YTD vs the same dates last year and states both periods", () => {
    logDiesel(100, `${YEAR}-01-10`);
    logDiesel(100, `${YEAR - 1}-01-10`);
    // A late-December row last year falls after today's date in that
    // year (unless today is Dec 31) and must be excluded.
    if (today.slice(5) !== "12-31") logDiesel(900, `${YEAR - 1}-12-31`);
    const dash = env("dashboard-summary", ctx, {}).result;
    assert.equal(dash.yoyPct, 0, "same-period totals are equal");
    assert.match(dash.yoyPeriod.current, new RegExp(String(YEAR)));
    assert.match(dash.yoyPeriod.prior, new RegExp(String(YEAR - 1)));
    assert.equal(dash.yoyPeriod.likeForLike, true);
  });

  it("targets-progress states periods and refuses a fake on-track verdict without like-for-like data", () => {
    logDiesel(100, `${YEAR}-01-10`);
    const t = env("targets-create", ctx, { name: "TEST target", baseYear: YEAR - 2, targetYear: YEAR + 5, baseCo2eTonnes: 100, reductionPct: 50, scopes: [1] });
    const p = env("targets-progress", ctx, { id: t.result.target.id }).result;
    assert.ok(p.comparison, "comparison block required");
    assert.match(p.comparison.currentPeriod, new RegExp(String(YEAR)));
    assert.equal(p.comparison.likeForLike, false, "no base-year activity data → not like-for-like");
    assert.equal(p.onTrack, null, "no verdict without like-for-like data");
  });
});

describe("carbon honesty — date validation (blocker 9)", () => {
  it("rejects invalid and future activity dates, bad credit dates, bad import rows", () => {
    assert.equal(env("activities-log", ctx, { factorKey: "diesel_gallon", amount: 1, date: "2026-13-40" }).ok, false);
    assert.equal(env("activities-log", ctx, { factorKey: "diesel_gallon", amount: 1, date: "2999-01-01" }).ok, false);
    assert.equal(env("activities-log", ctx, { factorKey: "diesel_gallon", amount: 1, date: "not-a-date" }).ok, false);
    assert.equal(env("activities-log", ctx, { factorKey: "diesel_gallon", amount: 1, date: today }).ok, true);

    assert.equal(env("offsets-purchase", ctx, { tonnes: 1, vintage: "2999" }).ok, false);
    assert.equal(env("offsets-purchase", ctx, { tonnes: 1, vintage: String(YEAR), purchaseDate: "2999-01-01" }).ok, false);
    assert.equal(fr("carbon-credit-record", ctx, { projectName: "T", tonsCO2: 1, vintageYear: YEAR + 5, serialNumber: "S1" }).ok, false);

    const imp = env("activities-import", ctx, { rows: [
      { factorKey: "diesel_gallon", amount: 1, date: "2999-01-01" },
      { factorKey: "diesel_gallon", amount: 1, date: `${YEAR}-01-05` },
    ] });
    assert.equal(imp.result.importedCount, 1);
    assert.equal(imp.result.errorCount, 1);
  });
});

describe("carbon honesty — corrections keep the original; delete voids", () => {
  it("correction supersedes: original kept + marked, totals count the correction only, audit shows it", () => {
    const orig = logDiesel(100, `${YEAR}-01-15`); // 1.02 t
    const fix = env("activities-correct", ctx, { id: orig.id, amount: 40, reason: "TEST misread meter" });
    assert.equal(fix.ok, true, JSON.stringify(fix));
    assert.equal(fix.result.activity.supersedesId, orig.id);
    assert.equal(fix.result.original.status, "corrected");
    assert.equal(fix.result.original.correctedById, fix.result.activity.id);

    const list = env("activities-list", ctx, {}).result.activities;
    assert.equal(list.length, 2, "original never vanishes");
    const dash = env("dashboard-summary", ctx, {}).result;
    assert.equal(dash.ytdTotalCo2eTonnes, 0.41, "40 gal × 10.243 kg = 0.41 t, original excluded");

    const trail = env("audit-trail", ctx, {}).result;
    assert.ok(trail.events.some((e) => e.action === "corrected" && e.activityId === orig.id));
    assert.ok(trail.events.some((e) => e.action === "correction_logged"));

    // Correcting an already-corrected record is refused (correct the live one).
    assert.equal(env("activities-correct", ctx, { id: orig.id, amount: 1 }).ok, false);
  });

  it("delete voids the record — kept in list + audit, excluded from totals", () => {
    const a = logDiesel(100);
    const del = env("activities-delete", ctx, { id: a.id, reason: "TEST entered twice" });
    assert.equal(del.ok, true);
    assert.equal(del.result.voided, true);
    const list = env("activities-list", ctx, {}).result.activities;
    assert.equal(list.length, 1);
    assert.equal(list[0].status, "void");
    assert.equal(env("dashboard-summary", ctx, {}).result.ytdTotalCo2eTonnes, 0);
  });
});
