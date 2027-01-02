// server/domains/defense.js
//
// Defense — Military Operations & Readiness. Battalion staff board
// over operator-entered records (units, personnel, equipment,
// training, orders, supply, comms, mission tasks, watchlist, map
// markers) plus strict artifact calculators and live USAspending
// DoD award data. Planning aid only: not an official command
// system, readiness determination, intelligence system, secure
// comms system, or classified record. Saving, acknowledging, or
// confirming an update here transmits nothing.
//
// Hardening contract (lens 30 refinement):
// - Placeholder identities never read or write a per-user bucket;
//   signed-out board/lists are empty, stateful actions refuse.
// - Strict no-coercion inputs: text must be text within its cap
//   (never truncated), enums must be listed values, numbers must
//   be finite numbers in range (integers where counted), dates
//   must be real YYYY-MM-DD calendar dates, coordinate pairs must
//   arrive together. Invalid input refuses plainly and mutates
//   nothing (validate-before-mutate everywhere).
// - Lifecycles: supply advances one confirmed step, delivered and
//   cancelled are final; training complete/cancelled are final;
//   acknowledgements are first-stands; escalating at the cap or
//   on a closed watchlist item changes nothing.
// - Stored rows are projected through a typed allowlist on every
//   read; malformed legacy rows are excluded and counted, never
//   silently repaired into invented values.
// - Import re-validates every record, strips unearned external
//   claims (Calendar event ids), reconciles added/skipped/
//   rejected, dedupes by id and recorded content, refuses
//   over-cap files whole, and rolls back on any failure.
// - External failures are plain and sanitised.

const USASPENDING_API = "https://api.usaspending.gov/api/v2";
const PLACEHOLDERS = new Set(["anon", "anonymous", "guest"]);
const SAFETY = "Planning aid — not an official command system. Do not enter classified information. Saving, acknowledging, or confirming an update here transmits nothing to any unit or command system.";
const BASIS = "Counts are this account's Defense records only. Personnel fill uses assigned personnel records against authorized strength only where a unit record states it; equipment availability is operational/deployed over in-service records; training is complete over non-cancelled training records; logistics is delivered over delivered+open supply requests. Overall is the unweighted mean of pillars that have records — missing pillars are excluded and named, never defaulted. This is a planning aid from operator-entered records, not an official readiness determination.";

const UNIT_KINDS = ["headquarters", "company", "platoon", "detachment", "other"];
const UNIT_PHASES = ["prepare", "train", "deploy", "sustain", "redeploy"];
const TRAINING_KINDS = ["range", "field_exercise", "maintenance", "medical", "classroom", "other"];
const TRAINING_STATUS = ["scheduled", "complete", "cancelled"];
const ORDER_KINDS = ["OPORD", "FRAGO", "WARNO", "other"];
const ASSET_TYPES = ["vehicle", "aircraft", "vessel", "weapon_system", "sensor", "comms"];
const ASSET_STATUS = ["operational", "maintenance", "deployed", "decommissioned"];
const AVAILABILITY = ["available", "deployed", "transit", "leave", "unavailable"];
const SEVERITIES = ["low", "medium", "high", "critical"];
const THREAT_STATUS = ["watching", "engaged", "neutralized"];
const SUPPLY_CATEGORIES = ["ammunition", "fuel", "rations", "medical", "parts", "equipment"];
const SUPPLY_PRIORITIES = ["routine", "priority", "urgent", "flash"];
const SUPPLY_FLOW = ["requested", "approved", "in_transit", "delivered"];
const PRECEDENCE = ["routine", "priority", "immediate", "flash"];
const TASK_PHASES = ["shaping", "decisive", "sustainment", "transition"];
const TASK_STATUS = ["pending", "in_progress", "complete", "blocked"];
const MARKER_KINDS = ["asset", "threat", "operation"];
const AFFILIATIONS = ["friendly", "hostile", "neutral", "unknown"];
const SECTIONS = ["units", "personnel", "assets", "training", "orders", "threats", "supply", "comms", "tasks", "markers"];
const STATE_KEY = { units: "units", personnel: "personnel", assets: "assets", training: "training", orders: "orders", threats: "threats", supply: "supply", comms: "comms", tasks: "tasks", markers: "ops" };

function isPlainObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
function paramsOf(p) {
  if (p === undefined) return {};
  return isPlainObject(p) ? p : null;
}
function actorId(ctx) {
  const raw = ctx?.actor?.userId ?? ctx?.userId;
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || id.length > 200 || PLACEHOLDERS.has(id.toLowerCase())) return null;
  return id;
}
const refuse = (error) => ({ ok: false, error });
const AUTH_REFUSAL = () => refuse("Sign in to make changes — signed-out visitors cannot write to the readiness board.");

// Strict field readers. Each returns { value } or { error }.
// `undefined` means "not supplied" and is passed through so callers
// can retain a recorded value on edit; explicit null/"" clears
// only where the caller names that meaning.
function reqText(v, label, max) {
  if (typeof v !== "string" || !v.trim()) return { error: `${label} required` };
  const value = v.trim();
  if (value.length > max) return { error: `${label} too long (max ${max})` };
  return { value };
}
function optText(v, label, max) {
  if (v === undefined) return { value: undefined };
  if (v === null) return { value: "" };
  if (typeof v !== "string") return { error: `${label} must be text` };
  const value = v.trim();
  if (value.length > max) return { error: `${label} too long (max ${max})` };
  return { value };
}
function enumOf(v, list, label, fallback) {
  if (v === undefined) return { value: fallback };
  if (typeof v !== "string" || !list.includes(v)) return { error: `${label} must be one of: ${list.join(", ")}` };
  return { value: v };
}
function intOf(v, label, min, max, fallback) {
  if (v === undefined) return { value: fallback };
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    return { error: `${label} must be a whole number from ${min} to ${max}` };
  }
  return { value: v };
}
function numOf(v, label, min, max, fallback) {
  if (v === undefined) return { value: fallback };
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    return { error: `${label} must be a number from ${min} to ${max}` };
  }
  return { value: v };
}
function idOf(v, label = "id") {
  if (typeof v !== "string" || !v.trim() || v.trim().length > 200) return { error: `${label} required` };
  return { value: v.trim() };
}
function dateOf(v, label) {
  if (v === undefined) return { value: undefined };
  if (v === null || v === "") return { value: null };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `${label} must be YYYY-MM-DD or blank` };
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { error: `${label} must be a real calendar date` };
  }
  return { value: v };
}
// Coordinate pair: both omitted = retain, both blank = clear,
// both numbers in range = set, anything else refuses.
function coordPair(p) {
  const hasLat = p.lat !== undefined, hasLon = p.lon !== undefined;
  if (!hasLat && !hasLon) return { value: undefined };
  const blank = (v) => v === null || v === "";
  if (hasLat && hasLon && blank(p.lat) && blank(p.lon)) return { value: null };
  if (!hasLat || !hasLon || blank(p.lat) || blank(p.lon)) {
    return { error: "latitude and longitude must be recorded together, or both blank" };
  }
  const lat = numOf(p.lat, "latitude", -90, 90);
  if (lat.error) return { error: "lat must be -90..90" };
  const lon = numOf(p.lon, "longitude", -180, 180);
  if (lon.error) return { error: "lon must be -180..180" };
  return { value: { lat: lat.value, lon: lon.value } };
}
function validIso(v) {
  return typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}T/.test(v);
}
function isoOrNull(v) { return validIso(v) ? v : null; }
function nowIso() { return new Date().toISOString(); }
function nextId(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }

