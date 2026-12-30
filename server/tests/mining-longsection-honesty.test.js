// Mine Long Section honesty pins (approved look 2026-12-22 08:56 ET).
// Trace extends only on saved interval; estimate hatched never
// drilled; selection agrees; ruler monotonic; grades length-weighted
// over logged intervals only; gaps/overlaps named; metric units.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMiningActions from "../domains/mining.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`mining.${name} not registered`);
  return await fn(ctx, { id: null, domain: "mining", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerMiningActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "mine-a" }, userId: "mine-a" };
const B = { actor: { userId: "mine-b" }, userId: "mine-b" };

describe("mine long section honesty", () => {
  it("empty board: no invented site/person/hole, ruler monotonic, estimate absent", async () => {
    const b = (await call("section-board", A, {})).result;
    assert.equal(b.totalSites, 0); assert.equal(b.totalHoles, 0);
    assert.equal(b.selectedSite, null); assert.equal(b.selectedHole, null);
    assert.equal(b.estimate, null);
    assert.doesNotMatch(JSON.stringify(b), /Kennecott|Mercer|DH-15|All changes saved/i);
    const ticks = b.ruler.ticks;
    assert.ok(ticks.every((v, i) => i === 0 || v > ticks[i - 1]), "ruler strictly increasing");
    assert.match(b.note, /hatched.*not drilled|estimate.*never.*drilled/i);
    assert.match(b.note, /metres|metric/i);
  });

  it("saved intervals band the trace: length-weighted grade, gap named, selection agrees", async () => {
    const site = (await call("site-add", A, { name: "Ridge TEST", kind: "surface", commodity: "copper" })).result.site;
    const hole = (await call("drillhole-add", A, { name: "DH-01 TEST", siteId: site.id, collarX: 0, collarY: 0, collarZ: 100, azimuth: 90, dip: -60, totalDepth: 100 })).result.hole;
    const hole2 = (await call("drillhole-add", A, { name: "DH-02 TEST", siteId: site.id, collarX: 50, dip: -90, totalDepth: 80 })).result.hole;
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: 1.0, recovery: 95 });
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 20, to: 30, lithology: "fresh_ore", assayGrade: 3.0, recovery: 90 });
    const b = (await call("section-board", A, { siteId: site.id, holeId: hole2.id })).result;
    assert.equal(b.selectedSite.id, site.id);
    assert.equal(b.selectedHole.id, hole2.id, "panel selection must agree with requested hole");
    const h1 = b.holes.find((h) => h.id === hole.id);
    assert.equal(h1.loggedDepth, 30);
    assert.equal(h1.weightedGrade, 2.0, "(10m*1 + 10m*3)/20m logged");
    assert.match(h1.gradeBasis, /length-weighted.*logged/i);
    assert.ok(h1.warnings.some((w) => /gap.*10.*20/i.test(w)), JSON.stringify(h1.warnings));
    assert.ok(h1.warnings.some((w) => /unlogged.*70/i.test(w)));
    assert.ok(b.estimate && b.estimate.hatched === true);
    assert.match(b.estimate.label, /hatched.*not drilled/i);
    assert.equal((await call("section-board", B, {})).result.totalSites, 0);
  });

  it("overlap and beyond-total-depth intervals are named, never silently drawn", async () => {
    const site = (await call("site-add", A, { name: "Overlap TEST" })).result.site;
    const hole = (await call("drillhole-add", A, { name: "DH-X TEST", siteId: site.id, totalDepth: 50 })).result.hole;
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 30, lithology: "vein", assayGrade: 2 });
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 20, to: 60, lithology: "vein", assayGrade: 2 });
    const b = (await call("section-board", A, { siteId: site.id })).result;
    const h = b.holes[0];
    assert.ok(h.warnings.some((w) => /overlap/i.test(w)), JSON.stringify(h.warnings));
    assert.ok(h.warnings.some((w) => /beyond.*total depth|past.*50/i.test(w)));
  });

  it("safety/permits/production counts reconcile from records", async () => {
    const site = (await call("site-add", A, { name: "Safe TEST", productionTonnes: 1200 })).result.site;
    await call("incident-log", A, { siteId: site.id, severity: "serious", description: "Fall TEST", date: "2026-12-20" });
    await call("incident-log", A, { siteId: site.id, severity: "near_miss", description: "Near TEST", date: "2026-12-21" });
    await call("compliance-log", A, { siteId: site.id, category: "water_discharge_permit", status: "violation", permitNumber: "P-1 TEST", expiryDate: "2020-01-01" });
    await call("compliance-log", A, { siteId: site.id, category: "air_quality_permit", status: "compliant", expiryDate: "2099-01-01" });
    await call("reclamation-update", A, { siteId: site.id, phase: "in_progress", acresDisturbed: 40, acresReclaimed: 10, bondStatus: "posted", bondAmount: 5000 });
    await call("production-schedule", A, { name: "Shift plan TEST", siteId: site.id, targetTonnage: 10000, truckCount: 4, truckCapacityTonnes: 50, haulCycleMinutes: 20, shiftHours: 12, shiftsPerDay: 2, efficiency: 0.8, days: 30, save: true });
    await call("equipment-add", A, { name: "Truck 1 TEST", kind: "haul_truck", siteId: site.id, status: "operating", engineHours: 600, scheduledHours: 800, nextServiceHours: 500 });
    const b = (await call("section-board", A, { siteId: site.id })).result;
    assert.equal(b.safety.incidentCount, 2);
    assert.equal(b.safety.seriousCount, 1);
    assert.equal(b.safety.violationCount, 1);
    assert.equal(b.safety.overdueCount, 1);
    assert.equal(b.selectedSite.reclamationPercent, 25);
    assert.equal(b.production.recordedTonnes, 1200);
    assert.match(b.production.recordedBasis, /operator-recorded|recorded.*site/i);
    assert.equal(b.production.schedules.length, 1);
    assert.equal(b.production.equipment.length, 1);
    assert.equal(b.production.equipment[0].serviceDue, true);
  });

  it("export/import dedupes sites holes schedules equipment; calendar dedupes", async () => {
    const site = (await call("site-add", A, { name: "Export TEST", commodity: "gold" })).result.site;
    const hole = (await call("drillhole-add", A, { name: "DH-E TEST", siteId: site.id, totalDepth: 60 })).result.hole;
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: 1.5 });
    await call("production-schedule", A, { name: "Plan TEST", siteId: site.id, targetTonnage: 5000, save: true });
    await call("equipment-add", A, { name: "Rig TEST", kind: "drill_rig", siteId: site.id });
    const ex = await call("section-export", A, {});
    assert.equal(JSON.parse(ex.result.content).kind, "concord-longsection-export");
    const imp1 = await call("section-import", B, { content: ex.result.content });
    assert.equal(imp1.result.deduped, false);
    assert.equal(imp1.result.board.totalSites, 1);
    assert.equal(imp1.result.board.totalHoles, 1);
    assert.equal(imp1.result.board.holes[0].siteId, imp1.result.board.selectedSite.id);
    const imp2 = await call("section-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal(imp2.result.board.totalSites, 1);
    assert.equal(imp2.result.board.totalHoles, 1);
    assert.equal((await call("section-import", B, { content: "{no" })).ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; return { ok: true, result: { event: { id: "ev1", description: p.description } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", description: "mining-section" }], total: 1 } })],
    ]);
    assert.equal((await call("section-calendar", A, { siteId: site.id, date: "2026-02-30" })).ok, false);
    const r1 = await call("section-calendar", A, { siteId: site.id, date: "2026-12-28" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const r2 = await call("section-calendar", A, { siteId: site.id, date: "2026-12-28" });
    assert.equal(r2.result.deduped, true); assert.equal(created, 1);
  });
});

