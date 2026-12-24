// server/domains/mining.js
//
// Pure-compute mining helpers (ore grade calc, blast design, safety
// metrics, resource estimate) plus real US Mine Safety and Health
// Administration (MSHA) Mine Data Retrieval System. Free, no API
// key — MSHA publishes Open Data CSV/JSON exports for the official
// US mine registry covering ~80,000 mines.

// We hit MSHA's Open Data endpoint via the data.gov-hosted CKAN API
// (https://catalog.data.gov/dataset?organization=msha-gov).
const MSHA_API = "https://datamine.msha.gov/api";

import { guardAnonWrites } from "../lib/lens-authz.js";
import { needNums, optNum, notComputed } from "../lib/lens-inputs.js";

export default function registerMiningActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("mining", "oreGradeCalc", (ctx, artifact, _params) => { const samples = artifact.data?.samples || []; if (samples.length === 0) return { ok: true, result: { message: "Add ore samples with grade data." } }; const _g = samples.map(s => optNum(s?.grade ?? s?.percent)); const grades = _g.filter(g => g !== null); const invalidSamples = _g.length - grades.length; const _c = needNums(artifact.data, ["cutoffGrade>=0"]); const _miss = [...(grades.length ? [] : ["samples[].grade"]), ..._c.missing]; if (_miss.length) return notComputed(_miss, "Ore grade analysis needs numeric sample grades and an explicit cut-off grade (the economic cut-off depends on price, recovery and cost — it is not a constant).", { invalidSamples }); const avg = grades.reduce((s,v)=>s+v,0)/grades.length; const cutoff = _c.values.cutoffGrade; const aboveCutoff = grades.filter(g => g >= cutoff).length; return { ok: true, result: { samples: samples.length, invalidSamples, avgGrade: Math.round(avg*1000)/1000, minGrade: Math.round(Math.min(...grades)*1000)/1000, maxGrade: Math.round(Math.max(...grades)*1000)/1000, cutoffGrade: cutoff, aboveCutoff, economicPercent: Math.round((aboveCutoff/grades.length)*100), classification: avg >= 2 ? "high-grade" : avg >= 0.5 ? "medium-grade" : "low-grade" } }; });
  registerLensAction("mining", "blastDesign", (ctx, artifact, _params) => { const data = artifact.data || {}; const _req = needNums(data, ["holeDepthMeters>0", "burdenMeters>0", "spacingMeters>0", "rockDensityTonM3>0", "powderFactor>0"]); if (_req.missing.length) return notComputed(_req.missing, "Blast design needs hole depth, burden, spacing (m), rock density (t/m³) and powder factor (kg/t).", { formula: "V = B·S·H; t = V·ρ; Q = t·PF" }); const holeDepth = _req.values.holeDepthMeters; const holeDiameter = optNum(data.holeDiameterMm); const burden = _req.values.burdenMeters; const spacing = _req.values.spacingMeters; const rockDensity = _req.values.rockDensityTonM3; const powderFactor = _req.values.powderFactor; const volumePerHole = burden * spacing * holeDepth; const tonsPerHole = volumePerHole * rockDensity; const explosivePerHole = Math.round(tonsPerHole * powderFactor * 10) / 10; return { ok: true, result: { holeDepth, holeDiameter, burden, spacing, volumePerHole: Math.round(volumePerHole*10)/10, tonsPerHole: Math.round(tonsPerHole*10)/10, explosiveKgPerHole: explosivePerHole, powderFactor, fragmentationExpected: powderFactor > 0.5 ? "fine" : powderFactor > 0.3 ? "medium" : "coarse" } }; });
  registerLensAction("mining", "safetyMetrics", (ctx, artifact, _params) => { const data = artifact.data || {}; const _req = needNums(data, ["hoursWorked>0", "incidents>=0", "lostTimeIncidents>=0"]); if (_req.missing.length) return notComputed(_req.missing, "TRIR/LTIR need hours worked and recordable / lost-time incident counts (OSHA: rate = cases × 200,000 / hours)."); const hoursWorked = Math.trunc(_req.values.hoursWorked); const incidents = Math.trunc(_req.values.incidents); const lostTime = Math.trunc(_req.values.lostTimeIncidents); const bench = optNum(data.industryTRIR); const trir = hoursWorked > 0 ? Math.round((incidents * 200000 / hoursWorked) * 100) / 100 : 0; const ltir = hoursWorked > 0 ? Math.round((lostTime * 200000 / hoursWorked) * 100) / 100 : 0; return { ok: true, result: { hoursWorked, incidents, lostTimeIncidents: lostTime, trir, ltir, industryAvgTRIR: bench, industryBenchmarkSource: bench === null ? "not supplied — pass industryTRIR from the BLS Survey of Occupational Injuries and Illnesses table for your NAICS code" : (data.industryTRIRSource || "user-supplied"), belowIndustry: bench === null ? null : trir < bench, safetyRating: bench === null ? null : trir < bench * 0.4 ? "excellent" : trir < bench ? "good" : "needs-improvement" } }; });
  registerLensAction("mining", "resourceEstimate", (ctx, artifact, _params) => { const data = artifact.data || {}; const _req = needNums(data, ["volumeM3>0", "avgGradePercent>=0", "densityTonM3>0", "recoveryPercent>=0", "metalPricePerTon>=0"]); if (_req.missing.length) return notComputed(_req.missing, "Resource estimate needs volume, grade, density, metallurgical recovery and metal price — none are assumed (previously 2.7 t/m³, 85 %, $5,000/t)."); const volume = _req.values.volumeM3; const grade = _req.values.avgGradePercent; const density = _req.values.densityTonM3; const recovery = _req.values.recoveryPercent; const metalPrice = _req.values.metalPricePerTon; const tonnage = volume * density; const containedMetal = tonnage * (grade/100); const recoverableMetal = containedMetal * (recovery/100); const grossValue = Math.round(recoverableMetal * metalPrice); return { ok: true, result: { totalTonnage: Math.round(tonnage), avgGrade: grade, containedMetal: Math.round(containedMetal), recoverableMetal: Math.round(recoverableMetal), recoveryRate: recovery, grossValue, category: tonnage > 1000000 ? "major-deposit" : tonnage > 100000 ? "moderate-deposit" : "small-deposit" } }; });

  /**
   * msha-mine-lookup — Real MSHA mine registry lookup by Mine ID.
   * Returns operator, state, county, mine type, commodity, current
   * status, employees, hours worked.
   * Free, no API key. MSHA Open Data.
   *
   * params: { mineId: 7-digit string (e.g. "0100003") }
   */
  registerLensAction("mining", "msha-mine-lookup", async (_ctx, _artifact, params = {}) => {
    const mineId = String(params.mineId || "").trim();
    if (!mineId) return { ok: false, error: "mineId required (7-digit MSHA Mine ID)" };
    if (!/^\d{7}$/.test(mineId)) return { ok: false, error: "mineId must be exactly 7 digits" };
    try {
      const r = await fetch(`${MSHA_API}/mines/${mineId}`);
      if (r.status === 404) return { ok: false, error: `Mine ID not found: ${mineId}` };
      if (!r.ok) throw new Error(`msha ${r.status}`);
      const m = await r.json();
      return {
        ok: true,
        result: {
          mineId: m.mine_id,
          name: m.mine_name,
          operator: m.current_operator_name,
          operatorAddress: m.current_operator_address,
          state: m.state,
          county: m.county,
          mineType: m.coal_metal_ind === "C" ? "coal" : m.coal_metal_ind === "M" ? "metal-nonmetal" : "other",
          status: m.current_mine_status,
          statusDate: m.current_status_date,
          primaryCommodity: m.primary_canvass,
          primarySic: m.primary_sic,
          employees: m.average_employee_cnt,
          hoursWorked: m.hours_worked,
          coalProductionTons: m.coal_production_tons,
          latitude: m.latitude ? Number(m.latitude) : null,
          longitude: m.longitude ? Number(m.longitude) : null,
          source: "msha-open-data",
        },
      };
    } catch (e) {
      return { ok: false, error: `msha unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * msha-violations — Recent safety violations for a mine. Real MSHA
   * citation data.
   * params: { mineId: string, sinceYear?: number (default = current year - 1) }
   */
  registerLensAction("mining", "msha-violations", async (_ctx, _artifact, params = {}) => {
    const mineId = String(params.mineId || "").trim();
    if (!mineId) return { ok: false, error: "mineId required" };
    if (!/^\d{7}$/.test(mineId)) return { ok: false, error: "mineId must be 7 digits" };
    const sinceYear = Number(params.sinceYear) || new Date().getFullYear() - 1;
    try {
      const r = await fetch(`${MSHA_API}/mines/${mineId}/violations?since=${sinceYear}`);
      if (r.status === 404) return { ok: true, result: { mineId, violations: [], count: 0, source: "msha-open-data", note: "no violations found" } };
      if (!r.ok) throw new Error(`msha ${r.status}`);
      const data = await r.json();
      const violations = (Array.isArray(data) ? data : data.violations || []).map((v) => ({
        citationNumber: v.citation_no,
        issuedDate: v.issued_date,
        terminationDate: v.terminated_date,
        section: v.section_of_act,
        standard: v.cfr_standard,
        gravity: v.gravity,
        negligence: v.negligence,
        proposedPenalty: v.proposed_penalty,
        finalPenalty: v.final_penalty,
        narrative: v.narrative,
      }));
      return {
        ok: true,
        result: { mineId, sinceYear, violations, count: violations.length, source: "msha-open-data" },
      };
    } catch (e) {
      return { ok: false, error: `msha unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Mine-operations substrate (per-user, STATE-backed) ─────────────
  function getMiningState() {
    const STATE = globalThis._concordSTATE; if (!STATE) return null;
    if (!STATE.miningLens) STATE.miningLens = {};
    if (!(STATE.miningLens.sites instanceof Map)) STATE.miningLens.sites = new Map();
    return STATE.miningLens;
  }
  function saveMining() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } } }
  const mnId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const mnActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const mnClean = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
  const mnNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const mnSites = (s, u) => { if (!s.sites.has(u)) s.sites.set(u, []); return s.sites.get(u); };
  const MINE_KINDS = ["surface", "underground", "placer", "quarry", "other"];

  registerLensAction("mining", "site-add", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = mnClean(params.name, 160);
    if (!name) return { ok: false, error: "site name required" };
    const site = { id: mnId("ms"), name, kind: MINE_KINDS.includes(params.kind) ? params.kind : "surface",
      commodity: mnClean(params.commodity, 80) || "ore", status: "active", incidents: [],
      productionTonnes: Math.max(0, mnNum(params.productionTonnes)), createdAt: new Date().toISOString() };
    mnSites(s, mnActor(ctx)).push(site); saveMining();
    return { ok: true, result: { site } };
  });
  registerLensAction("mining", "site-list", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sites = mnSites(s, mnActor(ctx)).map((x) => ({ ...x, incidentCount: x.incidents.length }));
    return { ok: true, result: { sites, count: sites.length } };
  });
  registerLensAction("mining", "site-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.id);
    if (!site) return { ok: false, error: "site not found" };
    if (params.name != null) {
      const nm = mnClean(params.name, 160);
      if (!nm) return { ok: false, error: "site name required" };
      site.name = nm;
    }
    if (params.kind && MINE_KINDS.includes(params.kind)) site.kind = params.kind;
    if (params.commodity != null) site.commodity = mnClean(params.commodity, 80) || "ore";
    if (params.status && ["active", "suspended", "closed", "reclamation"].includes(params.status)) site.status = params.status;
    if (params.productionTonnes != null) site.productionTonnes = Math.max(0, mnNum(params.productionTonnes));
    saveMining();
    return { ok: true, result: { site } };
  });
  registerLensAction("mining", "site-delete", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = mnSites(s, mnActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "site not found" };
    arr.splice(i, 1); saveMining();
    return { ok: true, result: { deleted: params.id } };
  });
  registerLensAction("mining", "incident-log", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.siteId);
    if (!site) return { ok: false, error: "site not found" };
    const inc = { id: mnId("inc"), severity: ["near_miss", "minor", "serious", "fatal"].includes(params.severity) ? params.severity : "minor",
      description: mnClean(params.description, 600), date: mnClean(params.date, 30) || new Date().toISOString().slice(0, 10) };
    site.incidents.push(inc); saveMining();
    return { ok: true, result: { incident: inc } };
  });
  registerLensAction("mining", "mining-dashboard", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sites = mnSites(s, mnActor(ctx));
    const incidents = sites.flatMap((x) => x.incidents);
    return { ok: true, result: { sites: sites.length, active: sites.filter((x) => x.status === "active").length,
      totalProduction: sites.reduce((n, x) => n + x.productionTonnes, 0), incidents: incidents.length,
      seriousIncidents: incidents.filter((i) => i.severity === "serious" || i.severity === "fatal").length } };
  });

  // ─── Environmental compliance + reclamation tracking (per-site) ──────
  // Closes the "environmental compliance / reclamation tracking" gap
  // (docs/lens-specs/mining-capability-map.md): permit/inspection records
  // per site (a list, mirroring incident-log's per-site array shape) plus
  // a single ongoing reclamation status per site (not a history — a site
  // has one current disturbed/reclaimed-acreage + bond state, not a log
  // of reclamation events). `site.status === "reclamation"` already
  // exists on `site-update` — this section is what actually backs it,
  // instead of leaving that value orphaned from any real tracking.
  const MINING_COMPLIANCE_CATEGORIES = ["air_quality_permit", "water_discharge_permit", "tailings_management",
    "land_disturbance_permit", "blasting_permit", "reclamation_bond", "other"];
  const MINING_COMPLIANCE_STATUSES = ["compliant", "violation", "pending_review"];
  const RECLAMATION_PHASES = ["not_started", "planning", "in_progress", "completed"];
  const RECLAMATION_BOND_STATUSES = ["not_posted", "posted", "released", "forfeited"];
  // Live day-diff, never stored — same "recompute on every read" discipline
  // as this arc's other expiry-tracking macros (e.g. insurance.js's dueState).
  const mnDaysUntil = (dateStr) => {
    const t = new Date(String(dateStr) + "T00:00:00Z").getTime();
    if (Number.isNaN(t)) return null;
    return Math.floor((t - Date.now()) / 86400000);
  };

  registerLensAction("mining", "compliance-log", (ctx, _a, params = {}) => {
  try {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.siteId);
    if (!site) return { ok: false, error: "site not found" };
    const category = mnClean(params.category, 40).toLowerCase();
    if (!MINING_COMPLIANCE_CATEGORIES.includes(category)) {
      return { ok: false, error: `unrecognized category: ${category || "(none)"}` };
    }
    const status = mnClean(params.status, 40).toLowerCase();
    if (!MINING_COMPLIANCE_STATUSES.includes(status)) {
      return { ok: false, error: `unrecognized status: ${status || "(none)"}` };
    }
    const record = {
      id: mnId("cmp"), siteId: site.id, category, status,
      permitNumber: mnClean(params.permitNumber, 80) || null,
      issuingAgency: mnClean(params.issuingAgency, 120) || null,
      inspectionDate: mnClean(params.inspectionDate, 30) || new Date().toISOString().slice(0, 10),
      expiryDate: mnClean(params.expiryDate, 30) || null,
      notes: mnClean(params.notes, 600) || null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    if (!Array.isArray(site.complianceRecords)) site.complianceRecords = [];
    site.complianceRecords.push(record); saveMining();
    return { ok: true, result: { record } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("mining", "compliance-list", (ctx, _a, params = {}) => {
  try {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sites = mnSites(s, mnActor(ctx));
    let scoped = sites;
    if (params.siteId) {
      const site = sites.find((x) => x.id === params.siteId);
      if (!site) return { ok: false, error: "site not found" };
      scoped = [site];
    }
    const records = scoped.flatMap((site) => (Array.isArray(site.complianceRecords) ? site.complianceRecords : []).map((r) => {
      const daysUntilExpiry = r.expiryDate ? mnDaysUntil(r.expiryDate) : null;
      return {
        ...r, siteId: site.id, siteName: site.name,
        isOverdue: daysUntilExpiry != null && daysUntilExpiry < 0,
        daysUntilExpiry,
      };
    }));
    const byCategory = {};
    let violationCount = 0, overdueCount = 0;
    for (const r of records) {
      byCategory[r.category] = (byCategory[r.category] || 0) + 1;
      if (r.status === "violation") violationCount++;
      if (r.isOverdue) overdueCount++;
    }
    return { ok: true, result: { records, count: records.length, violationCount, overdueCount, byCategory } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("mining", "compliance-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.siteId);
    if (!site) return { ok: false, error: "site not found" };
    if (!Array.isArray(site.complianceRecords)) site.complianceRecords = [];
    const record = site.complianceRecords.find((r) => r.id === params.id);
    if (!record) return { ok: false, error: "compliance record not found" };
    if (params.category != null) {
      const category = mnClean(params.category, 40).toLowerCase();
      if (!MINING_COMPLIANCE_CATEGORIES.includes(category)) {
        return { ok: false, error: `unrecognized category: ${category || "(none)"}` };
      }
      record.category = category;
    }
    if (params.status != null) {
      const status = mnClean(params.status, 40).toLowerCase();
      if (!MINING_COMPLIANCE_STATUSES.includes(status)) {
        return { ok: false, error: `unrecognized status: ${status || "(none)"}` };
      }
      record.status = status;
    }
    if (params.permitNumber != null) record.permitNumber = mnClean(params.permitNumber, 80) || null;
    if (params.issuingAgency != null) record.issuingAgency = mnClean(params.issuingAgency, 120) || null;
    if (params.inspectionDate != null) record.inspectionDate = mnClean(params.inspectionDate, 30) || record.inspectionDate;
    if (params.expiryDate != null) record.expiryDate = mnClean(params.expiryDate, 30) || null;
    if (params.notes != null) record.notes = mnClean(params.notes, 600) || null;
    record.updatedAt = new Date().toISOString();
    saveMining();
    return { ok: true, result: { record } };
  });

  registerLensAction("mining", "reclamation-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.siteId);
    if (!site) return { ok: false, error: "site not found" };
    if (params.phase != null && !RECLAMATION_PHASES.includes(params.phase)) {
      return { ok: false, error: `unrecognized phase: ${params.phase || "(none)"}` };
    }
    if (params.bondStatus != null && !RECLAMATION_BOND_STATUSES.includes(params.bondStatus)) {
      return { ok: false, error: `unrecognized bondStatus: ${params.bondStatus || "(none)"}` };
    }
    if (!site.reclamation) {
      site.reclamation = {
        phase: "not_started", acresDisturbed: 0, acresReclaimed: 0,
        bondAmount: 0, bondStatus: "not_posted", createdAt: new Date().toISOString(),
      };
    }
    const r = site.reclamation;
    if (params.phase != null) r.phase = params.phase;
    if (params.acresDisturbed != null) r.acresDisturbed = Math.max(0, mnNum(params.acresDisturbed));
    if (params.acresReclaimed != null) r.acresReclaimed = Math.max(0, mnNum(params.acresReclaimed));
    if (params.bondAmount != null) r.bondAmount = Math.max(0, mnNum(params.bondAmount));
    if (params.bondStatus != null) r.bondStatus = params.bondStatus;
    // Reclaimed acres can never exceed disturbed acres — clamp, don't
    // reject (this file's established convention; see site-update /
    // equipment-update's Math.max clamps rather than hard rejections for
    // out-of-range-but-not-malformed numeric input).
    r.acresReclaimed = Math.min(r.acresReclaimed, r.acresDisturbed);
    r.updatedAt = new Date().toISOString();
    saveMining();
    return { ok: true, result: { reclamation: r } };
  });

  registerLensAction("mining", "reclamation-list", (ctx, _a, _p = {}) => {
  try {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sites = mnSites(s, mnActor(ctx));
    const entries = sites
      .filter((site) => site.reclamation || site.status === "reclamation")
      .map((site) => {
        // A site flagged `status:'reclamation'` (via site-update) but with
        // no reclamation-update call yet still surfaces here, with the same
        // defaults reclamation-update would create on first write — the
        // status flag is never orphaned from this list.
        const r = site.reclamation || {
          phase: "not_started", acresDisturbed: 0, acresReclaimed: 0,
          bondAmount: 0, bondStatus: "not_posted",
        };
        const reclamationPercent = r.acresDisturbed > 0
          ? Math.round((r.acresReclaimed / r.acresDisturbed) * 100) : 0;
        return { siteId: site.id, siteName: site.name, reclamation: r, reclamationPercent };
      });
    return { ok: true, result: { sites: entries, count: entries.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Drill-hole database (per-user, STATE-backed) ───────────────────
  // Each hole: id, name, collar {x,y,z}, azimuth, dip, totalDepth,
  // intervals[] = { from, to, lithology, assayGrade, recovery }.
  function mnHoles(s, u) {
    if (!(s.holes instanceof Map)) s.holes = new Map();
    if (!s.holes.has(u)) s.holes.set(u, []);
    return s.holes.get(u);
  }
  const LITHOLOGIES = ["overburden", "oxide", "transition", "fresh_ore", "waste", "fault", "vein", "host_rock"];

  registerLensAction("mining", "drillhole-add", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const name = mnClean(params.name, 80);
      if (!name) return { ok: false, error: "drill-hole name required" };
      const _siteId = mnClean(params.siteId, 60);
      if (_siteId && !mnSites(s, mnActor(ctx)).some((x) => x.id === _siteId)) return { ok: false, error: "site not found" };
      const hole = {
        id: mnId("dh"), name, siteId: mnClean(params.siteId, 60) || null,
        collarX: mnNum(params.collarX), collarY: mnNum(params.collarY), collarZ: mnNum(params.collarZ),
        azimuth: Math.max(0, Math.min(360, mnNum(params.azimuth))),
        dip: Math.max(-90, Math.min(90, params.dip == null ? -90 : mnNum(params.dip))),
        totalDepth: Math.max(0, mnNum(params.totalDepth)),
        intervals: [], createdAt: new Date().toISOString(),
      };
      mnHoles(s, mnActor(ctx)).push(hole); saveMining();
      return { ok: true, result: { hole } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-list", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let holes = mnHoles(s, mnActor(ctx));
      if (params.siteId) holes = holes.filter((h) => h.siteId === params.siteId);
      const out = holes.map((h) => ({
        ...h, intervalCount: h.intervals.length,
        loggedDepth: h.intervals.reduce((m, iv) => Math.max(m, iv.to), 0),
      }));
      return { ok: true, result: { holes: out, count: out.length } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-log-interval", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const hole = mnHoles(s, mnActor(ctx)).find((h) => h.id === params.holeId);
      if (!hole) return { ok: false, error: "drill-hole not found" };
      const from = Math.max(0, mnNum(params.from));
      const to = Math.max(0, mnNum(params.to));
      if (to <= from) return { ok: false, error: "interval 'to' must exceed 'from'" };
      const iv = {
        id: mnId("iv"), from, to,
        lithology: LITHOLOGIES.includes(params.lithology) ? params.lithology : "host_rock",
        assayGrade: Math.max(0, mnNum(params.assayGrade)),
        recovery: Math.max(0, Math.min(100, params.recovery == null ? 100 : mnNum(params.recovery))),
      };
      hole.intervals.push(iv);
      hole.intervals.sort((a, b) => a.from - b.from);
      saveMining();
      return { ok: true, result: { interval: iv, holeId: hole.id } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-update", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const hole = mnHoles(s, mnActor(ctx)).find((h) => h.id === params.id);
      if (!hole) return { ok: false, error: "drill-hole not found" };
      if (params.name != null) {
        const nm = mnClean(params.name, 80);
        if (!nm) return { ok: false, error: "drill-hole name required" };
        hole.name = nm;
      }
      if (params.siteId !== undefined) {
        const sid = mnClean(params.siteId, 60) || null;
        if (sid && !mnSites(s, mnActor(ctx)).some((x) => x.id === sid)) return { ok: false, error: "site not found" };
        hole.siteId = sid;
      }
      if (params.collarX != null) hole.collarX = mnNum(params.collarX);
      if (params.collarY != null) hole.collarY = mnNum(params.collarY);
      if (params.collarZ != null) hole.collarZ = mnNum(params.collarZ);
      if (params.azimuth != null) hole.azimuth = Math.max(0, Math.min(360, mnNum(params.azimuth)));
      if (params.dip != null) hole.dip = Math.max(-90, Math.min(90, mnNum(params.dip)));
      if (params.totalDepth != null) hole.totalDepth = Math.max(0, mnNum(params.totalDepth));
      saveMining();
      return { ok: true, result: { hole } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-update-interval", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const hole = mnHoles(s, mnActor(ctx)).find((h) => h.id === params.holeId);
      if (!hole) return { ok: false, error: "drill-hole not found" };
      const iv = hole.intervals.find((x) => x.id === params.intervalId);
      if (!iv) return { ok: false, error: "interval not found" };
      const from = params.from != null ? Math.max(0, mnNum(params.from)) : iv.from;
      const to = params.to != null ? Math.max(0, mnNum(params.to)) : iv.to;
      if (to <= from) return { ok: false, error: "interval 'to' must exceed 'from'" };
      iv.from = from; iv.to = to;
      if (params.lithology != null && LITHOLOGIES.includes(params.lithology)) iv.lithology = params.lithology;
      if (params.assayGrade != null) iv.assayGrade = Math.max(0, mnNum(params.assayGrade));
      if (params.recovery != null) iv.recovery = Math.max(0, Math.min(100, mnNum(params.recovery)));
      hole.intervals.sort((a, b) => a.from - b.from);
      saveMining();
      return { ok: true, result: { interval: iv, holeId: hole.id } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-delete-interval", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const hole = mnHoles(s, mnActor(ctx)).find((h) => h.id === params.holeId);
      if (!hole) return { ok: false, error: "drill-hole not found" };
      const i = hole.intervals.findIndex((x) => x.id === params.intervalId);
      if (i < 0) return { ok: false, error: "interval not found" };
      hole.intervals.splice(i, 1);
      saveMining();
      return { ok: true, result: { deleted: params.intervalId, holeId: hole.id } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "drillhole-delete", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const arr = mnHoles(s, mnActor(ctx));
      const i = arr.findIndex((h) => h.id === params.id);
      if (i < 0) return { ok: false, error: "drill-hole not found" };
      arr.splice(i, 1); saveMining();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Block model / orebody visualization ─────────────────────────────
  // Builds a 3D grade block model by inverse-distance-weighting the
  // logged drill-hole interval assays onto a regular block grid.
  //
  // The composite-extraction (`_miningComposites`) and grid-interpolation
  // (`_miningBlockGrid`) steps are factored into standalone helpers below
  // so `pit-optimize` can build the exact same IDW block model and layer
  // an economic optimizer on top of it, instead of re-deriving grades by
  // a different method. This handler is otherwise byte-identical to the
  // pre-refactor inline version — only the composite/grid math moved.
  function _miningComposites(holes) {
    const D2R = Math.PI / 180;
    const composites = [];
    for (const h of holes) {
      const azR = h.azimuth * D2R, dipR = h.dip * D2R;
      for (const iv of h.intervals) {
        if (iv.assayGrade <= 0) continue;
        const mid = (iv.from + iv.to) / 2;
        const horiz = mid * Math.cos(dipR);
        composites.push({
          x: h.collarX + horiz * Math.sin(azR),
          y: h.collarY + horiz * Math.cos(azR),
          z: h.collarZ + mid * Math.sin(dipR),
          grade: iv.assayGrade, lithology: iv.lithology,
        });
      }
    }
    return composites;
  }
  function _miningBlockGrid(composites, blockSize, cutoff, capNx, capNy, capNz) {
    const xs = composites.map((c) => c.x), ys = composites.map((c) => c.y), zs = composites.map((c) => c.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const nx = Math.max(1, Math.min(capNx, Math.ceil((maxX - minX) / blockSize) || 1));
    const ny = Math.max(1, Math.min(capNy, Math.ceil((maxY - minY) / blockSize) || 1));
    const nz = Math.max(1, Math.min(capNz, Math.ceil((maxZ - minZ) / blockSize) || 1));
    const blocks = [];
    let oreBlocks = 0, gradeSum = 0;
    for (let ix = 0; ix < nx; ix++) {for (let iy = 0; iy < ny; iy++) {for (let iz = 0; iz < nz; iz++) {
      const cx = minX + (ix + 0.5) * blockSize;
      const cy = minY + (iy + 0.5) * blockSize;
      const cz = minZ + (iz + 0.5) * blockSize;
      let wSum = 0, gSum = 0, nearest = Infinity;
      for (const c of composites) {
        const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
        const d2 = dx * dx + dy * dy + dz * dz + 1;
        if (d2 < nearest) nearest = d2;
        const w = 1 / (d2 * d2);
        wSum += w; gSum += w * c.grade;
      }
      const grade = wSum > 0 ? Math.round((gSum / wSum) * 1000) / 1000 : 0;
      const confident = nearest < (blockSize * blockSize * 4);
      const isOre = grade >= cutoff;
      if (isOre) { oreBlocks++; gradeSum += grade; }
      blocks.push({ ix, iy, iz, cx: Math.round(cx), cy: Math.round(cy), cz: Math.round(cz), grade, isOre, confident });
    }}}
    return { blocks, nx, ny, nz, minX, maxX, minY, maxY, minZ, maxZ, oreBlocks, gradeSum };
  }

  registerLensAction("mining", "block-model", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let holes = mnHoles(s, mnActor(ctx)).filter((h) => h.intervals.length > 0);
      if (params.siteId) holes = holes.filter((h) => h.siteId === params.siteId);
      if (holes.length === 0) return { ok: true, result: { blocks: [], note: "log drill-hole intervals first", composites: 0 } };
      const composites = _miningComposites(holes);
      if (composites.length === 0) return { ok: true, result: { blocks: [], note: "no positive-grade intervals", composites: 0 } };
      const blockSize = Math.max(2, mnNum(params.blockSize) || 15);
      const cutoff = mnNum(params.cutoffGrade) || 0.5;
      const grid = _miningBlockGrid(composites, blockSize, cutoff, 20, 20, 12);
      return {
        ok: true,
        result: {
          blocks: grid.blocks, composites: composites.length, blockSize, cutoffGrade: cutoff,
          dimensions: { nx: grid.nx, ny: grid.ny, nz: grid.nz },
          extent: { minX: Math.round(grid.minX), maxX: Math.round(grid.maxX), minZ: Math.round(grid.minZ), maxZ: Math.round(grid.maxZ) },
          oreBlocks: grid.oreBlocks, totalBlocks: grid.blocks.length,
          avgOreGrade: grid.oreBlocks > 0 ? Math.round((grid.gradeSum / grid.oreBlocks) * 1000) / 1000 : 0,
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Generic max-flow / min-cut (Edmonds–Karp, BFS augmenting paths) ──
  // Used by pit-optimize below to solve the ultimate-pit problem as a
  // maximum-weight-CLOSURE problem. Deterministic: edge insertion order
  // and BFS neighbor order are both fixed by construction, so identical
  // inputs always walk augmenting paths in the same order.
  function _maxFlowMinCut(numNodes, edges, source, sink) {
    const graph = Array.from({ length: numNodes }, () => []);
    const edgeTo = [], edgeCap = [], edgeFlow = [];
    const addEdge = (u, v, cap) => {
      graph[u].push(edgeTo.length); edgeTo.push(v); edgeCap.push(cap); edgeFlow.push(0);
      graph[v].push(edgeTo.length); edgeTo.push(u); edgeCap.push(0); edgeFlow.push(0);
    };
    for (const e of edges) addEdge(e.u, e.v, e.cap);

    let flow = 0;
    const MAX_ITERATIONS = 200000; // defensive bound; never hit on the capped grid sizes this macro allows
    let iterations = 0;
    for (;;) {
      if (++iterations > MAX_ITERATIONS) break;
      const parentEdge = new Array(numNodes).fill(-1);
      const visited = new Array(numNodes).fill(false);
      visited[source] = true;
      const queue = [source];
      let qi = 0;
      while (qi < queue.length) {
        const u = queue[qi++];
        for (const ei of graph[u]) {
          const v = edgeTo[ei];
          if (!visited[v] && edgeCap[ei] - edgeFlow[ei] > 0) { visited[v] = true; parentEdge[v] = ei; queue.push(v); }
        }
      }
      if (!visited[sink]) break;
      let aug = Infinity;
      for (let v = sink; v !== source;) { const ei = parentEdge[v]; aug = Math.min(aug, edgeCap[ei] - edgeFlow[ei]); v = edgeTo[ei ^ 1]; }
      for (let v = sink; v !== source;) { const ei = parentEdge[v]; edgeFlow[ei] += aug; edgeFlow[ei ^ 1] -= aug; v = edgeTo[ei ^ 1]; }
      flow += aug;
    }
    // Min cut / maximum closure: the nodes still reachable from `source`
    // in the final residual graph (Picard 1976 — see citation above
    // pit-optimize) are exactly the optimal closure.
    const reachable = new Array(numNodes).fill(false);
    reachable[source] = true;
    const stack = [source];
    while (stack.length) {
      const u = stack.pop();
      for (const ei of graph[u]) {
        const v = edgeTo[ei];
        if (!reachable[v] && edgeCap[ei] - edgeFlow[ei] > 0) { reachable[v] = true; stack.push(v); }
      }
    }
    return { flow, reachable };
  }

  // ─── Ultimate-pit optimizer ────────────────────────────────────────
  // The ultimate-pit-limit problem — "which blocks of the IDW block model
  // are worth mining, given that removing any block requires first
  // removing every block above it within the wall-slope cone" — is a
  // maximum-weight CLOSURE problem on the block precedence graph.
  // Lerchs, H. & Grossmann, I.F. (1965), "Optimum Design of Open-Pit
  // Mines", CIM Bulletin/Trans. CIM 68, gave the original graph-theoretic
  // algorithm. Picard, J.C. (1976), "Maximum Closure of a Graph and
  // Applications to Combinatorial Problems", Management Science 22(11),
  // proved the maximum-weight-closure problem reduces to a standard
  // max-flow/min-cut on a transformed source/sink network — that
  // construction is what's implemented here: an arc source→block for
  // every positive-value block (capacity = its value), an arc
  // block→sink for every negative-value block (capacity = its cost),
  // and an arc block→(each required predecessor) at +Infinity capacity
  // so no finite cut can ever separate a selected block from a
  // predecessor it needs. The optimal pit is exactly the set of blocks
  // still reachable from the source in the residual graph after running
  // max-flow (`_maxFlowMinCut` above). The one-level-up precedence
  // template (an inverted cone reproduced by transitivity through the
  // chain of one-level arcs) and the block economic-value function
  // follow Hustrulid, W. & Kuchta, M., "Open Pit Mine Planning and
  // Design" (3rd ed., CRC Press, 2013), ch. 7.
  registerLensAction("mining", "pit-optimize", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let holes = mnHoles(s, mnActor(ctx)).filter((h) => h.intervals.length > 0);
      if (params.siteId) holes = holes.filter((h) => h.siteId === params.siteId);
      if (holes.length === 0) {
        return { ok: true, result: { pitBlocks: [], blockCount: 0, selectedCount: 0, note: "log drill-hole intervals first" } };
      }
      const composites = _miningComposites(holes);
      if (composites.length === 0) {
        return { ok: true, result: { pitBlocks: [], blockCount: 0, selectedCount: 0, note: "no positive-grade intervals" } };
      }

      // Economic + geometric parameters — every value that fell back to a
      // built-in default (rather than a caller-supplied number) is named
      // in `defaultsUsed` so a caller can never mistake a placeholder
      // price/cost for a real one (this file's honesty-by-construction
      // convention; see reserve-report's disclosed drill-spacing default).
      const defaultsUsed = [];
      const pick = (val, def, label, unit) => {
        if (val == null || !Number.isFinite(Number(val))) { defaultsUsed.push(`${label}=${def}${unit || ""} (default — not supplied or invalid)`); return def; }
        return Number(val);
      };
      const metalPricePerTonne = pick(params.metalPricePerTonne, 5000, "metalPricePerTonne", "/t");
      const recoveryPercent = Math.max(0, Math.min(100, pick(params.recoveryPercent, 85, "recoveryPercent", "%")));
      const miningCostPerTonne = Math.max(0, pick(params.miningCostPerTonne, 3, "miningCostPerTonne", "/t"));
      const processingCostPerTonne = Math.max(0, pick(params.processingCostPerTonne, 12, "processingCostPerTonne", "/t"));
      const densityTonM3 = pick(params.densityTonM3, 2.7, "densityTonM3", "t/m3");
      const slopeAngle = Math.max(20, Math.min(75, pick(params.slopeAngle, 45, "slopeAngle", "deg")));
      const blockSize = Math.max(2, pick(params.blockSize, 20, "blockSize", "m"));

      // Optimizer-specific grid cap — tighter than block-model's 20×20×12
      // (4,800 blocks) because pit-optimize additionally runs a max-flow
      // solve over the grid; 12×12×8 = 1,152 blocks keeps that tractable.
      const CAP_NX = 12, CAP_NY = 12, CAP_NZ = 8;
      const grid = _miningBlockGrid(composites, blockSize, 0, CAP_NX, CAP_NY, CAP_NZ);
      const gridCapped = grid.nx === CAP_NX || grid.ny === CAP_NY || grid.nz === CAP_NZ;

      const blockVolumeM3 = blockSize * blockSize * blockSize;
      const blockTonnage = blockVolumeM3 * densityTonM3;

      // Economic block value. A block is only worth PROCESSING (milling)
      // if doing so is itself profitable (revenue exceeds the processing
      // cost) — otherwise it's carried as waste, which still incurs the
      // mining (removal) cost but no processing cost. This is the
      // standard open-pit block-value function (Hustrulid & Kuchta ch.
      // 7) and is a deliberate refinement of the flat
      // "grade×price×recovery − (miningCost+processingCost)" formula: it
      // avoids double-penalizing waste blocks with a milling cost they'd
      // never actually incur, and the `processed` flag it produces is
      // what drives the ore/waste split reported below.
      const nodes = grid.blocks.map((b, idx) => {
        const revenue = blockTonnage * (b.grade / 100) * (recoveryPercent / 100) * metalPricePerTonne;
        const processingCost = blockTonnage * processingCostPerTonne;
        const miningCost = blockTonnage * miningCostPerTonne;
        const processedValue = revenue - processingCost;
        const processed = processedValue > 0;
        const value = (processed ? processedValue : 0) - miningCost;
        return { ...b, idx, tonnage: Math.round(blockTonnage), value: Math.round(value * 100) / 100, processed };
      });
      const byKey = new Map(nodes.map((n) => [`${n.ix}_${n.iy}_${n.iz}`, n]));

      // Slope precedence template: to mine block (ix,iy,iz), every block
      // directly above it (iz+1) within horizontal radius R must already
      // be removed. R is derived from the wall slope (steeper slope →
      // smaller R → narrower cone). Only ONE level of arcs is built —
      // transitivity through the resulting chain of one-level arcs
      // reproduces the full inverted cone across every level above, so
      // this is both correct and far cheaper than materializing
      // every-level-to-every-level arcs directly.
      const radiusPerLevel = 1 / Math.tan(slopeAngle * Math.PI / 180);
      const R = Math.max(0, Math.round(radiusPerLevel));

      const edges = [];
      const N = nodes.length;
      const SOURCE = N, SINK = N + 1;
      let totalPositive = 0;
      for (const n of nodes) { if (n.value > 0) totalPositive += n.value; }
      const INF = totalPositive + 1; // exceeds any possible flow — never the bottleneck (see construction note above)

      for (const n of nodes) {
        if (n.value > 0) edges.push({ u: SOURCE, v: n.idx, cap: n.value });
        else if (n.value < 0) edges.push({ u: n.idx, v: SINK, cap: -n.value });
        if (n.iz === grid.nz - 1) continue; // top of the modeled grid: already exposed, no predecessor
        for (let dx = -R; dx <= R; dx++) {
          for (let dy = -R; dy <= R; dy++) {
            if (dx * dx + dy * dy > R * R) continue;
            const above = byKey.get(`${n.ix + dx}_${n.iy + dy}_${n.iz + 1}`);
            if (above) edges.push({ u: n.idx, v: above.idx, cap: INF });
          }
        }
      }

      const { flow, reachable } = _maxFlowMinCut(N + 2, edges, SOURCE, SINK);
      const selected = nodes.filter((n) => reachable[n.idx]);
      const totalValue = Math.round((totalPositive - flow) * 100) / 100;

      let oreTonnes = 0, wasteTonnes = 0, containedMetal = 0;
      for (const n of selected) {
        if (n.processed) { oreTonnes += n.tonnage; containedMetal += n.tonnage * (n.grade / 100); }
        else wasteTonnes += n.tonnage;
      }
      const recoverableMetal = containedMetal * (recoveryPercent / 100);

      return {
        ok: true,
        result: {
          pitBlocks: selected.map((n) => ({ ix: n.ix, iy: n.iy, iz: n.iz, cx: n.cx, cy: n.cy, cz: n.cz, grade: n.grade, value: n.value, tonnage: n.tonnage, processed: n.processed })),
          blockCount: N, selectedCount: selected.length,
          totalValue,
          totalTonnesMined: Math.round(oreTonnes + wasteTonnes),
          oreTonnes: Math.round(oreTonnes), wasteTonnes: Math.round(wasteTonnes),
          containedMetal: Math.round(containedMetal * 100) / 100,
          recoverableMetal: Math.round(recoverableMetal * 100) / 100,
          stripRatio: oreTonnes > 0 ? Math.round((wasteTonnes / oreTonnes) * 100) / 100 : null,
          slopeAngle, blockSize, gridCapped,
          dimensions: { nx: grid.nx, ny: grid.ny, nz: grid.nz },
          algorithm: "maximum-weight-closure (Lerchs-Grossmann via Picard max-flow/min-cut)",
          economicParamsUsed: { metalPricePerTonne, recoveryPercent, miningCostPerTonne, processingCostPerTonne, densityTonM3 },
          defaultsUsed,
          disclosure: "Grades are inverse-distance-weighted ESTIMATES over an interpolated block model, not measured or drilled-out reserves. This pit shell is an economic optimization for mine-planning purposes only — it is NOT a JORC 2012 or NI 43-101 reserve/resource statement.",
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Grade-tonnage curve ─────────────────────────────────────────────
  // Classic mine-planning curve: for a sweep of cutoff grades, how much
  // tonnage remains and at what average grade. Built from block model.
  registerLensAction("mining", "grade-tonnage-curve", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      // reuse the block-model composites/grades via the registered handler.
      let holes = mnHoles(s, mnActor(ctx)).filter((h) => h.intervals.length > 0);
      if (params.siteId) holes = holes.filter((h) => h.siteId === params.siteId);
      const grades = [];
      const density = mnNum(params.densityTonM3) || 2.7;
      const blockSize = Math.max(2, mnNum(params.blockSize) || 15);
      const tonnesPerInterval = (iv) => (iv.to - iv.from) * blockSize * blockSize * density;
      let totalTonnes = 0;
      for (const h of holes) {for (const iv of h.intervals) {
        if (iv.assayGrade <= 0) continue;
        const t = tonnesPerInterval(iv);
        grades.push({ grade: iv.assayGrade, tonnes: t });
        totalTonnes += t;
      }}
      if (grades.length === 0) return { ok: true, result: { curve: [], note: "log positive-grade intervals first" } };
      const maxGrade = Math.max(...grades.map((g) => g.grade));
      const steps = 12;
      const curve = [];
      for (let i = 0; i <= steps; i++) {
        const cutoff = Math.round((maxGrade * i / steps) * 1000) / 1000;
        const above = grades.filter((g) => g.grade >= cutoff);
        const tonnes = above.reduce((n, g) => n + g.tonnes, 0);
        const metal = above.reduce((n, g) => n + g.tonnes * (g.grade / 100), 0);
        curve.push({
          cutoff,
          tonnes: Math.round(tonnes),
          avgGrade: tonnes > 0 ? Math.round((metal / tonnes) * 100 * 1000) / 1000 : 0,
          containedMetal: Math.round(metal),
          tonnagePercent: Math.round((tonnes / totalTonnes) * 1000) / 10,
        });
      }
      return { ok: true, result: { curve, totalTonnes: Math.round(totalTonnes), maxGrade, samples: grades.length } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Mine plan / pit design (bench layout + scheduling) ──────────────
  registerLensAction("mining", "pit-design", (ctx, _a, params = {}) => {
    try {
      const surfaceRL = mnNum(params.surfaceRL) || 100; // surface reduced level (m)
      const pitDepth = params.pitDepth == null || params.pitDepth === "" ? 120 : Number(params.pitDepth);
      if (!Number.isFinite(pitDepth) || pitDepth <= 0 || pitDepth > 5000) {
        return { ok: false, error: "invalid_input", message: "Pit depth must be a number of metres greater than 0." };
      }
      const benchHeight = Math.max(2, mnNum(params.benchHeight) || 15);
      const slopeAngle = Math.max(20, Math.min(75, mnNum(params.slopeAngle) || 45));
      const oreBottomWidth = Math.max(10, mnNum(params.bottomWidth) || 40);
      const density = mnNum(params.densityTonM3) || 2.7;
      // FIX-mining-007: targetStripRatio had no range check at all —
      // 1e12 was accepted and ore tonnage divided down to a silent 0.
      // A provided ratio must be > 0 and within the platform's standing
      // numeric ceiling (1e6); absent still defaults to 3.
      if (params.targetStripRatio != null && params.targetStripRatio !== "") {
        const sr = Number(params.targetStripRatio);
        if (!Number.isFinite(sr) || sr <= 0 || sr > 1e6) {
          return { ok: false, error: "invalid_input", message: "Target strip ratio must be greater than 0 and at most 1,000,000." };
        }
      }
      const stripRatio = mnNum(params.targetStripRatio) || 3;
      const benchCount = Math.ceil(pitDepth / benchHeight);
      const slopeRun = benchHeight / Math.tan(slopeAngle * Math.PI / 180);
      const benches = [];
      let totalVolume = 0;
      for (let i = 0; i < benchCount; i++) {
        const depthFromTop = (i + 1) * benchHeight;
        const rl = surfaceRL - depthFromTop;
        // each bench widens the pit outward by slopeRun per side.
        const halfWidth = oreBottomWidth / 2 + (benchCount - 1 - i) * slopeRun;
        const width = Math.round(halfWidth * 2);
        // prismatic shell volume of this bench ring (square pit approximation).
        const outer = halfWidth * 2, inner = Math.max(0, outer - 2 * slopeRun);
        const ringArea = outer * outer - inner * inner;
        const vol = ringArea * benchHeight;
        totalVolume += vol;
        benches.push({
          bench: i + 1, rl: Math.round(rl), depthFromTop, width,
          volumeM3: Math.round(vol),
          tonnage: Math.round(vol * density),
          slopeRun: Math.round(slopeRun * 10) / 10,
        });
      }
      const totalTonnage = Math.round(totalVolume * density);
      const oreTonnage = Math.round(totalTonnage / (stripRatio + 1));
      const wasteTonnage = totalTonnage - oreTonnage;
      return {
        ok: true,
        result: {
          benches, benchCount, benchHeight, slopeAngle,
          pitDepth, surfaceRL, pitBottomRL: surfaceRL - pitDepth,
          totalVolumeM3: Math.round(totalVolume),
          totalTonnage, oreTonnage, wasteTonnage,
          stripRatio,
          designClass: benchCount > 12 ? "deep-pit" : benchCount > 6 ? "medium-pit" : "shallow-pit",
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Production scheduling (haul cycles + daily targets) ─────────────
  function mnSchedules(s, u) {
    if (!(s.schedules instanceof Map)) s.schedules = new Map();
    if (!s.schedules.has(u)) s.schedules.set(u, []);
    return s.schedules.get(u);
  }
  registerLensAction("mining", "production-schedule", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const targetTonnage = Math.max(0, mnNum(params.targetTonnage) || 50000);
      const truckCount = Math.max(1, Math.round(mnNum(params.truckCount) || 6));
      const truckCapacity = Math.max(1, mnNum(params.truckCapacityTonnes) || 90);
      const cycleMinutes = Math.max(1, mnNum(params.haulCycleMinutes) || 22);
      const shiftHours = Math.max(1, Math.min(24, mnNum(params.shiftHours) || 12));
      const shiftsPerDay = Math.max(1, Math.min(3, Math.round(mnNum(params.shiftsPerDay) || 2)));
      const efficiency = Math.max(0.3, Math.min(1, mnNum(params.efficiency) || 0.78));
      const days = Math.max(1, Math.min(365, Math.round(mnNum(params.days) || 30)));
      const workMinutesPerDay = shiftHours * 60 * shiftsPerDay * efficiency;
      const cyclesPerTruckDay = workMinutesPerDay / cycleMinutes;
      const dailyCapacity = cyclesPerTruckDay * truckCount * truckCapacity;
      const dailyTarget = Math.min(dailyCapacity, targetTonnage / days);
      const daysToTarget = dailyCapacity > 0 ? Math.ceil(targetTonnage / dailyCapacity) : Infinity;
      const dailyPlan = [];
      let cumulative = 0;
      for (let d = 1; d <= days; d++) {
        const moved = Math.min(dailyTarget, targetTonnage - cumulative);
        cumulative += moved;
        dailyPlan.push({
          day: d,
          plannedTonnes: Math.round(moved),
          cumulativeTonnes: Math.round(cumulative),
          haulCycles: Math.round((moved / truckCapacity) || 0),
          percentComplete: Math.round((cumulative / targetTonnage) * 1000) / 10,
        });
        if (cumulative >= targetTonnage) break;
      }
      const schedule = {
        id: mnId("sch"), name: mnClean(params.name, 100) || "Production schedule",
        siteId: mnClean(params.siteId, 60) || null,
        targetTonnage, truckCount, truckCapacity, cycleMinutes,
        dailyCapacity: Math.round(dailyCapacity),
        dailyTarget: Math.round(dailyTarget),
        daysToTarget, feasible: daysToTarget <= days,
        utilizationPercent: Math.round((dailyTarget / dailyCapacity) * 1000) / 10,
        dailyPlan, createdAt: new Date().toISOString(),
      };
      if (params.save) { mnSchedules(s, mnActor(ctx)).push(schedule); saveMining(); }
      return { ok: true, result: { schedule } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "schedule-list", (ctx, _a, _p = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const schedules = mnSchedules(s, mnActor(ctx)).map((sc) => ({
        id: sc.id, name: sc.name, siteId: sc.siteId, targetTonnage: sc.targetTonnage,
        daysToTarget: sc.daysToTarget, feasible: sc.feasible, createdAt: sc.createdAt,
      }));
      return { ok: true, result: { schedules, count: schedules.length } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Equipment / fleet management ────────────────────────────────────
  function mnFleet(s, u) {
    if (!(s.fleet instanceof Map)) s.fleet = new Map();
    if (!s.fleet.has(u)) s.fleet.set(u, []);
    return s.fleet.get(u);
  }
  const EQUIP_KINDS = ["haul_truck", "excavator", "loader", "drill_rig", "dozer", "grader", "water_cart", "other"];
  const EQUIP_STATUS = ["operating", "standby", "maintenance", "breakdown"];

  registerLensAction("mining", "equipment-add", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const name = mnClean(params.name, 80);
      if (!name) return { ok: false, error: "equipment name required" };
      // Equipment may only be assigned to the caller's OWN site.
      const assignSiteId = mnClean(params.siteId, 60) || null;
      if (assignSiteId && !mnSites(s, mnActor(ctx)).some((x) => x.id === assignSiteId)) {
        return { ok: false, error: "site not found" };
      }
      const unit = {
        id: mnId("eq"), name,
        kind: EQUIP_KINDS.includes(params.kind) ? params.kind : "haul_truck",
        siteId: mnClean(params.siteId, 60) || null,
        status: EQUIP_STATUS.includes(params.status) ? params.status : "operating",
        engineHours: Math.max(0, mnNum(params.engineHours)),
        scheduledHours: Math.max(0, mnNum(params.scheduledHours) || 200),
        fuelLitres: Math.max(0, mnNum(params.fuelLitres)),
        nextServiceHours: Math.max(0, mnNum(params.nextServiceHours) || 500),
        createdAt: new Date().toISOString(),
      };
      mnFleet(s, mnActor(ctx)).push(unit); saveMining();
      return { ok: true, result: { unit } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "equipment-update", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const unit = mnFleet(s, mnActor(ctx)).find((u) => u.id === params.id);
      if (!unit) return { ok: false, error: "equipment not found" };
      if (params.name != null) {
        const nm = mnClean(params.name, 80);
        if (!nm) return { ok: false, error: "equipment name required" };
        unit.name = nm;
      }
      if (params.kind && EQUIP_KINDS.includes(params.kind)) unit.kind = params.kind;
      if (params.status && EQUIP_STATUS.includes(params.status)) unit.status = params.status;
      if (params.engineHours != null) unit.engineHours = Math.max(0, mnNum(params.engineHours));
      if (params.scheduledHours != null) unit.scheduledHours = Math.max(0, mnNum(params.scheduledHours));
      if (params.fuelLitres != null) unit.fuelLitres = Math.max(0, mnNum(params.fuelLitres));
      if (params.nextServiceHours != null) unit.nextServiceHours = Math.max(0, mnNum(params.nextServiceHours));
      saveMining();
      return { ok: true, result: { unit } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "equipment-delete", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const arr = mnFleet(s, mnActor(ctx));
      const i = arr.findIndex((u) => u.id === params.id);
      if (i < 0) return { ok: false, error: "equipment not found" };
      arr.splice(i, 1); saveMining();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("mining", "fleet-dashboard", (ctx, _a, _p = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const fleet = mnFleet(s, mnActor(ctx));
      const units = fleet.map((u) => {
        const utilization = u.scheduledHours > 0
          ? Math.round((u.engineHours / u.scheduledHours) * 1000) / 10 : 0;
        const hoursToService = Math.round((u.nextServiceHours - u.engineHours) * 10) / 10;
        return {
          id: u.id, name: u.name, kind: u.kind, status: u.status,
          engineHours: u.engineHours, utilization,
          scheduledHours: u.scheduledHours, nextServiceHours: u.nextServiceHours,
          fuelLitres: u.fuelLitres, hoursToService,
          serviceDue: hoursToService <= 0,
        };
      });
      const operating = units.filter((u) => u.status === "operating").length;
      const totalEngineHours = units.reduce((n, u) => n + u.engineHours, 0);
      const avgUtilization = units.length > 0
        ? Math.round((units.reduce((n, u) => n + u.utilization, 0) / units.length) * 10) / 10 : 0;
      return {
        ok: true,
        result: {
          units, fleetSize: units.length, operating,
          inMaintenance: units.filter((u) => u.status === "maintenance" || u.status === "breakdown").length,
          serviceDue: units.filter((u) => u.serviceDue).length,
          totalFuelLitres: units.reduce((n, u) => n + u.fuelLitres, 0),
          totalEngineHours: Math.round(totalEngineHours * 10) / 10,
          avgUtilization,
          availability: units.length > 0 ? Math.round((operating / units.length) * 1000) / 10 : 0,
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Reserve/resource practice estimate (NOT a JORC / NI 43-101 statement) ──
  registerLensAction("mining", "reserve-report", (ctx, _a, params = {}) => {
    try {
      const tonnage = Math.max(0, mnNum(params.tonnage));
      const avgGrade = Math.max(0, mnNum(params.avgGrade));
      const recovery = Math.max(0, Math.min(100, mnNum(params.recoveryPercent)));
      const metalPrice = Math.max(0, mnNum(params.metalPricePerTonne));
      // Categories and modifying factors must be entered by the user.
      // No fixed split (the old 35/45/20 drill-spacing default) is ever
      // presented as a statement.
      const cats = params.categories && typeof params.categories === "object" ? params.categories : {};
      const measuredPct = mnNum(params.measuredPct ?? cats.measuredPct ?? cats.measured);
      const indicatedPct = mnNum(params.indicatedPct ?? cats.indicatedPct ?? cats.indicated);
      const inferredPct = mnNum(params.inferredPct ?? cats.inferredPct ?? cats.inferred);
      const mf = params.modifyingFactors;
      const mfText = typeof mf === "string" ? mf.trim() : (mf && typeof mf === "object" ? Object.entries(mf).filter(([,v]) => String(v ?? "").trim()).map(([k,v]) => `${k}: ${v}`).join("; ") : "");
      const missing = [];
      if (!(tonnage > 0)) missing.push("tonnage");
      if (!(avgGrade > 0)) missing.push("avgGrade");
      if (![measuredPct, indicatedPct, inferredPct].every((n) => Number.isFinite(n) && n >= 0) || Math.abs(measuredPct + indicatedPct + inferredPct - 100) > 0.5) missing.push("categories (user-entered measured/indicated/inferred % summing to 100)");
      if (!mfText) missing.push("modifyingFactors (mining, processing, economic, legal/environmental factors you assessed)");
      if (!(recovery > 0)) missing.push("recoveryPercent");
      if (missing.length) return { ok: false, error: `Practice estimate needs your entered inputs — missing: ${missing.join(", ")}. No default category split is applied.`, result: { status: "NOT_COMPUTED", missing, statementLabel: "Practice estimate, not a JORC or NI 43-101 statement" } };
      const cat = (label, pct) => { const t = Math.round(tonnage * pct / 100); const metal = Math.round(t * (avgGrade / 100)); return { category: label, confidence: pct, userEnteredPct: pct, tonnage: t, avgGrade, containedMetal: metal, recoverableMetal: Math.round(metal * recovery / 100) }; };
      const resources = [cat("Measured (user-entered)", measuredPct), cat("Indicated (user-entered)", indicatedPct), cat("Inferred (user-entered)", inferredPct)];
      const provedTonnes = resources[0].tonnage, probableTonnes = resources[1].tonnage;
      const reserveTonnes = provedTonnes + probableTonnes;
      const reserveMetal = Math.round(reserveTonnes * (avgGrade / 100) * recovery / 100);
      return { ok: true, result: {
        statementLabel: "Practice estimate, not a JORC or NI 43-101 statement",
        code: "Practice estimate, not a JORC or NI 43-101 statement",
        disclaimer: "Arithmetic on your entered categories and modifying factors only. This is not a Competent/Qualified Person statement and must not be reported as one.",
        modifyingFactors: mfText,
        resources, totalResourceTonnes: tonnage,
        reserves: { proved: { category: "Proved-equivalent (from your Measured %)", tonnage: provedTonnes }, probable: { category: "Probable-equivalent (from your Indicated %)", tonnage: probableTonnes }, totalReserveTonnes: reserveTonnes, recoverableMetal: reserveMetal },
        recoverableMetalValue: metalPrice > 0 ? Math.round(reserveMetal * metalPrice) : null,
        recoverableMetalValueLabel: metalPrice > 0 ? `Recoverable metal value at $${metalPrice}/t metal price you entered (not in-situ value)` : "No metal price entered — no value computed",
        confidenceClass: "user-entered categories",
      } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── GIS pit/bench mapping layer ─────────────────────────────────────
  // Returns geo-referenced features (sites, drill collars, pit outline)
  // for a slippy-map layer.
  registerLensAction("mining", "gis-layer", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const u = mnActor(ctx);
      const sites = mnSites(s, u);
      const holes = mnHoles(s, u);
      const features = [];
      for (const site of sites) {
        if (site.lat == null || site.lng == null) continue;
        features.push({
          kind: "site", id: site.id, label: site.name,
          lat: site.lat, lng: site.lng,
          properties: { status: site.status, commodity: site.commodity, mineKind: site.kind },
        });
      }
      // Drill collars projected to lat/lng around a site if site has coords.
      const siteById = new Map(sites.map((x) => [x.id, x]));
      for (const h of holes) {
        const site = h.siteId ? siteById.get(h.siteId) : null;
        if (!site || site.lat == null || site.lng == null) continue;
        // offset collar metres → degrees (rough, equirectangular).
        const dLat = h.collarY / 111320;
        const dLng = h.collarX / (111320 * Math.cos(site.lat * Math.PI / 180) || 1);
        features.push({
          kind: "drillhole", id: h.id, label: h.name,
          lat: site.lat + dLat, lng: site.lng + dLng,
          properties: { totalDepth: h.totalDepth, intervals: h.intervals.length, dip: h.dip, azimuth: h.azimuth },
        });
      }
      return {
        ok: true,
        result: {
          features, count: features.length,
          sites: features.filter((f) => f.kind === "site").length,
          drillholes: features.filter((f) => f.kind === "drillhole").length,
          note: params.siteId ? "filtered" : "all-user-features",
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // Allow site-add to also carry coordinates (extends the GIS layer).
  registerLensAction("mining", "site-set-location", (ctx, _a, params = {}) => {
    try {
      const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const site = mnSites(s, mnActor(ctx)).find((x) => x.id === params.id);
      if (!site) return { ok: false, error: "site not found" };
      // FIX-mining-008: mnNum converts blank/missing to 0, so an empty
      // form silently placed the site at 0,0. Coordinates must be
      // present and finite (an explicit numeric 0 is a real
      // coordinate and still accepted).
      if (params.lat == null || params.lat === "" || params.lng == null || params.lng === "") {
        return { ok: false, error: "lat and lng are required" };
      }
      const lat = Number(params.lat), lng = Number(params.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng must be numbers" };
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { ok: false, error: "invalid lat/lng" };
      site.lat = lat; site.lng = lng; saveMining();
      return { ok: true, result: { site } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
}