import { guardAnonWrites } from "../lib/lens-authz.js";
export default function registerDefenseActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction);

  /* ── Artifact calculators — strict explicit inputs, no defaults ── */

  registerLensAction("defense", "threatAssessment", (_ctx, artifact, params) => {
    const p = paramsOf(params); if (!p) return refuse("inputs must be an object");
    const data = isPlainObject(artifact?.data) ? artifact.data : (isPlainObject(p.data) ? p.data : p);
    if (data.threats === undefined || (Array.isArray(data.threats) && data.threats.length === 0)) {
      return { ok: true, result: { message: "Add threats with likelihood and impact to assess." } };
    }
    if (!Array.isArray(data.threats)) return refuse("threats must be a list — add threats with likelihood and impact to assess");
    if (data.threats.length > 500) return refuse("too many threats (max 500)");
    const assessed = [];
    for (const t of data.threats) {
      if (!isPlainObject(t)) return refuse("each threat must be an object with name, likelihood, and impact");
      const name = reqText(t.name ?? t.description, "threat name", 200);
      if (name.error) return refuse(name.error);
      const likelihood = numOf(t.likelihood, "likelihood", 0, 1);
      if (likelihood.error || t.likelihood === undefined) return refuse("likelihood must be a number from 0 to 1 for every threat — no default is assumed");
      const impact = numOf(t.impact, "impact", 0, 1);
      if (impact.error || t.impact === undefined) return refuse("impact must be a number from 0 to 1 for every threat — no default is assumed");
      const category = optText(t.category, "category", 60); if (category.error) return refuse(category.error);
      const mitigation = optText(t.mitigation, "mitigation", 300); if (mitigation.error) return refuse(mitigation.error);
      const riskScore = Math.round(likelihood.value * impact.value * 100);
      assessed.push({
        threat: name.value, category: category.value || "general",
        likelihood: Math.round(likelihood.value * 100), impact: Math.round(impact.value * 100),
        riskScore, severity: riskScore >= 60 ? "critical" : riskScore >= 40 ? "high" : riskScore >= 20 ? "medium" : "low",
        mitigation: mitigation.value || null,
      });
    }
    assessed.sort((a, b) => b.riskScore - a.riskScore || a.threat.localeCompare(b.threat));
    return { ok: true, result: { threats: assessed, critical: assessed.filter((t) => t.severity === "critical").length, total: assessed.length, overallThreatLevel: assessed[0].severity, topThreat: assessed[0].threat, basis: "Risk score is likelihood × impact × 100 from the supplied values only; severity bands are this calculator's sorting rule, not an intelligence assessment." } };
  });

  registerLensAction("defense", "readinessScore", (_ctx, artifact, params) => {
    const p = paramsOf(params); if (!p) return refuse("inputs must be an object");
    const data = isPlainObject(artifact?.data) && Object.keys(artifact.data).length ? artifact.data : (isPlainObject(p.data) ? p.data : p);
    const fields = [
      ["personnelReady", 0, 1000000], ["personnelTotal", 1, 1000000],
      ["equipmentOperational", 0, 1000000], ["equipmentTotal", 1, 1000000],
    ];
    const vals = {};
    for (const [key, min, max] of fields) {
      const r = intOf(data[key], key, min, max);
      if (r.error || data[key] === undefined) return refuse(`${key} must be supplied as a whole number from ${min} to ${max} — no default is assumed`);
      vals[key] = r.value;
    }
    for (const key of ["trainingCompletionPercent", "suppliesPercent"]) {
      const r = numOf(data[key], key, 0, 100);
      if (r.error || data[key] === undefined) return refuse(`${key} must be supplied as a number from 0 to 100 — no default is assumed`);
      vals[key] = r.value;
    }
    if (vals.personnelReady > vals.personnelTotal) return refuse("personnelReady cannot exceed personnelTotal");
    if (vals.equipmentOperational > vals.equipmentTotal) return refuse("equipmentOperational cannot exceed equipmentTotal");
    const personnelReady = Math.round((vals.personnelReady / vals.personnelTotal) * 100);
    const equipmentReady = Math.round((vals.equipmentOperational / vals.equipmentTotal) * 100);
    const training = vals.trainingCompletionPercent, supplies = vals.suppliesPercent;
    const overall = Math.round(personnelReady * 0.3 + equipmentReady * 0.3 + training * 0.2 + supplies * 0.2);
    return { ok: true, result: { personnelReadiness: personnelReady, equipmentReadiness: equipmentReady, trainingCompletion: training, supplyLevel: supplies, overallReadiness: overall, weights: { personnel: 0.3, equipment: 0.3, training: 0.2, supplies: 0.2 }, status: overall >= 80 ? "combat-ready" : overall >= 60 ? "operationally-ready" : overall >= 40 ? "limited-readiness" : "not-ready", gaps: [personnelReady < 80 ? "Personnel" : null, equipmentReady < 80 ? "Equipment" : null, training < 80 ? "Training" : null, supplies < 80 ? "Supplies" : null].filter(Boolean), basis: "Weighted mean (personnel 0.3, equipment 0.3, training 0.2, supplies 0.2) of the supplied values only; status words are this calculator's bands, not an official readiness determination." } };
  });

  registerLensAction("defense", "incidentResponse", (_ctx, artifact, params) => {
    const p = paramsOf(params); if (!p) return refuse("inputs must be an object");
    const data = isPlainObject(artifact?.data) && Object.keys(artifact.data).length ? artifact.data : (isPlainObject(p.data) ? p.data : p);
    const type = reqText(data.type, "incident type", 120); if (type.error) return refuse(type.error);
    const severity = enumOf(data.severity, SEVERITIES, "severity");
    if (severity.error || data.severity === undefined) return refuse(`severity must be one of: ${SEVERITIES.join(", ")} — no default is assumed`);
    const location = optText(data.location, "location", 120); if (location.error) return refuse(location.error);
    const reporter = optText(data.reporter, "reporter", 80); if (reporter.error) return refuse(reporter.error);
    const protocols = {
      critical: { responseTime: "Immediate (< 5 min)", escalation: "Command level", actions: ["Activate emergency response team", "Secure perimeter", "Notify chain of command", "Begin situation assessment", "Deploy response assets"] },
      high: { responseTime: "< 15 min", escalation: "Senior officer", actions: ["Alert response team", "Assess situation", "Implement containment", "Report to command"] },
      medium: { responseTime: "< 1 hour", escalation: "Watch officer", actions: ["Log incident", "Assess and monitor", "Determine response level", "Update status"] },
      low: { responseTime: "< 4 hours", escalation: "Duty officer", actions: ["Document incident", "Monitor for escalation", "Schedule review"] },
    };
    const protocol = protocols[severity.value];
    return { ok: true, result: { incidentType: type.value, severity: severity.value, responseTime: protocol.responseTime, escalationLevel: protocol.escalation, immediateActions: protocol.actions, logEntry: { time: nowIso(), type: type.value, severity: severity.value, location: location.value || null, reporter: reporter.value || null }, basis: "Generic planning protocol for the supplied severity — not an official response standard, and nothing was dispatched or transmitted." } };
  });

  registerLensAction("defense", "resourceAllocation", (_ctx, artifact, params) => {
    const p = paramsOf(params); if (!p) return refuse("inputs must be an object");
    const data = isPlainObject(artifact?.data) && Object.keys(artifact.data).length ? artifact.data : (isPlainObject(p.data) ? p.data : p);
    if (!Array.isArray(data.resources) || !Array.isArray(data.missions)) return refuse("resources and missions must both be lists — add resources and missions to allocate");
    if (data.resources.length === 0) return { ok: true, result: { message: "Add resources and missions to optimize allocation.", allocations: [], totalResources: 0, totalMissions: data.missions.length } };
    if (data.resources.length > 100000 || data.missions.length > 500) return refuse("too many resources or missions");
    const allocated = [];
    for (const m of data.missions) {
      if (!isPlainObject(m)) return refuse("each mission must be an object with name, priority, and resourcesNeeded");
      const name = reqText(m.name, "mission name", 120); if (name.error) return refuse(name.error);
      const priority = enumOf(m.priority, SEVERITIES, "priority", "medium");
      if (priority.error) return refuse(priority.error);
      const required = intOf(m.resourcesNeeded, "resourcesNeeded", 1, 100000);
      if (required.error || m.resourcesNeeded === undefined) return refuse("resourcesNeeded must be a whole number from 1 to 100000 for every mission — no default is assumed");
      allocated.push({ mission: name.value, priority: priority.value, resourcesNeeded: required.value, resourcesAssigned: 0, status: "unallocated" });
    }
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    allocated.sort((a, b) => rank[a.priority] - rank[b.priority] || a.mission.localeCompare(b.mission));
    let available = data.resources.length;
    for (const m of allocated) {
      const assign = Math.min(m.resourcesNeeded, available);
      m.resourcesAssigned = assign;
      m.status = assign >= m.resourcesNeeded ? "fully-allocated" : assign > 0 ? "partially-allocated" : "unallocated";
      available -= assign;
    }
    return { ok: true, result: { totalResources: data.resources.length, totalMissions: allocated.length, availableAfter: available, allocations: allocated, fullyStaffed: allocated.filter((a) => a.status === "fully-allocated").length, understaffed: allocated.filter((a) => a.status !== "fully-allocated").length, basis: "Resources are counted, not identified: allocation fills missions in priority order from the supplied count. Nothing was assigned or transmitted." } };
  });

  /* ── USAspending DoD contracts — live, sourced, sanitised ── */

  registerLensAction("defense", "usaspending-dod-contracts", async (_ctx, _artifact, params) => {
    const p = paramsOf(params); if (!p) return refuse("inputs must be an object");
    const keyword = reqText(p.keyword, "keyword", 100); if (keyword.error) return refuse(keyword.error);
    const awardType = enumOf(p.awardType, ["contracts", "grants", "loans", "idvs"], "awardType", "contracts");
    if (awardType.error) return refuse(awardType.error);
    const limit = intOf(p.limit, "limit", 1, 100, 25); if (limit.error) return refuse(limit.error);
    const page = intOf(p.page, "page", 1, 10000, 1); if (page.error) return refuse(page.error);
    const body = {
      filters: {
        keywords: [keyword.value],
        agencies: [{ type: "awarding", tier: "toptier", name: "Department of Defense" }],
        time_period: [{ start_date: `${new Date().getFullYear() - 2}-01-01`, end_date: new Date().toISOString().slice(0, 10) }],
        award_type_codes: awardType.value === "contracts" ? ["A", "B", "C", "D"] : awardType.value === "grants" ? ["02", "03", "04", "05"] : awardType.value === "loans" ? ["07", "08"] : ["IDV_A", "IDV_B", "IDV_C", "IDV_D", "IDV_E"],
      },
      fields: ["Award ID", "Recipient Name", "Award Amount", "Awarding Agency", "Awarding Sub Agency", "Description", "Period of Performance Start Date", "Period of Performance Current End Date", "NAICS code", "PSC code", "Place of Performance State Code"],
      page: page.value, limit: limit.value, sort: "Award Amount", order: "desc",
    };
    try {
      const r = await fetch(`${USASPENDING_API}/search/spending_by_award/`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
      });
      if (!r.ok) return refuse("USAspending unavailable");
      const data = await r.json();
      if (!isPlainObject(data) || !Array.isArray(data.results)) return refuse("USAspending unavailable");
      const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
      const dateText = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
      const results = [];
      let skippedRows = 0;
      for (const row of data.results.slice(0, limit.value)) {
        if (!isPlainObject(row) || typeof row["Award Amount"] !== "number" || !Number.isFinite(row["Award Amount"])) { skippedRows++; continue; }
        results.push({
          awardId: text(row["Award ID"], 80), recipient: text(row["Recipient Name"], 200),
          amount: row["Award Amount"], agency: text(row["Awarding Agency"], 120),
          subAgency: text(row["Awarding Sub Agency"], 160), description: text(row.Description, 500),
          startDate: dateText(row["Period of Performance Start Date"]),
          endDate: dateText(row["Period of Performance Current End Date"]),
          naicsCode: text(row["NAICS code"], 20), pscCode: text(row["PSC code"], 20),
          placeOfPerformanceState: text(row["Place of Performance State Code"], 10),
        });
      }
      const total = data.page_metadata?.total;
      return { ok: true, result: {
        keyword: keyword.value, awardType: awardType.value, page: page.value, limit: limit.value,
        results, count: results.length, skippedRows,
        totalResults: Number.isInteger(total) && total >= 0 ? total : null,
        totalResultsBasis: "USAspending page_metadata.total as reported for this filtered search window; this board shows one sorted page only.",
        totalAmount: results.reduce((s, r2) => s + r2.amount, 0),
        totalAmountBasis: "Sum of the awards on this returned page only, sorted by award amount descending — not a program or agency total.",
        searchWindow: body.filters.time_period[0], fetchedAt: nowIso(),
        source: "USAspending.gov (api.usaspending.gov), Department of Defense awarding agency filter",
      } };
    } catch { return refuse("USAspending unavailable"); }
  });

  /* ── Per-user record store + typed projection ── */

  function getState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE || typeof STATE !== "object") return null;
    if (!isPlainObject(STATE.defenseLens)) STATE.defenseLens = {};
    for (const key of Object.values(STATE_KEY)) {
      if (!(STATE.defenseLens[key] instanceof Map)) STATE.defenseLens[key] = new Map();
    }
    return STATE.defenseLens;
  }
  function save() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch { /* best effort */ }
    }
  }
  function userMap(s, stateKey, userId, create = true) {
    const existing = s[stateKey].get(userId);
    if (existing instanceof Map) return existing;
    if (!create) return null;
    const map = new Map();
    s[stateKey].set(userId, map);
    return map;
  }
  function rawRows(s, section, userId) {
    const bucket = s[STATE_KEY[section]].get(userId);
    if (bucket === undefined) return { rows: [], bucketInvalid: 0 };
    if (!(bucket instanceof Map)) return { rows: [], bucketInvalid: 1 };
    return { rows: [...bucket.entries()], bucketInvalid: 0 };
  }
  function historyOf(v, checkEntry) {
    if (v === undefined || v === null) return { value: [] };
    if (!Array.isArray(v) || v.length > 500) return { error: "history" };
    const out = [];
    let last = null;
    for (const h of v) {
      if (!isPlainObject(h) || !validIso(h.at)) return { error: "history" };
      if (last && h.at < last) return { error: "history" };
      last = h.at;
      const entry = checkEntry(h);
      if (!entry) return { error: "history" };
      out.push({ at: h.at, ...entry });
    }
    return { value: out };
  }
  const coordsOf = (r) => {
    const latBlank = r.lat === undefined || r.lat === null;
    const lonBlank = r.lon === undefined || r.lon === null;
    if (latBlank && lonBlank) return { lat: null, lon: null };
    if (latBlank || lonBlank) return null;
    if (typeof r.lat !== "number" || !Number.isFinite(r.lat) || r.lat < -90 || r.lat > 90) return null;
    if (typeof r.lon !== "number" || !Number.isFinite(r.lon) || r.lon < -180 || r.lon > 180) return null;
    return { lat: r.lat, lon: r.lon };
  };
  const textOk = (v, max, required = false) =>
    typeof v === "string" && v.length <= max && (!required || v.trim().length > 0);
  const optStr = (v, max) => (v === undefined || v === null ? "" : textOk(v, max) ? v.trim() : null);

  function project(section, key, r) {
    if (!isPlainObject(r) || typeof r.id !== "string" || !r.id.trim() || r.id.length > 200) return null;
    if (key !== undefined && key !== r.id) return null;
    const id = r.id;
    const createdAt = isoOrNull(r.createdAt), updatedAt = isoOrNull(r.updatedAt);
    switch (section) {
      case "units": {
        if (!textOk(r.name, 80, true) || !UNIT_KINDS.includes(r.kind) || !UNIT_PHASES.includes(r.phase)) return null;
        const parentName = optStr(r.parentName, 80), commander = optStr(r.commander, 80), firstSergeant = optStr(r.firstSergeant, 80);
        if (parentName === null || commander === null || firstSergeant === null) return null;
        let authorized = null;
        if (r.authorized !== undefined && r.authorized !== null) {
          if (!Number.isInteger(r.authorized) || r.authorized < 0 || r.authorized > 1000000) return null;
          authorized = r.authorized;
        }
        return { id, name: r.name.trim(), kind: r.kind, parentName, commander, firstSergeant, authorized, phase: r.phase, createdAt, updatedAt };
      }
      case "personnel": {
        if (!textOk(r.name, 80, true) || !AVAILABILITY.includes(r.availability)) return null;
        const rank = optStr(r.rank, 40), role = optStr(r.role, 60), unit = optStr(r.unit, 80), assignment = optStr(r.assignment, 80);
        if ([rank, role, unit, assignment].includes(null)) return null;
        return { id, name: r.name.trim(), rank, role, unit, assignment, availability: r.availability, createdAt, updatedAt };
      }
      case "assets": {
        if (!textOk(r.designation, 80, true) || !ASSET_TYPES.includes(r.type) || !ASSET_STATUS.includes(r.status)) return null;
        const assignedUnit = optStr(r.assignedUnit, 80); if (assignedUnit === null) return null;
        let readiness = null;
        if (r.readiness !== undefined && r.readiness !== null) {
          if (typeof r.readiness !== "number" || !Number.isFinite(r.readiness) || r.readiness < 0 || r.readiness > 100) return null;
          readiness = r.readiness;
        }
        const coords = coordsOf(r); if (!coords) return null;
        return { id, designation: r.designation.trim(), type: r.type, status: r.status, readiness, assignedUnit, ...coords, createdAt, updatedAt };
      }
      case "training": {
        if (!textOk(r.title, 100, true) || !TRAINING_KINDS.includes(r.kind) || !TRAINING_STATUS.includes(r.status)) return null;
        const unit = optStr(r.unit, 80), note = optStr(r.note, 240);
        if (unit === null || note === null) return null;
        let date = null;
        if (r.date !== undefined && r.date !== null && r.date !== "") {
          const d = dateOf(r.date, "date"); if (d.error) return null; date = d.value;
        }
        const calendarEventId = typeof r.calendarEventId === "string" && r.calendarEventId.trim() && r.calendarEventId.length <= 200
          ? r.calendarEventId.trim() : null;
        if (calendarEventId && !date) return null;
        return { id, title: r.title.trim(), unit, kind: r.kind, date, status: r.status, note, calendarEventId, createdAt, updatedAt };
      }
      case "orders": {
        if (!textOk(r.title, 120, true) || !ORDER_KINDS.includes(r.kind)) return null;
        const issuedBy = optStr(r.issuedBy, 60), body = optStr(r.body, 2000), ackNote = optStr(r.ackNote, 240);
        if ([issuedBy, body, ackNote].includes(null)) return null;
        const acknowledged = r.acknowledged === true;
        if (r.acknowledged !== undefined && typeof r.acknowledged !== "boolean") return null;
        const acknowledgedAt = isoOrNull(r.acknowledgedAt);
        if (acknowledged && !acknowledgedAt) return null;
        if (!acknowledged && (acknowledgedAt || ackNote)) return null;
        return { id, title: r.title.trim(), kind: r.kind, issuedBy, issuedAt: isoOrNull(r.issuedAt), body, acknowledged, acknowledgedAt, ackNote, createdAt, updatedAt };
      }
      case "threats": {
        if (!textOk(r.name, 100, true) || !SEVERITIES.includes(r.severity) || !THREAT_STATUS.includes(r.status)) return null;
        const category = optStr(r.category, 40), region = optStr(r.region, 60), source = optStr(r.source, 120), note = optStr(r.note, 240);
        if ([category, region, source, note].includes(null)) return null;
        const coords = coordsOf(r); if (!coords) return null;
        const history = historyOf(r.history, (h) =>
          typeof h.event === "string" && h.event.length <= 40 && SEVERITIES.includes(h.severity)
            ? { event: h.event, severity: h.severity } : null);
        if (history.error) return null;
        if (history.value.length && history.value[history.value.length - 1].severity !== r.severity) return null;
        return { id, name: r.name.trim(), category: category || "general", severity: r.severity, status: r.status, region, source, note, ...coords, history: history.value, createdAt, updatedAt };
      }
      case "supply": {
        if (!textOk(r.item, 80, true) || !SUPPLY_CATEGORIES.includes(r.category) || !SUPPLY_PRIORITIES.includes(r.priority)) return null;
        if (![...SUPPLY_FLOW, "cancelled"].includes(r.status)) return null;
        if (!Number.isInteger(r.quantity) || r.quantity < 1 || r.quantity > 1000000) return null;
        const destination = optStr(r.destination, 80), requestedBy = optStr(r.requestedBy, 60);
        if (destination === null || requestedBy === null) return null;
        const history = historyOf(r.history, (h) =>
          [...SUPPLY_FLOW, "cancelled"].includes(h.status) ? { status: h.status } : null);
        if (history.error) return null;
        if (history.value.length) {
          if (history.value[history.value.length - 1].status !== r.status) return null;
          for (let i = 1; i < history.value.length; i++) {
            const prev = history.value[i - 1].status, cur = history.value[i].status;
            const legal = cur === "cancelled"
              ? prev !== "delivered" && prev !== "cancelled"
              : SUPPLY_FLOW.indexOf(cur) === SUPPLY_FLOW.indexOf(prev) + 1;
            if (!legal) return null;
          }
        }
        return { id, item: r.item.trim(), quantity: r.quantity, category: r.category, priority: r.priority, status: r.status, destination, requestedBy, history: history.value, createdAt, updatedAt };
      }
      case "comms": {
        if (!textOk(r.channel, 60, true) || !textOk(r.body, 1000, true) || !PRECEDENCE.includes(r.precedence)) return null;
        if (r.classification !== undefined && r.classification !== "unclassified") return null;
        const sender = optStr(r.sender, 60); if (sender === null) return null;
        const acknowledged = r.acknowledged === true;
        if (r.acknowledged !== undefined && typeof r.acknowledged !== "boolean") return null;
        const acknowledgedAt = isoOrNull(r.acknowledgedAt);
        if (acknowledged && !acknowledgedAt) return null;
        if (!acknowledged && acknowledgedAt) return null;
        return { id, channel: r.channel.trim(), body: r.body.trim(), classification: "unclassified", precedence: r.precedence, sender, acknowledged, acknowledgedAt, postedAt: isoOrNull(r.postedAt), editedAt: isoOrNull(r.editedAt) };
      }
      case "tasks": {
        if (!textOk(r.name, 100, true) || !TASK_PHASES.includes(r.phase) || !TASK_STATUS.includes(r.status)) return null;
        const owner = optStr(r.owner, 60); if (owner === null) return null;
        if (typeof r.startOffset !== "number" || !Number.isFinite(r.startOffset) || r.startOffset < 0 || r.startOffset > 100000) return null;
        if (typeof r.durationHours !== "number" || !Number.isFinite(r.durationHours) || r.durationHours <= 0 || r.durationHours > 100000) return null;
        if (!Array.isArray(r.dependsOn) || r.dependsOn.length > 100) return null;
        const dependsOn = [];
        for (const d of r.dependsOn) {
          if (typeof d !== "string" || !d.trim() || d === id) return null;
          if (!dependsOn.includes(d)) dependsOn.push(d);
        }
        const history = historyOf(r.history, (h) =>
          TASK_STATUS.includes(h.status) ? { status: h.status } : null);
        if (history.error) return null;
        if (history.value.length && history.value[history.value.length - 1].status !== r.status) return null;
        return { id, name: r.name.trim(), phase: r.phase, status: r.status, dependsOn, owner, startOffset: r.startOffset, durationHours: r.durationHours, history: history.value, createdAt, updatedAt };
      }
      case "markers": {
        if (r.isCopMarker !== true) return null;
        if (!textOk(r.label, 80, true) || !MARKER_KINDS.includes(r.kind) || !AFFILIATIONS.includes(r.affiliation)) return null;
        const note = optStr(r.note, 240); if (note === null) return null;
        const coords = coordsOf(r); if (!coords || coords.lat === null) return null;
        return { id, kind: r.kind, label: r.label.trim(), ...coords, affiliation: r.affiliation, note, isCopMarker: true, createdAt, updatedAt };
      }
      default: return null;
    }
  }

  function sectionRows(s, section, userId) {
    if (!userId) return { rows: [], invalid: 0 };
    const { rows: raw, bucketInvalid } = rawRows(s, section, userId);
    const rows = [];
    let invalid = bucketInvalid;
    const seenUnitNames = new Set();
    for (const [key, r] of raw) {
      const row = project(section, key, r);
      if (!row) { invalid++; continue; }
      if (section === "units") {
        const nameKey = row.name.toLowerCase();
        if (seenUnitNames.has(nameKey)) { invalid++; continue; }
        seenUnitNames.add(nameKey);
      }
      rows.push(row);
    }
    return { rows, invalid };
  }
  function allSections(s, userId) {
    const out = {};
    let invalidTotal = 0;
    const invalidBySection = {};
    for (const section of SECTIONS) {
      const { rows, invalid } = sectionRows(s, section, userId);
      out[section] = rows;
      invalidBySection[section] = invalid;
      invalidTotal += invalid;
    }
    out.invalidRecords = { total: invalidTotal, bySection: invalidBySection,
      note: invalidTotal ? "Stored records that could not be read as recorded were excluded from every count and list." : null };
    return out;
  }
  function findRow(s, section, userId, id) {
    const map = userMap(s, STATE_KEY[section], userId, false);
    if (!map || !map.has(id)) return { error: "record not found" };
    const row = project(section, id, map.get(id));
    if (!row) return { error: "that stored record could not be read as recorded — it was not changed" };
    return { map, row };
  }
  function putRow(s, section, userId, row) {
    userMap(s, STATE_KEY[section], userId).set(row.id, row);
    save();
    return row;
  }
  function writeGate(ctx, params) {
    const userId = actorId(ctx);
    if (!userId) return { error: AUTH_REFUSAL() };
    const p = paramsOf(params);
    if (!p) return { error: refuse("inputs must be an object") };
    const s = getState();
    if (!s) return { error: refuse("STATE unavailable") };
    return { userId, p, s };
  }
  function readGate(ctx, params) {
    const p = paramsOf(params);
    if (!p) return { error: refuse("inputs must be an object") };
    const s = getState();
    if (!s) return { error: refuse("STATE unavailable") };
    return { userId: actorId(ctx), p, s };
  }

  /* ── Units / personnel / equipment / training / orders ── */

  // Upsert helper: id supplied must name an existing valid row.
  function upsertTarget(s, section, userId, p, label) {
    if (p.id === undefined || p.id === null || p.id === "") return { existing: null };
    const id = idOf(p.id, `${label} id`);
    if (id.error) return { error: refuse(id.error) };
    const found = findRow(s, section, userId, id.value);
    if (found.error) return { error: refuse(found.error === "record not found" ? `${label} not found — nothing was created` : found.error) };
    return { existing: found.row };
  }
  const retain = (v, existing, fallback) => (v === undefined ? (existing ? existing : fallback) : v);

  registerLensAction("defense", "unit-upsert", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const t = upsertTarget(g.s, "units", g.userId, g.p, "unit"); if (t.error) return t.error;
    const ex = t.existing;
    const name = reqText(g.p.name, "unit name", 80); if (name.error) return refuse(name.error);
    const kind = enumOf(g.p.kind, UNIT_KINDS, "unit kind", ex?.kind || "company"); if (kind.error) return refuse(kind.error);
    const phase = enumOf(g.p.phase, UNIT_PHASES, "phase", ex?.phase || "prepare"); if (phase.error) return refuse(phase.error);
    const parentName = optText(g.p.parentName, "parent unit", 80); if (parentName.error) return refuse(parentName.error);
    const commander = optText(g.p.commander, "commander", 80); if (commander.error) return refuse(commander.error);
    const firstSergeant = optText(g.p.firstSergeant, "first sergeant", 80); if (firstSergeant.error) return refuse(firstSergeant.error);
    let authorized;
    if (g.p.authorized === undefined) authorized = ex ? ex.authorized : null;
    else if (g.p.authorized === null || g.p.authorized === "") authorized = null;
    else {
      const r = intOf(g.p.authorized, "authorized strength", 0, 1000000);
      if (r.error) return refuse(r.error);
      authorized = r.value;
    }
    const dup = sectionRows(g.s, "units", g.userId).rows
      .some((u) => u.name.toLowerCase() === name.value.toLowerCase() && u.id !== ex?.id);
    if (dup) return refuse("a unit with that name is already on the board — personnel assignment is by unit name, so names must be distinct");
    const now = nowIso();
    const unit = putRow(g.s, "units", g.userId, {
      id: ex?.id || nextId("unit"), name: name.value, kind: kind.value,
      parentName: retain(parentName.value, ex?.parentName, ""),
      commander: retain(commander.value, ex?.commander, ""),
      firstSergeant: retain(firstSergeant.value, ex?.firstSergeant, ""),
      authorized, phase: phase.value,
      createdAt: ex?.createdAt || now, updatedAt: now,
    });
    return { ok: true, result: { unit } };
  });

  registerLensAction("defense", "unit-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "unit id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "units", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "unit not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value, note: "Unit record deleted. Personnel/equipment records naming this unit are preserved and now read as unassigned to a unit record." } };
  });

  registerLensAction("defense", "personnel-upsert", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const t = upsertTarget(g.s, "personnel", g.userId, g.p, "person"); if (t.error) return t.error;
    const ex = t.existing;
    const name = reqText(g.p.name, "name", 80); if (name.error) return refuse(name.error);
    const availability = enumOf(g.p.availability, AVAILABILITY, "availability", ex?.availability || "available");
    if (availability.error) return refuse(availability.error);
    const rank = optText(g.p.rank, "rank", 40); if (rank.error) return refuse(rank.error);
    const role = optText(g.p.role, "role", 60); if (role.error) return refuse(role.error);
    const unit = optText(g.p.unit, "unit", 80); if (unit.error) return refuse(unit.error);
    const assignment = optText(g.p.assignment, "assignment", 80); if (assignment.error) return refuse(assignment.error);
    const now = nowIso();
    const person = putRow(g.s, "personnel", g.userId, {
      id: ex?.id || nextId("person"), name: name.value,
      rank: retain(rank.value, ex?.rank, ""), role: retain(role.value, ex?.role, ""),
      unit: retain(unit.value, ex?.unit, ""), assignment: retain(assignment.value, ex?.assignment, ""),
      availability: availability.value, createdAt: ex?.createdAt || now, updatedAt: now,
    });
    return { ok: true, result: { person } };
  });

  registerLensAction("defense", "personnel-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "person id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "personnel", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "person not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("defense", "asset-upsert", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const t = upsertTarget(g.s, "assets", g.userId, g.p, "asset"); if (t.error) return t.error;
    const ex = t.existing;
    const designation = reqText(g.p.designation, "designation", 80); if (designation.error) return refuse(designation.error);
    const type = enumOf(g.p.type, ASSET_TYPES, "equipment type", ex?.type || "vehicle"); if (type.error) return refuse(type.error);
    const status = enumOf(g.p.status, ASSET_STATUS, "equipment status", ex?.status || "operational"); if (status.error) return refuse(status.error);
    const assignedUnit = optText(g.p.assignedUnit, "assigned unit", 80); if (assignedUnit.error) return refuse(assignedUnit.error);
    let readiness;
    if (g.p.readiness === undefined) readiness = ex ? ex.readiness : null;
    else if (g.p.readiness === null || g.p.readiness === "") readiness = null;
    else {
      const r = numOf(g.p.readiness, "readiness", 0, 100);
      if (r.error) return refuse(r.error);
      readiness = r.value;
    }
    const coords = coordPair(g.p); if (coords.error) return refuse(coords.error);
    const now = nowIso();
    const asset = putRow(g.s, "assets", g.userId, {
      id: ex?.id || nextId("asset"), designation: designation.value, type: type.value, status: status.value,
      readiness, assignedUnit: retain(assignedUnit.value, ex?.assignedUnit, ""),
      lat: coords.value === undefined ? (ex?.lat ?? null) : coords.value === null ? null : coords.value.lat,
      lon: coords.value === undefined ? (ex?.lon ?? null) : coords.value === null ? null : coords.value.lon,
      createdAt: ex?.createdAt || now, updatedAt: now,
    });
    return { ok: true, result: { asset } };
  });

  registerLensAction("defense", "asset-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "asset id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "assets", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "asset not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("defense", "training-upsert", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const t = upsertTarget(g.s, "training", g.userId, g.p, "training record"); if (t.error) return t.error;
    const ex = t.existing;
    const title = reqText(g.p.title, "training title", 100); if (title.error) return refuse(title.error);
    const kind = enumOf(g.p.kind, TRAINING_KINDS, "training kind", ex?.kind || "other"); if (kind.error) return refuse(kind.error);
    const status = enumOf(g.p.status, TRAINING_STATUS, "training status", ex?.status || "scheduled"); if (status.error) return refuse(status.error);
    const unit = optText(g.p.unit, "unit", 80); if (unit.error) return refuse(unit.error);
    const note = optText(g.p.note, "note", 240); if (note.error) return refuse(note.error);
    const date = dateOf(g.p.date, "training date"); if (date.error) return refuse(date.error);
    const nextDate = date.value === undefined ? (ex?.date ?? null) : date.value;
    const nextUnit = retain(unit.value, ex?.unit, "");
    if (ex && ex.status !== "scheduled" && status.value !== ex.status) {
      return refuse(`training record is ${ex.status} — that state is final on this board; record a new training entry instead`);
    }
    // A Calendar claim belongs to the exact title/date/unit sent;
    // editing any of them clears the claim so it can be re-sent.
    const claimStands = ex?.calendarEventId
      && ex.title === title.value && ex.date === nextDate && ex.unit === nextUnit;
    const now = nowIso();
    const rec = putRow(g.s, "training", g.userId, {
      id: ex?.id || nextId("training"), title: title.value, unit: nextUnit, kind: kind.value,
      date: nextDate, status: status.value, note: retain(note.value, ex?.note, ""),
      calendarEventId: claimStands ? ex.calendarEventId : null,
      createdAt: ex?.createdAt || now, updatedAt: now,
    });
    return { ok: true, result: { training: rec } };
  });

  registerLensAction("defense", "training-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "training id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "training", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "training record not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value, note: found.row.calendarEventId ? "Training record deleted. Any Calendar event already sent from it is not deleted by this board." : undefined } };
  });

  registerLensAction("defense", "order-upsert", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const t = upsertTarget(g.s, "orders", g.userId, g.p, "order"); if (t.error) return t.error;
    const ex = t.existing;
    const title = reqText(g.p.title, "order title", 120); if (title.error) return refuse(title.error);
    const kind = enumOf(g.p.kind, ORDER_KINDS, "order kind", ex?.kind || "other"); if (kind.error) return refuse(kind.error);
    const issuedBy = optText(g.p.issuedBy, "issued by", 60); if (issuedBy.error) return refuse(issuedBy.error);
    const body = optText(g.p.body, "order body", 2000); if (body.error) return refuse(body.error);
    const now = nowIso();
    const rec = putRow(g.s, "orders", g.userId, {
      id: ex?.id || nextId("order"), title: title.value, kind: kind.value,
      issuedBy: retain(issuedBy.value, ex?.issuedBy, ""),
      issuedAt: ex?.issuedAt || now,
      body: retain(body.value, ex?.body, ""),
      acknowledged: ex?.acknowledged || false,
      acknowledgedAt: ex?.acknowledgedAt || null,
      ackNote: ex?.ackNote || "",
      createdAt: ex?.createdAt || now, updatedAt: now,
    });
    return { ok: true, result: { order: rec, note: "Order record saved in Concord. Saving or acknowledging here transmits nothing to any unit or command system." } };
  });

  registerLensAction("defense", "order-ack", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "order id"); if (id.error) return refuse(id.error);
    const note = optText(g.p.note, "ack note", 240); if (note.error) return refuse(note.error);
    const found = findRow(g.s, "orders", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "order not found" : found.error);
    const rec = found.row;
    if (!rec.acknowledged) {
      rec.acknowledged = true;
      rec.acknowledgedAt = nowIso();
      rec.ackNote = note.value || "";
      rec.updatedAt = rec.acknowledgedAt;
      putRow(g.s, "orders", g.userId, rec);
    }
    return { ok: true, result: { order: rec, note: "Acknowledgement recorded on this board only — nothing was transmitted." } };
  });

  registerLensAction("defense", "order-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "order id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "orders", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "order not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  /* ── Watchlist / supply / comms / mission tasks / markers ── */

  registerLensAction("defense", "threat-add", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const name = reqText(g.p.name, "name", 100); if (name.error) return refuse(name.error);
    const severity = enumOf(g.p.severity, SEVERITIES, "severity", "low"); if (severity.error) return refuse(severity.error);
    const category = optText(g.p.category, "category", 40); if (category.error) return refuse(category.error);
    const region = optText(g.p.region, "region", 60); if (region.error) return refuse(region.error);
    const source = optText(g.p.source, "source", 120); if (source.error) return refuse(source.error);
    const note = optText(g.p.note, "note", 240); if (note.error) return refuse(note.error);
    const coords = coordPair(g.p); if (coords.error) return refuse(coords.error);
    const now = nowIso();
    const threat = putRow(g.s, "threats", g.userId, {
      id: nextId("threat"), name: name.value, category: category.value || "general",
      severity: severity.value, status: "watching", region: region.value || "",
      source: source.value || "", note: note.value || "",
      lat: coords.value ? coords.value.lat : null, lon: coords.value ? coords.value.lon : null,
      history: [{ at: now, event: "added", severity: severity.value }],
      createdAt: now, updatedAt: now,
    });
    return { ok: true, result: { threat } };
  });

  registerLensAction("defense", "threat-escalate", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "threat id"); if (id.error) return refuse(id.error);
    const direction = enumOf(g.p.direction, ["up", "down"], "direction", "up"); if (direction.error) return refuse(direction.error);
    let status;
    if (g.p.status !== undefined) {
      status = enumOf(g.p.status, THREAT_STATUS, "status"); if (status.error) return refuse(status.error);
    }
    const found = findRow(g.s, "threats", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "threat not found" : found.error);
    const t = found.row;
    if (t.status === "neutralized" && status?.value !== "watching") {
      return refuse("watchlist item is closed (neutralized as recorded) — reopen it before changing severity");
    }
    const idx = SEVERITIES.indexOf(t.severity);
    const next = SEVERITIES[Math.max(0, Math.min(SEVERITIES.length - 1, idx + (direction.value === "down" ? -1 : 1)))];
    const changed = next !== t.severity || (status && status.value !== t.status);
    if (changed) {
      const now = nowIso();
      if (next !== t.severity) {
        t.severity = next;
        t.history.push({ at: now, event: direction.value === "down" ? "deescalated" : "escalated", severity: next });
      }
      if (status && status.value !== t.status) {
        t.status = status.value;
        t.history.push({ at: now, event: `status:${status.value}`, severity: t.severity });
      }
      t.updatedAt = now;
      putRow(g.s, "threats", g.userId, t);
    }
    return { ok: true, result: { threat: t, changed: !!changed } };
  });

  registerLensAction("defense", "threat-update", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "threat id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "threats", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "threat not found" : found.error);
    const t = { ...found.row, history: [...found.row.history] };
    // Validate everything before mutating anything.
    const edits = {};
    if (g.p.name !== undefined) { const r = reqText(g.p.name, "name", 100); if (r.error) return refuse(r.error); edits.name = r.value; }
    if (g.p.severity !== undefined) { const r = enumOf(g.p.severity, SEVERITIES, "severity"); if (r.error) return refuse(r.error); edits.severity = r.value; }
    if (g.p.status !== undefined) { const r = enumOf(g.p.status, THREAT_STATUS, "status"); if (r.error) return refuse(r.error); edits.status = r.value; }
    for (const [key, label, max] of [["category", "category", 40], ["region", "region", 60], ["source", "source", 120], ["note", "note", 240]]) {
      if (g.p[key] !== undefined) { const r = optText(g.p[key], label, max); if (r.error) return refuse(r.error); edits[key] = r.value; }
    }
    const coords = coordPair(g.p); if (coords.error) return refuse(coords.error);
    if (t.status === "neutralized" && edits.severity !== undefined && edits.severity !== t.severity
        && edits.status !== "watching" && edits.status !== "engaged") {
      return refuse("watchlist item is closed (neutralized as recorded) — reopen it before changing severity");
    }
    let changed = false;
    const now = nowIso();
    if (edits.status !== undefined && edits.status !== t.status) {
      t.status = edits.status; changed = true;
      t.history.push({ at: now, event: `status:${edits.status}`, severity: edits.severity ?? t.severity });
    }
    if (edits.severity !== undefined && edits.severity !== t.severity) {
      t.severity = edits.severity; changed = true;
      if (!t.history.length || t.history[t.history.length - 1].severity !== edits.severity) {
        t.history.push({ at: now, event: `severity:${edits.severity}`, severity: edits.severity });
      }
    }
    for (const key of ["name", "category", "region", "source", "note"]) {
      if (edits[key] !== undefined && edits[key] !== t[key]) { t[key] = key === "category" ? (edits[key] || "general") : edits[key]; changed = true; }
    }
    if (coords.value !== undefined) {
      const lat = coords.value === null ? null : coords.value.lat;
      const lon = coords.value === null ? null : coords.value.lon;
      if (lat !== t.lat || lon !== t.lon) { t.lat = lat; t.lon = lon; changed = true; }
    }
    if (changed) { t.updatedAt = now; putRow(g.s, "threats", g.userId, t); }
    return { ok: true, result: { threat: t, changed } };
  });

  registerLensAction("defense", "threat-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "threat id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "threats", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "threat not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("defense", "supply-request", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const item = reqText(g.p.item, "item", 80); if (item.error) return refuse(item.error);
    const quantity = intOf(g.p.quantity, "quantity", 1, 1000000);
    if (quantity.error || g.p.quantity === undefined) return refuse("quantity must be > 0");
    const category = enumOf(g.p.category, SUPPLY_CATEGORIES, "category", "equipment"); if (category.error) return refuse(category.error);
    const priority = enumOf(g.p.priority, SUPPLY_PRIORITIES, "priority", "routine"); if (priority.error) return refuse(priority.error);
    const destination = optText(g.p.destination, "destination", 80); if (destination.error) return refuse(destination.error);
    const requestedBy = optText(g.p.requestedBy, "requested by", 60); if (requestedBy.error) return refuse(requestedBy.error);
    const now = nowIso();
    const request = putRow(g.s, "supply", g.userId, {
      id: nextId("supply"), item: item.value, quantity: quantity.value,
      category: category.value, priority: priority.value, status: "requested",
      destination: destination.value || "", requestedBy: requestedBy.value || "",
      history: [{ at: now, status: "requested" }], createdAt: now, updatedAt: now,
    });
    return { ok: true, result: { request } };
  });

  registerLensAction("defense", "supply-advance", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "request id"); if (id.error) return refuse(id.error);
    let wanted;
    if (g.p.status !== undefined) {
      const r = enumOf(g.p.status, [...SUPPLY_FLOW, "cancelled"], "status");
      if (r.error) return refuse(r.error);
      wanted = r.value;
    }
    const found = findRow(g.s, "supply", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "request not found" : found.error);
    const req = found.row;
    if (req.status === "delivered" || req.status === "cancelled") {
      return refuse(`supply request is ${req.status} — that state is final; record a new request instead`);
    }
    const nextStep = SUPPLY_FLOW[SUPPLY_FLOW.indexOf(req.status) + 1];
    const next = wanted ?? nextStep;
    if (next !== "cancelled" && next !== nextStep) {
      return refuse(`supply status advances one confirmed step at a time: ${req.status} → ${nextStep} (or cancel)`);
    }
    const now = nowIso();
    req.status = next;
    req.history.push({ at: now, status: next });
    req.updatedAt = now;
    putRow(g.s, "supply", g.userId, req);
    return { ok: true, result: { request: req } };
  });

  registerLensAction("defense", "supply-update", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "request id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "supply", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "request not found" : found.error);
    const req = { ...found.row, history: [...found.row.history] };
    const edits = {};
    if (g.p.item !== undefined) { const r = reqText(g.p.item, "item", 80); if (r.error) return refuse(r.error); edits.item = r.value; }
    if (g.p.quantity !== undefined) { const r = intOf(g.p.quantity, "quantity", 1, 1000000); if (r.error) return refuse(r.error); edits.quantity = r.value; }
    if (g.p.category !== undefined) { const r = enumOf(g.p.category, SUPPLY_CATEGORIES, "category"); if (r.error) return refuse(r.error); edits.category = r.value; }
    if (g.p.priority !== undefined) { const r = enumOf(g.p.priority, SUPPLY_PRIORITIES, "priority"); if (r.error) return refuse(r.error); edits.priority = r.value; }
    if (g.p.destination !== undefined) { const r = optText(g.p.destination, "destination", 80); if (r.error) return refuse(r.error); edits.destination = r.value; }
    if (g.p.requestedBy !== undefined) { const r = optText(g.p.requestedBy, "requested by", 60); if (r.error) return refuse(r.error); edits.requestedBy = r.value; }
    let changed = false;
    for (const [key, value] of Object.entries(edits)) {
      if (req[key] !== value) { req[key] = value; changed = true; }
    }
    if (changed) { req.updatedAt = nowIso(); putRow(g.s, "supply", g.userId, req); }
    return { ok: true, result: { request: req, changed } };
  });

  registerLensAction("defense", "supply-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "request id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "supply", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "request not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("defense", "comms-post", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const channel = reqText(g.p.channel, "channel", 60); if (channel.error) return refuse(channel.error);
    const body = reqText(g.p.body, "body", 1000); if (body.error) return refuse(body.error);
    if (g.p.classification !== undefined && g.p.classification !== "unclassified") {
      return refuse("this board holds unclassified planning records only — do not enter classified information");
    }
    const precedence = enumOf(g.p.precedence, PRECEDENCE, "precedence", "routine"); if (precedence.error) return refuse(precedence.error);
    const sender = optText(g.p.sender, "sender", 60); if (sender.error) return refuse(sender.error);
    const message = putRow(g.s, "comms", g.userId, {
      id: nextId("msg"), channel: channel.value, body: body.value,
      classification: "unclassified", precedence: precedence.value,
      sender: sender.value || g.userId, acknowledged: false, acknowledgedAt: null,
      postedAt: nowIso(), editedAt: null,
    });
    return { ok: true, result: { message } };
  });

  registerLensAction("defense", "comms-update", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "message id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "comms", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "message not found" : found.error);
    const msg = { ...found.row };
    const edits = {};
    if (g.p.channel !== undefined) { const r = reqText(g.p.channel, "channel", 60); if (r.error) return refuse(r.error); edits.channel = r.value; }
    if (g.p.body !== undefined) { const r = reqText(g.p.body, "body", 1000); if (r.error) return refuse(r.error); edits.body = r.value; }
    if (g.p.precedence !== undefined) { const r = enumOf(g.p.precedence, PRECEDENCE, "precedence"); if (r.error) return refuse(r.error); edits.precedence = r.value; }
    if (g.p.sender !== undefined) { const r = optText(g.p.sender, "sender", 60); if (r.error) return refuse(r.error); edits.sender = r.value; }
    if (g.p.classification !== undefined && g.p.classification !== "unclassified") {
      return refuse("this board holds unclassified planning records only — do not enter classified information");
    }
    let changed = false;
    for (const [key, value] of Object.entries(edits)) {
      if (msg[key] !== value) { msg[key] = value; changed = true; }
    }
    if (changed) { msg.editedAt = nowIso(); putRow(g.s, "comms", g.userId, msg); }
    return { ok: true, result: { message: msg, changed } };
  });

  registerLensAction("defense", "comms-ack", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "message id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "comms", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "message not found" : found.error);
    const msg = found.row;
    if (!msg.acknowledged) {
      msg.acknowledged = true;
      msg.acknowledgedAt = nowIso();
      putRow(g.s, "comms", g.userId, msg);
    }
    return { ok: true, result: { message: msg } };
  });

  registerLensAction("defense", "comms-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "message id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "comms", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "message not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { deleted: id.value } };
  });

  function dependsOnOf(s, userId, v, selfId) {
    if (v === undefined) return { value: undefined };
    if (!Array.isArray(v) || v.length > 100) return { error: "dependsOn must be a list of task ids" };
    const tasks = sectionRows(s, "tasks", userId).rows;
    const ids = new Set(tasks.map((t) => t.id));
    const out = [];
    for (const d of v) {
      if (typeof d !== "string" || !d.trim()) return { error: "dependsOn must be a list of task ids" };
      if (d === selfId) return { error: "a task cannot depend on itself" };
      if (!ids.has(d)) return { error: "dependsOn names a task that is not on this board" };
      if (!out.includes(d)) out.push(d);
    }
    // Cycle check against the recorded graph with this edge set.
    if (selfId) {
      const graph = new Map(tasks.map((t) => [t.id, t.id === selfId ? out : t.dependsOn]));
      const visiting = new Set(), done = new Set();
      const visit = (node) => {
        if (done.has(node)) return false;
        if (visiting.has(node)) return true;
        visiting.add(node);
        for (const dep of graph.get(node) || []) if (visit(dep)) return true;
        visiting.delete(node); done.add(node);
        return false;
      };
      if (visit(selfId)) return { error: "those dependencies would form a cycle" };
    }
    return { value: out };
  }

  registerLensAction("defense", "mission-task-add", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const name = reqText(g.p.name, "name", 100); if (name.error) return refuse(name.error);
    const phase = enumOf(g.p.phase, TASK_PHASES, "phase", "shaping"); if (phase.error) return refuse(phase.error);
    const owner = optText(g.p.owner, "owner", 60); if (owner.error) return refuse(owner.error);
    const startOffset = numOf(g.p.startOffset, "startOffset", 0, 100000, 0); if (startOffset.error) return refuse(startOffset.error);
    const durationHours = numOf(g.p.durationHours, "durationHours", 0.01, 100000, 24); if (durationHours.error) return refuse(durationHours.error);
    const deps = dependsOnOf(g.s, g.userId, g.p.dependsOn, null); if (deps.error) return refuse(deps.error);
    const now = nowIso();
    const task = putRow(g.s, "tasks", g.userId, {
      id: nextId("task"), name: name.value, phase: phase.value, status: "pending",
      dependsOn: deps.value || [], owner: owner.value || "",
      startOffset: startOffset.value, durationHours: durationHours.value,
      history: [{ at: now, status: "pending" }], createdAt: now, updatedAt: now,
    });
    return { ok: true, result: { task } };
  });

  registerLensAction("defense", "mission-task-update", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "task id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "tasks", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "task not found" : found.error);
    const task = { ...found.row, dependsOn: [...found.row.dependsOn], history: [...found.row.history] };
    const edits = {};
    if (g.p.name !== undefined) { const r = reqText(g.p.name, "name", 100); if (r.error) return refuse(r.error); edits.name = r.value; }
    if (g.p.phase !== undefined) { const r = enumOf(g.p.phase, TASK_PHASES, "phase"); if (r.error) return refuse(r.error); edits.phase = r.value; }
    if (g.p.status !== undefined) { const r = enumOf(g.p.status, TASK_STATUS, "status"); if (r.error) return refuse(r.error); edits.status = r.value; }
    if (g.p.owner !== undefined) { const r = optText(g.p.owner, "owner", 60); if (r.error) return refuse(r.error); edits.owner = r.value; }
    if (g.p.startOffset !== undefined) { const r = numOf(g.p.startOffset, "startOffset", 0, 100000); if (r.error) return refuse(r.error); edits.startOffset = r.value; }
    if (g.p.durationHours !== undefined) { const r = numOf(g.p.durationHours, "durationHours", 0.01, 100000); if (r.error) return refuse(r.error); edits.durationHours = r.value; }
    const deps = dependsOnOf(g.s, g.userId, g.p.dependsOn, id.value); if (deps.error) return refuse(deps.error);
    if (deps.value !== undefined) edits.dependsOn = deps.value;
    const nextStatus = edits.status ?? task.status;
    const nextDeps = edits.dependsOn ?? task.dependsOn;
    if (nextStatus === "complete") {
      const byId = new Map(sectionRows(g.s, "tasks", g.userId).rows.map((t) => [t.id, t]));
      const incomplete = nextDeps.filter((d) => byId.get(d)?.status !== "complete");
      if (incomplete.length) return refuse("task cannot be marked complete while a dependency is incomplete");
    }
    let changed = false;
    const now = nowIso();
    for (const [key, value] of Object.entries(edits)) {
      const same = Array.isArray(value) ? JSON.stringify(value) === JSON.stringify(task[key]) : task[key] === value;
      if (!same) { task[key] = value; changed = true; }
    }
    if (edits.status !== undefined && edits.status !== found.row.status) {
      task.history.push({ at: now, status: edits.status });
    }
    if (changed) { task.updatedAt = now; putRow(g.s, "tasks", g.userId, task); }
    return { ok: true, result: { task, changed } };
  });

  registerLensAction("defense", "mission-task-delete", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "task id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "tasks", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "task not found" : found.error);
    found.map.delete(id.value);
    // Strip dangling dependency references from valid rows.
    for (const row of sectionRows(g.s, "tasks", g.userId).rows) {
      if (row.dependsOn.includes(id.value)) {
        row.dependsOn = row.dependsOn.filter((d) => d !== id.value);
        if (row.status === "complete") { /* completion stands; dep record is gone */ }
        row.updatedAt = nowIso();
        found.map.set(row.id, row);
      }
    }
    save();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("defense", "cop-add", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const kind = enumOf(g.p.kind, MARKER_KINDS, "kind");
    if (kind.error || g.p.kind === undefined) return refuse("kind must be asset|threat|operation");
    const label = reqText(g.p.label, "label", 80); if (label.error) return refuse(label.error);
    const affiliation = enumOf(g.p.affiliation, AFFILIATIONS, "affiliation", "unknown"); if (affiliation.error) return refuse(affiliation.error);
    const note = optText(g.p.note, "note", 240); if (note.error) return refuse(note.error);
    const coords = coordPair(g.p); if (coords.error) return refuse(coords.error);
    if (!coords.value) return refuse("latitude and longitude must be recorded together");
    const now = nowIso();
    const marker = putRow(g.s, "markers", g.userId, {
      id: nextId("cop"), kind: kind.value, label: label.value,
      lat: coords.value.lat, lon: coords.value.lon,
      affiliation: affiliation.value, note: note.value || "",
      isCopMarker: true, createdAt: now, updatedAt: now,
    });
    return { ok: true, result: { marker } };
  });

  registerLensAction("defense", "cop-update", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "marker id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "markers", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "marker not found" : found.error);
    const marker = { ...found.row };
    const edits = {};
    if (g.p.label !== undefined) { const r = reqText(g.p.label, "label", 80); if (r.error) return refuse(r.error); edits.label = r.value; }
    if (g.p.kind !== undefined) { const r = enumOf(g.p.kind, MARKER_KINDS, "kind"); if (r.error) return refuse(r.error); edits.kind = r.value; }
    if (g.p.affiliation !== undefined) { const r = enumOf(g.p.affiliation, AFFILIATIONS, "affiliation"); if (r.error) return refuse(r.error); edits.affiliation = r.value; }
    if (g.p.note !== undefined) { const r = optText(g.p.note, "note", 240); if (r.error) return refuse(r.error); edits.note = r.value; }
    // Partial coordinate edit: one axis may move, the other stands.
    let coords;
    if ((g.p.lat === undefined) !== (g.p.lon === undefined)) {
      const lat = g.p.lat === undefined ? marker.lat : numOf(g.p.lat, "latitude", -90, 90).value;
      const lon = g.p.lon === undefined ? marker.lon : numOf(g.p.lon, "longitude", -180, 180).value;
      if (lat === undefined) return refuse("lat must be -90..90");
      if (lon === undefined) return refuse("lon must be -180..180");
      coords = { value: { lat, lon } };
    } else {
      coords = coordPair(g.p); if (coords.error) return refuse(coords.error);
    }
    if (coords.value === null) return refuse("a marker needs recorded coordinates — delete the marker instead of clearing them");
    let changed = false;
    for (const [key, value] of Object.entries(edits)) {
      if (marker[key] !== value) { marker[key] = value; changed = true; }
    }
    if (coords.value && (coords.value.lat !== marker.lat || coords.value.lon !== marker.lon)) {
      marker.lat = coords.value.lat; marker.lon = coords.value.lon; changed = true;
    }
    if (changed) { marker.updatedAt = nowIso(); putRow(g.s, "markers", g.userId, marker); }
    return { ok: true, result: { marker, changed } };
  });

  registerLensAction("defense", "cop-remove", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.id, "marker id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "markers", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "marker not found" : found.error);
    found.map.delete(id.value); save();
    return { ok: true, result: { removed: id.value } };
  });

  /* ── Reads: individual boards, aggregate, feed, map, plan ── */

  const pctOf = (num, den) => (den > 0 ? Math.round((num / den) * 100) : null);
  function pillarWords(pct) {
    if (pct === null) return "No records — not rated";
    if (pct >= 95) return "Ready";
    if (pct >= 85) return "Mostly ready";
    if (pct >= 65) return "Ready with gaps";
    if (pct >= 40) return "Stretched";
    return "Not ready on these records";
  }
  const byName = (a, b) => a.name.localeCompare(b.name);

  function assetRollup(assets) {
    const byStatus = { operational: 0, maintenance: 0, deployed: 0, decommissioned: 0 };
    const byType = {};
    for (const a of assets) {
      byStatus[a.status]++;
      if (!byType[a.type]) byType[a.type] = { total: 0, operational: 0, maintenance: 0, deployed: 0, decommissioned: 0 };
      byType[a.type].total++; byType[a.type][a.status]++;
    }
    const inServiceAssets = assets.filter((a) => a.status !== "decommissioned");
    const recorded = inServiceAssets.filter((a) => a.readiness !== null);
    const fleetReadiness = recorded.length
      ? Math.round(recorded.reduce((m, a) => m + a.readiness, 0) / recorded.length) : null;
    return {
      byStatus, byType, inService: inServiceAssets.length,
      operational: inServiceAssets.filter((a) => a.status === "operational" || a.status === "deployed").length,
      fleetReadiness, readinessRecorded: recorded.length,
      readinessMissing: inServiceAssets.length - recorded.length,
      availabilityPct: pctOf(inServiceAssets.filter((a) => a.status === "operational" || a.status === "deployed").length, inServiceAssets.length),
      lowReadiness: assets.filter((a) => a.status !== "decommissioned" && a.readiness !== null && a.readiness < 60)
        .sort((a, b) => a.readiness - b.readiness)
        .map((a) => ({ id: a.id, designation: a.designation, readiness: a.readiness, status: a.status })),
      rollupStatus: fleetReadiness === null ? "unknown" : fleetReadiness >= 80 ? "green" : fleetReadiness >= 55 ? "amber" : "red",
    };
  }

  registerLensAction("defense", "asset-rollup", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const { rows: assets, invalid } = sectionRows(g.s, "assets", g.userId);
    const roll = assetRollup(assets);
    return { ok: true, result: { assets, total: assets.length, ...roll, meanReadiness: roll.fleetReadiness, invalidRecords: invalid } };
  });

  registerLensAction("defense", "threat-board", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const { rows, invalid } = sectionRows(g.s, "threats", g.userId);
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    const threats = rows.sort((a, b) => rank[a.severity] - rank[b.severity] || byName(a, b));
    const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
    const byStatus = { watching: 0, engaged: 0, neutralized: 0 };
    for (const t of threats) { bySeverity[t.severity]++; byStatus[t.status]++; }
    return { ok: true, result: { threats, total: threats.length, bySeverity, byStatus, highestSeverity: threats[0]?.severity || "none", activeWatch: threats.filter((t) => t.status !== "neutralized").length, invalidRecords: invalid } };
  });

  registerLensAction("defense", "personnel-roster", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const { rows, invalid } = sectionRows(g.s, "personnel", g.userId);
    const roster = rows.sort(byName);
    const byAvailability = { available: 0, deployed: 0, transit: 0, leave: 0, unavailable: 0 };
    const byRole = {};
    for (const p of roster) {
      byAvailability[p.availability]++;
      if (p.role) byRole[p.role] = (byRole[p.role] || 0) + 1;
    }
    const unitNames = new Set(sectionRows(g.s, "units", g.userId).rows.map((u) => u.name));
    return { ok: true, result: { roster, total: roster.length, byAvailability, byRole, unassigned: roster.filter((p) => !p.unit || !unitNames.has(p.unit)).map((p) => ({ id: p.id, name: p.name })), deployable: byAvailability.available, invalidRecords: invalid } };
  });

  registerLensAction("defense", "supply-board", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const { rows, invalid } = sectionRows(g.s, "supply", g.userId);
    const rank = { flash: 0, urgent: 1, priority: 2, routine: 3 };
    const requests = rows.sort((a, b) => rank[a.priority] - rank[b.priority]
      || String(b.createdAt || "").localeCompare(String(a.createdAt || "")) || a.item.localeCompare(b.item));
    const byStatus = { requested: 0, approved: 0, in_transit: 0, delivered: 0, cancelled: 0 };
    const byCategory = {};
    for (const r of requests) { byStatus[r.status]++; byCategory[r.category] = (byCategory[r.category] || 0) + 1; }
    const openCount = requests.filter((r) => r.status !== "delivered" && r.status !== "cancelled").length;
    return { ok: true, result: { requests, total: requests.length, byStatus, byCategory, openCount, fulfillmentPct: pctOf(byStatus.delivered, byStatus.delivered + openCount), invalidRecords: invalid } };
  });

  registerLensAction("defense", "comms-log", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    let channelFilter = null;
    if (g.p.channel !== undefined) {
      const r = optText(g.p.channel, "channel", 60); if (r.error) return refuse(r.error);
      channelFilter = r.value || null;
    }
    const { rows, invalid } = sectionRows(g.s, "comms", g.userId);
    const all = rows.sort((a, b) => String(b.postedAt || "").localeCompare(String(a.postedAt || "")) || a.channel.localeCompare(b.channel));
    const messages = channelFilter ? all.filter((m) => m.channel === channelFilter) : all;
    return { ok: true, result: { messages, channels: [...new Set(all.map((m) => m.channel))].sort(), total: messages.length, unacknowledged: messages.filter((m) => !m.acknowledged).length, invalidRecords: invalid } };
  });

  registerLensAction("defense", "cop-map", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const markers = sectionRows(g.s, "markers", g.userId);
    const assets = sectionRows(g.s, "assets", g.userId);
    const threats = sectionRows(g.s, "threats", g.userId);
    const plotted = [
      ...markers.rows.map((m) => ({ ...m })),
      ...assets.rows.filter((a) => a.lat !== null).map((a) => ({ id: a.id, kind: "asset", label: a.designation, lat: a.lat, lon: a.lon, affiliation: "unknown", status: a.status })),
      ...threats.rows.filter((t) => t.lat !== null).map((t) => ({ id: t.id, kind: "threat", label: t.name, lat: t.lat, lon: t.lon, affiliation: "unknown", severity: t.severity })),
    ];
    const byKind = { asset: 0, threat: 0, operation: 0 };
    for (const m of plotted) byKind[m.kind]++;
    return { ok: true, result: {
      markers: plotted, count: plotted.length, byKind,
      totals: { asset: assets.rows.length, threat: threats.rows.length, operation: markers.rows.length },
      unmapped: {
        assets: assets.rows.filter((a) => a.lat === null).map((a) => ({ id: a.id, label: a.designation })),
        threats: threats.rows.filter((t) => t.lat === null).map((t) => ({ id: t.id, label: t.name })),
      },
      invalidRecords: markers.invalid + assets.invalid + threats.invalid,
      basis: "Schematic from recorded coordinates only — no terrain, live tracking, or affiliation is derived for equipment/watchlist records.",
    } };
  });

  function missionPlan(tasks) {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    let danglingDeps = 0;
    const clean = tasks.map((t) => {
      const dependsOn = t.dependsOn.filter((d) => byId.has(d));
      danglingDeps += t.dependsOn.length - dependsOn.length;
      return { ...t, dependsOn };
    });
    const cleanById = new Map(clean.map((t) => [t.id, t]));
    // Exclude tasks in dependency cycles (legacy/imported graphs).
    const state = new Map(); const cyclic = new Set();
    const visit = (id, stack) => {
      if (state.get(id) === "done") return;
      if (state.get(id) === "visiting") { for (const n of stack.slice(stack.indexOf(id))) cyclic.add(n); return; }
      state.set(id, "visiting"); stack.push(id);
      for (const dep of cleanById.get(id).dependsOn) visit(dep, stack);
      stack.pop(); state.set(id, "done");
    };
    for (const t of clean) visit(t.id, []);
    const usable = clean.filter((t) => !cyclic.has(t.id));
    const usableById = new Map(usable.map((t) => [t.id, t]));
    const start = new Map(); const predecessor = new Map();
    const earliest = (id) => {
      if (start.has(id)) return start.get(id);
      const t = usableById.get(id);
      let es = t.startOffset; let pred = null;
      for (const dep of t.dependsOn) {
        if (!usableById.has(dep)) continue;
        const depFinish = earliest(dep) + usableById.get(dep).durationHours;
        if (depFinish > es) { es = depFinish; pred = dep; }
      }
      start.set(id, es); predecessor.set(id, pred);
      return es;
    };
    const scheduled = usable.map((t) => {
      const es = earliest(t.id);
      return { ...t, earliestStart: es, finish: es + t.durationHours };
    }).sort((a, b) => a.earliestStart - b.earliestStart || byName(a, b));
    const totalDuration = scheduled.reduce((m, t) => Math.max(m, t.finish), 0);
    const criticalPath = [];
    let cursor = scheduled.filter((t) => t.finish === totalDuration)
      .sort((a, b) => byName(a, b))[0]?.id;
    while (cursor) { criticalPath.unshift(cursor); cursor = predecessor.get(cursor); }
    const phases = TASK_PHASES.map((phase) => {
      const ts = scheduled.filter((t) => t.phase === phase);
      return { phase, count: ts.length, complete: ts.filter((t) => t.status === "complete").length };
    }).filter((p) => p.count > 0);
    const blocked = scheduled.filter((t) => t.status !== "complete"
      && t.dependsOn.some((d) => usableById.get(d)?.status !== "complete"))
      .map((t) => ({ id: t.id, name: t.name }));
    return { scheduled, phases, criticalPath, blocked, totalDuration, danglingDeps, cyclicTasks: cyclic.size };
  }

  registerLensAction("defense", "mission-plan", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const { rows, invalid } = sectionRows(g.s, "tasks", g.userId);
    const plan = missionPlan(rows);
    return { ok: true, result: {
      tasks: plan.scheduled, phases: plan.phases, criticalPath: plan.criticalPath,
      blocked: plan.blocked, totalDurationHours: plan.totalDuration,
      completionPct: pctOf(rows.filter((t) => t.status === "complete").length, rows.length),
      danglingDeps: plan.danglingDeps, cyclicTasks: plan.cyclicTasks, invalidRecords: invalid,
    } };
  });

  registerLensAction("defense", "activity-feed", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    const limit = { value: typeof g.p.limit === "number" && Number.isFinite(g.p.limit)
      ? Math.max(1, Math.min(100, Math.floor(g.p.limit))) : 50 };
    const all = allSections(g.s, g.userId);
    const events = [];
    const push = (at, kind, text) => { if (at) events.push({ at, kind, text }); };
    for (const u of all.units) {
      push(u.createdAt, "unit", `Unit added — ${u.name}`);
      if (u.updatedAt && u.updatedAt !== u.createdAt) push(u.updatedAt, "unit", `Unit updated — ${u.name} (phase ${u.phase})`);
    }
    for (const a of all.assets) {
      push(a.createdAt, "asset", `Asset added — ${a.designation}`);
      if (a.updatedAt && a.updatedAt !== a.createdAt) push(a.updatedAt, "asset", `Asset updated — ${a.designation} (${a.status}${a.readiness !== null ? `, ${a.readiness}%` : ""})`);
    }
    for (const t of all.threats) {
      if (t.history.length) {
        for (const h of t.history) {
          const verb = h.event === "added" ? "Threat added" : h.event === "escalated" ? "Threat escalated"
            : h.event === "deescalated" ? "Threat de-escalated"
            : h.event.startsWith("status:") ? `Threat status ${h.event.slice(7)}` : "Threat updated";
          push(h.at, "threat", `${verb} — ${t.name} (${h.severity})`);
        }
      } else push(t.createdAt, "threat", `Threat added — ${t.name} (${t.severity})`);
    }
    for (const t of all.tasks) {
      if (t.history.length) {
        t.history.forEach((h, i) => push(h.at, "mission",
          i === 0 ? `Mission task added — ${t.name}` : `Mission task ${h.status.replace("_", " ")} — ${t.name}`));
      } else push(t.createdAt, "mission", `Mission task added — ${t.name}`);
    }
    for (const p of all.personnel) {
      push(p.createdAt, "personnel", `Personnel added — ${p.name}`);
      if (p.updatedAt && p.updatedAt !== p.createdAt) push(p.updatedAt, "personnel", `Personnel updated — ${p.name} (${p.availability})`);
    }
    for (const r of all.supply) {
      if (r.history.length) for (const h of r.history) push(h.at, "supply", `Supply ${h.status} — ${r.item} ×${r.quantity}`);
      else push(r.createdAt, "supply", `Supply requested — ${r.item} ×${r.quantity}`);
    }
    for (const o of all.orders) {
      push(o.issuedAt || o.createdAt, "order", `Order recorded — ${o.kind} ${o.title}`);
      if (o.acknowledgedAt) push(o.acknowledgedAt, "order", `Order acknowledged on this board — ${o.title}`);
    }
    for (const t of all.training) {
      push(t.createdAt, "training", `Training recorded — ${t.title} (${t.status})`);
      if (t.updatedAt && t.updatedAt !== t.createdAt) push(t.updatedAt, "training", `Training updated — ${t.title} (${t.status})`);
    }
    for (const m of all.comms) {
      push(m.postedAt, "comms", `Comms post on ${m.channel}${m.sender ? ` — ${m.sender}` : ""}`);
      if (m.acknowledgedAt) push(m.acknowledgedAt, "comms", `Comms acknowledged on ${m.channel}${m.sender ? ` — ${m.sender}` : ""}`);
    }
    for (const m of all.markers) push(m.createdAt, "map", `Map marker plotted — ${m.label}`);
    events.sort((a, b) => b.at.localeCompare(a.at)); // stable: same-instant trails keep recorded order
    return { ok: true, result: { events: events.slice(0, limit.value), total: events.length, truncated: events.length > limit.value, invalidRecords: all.invalidRecords.total } };
  });

  function readinessBoard(s, userId) {
    const all = allSections(s, userId);
    const { units, personnel, assets, training, orders, threats, supply, comms, tasks, markers } = all;
    const unitRows = units.map((u) => {
      const assigned = personnel.filter((p) => p.unit === u.name);
      const unitAssets = assets.filter((a) => a.assignedUnit === u.name);
      const inService = unitAssets.filter((a) => a.status !== "decommissioned");
      const operational = inService.filter((a) => a.status === "operational" || a.status === "deployed").length;
      const unitTraining = training.filter((t) => t.unit === u.name && t.status !== "cancelled");
      return {
        ...u, assignedPersonnel: assigned.length,
        availablePersonnel: assigned.filter((p) => p.availability === "available").length,
        fillPct: u.authorized ? pctOf(assigned.length, u.authorized) : null,
        equipmentTotal: unitAssets.length, equipmentInService: inService.length,
        equipmentOperational: operational, equipmentPct: pctOf(operational, inService.length),
        trainingComplete: unitTraining.filter((t) => t.status === "complete").length,
        trainingTotal: unitTraining.length,
        trainingPct: pctOf(unitTraining.filter((t) => t.status === "complete").length, unitTraining.length),
      };
    }).sort((a, b) => {
      const rank = { headquarters: 0, company: 1, platoon: 2, detachment: 3, other: 4 };
      return rank[a.kind] - rank[b.kind] || a.parentName.localeCompare(b.parentName) || byName(a, b);
    });
    const unitNames = new Set(units.map((u) => u.name));
    const unassignedPersonnel = personnel.filter((p) => !p.unit || !unitNames.has(p.unit));
    const byAvailability = { available: 0, deployed: 0, transit: 0, leave: 0, unavailable: 0 };
    const byRank = {}, byRole = {};
    for (const p of personnel) {
      byAvailability[p.availability]++;
      const rank = p.rank || "Rank not recorded"; byRank[rank] = (byRank[rank] || 0) + 1;
      const role = p.role || "Role/MOS not recorded"; byRole[role] = (byRole[role] || 0) + 1;
    }
    const roll = assetRollup(assets);
    const trainingCounted = training.filter((t) => t.status !== "cancelled");
    const trainingComplete = trainingCounted.filter((t) => t.status === "complete").length;
    const supplyByStatus = { requested: 0, approved: 0, in_transit: 0, delivered: 0, cancelled: 0 };
    const supplyByCategory = {};
    for (const r of supply) { supplyByStatus[r.status]++; supplyByCategory[r.category] = (supplyByCategory[r.category] || 0) + 1; }
    const supplyOpen = supply.filter((r) => r.status !== "delivered" && r.status !== "cancelled").length;
    const threatBySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
    const threatByStatus = { watching: 0, engaged: 0, neutralized: 0 };
    for (const t of threats) { threatBySeverity[t.severity]++; threatByStatus[t.status]++; }
    const taskByPhase = {}, taskByStatus = { pending: 0, in_progress: 0, complete: 0, blocked: 0 };
    for (const t of tasks) {
      if (!taskByPhase[t.phase]) taskByPhase[t.phase] = { total: 0, complete: 0 };
      taskByPhase[t.phase].total++;
      if (t.status === "complete") taskByPhase[t.phase].complete++;
      taskByStatus[t.status]++;
    }
    const pillars = {
      personnel: { pct: pctOf(byAvailability.available, personnel.length), basis: personnel.length ? `${byAvailability.available} available of ${personnel.length} personnel records` : "No personnel records" },
      equipment: { pct: pctOf(roll.operational, roll.inService), basis: roll.inService ? `${roll.operational} operational/deployed of ${roll.inService} in-service equipment records` : "No in-service equipment records" },
      training: { pct: pctOf(trainingComplete, trainingCounted.length), basis: trainingCounted.length ? `${trainingComplete} complete of ${trainingCounted.length} training records (cancelled excluded)` : "No training records" },
      logistics: { pct: pctOf(supplyByStatus.delivered, supplyByStatus.delivered + supplyOpen), basis: (supplyByStatus.delivered + supplyOpen) ? `${supplyByStatus.delivered} delivered of ${supplyByStatus.delivered + supplyOpen} supply requests (cancelled excluded)` : "No supply requests" },
    };
    for (const p of Object.values(pillars)) p.words = pillarWords(p.pct);
    const rated = Object.entries(pillars).filter(([, p]) => p.pct !== null);
    // One rated pillar is not an overall figure: it needs at least two of
    // the four, and names itself partial until all four have records.
    const PILLARS = Object.keys(pillars).length;
    const overallPct = rated.length >= 2 ? Math.round(rated.reduce((sum, [, p]) => sum + p.pct, 0) / rated.length) : null;
    const overallWords = rated.length === 0 ? "No records — readiness cannot be derived"
      : overallPct === null ? `Partial: ${rated.length} of ${PILLARS} rated`
      : rated.length < PILLARS ? `${pillarWords(overallPct)} (partial: ${rated.length} of ${PILLARS} rated)`
      : pillarWords(overallPct);
    const sortedTraining = [...training].sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999")) || a.title.localeCompare(b.title));
    const sortedOrders = [...orders].sort((a, b) => String(b.issuedAt || "").localeCompare(String(a.issuedAt || "")) || a.title.localeCompare(b.title));
    const sortedComms = [...comms].sort((a, b) => String(b.postedAt || "").localeCompare(String(a.postedAt || "")) || a.channel.localeCompare(b.channel));
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    return {
      basis: BASIS, safety: SAFETY,
      counts: {
        units: units.length, personnel: personnel.length, assets: assets.length,
        inServiceAssets: roll.inService, operationalAssets: roll.operational,
        training: training.length, trainingCounted: trainingCounted.length, trainingComplete,
        orders: orders.length, ordersAwaitingAck: orders.filter((o) => !o.acknowledged).length,
        threats: threats.length, threatsActive: threats.filter((t) => t.status !== "neutralized").length,
        supply: supply.length, supplyOpen, supplyDelivered: supplyByStatus.delivered,
        comms: comms.length, commsUnacknowledged: comms.filter((m) => !m.acknowledged).length,
        tasks: tasks.length, tasksComplete: taskByStatus.complete, markers: markers.length,
        authorizedTotal: units.reduce((sum, u) => sum + (u.authorized || 0), 0),
        unitsWithAuthorized: units.filter((u) => u.authorized !== null).length,
        unassignedPersonnel: unassignedPersonnel.length,
      },
      readiness: {
        overallPct,
        overallWords, pillarCount: PILLARS,
        pillars, ratedPillars: rated.map(([k]) => k),
        unratedPillars: Object.entries(pillars).filter(([, p]) => p.pct === null).map(([k]) => k),
        meanAssetReadiness: roll.fleetReadiness,
        assetReadinessRecorded: roll.readinessRecorded,
        assetReadinessMissing: roll.readinessMissing,
      },
      units: unitRows, personnel: [...personnel].sort(byName), byAvailability, byRank, byRole,
      unassignedPersonnel: unassignedPersonnel.map((p) => ({ id: p.id, name: p.name, unit: p.unit })),
      assets, assetByStatus: roll.byStatus, assetByType: roll.byType,
      training: sortedTraining, orders: sortedOrders,
      threats: [...threats].sort((a, b) => rank[a.severity] - rank[b.severity] || byName(a, b)),
      threatBySeverity, threatByStatus,
      supply, supplyByStatus, supplyByCategory,
      comms: sortedComms.slice(0, 50),
      commsTruncation: { shown: Math.min(50, sortedComms.length), total: sortedComms.length, truncated: sortedComms.length > 50 },
      tasks, taskByPhase, taskByStatus, markers,
      unmapped: {
        assets: assets.filter((a) => a.lat === null).map((a) => ({ id: a.id, label: a.designation })),
        threats: threats.filter((t) => t.lat === null).map((t) => ({ id: t.id, label: t.name })),
      },
      invalidRecords: all.invalidRecords,
    };
  }

  registerLensAction("defense", "readiness-board", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    return { ok: true, result: readinessBoard(g.s, g.userId) };
  });

  registerLensAction("defense", "readiness-export", (ctx, _a, params) => {
    const g = readGate(ctx, params); if (g.error) return g.error;
    if (!g.userId) return AUTH_REFUSAL();
    const all = allSections(g.s, g.userId);
    const records = {};
    for (const section of SECTIONS) records[section] = all[section];
    return { ok: true, result: { export: {
      kind: "concord-defense-readiness-board", version: 1, exportedAt: nowIso(),
      provenance: "Exported from Defense — Military Operations & Readiness. Operator-entered planning records for this account only; not an official command record and not a readiness determination. Do not add classified information. Importing back dedupes by record id and recorded content and never overwrites; Calendar event claims are stripped on import and must be re-sent.",
      records, counts: readinessBoard(g.s, g.userId).counts,
      invalidRecords: all.invalidRecords,
    } } };
  });

  /* ── Import: re-validate, dedupe, reconcile, roll back ── */

  function fingerprint(section, row) {
    const copy = { ...row };
    delete copy.id; delete copy.createdAt; delete copy.updatedAt;
    delete copy.calendarEventId; delete copy.editedAt;
    return `${section}:${JSON.stringify(copy, Object.keys(copy).sort())}`;
  }

  registerLensAction("defense", "readiness-import", (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const payload = isPlainObject(g.p.export) ? g.p.export : g.p;
    if (payload.kind !== "concord-defense-readiness-board" || !isPlainObject(payload.records)) {
      return refuse("not a Defense readiness export (kind concord-defense-readiness-board with records required)");
    }
    for (const key of Object.keys(payload.records)) {
      if (!SECTIONS.includes(key)) return refuse(`unknown records section: ${String(key).slice(0, 40)}`);
      if (!Array.isArray(payload.records[key])) return refuse(`records.${key} must be a list`);
      if (payload.records[key].length > 1000) return refuse(`records.${key} is over the import cap (1000) — nothing was imported`);
    }
    const totalIncoming = SECTIONS.reduce((n, s2) => n + (payload.records[s2]?.length || 0), 0);
    if (totalIncoming > 2000) return refuse("import file is over the cap (2000 records) — nothing was imported");

    const existing = allSections(g.s, g.userId);
    const existingIds = {}, existingPrints = new Set();
    for (const section of SECTIONS) {
      existingIds[section] = new Set(existing[section].map((r) => r.id));
      // Raw ids too: an id already stored (even malformed) is never overwritten.
      const bucket = g.s[STATE_KEY[section]].get(g.userId);
      if (bucket instanceof Map) for (const id of bucket.keys()) existingIds[section].add(id);
      for (const r of existing[section]) existingPrints.add(fingerprint(section, r));
    }
    const unitNames = new Set(existing.units.map((u) => u.name.toLowerCase()));
    const added = {}, skipped = {}, rejected = {};
    const staged = {}; // section -> rows to insert
    let strippedCalendarClaims = 0;
    for (const section of SECTIONS) {
      added[section] = 0; skipped[section] = 0; rejected[section] = 0; staged[section] = [];
      const seenIds = new Set(), seenPrints = new Set();
      for (const raw of payload.records[section] || []) {
        if (!isPlainObject(raw) || typeof raw.id !== "string" || !raw.id.trim() || raw.id.length > 200) { rejected[section]++; continue; }
        if (existingIds[section].has(raw.id) || seenIds.has(raw.id)) { skipped[section]++; continue; }
        const candidate = { ...raw };
        if (section === "markers") candidate.isCopMarker = true;
        if (section === "training" && candidate.calendarEventId) {
          candidate.calendarEventId = null; strippedCalendarClaims++;
        }
        const row = project(section, undefined, candidate);
        if (!row) { rejected[section]++; continue; }
        const print = fingerprint(section, row);
        if (existingPrints.has(print) || seenPrints.has(print)) { skipped[section]++; continue; }
        if (section === "units") {
          if (unitNames.has(row.name.toLowerCase())) { rejected[section]++; continue; }
          unitNames.add(row.name.toLowerCase());
        }
        seenIds.add(row.id); seenPrints.add(print);
        staged[section].push(row);
      }
    }
    // Task dependencies must resolve against existing + staged
    // tasks and stay acyclic; unresolvable tasks are rejected.
    {
      const taskIds = new Set([...existing.tasks.map((t) => t.id), ...staged.tasks.map((t) => t.id)]);
      let changed = true;
      while (changed) {
        changed = false;
        staged.tasks = staged.tasks.filter((t) => {
          const okDeps = t.dependsOn.every((d) => taskIds.has(d));
          if (!okDeps) { rejected.tasks++; taskIds.delete(t.id); changed = true; }
          return okDeps;
        });
      }
      const graph = new Map([...existing.tasks, ...staged.tasks].map((t) => [t.id, t.dependsOn]));
      const cyclic = new Set(); const state = new Map();
      const visit = (id, stack) => {
        if (state.get(id) === "done") return;
        if (state.get(id) === "visiting") { for (const n of stack.slice(stack.indexOf(id))) cyclic.add(n); return; }
        state.set(id, "visiting"); stack.push(id);
        for (const dep of graph.get(id) || []) visit(dep, stack);
        stack.pop(); state.set(id, "done");
      };
      for (const id of graph.keys()) visit(id, []);
      if (cyclic.size) {
        const before = staged.tasks.length;
        staged.tasks = staged.tasks.filter((t) => !cyclic.has(t.id));
        rejected.tasks += before - staged.tasks.length;
        // Rejecting cycle members may strand dependents.
        const remaining = new Set([...existing.tasks.map((t) => t.id), ...staged.tasks.map((t) => t.id)]);
        let again = true;
        while (again) {
          again = false;
          staged.tasks = staged.tasks.filter((t) => {
            const okDeps = t.dependsOn.every((d) => remaining.has(d));
            if (!okDeps) { rejected.tasks++; remaining.delete(t.id); again = true; }
            return okDeps;
          });
        }
      }
      // A complete task cannot import over incomplete dependencies.
      const statusById = new Map([...existing.tasks, ...staged.tasks].map((t) => [t.id, t.status]));
      staged.tasks = staged.tasks.filter((t) => {
        const okTask = t.status !== "complete" || t.dependsOn.every((d) => statusById.get(d) === "complete");
        if (!okTask) rejected.tasks++;
        return okTask;
      });
    }
    for (const section of SECTIONS) added[section] = staged[section].length;

    // Atomic insert with failure-proof rollback.
    const snapshots = {};
    for (const section of SECTIONS) {
      const bucket = g.s[STATE_KEY[section]].get(g.userId);
      snapshots[section] = bucket instanceof Map ? new Map(bucket) : bucket;
    }
    try {
      for (const section of SECTIONS) {
        if (!staged[section].length) continue;
        const map = userMap(g.s, STATE_KEY[section], g.userId);
        for (const row of staged[section]) map.set(row.id, row);
      }
      save();
    } catch {
      for (const section of SECTIONS) {
        try {
          if (snapshots[section] === undefined) g.s[STATE_KEY[section]].delete(g.userId);
          else g.s[STATE_KEY[section]].set(g.userId, snapshots[section]);
        } catch { /* keep restoring the rest */ }
      }
      return refuse("import failed partway — nothing was imported");
    }
    const totalAdded = Object.values(added).reduce((a, n) => a + n, 0);
    const totalSkipped = Object.values(skipped).reduce((a, n) => a + n, 0);
    const totalRejected = Object.values(rejected).reduce((a, n) => a + n, 0);
    return { ok: true, result: {
      added, skipped, rejected, totalAdded, totalSkipped, totalRejected, strippedCalendarClaims,
      note: `Imported ${totalAdded} record(s); ${totalSkipped} skipped as already present (deduped by id or recorded content, never overwritten); ${totalRejected} rejected as unreadable or incoherent${strippedCalendarClaims ? `; ${strippedCalendarClaims} Calendar claim(s) stripped — re-send from Training to verify` : ""}.`,
    } };
  });

  /* ── Calendar transfer: claim before await, dedupe, verify ── */

  const calendarClaims = new Map(); // `${userId}:${trainingId}` -> Promise
  registerLensAction("defense", "readiness-calendar-training", async (ctx, _a, params) => {
    const g = writeGate(ctx, params); if (g.error) return g.error;
    const id = idOf(g.p.trainingId, "training id"); if (id.error) return refuse(id.error);
    const found = findRow(g.s, "training", g.userId, id.value);
    if (found.error) return refuse(found.error === "record not found" ? "training record not found" : found.error);
    const rec = found.row;
    if (!rec.date) return refuse("training record has no date — no date is invented");
    if (rec.calendarEventId) {
      return { ok: true, result: { deduped: true, eventId: rec.calendarEventId, note: "Already on Calendar — second send created nothing." } };
    }
    const claimKey = `${g.userId}:${rec.id}`;
    if (calendarClaims.has(claimKey)) return calendarClaims.get(claimKey);
    const snapshot = { title: rec.title, date: rec.date, unit: rec.unit, kind: rec.kind, status: rec.status, note: rec.note };
    const claim = (async () => {
      try {
        const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
        if (typeof fn !== "function") return refuse("Calendar is not available in this deployment — nothing was sent.");
        const start = new Date(`${snapshot.date}T14:00:00.000Z`);
        let res;
        try {
          res = await fn(ctx, { id: null, data: {}, meta: {} }, {
            title: `Training: ${snapshot.title}`,
            description: [
              `Defense readiness board training record: ${snapshot.kind.replaceAll("_", " ")}${snapshot.unit ? ` · ${snapshot.unit}` : ""} · status ${snapshot.status}.`,
              snapshot.note ? `Note as recorded: ${snapshot.note}` : "No note recorded.",
              "Planning aid only — not an official command system or training order.",
            ].join(" "),
            start: start.toISOString(),
            end: new Date(start.getTime() + 60 * 60000).toISOString(),
          });
        } catch { return refuse("Calendar did not confirm the event — nothing is claimed sent."); }
        const event = res?.result?.event || res?.event || res?.result || {};
        if (!res?.ok && !event.id) return refuse("Calendar did not confirm the event — nothing is claimed sent.");
        if (typeof event.id !== "string" || !event.id) return refuse("Calendar did not confirm the event — nothing is claimed sent.");
        // The record may have been edited or deleted mid-send; the
        // claim only lands on the exact record that was sent.
        const now = findRow(g.s, "training", g.userId, rec.id);
        if (now.error || now.row.title !== snapshot.title || now.row.date !== snapshot.date || now.row.unit !== snapshot.unit) {
          return { ok: false, error: "training record changed while sending — the Calendar event was created for the earlier details and is not claimed on this record; check Calendar before re-sending", eventId: event.id };
        }
        if (now.row.calendarEventId) {
          return { ok: true, result: { deduped: true, eventId: now.row.calendarEventId, note: "Already on Calendar — second send created nothing." } };
        }
        now.row.calendarEventId = event.id;
        now.row.updatedAt = nowIso();
        putRow(g.s, "training", g.userId, now.row);
        return { ok: true, result: { deduped: false, eventId: event.id, eventTitle: typeof event.title === "string" ? event.title : null, note: "Training record is on Calendar on its recorded date. Sending again dedupes." } };
      } finally {
        calendarClaims.delete(claimKey);
      }
    })();
    calendarClaims.set(claimKey, claim);
    return claim;
  });
}
