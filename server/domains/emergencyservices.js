// server/domains/emergencyservices.js
//
// Emergency-services lens. Field calculators (triage, dispatch
// optimization, incident log, resource readiness) + a computer-aided-
// dispatch substrate (incidents / units, per-user OR per-agency) + a real
// cross-org mutual-aid incident-share primitive + a real USGS earthquake
// feed. Free public source, no API key.
//
// WAVE4 (emergency-services): an AGENCY is an org (server/lib/world-
// organizations.js), the same reusable roster/role substrate the
// supplychain and command-center lenses already build "team" collaboration
// on top of — consumed here, never modified. Every CAD macro below still
// defaults to the original PER-USER path byte-for-byte when no `orgId` is
// supplied; supplying a real `orgId` the caller is a member of routes the
// SAME state (incidents/units/event log) into a SHARED `org:${orgId}`
// slot instead of a personal one, gated by an EMS role derived from the
// org's own 4-tier role ladder (see EMS_ROLE_BY_ORG_ROLE below).
//
// On top of that, this file adds the genuinely-new primitive: real
// cross-org MUTUAL AID — agency A can share one of its own real incidents
// with agency B (a real record keyed by both org ids), and B can commit
// one of ITS OWN real units to help. Both agencies see the share + the
// commitment live via the existing `org:${orgId}` realtime room (see
// `realtimeEmit(event, payload, {orgId})` / the `org:${orgId}` socket-room
// convention used elsewhere in the codebase, e.g. server/domains/
// commandcenter.js, server/domains/supplychain.js).
//
// GATED / documented-external (never fabricated): real SMS text-paging,
// radio dispatch over an actual RF network, or CAD-hardware/911-console
// integration are genuinely external systems this codebase has no
// credentials or hardware for. Nothing in this file ever claims a real
// page, radio call, or 911-console message was sent — mutual-aid sharing
// and unit commitment are real in-Concord records + a real realtime
// broadcast to members already viewing the lens, and stop there.

import { guardAnonWrites, refuseAnonWrite } from "../lib/lens-authz.js";
import { checkTitle, checkQuantity, firstBoundsFailure } from "../lib/bounds.js";

// GB-1539 (FIX-emergency-services-003): incident priority is a 1–5
// domain range. Out-of-range values used to clamp silently into it
// (-99 became 1 and dispatched as a real priority); they now refuse
// in the bounds shape.
function checkPriority(field, value) {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 5) {
    return { ok: false, error: "invalid_input", reason: "bounds_quantity", field, message: `${field} must be between 1 and 5 (got ${value}).` };
  }
  return null;
}
import {
  createOrganization, getOrganization, joinOrganization, leaveOrganization, deleteOrganization,
  setMemberRole, setOrganizationRecruitCriteria, getOrgMembers, getOrgsForUser, listOrganizations,
} from "../lib/world-organizations.js";