// ── Standing hardening pins (lens 18 builder pass) ──────────────────
describe("mine standing hardening", () => {
  it("strict/atomic: coercion and bogus enums refused whole, updates atomic", async () => {
    assert.equal((await call("site-add", A, { name: { x: 1 } })).ok, false);
    assert.equal((await call("site-add", A, { name: "S TEST", kind: "weird" })).ok, false);
    assert.equal((await call("site-add", A, { name: "S TEST", productionTonnes: "1200" })).ok, false);
    assert.equal((await call("site-add", A, { name: "S TEST", productionTonnes: true })).ok, false);
    const site = (await call("site-add", A, { name: "Strict TEST", kind: "surface", commodity: "copper", productionTonnes: 10 })).result.site;
    const upd = await call("site-update", A, { id: site.id, name: "Renamed TEST", kind: "weird" });
    assert.equal(upd.ok, false);
    assert.equal((await call("site-list", A, {})).result.sites[0].name, "Strict TEST", "atomic: valid field not applied");
    assert.equal((await call("drillhole-add", A, { name: "DH-S TEST", siteId: site.id, azimuth: 400 })).ok, false);
    assert.equal((await call("drillhole-add", A, { name: "DH-S TEST", siteId: site.id, dip: true })).ok, false);
    assert.equal((await call("drillhole-add", A, { name: "DH-S TEST", siteId: "ghost" })).ok, false);
    const hole = (await call("drillhole-add", A, { name: "DH-S TEST", siteId: site.id, totalDepth: 50 })).result.hole;
    assert.equal((await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 10, lithology: "bogus", assayGrade: 1 })).ok, false);
    assert.equal((await call("drillhole-log-interval", A, { holeId: hole.id, from: "0", to: 10, lithology: "oxide", assayGrade: 1 })).ok, false);
    assert.equal((await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: -1 })).ok, false);
    assert.equal((await call("section-board", A, {})).result.holes[0].intervalCount, 0);
    assert.equal((await call("incident-log", A, { siteId: site.id, severity: "bogus", description: "x" })).ok, false);
    assert.equal((await call("compliance-log", A, { siteId: site.id, category: "bogus", status: "compliant" })).ok, false);
    assert.equal((await call("reclamation-update", A, { siteId: site.id, acresDisturbed: 10, acresReclaimed: 20 })).ok, false);
    assert.equal((await call("equipment-add", A, { name: "E TEST", kind: "bogus", siteId: site.id })).ok, false);
    assert.equal((await call("production-schedule", A, { name: "P TEST", siteId: "ghost", save: true })).ok, false);
    assert.equal((await call("production-schedule", A, { name: "P TEST", siteId: site.id, truckCount: 2.5, save: true })).ok, false);
  });

  it("identical creates dedupe; changed creates are distinct", async () => {
    const s1 = (await call("site-add", A, { name: "Dup TEST", kind: "quarry", commodity: "sand", productionTonnes: 5 })).result;
    const s2 = (await call("site-add", A, { name: "Dup TEST", kind: "quarry", commodity: "sand", productionTonnes: 5 })).result;
    assert.equal(s2.deduped, true); assert.equal(s2.site.id, s1.site.id);
    const hole = (await call("drillhole-add", A, { name: "DH-D TEST", siteId: s1.site.id, collarX: 1, dip: -60, totalDepth: 50 })).result;
    const hole2 = (await call("drillhole-add", A, { name: "DH-D TEST", siteId: s1.site.id, collarX: 1, dip: -60, totalDepth: 50 })).result;
    assert.equal(hole2.deduped, true);
    await call("drillhole-log-interval", A, { holeId: hole.hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: 1 });
    const iv2 = (await call("drillhole-log-interval", A, { holeId: hole.hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: 1 })).result;
    assert.equal(iv2.deduped, true);
    const eq = { name: "Truck TEST", kind: "haul_truck", siteId: s1.site.id, engineHours: 10 };
    await call("equipment-add", A, eq);
    assert.equal((await call("equipment-add", A, eq)).result.deduped, true);
    const sch = { name: "Plan TEST", siteId: s1.site.id, targetTonnage: 1000, save: true };
    await call("production-schedule", A, sch);
    assert.equal((await call("production-schedule", A, sch)).result.deduped, true);
    const inc = { siteId: s1.site.id, severity: "minor", description: "slip TEST", date: "2026-12-20" };
    await call("incident-log", A, inc);
    assert.equal((await call("incident-log", A, inc)).result.deduped, true);
    const comp = { siteId: s1.site.id, category: "other", status: "compliant", permitNumber: "P-D TEST" };
    await call("compliance-log", A, comp);
    assert.equal((await call("compliance-log", A, comp)).result.deduped, true);
    const b = (await call("section-board", A, {})).result;
    assert.equal(b.totalSites, 1); assert.equal(b.totalHoles, 1);
    assert.equal(b.holes[0].intervalCount, 1); assert.equal(b.production.equipment.length, 1);
    assert.equal(b.production.schedules.length, 1); assert.equal(b.safety.incidentCount, 1);
    assert.equal(b.safety.complianceCount, 1);
  });

  it("import strict whole-refuse + reconcile buckets; changed imports", async () => {
    const site = (await call("site-add", A, { name: "Imp TEST", commodity: "gold" })).result.site;
    const hole = (await call("drillhole-add", A, { name: "DH-I TEST", siteId: site.id, totalDepth: 60 })).result.hole;
    await call("drillhole-log-interval", A, { holeId: hole.id, from: 0, to: 10, lithology: "oxide", assayGrade: 1.5 });
    const content = (await call("section-export", A, {})).result.content;
    const ghost = JSON.parse(content); ghost.holes[0].siteId = "ghost-site";
    assert.equal((await call("section-import", B, { content: JSON.stringify(ghost) })).ok, false);
    const junk = JSON.parse(content); junk.sites[0].name = { x: 1 };
    assert.equal((await call("section-import", B, { content: JSON.stringify(junk) })).ok, false);
    const strGrade = JSON.parse(content); strGrade.holes[0].intervals[0].assayGrade = "1.5";
    assert.equal((await call("section-import", B, { content: JSON.stringify(strGrade) })).ok, false);
    const reserved = JSON.parse(content); reserved.sites[0].id = "__proto__";
    assert.equal((await call("section-import", B, { content: JSON.stringify(reserved) })).ok, false);
    assert.equal((await call("section-board", B, {})).result.totalSites, 0, "whole-refuse: nothing imported");
    const imp = (await call("section-import", B, { content })).result;
    assert.equal(imp.imported, 1); assert.equal(imp.holesImported, 1);
    assert.equal(imp.sitesDeduped, 0); assert.equal(imp.holesDeduped, 0);
    const again = (await call("section-import", B, { content })).result;
    assert.equal(again.deduped, true); assert.equal(again.sitesDeduped, 1); assert.equal(again.holesDeduped, 1);
    const changed = JSON.parse(content); changed.sites[0].id = "ms_changed1"; changed.sites[0].name = "Imp Changed TEST";
    changed.holes = []; changed.schedules = []; changed.equipment = [];
    const impChanged = (await call("section-import", B, { content: JSON.stringify(changed) })).result;
    assert.equal(impChanged.imported, 1);
    assert.equal((await call("section-board", B, {})).result.totalSites, 2);
  });

  it("calendar heal exactly-one, unverifiable not confirmed, concurrent one", async () => {
    const site = (await call("site-add", A, { name: "Cal TEST" })).result.site;
    let created = 0; let alive = true; let searchFails = false;
    const events = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; const ev = { id: `ev${created}`, title: p.title, description: p.description }; events.push(ev); return { ok: true, result: { event: ev } }; }],
      ["calendar.events-search", async () => {
        if (searchFails) return { ok: false, error: "search down" };
        const evs = alive ? events : [];
        return { ok: true, result: { events: evs, total: evs.length } };
      }],
    ]);
    const r1 = (await call("section-calendar", A, { siteId: site.id, date: "2026-12-29" })).result;
    assert.equal(r1.confirmed, true); assert.equal(created, 1);
    const r2 = (await call("section-calendar", A, { siteId: site.id, date: "2026-12-29" })).result;
    assert.equal(r2.deduped, true); assert.equal(created, 1);
    alive = false; // deleted in Calendar: heal exactly-one
    const r3 = (await call("section-calendar", A, { siteId: site.id, date: "2026-12-29" })).result;
    assert.equal(r3.confirmed, true); assert.equal(created, 2);
    alive = true;
    searchFails = true; // unverifiable: never confirmed, no duplicate
    const r4 = (await call("section-calendar", A, { siteId: site.id, date: "2026-12-29" })).result;
    assert.equal(r4.confirmed, false); assert.equal(created, 2);
    searchFails = false;
    const [c1, c2] = await Promise.all([
      call("section-calendar", A, { siteId: site.id, date: "2026-12-30" }),
      call("section-calendar", A, { siteId: site.id, date: "2026-12-30" }),
    ]);
    assert.equal(created, 3, "concurrent same-slot creates exactly one");
    assert.ok(c1.result.confirmed && c2.result.confirmed);
  });

  it("legacy junk reconciled on clone, named, stored byte-preserved; export skips it", async () => {
    const good = (await call("site-add", A, { name: "Good TEST" })).result.site;
    const junkSite = { id: "ms_junk", name: { x: 1 }, incidents: "nope", complianceRecords: [42] };
    const junkHole = { id: "dh_junk", name: "DH-JUNK", siteId: good.id, intervals: "nope", totalDepth: "x" };
    globalThis._concordSTATE.miningLens.sites.get("mine-a").push(junkSite);
    if (!(globalThis._concordSTATE.miningLens.holes instanceof Map)) globalThis._concordSTATE.miningLens.holes = new Map();
    globalThis._concordSTATE.miningLens.holes.set("mine-a", [junkHole]);
    const before = JSON.stringify(junkSite) + JSON.stringify(junkHole);
    const b = (await call("section-board", A, {})).result;
    assert.ok(Array.isArray(b.legacyIssues) && b.legacyIssues.length > 0, JSON.stringify(b.legacyIssues));
    assert.equal(b.selectedSite.name, "Good TEST");
    assert.equal(JSON.stringify(junkSite) + JSON.stringify(junkHole), before, "stored legacy byte-preserved");
    const ex = JSON.parse((await call("section-export", A, {})).result.content);
    assert.ok(!JSON.stringify(ex).includes("ms_junk") && !JSON.stringify(ex).includes("dh_junk"));
    assert.ok(ex.legacySkipped >= 2);
    const imp = await call("section-import", B, { content: JSON.stringify(ex) });
    assert.equal(imp.ok, true, "own export reimports");
  });

  it("site delete unassigns holes/equipment/schedules and clears receipts", async () => {
    const site = (await call("site-add", A, { name: "Del TEST" })).result.site;
    await call("drillhole-add", A, { name: "DH-DEL TEST", siteId: site.id });
    await call("equipment-add", A, { name: "Eq TEST", siteId: site.id });
    await call("production-schedule", A, { name: "Sch TEST", siteId: site.id, save: true });
    await call("site-delete", A, { id: site.id });
    const b = (await call("section-board", A, {})).result;
    assert.equal(b.totalSites, 0); assert.equal(b.unassignedHoles, 1);
    assert.equal(b.production.equipment.length, 0, "unassigned equipment not attributed to a site");
    assert.equal(b.production.schedules.length, 0, "unassigned schedules not attributed to a site");
    assert.equal(b.production.unassignedEquipment[0].siteId, null);
    assert.equal(b.production.unassignedSchedules[0].siteId, null);
  });
});

