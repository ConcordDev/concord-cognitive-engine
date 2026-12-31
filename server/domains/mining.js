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
import { registerLensExportProvider } from "../lib/lens-export.js";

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
  const MINING_COMPLIANCE_CATEGORIES = ["air_quality_permit", "water_discharge_permit", "tailings_management",
    "land_disturbance_permit", "blasting_permit", "reclamation_bond", "other"];
  const MINING_COMPLIANCE_STATUSES = ["compliant", "violation", "pending_review"];
  const RECLAMATION_PHASES = ["not_started", "planning", "in_progress", "completed"];
  const RECLAMATION_BOND_STATUSES = ["not_posted", "posted", "released", "forfeited"];
  const LITHOLOGIES = ["overburden", "oxide", "transition", "fresh_ore", "waste", "fault", "vein", "host_rock"];
  const EQUIP_KINDS = ["haul_truck", "excavator", "loader", "drill_rig", "dozer", "grader", "water_cart", "other"];
  const EQUIP_STATUS = ["operating", "standby", "maintenance", "breakdown"];
  function mnHoles(s, u) {
    if (!(s.holes instanceof Map)) s.holes = new Map();
    if (!s.holes.has(u)) s.holes.set(u, []);
    return s.holes.get(u);
  }
  const mnDaysUntil = (dateStr) => {
    const t = new Date(String(dateStr) + "T00:00:00Z").getTime();
    if (Number.isNaN(t)) return null;
    return Math.floor((t - Date.now()) / 86400000);
  };
  function mnFleet(s, u) {
    if (!(s.fleet instanceof Map)) s.fleet = new Map();
    if (!s.fleet.has(u)) s.fleet.set(u, []);
    return s.fleet.get(u);
  }

  // ── Standing hardening (lens 18): strict/atomic UI writes ────────
  // No coercion: object text, string/bool numbers, bogus enums and
  // ghost refs refuse whole; updates validate every field before
  // mutating any. Legacy records reconcile on a clone in the board
  // (named in legacyIssues, stored byte-preserved).
  const RESERVED_IDS = new Set(["__proto__", "constructor", "toString"]);
  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const sErr = (error) => ({ ok: false, error, message: error });
  function sStr(v, max, label, required = false) {
    if (v == null) return required ? { error: `${label} required` } : { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text` };
    const value = v.trim();
    if (required && !value) return { error: `${label} required` };
    if (value.length > max) return { error: `${label} is too long (max ${max})` };
    return { value };
  }
  function sId(v, label, required = true) {
    const r = sStr(v, 80, label, required); if (r.error) return r;
    if (r.value && RESERVED_IDS.has(r.value)) return { error: `${label} is a reserved name` };
    return r;
  }
  function sNum(v, label, min, max) {
    if (v == null) return { value: null };
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
      {return { error: `${label} must be a number between ${min} and ${max}` };}
    return { value: v };
  }
  function sInt(v, label, min, max) {
    if (v == null) return { value: null };
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
      {return { error: `${label} must be a whole number between ${min} and ${max}` };}
    return { value: v };
  }
  function sEnum(v, allowed, label) {
    if (v == null) return { value: null };
    if (typeof v !== "string" || !allowed.includes(v))
      {return { error: `${label} must be one of: ${allowed.join(", ")}` };}
    return { value: v };
  }
  function sDate(v, label) {
    if (v == null || v === "") return { value: null };
    if (typeof v !== "string") return { error: `${label} must be a date (YYYY-MM-DD)` };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3])
      {return { error: `${label} must be a real date (YYYY-MM-DD)` };}
    return { value: v };
  }
  function sTs(v, label) {
    if (v == null) return { value: null };
    if (typeof v !== "string" || v.length > 64)
      {return { error: `${label} must be a timestamp string (max 64 characters)` };}
    return { value: v };
  }
  const SITE_STATUSES = ["active", "suspended", "closed", "reclamation"];
  const SEVERITIES = ["near_miss", "minor", "serious", "fatal"];
  // Clone-reconcile legacy records for board/export: invalid core
  // records are skipped and named; repairable fields are normalised
  // on the clone only. Stored records are never mutated here.
  // Every field import validates is clamped/truncated/skipped-and-
  // named here, so an export of reconciled legacy always reimports.
  const clampN = (v, min, max) => Math.min(max, Math.max(min, v));
  function legacyId(v) {
    return typeof v === "string" && v.trim() && v.trim().length <= 80
      && !RESERVED_IDS.has(v.trim()) ? v.trim() : null;
  }
  function legacyText(v, max, label, issues) {
    if (v == null) return null;
    if (typeof v !== "string") { issues.push(`legacy ${label} not text, shown empty`); return null; }
    const s = v.trim();
    if (s.length > max) { issues.push(`legacy ${label} truncated to ${max} characters for display/export`); return s.slice(0, max); }
    return s || null;
  }
  function legacyTs(v, label, issues) {
    if (v == null) return null;
    if (typeof v !== "string" || v.length > 64) {
      issues.push(`legacy ${label} timestamp invalid or over-long, dropped`); return null;
    }
    return v;
  }
  function legacyDate(v, label, issues) {
    if (v == null || v === "") return null;
    const r = sDate(v, label);
    if (r.error) { issues.push(`legacy ${label} invalid date, dropped`); return null; }
    return r.value;
  }
  function legacyNum(v, min, max, def, label, issues) {
    if (v == null) return def;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      issues.push(`legacy ${label} not a number, shown as ${def}`); return def;
    }
    if (v < min || v > max) {
      issues.push(`legacy ${label} ${v} outside ${min}..${max}, clamped for display/export`);
      return clampN(v, min, max);
    }
    return v;
  }
  function legacyRef(v, label, issues) {
    if (v == null || v === "") return null;
    const id = legacyId(v);
    if (!id) { issues.push(`legacy ${label} reference invalid, shown unassigned`); return null; }
    return id;
  }
  function cleanIncident(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    const date = isObj(x) ? legacyDate(x.date, "incident date", issues) : null;
    if (!isObj(x) || !id || !SEVERITIES.includes(x.severity)
      || typeof x.description !== "string" || !date) {
      issues.push("legacy incident record skipped (invalid id, severity, description or date)"); return null;
    }
    return { id, severity: x.severity,
      description: legacyText(x.description, 600, "incident description", issues) || "", date };
  }
  function cleanCompliance(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    if (!isObj(x) || !id
      || !MINING_COMPLIANCE_CATEGORIES.includes(x.category)
      || !MINING_COMPLIANCE_STATUSES.includes(x.status)) {
      issues.push("legacy compliance record skipped (invalid id, category or status)"); return null;
    }
    return { id, siteId: legacyRef(x.siteId, "compliance site", issues),
      category: x.category, status: x.status,
      permitNumber: legacyText(x.permitNumber, 80, "permit number", issues),
      issuingAgency: legacyText(x.issuingAgency, 120, "issuing agency", issues),
      inspectionDate: legacyDate(x.inspectionDate, "inspection date", issues),
      expiryDate: legacyDate(x.expiryDate, "permit expiry date", issues),
      notes: legacyText(x.notes, 600, "compliance notes", issues),
      createdAt: legacyTs(x.createdAt, "compliance createdAt", issues),
      updatedAt: legacyTs(x.updatedAt, "compliance updatedAt", issues) };
  }
  function cleanReclamation(x, issues) {
    if (x == null) return null;
    if (!isObj(x) || !RECLAMATION_PHASES.includes(x.phase)
      || !RECLAMATION_BOND_STATUSES.includes(x.bondStatus)) {
      issues.push("legacy reclamation record skipped (invalid phase or bond status)"); return null;
    }
    const acresDisturbed = legacyNum(x.acresDisturbed, 0, 1e9, 0, "acres disturbed", issues);
    let acresReclaimed = legacyNum(x.acresReclaimed, 0, 1e9, 0, "acres reclaimed", issues);
    if (acresReclaimed > acresDisturbed) {
      issues.push("legacy acres reclaimed exceeded acres disturbed, clamped to disturbed");
      acresReclaimed = acresDisturbed;
    }
    return { phase: x.phase, acresDisturbed, acresReclaimed,
      bondAmount: legacyNum(x.bondAmount, 0, 1e12, 0, "bond amount", issues),
      bondStatus: x.bondStatus,
      createdAt: legacyTs(x.createdAt, "reclamation createdAt", issues),
      updatedAt: legacyTs(x.updatedAt, "reclamation updatedAt", issues) };
  }
  function dedupeNested(list, label, issues) {
    const seen = new Set(); const out = [];
    for (const item of list) {
      if (seen.has(item.id)) { issues.push(`legacy duplicate ${label} id ${item.id} skipped`); continue; }
      seen.add(item.id); out.push(item);
    }
    return out;
  }
  function cleanSite(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    const name = isObj(x) ? legacyText(x.name, 160, "site name", issues) : null;
    if (!isObj(x) || !id || !name) {
      issues.push("legacy site record skipped (invalid id or name)"); return null;
    }
    if (!MINE_KINDS.includes(x.kind)) issues.push(`legacy site ${id}: kind reconciled to surface`);
    if (!SITE_STATUSES.includes(x.status)) issues.push(`legacy site ${id}: status reconciled to active`);
    const commodity = legacyText(x.commodity, 80, "commodity", issues);
    if (!commodity) issues.push(`legacy site ${id}: commodity reconciled to ore`);
    let lat = legacyNum(x.lat, -90, 90, null, "latitude", issues);
    let lng = legacyNum(x.lng, -180, 180, null, "longitude", issues);
    if ((lat == null) !== (lng == null)) {
      issues.push(`legacy site ${id}: incomplete latitude/longitude pair, location dropped`);
      lat = null; lng = null;
    }
    const out = { id, name,
      kind: MINE_KINDS.includes(x.kind) ? x.kind : "surface",
      commodity: commodity || "ore",
      status: SITE_STATUSES.includes(x.status) ? x.status : "active",
      productionTonnes: legacyNum(x.productionTonnes, 0, 1e12, 0, "production tonnes", issues),
      incidents: [], complianceRecords: [], lat, lng,
      importedFrom: legacyRef(x.importedFrom, "site imported-from", issues),
      createdAt: legacyTs(x.createdAt, "site createdAt", issues) };
    for (const [key, clean, label] of [["incidents", cleanIncident, "incident"],
      ["complianceRecords", cleanCompliance, "compliance record"]]) {
      if (Array.isArray(x[key])) {
        if (x[key].length > 500) issues.push(`legacy site ${id}: ${label}s over 500, extras not shown/exported`);
        out[key] = dedupeNested(x[key].slice(0, 500).map((i) => clean(i, issues)).filter(Boolean), label, issues);
      } else if (x[key] != null) issues.push(`legacy site ${id}: ${label}s not a list, shown empty`);
    }
    out.reclamation = cleanReclamation(x.reclamation, issues);
    return out;
  }
  function cleanInterval(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    if (!isObj(x) || !id
      || ![x.from, x.to, x.assayGrade].every((n) => typeof n === "number" && Number.isFinite(n))
      || !LITHOLOGIES.includes(x.lithology)) {
      issues.push("legacy interval record skipped (invalid shape)"); return null;
    }
    const from = legacyNum(x.from, 0, 1e6, 0, "interval from", issues);
    const to = legacyNum(x.to, 0, 1e6, 0, "interval to", issues);
    if (to <= from) { issues.push("legacy interval skipped ('to' does not exceed 'from')"); return null; }
    return { id, from, to, lithology: x.lithology,
      assayGrade: legacyNum(x.assayGrade, 0, 1e6, 0, "assay grade", issues),
      recovery: legacyNum(x.recovery, 0, 100, 100, "interval recovery", issues) };
  }
  function cleanHole(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    const name = isObj(x) ? legacyText(x.name, 80, "drill-hole name", issues) : null;
    if (!isObj(x) || !id || !name
      || ![x.collarX, x.collarY, x.collarZ, x.azimuth, x.dip, x.totalDepth]
        .every((n) => n == null || (typeof n === "number" && Number.isFinite(n)))) {
      issues.push("legacy drill-hole record skipped (invalid shape)"); return null;
    }
    const out = { id, name,
      siteId: legacyRef(x.siteId, "drill-hole site", issues),
      collarX: legacyNum(x.collarX, -1e7, 1e7, 0, "collar X", issues),
      collarY: legacyNum(x.collarY, -1e7, 1e7, 0, "collar Y", issues),
      collarZ: legacyNum(x.collarZ, -1e5, 1e5, 0, "collar RL", issues),
      azimuth: legacyNum(x.azimuth, 0, 360, 0, "azimuth", issues),
      dip: legacyNum(x.dip, -90, 90, -90, "dip", issues),
      totalDepth: legacyNum(x.totalDepth, 0, 1e6, 0, "total depth", issues),
      intervals: [],
      importedFrom: legacyRef(x.importedFrom, "drill-hole imported-from", issues),
      createdAt: legacyTs(x.createdAt, "drill-hole createdAt", issues) };
    if (Array.isArray(x.intervals)) {
      if (x.intervals.length > 2000) issues.push(`legacy hole ${id}: intervals over 2000, extras not shown/exported`);
      out.intervals = dedupeNested(x.intervals.slice(0, 2000)
        .map((iv) => cleanInterval(iv, issues)).filter(Boolean), "interval", issues);
    } else if (x.intervals != null) issues.push(`legacy hole ${id}: intervals not a list, shown empty`);
    return out;
  }
  function cleanSchedule(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    const name = isObj(x) ? legacyText(x.name, 100, "schedule name", issues) : null;
    if (!isObj(x) || !id || !name
      || typeof x.targetTonnage !== "number" || !Number.isFinite(x.targetTonnage)) {
      issues.push("legacy schedule record skipped (invalid shape)"); return null;
    }
    if (x.feasible != null && typeof x.feasible !== "boolean")
      {issues.push("legacy schedule feasible flag invalid, shown as not feasible");}
    let dailyPlan = [];
    if (Array.isArray(x.dailyPlan)) {
      if (x.dailyPlan.length > 366) issues.push("legacy daily plan over 366 days, extras not shown/exported");
      dailyPlan = x.dailyPlan.slice(0, 366).filter((d) => {
        if (!isObj(d)) { issues.push("legacy daily-plan entry skipped (invalid shape)"); return false; }
        return true;
      }).map((d) => ({
        day: legacyNum(d.day, 0, 10000, 0, "daily-plan day", issues),
        plannedTonnes: legacyNum(d.plannedTonnes, 0, 1e12, 0, "daily-plan planned tonnes", issues),
        cumulativeTonnes: legacyNum(d.cumulativeTonnes, 0, 1e12, 0, "daily-plan cumulative tonnes", issues),
        haulCycles: legacyNum(d.haulCycles, 0, 1e9, 0, "daily-plan haul cycles", issues),
        percentComplete: legacyNum(d.percentComplete, 0, 1000, 0, "daily-plan percent complete", issues) }));
    } else if (x.dailyPlan != null) issues.push("legacy daily plan not a list, shown empty");
    return { id, name, siteId: legacyRef(x.siteId, "schedule site", issues),
      targetTonnage: legacyNum(x.targetTonnage, 0.0001, 1e12, 0.0001, "target tonnes", issues),
      truckCount: legacyNum(x.truckCount, 0, 10000, 0, "truck count", issues),
      truckCapacity: legacyNum(x.truckCapacity, 0, 1e6, 0, "truck capacity", issues),
      cycleMinutes: legacyNum(x.cycleMinutes, 0, 100000, 0, "cycle minutes", issues),
      shiftHours: legacyNum(x.shiftHours, 0, 24, 12, "shift hours", issues),
      shiftsPerDay: legacyNum(x.shiftsPerDay, 0, 3, 2, "shifts per day", issues),
      efficiency: legacyNum(x.efficiency, 0, 1, 0.8, "efficiency", issues),
      days: legacyNum(x.days, 0, 365, 30, "schedule days", issues),
      dailyCapacity: legacyNum(x.dailyCapacity, 0, 1e12, 0, "daily capacity", issues),
      dailyTarget: legacyNum(x.dailyTarget, 0, 1e12, 0, "daily target", issues),
      daysToTarget: legacyNum(x.daysToTarget, 0, 1e6, 0, "days to target", issues),
      feasible: x.feasible === true,
      utilizationPercent: legacyNum(x.utilizationPercent, 0, 1000, 0, "utilization percent", issues),
      dailyPlan,
      importedFrom: legacyRef(x.importedFrom, "schedule imported-from", issues),
      createdAt: legacyTs(x.createdAt, "schedule createdAt", issues) };
  }
  function cleanEquipment(x, issues) {
    const id = isObj(x) ? legacyId(x.id) : null;
    const name = isObj(x) ? legacyText(x.name, 80, "equipment name", issues) : null;
    if (!isObj(x) || !id || !name) {
      issues.push("legacy equipment record skipped (invalid shape)"); return null;
    }
    if (!EQUIP_KINDS.includes(x.kind)) issues.push(`legacy equipment ${id}: kind reconciled to haul_truck`);
    if (!EQUIP_STATUS.includes(x.status)) issues.push(`legacy equipment ${id}: status reconciled to operating`);
    return { id, name,
      kind: EQUIP_KINDS.includes(x.kind) ? x.kind : "haul_truck",
      siteId: legacyRef(x.siteId, "equipment site", issues),
      status: EQUIP_STATUS.includes(x.status) ? x.status : "operating",
      engineHours: legacyNum(x.engineHours, 0, 1e9, 0, "engine hours", issues),
      scheduledHours: legacyNum(x.scheduledHours, 0, 1e9, 200, "scheduled hours", issues),
      fuelLitres: legacyNum(x.fuelLitres, 0, 1e9, 0, "fuel litres", issues),
      nextServiceHours: legacyNum(x.nextServiceHours, 0, 1e9, 500, "next service hours", issues),
      importedFrom: legacyRef(x.importedFrom, "equipment imported-from", issues),
      createdAt: legacyTs(x.createdAt, "equipment createdAt", issues) };
  }

  registerLensAction("mining", "site-add", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Site details must be an object");
    const nameR = sStr(params.name, 160, "Site name", true); if (nameR.error) return sErr(nameR.error);
    const kindR = sEnum(params.kind, MINE_KINDS, "Site kind"); if (kindR.error) return sErr(kindR.error);
    const comR = sStr(params.commodity, 80, "Commodity"); if (comR.error) return sErr(comR.error);
    const prodR = sNum(params.productionTonnes, "Production tonnes", 0, 1e12); if (prodR.error) return sErr(prodR.error);
    const draft = { name: nameR.value, kind: kindR.value || "surface",
      commodity: comR.value || "ore", productionTonnes: prodR.value ?? 0 };
    const issues = [];
    const existing = mnSites(s, mnActor(ctx)).map((x) => cleanSite(x, issues)).filter(Boolean)
      .find((x) => x.name === draft.name && x.kind === draft.kind
        && x.commodity === draft.commodity && x.productionTonnes === draft.productionTonnes);
    if (existing) {return { ok: true, result: { site: existing, deduped: true,
      note: `Site “${existing.name}” is already recorded exactly like that — no duplicate made.` } };}
    const site = { id: mnId("ms"), ...draft, status: "active", incidents: [],
      complianceRecords: [], createdAt: new Date().toISOString() };
    mnSites(s, mnActor(ctx)).push(site); saveMining();
    return { ok: true, result: { site, deduped: false } };
  });
  registerLensAction("mining", "site-list", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    const sites = mnSites(s, mnActor(ctx)).map((x) => cleanSite(x, issues)).filter(Boolean)
      .map((x) => ({ ...x, incidentCount: x.incidents.length }));
    return { ok: true, result: { sites, count: sites.length, legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "site-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Site update must be an object");
    const idR = sId(params.id, "Site"); if (idR.error) return sErr(idR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === idR.value);
    if (!site) return { ok: false, error: "site not found" };
    const patch = {};
    if (params.name != null) { const r = sStr(params.name, 160, "Site name", true); if (r.error) return sErr(r.error); patch.name = r.value; }
    if (params.kind != null) { const r = sEnum(params.kind, MINE_KINDS, "Site kind"); if (r.error) return sErr(r.error); patch.kind = r.value; }
    if (params.commodity != null) { const r = sStr(params.commodity, 80, "Commodity"); if (r.error) return sErr(r.error); patch.commodity = r.value || "ore"; }
    if (params.status != null) { const r = sEnum(params.status, SITE_STATUSES, "Site status"); if (r.error) return sErr(r.error); patch.status = r.value; }
    if (params.productionTonnes != null) { const r = sNum(params.productionTonnes, "Production tonnes", 0, 1e12); if (r.error) return sErr(r.error); patch.productionTonnes = r.value; }
    Object.assign(site, patch); saveMining();
    return { ok: true, result: { site: cleanSite(site, []) || site } };
  });
  registerLensAction("mining", "site-delete", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const idR = sId(params?.id, "Site"); if (idR.error) return sErr(idR.error);
    const userId = mnActor(ctx);
    const arr = mnSites(s, userId);
    const i = arr.findIndex((x) => isObj(x) && x.id === idR.value);
    if (i < 0) return { ok: false, error: "site not found" };
    arr.splice(i, 1);
    // Delete cleanup: holes/equipment/schedules stay, unassigned;
    // calendar receipts for the site are cleared.
    for (const h of mnHoles(s, userId)) if (isObj(h) && h.siteId === idR.value) h.siteId = null;
    for (const u of mnFleet(s, userId)) if (isObj(u) && u.siteId === idR.value) u.siteId = null;
    for (const sc of mnSchedules(s, userId)) if (isObj(sc) && sc.siteId === idR.value) sc.siteId = null;
    if (s.sectionReceipts instanceof Map) {
      for (const k of [...s.sectionReceipts.keys()])
        {if (k.includes(`:${idR.value}:`)) s.sectionReceipts.delete(k);}
    }
    saveMining();
    return { ok: true, result: { deleted: idR.value } };
  });
  registerLensAction("mining", "incident-log", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Incident details must be an object");
    const siteR = sId(params.siteId, "Site"); if (siteR.error) return sErr(siteR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === siteR.value);
    if (!site) return { ok: false, error: "site not found" };
    const sevR = sEnum(params.severity, SEVERITIES, "Incident severity"); if (sevR.error) return sErr(sevR.error);
    const descR = sStr(params.description, 600, "Incident description"); if (descR.error) return sErr(descR.error);
    const dateR = sDate(params.date, "Incident date"); if (dateR.error) return sErr(dateR.error);
    const draft = { severity: sevR.value || "minor", description: descR.value,
      date: dateR.value || new Date().toISOString().slice(0, 10) };
    if (!Array.isArray(site.incidents)) site.incidents = [];
    const issues = [];
    const existing = site.incidents.map((x) => cleanIncident(x, issues)).filter(Boolean)
      .find((x) => x.severity === draft.severity && x.description === draft.description && x.date === draft.date);
    if (existing) {return { ok: true, result: { incident: existing, deduped: true,
      note: "That incident is already recorded exactly like that — no duplicate made." } };}
    const inc = { id: mnId("inc"), ...draft };
    site.incidents.push(inc); saveMining();
    return { ok: true, result: { incident: inc, deduped: false } };
  });
  registerLensAction("mining", "mining-dashboard", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    const sites = mnSites(s, mnActor(ctx)).map((x) => cleanSite(x, issues)).filter(Boolean);
    const incidents = sites.flatMap((x) => x.incidents);
    return { ok: true, result: { sites: sites.length, active: sites.filter((x) => x.status === "active").length,
      totalProduction: sites.reduce((n, x) => n + x.productionTonnes, 0), incidents: incidents.length,
      seriousIncidents: incidents.filter((i) => i.severity === "serious" || i.severity === "fatal").length,
      legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "compliance-log", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Compliance details must be an object");
    const siteR = sId(params.siteId, "Site"); if (siteR.error) return sErr(siteR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === siteR.value);
    if (!site) return { ok: false, error: "site not found" };
    const catR = sEnum(params.category, MINING_COMPLIANCE_CATEGORIES, "Compliance category"); if (catR.error || !catR.value) return sErr(catR.error || "Compliance category required");
    const stR = sEnum(params.status, MINING_COMPLIANCE_STATUSES, "Compliance status"); if (stR.error || !stR.value) return sErr(stR.error || "Compliance status required");
    const permitR = sStr(params.permitNumber, 80, "Permit number"); if (permitR.error) return sErr(permitR.error);
    const agencyR = sStr(params.issuingAgency, 120, "Issuing agency"); if (agencyR.error) return sErr(agencyR.error);
    const inspR = sDate(params.inspectionDate, "Inspection date"); if (inspR.error) return sErr(inspR.error);
    const expR = sDate(params.expiryDate, "Permit expiry"); if (expR.error) return sErr(expR.error);
    const notesR = sStr(params.notes, 600, "Compliance notes"); if (notesR.error) return sErr(notesR.error);
    const draft = { category: catR.value, status: stR.value,
      permitNumber: permitR.value || null, issuingAgency: agencyR.value || null,
      inspectionDate: inspR.value || new Date().toISOString().slice(0, 10),
      expiryDate: expR.value, notes: notesR.value || null };
    if (!Array.isArray(site.complianceRecords)) site.complianceRecords = [];
    const issues = [];
    const existing = site.complianceRecords.map((x) => cleanCompliance(x, issues)).filter(Boolean)
      .find((x) => x.category === draft.category && x.status === draft.status
        && x.permitNumber === draft.permitNumber && x.issuingAgency === draft.issuingAgency
        && x.expiryDate === draft.expiryDate && x.notes === draft.notes
        && x.inspectionDate === draft.inspectionDate);
    if (existing) {return { ok: true, result: { record: existing, deduped: true,
      note: "That compliance record is already recorded exactly like that — no duplicate made." } };}
    const record = { id: mnId("cmp"), siteId: site.id, ...draft,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    site.complianceRecords.push(record); saveMining();
    return { ok: true, result: { record, deduped: false } };
  });
  registerLensAction("mining", "compliance-list", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    let sites = mnSites(s, mnActor(ctx)).map((x) => cleanSite(x, issues)).filter(Boolean);
    if (params?.siteId) {
      const site = sites.find((x) => x.id === params.siteId);
      if (!site) return { ok: false, error: "site not found" };
      sites = [site];
    }
    const records = sites.flatMap((site) => site.complianceRecords.map((r) => {
      const daysUntilExpiry = r.expiryDate ? mnDaysUntil(r.expiryDate) : null;
      return { ...r, siteId: site.id, siteName: site.name,
        isOverdue: daysUntilExpiry != null && daysUntilExpiry < 0, daysUntilExpiry };
    }));
    const byCategory = {};
    let violationCount = 0, overdueCount = 0;
    for (const r of records) {
      byCategory[r.category] = (byCategory[r.category] || 0) + 1;
      if (r.status === "violation") violationCount++;
      if (r.isOverdue) overdueCount++;
    }
    return { ok: true, result: { records, count: records.length, violationCount, overdueCount, byCategory,
      legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "compliance-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Compliance update must be an object");
    const siteR = sId(params.siteId, "Site"); if (siteR.error) return sErr(siteR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === siteR.value);
    if (!site) return { ok: false, error: "site not found" };
    const idR = sId(params.id, "Compliance record"); if (idR.error) return sErr(idR.error);
    if (!Array.isArray(site.complianceRecords)) site.complianceRecords = [];
    const record = site.complianceRecords.find((r) => isObj(r) && r.id === idR.value);
    if (!record) return { ok: false, error: "compliance record not found" };
    const patch = {};
    if (params.category != null) { const r = sEnum(params.category, MINING_COMPLIANCE_CATEGORIES, "Compliance category"); if (r.error) return sErr(r.error); patch.category = r.value; }
    if (params.status != null) { const r = sEnum(params.status, MINING_COMPLIANCE_STATUSES, "Compliance status"); if (r.error) return sErr(r.error); patch.status = r.value; }
    if (params.permitNumber != null) { const r = sStr(params.permitNumber, 80, "Permit number"); if (r.error) return sErr(r.error); patch.permitNumber = r.value || null; }
    if (params.issuingAgency != null) { const r = sStr(params.issuingAgency, 120, "Issuing agency"); if (r.error) return sErr(r.error); patch.issuingAgency = r.value || null; }
    if (params.inspectionDate != null) { const r = sDate(params.inspectionDate, "Inspection date"); if (r.error || !r.value) return sErr(r.error || "Inspection date required"); patch.inspectionDate = r.value; }
    if (params.expiryDate != null) { const r = sDate(params.expiryDate, "Permit expiry"); if (r.error) return sErr(r.error); patch.expiryDate = r.value; }
    if (params.notes != null) { const r = sStr(params.notes, 600, "Compliance notes"); if (r.error) return sErr(r.error); patch.notes = r.value || null; }
    Object.assign(record, patch, { updatedAt: new Date().toISOString() }); saveMining();
    return { ok: true, result: { record: cleanCompliance(record, []) || record } };
  });
  registerLensAction("mining", "reclamation-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Reclamation details must be an object");
    const siteR = sId(params.siteId, "Site"); if (siteR.error) return sErr(siteR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === siteR.value);
    if (!site) return { ok: false, error: "site not found" };
    const phaseR = sEnum(params.phase, RECLAMATION_PHASES, "Reclamation phase"); if (phaseR.error) return sErr(phaseR.error);
    const bondR = sEnum(params.bondStatus, RECLAMATION_BOND_STATUSES, "Bond status"); if (bondR.error) return sErr(bondR.error);
    const distR = sNum(params.acresDisturbed, "Acres disturbed", 0, 1e9); if (distR.error) return sErr(distR.error);
    const reclR = sNum(params.acresReclaimed, "Acres reclaimed", 0, 1e9); if (reclR.error) return sErr(reclR.error);
    const amtR = sNum(params.bondAmount, "Bond amount", 0, 1e12); if (amtR.error) return sErr(amtR.error);
    const current = cleanReclamation(site.reclamation, []) || {
      phase: "not_started", acresDisturbed: 0, acresReclaimed: 0,
      bondAmount: 0, bondStatus: "not_posted", createdAt: new Date().toISOString() };
    const next = { ...current,
      phase: phaseR.value ?? current.phase, bondStatus: bondR.value ?? current.bondStatus,
      acresDisturbed: distR.value ?? current.acresDisturbed,
      acresReclaimed: reclR.value ?? current.acresReclaimed,
      bondAmount: amtR.value ?? current.bondAmount };
    if (next.acresReclaimed > next.acresDisturbed)
      {return sErr("Acres reclaimed cannot exceed acres disturbed — nothing was saved");}
    next.updatedAt = new Date().toISOString();
    site.reclamation = next; saveMining();
    return { ok: true, result: { reclamation: next } };
  });
  registerLensAction("mining", "reclamation-list", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    const sites = mnSites(s, mnActor(ctx)).map((x) => cleanSite(x, issues)).filter(Boolean);
    const entries = sites
      .filter((site) => site.reclamation || site.status === "reclamation")
      .map((site) => {
        const r = site.reclamation || { phase: "not_started", acresDisturbed: 0,
          acresReclaimed: 0, bondAmount: 0, bondStatus: "not_posted" };
        const reclamationPercent = r.acresDisturbed > 0
          ? Math.round((r.acresReclaimed / r.acresDisturbed) * 100) : 0;
        return { siteId: site.id, siteName: site.name, reclamation: r, reclamationPercent };
      });
    return { ok: true, result: { sites: entries, count: entries.length,
      legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "drillhole-add", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Drill-hole details must be an object");
    const nameR = sStr(params.name, 80, "Drill-hole name", true); if (nameR.error) return sErr(nameR.error);
    const siteR = sId(params.siteId, "Site", false); if (siteR.error) return sErr(siteR.error);
    if (siteR.value && !mnSites(s, mnActor(ctx)).some((x) => isObj(x) && x.id === siteR.value))
      {return { ok: false, error: "site not found" };}
    const nums = {};
    for (const [k, label, min, max] of [["collarX", "Collar X", -1e7, 1e7], ["collarY", "Collar Y", -1e7, 1e7],
      ["collarZ", "Collar RL", -1e5, 1e5], ["azimuth", "Azimuth", 0, 360],
      ["dip", "Dip", -90, 90], ["totalDepth", "Total depth", 0, 1e6]]) {
      const r = sNum(params[k], label, min, max); if (r.error) return sErr(r.error); nums[k] = r.value;
    }
    const draft = { name: nameR.value, siteId: siteR.value || null,
      collarX: nums.collarX ?? 0, collarY: nums.collarY ?? 0, collarZ: nums.collarZ ?? 0,
      azimuth: nums.azimuth ?? 0, dip: nums.dip ?? -90, totalDepth: nums.totalDepth ?? 0 };
    const issues = [];
    const existing = mnHoles(s, mnActor(ctx)).map((x) => cleanHole(x, issues)).filter(Boolean)
      .find((x) => x.name === draft.name && x.siteId === draft.siteId
        && x.collarX === draft.collarX && x.collarY === draft.collarY && x.collarZ === draft.collarZ
        && x.azimuth === draft.azimuth && x.dip === draft.dip && x.totalDepth === draft.totalDepth);
    if (existing) {return { ok: true, result: { hole: existing, deduped: true,
      note: `Drill hole “${existing.name}” is already collared exactly like that — no duplicate made.` } };}
    const hole = { id: mnId("dh"), ...draft, intervals: [], createdAt: new Date().toISOString() };
    mnHoles(s, mnActor(ctx)).push(hole); saveMining();
    return { ok: true, result: { hole, deduped: false } };
  });
  registerLensAction("mining", "drillhole-list", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    let holes = mnHoles(s, mnActor(ctx)).map((x) => cleanHole(x, issues)).filter(Boolean);
    if (params?.siteId) holes = holes.filter((h) => h.siteId === params.siteId);
    const out = holes.map((h) => ({ ...h, intervalCount: h.intervals.length,
      loggedDepth: h.intervals.reduce((m, iv) => Math.max(m, iv.to), 0) }));
    return { ok: true, result: { holes: out, count: out.length,
      legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "drillhole-log-interval", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Interval details must be an object");
    const holeR = sId(params.holeId, "Drill hole"); if (holeR.error) return sErr(holeR.error);
    const hole = mnHoles(s, mnActor(ctx)).find((h) => isObj(h) && h.id === holeR.value);
    if (!hole) return { ok: false, error: "drill-hole not found" };
    const fromR = sNum(params.from, "Interval from", 0, 1e6); if (fromR.error || fromR.value == null) return sErr(fromR.error || "Interval from required");
    const toR = sNum(params.to, "Interval to", 0, 1e6); if (toR.error || toR.value == null) return sErr(toR.error || "Interval to required");
    if (toR.value <= fromR.value) return sErr("Interval 'to' must exceed 'from' — nothing was saved");
    const lithR = sEnum(params.lithology, LITHOLOGIES, "Lithology"); if (lithR.error) return sErr(lithR.error);
    const gradeR = sNum(params.assayGrade, "Assay grade", 0, 1e6); if (gradeR.error) return sErr(gradeR.error);
    const recR = sNum(params.recovery, "Recovery", 0, 100); if (recR.error) return sErr(recR.error);
    const draft = { from: fromR.value, to: toR.value, lithology: lithR.value || "host_rock",
      assayGrade: gradeR.value ?? 0, recovery: recR.value ?? 100 };
    if (!Array.isArray(hole.intervals)) hole.intervals = [];
    const issues = [];
    const existing = hole.intervals.map((x) => cleanInterval(x, issues)).filter(Boolean)
      .find((x) => x.from === draft.from && x.to === draft.to && x.lithology === draft.lithology
        && x.assayGrade === draft.assayGrade && x.recovery === draft.recovery);
    if (existing) {return { ok: true, result: { interval: existing, holeId: hole.id, deduped: true,
      note: "That interval is already saved exactly like that — no duplicate made." } };}
    const iv = { id: mnId("iv"), ...draft };
    hole.intervals.push(iv);
    hole.intervals.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    saveMining();
    return { ok: true, result: { interval: iv, holeId: hole.id, deduped: false } };
  });
  registerLensAction("mining", "drillhole-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Drill-hole update must be an object");
    const idR = sId(params.id, "Drill hole"); if (idR.error) return sErr(idR.error);
    const hole = mnHoles(s, mnActor(ctx)).find((h) => isObj(h) && h.id === idR.value);
    if (!hole) return { ok: false, error: "drill-hole not found" };
    const patch = {};
    if (params.name != null) { const r = sStr(params.name, 80, "Drill-hole name", true); if (r.error) return sErr(r.error); patch.name = r.value; }
    if (params.siteId !== undefined) {
      const r = sId(params.siteId, "Site", false); if (r.error) return sErr(r.error);
      if (r.value && !mnSites(s, mnActor(ctx)).some((x) => isObj(x) && x.id === r.value))
        {return { ok: false, error: "site not found" };}
      patch.siteId = r.value || null;
    }
    for (const [k, label, min, max] of [["collarX", "Collar X", -1e7, 1e7], ["collarY", "Collar Y", -1e7, 1e7],
      ["collarZ", "Collar RL", -1e5, 1e5], ["azimuth", "Azimuth", 0, 360],
      ["dip", "Dip", -90, 90], ["totalDepth", "Total depth", 0, 1e6]]) {
      if (params[k] != null) { const r = sNum(params[k], label, min, max); if (r.error) return sErr(r.error); patch[k] = r.value; }
    }
    Object.assign(hole, patch); saveMining();
    return { ok: true, result: { hole: cleanHole(hole, []) || hole } };
  });
  registerLensAction("mining", "drillhole-update-interval", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Interval update must be an object");
    const holeR = sId(params.holeId, "Drill hole"); if (holeR.error) return sErr(holeR.error);
    const hole = mnHoles(s, mnActor(ctx)).find((h) => isObj(h) && h.id === holeR.value);
    if (!hole) return { ok: false, error: "drill-hole not found" };
    const ivR = sId(params.intervalId, "Interval"); if (ivR.error) return sErr(ivR.error);
    if (!Array.isArray(hole.intervals)) hole.intervals = [];
    const iv = hole.intervals.find((x) => isObj(x) && x.id === ivR.value);
    if (!iv) return { ok: false, error: "interval not found" };
    const patch = {};
    if (params.from != null) { const r = sNum(params.from, "Interval from", 0, 1e6); if (r.error) return sErr(r.error); patch.from = r.value; }
    if (params.to != null) { const r = sNum(params.to, "Interval to", 0, 1e6); if (r.error) return sErr(r.error); patch.to = r.value; }
    const from = patch.from ?? iv.from, to = patch.to ?? iv.to;
    if (!(typeof from === "number" && typeof to === "number" && to > from))
      {return sErr("Interval 'to' must exceed 'from' — nothing was saved");}
    if (params.lithology != null) { const r = sEnum(params.lithology, LITHOLOGIES, "Lithology"); if (r.error) return sErr(r.error); patch.lithology = r.value; }
    if (params.assayGrade != null) { const r = sNum(params.assayGrade, "Assay grade", 0, 1e6); if (r.error) return sErr(r.error); patch.assayGrade = r.value; }
    if (params.recovery != null) { const r = sNum(params.recovery, "Recovery", 0, 100); if (r.error) return sErr(r.error); patch.recovery = r.value; }
    Object.assign(iv, patch);
    hole.intervals.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    saveMining();
    return { ok: true, result: { interval: cleanInterval(iv, []) || iv, holeId: hole.id } };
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
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Schedule details must be an object");
    const nameR = sStr(params.name, 100, "Schedule name"); if (nameR.error) return sErr(nameR.error);
    const siteR = sId(params.siteId, "Site", false); if (siteR.error) return sErr(siteR.error);
    if (siteR.value && !mnSites(s, mnActor(ctx)).some((x) => isObj(x) && x.id === siteR.value))
      {return { ok: false, error: "site not found" };}
    if (params.save != null && typeof params.save !== "boolean") return sErr("Save must be true or false");
    const spec = [["targetTonnage", "Target tonnes", 0.0001, 1e12, 50000, false],
      ["truckCount", "Truck count", 1, 10000, 6, true],
      ["truckCapacityTonnes", "Truck capacity", 0.0001, 1e6, 90, false],
      ["haulCycleMinutes", "Haul cycle minutes", 0.0001, 100000, 22, false],
      ["shiftHours", "Shift hours", 0.0001, 24, 12, false],
      ["shiftsPerDay", "Shifts per day", 1, 3, 2, true],
      ["efficiency", "Efficiency", 0.0001, 1, 0.78, false],
      ["days", "Schedule days", 1, 365, 30, true]];
    const v = {};
    for (const [k, label, min, max, def, isInt] of spec) {
      const r = isInt ? sInt(params[k], label, min, max) : sNum(params[k], label, min, max);
      if (r.error) return sErr(r.error); v[k] = r.value ?? def;
    }
    const workMinutesPerDay = v.shiftHours * 60 * v.shiftsPerDay * v.efficiency;
    const dailyCapacity = (workMinutesPerDay / v.haulCycleMinutes) * v.truckCount * v.truckCapacityTonnes;
    const dailyTarget = Math.min(dailyCapacity, v.targetTonnage / v.days);
    const daysToTarget = dailyCapacity > 0 ? Math.ceil(v.targetTonnage / dailyCapacity) : Infinity;
    const dailyPlan = [];
    let cumulative = 0;
    for (let d = 1; d <= v.days; d++) {
      const moved = Math.min(dailyTarget, v.targetTonnage - cumulative);
      cumulative += moved;
      dailyPlan.push({ day: d, plannedTonnes: Math.round(moved),
        cumulativeTonnes: Math.round(cumulative),
        haulCycles: Math.round(moved / v.truckCapacityTonnes),
        percentComplete: Math.round((cumulative / v.targetTonnage) * 1000) / 10 });
      if (cumulative >= v.targetTonnage) break;
    }
    const schedule = { id: mnId("sch"), name: nameR.value || "Production schedule",
      siteId: siteR.value || null, targetTonnage: v.targetTonnage,
      truckCount: v.truckCount, truckCapacity: v.truckCapacityTonnes,
      cycleMinutes: v.haulCycleMinutes, shiftHours: v.shiftHours,
      shiftsPerDay: v.shiftsPerDay, efficiency: v.efficiency, days: v.days,
      dailyCapacity: Math.round(dailyCapacity), dailyTarget: Math.round(dailyTarget),
      daysToTarget, feasible: daysToTarget <= v.days,
      utilizationPercent: Math.round((dailyTarget / dailyCapacity) * 1000) / 10,
      dailyPlan, createdAt: new Date().toISOString() };
    if (params.save) {
      const issues = [];
      const existing = mnSchedules(s, mnActor(ctx)).map((x) => cleanSchedule(x, issues)).filter(Boolean)
        .find((x) => x.name === schedule.name && x.siteId === schedule.siteId
          && x.targetTonnage === schedule.targetTonnage && x.truckCount === schedule.truckCount
          && x.truckCapacity === schedule.truckCapacity && x.cycleMinutes === schedule.cycleMinutes
          && x.shiftHours === schedule.shiftHours && x.shiftsPerDay === schedule.shiftsPerDay
          && x.efficiency === schedule.efficiency && x.days === schedule.days);
      if (existing) {return { ok: true, result: { schedule: existing, deduped: true,
        note: "That schedule is already saved exactly like that — no duplicate made." } };}
      mnSchedules(s, mnActor(ctx)).push(schedule); saveMining();
    }
    return { ok: true, result: { schedule, deduped: false } };
  });
  registerLensAction("mining", "schedule-list", (ctx, _a, _p = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    const schedules = mnSchedules(s, mnActor(ctx)).map((x) => cleanSchedule(x, issues)).filter(Boolean)
      .map((sc) => ({ id: sc.id, name: sc.name, siteId: sc.siteId, targetTonnage: sc.targetTonnage,
        daysToTarget: sc.daysToTarget, feasible: sc.feasible, createdAt: sc.createdAt }));
    return { ok: true, result: { schedules, count: schedules.length,
      legacyIssues: [...new Set(issues)] } };
  });
  registerLensAction("mining", "equipment-add", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Equipment details must be an object");
    const nameR = sStr(params.name, 80, "Equipment name", true); if (nameR.error) return sErr(nameR.error);
    const kindR = sEnum(params.kind, EQUIP_KINDS, "Equipment kind"); if (kindR.error) return sErr(kindR.error);
    const statusR = sEnum(params.status, EQUIP_STATUS, "Equipment status"); if (statusR.error) return sErr(statusR.error);
    const siteR = sId(params.siteId, "Site", false); if (siteR.error) return sErr(siteR.error);
    if (siteR.value && !mnSites(s, mnActor(ctx)).some((x) => isObj(x) && x.id === siteR.value))
      {return { ok: false, error: "site not found" };}
    const nums = {};
    for (const [k, label, def] of [["engineHours", "Engine hours", 0], ["scheduledHours", "Scheduled hours", 200],
      ["fuelLitres", "Fuel litres", 0], ["nextServiceHours", "Next service hours", 500]]) {
      const r = sNum(params[k], label, 0, 1e9); if (r.error) return sErr(r.error); nums[k] = r.value ?? def;
    }
    const draft = { name: nameR.value, kind: kindR.value || "haul_truck",
      siteId: siteR.value || null, status: statusR.value || "operating", ...nums };
    const issues = [];
    const existing = mnFleet(s, mnActor(ctx)).map((x) => cleanEquipment(x, issues)).filter(Boolean)
      .find((x) => x.name === draft.name && x.kind === draft.kind && x.siteId === draft.siteId
        && x.status === draft.status && x.engineHours === draft.engineHours
        && x.scheduledHours === draft.scheduledHours && x.fuelLitres === draft.fuelLitres
        && x.nextServiceHours === draft.nextServiceHours);
    if (existing) {return { ok: true, result: { unit: existing, deduped: true,
      note: `Equipment “${existing.name}” is already recorded exactly like that — no duplicate made.` } };}
    const unit = { id: mnId("eq"), ...draft, createdAt: new Date().toISOString() };
    mnFleet(s, mnActor(ctx)).push(unit); saveMining();
    return { ok: true, result: { unit, deduped: false } };
  });
  registerLensAction("mining", "equipment-update", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Equipment update must be an object");
    const idR = sId(params.id, "Equipment"); if (idR.error) return sErr(idR.error);
    const unit = mnFleet(s, mnActor(ctx)).find((u) => isObj(u) && u.id === idR.value);
    if (!unit) return { ok: false, error: "equipment not found" };
    const patch = {};
    if (params.name != null) { const r = sStr(params.name, 80, "Equipment name", true); if (r.error) return sErr(r.error); patch.name = r.value; }
    if (params.kind != null) { const r = sEnum(params.kind, EQUIP_KINDS, "Equipment kind"); if (r.error) return sErr(r.error); patch.kind = r.value; }
    if (params.status != null) { const r = sEnum(params.status, EQUIP_STATUS, "Equipment status"); if (r.error) return sErr(r.error); patch.status = r.value; }
    if (params.siteId !== undefined) {
      const r = sId(params.siteId, "Site", false); if (r.error) return sErr(r.error);
      if (r.value && !mnSites(s, mnActor(ctx)).some((x) => isObj(x) && x.id === r.value))
        {return { ok: false, error: "site not found" };}
      patch.siteId = r.value || null;
    }
    for (const [k, label] of [["engineHours", "Engine hours"], ["scheduledHours", "Scheduled hours"],
      ["fuelLitres", "Fuel litres"], ["nextServiceHours", "Next service hours"]]) {
      if (params[k] != null) { const r = sNum(params[k], label, 0, 1e9); if (r.error) return sErr(r.error); patch[k] = r.value; }
    }
    Object.assign(unit, patch); saveMining();
    return { ok: true, result: { unit: cleanEquipment(unit, []) || unit } };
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
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const issues = [];
    const fleet = mnFleet(s, mnActor(ctx)).map((x) => cleanEquipment(x, issues)).filter(Boolean);
    const units = fleet.map((u) => {
      const utilization = u.scheduledHours > 0
        ? Math.round((u.engineHours / u.scheduledHours) * 1000) / 10 : 0;
      const hoursToService = Math.round((u.nextServiceHours - u.engineHours) * 10) / 10;
      return { id: u.id, name: u.name, kind: u.kind, status: u.status, siteId: u.siteId,
        engineHours: u.engineHours, utilization, scheduledHours: u.scheduledHours,
        nextServiceHours: u.nextServiceHours, fuelLitres: u.fuelLitres,
        hoursToService, serviceDue: hoursToService <= 0 };
    });
    const operating = units.filter((u) => u.status === "operating").length;
    const totalEngineHours = units.reduce((n, u) => n + u.engineHours, 0);
    const avgUtilization = units.length > 0
      ? Math.round((units.reduce((n, u) => n + u.utilization, 0) / units.length) * 10) / 10 : 0;
    return { ok: true, result: { units, fleetSize: units.length, operating,
      inMaintenance: units.filter((u) => u.status === "maintenance" || u.status === "breakdown").length,
      serviceDue: units.filter((u) => u.serviceDue).length,
      totalFuelLitres: units.reduce((n, u) => n + u.fuelLitres, 0),
      totalEngineHours: Math.round(totalEngineHours * 10) / 10, avgUtilization,
      availability: units.length > 0 ? Math.round((operating / units.length) * 1000) / 10 : 0,
      legacyIssues: [...new Set(issues)] } };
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
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Location details must be an object");
    const idR = sId(params.id, "Site"); if (idR.error) return sErr(idR.error);
    const site = mnSites(s, mnActor(ctx)).find((x) => isObj(x) && x.id === idR.value);
    if (!site) return { ok: false, error: "site not found" };
    if (params.lat == null || params.lat === "" || params.lng == null || params.lng === "") return { ok: false, error: "lat and lng are required" };
    const latR = sNum(params.lat, "Latitude", -90, 90); if (latR.error) return sErr("invalid lat/lng: latitude must be -90 to 90 and longitude -180 to 180");
    const lngR = sNum(params.lng, "Longitude", -180, 180); if (lngR.error) return sErr("invalid lat/lng: latitude must be -90 to 90 and longitude -180 to 180");
    site.lat = latR.value; site.lng = lngR.value; saveMining();
    return { ok: true, result: { site: cleanSite(site, []) || site } };
  });
  // ─── The Long Section board (approved look 2026-12-22 08:56 ET) ──
  // Geological long-section over the real site/drill-hole/compliance/
  // production substrate. A drill trace extends only by saved
  // intervals, banded by recorded assay grade. Block-model estimate
  // is always hatched, never solid — estimate can never look
  // drilled. Selection (site + hole) is derived once here so the
  // section and the panel can never disagree. Metric units stated.
  // Legacy records reconcile on a clone, named in legacyIssues,
  // stored byte-preserved.
  function sectionHole(h) {
    const intervals = [...h.intervals].sort((a, b) => a.from - b.from);
    const loggedDepth = intervals.reduce((m, iv) => Math.max(m, iv.to), 0);
    const loggedLength = intervals.reduce((n, iv) => n + Math.max(0, iv.to - iv.from), 0);
    const weightedGrade = loggedLength > 0
      ? Math.round((intervals.reduce((n, iv) => n + Math.max(0, iv.to - iv.from) * iv.assayGrade, 0) / loggedLength) * 1000) / 1000
      : null;
    const warnings = [];
    for (let i = 1; i < intervals.length; i++) {
      const prev = intervals[i - 1], cur = intervals[i];
      if (cur.from > prev.to) warnings.push(`gap ${prev.to}–${cur.from} m not logged`);
      if (cur.from < prev.to) warnings.push(`overlap ${cur.from}–${prev.to} m logged twice — check intervals`);
    }
    if (h.totalDepth > 0 && loggedDepth > h.totalDepth)
      {warnings.push(`interval past ${h.totalDepth} m total depth (logged to ${loggedDepth} m) — check total depth`);}
    if (Math.abs(Math.sin(h.azimuth * Math.PI / 180)) < 0.5
      && Math.abs(Math.cos(h.dip * Math.PI / 180)) > 0.1 && Math.max(h.totalDepth, loggedDepth) > 0)
      {warnings.push(`azimuth ${h.azimuth}° projects mostly out of the east-west section plane — trace shown projected onto collar X, out-of-section component not drawn`);}
    if (h.totalDepth > 0 && loggedDepth < h.totalDepth)
      {warnings.push(`unlogged ${Math.round((h.totalDepth - loggedDepth) * 10) / 10} m below ${loggedDepth} m — trace stops at last saved interval`);}
    return { id: h.id, name: h.name, siteId: h.siteId,
      collarX: h.collarX, collarY: h.collarY, collarZ: h.collarZ,
      azimuth: h.azimuth, dip: h.dip, totalDepth: h.totalDepth,
      intervals, intervalCount: intervals.length, loggedDepth,
      loggedLength: Math.round(loggedLength * 10) / 10, weightedGrade,
      gradeBasis: weightedGrade == null ? "no logged intervals — no grade"
        : "length-weighted assay grade over logged intervals only (gaps excluded)",
      warnings };
  }
  function sectionBoard(s, userId, params = {}) {
    const issues = [];
    const sites = mnSites(s, userId).map((x) => cleanSite(x, issues)).filter(Boolean);
    const allHoles = mnHoles(s, userId).map((x) => cleanHole(x, issues)).filter(Boolean);
    const selectedSite = sites.find((x) => x.id === params.siteId) || sites[0] || null;
    const siteHoles = selectedSite ? allHoles.filter((h) => h.siteId === selectedSite.id) : [];
    const holes = siteHoles.map(sectionHole);
    const selectedHole = holes.find((h) => h.id === params.holeId) || holes[0] || null;
    let estimate = null;
    const cutoffGrade = params.cutoffGrade ?? 0.5;
    const drilled = siteHoles.filter((h) => h.intervals.length > 0);
    if (drilled.length) {
      const composites = _miningComposites(drilled);
      if (composites.length) {
        const grid = _miningBlockGrid(composites, 15, cutoffGrade, 20, 20, 12);
        estimate = { hatched: true, label: "Estimate — hatched, not drilled",
          method: "inverse-distance-weighted block model from saved interval assays",
          blockSize: 15, cutoffGrade, composites: composites.length,
          totalBlocks: grid.blocks.length, oreBlocks: grid.oreBlocks,
          avgOreGrade: grid.oreBlocks > 0 ? Math.round((grid.gradeSum / grid.oreBlocks) * 1000) / 1000 : 0,
          blocks: grid.blocks.slice(0, 400) };
      }
    }
    // One datum for traces and estimate: metres below the highest
    // collar RL. Domain covers every trace endpoint (azimuth/dip/
    // collar RL applied) and every displayed ore block, so ruler
    // ticks and geometry stay inside the stated section.
    const datumZ = holes.length ? Math.max(...holes.map((h) => h.collarZ || 0)) : 0;
    let minExtent = 0, maxExtent = 10;
    for (const h of holes) {
      const extent = Math.max(h.totalDepth || 0, h.loggedDepth || 0);
      for (const d of [0, extent]) {
        const depth = datumZ - ((h.collarZ || 0) + d * Math.sin((h.dip ?? -90) * Math.PI / 180));
        minExtent = Math.min(minExtent, depth); maxExtent = Math.max(maxExtent, depth);
      }
    }
    for (const b of (estimate?.blocks || []).filter((x) => x.isOre)) {
      const half = estimate.blockSize / 2;
      minExtent = Math.min(minExtent, datumZ - (b.cz + half));
      maxExtent = Math.max(maxExtent, datumZ - (b.cz - half));
    }
    const step = Math.max(5, Math.ceil((maxExtent - minExtent) / 6 / 5) * 5);
    const plotMin = Math.floor(minExtent / step) * step;
    let plotMax = Math.ceil(maxExtent / step) * step;
    if (plotMax <= plotMin) plotMax = plotMin + step;
    const ticks = [];
    for (let d = plotMin; d <= plotMax; d += step) ticks.push(d);
    const compliance = selectedSite ? selectedSite.complianceRecords.map((r) => {
      const daysUntilExpiry = r.expiryDate ? mnDaysUntil(r.expiryDate) : null;
      return { ...r, daysUntilExpiry, isOverdue: daysUntilExpiry != null && daysUntilExpiry < 0 };
    }) : [];
    const incidents = selectedSite ? selectedSite.incidents : [];
    // Unassigned (or ghost-site) records are never attributed to the
    // selected site; they travel separately, labelled unassigned.
    const siteIds = new Set(sites.map((x) => x.id));
    const mapSchedule = (sc) => ({ id: sc.id, name: sc.name, siteId: sc.siteId,
      targetTonnage: sc.targetTonnage, dailyCapacity: sc.dailyCapacity,
      dailyTarget: sc.dailyTarget, daysToTarget: sc.daysToTarget,
      feasible: sc.feasible, truckCount: sc.truckCount, createdAt: sc.createdAt });
    const allSchedules = mnSchedules(s, userId).map((x) => cleanSchedule(x, issues)).filter(Boolean);
    const schedules = allSchedules
      .filter((sc) => selectedSite && sc.siteId === selectedSite.id).map(mapSchedule);
    const unassignedSchedules = allSchedules
      .filter((sc) => !sc.siteId || !siteIds.has(sc.siteId)).map(mapSchedule);
    const mapEquipment = (u) => ({ ...u,
      hoursToService: Math.round((u.nextServiceHours - u.engineHours) * 10) / 10,
      serviceDue: u.nextServiceHours - u.engineHours <= 0,
      utilization: u.scheduledHours > 0 ? Math.round((u.engineHours / u.scheduledHours) * 1000) / 10 : 0 });
    const allEquipment = mnFleet(s, userId).map((x) => cleanEquipment(x, issues)).filter(Boolean);
    const equipment = allEquipment
      .filter((u) => selectedSite && u.siteId === selectedSite.id).map(mapEquipment);
    const unassignedEquipment = allEquipment
      .filter((u) => !u.siteId || !siteIds.has(u.siteId)).map(mapEquipment);
    const recl = selectedSite?.reclamation || null;
    return {
      totalSites: sites.length, totalHoles: allHoles.length,
      unassignedHoles: allHoles.filter((h) => !h.siteId).length,
      sites: sites.map((x) => ({ id: x.id, name: x.name, kind: x.kind, commodity: x.commodity,
        status: x.status, productionTonnes: x.productionTonnes,
        incidentCount: x.incidents.length,
        holeCount: allHoles.filter((h) => h.siteId === x.id).length,
        lat: x.lat, lng: x.lng })),
      selectedSite: selectedSite ? { id: selectedSite.id, name: selectedSite.name,
        kind: selectedSite.kind, commodity: selectedSite.commodity, status: selectedSite.status,
        productionTonnes: selectedSite.productionTonnes, lat: selectedSite.lat, lng: selectedSite.lng,
        reclamation: recl,
        reclamationPercent: recl && recl.acresDisturbed > 0
          ? Math.round((recl.acresReclaimed / recl.acresDisturbed) * 100) : null } : null,
      holes, selectedHole,
      ruler: { unit: `metres below datum RL ${datumZ}m (highest collar)`,
        datumZ, minDepth: plotMin, maxDepth: plotMax, ticks },
      estimate,
      safety: { incidents, incidentCount: incidents.length,
        seriousCount: incidents.filter((i) => i.severity === "serious" || i.severity === "fatal").length,
        compliance, complianceCount: compliance.length,
        violationCount: compliance.filter((r) => r.status === "violation").length,
        overdueCount: compliance.filter((r) => r.isOverdue).length },
      production: { recordedTonnes: selectedSite ? selectedSite.productionTonnes : 0,
        recordedBasis: "operator-recorded production tonnes on the site record — not weighed or measured here",
        schedules, equipment, unassignedSchedules, unassignedEquipment,
        equipmentOperating: equipment.filter((u) => u.status === "operating").length,
        serviceDueCount: equipment.filter((u) => u.serviceDue).length },
      legacyIssues: [...new Set(issues)],
      note: "Metric units (metres, tonnes, % grade as recorded). Section plane is east-west (collar X): traces project by azimuth onto that plane, depths are below datum RL (highest collar), so differing collar RLs plot at their real offset and estimate uses the same datum. A drill trace extends only by a saved interval, banded by its recorded assay. Block-model estimate is hatched, not drilled — it can never look like a drilled trace. Gaps, overlaps and unlogged tail are named on each hole.",
    };
  }
  registerLensAction("mining", "section-board", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!isObj(params)) return sErr("Board request must be an object");
    const siteR = sId(params.siteId, "Site", false); if (siteR.error) return sErr(siteR.error);
    const holeR = sId(params.holeId, "Drill hole", false); if (holeR.error) return sErr(holeR.error);
    const cutR = sNum(params.cutoffGrade, "Cutoff grade", 0, 1e6); if (cutR.error) return sErr(cutR.error);
    return { ok: true, result: sectionBoard(s, mnActor(ctx),
      { siteId: siteR.value || undefined, holeId: holeR.value || undefined,
        cutoffGrade: cutR.value ?? undefined }) };
  });
  registerLensAction("mining", "section-export", (ctx, _a, _params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mnActor(ctx);
    const issues = [];
    const rawSites = mnSites(s, userId), rawHoles = mnHoles(s, userId);
    const rawSchedules = mnSchedules(s, userId), rawFleet = mnFleet(s, userId);
    const dedupeTop = (list, label) => dedupeNested(list, label, issues);
    const sites = dedupeTop(rawSites.map((x) => cleanSite(x, issues)).filter(Boolean), "site");
    const exportedSiteIds = new Set(sites.map((x) => x.id));
    let legacyReconciled = 0;
    const unassignGhost = (list) => list.map((x) => {
      if (x.siteId && !exportedSiteIds.has(x.siteId)) {
        legacyReconciled++;
        issues.push(`legacy ${x.id}: site reference not in export, exported unassigned`);
        return { ...x, siteId: null };
      }
      return x;
    });
    const holes = unassignGhost(dedupeTop(rawHoles.map((x) => cleanHole(x, issues)).filter(Boolean), "drill hole"));
    const schedules = unassignGhost(dedupeTop(rawSchedules.map((x) => cleanSchedule(x, issues)).filter(Boolean), "schedule"));
    const equipment = unassignGhost(dedupeTop(rawFleet.map((x) => cleanEquipment(x, issues)).filter(Boolean), "equipment"));
    const legacySkipped = (rawSites.length - sites.length) + (rawHoles.length - holes.length)
      + (rawSchedules.length - schedules.length) + (rawFleet.length - equipment.length);
    const payload = { kind: "concord-longsection-export", version: 1,
      exportedAt: new Date().toISOString(),
      provenance: "Exported from Mine The Long Section. Sites (with incidents, compliance, reclamation), drill holes with saved intervals, production schedules and equipment. Estimates do not travel — they recompute from intervals. Calendar receipts do not travel.",
      legacySkipped, legacyReconciled, legacyIssues: [...new Set(issues)],
      sites, holes, schedules, equipment };
    return { ok: true, result: { filename: "longsection-export.json",
      content: JSON.stringify(payload, null, 2),
      note: `Long section exported — sites, drill traces from saved intervals, schedules and equipment. Estimates recompute on import, never travel as drilled.${legacySkipped ? ` ${legacySkipped} legacy record${legacySkipped === 1 ? "" : "s"} skipped as invalid (named on the board).` : ""}${legacyReconciled ? ` ${legacyReconciled} record${legacyReconciled === 1 ? "" : "s"} exported unassigned (site not in export).` : ""}` } };
  });
  registerLensAction("mining", "section-import", (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mnActor(ctx);
    let payload = params?.content;
    const refuse = (m) => ({ ok: false, error: "invalid_import", message: `${m} — nothing was imported.` });
    if (typeof payload === "string") {
      if (payload.length > 2000000) return sErr("That import file is too large (max 2 MB) — nothing was imported");
      try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
    } else if (isObj(payload)) {
      let serialized;
      try { serialized = JSON.stringify(payload); } catch { return refuse("That import could not be read"); }
      if (!serialized || serialized.length > 2000000)
        {return sErr("That import file is too large (max 2 MB) — nothing was imported");}
    }
    if (!isObj(payload) || payload.kind !== "concord-longsection-export" || !Array.isArray(payload.sites))
      {return refuse("That is not a Long Section export");}
    if (payload.version != null && payload.version !== 1) return refuse("That export version is not supported");
    for (const k of ["holes", "schedules", "equipment"])
      {if (payload[k] != null && !Array.isArray(payload[k])) return refuse(`Export ${k} must be a list`);}
    const inSites = payload.sites, inHoles = payload.holes || [];
    const inSchedules = payload.schedules || [], inEquipment = payload.equipment || [];
    if (inSites.length > 100 || inHoles.length > 500 || inSchedules.length > 100 || inEquipment.length > 200)
      {return refuse("That export has too many records (max 100 sites, 500 holes, 100 schedules, 200 equipment)");}
    // Strict nested validation of EVERY record before any mutation.
    const cleanSites = [], cleanHoles = [], cleanSchedules = [], cleanEquip = [];
    let intervalTotal = 0;
    for (const x of inSites) {
      if (!isObj(x)) return refuse("An imported site is not an object");
      const idR = sId(x.id, "Imported site"); if (idR.error) return refuse(idR.error);
      const nameR = sStr(x.name, 160, "Imported site name", true); if (nameR.error) return refuse(nameR.error);
      const kindR = sEnum(x.kind, MINE_KINDS, "Imported site kind"); if (kindR.error) return refuse(kindR.error);
      const comR = sStr(x.commodity, 80, "Imported commodity"); if (comR.error) return refuse(comR.error);
      const stR = sEnum(x.status, SITE_STATUSES, "Imported site status"); if (stR.error) return refuse(stR.error);
      const prodR = sNum(x.productionTonnes, "Imported production tonnes", 0, 1e12); if (prodR.error) return refuse(prodR.error);
      const latR = sNum(x.lat, "Imported latitude", -90, 90); if (latR.error) return refuse(latR.error);
      const lngR = sNum(x.lng, "Imported longitude", -180, 180); if (lngR.error) return refuse(lngR.error);
      if ((latR.value == null) !== (lngR.value == null)) return refuse("Imported site location needs both latitude and longitude");
      if (x.incidents != null && !Array.isArray(x.incidents)) return refuse("Imported incidents must be a list");
      if (x.complianceRecords != null && !Array.isArray(x.complianceRecords)) return refuse("Imported compliance records must be a list");
      if ((x.incidents || []).length > 500 || (x.complianceRecords || []).length > 500)
        {return refuse("An imported site has too many incident/compliance records (max 500 each)");}
      const incidents = [], complianceRecords = [];
      for (const inc of x.incidents || []) {
        if (!isObj(inc)) return refuse("An imported incident is not an object");
        const iId = sId(inc.id, "Imported incident"); if (iId.error) return refuse(iId.error);
        const sev = sEnum(inc.severity, SEVERITIES, "Imported incident severity"); if (sev.error || !sev.value) return refuse(sev.error || "Imported incident severity required");
        const desc = sStr(inc.description, 600, "Imported incident description"); if (desc.error) return refuse(desc.error);
        const dt = sDate(inc.date, "Imported incident date"); if (dt.error || !dt.value) return refuse(dt.error || "Imported incident date required");
        incidents.push({ id: mnId("inc"), severity: sev.value, description: desc.value, date: dt.value });
      }
      for (const rec of x.complianceRecords || []) {
        if (!isObj(rec)) return refuse("An imported compliance record is not an object");
        const cId = sId(rec.id, "Imported compliance record"); if (cId.error) return refuse(cId.error);
        const cat = sEnum(rec.category, MINING_COMPLIANCE_CATEGORIES, "Imported compliance category"); if (cat.error || !cat.value) return refuse(cat.error || "Imported compliance category required");
        const cst = sEnum(rec.status, MINING_COMPLIANCE_STATUSES, "Imported compliance status"); if (cst.error || !cst.value) return refuse(cst.error || "Imported compliance status required");
        const permit = sStr(rec.permitNumber, 80, "Imported permit number"); if (permit.error) return refuse(permit.error);
        const agency = sStr(rec.issuingAgency, 120, "Imported issuing agency"); if (agency.error) return refuse(agency.error);
        const insp = sDate(rec.inspectionDate, "Imported inspection date"); if (insp.error) return refuse(insp.error);
        const exp = sDate(rec.expiryDate, "Imported permit expiry"); if (exp.error) return refuse(exp.error);
        const notes = sStr(rec.notes, 600, "Imported compliance notes"); if (notes.error) return refuse(notes.error);
        const cAt = sTs(rec.createdAt, "Imported compliance createdAt"); if (cAt.error) return refuse(cAt.error);
        const uAt = sTs(rec.updatedAt, "Imported compliance updatedAt"); if (uAt.error) return refuse(uAt.error);
        complianceRecords.push({ id: mnId("cmp"), siteId: null, category: cat.value, status: cst.value,
          permitNumber: permit.value || null, issuingAgency: agency.value || null,
          inspectionDate: insp.value, expiryDate: exp.value, notes: notes.value || null,
          createdAt: cAt.value, updatedAt: uAt.value });
      }
      let reclamation = null;
      if (x.reclamation != null) {
        if (!isObj(x.reclamation)) return refuse("Imported reclamation is not an object");
        const ph = sEnum(x.reclamation.phase, RECLAMATION_PHASES, "Imported reclamation phase"); if (ph.error || !ph.value) return refuse(ph.error || "Imported reclamation phase required");
        const bs = sEnum(x.reclamation.bondStatus, RECLAMATION_BOND_STATUSES, "Imported bond status"); if (bs.error || !bs.value) return refuse(bs.error || "Imported bond status required");
        const dd = sNum(x.reclamation.acresDisturbed, "Imported acres disturbed", 0, 1e9); if (dd.error || dd.value == null) return refuse(dd.error || "Imported acres disturbed required");
        const dr = sNum(x.reclamation.acresReclaimed, "Imported acres reclaimed", 0, 1e9); if (dr.error || dr.value == null) return refuse(dr.error || "Imported acres reclaimed required");
        const ba = sNum(x.reclamation.bondAmount, "Imported bond amount", 0, 1e12); if (ba.error) return refuse(ba.error);
        if (dr.value > dd.value) return refuse("Imported acres reclaimed exceed acres disturbed");
        const rcAt = sTs(x.reclamation.createdAt, "Imported reclamation createdAt"); if (rcAt.error) return refuse(rcAt.error);
        const ruAt = sTs(x.reclamation.updatedAt, "Imported reclamation updatedAt"); if (ruAt.error) return refuse(ruAt.error);
        reclamation = { phase: ph.value, acresDisturbed: dd.value, acresReclaimed: dr.value,
          bondAmount: ba.value ?? 0, bondStatus: bs.value,
          createdAt: rcAt.value, updatedAt: ruAt.value };
      }
      const siteTs = sTs(x.createdAt, "Imported site createdAt"); if (siteTs.error) return refuse(siteTs.error);
      cleanSites.push({ srcId: idR.value, name: nameR.value, kind: kindR.value || "surface",
        commodity: comR.value || "ore", status: stR.value || "active",
        productionTonnes: prodR.value ?? 0, incidents, complianceRecords, reclamation,
        lat: latR.value, lng: lngR.value,
        createdAt: siteTs.value });
    }
    for (const x of inHoles) {
      if (!isObj(x)) return refuse("An imported drill hole is not an object");
      const idR = sId(x.id, "Imported drill hole"); if (idR.error) return refuse(idR.error);
      const nameR = sStr(x.name, 80, "Imported drill-hole name", true); if (nameR.error) return refuse(nameR.error);
      const siteR = sId(x.siteId, "Imported hole site", false); if (siteR.error) return refuse(siteR.error);
      const nums = {};
      for (const [k, label, min, max] of [["collarX", "Imported collar X", -1e7, 1e7], ["collarY", "Imported collar Y", -1e7, 1e7],
        ["collarZ", "Imported collar RL", -1e5, 1e5], ["azimuth", "Imported azimuth", 0, 360],
        ["dip", "Imported dip", -90, 90], ["totalDepth", "Imported total depth", 0, 1e6]]) {
        const r = sNum(x[k], label, min, max); if (r.error) return refuse(r.error); nums[k] = r.value;
      }
      if (x.intervals != null && !Array.isArray(x.intervals)) return refuse("Imported intervals must be a list");
      intervalTotal += (x.intervals || []).length;
      if (intervalTotal > 2000) return refuse("That export has too many intervals (max 2000)");
      const intervals = [];
      for (const iv of x.intervals || []) {
        if (!isObj(iv)) return refuse("An imported interval is not an object");
        const ivId = sId(iv.id, "Imported interval"); if (ivId.error) return refuse(ivId.error);
        const fromR = sNum(iv.from, "Imported interval from", 0, 1e6); if (fromR.error || fromR.value == null) return refuse(fromR.error || "Imported interval from required");
        const toR = sNum(iv.to, "Imported interval to", 0, 1e6); if (toR.error || toR.value == null) return refuse(toR.error || "Imported interval to required");
        if (toR.value <= fromR.value) return refuse("An imported interval 'to' must exceed 'from'");
        const lithR = sEnum(iv.lithology, LITHOLOGIES, "Imported lithology"); if (lithR.error || !lithR.value) return refuse(lithR.error || "Imported lithology required");
        const gradeR = sNum(iv.assayGrade, "Imported assay grade", 0, 1e6); if (gradeR.error || gradeR.value == null) return refuse(gradeR.error || "Imported assay grade required");
        const recR = sNum(iv.recovery, "Imported recovery", 0, 100); if (recR.error) return refuse(recR.error);
        intervals.push({ id: mnId("iv"), from: fromR.value, to: toR.value, lithology: lithR.value,
          assayGrade: gradeR.value, recovery: recR.value ?? 100 });
      }
      const holeTs = sTs(x.createdAt, "Imported drill-hole createdAt"); if (holeTs.error) return refuse(holeTs.error);
      cleanHoles.push({ srcId: idR.value, name: nameR.value, srcSiteId: siteR.value || null,
        collarX: nums.collarX ?? 0, collarY: nums.collarY ?? 0, collarZ: nums.collarZ ?? 0,
        azimuth: nums.azimuth ?? 0, dip: nums.dip ?? -90, totalDepth: nums.totalDepth ?? 0,
        intervals, createdAt: holeTs.value });
    }
    for (const x of inSchedules) {
      if (!isObj(x)) return refuse("An imported schedule is not an object");
      const idR = sId(x.id, "Imported schedule"); if (idR.error) return refuse(idR.error);
      const nameR = sStr(x.name, 100, "Imported schedule name", true); if (nameR.error) return refuse(nameR.error);
      const siteR = sId(x.siteId, "Imported schedule site", false); if (siteR.error) return refuse(siteR.error);
      const nums = {};
      for (const [k, label, min, max, def] of [["targetTonnage", "Imported target tonnes", 0.0001, 1e12, null],
        ["truckCount", "Imported truck count", 0, 10000, 0], ["truckCapacity", "Imported truck capacity", 0, 1e6, 0],
        ["cycleMinutes", "Imported cycle minutes", 0, 100000, 0], ["shiftHours", "Imported shift hours", 0, 24, 12],
        ["shiftsPerDay", "Imported shifts per day", 0, 3, 2], ["efficiency", "Imported efficiency", 0, 1, 0.8],
        ["days", "Imported schedule days", 0, 365, 30], ["dailyCapacity", "Imported daily capacity", 0, 1e12, 0],
        ["dailyTarget", "Imported daily target", 0, 1e12, 0], ["daysToTarget", "Imported days to target", 0, 1e6, 0],
        ["utilizationPercent", "Imported utilization", 0, 1000, 0]]) {
        const r = sNum(x[k], label, min, max); if (r.error) return refuse(r.error);
        if (def === null && r.value == null) return refuse(`${label} required`);
        nums[k] = r.value ?? def;
      }
      if (x.feasible != null && typeof x.feasible !== "boolean") return refuse("Imported schedule feasible must be true or false");
      if (x.dailyPlan != null && !Array.isArray(x.dailyPlan)) return refuse("Imported daily plan must be a list");
      if ((x.dailyPlan || []).length > 366) return refuse("Imported daily plan has too many days (max 366)");
      const dailyPlan = [];
      for (const d of x.dailyPlan || []) {
        if (!isObj(d)) return refuse("An imported daily-plan entry is not an object");
        const entry = {};
        for (const [k, label, max] of [["day", "Imported daily-plan day", 10000],
          ["plannedTonnes", "Imported daily-plan planned tonnes", 1e12],
          ["cumulativeTonnes", "Imported daily-plan cumulative tonnes", 1e12],
          ["haulCycles", "Imported daily-plan haul cycles", 1e9],
          ["percentComplete", "Imported daily-plan percent complete", 1000]]) {
          const r = sNum(d[k], label, 0, max); if (r.error) return refuse(r.error);
          entry[k] = r.value ?? 0;
        }
        dailyPlan.push(entry);
      }
      const schedTs = sTs(x.createdAt, "Imported schedule createdAt"); if (schedTs.error) return refuse(schedTs.error);
      cleanSchedules.push({ srcId: idR.value, name: nameR.value, srcSiteId: siteR.value || null,
        ...nums, feasible: x.feasible === true, dailyPlan,
        createdAt: schedTs.value });
    }
    for (const x of inEquipment) {
      if (!isObj(x)) return refuse("An imported equipment record is not an object");
      const idR = sId(x.id, "Imported equipment"); if (idR.error) return refuse(idR.error);
      const nameR = sStr(x.name, 80, "Imported equipment name", true); if (nameR.error) return refuse(nameR.error);
      const kindR = sEnum(x.kind, EQUIP_KINDS, "Imported equipment kind"); if (kindR.error) return refuse(kindR.error);
      const stR = sEnum(x.status, EQUIP_STATUS, "Imported equipment status"); if (stR.error) return refuse(stR.error);
      const siteR = sId(x.siteId, "Imported equipment site", false); if (siteR.error) return refuse(siteR.error);
      const nums = {};
      for (const [k, label, def] of [["engineHours", "Imported engine hours", 0],
        ["scheduledHours", "Imported scheduled hours", 200], ["fuelLitres", "Imported fuel litres", 0],
        ["nextServiceHours", "Imported next service hours", 500]]) {
        const r = sNum(x[k], label, 0, 1e9); if (r.error) return refuse(r.error); nums[k] = r.value ?? def;
      }
      const equipTs = sTs(x.createdAt, "Imported equipment createdAt"); if (equipTs.error) return refuse(equipTs.error);
      cleanEquip.push({ srcId: idR.value, name: nameR.value, kind: kindR.value || "haul_truck",
        status: stR.value || "operating", srcSiteId: siteR.value || null, ...nums,
        createdAt: equipTs.value });
    }
    for (const [list, label] of [[cleanSites, "site"], [cleanHoles, "drill hole"],
      [cleanSchedules, "schedule"], [cleanEquip, "equipment"]]) {
      const seen = new Set();
      for (const x of list) {
        if (seen.has(x.srcId)) return refuse(`Duplicate imported ${label} id`);
        seen.add(x.srcId);
      }
    }
    // Unknown site refs refuse whole, before mutation.
    const issues = [];
    const existingSites = mnSites(s, userId).map((x) => cleanSite(x, issues)).filter(Boolean);
    const payloadSiteIds = new Set(cleanSites.map((x) => x.srcId));
    const refKnown = (ref) => !ref || payloadSiteIds.has(ref)
      || existingSites.some((x) => x.id === ref || x.importedFrom === ref);
    for (const x of [...cleanHoles, ...cleanSchedules, ...cleanEquip])
      {if (!refKnown(x.srcSiteId)) return refuse("An imported record points at a site that is not in the export or your sites");}
    // Mutate: identical records dedupe, changed records import.
    const siteMap = new Map();
    let sitesImported = 0, sitesDeduped = 0;
    const siteKey = (x) => JSON.stringify([x.name, x.kind, x.commodity, x.status,
      x.productionTonnes, x.lat ?? null, x.lng ?? null,
      x.incidents.map((i) => [i.severity, i.description, i.date]),
      x.complianceRecords.map((r) => [r.category, r.status, r.permitNumber ?? null,
        r.issuingAgency ?? null, r.inspectionDate ?? null, r.expiryDate ?? null, r.notes ?? null]),
      x.reclamation ? [x.reclamation.phase, x.reclamation.acresDisturbed,
        x.reclamation.acresReclaimed, x.reclamation.bondAmount, x.reclamation.bondStatus] : null]);
    for (const src of cleanSites) {
      const identical = existingSites.find((x) => siteKey(x) === siteKey(src));
      if (identical) { sitesDeduped++; siteMap.set(src.srcId, identical.id); continue; }
      const site = { id: mnId("ms"), importedFrom: src.srcId, name: src.name, kind: src.kind,
        commodity: src.commodity, status: src.status, productionTonnes: src.productionTonnes,
        incidents: src.incidents,
        complianceRecords: src.complianceRecords, reclamation: src.reclamation,
        lat: src.lat, lng: src.lng, createdAt: src.createdAt || new Date().toISOString() };
      for (const rec of site.complianceRecords) rec.siteId = site.id;
      mnSites(s, userId).push(site); existingSites.push(cleanSite(site, []));
      sitesImported++; siteMap.set(src.srcId, site.id);
    }
    const resolveSite = (ref) => !ref ? null
      : siteMap.get(ref) || existingSites.find((x) => x.id === ref || x.importedFrom === ref)?.id || null;
    const existingHoles = mnHoles(s, userId).map((x) => cleanHole(x, issues)).filter(Boolean);
    let holesImported = 0, holesDeduped = 0;
    const holeKey = (x, siteId) => JSON.stringify([x.name, siteId, x.collarX, x.collarY, x.collarZ,
      x.azimuth, x.dip, x.totalDepth,
      [...x.intervals].sort((a, b) => a.from - b.from || a.to - b.to)
        .map((iv) => [iv.from, iv.to, iv.lithology, iv.assayGrade, iv.recovery])]);
    for (const src of cleanHoles) {
      const siteId = resolveSite(src.srcSiteId);
      if (existingHoles.some((x) => holeKey(x, x.siteId) === holeKey(src, siteId))) { holesDeduped++; continue; }
      const hole = { id: mnId("dh"), importedFrom: src.srcId, name: src.name, siteId,
        collarX: src.collarX, collarY: src.collarY, collarZ: src.collarZ,
        azimuth: src.azimuth, dip: src.dip, totalDepth: src.totalDepth,
        intervals: src.intervals, createdAt: src.createdAt || new Date().toISOString() };
      mnHoles(s, userId).push(hole); existingHoles.push(cleanHole(hole, [])); holesImported++;
    }
    const existingSchedules = mnSchedules(s, userId).map((x) => cleanSchedule(x, issues)).filter(Boolean);
    let schedulesImported = 0, schedulesDeduped = 0;
    for (const src of cleanSchedules) {
      const siteId = resolveSite(src.srcSiteId);
      const scheduleKey = (x, sid) => JSON.stringify([x.name, sid, x.targetTonnage,
        x.truckCount, x.truckCapacity, x.cycleMinutes, x.shiftHours, x.shiftsPerDay,
        x.efficiency, x.days, x.dailyCapacity, x.dailyTarget, x.daysToTarget,
        x.feasible, x.utilizationPercent,
        x.dailyPlan.map((d) => [d.day, d.plannedTonnes, d.cumulativeTonnes,
          d.haulCycles, d.percentComplete])]);
      if (existingSchedules.some((x) => scheduleKey(x, x.siteId) === scheduleKey(src, siteId))) {
        schedulesDeduped++; continue;
      }
      const { srcId, srcSiteId, ...rest } = src;
      const schedule = { id: mnId("sch"), importedFrom: srcId, ...rest, siteId,
        createdAt: src.createdAt || new Date().toISOString() };
      mnSchedules(s, userId).push(schedule); existingSchedules.push(cleanSchedule(schedule, []));
      schedulesImported++;
    }
    const existingEquip = mnFleet(s, userId).map((x) => cleanEquipment(x, issues)).filter(Boolean);
    let equipmentImported = 0, equipmentDeduped = 0;
    for (const src of cleanEquip) {
      const siteId = resolveSite(src.srcSiteId);
      if (existingEquip.some((x) => x.name === src.name && x.kind === src.kind && x.siteId === siteId
        && x.status === src.status && x.engineHours === src.engineHours
        && x.scheduledHours === src.scheduledHours && x.fuelLitres === src.fuelLitres
        && x.nextServiceHours === src.nextServiceHours)) {
        equipmentDeduped++; continue;
      }
      const { srcId, srcSiteId, ...rest } = src;
      const unit = { id: mnId("eq"), importedFrom: srcId, ...rest, siteId,
        createdAt: src.createdAt || new Date().toISOString() };
      mnFleet(s, userId).push(unit); existingEquip.push(cleanEquipment(unit, []));
      equipmentImported++;
    }
    saveMining();
    const anything = sitesImported + holesImported + schedulesImported + equipmentImported;
    const dedupedTotal = sitesDeduped + holesDeduped + schedulesDeduped + equipmentDeduped;
    return { ok: true, result: { deduped: anything === 0 && dedupedTotal > 0,
      imported: sitesImported, sitesDeduped, holesImported, holesDeduped,
      schedulesImported, schedulesDeduped, equipmentImported, equipmentDeduped,
      skipped: dedupedTotal, board: sectionBoard(s, userId, {}),
      note: anything
        ? `Imported ${sitesImported} site${sitesImported === 1 ? "" : "s"}, ${holesImported} drill hole${holesImported === 1 ? "" : "s"} with saved intervals, ${schedulesImported} schedule${schedulesImported === 1 ? "" : "s"}, ${equipmentImported} equipment; ${dedupedTotal} already here (deduped, accounted). Estimates recompute hatched from intervals.`
        : "Already imported — no duplicates made." } };
  });
  // Per-slot calendar lock: concurrent same-slot calls serialise
  // receipt-check → heal → dispatch → receipt-write (exactly-one).
  const sectionCalendarLocks = new Map();
  async function withSectionCalendarLock(slotKey, fn) {
    const prev = sectionCalendarLocks.get(slotKey) || Promise.resolve();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const chained = prev.then(() => held);
    sectionCalendarLocks.set(slotKey, chained);
    await prev;
    try { return await fn(); }
    finally {
      release();
      if (sectionCalendarLocks.get(slotKey) === chained) sectionCalendarLocks.delete(slotKey);
    }
  }
  registerLensAction("mining", "section-calendar", async (ctx, _a, params = {}) => {
    const s = getMiningState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mnActor(ctx);
    const siteR = sId(params?.siteId, "Site"); if (siteR.error) return sErr(siteR.error);
    const site0 = mnSites(s, userId).find((x) => isObj(x) && x.id === siteR.value);
    if (!site0) return { ok: false, error: "site not found" };
    const dateR = sDate(params?.date, "Shift plan date");
    if (dateR.error || !dateR.value)
      {return { ok: false, error: "invalid_date", message: "Give a real date (YYYY-MM-DD) for the shift plan." };}
    const date = dateR.value;
    const time = params?.time == null ? "09:00" : params.time;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      {return { ok: false, error: "invalid_time", message: "Give a real time (HH:MM) for the shift plan." };}
    const titleR = sStr(params?.title, 160, "Shift plan title"); if (titleR.error) return sErr(titleR.error);
    return withSectionCalendarLock(`calendar:${userId}:${siteR.value}:${date}:${time}`, async () => {
      const liveSite = () => mnSites(s, userId).find((x) => isObj(x) && x.id === siteR.value) || null;
      if (!liveSite()) return { ok: false, error: "site not found" };
      const site = cleanSite(liveSite(), []) || liveSite();
      const title = titleR.value || `Shift plan: ${site.name}`;
      if (!(s.sectionReceipts instanceof Map)) s.sectionReceipts = new Map();
      const marker = `mining-section:${site.id}:${date}:${time}`;
      let key = `calendar:${userId}:${site.id}:${date}:${time}`;
      if (!s.sectionReceipts.has(key)) {
        // Legacy title-keyed receipts honoured at their exact date
        // (archive 09:00 slot only; a different time gets its own).
        const legacy = [...s.sectionReceipts.keys()].find((k) =>
          k.startsWith(`calendar:${userId}:${site.id}:`) && k.endsWith(`:${date}`) && time === "09:00");
        if (legacy) key = legacy;
      }
      if (s.sectionReceipts.has(key)) {
        const existing = s.sectionReceipts.get(key) || {};
        const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
        let verifiedAlive = false;
        if (typeof searchFn === "function") {
          let alive = false, conclusive = true;
          for (const query of [title, existing.marker || marker]) {
            try {
              const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
              if (!sr || sr.ok === false) { conclusive = false; continue; }
              const events = sr?.result?.events || sr?.events || [];
              const total = sr?.result?.total ?? sr?.total;
              if (events.some((e) => (existing.eventId && e.id === existing.eventId)
                || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
              if (typeof total !== "number" || total > events.length) conclusive = false;
            } catch { conclusive = false; }
          }
          if (!alive && conclusive) s.sectionReceipts.delete(key); // heal exactly-one below
        }
        if (s.sectionReceipts.has(key) && verifiedAlive)
          {return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that site, date and time — verified alive, no duplicate made." } };}
        if (s.sectionReceipts.has(key))
          {return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that site, date and time but Calendar search could not verify the shift plan is still there — it may have been moved or deleted. No duplicate was made and no shift plan is confirmed." } };}
      }
      const dispatchSiteRaw = liveSite();
      if (!dispatchSiteRaw) return { ok: false, error: "site not found" };
      const dispatchSite = cleanSite(dispatchSiteRaw, []) || dispatchSiteRaw;
      const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No shift plan was created anywhere else." } };
      const endTotal = (+time.slice(0, 2)) * 60 + (+time.slice(3, 5)) + 30;
      const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
      let endDate = date;
      if (endTotal >= 1440) {
        const nd = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 1));
        endDate = nd.toISOString().slice(0, 10);
      }
      let calEventId = null;
      try {
        const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
          title, start: `${date}T${time}:00.000Z`, end: `${endDate}T${endTime}:00.000Z`, allDay: false,
          description: `Mine Long Section: shift plan for ${dispatchSite.name} (${dispatchSite.commodity}). Estimate stays hatched, not drilled. [${marker}]`,
        });
        if (res?.ok === false) throw new Error(res.error || "calendar refused");
        calEventId = res?.result?.event?.id || res?.event?.id || res?.result?.id || null;
      } catch {
        return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No shift plan was created." } };
      }
      if (!liveSite()) {return { ok: true, result: { confirmed: false, deduped: false,
        note: `A shift plan was created in Calendar for ${date} at ${time}, but the site was deleted while it was being made, so no receipt was kept here and it is not confirmed. Delete it in Calendar if you do not want it.` } };}
      s.sectionReceipts.set(key, { eventId: calEventId, marker, at: new Date().toISOString() });
      saveMining();
      return { ok: true, result: { confirmed: true, deduped: false, note: `Shift plan in Calendar for ${date} at ${time}.` } };
    });
  });

  // Generic export: own sites once, counts only (no permit numbers,
  // incident descriptions, coordinates or receipts), state leg excluded.
  registerLensExportProvider("mining", (ctx) => {
    const s = getMiningState(); if (!s) return [];
    const userId = mnActor(ctx);
    const issues = [];
    const holes = mnHoles(s, userId).map((x) => cleanHole(x, issues)).filter(Boolean);
    return mnSites(s, userId).map((x) => cleanSite(x, issues)).filter(Boolean)
      .map((site) => {
        const siteHoles = holes.filter((h) => h.siteId === site.id);
        const intervals = siteHoles.reduce((n, h) => n + h.intervals.length, 0);
        return { id: site.id, type: "mining-longsection-site", title: site.name,
          createdAt: site.createdAt, updatedAt: site.createdAt,
          content: `${site.name} — ${siteHoles.length} drill holes, ${intervals} saved intervals, ${site.incidents.length} incidents, ${site.complianceRecords.length} compliance records. Estimate hatched, not drilled; production tonnes operator-recorded.`,
          data: { title: site.name, holeCount: siteHoles.length, intervalCount: intervals,
            incidentCount: site.incidents.length,
            complianceCount: site.complianceRecords.length,
            createdAt: site.createdAt } };
      });
  }, { excludeStateLeg: true });

}