export default function registerEmergencyServicesActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Fail-CLOSED numeric coercion. parseInt/parseFloat happily yield Infinity
  // (parseFloat("Infinity") / parseFloat("1e999") === Infinity), which would
  // otherwise leak straight into a triage/dispatch/readiness number — e.g. an
  // ETA of "Infinity minutes" or a readiness of Infinity%. For safety-relevant
  // emergency math a poisoned value must collapse to the intended default,
  // never propagate. Coerce via Number() (NOT parseInt/parseFloat) so
  // exponent-poison like "1e999" becomes Infinity and fails the finite check,
  // rather than parseInt("1e999") silently truncating to 1. Blank/null →
  // default; intOr additionally truncates to an integer.
  const finOr = (v, def) => {
    if (v === "" || v == null) return def;
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  };
  const intOr = (v, def) => {
    const n = finOr(v, NaN);
    return Number.isFinite(n) ? Math.trunc(n) : def;
  };
  // Strict validation (Dispatch Board refinement): present-but-invalid
  // input refuses by name — never coerced, clamped, truncated or
  // defaulted into a record or a number. Absent fields keep only the
  // documented defaults named in the dossier.
  const emErr = (error) => ({ ok: false, error });
  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const strOk = (v, max, allowEmpty = false) =>
    typeof v === "string" && v.trim().length <= max && (allowEmpty || v.trim().length > 0);
  const intOk = (v, min, max) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
  const numOk = (v, min, max) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  // Coordinate pair: both absent/null = no position; both present must
  // be real numbers in range; one-sided or typed-wrong refuses.
  function coordPair(params) {
    const hasLat = params.lat !== undefined && params.lat !== null;
    const lngRaw = params.lng !== undefined ? params.lng : params.lon;
    const hasLng = lngRaw !== undefined && lngRaw !== null;
    if (!hasLat && !hasLng) return { ok: true, present: false, lat: null, lng: null };
    if (hasLat !== hasLng) return { ok: false, error: "latitude and longitude must be recorded together — one coordinate alone is not a position" };
    if (!numOk(params.lat, -90, 90)) return { ok: false, error: "latitude must be a number between -90 and 90" };
    if (!numOk(lngRaw, -180, 180)) return { ok: false, error: "longitude must be a number between -180 and 180" };
    return { ok: true, present: true, lat: params.lat, lng: lngRaw };
  }
  // ISO date-time with an explicit timezone and real calendar/clock
  // components — naive clocks and natural-language dates refuse, so a
  // stored instant never depends on the server timezone.
  function isoInstant(v) {
    if (typeof v !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(v.trim());
    if (!m) return null;
    const [, y, mo, d, h, mi, sec, frac, zone] = m;
    if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || (sec && +sec > 59)) return null;
    let offsetMin = 0;
    if (zone !== "Z") {
      const oh = +zone.slice(1, 3), om = +zone.slice(4, 6);
      if (oh > 14 || om > 59 || (oh === 14 && om > 0)) return null;
      offsetMin = (zone[0] === "-" ? -1 : 1) * (oh * 60 + om);
    }
    const ms = frac ? +frac.padEnd(3, "0") : 0;
    // Reconstruct the local wall-clock in the stated offset: an
    // impossible date (Feb 30) rolls over in Date.UTC and fails
    // reconstruction in EVERY zone form, not only Z.
    const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(sec || 0), ms) - offsetMin * 60000;
    if (!Number.isFinite(t)) return null;
    const local = new Date(t + offsetMin * 60000);
    if (local.getUTCFullYear() !== +y || local.getUTCMonth() + 1 !== +mo || local.getUTCDate() !== +d
      || local.getUTCHours() !== +h || local.getUTCMinutes() !== +mi || local.getUTCSeconds() !== +(sec || 0)) return null;
    return new Date(t);
  }

  // ─── Field calculators ──────────────────────────────────────────────
  registerLensAction("emergency-services", "triageAssess", (ctx, artifact, _params) => {
    // Training calculator: every input explicit. Missing or invalid
    // vitals refuse — a defaulted pulse/severity would be an invented
    // patient. (Contract change from the degrade-graceful defaults;
    // the surfaced UI already required all four inputs.)
    const data = isObj(artifact?.data) ? artifact.data : {};
    const vitals = isObj(data.vitals) ? data.vitals : {};
    if (!intOk(data.severity, 1, 5)) return emErr("severity must be an integer 1-5 — no default is invented");
    if (typeof vitals.breathing !== "boolean" || typeof vitals.conscious !== "boolean") {
      return emErr("breathing and conscious must be recorded as true or false — no default is invented");
    }
    if (!intOk(vitals.pulse, 0, 300)) return emErr("pulse must be an integer 0-300 bpm — no default is invented");
    const severity = data.severity;
    const { breathing, conscious, pulse } = vitals;
    const triageLevel = !breathing ? 1 : !conscious ? 1 : severity <= 2 ? 2 : pulse > 120 || pulse < 50 ? 2 : severity <= 3 ? 3 : 4;
    // Severity 1 most severe, 5 least (as P1-P5): severity 5 breathing/
    // conscious/normal pulse is walking-wounded. Levels 1-4 only; an
    // expectant determination needs assessment beyond these inputs.
    const colors = { 1: "RED — Immediate", 2: "YELLOW — Delayed", 3: "GREEN — Minor", 4: "GREEN — Walking wounded", };
    return { ok: true, result: { triageLevel, triageColor: colors[triageLevel], breathing, conscious, pulse, reportedSeverity: severity, responseTime: triageLevel === 1 ? "Immediate" : triageLevel === 2 ? "< 15 minutes" : "< 60 minutes", actions: triageLevel === 1 ? ["Secure airway", "Control bleeding", "Initiate CPR if needed", "Rapid transport"] : triageLevel === 2 ? ["Assess injuries", "Apply first aid", "Monitor vitals", "Transport when available"] : ["Basic first aid", "Self-care instructions", "Follow-up appointment"], basis: "Training model from the four recorded inputs only (severity 1 most severe, 5 least) — not a clinical determination. Expectant categorisation is not assigned from these inputs." } };
  });
  registerLensAction("emergency-services", "dispatchOptimize", (ctx, artifact, _params) => {
    // Artifact bench (unsurfaced): strict inputs, each available unit
    // assigned at most once, no default distance/priority.
    const data = isObj(artifact?.data) ? artifact.data : {};
    if (!Array.isArray(data.units) || !Array.isArray(data.incidents)) return emErr("units and incidents must both be lists");
    if (data.units.length > 500 || data.incidents.length > 500) return emErr("units/incidents lists are capped at 500 for this bench");
    const seenNames = new Set();
    for (const u of data.units) {
      if (!isObj(u) || !strOk(u.name, 80)) return emErr("every unit needs a name (text, up to 80 characters)");
      const nameKey = u.name.trim().toLowerCase();
      if (seenNames.has(nameKey)) return emErr(`duplicate unit name "${u.name.trim()}" — assignments would be ambiguous; give each unit a distinct call-sign`);
      seenNames.add(nameKey);
      if (!["available", "dispatched", "en_route", "on_scene", "transporting", "clear", "out_of_service"].includes(u.status)) {
        return emErr(`unit ${u.name} needs an explicit status — availability is never assumed`);
      }
      if (typeof u.distanceKm === "number" && Number.isFinite(u.distanceKm) && (u.distanceKm < 0 || u.distanceKm > 20000)) {
        return { ok: false, error: "invalid_input", reason: "bounds_quantity", field: "distanceKm", message: `unit ${u.name.trim()} distanceKm must be between 0 and 20000 (got ${u.distanceKm}).` };
      }
      if (!numOk(u.distanceKm, 0, 20000)) return emErr(`unit ${u.name} needs a recorded distanceKm (0-20000) — no default distance is invented`);
      if (u.kind !== undefined && !UNIT_KINDS.includes(u.kind)) return emErr(`unit ${u.name.trim()} kind must be one of ${UNIT_KINDS.join(", ")} when recorded`);
    }
    for (const inc of data.incidents) {
      if (!isObj(inc) || !(strOk(inc.description, 200) || strOk(inc.type, 80))) return emErr("every incident needs a description or type");
      if (typeof inc.priority === "number" && Number.isFinite(inc.priority) && (inc.priority < 1 || inc.priority > 5)) {
        return { ok: false, error: "invalid_input", reason: "bounds_quantity", field: "priority", message: `incident priority must be between 1 and 5 (got ${inc.priority}).` };
      }
      if (!intOk(inc.priority, 1, 5)) return emErr("every incident needs an explicit priority 1-5 — no default is invented");
      if (inc.kind !== undefined && !INCIDENT_KINDS.includes(inc.kind)) return emErr(`incident kind must be one of ${INCIDENT_KINDS.join(", ")} when recorded`);
    }
    if (data.units.length === 0) return { ok: true, result: { message: "Add available units to optimize dispatch.", totalUnits: 0, available: 0, activeIncidents: data.incidents.length, assignments: data.incidents.map((inc, idx) => ({ incident: (inc.description || inc.type).trim(), incidentIndex: idx, priority: inc.priority, assignedUnit: "NONE AVAILABLE", kindMatch: null, eta: "N/A" })), coverageGap: data.incidents.length > 0 } };
    const pool = data.units.filter((u) => u.status === "available").sort((a, b) => a.distanceKm - b.distanceKm);
    const availableCount = pool.length;
    // Priority first (P1 before P5; ties keep listed order): the
    // critical incident takes the nearest remaining unit, a routine
    // incident never starves it by being listed first. Assignments
    // are reported back in the caller's listed order.
    const assigned = new Array(data.incidents.length);
    data.incidents.map((inc, idx) => ({ inc, idx }))
      .sort((a, b) => a.inc.priority - b.inc.priority || a.idx - b.idx)
      .forEach(({ inc, idx }) => {
        // Kind fields, when recorded, are honoured like manual
        // dispatch: the nearest kind-matching remaining unit is
        // preferred, and a mismatch assignment is named, never
        // silent. Unrecorded kind reads unknown (kindMatch null).
        const wantedKinds = inc.kind ? (INCIDENT_UNIT_KINDS[inc.kind] || []) : null;
        let pick = 0;
        if (wantedKinds && wantedKinds.length) {
          const matchIdx = pool.findIndex((u) => u.kind && wantedKinds.includes(u.kind));
          if (matchIdx >= 0) pick = matchIdx;
        }
        const nearest = pool.length ? pool.splice(pick, 1)[0] : null; // one unit, one incident
        const kindMatch = !nearest || !inc.kind || !nearest.kind ? null
          : wantedKinds.length === 0 || wantedKinds.includes(nearest.kind);
        assigned[idx] = { incident: (inc.description || inc.type).trim(), incidentIndex: idx, priority: inc.priority, assignedUnit: nearest ? nearest.name.trim() : "NONE AVAILABLE", kindMatch, eta: nearest ? `${Math.max(1, Math.round(nearest.distanceKm / 50 * 60))} minutes` : "N/A" };
      });
    return { ok: true, result: { totalUnits: data.units.length, available: availableCount, activeIncidents: data.incidents.length, assignments: assigned, coverageGap: availableCount < data.incidents.length, basis: "Incidents are served in priority order (P1 first, ties in listed order), each taking the nearest remaining available unit — preferring a kind-matching unit when incident and unit kinds are recorded, with any kind mismatch named on the assignment (kindMatch false; null when kind is unrecorded); each available unit used once; ETA at an assumed 50 km/h. incidentIndex distinguishes duplicate descriptions." } };
  });
  registerLensAction("emergency-services", "incidentLog", (ctx, artifact, _params) => {
    const data = isObj(artifact?.data) ? artifact.data : {};
    if (!Array.isArray(data.incidents)) return emErr("incidents must be a list");
    if (data.incidents.length > 5000) return emErr("incidents list is capped at 5000 for this bench");
    const now = Date.now();
    for (const i of data.incidents) {
      if (!isObj(i) || !strOk(i.type, 80)) return emErr("every incident needs a type");
      const t = isoInstant(i.timestamp || i.date);
      if (!t) return emErr("every incident needs a real ISO timestamp with timezone");
      if (t.getTime() > now) return emErr("incident timestamps in the future refuse — a future incident has not happened");
      if (i.responseMinutes !== undefined && !numOk(i.responseMinutes, 0, 100000)) return emErr("responseMinutes, when recorded, must be a number 0-100000");
    }
    const last24h = data.incidents.filter((i) => now - isoInstant(i.timestamp || i.date).getTime() < 86400000);
    const byType = {};
    for (const i of last24h) byType[i.type] = (byType[i.type] || 0) + 1;
    const recorded = last24h.filter((i) => i.responseMinutes !== undefined);
    return { ok: true, result: { total24h: last24h.length, totalAllTime: data.incidents.length, byType, mostCommon: Object.entries(byType).sort((a, b) => b[1] - a[1])[0]?.[0] || "none", avgResponseMinutes: recorded.length ? Math.round(recorded.reduce((sum, i) => sum + i.responseMinutes, 0) / recorded.length) : null, responseRecorded: recorded.length, responseUnrecorded: last24h.length - recorded.length, trend: last24h.length > data.incidents.length / 7 ? "above-average" : "normal", basis: "Average response is over recorded responseMinutes only; unrecorded responses are counted, never defaulted." } };
  });
  registerLensAction("emergency-services", "resourceReadiness", (ctx, artifact, _params) => {
    const data = isObj(artifact?.data) ? artifact.data : {};
    const resources = isObj(data.resources) ? data.resources : null;
    if (!resources) return emErr("resources must be an object with vehicles, vehiclesReady, personnel, personnelOnDuty, suppliesPercent");
    for (const f of ["vehicles", "vehiclesReady", "personnel", "personnelOnDuty"]) {
      if (!intOk(resources[f], 0, 1000000)) return emErr(`${f} must be an integer 0-1000000 — no default is invented`);
    }
    if (!numOk(resources.suppliesPercent, 0, 100)) return emErr("suppliesPercent must be a number 0-100 — no default is invented");
    if (resources.vehiclesReady > resources.vehicles) return emErr("vehiclesReady cannot exceed vehicles");
    if (resources.personnelOnDuty > resources.personnel) return emErr("personnelOnDuty cannot exceed personnel");
    const { vehicles, vehiclesReady, personnel, personnelOnDuty, suppliesPercent } = resources;
    const vehicleRaw = vehicles > 0 ? (vehiclesReady / vehicles) * 100 : 0;
    const personnelRaw = personnel > 0 ? (personnelOnDuty / personnel) * 100 : 0;
    const overallRaw = vehicleRaw * 0.35 + personnelRaw * 0.35 + suppliesPercent * 0.3;
    // Band from the unrounded weighted value; displayed % rounded.
    return { ok: true, result: { vehicleReadiness: Math.round(vehicleRaw), personnelReadiness: Math.round(personnelRaw), suppliesLevel: suppliesPercent, overallReadiness: Math.round(overallRaw), status: overallRaw >= 80 ? "fully-operational" : overallRaw >= 60 ? "operational" : overallRaw >= 40 ? "limited" : "critical", shortages: [vehicleRaw < 70 ? "Vehicles" : null, personnelRaw < 70 ? "Personnel" : null, suppliesPercent < 50 ? "Supplies" : null].filter(Boolean), basis: "Weighted 35% vehicles + 35% personnel + 30% supplies; status band from the unrounded weighted value (displayed % rounded); a zero fleet or zero personnel reads 0% for that leg, never a pass." } };
  });

  // ─── Computer-aided-dispatch substrate (per-user OR per-agency, STATE-backed) ─
  function getEmsState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.emergencyServicesLens) STATE.emergencyServicesLens = {};
    const s = STATE.emergencyServicesLens;
    if (!(s.incidents instanceof Map)) s.incidents = new Map(); // key -> Array<incident> (key = userId OR `org:${orgId}`)
    if (!(s.units instanceof Map)) s.units = new Map();         // key -> Array<unit>     (key = userId OR `org:${orgId}`)
    if (!Array.isArray(s.mutualAid)) s.mutualAid = [];          // global list of cross-org mutual-aid share records
    if (!(s.mutualAidConsent instanceof Set)) s.mutualAidConsent = new Set(); // orgIds that opted in to receiving mutual aid
    return s;
  }
  function saveEms() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const emId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const emActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const emClean = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
  const emNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const emList = (m, userId) => { if (!m.has(userId)) m.set(userId, []); return m.get(userId); };
  const INCIDENT_KINDS = ["medical", "fire", "police", "rescue", "hazmat", "traffic", "other"];
  const UNIT_KINDS = ["ambulance", "fire_engine", "ladder", "patrol", "rescue", "command", "hazmat"];
  const INCIDENT_STATUSES = ["open", "dispatched", "on_scene", "resolved", "cancelled"];
  const UNIT_STATUSES = ["available", "dispatched", "en_route", "on_scene", "transporting", "clear", "out_of_service"];
  const EVENT_KINDS = ["created", "alert", "dispatched", "unit_status", "mutual_aid_shared", "mutual_aid_unit_committed"];
  const ACTIVE_UNIT_STATUSES = ["dispatched", "en_route", "on_scene", "transporting"];
  // Stored-record validity: legacy or hand-poisoned records that fail
  // these predicates are excluded from every projection and counted
  // as invalidRecords on the board — never silently counted, pinned
  // or ranked. Deletes by id still reach them (cleanup path).
  const recCoordsOk = (r) => {
    const hasLat = r.lat !== undefined && r.lat !== null;
    const lngRaw = r.lng !== undefined ? r.lng : r.lon;
    const hasLng = lngRaw !== undefined && lngRaw !== null;
    if (!hasLat && !hasLng) return true;
    return hasLat && hasLng && numOk(r.lat, -90, 90) && numOk(lngRaw, -180, 180);
  };
  const closedStatus = (st) => st === "resolved" || st === "cancelled";
  // Record identity is exact: a whitespace-padded id/reference is a
  // different string than the record it names, so it is incoherent
  // (excluded + counted), never silently trimmed into a match.
  const idOk = (v) => strOk(v, 100) && v === v.trim();
  const validIncidentRec = (r) => {
    if (!(isObj(r) && idOk(r.id) && strOk(r.summary, 200)
      && INCIDENT_KINDS.includes(r.kind) && intOk(r.priority, 1, 5)
      && INCIDENT_STATUSES.includes(r.status)
      && (r.location === undefined || strOk(r.location, 200, true))
      && recCoordsOk(r)
      && (r.assignedUnitId === undefined || r.assignedUnitId === null || idOk(r.assignedUnitId)))) return false;
    const created = isoInstant(r.createdAt);
    if (!created || created.getTime() > Date.now()) return false;
    // Closed/open coherence: a closed record carries closedAt at or
    // after creation; a live record carries none. Incoherent legacy
    // records are excluded and counted, never boarded as valid.
    if (closedStatus(r.status)) {
      const closed = isoInstant(r.closedAt);
      return !!closed && closed.getTime() <= Date.now() && closed.getTime() >= created.getTime();
    }
    return r.closedAt === undefined || r.closedAt === null;
  };
  // "clear" is a transient lifecycle word (advance converts it to
  // available in the same record write); a STORED clear status is a
  // status no action produces, so it is incoherent like any other
  // legacy poison — excluded and counted, never boarded as a roster
  // state, and refused on import by the same predicate.
  const validUnitRec = (r) => isObj(r) && idOk(r.id) && strOk(r.name, 80)
    && UNIT_KINDS.includes(r.kind) && UNIT_STATUSES.includes(r.status) && r.status !== "clear"
    && (r.station === undefined || strOk(r.station, 120, true))
    && recCoordsOk(r)
    && (r.assignedIncidentId === undefined || r.assignedIncidentId === null || idOk(r.assignedIncidentId))
    && (r.mutualAidShareId === undefined || r.mutualAidShareId === null || idOk(r.mutualAidShareId));
  const validEventRec = (r) => isObj(r) && idOk(r.id) && idOk(r.incidentId)
    && EVENT_KINDS.includes(r.kind) && strOk(r.detail, 240, true)
    && isoInstant(r.at) && isoInstant(r.at).getTime() <= Date.now();
  const validShareRec = (r) => isObj(r) && idOk(r.id) && idOk(r.incidentId)
    && idOk(r.sourceOrgId) && idOk(r.targetOrgId) && r.sourceOrgId !== r.targetOrgId
    && ["active", "recalled"].includes(r.status)
    && Array.isArray(r.committedUnits)
    && r.committedUnits.every((c) => isObj(c) && idOk(c.unitId));
  // First-coherent roster record per unit id, judged without the
  // full scope projection (share scoring and the cross-scope cycle
  // view both need it without recursing into scopeView): a record
  // is roster-coherent when it stands down clean, or is active on
  // a live incident of its own scope (first basic incident record
  // for that id, not closed), or is an active mutual unit whose
  // named share reciprocates it (active share, target/source/
  // incident/commitment all matching, source incident's first
  // basic record live). Identity is claimed by the first such
  // record; later twins are identity-blocked shadow clones.
  // Canonical share scoring and mutual pointer resolution pass
  // anyShareStatus: reciprocation is judged independent of the
  // share record's own active/recalled status, so a committed unit
  // still pointing back at a recalled share is the real record
  // carrying that reciprocation (boarding/coverage stay
  // active-only everywhere else).
  function rosterFirstCoherent(s, key, anyShareStatus = false) {
    const orgId = key.startsWith("org:") ? key.slice(4) : null;
    const firstIncidentById = new Map();
    for (const i of emList(s.incidents, key)) {
      if (validIncidentRec(i) && !firstIncidentById.has(i.id)) firstIncidentById.set(i.id, i);
    }
    const shareRecs = (Array.isArray(s.mutualAid) ? s.mutualAid : []).filter(validShareRec);
    const rosterCoherent = (u) => {
      if (!ACTIVE_UNIT_STATUSES.includes(u.status)) return !u.assignedIncidentId && !u.mutualAidShareId;
      if (!u.assignedIncidentId) return false;
      if (u.mutualAidShareId) {
        if (!orgId) return false;
        return shareRecs.some((sh) => sh.id === u.mutualAidShareId && (anyShareStatus || sh.status === "active")
          && sh.targetOrgId === orgId && sh.incidentId === u.assignedIncidentId
          && sh.committedUnits.some((c) => c.unitId === u.id)
          && (() => {
            const src = emList(s.incidents, `org:${sh.sourceOrgId}`)
              .find((i) => validIncidentRec(i) && i.id === sh.incidentId);
            return !!src && !closedStatus(src.status);
          })());
      }
      const incident = firstIncidentById.get(u.assignedIncidentId);
      return !!incident && !closedStatus(incident.status);
    };
    const picks = new Map();
    for (const u of emList(s.units, key)) {
      if (!validUnitRec(u) || picks.has(u.id)) continue;
      if (rosterCoherent(u)) picks.set(u.id, u);
    }
    return picks;
  }
  // One canonical record per share id, resolved the same way on
  // every surface (projection, list, commit, recall, close guard,
  // agency-delete): the record reality reciprocates wins — a share
  // whose named commitment is a real active unit on the target
  // roster pointing back at it outranks a duplicate that claims
  // otherwise (unreciprocated committedUnits length scores nothing),
  // and reciprocation is scored independent of the record's own
  // status, so a reciprocated recalled record outranks an
  // unreciprocated active duplicate (shadow- or ghost-carried) in
  // every ordering; then active outranks recalled within the same
  // reciprocation class (active reciprocated over recalled — the
  // deadlock ordering — and active-empty over recalled-empty, so
  // the commit path stays open); the shadow-claim penalty below is
  // a capped tiebreak inside a class, never a flip across classes;
  // ties keep first.
  // Keep-first alone deadlocked when a recalled duplicate preceded
  // the active record a unit was committed under. Recall settles
  // every record carrying the id, so resolution can never flip
  // back to a duplicate afterwards. The same settlement runs at
  // every exit that removes the reciprocation evidence holding a
  // recalled record canonical (stand-down of its committed unit,
  // recall against the recalled canonical record, unit-delete of
  // the stranded unit, source incident close/delete, and import
  // of a twin claiming the stranded unit's identity): without it
  // the evidence disappears, scoring falls to active-empty over
  // recalled-empty, and an active shadow/ghost duplicate
  // resurrects the recalled share under another agency.
  // Canonical-active exits never settle, so the cure3 recommit
  // path stays intact.
  function canonicalShares(s) {
    const groups = new Map();
    for (const r of Array.isArray(s.mutualAid) ? s.mutualAid : []) {
      if (!isObj(r) || !idOk(r.id)) continue;
      if (!groups.has(r.id)) groups.set(r.id, []);
      groups.get(r.id).push(r);
    }
    const score = (r) => {
      if (!validShareRec(r)) return -1;
      // Only reciprocated commitments score, and only from the
      // target roster's first-coherent record per unit identity:
      // an identity-blocked shadow clone pointing back scores
      // nothing (the projection excludes it, so it cannot make a
      // duplicate share canonical), one identity scores at most
      // once, and the length of an unreciprocated committedUnits
      // claim (ghost unit ids no roster unit points back from)
      // never breaks the active/active or active/recalled order.
      let sc = r.status === "active" ? 10 : 0;
      const rosterPicks = rosterFirstCoherent(s, `org:${r.targetOrgId}`, true);
      for (const u of rosterPicks.values()) {
        if (ACTIVE_UNIT_STATUSES.includes(u.status)
          && u.mutualAidShareId === r.id && u.assignedIncidentId === r.incidentId
          && r.committedUnits.some((c) => c.unitId === u.id)) sc += 100;
      }
      // A reciprocation claim carried only by an identity-blocked
      // shadow clone on the target roster counts against the
      // record, so a shadow duplicate never ties (and by list
      // order beats) the real share. Ghost committedUnits length
      // alone still scores nothing and ties keep first; a
      // stood-down committed unit with no clone claiming
      // reciprocation is not penalised. The penalty is capped
      // below the active/recalled gap (10) and far below one
      // reciprocated commitment (100): poison clones on a roster
      // break ties inside a reciprocation+status class, they never
      // flip canonical resolution across classes, however many
      // clone records are planted.
      const shadowClaimed = new Set();
      for (const u of emList(s.units, `org:${r.targetOrgId}`)) {
        if (validUnitRec(u) && rosterPicks.get(u.id) !== u
          && ACTIVE_UNIT_STATUSES.includes(u.status)
          && u.mutualAidShareId === r.id && u.assignedIncidentId === r.incidentId) shadowClaimed.add(u.id);
      }
      sc -= Math.min(shadowClaimed.size, 9);
      return sc;
    };
    // Ties keep first, except recalled/recalled: the earliest
    // recalledAt claims the identity, so a duplicate settled to
    // recalled at a stand-down/recall/import exit (stamped then)
    // never takes the listing from the record that was recalled
    // first once reciprocation evidence is gone. Between two
    // non-reciprocated recalled records the earliest recalledAt
    // decides before the shadow-claim penalty (an imported twin
    // leaves the stranded record identity-blocked behind it, still
    // pointing at the recalled record — that leftover claim must
    // not hand the listing to a settled ghost duplicate); equal
    // stamps still fall to score, so a recalled shadow duplicate
    // loses to a recalled-empty real record. A reciprocated
    // recalled record (score from a real commitment) still
    // outranks an earlier-stamped empty duplicate.
    const recalledAtMs = (r) => isoInstant(r?.recalledAt)?.getTime() ?? Infinity;
    return [...groups.values()]
      .map((g) => g.reduce((best, r) => {
        const sr = score(r), sb = score(best);
        if (validShareRec(r) && validShareRec(best)
          && r.status === "recalled" && best.status === "recalled"
          && sr <= 0 && sb <= 0 && recalledAtMs(r) !== recalledAtMs(best)) {
          return recalledAtMs(r) < recalledAtMs(best) ? r : best;
        }
        if (sr !== sb) return sr > sb ? r : best;
        return best;
      }, g[0]))
      .filter(validShareRec);
  }
  const shareById = (s, id) => canonicalShares(s).find((r) => r.id === id) || null;
  // Settle every record carrying a share id to recalled (records
  // already recalled keep their original recalledAt).
  function settleShareId(s, id) {
    for (const r of Array.isArray(s.mutualAid) ? s.mutualAid : []) {
      if (r?.id === id && r.status !== "recalled") {
        r.status = "recalled"; r.recalledAt = new Date().toISOString();
      }
    }
  }

  // Coherent scope view — the ONE projection rule for every surface
  // (board, queue, alerts, list, map, dashboard, readiness, export).
  // Effective assignment derives from real actively-committed units
  // (own roster, plus mutual-aid units committed to this agency's
  // incident through an active share); a forged/stale assignedUnitId
  // pointer never reads as coverage. Cross-record incoherence is
  // excluded and counted: dispatched/on-scene with no committed unit,
  // an active unit pointing at a missing/closed incident, a
  // non-active unit still pointing at an incident, a mutual unit
  // whose share does not reciprocate, events for missing incidents,
  // events before creation or after close, mutual-aid provenance
  // events with no real share involving this scope, and duplicate
  // record ids (one record per id per scope, claimed by the first
  // coherent record — uniqueness after coherence, every type).
  function emLogRaw(s, key) {
    if (!(s.eventLog instanceof Map)) s.eventLog = new Map();
    if (!s.eventLog.has(key)) s.eventLog.set(key, []);
    return s.eventLog.get(key);
  }
  function scopeView(s, key, seen = new Set()) {
    const orgId = key.startsWith("org:") ? key.slice(4) : null;
    const rawIncidents = emList(s.incidents, key);
    const rawUnits = emList(s.units, key);
    const rawEvents = emLogRaw(s, key);
    const uniqueById = (records) => {
      const seenIds = new Set();
      return records.filter((r) => {
        if (seenIds.has(r.id)) return false;
        seenIds.add(r.id);
        return true;
      });
    };
    if (seen.has(key)) {
      // Cross-scope cycle (mutual shares both ways): the inner view
      // only answers "does a basic-valid record carry this id, and
      // is it closed" for the outer coherence check — first basic
      // record per id, no coverage derivation, no recursion.
      const incidents = uniqueById(rawIncidents.filter(validIncidentRec));
      const units = [...rosterFirstCoherent(s, key).values()];
      return {
        orgId, rawIncidents, rawUnits, rawEvents, incidents, units, events: [],
        coverageOf: () => [], ownByIncident: new Map(), mutualByIncident: new Map(),
        effStatus: (i) => i.status, effAssignedId: () => null,
        invalidRecords: {
          incidents: rawIncidents.length - incidents.length,
          units: rawUnits.length - units.length,
          events: rawEvents.length,
        },
      };
    }
    const seenNext = new Set(seen); seenNext.add(key);
    // Record-id uniqueness runs AFTER coherence, for incidents and
    // units exactly as for events: identity is claimed by the first
    // COHERENT record carrying the id. An incoherent-first duplicate
    // (dispatched with a ghost pointer, dispatched to a missing or
    // closed incident, non-active still pointing) is excluded and
    // counted and never loses its valid twin; a first coherent
    // record still claims the identity, so a later clone never
    // covers, double-counts, or resurrects. Incident and unit
    // coherence reference each other (coverage), so selection
    // iterates to a fixed point: start from potential coverage,
    // select first-coherent units, derive real coverage, reselect
    // first-coherent incidents, repeat until stable.
    const basicIncidents = rawIncidents.filter(validIncidentRec);
    const basicUnits = rawUnits.filter(validUnitRec);
    const groupById = (records) => {
      const groups = new Map();
      for (const r of records) {
        if (!groups.has(r.id)) groups.set(r.id, []);
        groups.get(r.id).push(r);
      }
      return groups;
    };
    const incidentGroups = groupById(basicIncidents);
    const unitGroups = groupById(basicUnits);
    const shares = canonicalShares(s);
    // Mutual coverage INTO this scope: active share sourced here, and
    // the target roster's first-coherent unit record carrying the
    // committed id is a real active unit pointing back at the share
    // + incident, named in the share's commitments. An incoherent
    // twin ahead of the committed unit on the target roster does
    // not block coverage; a coherent available twin ahead of it
    // claims the identity and the clone does not cover. A mutual
    // pointer/potential resolves only when the committed id boards
    // on the target roster (covering, stood down, or claimed by a
    // coherent twin that identity-blocks the clone) — a committed
    // id carried only by incoherent target records resolves
    // nowhere and claims nothing here.
    const mutualByIncident = new Map();
    const mutualPointerIds = new Set();
    const mutualPotential = new Set();
    if (orgId) {
      for (const share of shares) {
        if (!isObj(share) || share.status !== "active" || share.sourceOrgId !== orgId) continue;
        const targetView = scopeView(s, `org:${share.targetOrgId}`, seenNext);
        const targetUnitIds = new Set(targetView.units.map((u) => u.id));
        for (const c of share.committedUnits) {
          if (targetUnitIds.has(c.unitId)) {
            mutualPointerIds.add(`${share.incidentId}:${c.unitId}`);
            mutualPotential.add(share.incidentId);
          }
        }
        for (const u of targetView.units) {
          if (!ACTIVE_UNIT_STATUSES.includes(u.status) || u.assignedIncidentId !== share.incidentId
            || u.mutualAidShareId !== share.id) continue;
          if (!Array.isArray(share.committedUnits) || !share.committedUnits.some((c) => c?.unitId === u.id)) continue;
          if (!mutualByIncident.has(share.incidentId)) mutualByIncident.set(share.incidentId, []);
          mutualByIncident.get(share.incidentId).push({
            id: u.id, name: u.name, kind: u.kind, status: u.status,
            mutual: true, agencyName: share.targetOrgName || null, shareId: share.id,
          });
        }
      }
    }
    // A pointer also resolves when it names a first-coherent unit
    // on the target roster of any share record sourced here for
    // this incident, active or recalled (committed under a
    // non-canonical duplicate, or still pointing back at the
    // recalled canonical record, the unit is still real and the
    // incident record is not a ghost — it boards open/unassigned
    // instead of vanishing); coverage/potential stay
    // canonical-active-only.
    if (orgId) {
      for (const share of (Array.isArray(s.mutualAid) ? s.mutualAid : [])) {
        if (!validShareRec(share) || share.sourceOrgId !== orgId) continue;
        const picks = rosterFirstCoherent(s, `org:${share.targetOrgId}`, true);
        for (const c of share.committedUnits) {
          if (picks.has(c.unitId)) mutualPointerIds.add(`${share.incidentId}:${c.unitId}`);
        }
      }
    }
    const unitCoherent = (u, incidentSel) => {
      if (!ACTIVE_UNIT_STATUSES.includes(u.status)) {
        return !u.assignedIncidentId && !u.mutualAidShareId;
      }
      if (!u.assignedIncidentId) return false;
      if (u.mutualAidShareId) {
        if (!orgId) return false;
        const share = shares.find((r) => isObj(r) && r.id === u.mutualAidShareId);
        if (!share || share.status !== "active" || share.targetOrgId !== orgId
          || share.incidentId !== u.assignedIncidentId) return false;
        if (!Array.isArray(share.committedUnits) || !share.committedUnits.some((c) => c?.unitId === u.id)) return false;
        const sourceIncident = scopeView(s, `org:${share.sourceOrgId}`, seenNext)
          .incidents.find((i) => i.id === share.incidentId);
        return !!sourceIncident && !closedStatus(sourceIncident.status);
      }
      const incident = incidentSel.get(u.assignedIncidentId);
      return !!incident && !closedStatus(incident.status);
    };
    // Pointer/potential support comes only from units that board,
    // stand down on the roster, or are identity-blocked by the
    // coherent twin that boards: qualifying ids are the selected
    // unit ids, and potential coverage is an active own record at
    // or after its identity's selected record pointing at the
    // incident (the boarding unit itself, or its blocked clone).
    // A unit carried only by incoherent records (dispatched to a
    // missing/closed incident, non-active still pointing, mutual
    // pointer with no reciprocating share) qualifies nothing.
    const qualifyingFrom = (unitSel) => {
      const potentialIds = new Set(mutualPotential);
      for (const [id, group] of unitGroups) {
        const pickIdx = group.indexOf(unitSel.get(id));
        if (pickIdx < 0) continue;
        for (const u of group.slice(pickIdx)) {
          if (ACTIVE_UNIT_STATUSES.includes(u.status) && !u.mutualAidShareId
            && u.assignedIncidentId && incidentGroups.has(u.assignedIncidentId)) {
            potentialIds.add(u.assignedIncidentId);
          }
        }
      }
      return { qualifyingIds: new Set(unitSel.keys()), potentialIds };
    };
    // A dispatched/on-scene incident record is coherent only when
    // its own pointer resolves (null, or a qualifying own/mutual
    // unit — committed elsewhere, identity-blocked, or stood
    // down) AND it is supported (real coverage, potential
    // coverage, or that qualifying pointer): then it boards
    // covered, or honestly as open/unassigned (effStatus) when
    // currently uncovered, instead of vanishing. A ghost pointer,
    // or a pointer at an incoherent-only unit, resolves nowhere:
    // that record never claims the identity against a coherent
    // twin, even when another unit covers the incident id.
    const incidentCoherent = (i, { coverageIds, qualifyingIds, potentialIds }) => {
      if (closedStatus(i.status) || i.status === "open") return true;
      const pointerOk = !i.assignedUnitId || qualifyingIds.has(i.assignedUnitId)
        || mutualPointerIds.has(`${i.id}:${i.assignedUnitId}`);
      return pointerOk && (coverageIds.has(i.id) || potentialIds.has(i.id) || !!i.assignedUnitId);
    };
    const selectIncidents = (support) => {
      const sel = new Map();
      for (const [id, group] of incidentGroups) {
        const pick = group.find((i) => incidentCoherent(i, support));
        if (pick) sel.set(id, pick);
      }
      return sel;
    };
    const selectUnits = (incidentSel) => {
      const sel = new Map();
      for (const [id, group] of unitGroups) {
        const pick = group.find((u) => unitCoherent(u, incidentSel));
        if (pick) sel.set(id, pick);
      }
      return sel;
    };
    const ownCoverage = (unitSel) => {
      const own = new Map();
      for (const u of unitSel.values()) {
        if (!ACTIVE_UNIT_STATUSES.includes(u.status) || u.mutualAidShareId || !u.assignedIncidentId) continue;
        if (!own.has(u.assignedIncidentId)) own.set(u.assignedIncidentId, []);
        own.get(u.assignedIncidentId).push({
          id: u.id, name: u.name, kind: u.kind, status: u.status, mutual: false, agencyName: null, shareId: null,
        });
      }
      return own;
    };
    // Seed from roster-first-coherent units so a reciprocated
    // dispatched pair (incident naming no unit, unit pointing at
    // the incident) is not lost to the circular reference, then
    // iterate strict qualifying support to a fixed point: each
    // round reselects incidents from the units the current
    // selection actually boards, so support claimed through
    // incoherent-only records drops out and the valid twin wins.
    const seedSel = rosterFirstCoherent(s, key);
    const seedSupport = qualifyingFrom(seedSel);
    let incidentSel = selectIncidents({
      coverageIds: new Set([...seedSupport.potentialIds, ...mutualByIncident.keys()]),
      ...seedSupport,
    });
    let unitSel = selectUnits(incidentSel);
    let ownByIncident = ownCoverage(unitSel);
    for (let round = 0; round < basicIncidents.length + basicUnits.length + 2; round++) {
      const coverageIds = new Set([...ownByIncident.keys(), ...mutualByIncident.keys()]);
      const nextIncidents = selectIncidents({ coverageIds, ...qualifyingFrom(unitSel) });
      const stable = nextIncidents.size === incidentSel.size
        && [...nextIncidents.entries()].every(([id, rec]) => incidentSel.get(id) === rec);
      incidentSel = nextIncidents;
      unitSel = selectUnits(incidentSel);
      ownByIncident = ownCoverage(unitSel);
      if (stable) break;
    }
    const incidents = [...incidentSel.values()];
    const units = [...unitSel.values()];
    const coverageOf = (incidentId) => [
      ...(ownByIncident.get(incidentId) || []),
      ...(mutualByIncident.get(incidentId) || []),
    ];
    // Coherence before uniqueness for events too: a valid duplicate
    // event boards even when an incoherent twin carrying the same
    // id precedes it; the twin is excluded and counted.
    const events = uniqueById(rawEvents.filter(validEventRec).filter((e) => {
      const incident = incidents.find((i) => i.id === e.incidentId);
      if (!incident) return false;
      if (isoInstant(e.at).getTime() < isoInstant(incident.createdAt).getTime()) return false;
      // Post-close events are incoherent provenance (same rule and
      // same 5s closing-event allowance as import): excluded and
      // counted here, so board, timeline and export agree with
      // import and an own export always reimports clean.
      if (closedStatus(incident.status)
        && isoInstant(e.at).getTime() > isoInstant(incident.closedAt).getTime() + 5000) return false;
      if (e.kind === "mutual_aid_shared" || e.kind === "mutual_aid_unit_committed") {
        // Mutual-aid provenance belongs to the SOURCE agency's
        // incident record. A same-id incident in the target scope
        // is a different record; the event never boards on it.
        if (!orgId) return false;
        return shares.some((r) => r.incidentId === e.incidentId && r.sourceOrgId === orgId);
      }
      return true;
    }));
    const effStatus = (i) => {
      if (closedStatus(i.status)) return i.status;
      const cov = coverageOf(i.id);
      if (cov.length === 0) return "open";
      return cov.some((u) => u.status === "on_scene" || u.status === "transporting") ? "on_scene" : "dispatched";
    };
    return {
      orgId, rawIncidents, rawUnits, rawEvents, incidents, units, events,
      coverageOf, ownByIncident, mutualByIncident, effStatus,
      effAssignedId: (i) => coverageOf(i.id)[0]?.id || null,
      invalidRecords: {
        incidents: rawIncidents.length - incidents.length,
        units: rawUnits.length - units.length,
        events: rawEvents.length - events.length,
      },
    };
  }
  const emIncidents = (s, key) => scopeView(s, key).incidents;
  const emUnits = (s, key) => scopeView(s, key).units;

  // ── Agency scope (WAVE4) — reuses the existing org/roster substrate
  // (server/lib/world-organizations.js) the same additive way the
  // supplychain/command-center Wave-3/4 units did: an "agency" IS an org.
  // Not restricted to a single org type (mirrors command-center's
  // teamListMine design) — a caller's existing department/firm/crew org can
  // double as their dispatch agency, or they can mint a fresh one via
  // agency-create (which mints type "department", same convention
  // command-center and supplychain already use for team-shaped orgs).
  //
  // emScope(ctx, params, writeTiers) resolves the storage key + EMS role
  // for a call:
  //   - no params.orgId  -> legacy per-user scope, unchanged, tier:null.
  //   - params.orgId set -> verifies REAL membership via getOrgMembers,
  //     derives an EMS tier from the org role, and (when writeTiers is
  //     given) rejects tiers not in that list. Honest failures only, never
  //     throws: org_not_found / not_a_member / insufficient_role.
  const EMS_ROLE_BY_ORG_ROLE = Object.freeze({ leader: "chief", officer: "supervisor", member: "responder", apprentice: "trainee" });
  // Reverse mapping used only by agency-set-role so a caller can request an
  // EMS-facing role name; "chief" is intentionally excluded (a second
  // "leader" can't be minted by a role-change, same rule supplychain's
  // SC_ROLE_TO_ORG_ROLE and command-center's teamSetRole follow).
  const EMS_ROLE_TO_ORG_ROLE = Object.freeze({ supervisor: "officer", responder: "member", trainee: "apprentice" });
  const EMS_WRITE_TIERS = ["chief", "supervisor", "responder"]; // trainee is read-only (observer/probationary seat)

  function emScope(ctx, params, writeTiers) {
    const userId = emActor(ctx);
    if (params && params.orgId !== undefined && params.orgId !== null && !strOk(params.orgId, 100)) return { ok: false, error: "orgId must be text" };
    const orgId = params && params.orgId ? params.orgId.trim() : null;
    if (!orgId) return { ok: true, key: userId, scope: "user", tier: null, userId, orgId: null };
    const org = getOrganization(ctx?.db, orgId);
    if (!org) return { ok: false, error: "org_not_found" };
    const membership = getOrgMembers(ctx?.db, orgId).find((m) => m.userId === userId);
    if (!membership) return { ok: false, error: "not_a_member" };
    const tier = EMS_ROLE_BY_ORG_ROLE[membership.role] || "trainee";
    if (writeTiers && !writeTiers.includes(tier)) return { ok: false, error: "insufficient_role" };
    return { ok: true, key: `org:${orgId}`, scope: "org", tier, orgRole: membership.role, userId, orgId };
  }

  // Best-effort fan-out to every socket subscribed to `org:${orgId}` (the
  // same `org:${orgId}` room convention used by server/domains/
  // commandcenter.js and server/domains/supplychain.js). Only called when a
  // macro was actually invoked with a real orgId. This is the REAL close
  // for "shared incident visibility": teammates already viewing the lens
  // see the update live. Real SMS/radio/CAD-hardware paging is
  // intentionally NOT implemented here — that requires an external
  // provider/hardware this codebase does not have credentials or drivers
  // for. This function only ever fans out an in-Concord realtime event; it
  // never claims a real page, radio call, or 911-console message was sent.
  function emitOrgRealtime(event, payload, orgId) {
    if (!orgId) return;
    try {
      const fn = globalThis._concordRealtimeEmit || globalThis.realtimeEmit;
      if (typeof fn === "function") fn(event, payload, { orgId });
    } catch (_e) { /* realtime is best-effort */ }
  }

  // Shared incident validation for both create paths. Absent kind /
  // priority keep the documented defaults (other / P3); present-but-
  // invalid refuses. Coordinates validate the same on both paths.
  function validateIncidentParams(params) {
    if (!isObj(params)) return { error: "incident details required" };
    // Present but out of bounds keeps the GB-1539 bounds shape
    // (invalid_input + field + message); missing stays a plain refusal.
    if (typeof params.summary === "string" && params.summary.trim().length > 200) {
      return { bounds: { field: "summary", message: `summary must be 200 characters or fewer (got ${params.summary.trim().length}).` } };
    }
    if (!strOk(params.summary, 200)) return { error: "incident summary required (text, up to 200 characters)" };
    if (params.kind !== undefined && !INCIDENT_KINDS.includes(params.kind)) return { error: `unknown incident kind — one of ${INCIDENT_KINDS.join(", ")}` };
    if (params.priority !== undefined && typeof params.priority === "number" && Number.isFinite(params.priority) && (params.priority < 1 || params.priority > 5)) {
      return { bounds: { field: "priority", message: `priority must be between 1 and 5 (got ${params.priority}).` } };
    }
    if (params.priority !== undefined && !intOk(params.priority, 1, 5)) return { error: "priority must be an integer 1-5" };
    if (params.location !== undefined && !strOk(params.location, 200, true)) return { error: "location must be text up to 200 characters" };
    const coords = coordPair(params);
    if (!coords.ok) return { error: coords.error };
    return { summary: params.summary.trim(), kind: params.kind ?? "other", priority: params.priority ?? 3, location: (params.location ?? "").trim(), lat: coords.lat, lng: coords.lng };
  }
  function createIncidentRecord(s, scope, v) {
    const incident = {
      id: emId("inc"), summary: v.summary, kind: v.kind, priority: v.priority,
      location: v.location, lat: v.lat, lng: v.lng,
      status: "open", assignedUnitId: null,
      createdAt: new Date().toISOString(), closedAt: null, orgId: scope.orgId,
    };
    emList(s.incidents, scope.key).push(incident);
    emPushEvent(s, scope.key, incident.id, "created", `${incident.kind} · ${PRIORITY_LABEL[incident.priority]}`);
    const alert = incident.priority <= 2
      ? { fired: true, level: incident.priority === 1 ? "critical" : "high", message: `${PRIORITY_LABEL[incident.priority]} incident: ${incident.summary}` }
      : { fired: false };
    if (alert.fired) emPushEvent(s, scope.key, incident.id, "alert", alert.message);
    saveEms();
    emitOrgRealtime("ems:incident-created", { incident, alert }, scope.orgId);
    return { incident, alert };
  }

  registerLensAction("emergency-services", "incident-create", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      const v = validateIncidentParams(params);
      if (v.bounds) return { ok: false, error: "invalid_input", reason: "bounds_quantity", field: v.bounds.field, message: v.bounds.message };
      if (v.error) return emErr(v.error);
      const { incident, alert } = createIncidentRecord(s, scope, v);
      return { ok: true, result: { incident, alert } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("emergency-services", "incident-list", (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, null);
    if (!scope.ok) return scope;
    if (params.status !== undefined && !INCIDENT_STATUSES.includes(params.status)) return emErr(`unknown incident status — one of ${INCIDENT_STATUSES.join(", ")}`);
    const view = scopeView(s, scope.key);
    let incidents = view.incidents.map((i) => ({
      ...i, status: view.effStatus(i), assignedUnitId: view.effAssignedId(i),
      assignedUnitIds: view.coverageOf(i.id).map((u) => u.id), assignedUnits: view.coverageOf(i.id),
      calendarEventId: undefined, calendarFollowUpAt: undefined,
    }));
    if (params.status) incidents = incidents.filter((i) => i.status === params.status);
    incidents = incidents.sort((a, b) => a.priority - b.priority || String(b.createdAt).localeCompare(String(a.createdAt)));
    return { ok: true, result: { incidents, count: incidents.length, open: incidents.filter((i) => i.status === "open").length } };
  });

  registerLensAction("emergency-services", "incident-status", (ctx, _a, params = {}) => {
    // Manual incident status: only closing transitions by hand.
    // dispatched/on_scene derive from confirmed unit lifecycle, and
    // assignment only from dispatch-unit — neither can be typed in.
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, EMS_WRITE_TIERS);
    if (!scope.ok) return scope;
    if (!strOk(params.id, 100)) return emErr("incident id required");
    if (!INCIDENT_STATUSES.includes(params.status)) return emErr(`unknown incident status — one of ${INCIDENT_STATUSES.join(", ")}`);
    if (params.assignedUnitId !== undefined) return emErr("assignment changes only through dispatch-unit or a confirmed unit stand-down — it cannot be set directly");
    const incident = emIncidents(s, scope.key).find((i) => i.id === params.id);
    if (!incident) return { ok: false, error: "incident not found" };
    if (incident.status === "resolved" || incident.status === "cancelled") {
      return emErr(`incident is ${incident.status} — closed records do not reopen; record a new incident instead`);
    }
    if (params.status === "dispatched" || params.status === "on_scene" || params.status === "open") {
      return emErr(`incident status ${params.status} is derived from confirmed unit records — dispatch a unit or confirm its status instead`);
    }
    const active = scopeView(s, scope.key).coverageOf(incident.id)[0];
    if (active) return emErr(`unit ${active.name}${active.mutual ? ` (mutual aid from ${active.agencyName || "another agency"})` : ""} is still active on this incident — confirm it clear or stand it down before closing the incident`);
    // Closing the source incident ends reciprocation for a share
    // canonical recalled on it: settle every record carrying such
    // a share id, so an active duplicate never lists afterwards.
    if (scope.orgId) {
      for (const share of canonicalShares(s)) {
        if (share.sourceOrgId === scope.orgId && share.incidentId === incident.id
          && share.status === "recalled") settleShareId(s, share.id);
      }
    }
    incident.status = params.status;
    incident.assignedUnitId = null;
    incident.closedAt = new Date().toISOString();
    emPushEvent(s, scope.key, incident.id, "unit_status", `Incident ${params.status} by operator record`);
    saveEms();
    emitOrgRealtime("ems:incident-status", { incident }, scope.orgId);
    return { ok: true, result: { incident } };
  });

  registerLensAction("emergency-services", "incident-delete", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      const incidents = emList(s.incidents, scope.key);
      const rawIncident = incidents.find((i) => i.id === params.id);
      if (!rawIncident) return { ok: false, error: "incident not found" };
      const incident = scopeView(s, scope.key).incidents.find((i) => i.id === params.id) || rawIncident;
      const units = emList(s.units, scope.key);
      const active = scopeView(s, scope.key).coverageOf(incident.id)[0];
      if (active) return { ok: false, error: "incident_has_active_unit", result: { incident } };
      // Source-scoped: only a share THIS agency sourced for THIS
      // incident blocks its delete — a same-id incident shared by
      // another agency is a different record.
      const liveShare = scope.orgId ? canonicalShares(s).find((r) => r.incidentId === incident.id
        && r.sourceOrgId === scope.orgId && r.status === "active") : null;
      if (liveShare) return { ok: false, error: "incident_shared_mutual_aid", result: { incident } };
      // Deleting the source incident ends reciprocation for a
      // share canonical recalled on it: settle every record
      // carrying such a share id, so an active duplicate never
      // lists afterwards.
      if (scope.orgId) {
        for (const share of canonicalShares(s)) {
          if (share.sourceOrgId === scope.orgId && share.incidentId === incident.id
            && share.status === "recalled") settleShareId(s, share.id);
        }
      }
      // Identity delete removes every record carrying the id: a
      // duplicate clone must not resurrect the deleted incident.
      let recordsRemoved = 0;
      for (let i = incidents.length - 1; i >= 0; i--) {
        if (incidents[i].id === incident.id) { incidents.splice(i, 1); recordsRemoved++; }
      }
      // Clear any stale assignment pointer an own non-mutual unit
      // still carries — the incident is gone, the pointer must not
      // dangle. Mutual-aid units are skipped: their assignedIncidentId
      // names the SOURCE agency's incident record, and a same-id
      // incident in this scope is a different record — deleting it
      // must never silently cut another agency's coverage.
      for (const u of units) {
        if (u.assignedIncidentId === incident.id && !u.mutualAidShareId) u.assignedIncidentId = null;
      }
      // The incident's timeline goes with it — orphan events must not
      // surface on the board or in an export after deletion.
      const log = emLog(s, scope.key);
      for (let i = log.length - 1; i >= 0; i--) if (log[i]?.incidentId === incident.id) log.splice(i, 1);
      saveEms();
      emitOrgRealtime("ems:incident-deleted", { incidentId: incident.id }, scope.orgId);
      return { ok: true, result: { deleted: true, incident, recordsRemoved } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "unit-add", (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, EMS_WRITE_TIERS);
    if (!scope.ok) return scope;
    if (!strOk(params.name, 80)) return emErr("unit name required (text, up to 80 characters)");
    if (params.kind !== undefined && !UNIT_KINDS.includes(params.kind)) return emErr(`unknown unit kind — one of ${UNIT_KINDS.join(", ")}`);
    if (params.status !== undefined && !["available", "out_of_service"].includes(params.status)) {
      return emErr("a new roster unit starts available or out_of_service — dispatched/on-scene status comes only from a confirmed dispatch");
    }
    if (params.station !== undefined && !strOk(params.station, 120, true)) return emErr("station must be text up to 120 characters");
    const coords = coordPair(params);
    if (!coords.ok) return emErr(coords.error);
    const unit = {
      id: emId("unit"), name: params.name.trim(),
      kind: params.kind ?? "patrol",
      status: params.status ?? "available",
      station: (params.station ?? "").trim(),
      assignedIncidentId: null,
      orgId: scope.orgId,
    };
    if (coords.present) { unit.lat = coords.lat; unit.lng = coords.lng; }
    emList(s.units, scope.key).push(unit);
    saveEms();
    return { ok: true, result: { unit } };
  });

  registerLensAction("emergency-services", "unit-list", (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, null);
    if (!scope.ok) return scope;
    // allowedNext is computed from the server's UNIT_STATUS_FLOW so the
    // roster renders the legal status set from the one source of truth
    // instead of mirroring a subset client-side.
    const units = emUnits(s, scope.key).map((u) => ({ ...u, allowedNext: UNIT_STATUS_FLOW[u.status] || [] }));
    return { ok: true, result: { units, count: units.length, available: units.filter((u) => u.status === "available").length } };
  });

  // unit-update — correct a roster unit's record (call-sign, kind,
  // station, map position). Edit was absent at registry before this
  // macro: a mistyped call-sign or a retired station could never be
  // fixed. Coordinates ride the unit-position contract: a finite lat/lng
  // pair sets the position; an explicit null pair clears it.
  registerLensAction("emergency-services", "unit-update", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      if (!strOk(params.id, 100)) return emErr("unit id required");
      const unit = emUnits(s, scope.key).find((u) => u.id === params.id);
      if (!unit) return { ok: false, error: "unit not found" };
      // Validate everything before mutating anything (atomic).
      const patch = {};
      if (params.name !== undefined) {
        if (!strOk(params.name, 80)) return emErr("unit name required (text, up to 80 characters)");
        patch.name = params.name.trim();
      }
      if (params.kind !== undefined) {
        if (!UNIT_KINDS.includes(params.kind)) return emErr(`unknown unit kind — one of ${UNIT_KINDS.join(", ")}`);
        if (params.kind !== unit.kind && ACTIVE_UNIT_STATUSES.includes(unit.status)) {
          return emErr(`unit ${unit.name} is ${unit.status} on an incident — its kind cannot change mid-assignment; stand it down first, then correct the record`);
        }
        patch.kind = params.kind;
      }
      if (params.station !== undefined) {
        if (!strOk(params.station, 120, true)) return emErr("station must be text up to 120 characters");
        patch.station = params.station.trim();
      }
      let coordPatch = null;
      if (params.lat !== undefined || params.lng !== undefined || params.lon !== undefined) {
        if (params.lat === null && (params.lng === null || params.lon === null)) coordPatch = { clear: true };
        else {
          const coords = coordPair(params);
          if (!coords.ok || !coords.present) return emErr(coords.error || "latitude and longitude must be recorded together");
          coordPatch = { lat: coords.lat, lng: coords.lng };
        }
      }
      Object.assign(unit, patch);
      if (coordPatch?.clear) { delete unit.lat; delete unit.lng; }
      else if (coordPatch) { unit.lat = coordPatch.lat; unit.lng = coordPatch.lng; }
      saveEms();
      emitOrgRealtime("ems:unit-updated", { unit }, scope.orgId);
      return { ok: true, result: { unit } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // unit-delete — retire a unit from the roster. Delete was absent at
  // registry before this macro: a unit, once added, was permanent. A
  // unit committed to an incident keeps its record until it clears —
  // deleting it mid-assignment would orphan the incident's assignment —
  // so an assigned unit is refused with its reason, never silently cut.
  registerLensAction("emergency-services", "unit-delete", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      const units = emList(s.units, scope.key);
      const rawUnit = units.find((u) => u.id === params.id);
      if (!rawUnit) return { ok: false, error: "unit not found" };
      const coherentUnit = scopeView(s, scope.key).units.find((u) => u.id === params.id) || null;
      const unit = coherentUnit || rawUnit;
      if (coherentUnit && (unit.assignedIncidentId || ACTIVE_UNIT_STATUSES.includes(unit.status))) {
        return { ok: false, error: "unit_is_assigned", result: { unit } };
      }
      // Deleting a stranded unit whose share is canonical recalled
      // removes its reciprocation evidence: settle every record
      // carrying that share id first, so an active duplicate can
      // never resurrect the recalled share.
      const settledShares = [];
      for (const u of units) {
        if (u?.id !== unit.id || !u.mutualAidShareId) continue;
        const share = shareById(s, u.mutualAidShareId);
        if (share?.status === "recalled" && !settledShares.some((x) => x.id === share.id)) {
          settleShareId(s, share.id); settledShares.push(share);
        }
      }
      // Identity delete removes every record carrying the id: a
      // duplicate dispatched clone must not resurrect a deleted
      // unit as incident coverage.
      let recordsRemoved = 0;
      for (let i = units.length - 1; i >= 0; i--) {
        if (units[i].id === unit.id) { units.splice(i, 1); recordsRemoved++; }
      }
      // No ghost pointer survives the identity delete: an incident
      // naming the deleted unit follows remaining real coverage,
      // or returns to open/unassigned instead of vanishing.
      for (const incident of emList(s.incidents, scope.key)) {
        if (incident.assignedUnitId !== unit.id) continue;
        const remaining = scopeView(s, scope.key).coverageOf(incident.id);
        incident.assignedUnitId = remaining[0]?.id || null;
        if (!remaining.length && (incident.status === "dispatched" || incident.status === "on_scene")) {
          incident.status = "open";
        }
      }
      // Same repair on the SOURCE incident of a settled recalled
      // share: it boards open/unassigned instead of vanishing
      // behind a pointer to the deleted unit.
      for (const share of settledShares) {
        for (const incident of emList(s.incidents, `org:${share.sourceOrgId}`)) {
          if (incident.id !== share.incidentId || incident.assignedUnitId !== unit.id) continue;
          const remaining = scopeView(s, `org:${share.sourceOrgId}`).coverageOf(incident.id);
          incident.assignedUnitId = remaining[0]?.id || null;
          if (!remaining.length && (incident.status === "dispatched" || incident.status === "on_scene")) {
            incident.status = "open";
          }
        }
      }
      saveEms();
      emitOrgRealtime("ems:unit-deleted", { unitId: unit.id, name: unit.name }, scope.orgId);
      return { ok: true, result: { deleted: true, unit, recordsRemoved } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "ems-dashboard", (ctx, _a, params = {}) => {
  try {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, null);
    if (!scope.ok) return scope;
    const incidents = emIncidents(s, scope.key);
    const units = emUnits(s, scope.key);
    const byKind = {};
    for (const i of incidents) byKind[i.kind] = (byKind[i.kind] || 0) + 1;
    return {
      ok: true,
      result: {
        incidents: incidents.length,
        openIncidents: incidents.filter((i) => i.status !== "resolved" && i.status !== "cancelled").length,
        units: units.length,
        availableUnits: units.filter((u) => u.status === "available").length,
        byKind,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── CAD operational layer (live map, dispatch lifecycle, triage ────
  //     queue, incident timeline, nearest-unit, readiness, alerting) ───

  const UNIT_STATUS_FLOW = {
    // Dispatched is reached only through dispatch-unit / mutual-aid
    // commit (an assignment record), never as a bare status jump.
    available: ["out_of_service"],
    // FIX-emergency-services-009: a dispatched unit can go out of service
    // (breakdown, crew relief) without first bouncing through en_route or
    // available — the transition was missing from the flow entirely.
    dispatched: ["en_route", "available", "out_of_service"],
    en_route: ["on_scene", "available", "out_of_service"],
    on_scene: ["clear", "transporting", "available", "out_of_service"],
    transporting: ["clear", "available", "out_of_service"],
    clear: ["available"],
    out_of_service: ["available"],
  };
  const PRIORITY_LABEL = { 1: "P1 — Critical", 2: "P2 — Emergency", 3: "P3 — Urgent", 4: "P4 — Routine", 5: "P5 — Non-urgent" };

  // ES-F2: which unit kinds answer which incident kind. nearest-unit
  // ranks these first and the readiness rollup names its coverage
  // gaps from open demand in these terms — before this map existed
  // the recommendation was pure distance (a medical incident was
  // recommended the nearest fire_engine) and the gap warning named
  // whatever roster kind happened to be committed.
  const INCIDENT_UNIT_KINDS = {
    medical: ["ambulance"],
    fire: ["fire_engine", "ladder"],
    police: ["patrol"],
    rescue: ["rescue"],
    hazmat: ["hazmat"],
    traffic: ["patrol"],
    other: [],
  };

  // distance in km between two lat/lon points (haversine)
  function emHaversine(aLat, aLon, bLat, bLon) {
    const R = 6371;
    const dLat = ((bLat - aLat) * Math.PI) / 180;
    const dLon = ((bLon - aLon) * Math.PI) / 180;
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function emLog(s, userId) {
    if (!(s.eventLog instanceof Map)) s.eventLog = new Map();
    if (!s.eventLog.has(userId)) s.eventLog.set(userId, []);
    return s.eventLog.get(userId);
  }
  function emPushEvent(s, userId, incidentId, kind, detail) {
    const log = emLog(s, userId);
    const ev = { id: emId("ev"), incidentId, kind, detail: emClean(detail, 240), at: new Date().toISOString() };
    log.push(ev);
    if (log.length > 2000) log.splice(0, log.length - 2000);
    return ev;
  }
  function emHasGeo(o) {
    if (!o) return false;
    const lngRaw = o.lng ?? o.lon;
    return numOk(o.lat, -90, 90) && numOk(lngRaw, -180, 180);
  }
  function emLngOf(o) {
    return Number(o.lng ?? o.lon);
  }

  // incident-create-geo — create an incident with a map position so it
  // can drive the live map + nearest-unit dispatch. Logs an event.
  registerLensAction("emergency-services", "incident-create-geo", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      const v = validateIncidentParams(params);
      if (v.bounds) return { ok: false, error: "invalid_input", reason: "bounds_quantity", field: v.bounds.field, message: v.bounds.message };
      if (v.error) return emErr(v.error);
      const { incident, alert } = createIncidentRecord(s, scope, v);
      return { ok: true, result: { incident, alert } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // unit-position — set/update a unit's map position so it shows on the
  // live map and feeds nearest-unit recommendation.
  registerLensAction("emergency-services", "unit-position", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      if (!strOk(params.id, 100)) return emErr("unit id required");
      const unit = emUnits(s, scope.key).find((u) => u.id === params.id);
      if (!unit) return { ok: false, error: "unit not found" };
      const coords = coordPair(params);
      if (!coords.ok || !coords.present) return emErr(coords.error || "latitude and longitude must be recorded together");
      unit.lat = coords.lat;
      unit.lng = coords.lng;
      saveEms();
      return { ok: true, result: { unit } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // map-state — every incident pin + unit position for the live map.
  registerLensAction("emergency-services", "map-state", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      const view = scopeView(s, scope.key);
      const incidents = view.incidents;
      const units = view.units;
      const incidentPins = incidents
        .filter((i) => emHasGeo(i) && i.status !== "resolved" && i.status !== "cancelled")
        .map((i) => ({ id: i.id, lat: i.lat, lng: emLngOf(i), summary: i.summary, kind: i.kind, priority: i.priority, status: view.effStatus(i), assignedUnitId: view.effAssignedId(i), assignedUnitIds: view.coverageOf(i.id).map((u) => u.id) }));
      const unitPins = units
        .filter((u) => emHasGeo(u))
        .map((u) => ({ id: u.id, lat: u.lat, lng: emLngOf(u), name: u.name, kind: u.kind, status: u.status }));
      return { ok: true, result: { incidentPins, unitPins, incidentCount: incidentPins.length, unitCount: unitPins.length } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // nearest-unit — recommend the closest available unit to an incident,
  // ranked by haversine distance + ETA at 50 km/h.
  registerLensAction("emergency-services", "nearest-unit", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      if (!strOk(params.incidentId, 100)) return emErr("incidentId required");
      const incident = emIncidents(s, scope.key).find((i) => i.id === params.incidentId);
      if (!incident) return { ok: false, error: "incident not found" };
      if (incident.status === "resolved" || incident.status === "cancelled") {
        return { ok: true, result: { incidentId: incident.id, recommended: null, ranked: [], candidateCount: 0, closed: true, note: `Incident is ${incident.status} — no unit is recommended for a closed record.` } };
      }
      // FIX-emergency-services-010: a position-less incident is a normal
      // state (geo is optional at create; the detail panel renders its
      // "add lat/lng" note for exactly this case), not a failed request.
      // Answer ok with the empty ranking + noPosition so merely opening
      // the detail does not book a failed request on the shell's tracker.
      if (!emHasGeo(incident)) return { ok: true, result: { incidentId: incident.id, recommended: null, ranked: [], candidateCount: 0, noPosition: true } };
      const iLat = incident.lat, iLng = emLngOf(incident);
      // ES-F2: rank by fitness for the incident's kind first, distance
      // second — a medical incident's recommendation is the nearest
      // ambulance, not the nearest vehicle of any kind. Available units
      // of a wanted kind that carry no map position cannot be ranked,
      // but they are named (wantedUnpositioned) so the surface can say
      // the right unit exists instead of silently passing over it.
      const wantedKinds = INCIDENT_UNIT_KINDS[incident.kind] || [];
      const allUnits = emUnits(s, scope.key);
      const candidates = allUnits
        .filter((u) => u.status === "available" && emHasGeo(u))
        .map((u) => {
          const distKm = emHaversine(iLat, iLng, u.lat, emLngOf(u));
          return { id: u.id, name: u.name, kind: u.kind, station: u.station, distanceKm: Math.round(distKm * 100) / 100, etaMinutes: Math.max(1, Math.round((distKm / 50) * 60)), kindMatch: wantedKinds.length === 0 || wantedKinds.includes(u.kind) };
        })
        .sort((a, b) => (Number(b.kindMatch) - Number(a.kindMatch)) || (a.distanceKm - b.distanceKm));
      const wantedUnpositioned = allUnits
        .filter((u) => u.status === "available" && wantedKinds.includes(u.kind) && !emHasGeo(u))
        .map((u) => ({ id: u.id, name: u.name, kind: u.kind }));
      // ES-F2 ranking half (re-walk, 2026-12-04): when no wanted-kind
      // unit is positioned, the sole positioned wrong-kind unit still
      // became the recommendation and led the RECOMMEND line. The
      // recommendation is now the first kind-matching candidate —
      // null when none matches — while ranked still lists the
      // positioned units of any type for the operator to choose.
      const recommended = wantedKinds.length === 0
        ? (candidates[0] || null)
        : (candidates.find((c) => c.kindMatch) || null);
      return { ok: true, result: { incidentId: incident.id, recommended, ranked: candidates, candidateCount: candidates.length, wantedKinds, wantedUnpositioned } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // dispatch-unit — assign a unit to an incident: moves the unit into
  // the dispatch lifecycle and the incident to "dispatched". Logs it.
  registerLensAction("emergency-services", "dispatch-unit", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      if (!strOk(params.incidentId, 100) || !strOk(params.unitId, 100)) return emErr("incidentId and unitId required");
      const incident = emIncidents(s, scope.key).find((i) => i.id === params.incidentId);
      if (!incident) return { ok: false, error: "incident not found" };
      if (incident.status === "resolved" || incident.status === "cancelled") return emErr(`incident is ${incident.status} — a closed record cannot receive a dispatch`);
      const unit = emUnits(s, scope.key).find((u) => u.id === params.unitId);
      if (!unit) return { ok: false, error: "unit not found" };
      if (unit.status !== "available") return { ok: false, error: `unit is ${unit.status}, not available` };
      unit.status = "dispatched";
      unit.assignedIncidentId = incident.id;
      incident.status = "dispatched";
      incident.assignedUnitId = unit.id;
      const distance = emHasGeo(incident) && emHasGeo(unit)
        ? Math.round(emHaversine(incident.lat, emLngOf(incident), unit.lat, emLngOf(unit)) * 100) / 100
        : null;
      const wantedKinds = INCIDENT_UNIT_KINDS[incident.kind] || [];
      const kindMatch = wantedKinds.length === 0 || wantedKinds.includes(unit.kind);
      emPushEvent(s, scope.key, incident.id, "dispatched", `${unit.name} assigned${distance != null ? ` (${distance} km)` : ""}${kindMatch ? "" : " — different kind than this incident usually wants, operator's recorded call"}`);
      saveEms();
      emitOrgRealtime("ems:unit-dispatched", { incident, unit, distanceKm: distance }, scope.orgId);
      return { ok: true, result: { incident, unit, distanceKm: distance, kindMatch, ...(kindMatch ? {} : { note: `${unit.name} is a different kind than a ${incident.kind} incident usually wants (${wantedKinds.join(", ")}) — recorded as the operator's call.` }) } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // unit-status-advance — drive the unit status lifecycle through its
  // legal transitions (available→dispatched→en_route→on_scene→clear).
  registerLensAction("emergency-services", "unit-status-advance", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, EMS_WRITE_TIERS);
      if (!scope.ok) return scope;
      if (!strOk(params.id, 100)) return emErr("unit id required");
      let unit = emUnits(s, scope.key).find((u) => u.id === params.id) || null;
      // Exit reachability: a stand-down must always be possible.
      // When the coherent record is absent (stranded under a
      // recalled/missing share, pointing at a closed incident) or
      // non-active while a duplicate clone is the actively
      // committed record carrying this id, the exit transition
      // resolves to that committed record — never a deadlock.
      if ((!unit || !ACTIVE_UNIT_STATUSES.includes(unit.status))
        && ["available", "clear", "out_of_service"].includes(params.status)) {
        const committed = emList(s.units, scope.key).find((u) => u?.id === params.id && u !== unit
          && validUnitRec(u) && ACTIVE_UNIT_STATUSES.includes(u.status)
          && (UNIT_STATUS_FLOW[u.status] || []).includes(params.status));
        if (committed) unit = committed;
      }
      if (!unit) return { ok: false, error: "unit not found" };
      if (!UNIT_STATUSES.includes(params.status)) return emErr(`unknown unit status — one of ${UNIT_STATUSES.join(", ")}`);
      const next = params.status;
      const allowed = UNIT_STATUS_FLOW[unit.status] || [];
      if (!allowed.includes(next)) {
        return { ok: false, error: `illegal transition ${unit.status}→${next}`, result: { allowed } };
      }
      const prev = unit.status;
      const mutualShare = unit.mutualAidShareId ? shareById(s, unit.mutualAidShareId) : null;
      const incidentId = unit.assignedIncidentId || null;
      // Capture the incident BEFORE mutating the unit: mid-transition
      // (unit clear/available, incident still dispatched) the record
      // is transiently incoherent and a coherent-view lookup would
      // lose it, leaving the incident dispatched with no coverage.
      let incident = null;
      if (incidentId) {
        const incidentKey = mutualShare ? `org:${mutualShare.sourceOrgId}` : scope.key;
        incident = emList(s.incidents, incidentKey).filter(validIncidentRec)
          .find((i) => i.id === incidentId) || null;
      }
      unit.status = next;
      if (incidentId && !mutualShare) {
        if (incident) {
          if (next === "en_route") incident.status = "dispatched";
          else if (next === "on_scene") incident.status = "on_scene";
          else if (next === "transporting") incident.status = "on_scene";
          else if (next === "clear") {
            // Remaining coverage includes mutual-aid units: an own
            // clear does not resolve while a mutual unit is active.
            const others = scopeView(s, scope.key).coverageOf(incident.id)
              .filter((u) => u.id !== unit.id);
            if (others.length === 0) {
              incident.status = "resolved";
              incident.closedAt = new Date().toISOString();
              incident.assignedUnitId = null;
            } else {
              incident.assignedUnitId = others[0].id;
              incident.status = others.some((u) => ["on_scene", "transporting"].includes(u.status)) ? "on_scene" : "dispatched";
            }
          }
        }
        if (!(incident && closedStatus(incident.status) && next !== "clear")) {
          emPushEvent(s, scope.key, incidentId, "unit_status", `${unit.name}: ${prev}→${next}`);
        }
      }
      if (incidentId && mutualShare) {
        // Mutual unit lifecycle moves the SOURCE incident record
        // too, and its provenance event lands on the source
        // timeline only — never keyed by bare incidentId into the
        // target scope, where a same-id incident is a different
        // record. Exit transitions record their event in the
        // stand-down settlement below.
        if (incident && !closedStatus(incident.status)) {
          if (next === "en_route") incident.status = "dispatched";
          else if (next === "on_scene" || next === "transporting") incident.status = "on_scene";
        }
        if (!["clear", "available", "out_of_service"].includes(next)
          && !(incident && closedStatus(incident.status))) {
          emPushEvent(s, `org:${mutualShare.sourceOrgId}`, mutualShare.incidentId, "unit_status", `${unit.name} (${mutualShare.targetOrgName}): ${prev}→${next}`);
        }
      }
      if (next === "clear" || next === "available" || next === "out_of_service") {
        unit.assignedIncidentId = null;
        if (next === "clear") unit.status = "available";
        // ES-F1 stand-down: incident follows. Remaining coverage
        // includes mutual-aid units, not only this roster.
        if (next !== "clear" && incident && !mutualShare
          && (incident.status === "dispatched" || incident.status === "on_scene")) {
          const remaining = scopeView(s, scope.key).coverageOf(incident.id)
            .filter((u) => u.id !== unit.id);
          if (remaining.length) {
            if (incident.assignedUnitId === unit.id) incident.assignedUnitId = remaining[0].id;
            incident.status = remaining.some((u) => ["on_scene", "transporting"].includes(u.status)) ? "on_scene" : "dispatched";
          } else {
            incident.status = "open";
            incident.assignedUnitId = null;
            emPushEvent(s, scope.key, incident.id, "unit_status", `${unit.name} stood down — incident back to open, awaiting a unit`);
          }
        }
      }
      if (mutualShare && (next === "clear" || next === "available" || next === "out_of_service")) {
        // Stand-down under a recalled canonical record settles
        // every record carrying the id before the unit's pointer
        // (the reciprocation evidence) is deleted, so an active
        // shadow/ghost duplicate can never become canonical.
        if (mutualShare.status === "recalled") settleShareId(s, mutualShare.id);
        delete unit.mutualAidShareId;
        const sourceKey = `org:${mutualShare.sourceOrgId}`;
        if (!(incident && closedStatus(incident.status))) {
          emPushEvent(s, sourceKey, mutualShare.incidentId, "unit_status", `${unit.name} (${mutualShare.targetOrgName}) ${prev}→${unit.status} — mutual-aid commitment ended on the record`);
        }
        // Source incident must not stay dispatched with no coverage:
        // it returns to open unless another unit remains committed.
        if (incident && !closedStatus(incident.status)) {
          const remaining = scopeView(s, sourceKey).coverageOf(incident.id);
          if (remaining.length) {
            incident.assignedUnitId = remaining[0].id;
            incident.status = remaining.some((u) => ["on_scene", "transporting"].includes(u.status)) ? "on_scene" : "dispatched";
          } else {
            incident.status = "open";
            incident.assignedUnitId = null;
          }
        }
      }
      saveEms();
      emitOrgRealtime("ems:unit-status", { unit, incident, transition: { from: prev, to: unit.status } }, scope.orgId);
      return { ok: true, result: { unit, incident, transition: { from: prev, to: unit.status } } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // triage-queue — priority-ordered queue of open incidents with an
  // auto-computed dispatch score (priority + age + assignment state).
  registerLensAction("emergency-services", "triage-queue", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      const now = Date.now();
      const view = scopeView(s, scope.key);
      const open = view.incidents.filter(
        (i) => i.status !== "resolved" && i.status !== "cancelled"
      );
      const queue = open
        .map((i) => {
          const ageMinutes = Math.max(0, Math.round((now - new Date(i.createdAt).getTime()) / 60000));
          const priorityWeight = (6 - i.priority) * 20; // P1→100, P5→20
          const ageWeight = Math.min(40, ageMinutes); // 1 pt/min, cap 40
          const assignedUnitId = view.effAssignedId(i);
          const unassignedPenalty = assignedUnitId ? 0 : 25;
          const score = priorityWeight + ageWeight + unassignedPenalty;
          return {
            id: i.id, summary: i.summary, kind: i.kind, priority: i.priority,
            priorityLabel: PRIORITY_LABEL[i.priority], status: view.effStatus(i),
            assignedUnitId, assignedUnitIds: view.coverageOf(i.id).map((u) => u.id),
            assignedUnits: view.coverageOf(i.id), ageMinutes, dispatchScore: score,
            slaBreached: i.priority <= 2 && !assignedUnitId && ageMinutes > 5,
          };
        })
        .sort((a, b) => b.dispatchScore - a.dispatchScore);
      return {
        ok: true,
        result: {
          queue, depth: queue.length,
          unassigned: queue.filter((q) => !q.assignedUnitId).length,
          slaBreaches: queue.filter((q) => q.slaBreached).length,
          topPriority: queue[0] || null,
        },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // incident-timeline — full chronological event log for one incident.
  registerLensAction("emergency-services", "incident-timeline", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      if (!strOk(params.incidentId, 100)) return emErr("incidentId required");
      const incident = emIncidents(s, scope.key).find((i) => i.id === params.incidentId);
      if (!incident) return { ok: false, error: "incident not found" };
      const events = scopeView(s, scope.key).events
        .filter((e) => e.incidentId === incident.id)
        .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
      let durationMinutes = null;
      if (events.length >= 2) {
        durationMinutes = Math.round(
          (new Date(events[events.length - 1].at).getTime() - new Date(events[0].at).getTime()) / 60000
        );
      }
      return { ok: true, result: { incidentId: incident.id, summary: incident.summary, events, eventCount: events.length, durationMinutes } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // readiness-rollup — resource readiness derived from the live unit
  // roster (no manual numbers — counts the real units by status/kind).
  registerLensAction("emergency-services", "readiness-rollup", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      const units = emUnits(s, scope.key);
      const total = units.length;
      const byStatus = {};
      const byKind = {};
      for (const u of units) {
        byStatus[u.status] = (byStatus[u.status] || 0) + 1;
        byKind[u.kind] = (byKind[u.kind] || 0) + 1;
      }
      const available = byStatus.available || 0;
      const committed = units.filter((u) => ACTIVE_UNIT_STATUSES.includes(u.status)).length;
      const outOfService = byStatus.out_of_service || 0;
      const readinessRaw = total > 0 ? (available / total) * 100 : 0;
      const readinessPct = Math.round(readinessRaw);
      const status = total === 0 ? "no-roster"
        : readinessRaw >= 60 ? "fully-operational"
        : readinessRaw >= 30 ? "operational"
        : readinessRaw > 0 ? "limited" : "critical";
      // ES-F2: a coverage gap is unmet DEMAND, not a committed roster.
      // The old form flagged every roster kind with no unit currently
      // available — so dispatching the only fire_engine to a medical
      // incident raised "No available unit of type: fire_engine",
      // naming the dispatched unit's kind as the requirement. A kind
      // is a gap only when a live incident wants it and no unit of
      // that kind is available to answer.
      const wantedKinds = new Set();
      for (const i of emIncidents(s, scope.key)) {
        if (i.status === "resolved" || i.status === "cancelled") continue;
        for (const k of INCIDENT_UNIT_KINDS[i.kind] || []) wantedKinds.add(k);
      }
      const kindGaps = UNIT_KINDS.filter(
        (k) => wantedKinds.has(k) && !units.some((u) => u.kind === k && u.status === "available")
      );
      return {
        ok: true,
        result: { totalUnits: total, available, committed, outOfService, readinessPct, status, byStatus, byKind, kindCoverageGaps: kindGaps },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // active-alerts — open high-priority (P1/P2) incidents that need a
  // dispatcher's attention, with SLA-breach flags.
  registerLensAction("emergency-services", "active-alerts", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const scope = emScope(ctx, params, null);
      if (!scope.ok) return scope;
      const now = Date.now();
      const view = scopeView(s, scope.key);
      const alerts = view.incidents
        .filter((i) => i.priority <= 2 && i.status !== "resolved" && i.status !== "cancelled")
        .map((i) => {
          const ageMinutes = Math.max(0, Math.round((now - new Date(i.createdAt).getTime()) / 60000));
          const assignedUnitId = view.effAssignedId(i);
          return {
            incidentId: i.id, summary: i.summary, kind: i.kind, priority: i.priority,
            level: i.priority === 1 ? "critical" : "high", status: view.effStatus(i),
            assignedUnitId, assignedUnitIds: view.coverageOf(i.id).map((u) => u.id),
            assignedUnits: view.coverageOf(i.id), ageMinutes,
            slaBreached: !assignedUnitId && ageMinutes > 5,
          };
        })
        .sort((a, b) => a.priority - b.priority || b.ageMinutes - a.ageMinutes);
      return {
        ok: true,
        result: { alerts, count: alerts.length, critical: alerts.filter((a) => a.level === "critical").length, slaBreaches: alerts.filter((a) => a.slaBreached).length },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Agency lifecycle — an agency IS an org (server/lib/world- ────────
  //     organizations.js), same reuse pattern as supplychain.js's
  //     orgCreate/orgJoin/... and commandcenter.js's teamCreate/teamJoin/...
  //     Thin wrappers only; this domain owns none of the roster state.
  const EMS_ORG_TYPE = "department"; // same type convention commandcenter.js's teamCreate + supplychain.js's orgCreate already use for team-shaped orgs

  registerLensAction("emergency-services", "agency-create", (ctx, _a, params = {}) => {
    try {
      const leaderId = emActor(ctx);
      if (!strOk(params.name, 120)) return { ok: false, error: "name_required" };
      if (params.description !== undefined && !strOk(params.description, 500, true)) return emErr("description must be text up to 500 characters");
      if (params.purpose !== undefined && !strOk(params.purpose, 300, true)) return emErr("purpose must be text up to 300 characters");
      if (params.districtId !== undefined && params.districtId !== null && !strOk(params.districtId, 100)) return emErr("districtId must be text");
      if (params.visibility !== undefined && !["open", "private", "closed"].includes(params.visibility)) return emErr("visibility must be open or private");
      const name = params.name.trim();
      const res = createOrganization(ctx?.db, {
        name, type: EMS_ORG_TYPE, leaderId,
        description: (params.description ?? "").trim(),
        districtId: params.districtId ? params.districtId.trim() : null,
        purpose: (params.purpose ?? "").trim() || "Mutual-aid emergency response agency",
        // FIX-emergency-services-014: an agency is private ("closed")
        // unless its creator opts into the public Browse listing.
        recruitCriteria: params.visibility === "open" ? "open" : "closed",
      });
      if (!res.ok) return res;
      return { ok: true, result: { organization: res.organization, role: "chief", orgRole: "leader" } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-join", (ctx, _a, params = {}) => {
    try {
      const userId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      if (params.role !== undefined && !["member", "apprentice", "responder", "trainee"].includes(params.role)) {
        return emErr("join role must be responder or trainee — supervisor/chief are granted by an existing supervisor, never self-selected");
      }
      // Never let a joiner grant themselves a privileged role — only
      // "member" or "apprentice" are self-selectable on join. Promotion to
      // officer/leader (EMS "supervisor"/"chief") requires an existing
      // supervisor+ to call agency-set-role.
      const requested = (params.role === "apprentice" || params.role === "trainee") ? "apprentice" : "member";
      // FIX-emergency-services-014: a private ("closed") agency is not
      // joinable by ID — its chief opens the listing first.
      const orgForJoin = getOrganization(ctx?.db, orgId);
      if (orgForJoin && orgForJoin.recruitCriteria === "closed"
        && !getOrgMembers(ctx?.db, orgId).some((m) => m.userId === userId)) {
        return { ok: false, error: "agency_not_open" };
      }
      const res = joinOrganization(ctx?.db, orgId, userId, requested);
      if (!res.ok) return res;
      return { ok: true, result: { role: res.role, emsRole: EMS_ROLE_BY_ORG_ROLE[res.role] || "trainee" } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-leave", (ctx, _a, params = {}) => {
    try {
      const userId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      return leaveOrganization(ctx?.db, orgId, userId);
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // FIX-emergency-services-002: the agency chief (org leader) could neither
  // leave (leader_cannot_leave) nor delete their own agency — no control and
  // no macro existed. agency-delete is leader-only (deleteOrganization
  // enforces it) and dissolves the org + its memberships.
  registerLensAction("emergency-services", "agency-delete", (ctx, _a, params = {}) => {
    try {
      const userId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      const s = getEmsState();
      if (s) {
        const activeShare = canonicalShares(s).find((r) => r.status === "active"
          && (r.sourceOrgId === orgId || r.targetOrgId === orgId));
        // Committed mutual units outstanding in either direction,
        // including a recalled share whose unit never stood down.
        let committed = null;
        for (const [key, units] of s.units.entries()) {
          if (!Array.isArray(units)) continue;
          for (const u of units) {
            if (!u?.mutualAidShareId || !ACTIVE_UNIT_STATUSES.includes(u.status)) continue;
            const share = shareById(s, u.mutualAidShareId);
            if (key === `org:${orgId}` || share?.sourceOrgId === orgId || share?.targetOrgId === orgId) committed = u;
          }
        }
        if (activeShare || committed) {
          return emErr("agency has an active mutual-aid share or a committed mutual-aid unit outstanding — recall the share and stand committed units down before deleting the agency");
        }
        // An own actively-dispatched unit is live work on this
        // agency's board; deleting the agency would orphan it.
        const ownActive = scopeView(s, `org:${orgId}`).units
          .find((u) => ACTIVE_UNIT_STATUSES.includes(u.status) && !u.mutualAidShareId);
        if (ownActive) {
          return emErr(`unit ${ownActive.name} is still actively dispatched on this agency's board — stand it down before deleting the agency`);
        }
      }
      return deleteOrganization(ctx?.db, orgId, userId);
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-members", (ctx, _a, params = {}) => {
    try {
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      const scope = emScope(ctx, { orgId }, null);
      if (!scope.ok) return scope;
      const org = getOrganization(ctx?.db, orgId);
      const members = getOrgMembers(ctx?.db, orgId).map((m) => ({ ...m, emsRole: EMS_ROLE_BY_ORG_ROLE[m.role] || "trainee" }));
      return { ok: true, result: { organization: org, members, myRole: scope.tier, myOrgRole: scope.orgRole } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-set-role", (ctx, _a, params = {}) => {
    try {
      const actorId = emActor(ctx);
      if (!strOk(params.orgId, 100) || !strOk(params.targetUserId, 200)) return { ok: false, error: "orgId_and_targetUserId_required" };
      const orgId = params.orgId.trim();
      const targetUserId = params.targetUserId.trim();
      if (!["supervisor", "responder", "trainee", "officer", "member", "apprentice"].includes(params.role)) {
        return emErr("role must be supervisor, responder or trainee — a second chief cannot be minted by role change");
      }
      // Accept either a native org role (leader/officer/member/apprentice)
      // or an EMS-facing role name (chief/supervisor/responder/trainee);
      // EMS_ROLE_TO_ORG_ROLE resolves the latter. setMemberRole() itself
      // enforces "only leader/officer may change roles" — not duplicated here.
      const requested = params.role;
      const newRole = EMS_ROLE_TO_ORG_ROLE[requested] || requested;
      // Last-chief guard: demoting the sole leader (including self-
      // demotion) would leave the agency with no chief/supervisor
      // path back — delete/visibility/consent all gate above trainee.
      const members = getOrgMembers(ctx?.db, orgId);
      const target = members.find((m) => m.userId === targetUserId);
      if (target?.role === "leader" && newRole !== "leader"
        && members.filter((m) => m.role === "leader").length <= 1) {
        return emErr("the agency's only chief cannot be demoted — that would leave the agency with no chief; hand over leadership or delete the agency instead");
      }
      const res = setMemberRole(ctx?.db, orgId, targetUserId, newRole, actorId);
      if (!res.ok) return res;
      return { ok: true, result: { role: res.role, emsRole: EMS_ROLE_BY_ORG_ROLE[res.role] || "trainee" } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-mine", (ctx, _a, _params = {}) => {
    try {
      const userId = emActor(ctx);
      // NOT filtered to type:"department" — mirrors command-center's
      // teamListMine: any org the caller already belongs to (firm, crew,
      // guild, ...) doubles as their dispatch agency the moment they start
      // passing its orgId into these macros.
      const orgs = getOrgsForUser(ctx?.db, userId)
        .map((m) => {
          const org = getOrganization(ctx?.db, m.orgId);
          return org ? { ...org, myRole: m.role, myEmsRole: EMS_ROLE_BY_ORG_ROLE[m.role] || "trainee" } : null;
        })
        .filter(Boolean);
      return { ok: true, result: { organizations: orgs } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-list", (ctx, _a, params = {}) => {
    try {
      if (params.limit !== undefined && !intOk(params.limit, 1, 100)) return emErr("limit must be an integer 1-100");
      if (params.districtId !== undefined && params.districtId !== null && !strOk(params.districtId, 100)) return emErr("districtId must be text");
      const memberOf = new Set(getOrgsForUser(ctx?.db, emActor(ctx)).map((m) => m.orgId));
      const orgs = listOrganizations(ctx?.db, {
        type: EMS_ORG_TYPE,
        districtId: params.districtId ? params.districtId.trim() : undefined,
        limit: params.limit ?? 50,
        // FIX-emergency-services-014: private ("closed") agencies are
        // discovery-visible only to their own members.
      }).filter((o) => o.recruitCriteria !== "closed" || memberOf.has(o.id));
      return { ok: true, result: { organizations: orgs } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "agency-set-visibility", (ctx, _a, params = {}) => {
    try {
      const actorId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      const criteria = params.visibility === "open" ? "open" : params.visibility === "private" ? "closed" : null;
      if (!criteria) return { ok: false, error: "visibility_required" };
      const res = setOrganizationRecruitCriteria(ctx?.db, orgId, criteria, actorId);
      if (!res.ok) return res;
      return { ok: true, result: { organization: getOrganization(ctx?.db, orgId), recruitCriteria: criteria } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // ─── Mutual aid — real cross-org incident sharing between agencies ───
  //
  // A "shared incident" is a real record: it references a REAL incident
  // that genuinely exists on the SOURCE agency's own org-scoped incident
  // board, and a REAL target agency (an org that genuinely exists AND has
  // opted in to receiving mutual aid). Sharing to a nonexistent agency, a
  // source the caller isn't really a member of, or a target that hasn't
  // consented is an honest `{ok:false, error:...}` failure — never a
  // silent success against a made-up id. Committing a unit consumes a REAL
  // unit from the target agency's own roster and runs it through the SAME
  // available→dispatched transition dispatch-unit uses — it is not a
  // fabricated pledge with no substrate behind it.
  //
  // GATED (documented, never faked): this primitive is the real in-Concord
  // close for cross-org incident visibility + unit commitment. It does NOT
  // send a real SMS page, radio call, or 911-console message — those are
  // genuinely external systems (a paging provider, RF hardware, CAD
  // integration) this codebase has no credentials/hardware for. The only
  // "notification" that happens is a realtime broadcast to `org:${orgId}`
  // rooms, i.e. teammates already looking at the lens see it live.

  registerLensAction("emergency-services", "agency-mutual-aid-consent", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      if (!getOrganization(ctx?.db, orgId)) return { ok: false, error: "org_not_found" };
      const membership = getOrgMembers(ctx?.db, orgId).find((m) => m.userId === userId);
      if (!membership) return { ok: false, error: "not_a_member" };
      const tier = EMS_ROLE_BY_ORG_ROLE[membership.role] || "trainee";
      if (tier !== "chief" && tier !== "supervisor") return { ok: false, error: "insufficient_role" };
      if (typeof params.enabled !== "boolean") return emErr("enabled must be true or false — consent is never assumed from a truthy value");
      const enabled = params.enabled;
      if (enabled) s.mutualAidConsent.add(orgId); else s.mutualAidConsent.delete(orgId);
      saveEms();
      return { ok: true, result: { orgId, mutualAidEnabled: enabled } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  const MAX_MUTUAL_AID = 5000; // backstop cap on the global share log

  registerLensAction("emergency-services", "mutual-aid-share", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = emActor(ctx);
      if (!strOk(params.sourceOrgId, 100) || !strOk(params.targetOrgId, 100) || !strOk(params.incidentId, 100)) return { ok: false, error: "sourceOrgId_targetOrgId_incidentId_required" };
      if (params.note !== undefined && !strOk(params.note, 300, true)) return emErr("note must be text up to 300 characters");
      const sourceOrgId = params.sourceOrgId.trim();
      const targetOrgId = params.targetOrgId.trim();
      const incidentId = params.incidentId.trim();
      if (sourceOrgId === targetOrgId) return { ok: false, error: "cannot_share_with_own_agency" };
      const sourceOrg = getOrganization(ctx?.db, sourceOrgId);
      if (!sourceOrg) return { ok: false, error: "source_agency_not_found" };
      const membership = getOrgMembers(ctx?.db, sourceOrgId).find((m) => m.userId === userId);
      if (!membership) return { ok: false, error: "not_a_member" };
      const tier = EMS_ROLE_BY_ORG_ROLE[membership.role] || "trainee";
      if (!EMS_WRITE_TIERS.includes(tier)) return { ok: false, error: "insufficient_role" };
      const targetOrg = getOrganization(ctx?.db, targetOrgId);
      if (!targetOrg) return { ok: false, error: "target_agency_not_found" };
      if (!s.mutualAidConsent.has(targetOrgId)) return { ok: false, error: "target_agency_not_accepting_mutual_aid" };
      // The incident must be a REAL record on the source agency's own
      // org-scoped incident board — never a client-supplied fiction.
      const incident = emIncidents(s, `org:${sourceOrgId}`).find((i) => i.id === incidentId);
      if (!incident) return { ok: false, error: "incident_not_found_in_source_agency" };
      if (incident.status === "resolved" || incident.status === "cancelled") return emErr(`incident is ${incident.status} — a closed record cannot be shared for mutual aid`);
      // Duplicate identity is (source, target, incident): another
      // agency sharing its own same-id incident to the same target
      // is a different share, never already_shared.
      const dup = canonicalShares(s).find((r) => r.sourceOrgId === sourceOrgId
        && r.incidentId === incidentId && r.targetOrgId === targetOrgId && r.status === "active");
      if (dup) return { ok: false, error: "already_shared", result: { share: dup } };
      const share = {
        id: emId("ma"), incidentId,
        sourceOrgId, sourceOrgName: sourceOrg.name,
        targetOrgId, targetOrgName: targetOrg.name,
        sharedBy: userId, note: (params.note ?? "").trim(),
        status: "active",
        sharedAt: new Date().toISOString(),
        recalledAt: null,
        committedUnits: [],
      };
      s.mutualAid.push(share);
      if (s.mutualAid.length > MAX_MUTUAL_AID) s.mutualAid.splice(0, s.mutualAid.length - MAX_MUTUAL_AID);
      emPushEvent(s, `org:${sourceOrgId}`, incident.id, "mutual_aid_shared", `Shared with ${targetOrg.name}`);
      saveEms();
      emitOrgRealtime("mutual-aid:shared", { share }, sourceOrgId);
      emitOrgRealtime("mutual-aid:shared", { share }, targetOrgId);
      return { ok: true, result: { share } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "mutual-aid-list", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = emActor(ctx);
      if (!strOk(params.orgId, 100)) return { ok: false, error: "orgId_required" };
      const orgId = params.orgId.trim();
      if (!getOrganization(ctx?.db, orgId)) return { ok: false, error: "org_not_found" };
      const membership = getOrgMembers(ctx?.db, orgId).find((m) => m.userId === userId);
      if (!membership) return { ok: false, error: "not_a_member" };
      // Resolve a LIVE snapshot of each referenced incident from the
      // source agency's own board (status may have moved since sharing) —
      // never a stale copy frozen at share time.
      const enrich = (r) => {
        const view = scopeView(s, `org:${r.sourceOrgId}`);
        const raw = view.incidents.find((i) => i.id === r.incidentId) || null;
        return { ...r, incident: raw ? { ...raw, status: view.effStatus(raw), assignedUnitId: view.effAssignedId(raw), assignedUnitIds: view.coverageOf(raw.id).map((u) => u.id), assignedUnits: view.coverageOf(raw.id), calendarEventId: undefined, calendarFollowUpAt: undefined } : null };
      };
      // One canonical share record per id (same resolution as
      // scopeView): a duplicated share never lists or covers twice.
      const uniqueShares = canonicalShares(s);
      const sharedByUs = uniqueShares.filter((r) => r.sourceOrgId === orgId).map(enrich);
      const sharedWithUs = uniqueShares.filter((r) => r.targetOrgId === orgId).map(enrich);
      return {
        ok: true,
        result: { sharedByUs, sharedWithUs, mutualAidEnabled: s.mutualAidConsent.has(orgId) },
      };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "mutual-aid-commit-unit", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = emActor(ctx);
      if (!strOk(params.shareId, 100) || !strOk(params.unitId, 100)) return { ok: false, error: "shareId_and_unitId_required" };
      const shareId = params.shareId.trim();
      const unitId = params.unitId.trim();
      const share = shareById(s, shareId);
      if (!share) return { ok: false, error: "share_not_found" };
      if (share.status !== "active") return { ok: false, error: `share_is_${share.status}` };
      // Consent is the target agency's standing word: revoking it
      // blocks new shares AND new unit commitments under existing
      // shares. Coverage already committed stands until the unit is
      // stood down or the share is recalled — it is not cut silently.
      if (!s.mutualAidConsent.has(share.targetOrgId)) return { ok: false, error: "target_agency_not_accepting_mutual_aid" };
      // Caller must be a REAL member of the TARGET agency (the one being
      // asked for aid) — not the source, and not an outsider.
      const membership = getOrgMembers(ctx?.db, share.targetOrgId).find((m) => m.userId === userId);
      if (!membership) return { ok: false, error: "not_a_member" };
      const tier = EMS_ROLE_BY_ORG_ROLE[membership.role] || "trainee";
      if (!EMS_WRITE_TIERS.includes(tier)) return { ok: false, error: "insufficient_role" };
      // The committed unit must be a REAL unit on the target agency's own
      // roster and genuinely available — this is a real dispatch (same
      // available→dispatched transition dispatch-unit uses), not a
      // pledge on paper.
      const sourceIncident = emIncidents(s, `org:${share.sourceOrgId}`).find((i) => i.id === share.incidentId);
      if (!sourceIncident) return emErr("shared incident record no longer exists — nothing was committed");
      if (sourceIncident.status === "resolved" || sourceIncident.status === "cancelled") return emErr(`shared incident is ${sourceIncident.status} — nothing was committed to a closed record`);
      const targetUnits = emUnits(s, `org:${share.targetOrgId}`);
      const unit = targetUnits.find((u) => u.id === unitId);
      if (!unit) return { ok: false, error: "unit_not_found_in_target_agency" };
      if (unit.status !== "available") return { ok: false, error: `unit_is_${unit.status}_not_available` };
      unit.status = "dispatched";
      unit.assignedIncidentId = share.incidentId;
      unit.mutualAidShareId = share.id;
      if (sourceIncident.status === "open") sourceIncident.status = "dispatched";
      const ownCoverage = scopeView(s, `org:${share.sourceOrgId}`).ownByIncident.get(share.incidentId) || [];
      if (ownCoverage.length === 0) sourceIncident.assignedUnitId = unit.id;
      const wantedKinds = INCIDENT_UNIT_KINDS[sourceIncident.kind] || [];
      const kindMatch = wantedKinds.length === 0 || wantedKinds.includes(unit.kind);
      const commitment = {
        unitId: unit.id, unitName: unit.name, unitKind: unit.kind,
        unitOrgId: share.targetOrgId, committedBy: userId,
        committedAt: new Date().toISOString(),
      };
      share.committedUnits.push(commitment);
      // Provenance lands on the source incident's timeline only:
      // keying it by bare incidentId into the target scope would
      // board it on a same-id incident of the target's own.
      emPushEvent(s, `org:${share.sourceOrgId}`, share.incidentId, "mutual_aid_unit_committed", `${unit.name} (${share.targetOrgName}) committed${kindMatch ? "" : " — different kind than this incident usually wants, operator's recorded call"}`);
      saveEms();
      emitOrgRealtime("mutual-aid:unit-committed", { share, commitment }, share.sourceOrgId);
      emitOrgRealtime("mutual-aid:unit-committed", { share, commitment }, share.targetOrgId);
      return { ok: true, result: { share, commitment, unit, kindMatch, ...(kindMatch ? {} : { note: `${unit.name} is a different kind than a ${sourceIncident.kind} incident usually wants (${wantedKinds.join(", ")}) — recorded as the operator's call.` }) } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  registerLensAction("emergency-services", "mutual-aid-recall", (ctx, _a, params = {}) => {
    try {
      const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = emActor(ctx);
      if (!strOk(params.shareId, 100)) return { ok: false, error: "shareId_required" };
      const shareId = params.shareId.trim();
      const share = shareById(s, shareId);
      if (!share) return { ok: false, error: "share_not_found" };
      // Only the SOURCE agency (the one that shared it) can recall.
      const membership = getOrgMembers(ctx?.db, share.sourceOrgId).find((m) => m.userId === userId);
      if (!membership) return { ok: false, error: "not_a_member" };
      const tier = EMS_ROLE_BY_ORG_ROLE[membership.role] || "trainee";
      if (!EMS_WRITE_TIERS.includes(tier)) return { ok: false, error: "insufficient_role" };
      if (share.status !== "active") {
        // Recall against a recalled canonical record still settles
        // every record carrying the id before refusing, so the
        // source agency can arm down an active duplicate before
        // the committed unit stands down.
        settleShareId(s, share.id);
        saveEms();
        return { ok: false, error: `share_is_already_${share.status}` };
      }
      const committedActive = emList(s.units, `org:${share.targetOrgId}`)
        .find((u) => u?.mutualAidShareId === share.id && ACTIVE_UNIT_STATUSES.includes(u.status));
      if (committedActive) {
        return emErr(`unit ${committedActive.name} is still committed under this share — confirm it clear or stand it down before recalling the share`);
      }
      // Recall settles every record carrying the id, so canonical
      // resolution can never flip back to an active duplicate.
      settleShareId(s, share.id);
      saveEms();
      emitOrgRealtime("mutual-aid:recalled", { share }, share.sourceOrgId);
      emitOrgRealtime("mutual-aid:recalled", { share }, share.targetOrgId);
      return { ok: true, result: { share } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });

  // feed — ingest real significant earthquakes (last day) from the USGS
  // earthquake feed as visible DTUs. Free public API, no key.
  registerLensAction("emergency-services", "feed", async (ctx, _a, params = {}) => {
    // Ingesting public DTUs is a write: anonymous callers read
    // (quakes-list), they do not ingest.
    const anonRefusal = refuseAnonWrite(ctx);
    if (anonRefusal) return anonRefusal;
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    if (params.limit !== undefined && !intOk(params.limit, 1, 20)) return emErr("limit must be an integer 1-20");
    const limit = params.limit ?? 15;
    try {
      const r = await fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson", { signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { ok: false, error: `usgs ${r.status}` };
      const data = await r.json();
      const features = Array.isArray(data?.features) ? data.features : [];
      // Filter before limiting: the whole feed is scanned and
      // sanitised first, so invalid head rows never consume the
      // limit and hide valid rows behind them. Counts state what
      // was scanned.
      let skipped = 0, skippedInvalid = 0;
      const candidates = [];
      const claimedInFeed = new Set();
      for (const q of features) {
        const p = isObj(q?.properties) ? q.properties : {};
        // Source rows that cannot be stated honestly are skipped and
        // counted — never ingested as "Mnull — unknown location".
        // Past-day feed window: epoch-negative, stale, or future
        // rows are not ingested as current seismic events.
        if (!strOk(q?.id, 100) || !numOk(p.mag, -2, 10) || !strOk(p.place, 300)
          || typeof p.time !== "number" || !Number.isFinite(p.time)
          || p.time < Date.now() - 7 * 86400000 || p.time > Date.now() + 5 * 60000
          || ![0, 1, true, false].includes(p.tsunami)) { skippedInvalid++; continue; }
        // Quake identity is the trimmed source id: a whitespace
        // variant of an id already claimed is the same quake.
        const quakeId = q.id.trim();
        const id = `quake_${quakeId}`;
        if (s.feedSeen.has(id) || claimedInFeed.has(id)) { skipped++; continue; }
        claimedInFeed.add(id);
        candidates.push({ q, p, quakeId, id });
      }
      let ingested = 0, failed = 0; const dtuIds = [];
      const notIngested = Math.max(0, candidates.length - limit);
      for (const { p, quakeId, id } of candidates.slice(0, limit)) {
        // Claim before await: a concurrent feed call sees the claim
        // and skips instead of double-ingesting the same quake.
        if (s.feedSeen.has(id)) { skipped++; continue; }
        s.feedSeen.add(id);
        const title = `Seismic event: M${p.mag} — ${p.place}`;
        let res = null;
        try { res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nMagnitude: ${p.mag}\nLocation: ${p.place}\nTime: ${new Date(p.time).toISOString()}\nTsunami flag: ${p.tsunami ? "YES" : "no"}\nSource: USGS Earthquake Hazards Program`,
          tags: ["emergency-services", "feed", "earthquake", "usgs"],
          source: "usgs-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { quakeId, magnitude: p.mag, place: p.place, time: p.time, tsunami: p.tsunami },
        }); } catch (_e) { res = null; }
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); }
        else { failed++; s.feedSeen.delete(id); }
      }
      saveEms();
      return { ok: true, result: { ingested, skipped, skippedInvalid, failed, scannedRows: features.length, validRows: candidates.length, notIngested, source: "usgs-earthquakes", dtuIds, note: [skippedInvalid ? `${skippedInvalid} of ${features.length} scanned source row(s) could not be stated honestly (missing magnitude/place/time) and were not ingested.` : null, notIngested ? `${notIngested} valid row(s) were beyond the limit of ${limit} and were not ingested this call.` : null].filter(Boolean).join(" ") || undefined } };
    } catch (e) {
      return { ok: false, error: `usgs unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Dispatch Board aggregate / export / import / calendar / quakes ──
  // One counting rule everywhere: open incidents split High (P1–P2) +
  // Medium (P3) + Low (P4–P5) = open total; unit status counts sum to
  // the roster total; kind counts sum to the same total. Positions are
  // operator-entered records — a unit marker moves only when its
  // position record is updated, never on a status guess. This board
  // is a planning/coordination record, not an official emergency
  // service: no page, radio call, or 911-console message is sent.
  const DB_PRIORITY_BAND = (p) => (p <= 2 ? "High" : p === 3 ? "Medium" : "Low");
  const DB_STATUS_WORDS = {
    open: "Open — awaiting a unit", dispatched: "Unit dispatched (record confirmed)",
    on_scene: "Unit on scene (record confirmed)", resolved: "Resolved", cancelled: "Cancelled",
    available: "Available", en_route: "En route (record confirmed)",
    transporting: "Transporting (record confirmed)", clear: "Clear",
    out_of_service: "Out of service",
  };
  function dbBoard(s, scope) {
    // One coherent projection (scopeView): effective assignment
    // incl. mutual-aid coverage, incoherent records excluded+counted.
    const view = scopeView(s, scope.key);
    const incidents = view.incidents;
    const units = view.units;
    const invalidRecords = view.invalidRecords;
    const effAssigned = (i) => view.effAssignedId(i);
    const now = Date.now();
    const openIncidents = incidents.filter((i) => i.status !== "resolved" && i.status !== "cancelled");
    const bands = { High: 0, Medium: 0, Low: 0 };
    for (const i of openIncidents) bands[DB_PRIORITY_BAND(i.priority)]++;
    const unitByStatus = {};
    const unitByKind = {};
    for (const u of units) {
      unitByStatus[u.status] = (unitByStatus[u.status] || 0) + 1;
      unitByKind[u.kind] = (unitByKind[u.kind] || 0) + 1;
    }
    const queue = openIncidents.map((i) => {
      const ageMinutes = Math.max(0, Math.round((now - new Date(i.createdAt).getTime()) / 60000));
      const assignedUnitId = effAssigned(i);
          const score2 = (6 - i.priority) * 20 + Math.min(40, ageMinutes) + (assignedUnitId ? 0 : 25);
          return {
        id: i.id, summary: i.summary, kind: i.kind, priority: i.priority,
        priorityLabel: PRIORITY_LABEL[i.priority], band: DB_PRIORITY_BAND(i.priority),
        status: view.effStatus(i), statusWords: DB_STATUS_WORDS[view.effStatus(i)] || view.effStatus(i),
            assignedUnitId, assignedUnitIds: view.coverageOf(i.id).map((u) => u.id),
            assignedUnits: view.coverageOf(i.id),
            ageMinutes, dispatchScore: score2,
        waitingUnassigned: !assignedUnitId,
        boardRuleBreach: i.priority <= 2 && !assignedUnitId && ageMinutes > 5,
          };
    }).sort((a, b) => b.dispatchScore - a.dispatchScore || a.priority - b.priority);
    const available = unitByStatus.available || 0;
    const readinessRaw = units.length > 0 ? (available / units.length) * 100 : null;
    const readinessPct = readinessRaw == null ? null : Math.round(readinessRaw);
    const wantedKinds = new Set();
    for (const i of openIncidents) for (const k of INCIDENT_UNIT_KINDS[i.kind] || []) wantedKinds.add(k);
    const kindGaps = UNIT_KINDS.filter((k) => wantedKinds.has(k) && !units.some((u) => u.kind === k && u.status === "available"));
    const positionedIncidents = openIncidents.filter((i) => emHasGeo(i));
    const positionedUnits = units.filter((u) => emHasGeo(u));
    const events = view.events.slice().sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return {
      scope: scope.scope, orgId: scope.orgId, tier: scope.tier,
      basis: "Counts are this board's incident/unit records in the selected scope (personal, or one agency you belong to). Open incidents split High (P1–P2) + Medium (P3) + Low (P4–P5) and sum to the open total; unit status and kind counts each sum to the roster total. Positions are operator-entered records with no live GPS; a unit marker moves only when its position record is updated. Distances are straight-line haversine from recorded coordinates; ETAs are estimates at an assumed 50 km/h, not road routes.",
      safety: "Planning and coordination board — not an official emergency service. In an emergency call 911. Dispatching here records an assignment in Concord; it sends no page, radio call, or 911-console message.",
      counts: {
        incidents: incidents.length,
        openIncidents: openIncidents.length,
        resolvedIncidents: incidents.filter((i) => i.status === "resolved").length,
        cancelledIncidents: incidents.filter((i) => i.status === "cancelled").length,
        bands,
        unassignedOpen: openIncidents.filter((i) => !effAssigned(i)).length,
        boardRuleBreaches: queue.filter((q) => q.boardRuleBreach).length,
        units: units.length,
        unitByStatus, unitByKind,
        availableUnits: available,
        positionedIncidents: positionedIncidents.length,
        unpositionedOpenIncidents: openIncidents.length - positionedIncidents.length,
        positionedUnits: positionedUnits.length,
        unpositionedUnits: units.length - positionedUnits.length,
        events: events.length,
      },
      incidents: incidents.slice().sort((a, b) => a.priority - b.priority || String(b.createdAt).localeCompare(String(a.createdAt)))
        .map((i) => ({ ...i, status: view.effStatus(i), assignedUnitId: effAssigned(i), assignedUnitIds: view.coverageOf(i.id).map((u) => u.id), assignedUnits: view.coverageOf(i.id), calendarEventId: undefined, calendarFollowUpAt: undefined, priorityLabel: PRIORITY_LABEL[i.priority], band: DB_PRIORITY_BAND(i.priority), statusWords: DB_STATUS_WORDS[view.effStatus(i)] || view.effStatus(i), hasPosition: emHasGeo(i), ageMinutes: Math.max(0, Math.round((now - new Date(i.createdAt).getTime()) / 60000)) })),
      units: units.map((u) => ({ ...u, assignedIncidentId: ACTIVE_UNIT_STATUSES.includes(u.status) ? u.assignedIncidentId : null, statusWords: DB_STATUS_WORDS[u.status] || u.status, allowedNext: UNIT_STATUS_FLOW[u.status] || [], hasPosition: emHasGeo(u) })),
      queue,
      queueRule: "Triage order is the board's dispatch score: (6 − priority) × 20 + waiting minutes capped at 40 + 25 if unassigned. It is a sorting aid, not a clinical or official priority determination. Board-rule breach = P1/P2 unassigned for over 5 minutes (this board's rule, not an official SLA).",
      readiness: {
        readinessPct,
        // Band from the UNROUNDED ratio: 119/200 = 59.5% displays
        // 60% but is not Ready under the printed ≥60% rule.
        statusWords: units.length === 0 ? "No roster — readiness cannot be derived"
          : readinessRaw >= 60 ? "Ready — at least 60% of the roster available"
          : readinessRaw >= 30 ? "Stretched — at least 30% but under 60% of the roster available"
          : readinessRaw > 0 ? "Stretched thin — under 30% available"
          : "No unit available",
        rule: "Readiness % = available units ÷ roster total, displayed rounded; the band derives from the unrounded ratio. Ready ≥60%, Stretched ≥30% and <60%, Stretched thin >0% and <30%, none available = no unit available. Derived from the roster only — crew, equipment, and station state are not recorded here.",
        kindCoverageGaps: kindGaps,
        gapRule: "A kind gap means a live incident wants that unit kind and no unit of that kind is available. Committed kinds with no live demand are not gaps.",
      },
      alerts: queue.filter((q) => q.priority <= 2 && q.waitingUnassigned)
        .map((q) => ({ incidentId: q.id, level: q.priority === 1 ? "critical" : "high", summary: q.summary, ageMinutes: q.ageMinutes, boardRuleBreach: q.boardRuleBreach })),
      recentEvents: events.slice(0, 40),
      invalidRecords,
      ...(invalidRecords.incidents + invalidRecords.units + invalidRecords.events > 0
        ? { invalidNote: `${invalidRecords.incidents} incident, ${invalidRecords.units} unit and ${invalidRecords.events} event record(s) in this scope failed validation and are excluded from every count above — they are not silently counted, pinned or ranked.` }
        : {}),
    };
  }

  registerLensAction("emergency-services", "dispatch-board", (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, null);
    if (!scope.ok) return scope;
    return { ok: true, result: dbBoard(s, scope) };
  });

  registerLensAction("emergency-services", "dispatch-export", (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, null);
    if (!scope.ok) return scope;
    const b = dbBoard(s, scope);
    const view = scopeView(s, scope.key);
    // Export carries effective, coherent records only, so an own
    // export always reimports clean: a forged pointer exports as
    // unassigned, mutual-aid coverage/commitment (provenance that
    // does not travel) exports as open/available with no foreign
    // pointer, and orphan/pre-creation/mutual events do not travel.
    const stripIncident = (i) => {
      const own = view.ownByIncident.get(i.id) || [];
      const status = closedStatus(i.status) ? i.status
        : own.length ? (own.some((u) => u.status === "on_scene" || u.status === "transporting") ? "on_scene" : "dispatched")
        : "open";
      return {
        id: i.id, summary: i.summary, kind: i.kind, priority: i.priority,
        location: i.location || "", lat: emHasGeo(i) ? i.lat : null, lng: emHasGeo(i) ? emLngOf(i) : null,
        status, assignedUnitId: own[0]?.id || null,
        createdAt: i.createdAt, closedAt: closedStatus(i.status) ? i.closedAt : null,
      };
    };
    const stripUnit = (u) => {
      const mutual = !!u.mutualAidShareId;
      return {
        id: u.id, name: u.name, kind: u.kind,
        status: mutual ? "available" : u.status, station: u.station || "",
        ...(emHasGeo(u) ? { lat: u.lat, lng: emLngOf(u) } : {}),
        assignedIncidentId: !mutual && ACTIVE_UNIT_STATUSES.includes(u.status) ? u.assignedIncidentId : null,
      };
    };
    return {
      ok: true,
      result: {
        export: {
          kind: "concord-public-safety-dispatch-board",
          version: 1,
          exportedAt: new Date().toISOString(),
          scope: scope.scope,
          provenance: "Exported from Public Safety — The Dispatch Board. Valid incident/unit/event records in the selected scope only; invalid records are excluded and counted, calendar/mutual-aid provenance is not carried. Positions are operator-entered records, not live GPS. Importing back dedupes by record id and never overwrites. This export is a coordination record, not an official incident report.",
          records: {
            incidents: view.incidents.map(stripIncident),
            units: view.units.map(stripUnit),
            events: view.events
              .filter((e) => e.kind !== "mutual_aid_shared" && e.kind !== "mutual_aid_unit_committed")
              .map((e) => ({ id: e.id, incidentId: e.incidentId, kind: e.kind, detail: e.detail, at: e.at })),
          },
          counts: b.counts,
          invalidRecords: b.invalidRecords,
        },
      },
    };
  });

  registerLensAction("emergency-services", "dispatch-import", (ctx, _a, params = {}) => {
    // Import projection: every record re-validated against the same
    // predicates the board uses, cross-references must resolve to
    // real records (existing or same-file), assignment must be
    // reciprocal, and unearned provenance (calendar event ids,
    // mutual-aid share ids, org scope) is stripped, never imported.
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, EMS_WRITE_TIERS);
    if (!scope.ok) return scope;
    const payload = isObj(params.export) ? params.export : params;
    if (payload.kind !== "concord-public-safety-dispatch-board" || !isObj(payload.records)) {
      return { ok: false, error: "not a Dispatch Board export (kind concord-public-safety-dispatch-board with records required)" };
    }
    if (payload.version !== undefined && payload.version !== 1) return emErr("unsupported Dispatch Board export version — only version 1 imports");
    for (const key of ["incidents", "units", "events"]) {
      if (payload.records[key] !== undefined && !Array.isArray(payload.records[key])) return emErr(`records.${key} must be a list`);
      if ((payload.records[key] || []).length > 2000) return emErr(`records.${key} is capped at 2000 per import`);
    }
    const added = { incidents: 0, units: 0, events: 0 };
    const skipped = { incidents: 0, units: 0, events: 0 };
    const invalid = { incidents: 0, units: 0, events: 0 };
    const existingView = scopeView(s, scope.key);
    const existingIncidents = existingView.incidents;
    const existingUnits = existingView.units;
    // Dedupe is against COHERENT existing records only: an invalid
    // poison record carrying an id does not claim that identity
    // against a valid import (the poison stays excluded+counted).
    const existingIncidentIds = new Set(existingIncidents.map((r) => r.id));
    const existingUnitIds = new Set(existingUnits.map((r) => r.id));
    const existingEventIds = new Set(existingView.events.map((r) => r.id));
    // Reciprocity pool: coherence-excluded existing records join
    // the pool (first basic record per id the view did not claim)
    // so an import that completes the pair — dispatched incident
    // whose pointer unit was incoherent-only, dispatched unit
    // whose incident was missing — is judged with its partner and
    // boards covered, instead of the partner's exclusion refusing
    // the import. Dedupe above stays view-only: poison still does
    // not claim an identity against a valid imported twin, and a
    // selected candidate overwrites the pool record in the maps.
    const poolExtras = (raw, valid, claimedIds) => {
      const seen = new Set(claimedIds);
      return raw.filter((r) => valid(r) && !seen.has(r.id) && seen.add(r.id));
    };
    const poolIncidents = [...existingIncidents,
      ...poolExtras(emList(s.incidents, scope.key), validIncidentRec, existingIncidentIds)];
    const poolUnits = [...existingUnits,
      ...poolExtras(emList(s.units, scope.key), validUnitRec, existingUnitIds)];

    const projectIncident = (r) => {
      if (!isObj(r)) return null;
      const coords = coordPair(r);
      if (!coords.ok) return null;
      const rec = {
        id: r.id, summary: typeof r.summary === "string" ? r.summary.trim() : r.summary,
        kind: r.kind, priority: r.priority, location: r.location ?? "",
        lat: coords.lat, lng: coords.lng, status: r.status,
        assignedUnitId: r.assignedUnitId ?? null,
        createdAt: r.createdAt, closedAt: r.closedAt ?? null, orgId: scope.orgId,
      };
      if (!validIncidentRec(rec)) return null;
      const closed = rec.status === "resolved" || rec.status === "cancelled";
      if (closed && !rec.closedAt) return null;
      if (!closed && rec.closedAt) return null;
      if (rec.closedAt && isoInstant(rec.closedAt).getTime() < isoInstant(rec.createdAt).getTime()) return null;
      return rec;
    };
    const projectUnit = (r) => {
      if (!isObj(r)) return null;
      const coords = coordPair(r);
      if (!coords.ok) return null;
      const rec = {
        id: r.id, name: typeof r.name === "string" ? r.name.trim() : r.name,
        kind: r.kind, status: r.status, station: r.station ?? "",
        assignedIncidentId: r.assignedIncidentId ?? null, orgId: scope.orgId,
      };
      if (coords.present) { rec.lat = coords.lat; rec.lng = coords.lng; }
      if (!validUnitRec(rec)) return null;
      // A unit cannot import as committed without its incident, nor
      // available while pointing at one.
      if (ACTIVE_UNIT_STATUSES.includes(rec.status) && !rec.assignedIncidentId) return null;
      if (!ACTIVE_UNIT_STATUSES.includes(rec.status) && rec.assignedIncidentId) return null;
      return rec;
    };

    // Identity is claimed only after coherence: duplicate-id
    // candidates pool per id, and the first candidate that passes
    // cross-reference/reciprocity coherence is the record that
    // imports — an incoherent first twin is counted invalid and
    // never blocks its valid twin. Later duplicates of an imported
    // id are skipped (deduped, never overwritten).
    const poolById = (cands) => {
      const pools = new Map();
      for (const rec of cands) {
        if (!pools.has(rec.id)) pools.set(rec.id, []);
        pools.get(rec.id).push(rec);
      }
      return pools;
    };
    const candIncidents = [];
    for (const r of payload.records.incidents || []) {
      if (isObj(r) && existingIncidentIds.has(r.id)) { skipped.incidents++; continue; }
      const rec = projectIncident(r);
      if (!rec) { invalid.incidents++; continue; }
      candIncidents.push(rec);
    }
    const candUnits = [];
    for (const r of payload.records.units || []) {
      if (isObj(r) && existingUnitIds.has(r.id)) { skipped.units++; continue; }
      const rec = projectUnit(r);
      if (!rec) { invalid.units++; continue; }
      candUnits.push(rec);
    }
    // Cross-reference + reciprocity BOTH directions, with status
    // coherence: a dispatched/on-scene incident must name a real
    // actively-committed unit pointing back at it; an active unit
    // must point at a live dispatched/on-scene incident whose own
    // pointer names an actively-committed unit on that incident
    // (multi-unit: the pointer names one of them). A unit pointing
    // at an incident whose pointer is null/forged is invalid — it
    // must not import as board coverage.
    const incidentPools = poolById(candIncidents);
    const unitPools = poolById(candUnits);
    const incidentPick = new Map([...incidentPools.keys()].map((id) => [id, 0]));
    const unitPick = new Map([...unitPools.keys()].map((id) => [id, 0]));
    const picked = (pools, picks) => [...pools.entries()]
      .filter(([id]) => picks.get(id) < pools.get(id).length)
      .map(([id, pool]) => pool[picks.get(id)]);
    // Repair loop: evaluate the picked records; a failing pick is
    // counted invalid and the next candidate carrying that id is
    // tried. When a dispatched incident fails only because its
    // pointer unit's picked twin does not reciprocate but a later
    // twin does, the unit pool advances instead — the coherent
    // pair imports. Every advance consumes a candidate, so the
    // loop is bounded by the candidate count.
    for (;;) {
      const selIncidents = picked(incidentPools, incidentPick);
      const selUnits = picked(unitPools, unitPick);
      const allIncidents = new Map([...poolIncidents, ...selIncidents].map((i) => [i.id, i]));
      const allUnits = new Map([...poolUnits, ...selUnits].map((u) => [u.id, u]));
      const pointerCommitted = (incident) => {
        if (!incident?.assignedUnitId) return false;
        const u = allUnits.get(incident.assignedUnitId);
        return !!u && !u.mutualAidShareId && u.assignedIncidentId === incident.id
          && ACTIVE_UNIT_STATUSES.includes(u.status);
      };
      const incidentOk = (i) => closedStatus(i.status) ? !i.assignedUnitId
        : (i.status === "dispatched" || i.status === "on_scene") ? pointerCommitted(i)
        : !i.assignedUnitId; // open: assignment would make it dispatched
      const okIncidentIds = new Set([...existingIncidentIds,
        ...poolIncidents.filter(incidentOk).map((i) => i.id),
        ...selIncidents.filter(incidentOk).map((i) => i.id)]);
      const unitOk = (u) => {
        if (!ACTIVE_UNIT_STATUSES.includes(u.status)) return true;
        const i = allIncidents.get(u.assignedIncidentId);
        // An existing view incident is already a coherent board
        // record (its pointer may name a stood-down unit); an
        // imported active unit pointing at it covers it. A
        // candidate/pool incident must reciprocate strictly.
        return !!i && okIncidentIds.has(i.id) && !closedStatus(i.status)
          && (i.status === "dispatched" || i.status === "on_scene")
          && (pointerCommitted(i) || existingIncidentIds.has(i.id));
      };
      let progressed = false;
      for (const i of selIncidents) {
        if (incidentOk(i)) continue;
        const pool = i.assignedUnitId ? unitPools.get(i.assignedUnitId) : null;
        const laterTwin = pool && pool.slice(unitPick.get(i.assignedUnitId) + 1)
          .some((u) => !u.mutualAidShareId && u.assignedIncidentId === i.id
            && ACTIVE_UNIT_STATUSES.includes(u.status));
        if (laterTwin) {
          const displaced = pool[unitPick.get(i.assignedUnitId)];
          if (unitOk(displaced)) skipped.units++; else invalid.units++;
          unitPick.set(i.assignedUnitId, unitPick.get(i.assignedUnitId) + 1);
        } else {
          invalid.incidents++;
          incidentPick.set(i.id, incidentPick.get(i.id) + 1);
        }
        progressed = true;
        break;
      }
      if (progressed) continue;
      for (const u of selUnits) {
        if (unitOk(u)) continue;
        invalid.units++;
        unitPick.set(u.id, unitPick.get(u.id) + 1);
        progressed = true;
        break;
      }
      if (!progressed) break;
    }
    const finalIncidents = picked(incidentPools, incidentPick);
    const finalUnits = picked(unitPools, unitPick);
    // Settlement at import: a landing imported unit lands ahead of
    // a coherence-excluded same-id record and claims its identity.
    // When the displaced record is the roster record reciprocating
    // a recalled canonical share (the stranded committed unit,
    // coherence-excluded precisely because its share is recalled),
    // that displacement removes the reciprocation evidence holding
    // the recalled record canonical — the same evidence removal as
    // stand-down — so every record carrying the share id settles
    // to recalled before the twin lands, and an active shadow/ghost
    // duplicate can never resurrect under another agency. Judged
    // on the pre-import roster and only for units that actually
    // land: a refused/invalid twin settles nothing, a twin in a
    // different agency displaces nothing here, canonical-active
    // shares never settle (the cure3 recommit path stays intact),
    // and poison reciprocating no recalled canonical share imports
    // exactly as before.
    if (scope.orgId && finalUnits.length) {
      const rosterPicks = rosterFirstCoherent(s, scope.key, true);
      const settledShareIds = new Set();
      for (const rec of finalUnits) {
        const displaced = rosterPicks.get(rec.id);
        if (!displaced || !ACTIVE_UNIT_STATUSES.includes(displaced.status)
          || !displaced.mutualAidShareId) continue;
        const share = shareById(s, displaced.mutualAidShareId);
        if (share?.status === "recalled" && share.targetOrgId === scope.orgId
          && share.incidentId === displaced.assignedIncidentId
          && share.committedUnits.some((c) => c.unitId === rec.id)) settledShareIds.add(share.id);
      }
      for (const id of settledShareIds) settleShareId(s, id);
    }
    for (const [id, pool] of incidentPools) skipped.incidents += Math.max(0, pool.length - incidentPick.get(id) - 1);
    for (const [id, pool] of unitPools) skipped.units += Math.max(0, pool.length - unitPick.get(id) - 1);
    // Imported records land ahead of coherence-excluded existing
    // records carrying the same id (a coherent existing record
    // would have deduped the candidate, so any same-id record
    // still present is poison): the board then claims the
    // identity for the imported record it reports added, never
    // for a poison twin riding the imported partner's coverage.
    const insertImported = (list, rec) => {
      const idx = list.findIndex((r) => isObj(r) && r.id === rec.id);
      if (idx >= 0) list.splice(idx, 0, rec); else list.push(rec);
    };
    for (const rec of finalIncidents) { insertImported(emList(s.incidents, scope.key), rec); added.incidents++; }
    for (const rec of finalUnits) { insertImported(emList(s.units, scope.key), rec); added.units++; }
    const incidentForEvent = new Map([...existingIncidents, ...finalIncidents].map((i) => [i.id, i]));
    const claimedEventIds = new Set(existingEventIds);
    for (const r of payload.records.events || []) {
      if (isObj(r) && claimedEventIds.has(r.id)) { skipped.events++; continue; }
      const rec = isObj(r) ? { id: r.id, incidentId: r.incidentId, kind: r.kind, detail: r.detail, at: r.at } : null;
      const incident = rec ? incidentForEvent.get(rec.incidentId) : null;
      // Event provenance/timing: mutual-aid events cannot import
      // (the share does not travel), events cannot predate their
      // incident, and cannot postdate its close (small allowance
      // for the closing event written just after closedAt). The id
      // is claimed only by a coherent event.
      const okEvent = !!rec && validEventRec(rec) && !!incident
        && rec.kind !== "mutual_aid_shared" && rec.kind !== "mutual_aid_unit_committed"
        && isoInstant(rec.at).getTime() >= isoInstant(incident.createdAt).getTime()
        && (!closedStatus(incident.status)
          || isoInstant(rec.at).getTime() <= isoInstant(incident.closedAt).getTime() + 5000);
      if (!okEvent) { invalid.events++; continue; }
      claimedEventIds.add(rec.id);
      emLog(s, scope.key).push(rec);
      added.events++;
    }
    saveEms();
    const totalAdded = added.incidents + added.units + added.events;
    const totalInvalid = invalid.incidents + invalid.units + invalid.events;
    return { ok: true, result: { added, skipped, invalid, totalAdded, note: totalAdded === 0 && totalInvalid === 0 ? "Nothing added — every record id was already present as a coherent record (deduped)." : `Imported ${totalAdded} record(s); coherent existing ids and duplicate ids were skipped, not overwritten${totalInvalid ? `; ${totalInvalid} invalid record(s) were refused and not imported` : ""}.` } };
  });

  const calendarInFlight = new Map();
  registerLensAction("emergency-services", "dispatch-calendar-incident", async (ctx, _a, params = {}) => {
    const s = getEmsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const scope = emScope(ctx, params, EMS_WRITE_TIERS);
    if (!scope.ok) return scope;
    if (!strOk(params.incidentId, 100)) return emErr("incidentId required");
    const incident = emIncidents(s, scope.key).find((i) => i.id === params.incidentId);
    if (!incident) return { ok: false, error: "incident not found" };
    if (!params.at) return { ok: false, error: "follow-up date/time required — no time is invented" };
    const start = isoInstant(params.at);
    if (!start) return { ok: false, error: "follow-up date/time must be a real ISO date-time with timezone" };
    if (start.getTime() <= Date.now()) return { ok: false, error: "follow-up date/time is in the past — choose a future time" };
    if (incident.calendarEventId && incident.calendarFollowUpAt === start.toISOString()) {
      return { ok: true, result: { deduped: true, eventId: incident.calendarEventId, note: "Already on Calendar at that time — second send created nothing." } };
    }
    // Claim-before-await: concurrent sends at the same time share one
    // Calendar create instead of racing two events into existence.
    const flightKey = `${scope.key}:${incident.id}:${start.toISOString()}`;
    if (calendarInFlight.has(flightKey)) {
      const shared = await calendarInFlight.get(flightKey);
      return shared.ok ? { ok: true, result: { ...shared.result, deduped: true, note: "Already on Calendar at that time — second send created nothing." } } : shared;
    }
    const work = (async () => {
     try {
      const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (typeof fn !== "function") return { ok: false, error: "Calendar is not available in this deployment — nothing was sent." };
      const view = scopeView(s, scope.key);
      const unit = view.coverageOf(incident.id)[0] || null;
      const res = await fn(ctx, { id: null, data: {}, meta: {} }, {
        title: `Incident follow-up: ${incident.summary}`,
        description: [
          `Follow-up for a Public Safety Dispatch Board record: ${incident.kind} · ${PRIORITY_LABEL[incident.priority]} · status ${DB_STATUS_WORDS[view.effStatus(incident)] || view.effStatus(incident)}.`,
          incident.location ? `Location as recorded: ${incident.location}.` : "No location text recorded.",
          unit ? `Assigned unit record: ${unit.name} (${unit.kind}, ${DB_STATUS_WORDS[unit.status] || unit.status}).` : "No unit assigned on the board record.",
          "Coordination record only — not an official emergency service. In an emergency call 911.",
        ].join(" "),
        start: start.toISOString(),
        end: new Date(start.getTime() + 30 * 60000).toISOString(),
        allDay: false,
      });
      const event = res?.result?.event || res?.event || null;
      if (!res?.ok || !event?.id) return { ok: false, error: "Calendar refused the event — nothing was sent." };
      incident.calendarEventId = event.id;
      incident.calendarFollowUpAt = start.toISOString();
      saveEms();
      return { ok: true, result: { deduped: false, eventId: event.id, eventTitle: event.title || null, note: "Incident follow-up is on Calendar at the time you chose. Sending the same time again dedupes." } };
     } catch (_e) {
      // A throwing Calendar create is contained as a plain refusal;
      // the underlying error (paths/secrets) never propagates.
      return { ok: false, error: "Calendar could not create the event — nothing was sent." };
     }
    })();
    calendarInFlight.set(flightKey, work);
    try { return await work; } finally { calendarInFlight.delete(flightKey); }
  });

  // quakes-list — read the USGS 2.5+ past-day feed as a list (the older
  // `feed` macro ingests DTUs; this one only reads, with source and
  // fetch time, so the Quakes room never shows stale data as current).
  registerLensAction("emergency-services", "quakes-list", async (_ctx, _a, params = {}) => {
    if (params.limit !== undefined && !intOk(params.limit, 1, 50)) return emErr("limit must be an integer 1-50");
    const limit = params.limit ?? 20;
    try {
      const r = await fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson", { signal: AbortSignal.timeout(15000) });
      if (!r || !r.ok) return { ok: false, error: "USGS feed unavailable" };
      const data = await r.json();
      const features = Array.isArray(data?.features) ? data.features : [];
      const epochIso = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= Date.now() + 5 * 60000)
        ? new Date(v).toISOString() : null;
      let invalidRows = 0;
      const quakes = [];
      const quakeSlotById = new Map(); // trimmed id -> {index, stated}
      const nowMs = Date.now();
      // Filter before limiting: scan and sanitise the whole feed
      // first, so stale/duplicate/garbage head rows never consume
      // the limit and hide current quakes behind a quiet list.
      for (const q of features) {
        if (!strOk(q?.id, 100)) { invalidRows++; continue; }
        const p = isObj(q.properties) ? q.properties : {};
        // Past-day window, stated honestly: a row whose event time
        // is missing, stale (outside the past day this feed names),
        // or in the future beyond clock allowance is not listed as
        // a past-day quake — it is excluded and counted. Identity
        // is the trimmed source id; a duplicate id lists once, and
        // the identity is claimed by the most fully stated row
        // (magnitude + place both honest): a garbage-field row
        // lists with null fields only when no stated twin carries
        // its id, never ahead of one; complementary partials
        // merge stated fields. Duplicates count invalid
        // either way; the listed slot keeps first-occurrence order.
        const quakeId = q.id.trim();
        if (typeof p.time !== "number" || !Number.isFinite(p.time)
          || p.time < nowMs - 86400000 || p.time > nowMs + 5 * 60000) { invalidRows++; continue; }
        const stated = (numOk(p.mag, -2, 10) ? 1 : 0) + (strOk(p.place, 300) ? 1 : 0);
        const slot = quakeSlotById.get(quakeId);
        if (slot) invalidRows++; // duplicate id counts invalid either way
        const coords = Array.isArray(q.geometry?.coordinates) ? q.geometry.coordinates : [];
        const quake = {
          id: quakeId,
          magnitude: numOk(p.mag, -2, 10) ? p.mag : null,
          place: strOk(p.place, 300) ? p.place : "location not named by source",
          time: epochIso(p.time),
          updated: epochIso(p.updated),
          // Garbage/missing tsunami value reads unknown (null),
          // never as a stated no-flag.
          tsunamiFlag: (p.tsunami === 1 || p.tsunami === true) ? true
            : (p.tsunami === 0 || p.tsunami === false) ? false : null,
          url: typeof p.url === "string" && p.url.startsWith("https://earthquake.usgs.gov/") ? p.url : null,
          lng: numOk(coords[0], -180, 180) ? coords[0] : null,
          lat: numOk(coords[1], -90, 90) ? coords[1] : null,
          depthKm: numOk(coords[2], -10, 700) ? coords[2] : null,
        };
        if (slot) {
          // Most fully stated row is primary; complementary
          // partials for the same event id (mag-only + place-only)
          // merge their stated fields instead of tie-keeping the
          // first and dropping the other's honest field. Fields
          // neither row stated stay null; a stated field is never
          // overwritten by a duplicate's conflicting value.
          const existing = quakes[slot.index];
          const primary = stated > slot.stated ? quake : existing;
          const secondary = primary === quake ? existing : quake;
          for (const f of ["magnitude", "updated", "tsunamiFlag", "url", "lng", "lat", "depthKm"]) {
            if (primary[f] === null && secondary[f] !== null) primary[f] = secondary[f];
          }
          if (primary.place === "location not named by source"
            && secondary.place !== "location not named by source") primary.place = secondary.place;
          quakes[slot.index] = primary;
          slot.stated = (primary.magnitude !== null ? 1 : 0)
            + (primary.place !== "location not named by source" ? 1 : 0);
        } else { quakeSlotById.set(quakeId, { index: quakes.length, stated }); quakes.push(quake); }
      }
      return {
        ok: true,
        result: {
          quakes: quakes.slice(0, limit),
          count: Math.min(quakes.length, limit),
          invalidRows,
          scannedRows: features.length,
          validRows: quakes.length,
          totalInFeed: features.length,
          feedGeneratedAt: epochIso(data?.metadata?.generated),
          fetchedAt: new Date().toISOString(),
          source: "USGS Earthquake Hazards Program (2.5+ magnitude, past day)",
          note: `Magnitude/place/time as reported by USGS; fields the source did not state honestly read as not recorded. All ${features.length} feed rows were scanned and sanitised before the limit of ${limit} was applied; rows outside the past-day window or repeating an event id are excluded and counted as invalid rows, never listed as past-day quakes. A quiet list means no 2.5+ events in this feed window — not that the ground is safe. Follow official local guidance.`,
        },
      };
    } catch (_e) {
      return { ok: false, error: "USGS feed unavailable" };
    }
  });

}