// ── AUDIT-18 send-back pins (fail on 17f6921ce) ────────────────────
describe("mine audit-18 fixes", () => {
  it("P2-1 changed nested import lands: incident/permit/reclamation/lat, schedule shift/efficiency, equipment fuel, compliance agency/notes", async () => {
    const site = (await call("site-add", A, { name: "Key TEST", commodity: "copper" })).result.site;
    await call("compliance-log", A, { siteId: site.id, category: "other", status: "compliant", permitNumber: "P-1", issuingAgency: "Agency One", notes: "first" });
    const comp2 = (await call("compliance-log", A, { siteId: site.id, category: "other", status: "compliant", permitNumber: "P-1", issuingAgency: "Agency Two", notes: "second" })).result;
    assert.equal(comp2.deduped, false, "changed agency/notes compliance is distinct, not deduped");
    await call("reclamation-update", A, { siteId: site.id, phase: "planning", acresDisturbed: 40, acresReclaimed: 10, bondStatus: "posted", bondAmount: 5000 });
    await call("production-schedule", A, { name: "Plan TEST", siteId: site.id, targetTonnage: 10000, truckCount: 4, truckCapacityTonnes: 50, haulCycleMinutes: 20, shiftHours: 12, shiftsPerDay: 2, efficiency: 0.8, days: 30, save: true });
    await call("equipment-add", A, { name: "Truck TEST", siteId: site.id, fuelLitres: 100 });
    const content = (await call("section-export", A, {})).result.content;
    const imp1 = (await call("section-import", B, { content })).result;
    assert.equal(imp1.imported, 1);
    const changed = JSON.parse(content);
    changed.sites[0].incidents.push({ id: "inc_new", severity: "fatal", description: "New fatal TEST", date: "2026-12-27" });
    changed.sites[0].complianceRecords[0].permitNumber = "P-2";
    changed.sites[0].reclamation = { ...changed.sites[0].reclamation, phase: "in_progress", acresReclaimed: 25 };
    changed.sites[0].lat = 10; changed.sites[0].lng = 20;
    changed.schedules[0].shiftHours = 6; changed.schedules[0].efficiency = 0.4; changed.schedules[0].dailyCapacity = 123;
    changed.equipment[0].fuelLitres = 999;
    const imp2 = (await call("section-import", B, { content: JSON.stringify(changed) })).result;
    assert.equal(imp2.imported, 1, "changed site imports, not deduped");
    assert.equal(imp2.schedulesImported, 1, "changed schedule imports");
    assert.equal(imp2.equipmentImported, 1, "changed-fuel equipment imports");
    const sites = (await call("site-list", B, {})).result.sites;
    assert.ok(sites.some((x) => x.incidents.some((i) => i.severity === "fatal")), "new fatal incident landed");
    assert.ok(sites.some((x) => x.complianceRecords.some((r) => r.permitNumber === "P-2")), "new permit landed");
    assert.ok(sites.some((x) => x.reclamation?.acresReclaimed === 25 && x.lat === 10), "reclamation/location landed");
    // Timestamp-only difference still dedupes (not a substantive change).
    const tsOnly = JSON.parse(content); tsOnly.sites[0].createdAt = "2020-01-01T00:00:00.000Z";
    const imp3 = (await call("section-import", B, { content: JSON.stringify(tsOnly) })).result;
    assert.equal(imp3.sitesDeduped, 1, "createdAt-only difference dedupes");
  });

  it("P2-2 legacy out-of-range/long/invalid-date reconciled named, own export reimports", async () => {
    const good = (await call("site-add", A, { name: "Seed TEST" })).result.site;
    await call("production-schedule", A, { name: "Seed plan", siteId: good.id, save: true });
    await call("equipment-add", A, { name: "Seed eq", siteId: good.id });
    const st = globalThis._concordSTATE.miningLens;
    st.sites.get("mine-a").push({ id: "ms_legacy", name: "L".repeat(200), kind: "surface",
      commodity: "c".repeat(200), status: "active", productionTonnes: 2e12, lat: 999, lng: 999,
      createdAt: "x".repeat(500),
      incidents: [
        { id: "inc_bad", severity: "fatal", description: "d".repeat(900), date: "not-a-date" },
        { id: "inc_long", severity: "minor", description: "e".repeat(900), date: "2026-12-20" }],
      complianceRecords: [{ id: "cmp_legacy", siteId: "ms_legacy", category: "other", status: "compliant",
        permitNumber: "p".repeat(200), issuingAgency: "a".repeat(200), inspectionDate: "garbage",
        expiryDate: "garbage", notes: "n".repeat(900), createdAt: "x".repeat(500) }],
      reclamation: { phase: "in_progress", acresDisturbed: 2e9, acresReclaimed: 3e9, bondAmount: 2e12, bondStatus: "posted" } });
    if (!(st.holes instanceof Map)) st.holes = new Map();
    st.holes.set("mine-a", [{ id: "dh_legacy", name: "H".repeat(200), siteId: "ms_legacy",
      collarX: 2e7, collarY: -2e7, collarZ: 2e5, azimuth: 720, dip: -180, totalDepth: 2e6,
      intervals: [{ id: "iv_legacy", from: -5, to: 2e6, lithology: "oxide", assayGrade: 2e6, recovery: 150 }] }]);
    st.schedules.get("mine-a").push({ id: "sch_legacy", name: "S".repeat(200), siteId: "ms_legacy",
      targetTonnage: 0, truckCount: 99999, truckCapacity: 2e6, cycleMinutes: 2e5, shiftHours: 100,
      shiftsPerDay: 9, efficiency: 5, days: 999, dailyCapacity: 2e12, dailyTarget: 2e12,
      daysToTarget: 2e6, feasible: "yes", utilizationPercent: 5000,
      dailyPlan: [{ day: 1, plannedTonnes: 1e15, cumulativeTonnes: "x", haulCycles: null, percentComplete: 500 }] });
    st.fleet.get("mine-a").push({ id: "eq_legacy", name: "E".repeat(200), kind: "bogus", status: "bogus",
      siteId: "ms_legacy", engineHours: -5, scheduledHours: 2e9, fuelLitres: 2e9, nextServiceHours: 2e9 });
    const before = JSON.stringify(st.sites.get("mine-a")[1]);
    const b = (await call("section-board", A, { siteId: "ms_legacy" })).result;
    assert.ok(b.legacyIssues.length >= 8, JSON.stringify(b.legacyIssues));
    assert.match(b.legacyIssues.join("; "), /latitude|commodity/i);
    assert.match(b.legacyIssues.join("; "), /incident/i);
    assert.match(b.legacyIssues.join("; "), /azimuth|dip/i);
    assert.equal(JSON.stringify(st.sites.get("mine-a")[1]), before, "stored legacy byte-preserved");
    const ex = await call("section-export", A, {});
    const payload = JSON.parse(ex.result.content);
    const legacy = payload.sites.find((x) => x.id === "ms_legacy");
    assert.ok(legacy && legacy.commodity.length <= 80 && legacy.lat <= 90 && legacy.lng <= 180);
    assert.ok(!legacy.incidents.some((i) => i.date === "not-a-date"), "invalid-date incident skipped, named");
    assert.ok(legacy.incidents.every((i) => i.description.length <= 600));
    assert.ok(legacy.complianceRecords[0].permitNumber.length <= 80);
    assert.equal(legacy.complianceRecords[0].expiryDate, null);
    const imp = await call("section-import", B, { content: ex.result.content });
    assert.equal(imp.ok, true, `own export reimports: ${JSON.stringify(imp)}`);
  });

  it("P2-3/P2-5 ruler inside domain, datum from highest collar, unassigned not attributed", async () => {
    const site = (await call("site-add", A, { name: "Geo TEST" })).result.site;
    const other = (await call("site-add", A, { name: "Other TEST" })).result.site;
    await call("drillhole-add", A, { name: "DH-DEEP", siteId: site.id, collarX: 0, collarZ: 100, azimuth: 90, dip: -90, totalDepth: 101 });
    await call("drillhole-add", A, { name: "DH-LOW", siteId: site.id, collarX: 50, collarZ: 50, azimuth: 90, dip: -10, totalDepth: 1000 });
    await call("production-schedule", A, { name: "Assigned plan", siteId: site.id, save: true });
    await call("production-schedule", A, { name: "Unassigned plan", save: true });
    await call("equipment-add", A, { name: "Assigned truck", siteId: site.id });
    await call("equipment-add", A, { name: "Unassigned truck" });
    const b = (await call("section-board", A, { siteId: site.id })).result;
    assert.equal(b.ruler.datumZ, 100);
    assert.ok(b.ruler.ticks.every((d) => d >= (b.ruler.minDepth ?? 0) && d <= b.ruler.maxDepth),
      `ticks ${b.ruler.ticks} within ${b.ruler.minDepth}..${b.ruler.maxDepth}`);
    assert.ok(b.ruler.maxDepth >= 101, "domain covers deepest trace below datum");
    assert.deepEqual(b.production.schedules.map((x) => x.name), ["Assigned plan"]);
    assert.deepEqual(b.production.equipment.map((x) => x.name), ["Assigned truck"]);
    assert.deepEqual(b.production.unassignedSchedules.map((x) => x.name), ["Unassigned plan"]);
    assert.deepEqual(b.production.unassignedEquipment.map((x) => x.name), ["Unassigned truck"]);
    await call("site-delete", A, { id: site.id });
    const b2 = (await call("section-board", A, { siteId: other.id })).result;
    assert.equal(b2.production.schedules.length, 0, "deleted site's schedule not attributed to next site");
    assert.equal(b2.production.equipment.length, 0);
    assert.equal(b2.production.unassignedSchedules.length, 2);
    assert.equal(b2.production.unassignedEquipment.length, 2);
  });

  it("minor: object-content import capped at 2MB and createdAt bounded", async () => {
    const site = (await call("site-add", A, { name: "Cap TEST" })).result.site;
    const content = (await call("section-export", A, {})).result.content;
    const longTs = JSON.parse(content); longTs.sites[0].createdAt = "x".repeat(500000);
    assert.equal((await call("section-import", B, { content: longTs })).ok, false, "object createdAt bounded");
    assert.equal((await call("section-import", B, { content: JSON.stringify(longTs) })).ok, false, "string createdAt bounded");
    const huge = JSON.parse(content); huge.provenance = "x".repeat(2100000);
    assert.equal((await call("section-import", B, { content: huge })).ok, false, "object content 2MB cap");
    assert.equal((await call("section-board", B, {})).result.totalSites, 0);
  });
});
