// server/domains/crisis.js — Phase V crisis-ops surface for the
// crisis-response game-mode lens.
//
// Macros:
//   crisis.active_for_player  — list active crises in the player's current world
//   crisis.resolve            — mark a crisis resolved by player action
//
// Operational crisis-ops backlog (parity vs Dataminr / Everbridge):
//   crisis.map                — geospatial plot of active incidents (live USGS quakes + NWS alerts + in-game crises)
//   crisis.triage             — severity/priority ranking of active crises
//   crisis.playbook           — predefined response checklist per crisis type
//   crisis.playbook_step      — toggle a checklist step's completion (per-user)
//   crisis.assign             — assign a responder to a crisis with a command role
//   crisis.team               — list the responder roster for a crisis
//   crisis.unassign           — remove a responder from a crisis
//   crisis.log_event          — append a status-log entry to a crisis timeline
//   crisis.timeline           — chronological event record for a crisis
//   crisis.alerts             — push feed: new/escalated crises since a cursor
//   crisis.acknowledge_alert  — mark an alert acknowledged
//   crisis.resources          — list deployable resource inventory (per-user)
//   crisis.resource_upsert    — add/update a deployable resource
//   crisis.resource_deploy    — deploy a resource quantity against a crisis

import crypto from "node:crypto";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { nwsHeaders } from "../lib/keyless-atmosphere.js";
import { triggerCrisis, CRISIS_TYPES } from "../lib/world-crisis.js";
import { mirrorToGateways } from "../lib/gateway-fanout.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

// Fail-CLOSED numeric guard (parity with server/domains/literary.js):
// returns the first poisoned key (NaN/Infinity/1e308/negative/over-cap) or
// null. Callers reject with { ok:false, reason:"bad_numeric_field" } so the
// macro-assassin's V2 fuzz vector can never push a poisoned number through.
function badNumericField(input, keys) {
  for (const k of keys) {
    if (input[k] === undefined || input[k] === null) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e6) return k;
  }
  return null;
}

// Epoch-MILLISECONDS fields (poll cursors) live at ~1.7e12 — six orders of
// magnitude above the quantity cap above. Guarding a cursor with the
// quantity cap rejects every legitimate cursor (the alerts feed's cursor is
// Date.now()), so the poll fails closed on its own happy path forever.
// Same fail-closed spirit at the field's own scale: NaN / negative /
// Infinity / absurd magnitudes still reject.
function badEpochMsField(input, keys) {
  for (const k of keys) {
    if (input[k] === undefined || input[k] === null) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e14) return k;
  }
  return null;
}

const USGS_QUAKES =
  "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
// No `limit` parameter: api.weather.gov's alerts/active does not
// recognize one and answers 400 problem+json ("Query parameter
// \"limit\" is not recognized" — verified live 2026-12-01,
// key-sweep). With it, this source 400'd on every call and the
// map's per-source catch filed it as a bare "HTTP 400", so the
// crisis map's weather-alerts layer was silently dead. The
// consumer slices the default page itself (120 features).
const NWS_ALERTS = "https://api.weather.gov/alerts/active?status=actual";

// ---- per-user persistent stores (globalThis._concordSTATE) ----------
function stores() {
  if (!globalThis._concordSTATE) globalThis._concordSTATE = {};
  const S = globalThis._concordSTATE;
  if (!S.crisisPlaybookProgress) S.crisisPlaybookProgress = new Map(); // userId -> Map<crisisId, Set<stepId>>
  // assignedBy / by stay on the stored rows so unassign can check authority.
  // Responses project them to a display name + isMe and never return the raw id.
  if (!S.crisisTeams) S.crisisTeams = new Map(); // crisisId -> [{ id, responder, role, assignedBy, assignedAt }]
  if (!S.crisisTimelines) S.crisisTimelines = new Map(); // crisisId -> [{ id, kind, note, by, at, authority? }]
  if (!S.crisisAlertAcks) S.crisisAlertAcks = new Map(); // userId -> Set<alertId>
  if (!S.crisisResources) S.crisisResources = new Map(); // userId -> Map<resId, resource>
  return S;
}
function persist() {
  try {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort */ }
}

// ---- response playbooks (predefined per crisis type) ----------------
const PLAYBOOKS = {
  flood: {
    title: "Flood Response",
    steps: [
      "Confirm flood extent and water level trend",
      "Issue evacuation order for low-lying zones",
      "Deploy water pumps and sandbag teams",
      "Establish shelter and medical triage point",
      "Restore power and potable water",
      "Damage assessment and recovery handoff",
    ],
  },
  wildfire: {
    title: "Wildfire Response",
    steps: [
      "Map fire perimeter and wind vector",
      "Order evacuation of threatened districts",
      "Deploy suppression crews and air support",
      "Cut firebreaks ahead of the leading edge",
      "Stage medical and air-quality monitoring",
      "Confirm containment and reopen safe zones",
    ],
  },
  earthquake: {
    title: "Earthquake Response",
    steps: [
      "Trigger structural damage survey",
      "Search and rescue collapsed structures",
      "Shut off ruptured gas and water lines",
      "Establish triage and field hospital",
      "Assess aftershock risk and cordon unsafe areas",
      "Restore lifelines and begin reconstruction",
    ],
  },
  storm: {
    title: "Severe Storm Response",
    steps: [
      "Track storm path and issue warnings",
      "Pre-position emergency crews",
      "Secure shelters and open warming/cooling centers",
      "Clear debris from critical routes",
      "Restore downed power lines",
      "Stand down and brief recovery teams",
    ],
  },
  outbreak: {
    title: "Disease Outbreak Response",
    steps: [
      "Identify index cases and contact-trace",
      "Establish isolation and testing capacity",
      "Distribute protective equipment",
      "Issue public-health guidance",
      "Coordinate medical surge support",
      "Declare containment and lift restrictions",
    ],
  },
  default: {
    title: "Generic Incident Response",
    steps: [
      "Assess scope and confirm the incident",
      "Establish incident command",
      "Protect life safety — evacuate or shelter",
      "Deploy responders and resources",
      "Stabilize the situation",
      "Demobilize and document the response",
    ],
  },
};

function playbookFor(type = "") {
  const t = String(type).toLowerCase();
  for (const key of Object.keys(PLAYBOOKS)) {
    if (key !== "default" && t.includes(key)) return { key, ...PLAYBOOKS[key] };
  }
  return { key: "default", ...PLAYBOOKS.default };
}

const COMMAND_ROLES = [
  "incident_commander",
  "operations_chief",
  "logistics_chief",
  "planning_chief",
  "safety_officer",
  "responder",
];

// Mutating roster/log actions require a real world_crises row. The crisis-ops
// lens only ever passes ids from crisis.active_for_player (that table). An
// ad-hoc string is not a crisis. Reads stay open: an unknown id is an empty
// roster / empty log, which is how the command deck renders "nothing yet".
function requireExistingCrisis(db, crisisId) {
  if (!db || typeof db.prepare !== "function") return { ok: false, error: "no_db" };
  try {
    const row = db.prepare(`SELECT id FROM world_crises WHERE id = ?`).get(String(crisisId));
    if (!row) return { ok: false, error: "crisis_not_found" };
    return null;
  } catch (err) {
    return { ok: false, error: "query_failed", err: String(err?.message || err) };
  }
}

// Public label for an actor id. Same rule as classroomPublicTeacherName
// (INC-19c): lookupUserIdentity prefers display_name, then the @handle, and
// never invents a name from the raw id. A stored name that IS the id is not
// a public label. "system" is the synthetic timeline head, not a user.
function crisisPublicName(ident, userId) {
  const display = typeof ident?.displayName === "string" ? ident.displayName.trim() : "";
  const handle = typeof ident?.username === "string" ? ident.username.trim() : "";
  if (display && display !== userId) return display;
  if (handle && handle !== userId) return handle;
  return null;
}

function publicActorLabel(db, actorId, viewerId) {
  if (!actorId || actorId === "system") {
    return { name: actorId === "system" ? "system" : null, isMe: false };
  }
  const name = crisisPublicName(lookupUserIdentity(db, actorId), actorId);
  return { name, isMe: viewerId != null && actorId === viewerId };
}

// Roster removal. The roster is shared world state: any signed-in player
// may read it and may add to a real crisis. Removing a row is not shared.
// A caller may remove an entry when any one of these holds:
//   1. Assigner — entry.assignedBy is the caller (the account that created
//      this row).
//   2. Incident commander — the caller is assignedBy on the roster row
//      whose role is currently incident_commander. The command role is a
//      free-text responder label; the only account this model binds to
//      that slot is the user who appointed them, and that account holds
//      command over the whole roster.
//   3. Declarer — the caller is `by` on a timeline event this module marked
//      authority:"declarer". Only crisis.declare writes that flag. A client
//      log_event cannot set it. A crisis inserted straight into world_crises
//      has no declarer.
function mayUnassign(crisisId, entry, userId) {
  if (!userId || !entry) return false;
  if (entry.assignedBy && entry.assignedBy === userId) return true;
  const team = stores().crisisTeams.get(crisisId) || [];
  const ic = team.find((m) => m.role === "incident_commander");
  if (ic?.assignedBy && ic.assignedBy === userId) return true;
  const tl = stores().crisisTimelines.get(crisisId) || [];
  for (const ev of tl) {
    if (ev.authority === "declarer" && ev.by === userId) return true;
  }
  return false;
}

function projectMember(db, member, viewerId, crisisId) {
  const pub = publicActorLabel(db, member.assignedBy, viewerId);
  return {
    id: member.id,
    responder: member.responder,
    role: member.role,
    assignedAt: member.assignedAt,
    assignedByName: pub.name,
    assignedByIsMe: pub.isMe,
    canUnassign: mayUnassign(crisisId, member, viewerId),
  };
}

function projectEvent(db, event, viewerId) {
  const pub = publicActorLabel(db, event.by, viewerId);
  return {
    id: event.id,
    kind: event.kind,
    note: event.note,
    at: event.at,
    byName: pub.name,
    byIsMe: pub.isMe,
  };
}

// ---- severity / priority triage scoring -----------------------------
const TYPE_WEIGHT = {
  earthquake: 1.0, outbreak: 0.95, wildfire: 0.9, flood: 0.8,
  storm: 0.7, default: 0.55,
};
function typeWeight(type = "") {
  const t = String(type).toLowerCase();
  for (const k of Object.keys(TYPE_WEIGHT)) {
    if (k !== "default" && t.includes(k)) return TYPE_WEIGHT[k];
  }
  return TYPE_WEIGHT.default;
}
function triageScore(crisis, nowSec) {
  const started = Number(crisis.started_at) || nowSec;
  const ageHours = Math.max(0, (nowSec - started) / 3600);
  // Urgency decays slowly: fresh crises score high; >48h crises plateau.
  const urgency = Math.max(0.2, 1 - Math.min(1, ageHours / 48) * 0.6);
  const impact = typeWeight(crisis.type);
  const raw = impact * 0.6 + urgency * 0.4;
  const score = Math.round(raw * 100);
  let priority = "low";
  if (score >= 80) priority = "critical";
  else if (score >= 60) priority = "high";
  else if (score >= 40) priority = "moderate";
  return { score, priority, impact: Math.round(impact * 100), urgency: Math.round(urgency * 100), ageHours: Math.round(ageHours) };
}

// ---- the console's own filed reports, for the triage board ---------------
// Incident reports are lens artifacts (STATE.lensArtifacts, domain
// "crisis-ops", type "incident_report") — a different store from
// world_crises, so the board never saw them. One record set: the actor's
// own reports rank alongside world crises, scored on the same ladder
// shape (severity impact + age urgency), rows labelled source: "report".
const REPORT_IMPACT = { critical: 0.95, major: 0.75, minor: 0.5, info: 0.3 };
function reportTriageScore(severity, createdMs, nowSec) {
  const ageHours = Math.max(0, (nowSec * 1000 - createdMs) / 3600000);
  const urgency = Math.max(0.2, 1 - Math.min(1, ageHours / 48) * 0.6);
  const impact = REPORT_IMPACT[String(severity || "minor").toLowerCase()] ?? 0.5;
  const raw = impact * 0.6 + urgency * 0.4;
  const score = Math.round(raw * 100);
  let priority = "low";
  if (score >= 80) priority = "critical";
  else if (score >= 60) priority = "high";
  else if (score >= 40) priority = "moderate";
  return { score, priority, impact: Math.round(impact * 100), urgency: Math.round(urgency * 100), ageHours: Math.round(ageHours) };
}
function artifactMs(v) {
  if (v == null) return 0;
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n; // seconds or ms
  const p = Date.parse(String(v));
  return Number.isFinite(p) ? p : 0;
}
function readFiledReports(userId, nowSec) {
  if (!userId) return [];
  try {
    const store = globalThis._concordSTATE?.lensArtifacts;
    if (!store || typeof store.values !== "function") return [];
    const out = [];
    for (const art of store.values()) {
      if (!art || art.domain !== "crisis-ops" || art.type !== "incident_report") continue;
      if (art.ownerId !== userId) continue;
      const createdMs = artifactMs(art.createdAt ?? art.created_at) || nowSec * 1000;
      out.push({
        id: art.id,
        type: "Incident report",
        description: String(art.title || "Untitled report").slice(0, 200),
        location: art.data?.location || null,
        severity: String(art.data?.severity || art.meta?.status || "minor"),
        started_at: Math.floor(createdMs / 1000),
        source: "report",
        triage: reportTriageScore(art.data?.severity || art.meta?.status, createdMs, nowSec),
      });
      if (out.length >= 50) break;
    }
    return out;
  } catch { return []; }
}

function crisisExportRows(ctx) {
  const db = ctx?.db;
  const userId = ctx?.actor?.userId || ctx?.userId || null;
  if (!userId) return [];
  const S = stores();
  const rows = [];

  // Crises the caller declared: timeline events carry the server-stamped
  // authority:"declarer" flag with by === declarer (crisis.js:217-228).
  const declaredIds = [];
  for (const [crisisId, events] of S.crisisTimelines.entries()) {
    if ((events || []).some((ev) => ev.authority === "declarer" && ev.by === userId)) {
      declaredIds.push(crisisId);
    }
  }
  // Crises the caller staffs (as responder or assigner).
  const staffedIds = new Set(declaredIds);
  for (const [crisisId, team] of S.crisisTeams.entries()) {
    if ((team || []).some((m) => m.responder === userId || m.assignedBy === userId)) {
      staffedIds.add(crisisId);
    }
  }

  // 1) Crises (declared only — the caller's own records).
  if (db && declaredIds.length) {
    const marks = declaredIds.map(() => "?").join(",");
    let crises = [];
    try {
      crises = db.prepare(
        `SELECT id, type, description, origin_world_id, started_at, resolved_at
           FROM world_crises WHERE id IN (${marks})`
      ).all(...declaredIds);
    } catch { crises = []; }
    for (const c of crises) {
      rows.push({
        id: c.id,
        type: "crisis",
        title: c.description || c.type || c.id,
        createdAt: c.started_at || null,
        updatedAt: c.resolved_at || c.started_at || null,
        data: {
          crisisType: c.type || null,
          worldId: c.origin_world_id || null,
          resolved: !!c.resolved_at,
        },
      });
    }
  }

  // 2) Assets — the caller's own resource inventory.
  const resources = S.crisisResources.get(userId);
  if (resources) {
    for (const r of resources.values()) {
      rows.push({
        id: r.id,
        type: "asset",
        title: r.name || r.id,
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || r.createdAt || null,
        data: {
          category: r.category || null,
          quantity: r.quantity ?? null,
          unit: r.unit || null,
          deployed: r.deployed ?? 0,
        },
      });
    }
  }

  // 3) Responders — rosters of crises the caller declared or staffs,
  // projected exactly as crisis.team projects them (display name + isMe).
  for (const crisisId of staffedIds) {
    const team = S.crisisTeams.get(crisisId) || [];
    for (const m of team) {
      // m.responder is stored as a free-text display string at assign time
      // (crisis.assign: String(responder).slice(0, 80)) — never a raw user id.
      // assignedBy IS a raw id, so it goes out only via projectMember's
      // public label (name + isMe), exactly as crisis.team emits it.
      const p = projectMember(db, m, userId, crisisId);
      rows.push({
        id: m.id,
        type: "responder",
        title: m.responder || "Responder",
        createdAt: m.assignedAt || null,
        updatedAt: m.assignedAt || null,
        data: {
          crisisId,
          role: m.role || null,
          assignedByName: p?.assignedByName || null,
          assignedByIsMe: !!p?.assignedByIsMe,
        },
      });
    }
  }

  return rows;
}

export default function registerCrisisMacros(register) {
  registerLensExportProvider("crisis", crisisExportRows);
  // ---- existing macros (unchanged) ----------------------------------
  register("crisis", "active_for_player", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctx?.actor?.userId;
    const { worldId } = input || {};
    if (!worldId) return { ok: false, reason: "missing_world_id" };
    try {
      const rows = db.prepare(`
        SELECT id, type, description, origin_world_id, started_at
          FROM world_crises
         WHERE origin_world_id = ?
           AND (resolved_at IS NULL OR resolved_at = 0)
         ORDER BY started_at DESC
         LIMIT 25
      `).all(worldId);
      let suggestions = [];
      try {
        if (userId) {
          suggestions = db.prepare(`
            SELECT skill_id, level FROM user_skills
             WHERE user_id = ? ORDER BY level DESC LIMIT 6
          `).all(userId);
        }
      } catch { /* table may not exist */ }
      return { ok: true, crises: rows, suggestions, crisisTypes: Object.keys(CRISIS_TYPES) };
    } catch (err) {
      return { ok: false, reason: "query_failed", err: String(err?.message || err) };
    }
  }, { note: "List active crises in the player's current world plus skill suggestions." });

  register("crisis", "resolve", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db || !userId) return { ok: false, reason: "no_db_or_actor" };
    const { crisisId } = input || {};
    if (!crisisId) return { ok: false, reason: "missing_crisis_id" };
    try {
      const result = db.prepare(`
        UPDATE world_crises
           SET resolved_at = unixepoch(),
               resolved_by = ?
         WHERE id = ? AND (resolved_at IS NULL OR resolved_at = 0)
      `).run(userId, crisisId);
      if (!result.changes) return { ok: false, reason: "not_found_or_already_resolved" };
      // append to timeline
      try {
        const S = stores();
        const tl = S.crisisTimelines.get(crisisId) || [];
        tl.push({ id: crypto.randomUUID(), kind: "resolved", note: "Crisis marked resolved", by: userId, at: Date.now() });
        S.crisisTimelines.set(crisisId, tl);
        persist();
      } catch { /* best effort */ }
      try {
        if (globalThis?.__CONCORD_REALTIME__?.io) {
          const payload = { crisisId, userId };
          globalThis.__CONCORD_REALTIME__.io.emit("world:crisis-resolved", payload);
          mirrorToGateways("world:crisis-resolved", payload);
        }
      } catch { /* sockets optional */ }
      return { ok: true, crisisId, resolvedBy: userId };
    } catch (err) {
      return { ok: false, reason: "update_failed", err: String(err?.message || err) };
    }
  }, { note: "Mark a crisis resolved by the calling player." });

  // ---- declare a civilization-level crisis --------------------------
  // The crisis-ops "create" verb. Delegates to the real world-crisis lib
  // (triggerCrisis → INSERT INTO world_crises + emit world:crisis). No
  // duplicated INSERT logic here — the lib owns the row shape, the 72h TTL,
  // and the realtime emit. type must be one of CRISIS_TYPES.
  register("crisis", "declare", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctx?.actor?.userId;
    if (!userId) return { ok: false, reason: "no_actor" };
    const { type, worldId } = input || {};
    if (!type) return { ok: false, reason: "missing_type" };
    if (!CRISIS_TYPES[type]) {
      return { ok: false, reason: "unknown_crisis_type", types: Object.keys(CRISIS_TYPES) };
    }
    const wid = String(worldId || "concordia-hub").slice(0, 80);
    try {
      const emit = (name, payload) => {
        try { globalThis?.__CONCORD_REALTIME__?.io?.emit?.(name, payload); } catch { /* sockets optional */ }
        mirrorToGateways(name, payload, { worldId: wid });
      };
      const res = triggerCrisis(db, type, wid, emit);
      if (!res?.ok) return { ok: false, reason: res?.error || "declare_failed", id: res?.id };
      // UNIT NORMALIZATION (real-bug fix): the world-crisis lib writes
      // started_at in MILLISECONDS (Date.now()), but every crisis-ops read
      // macro (active_for_player/triage/alerts/timeline) treats started_at as
      // SECONDS (the canonical convention — see tests/depth/crisis-behavior).
      // Left as-is, a declared crisis' age math + timeline head land ~1000×
      // off. Re-stamp started_at to seconds (ends_at stays ms — the lib's own
      // expiry sweep reads it). Best-effort.
      try {
        db.prepare(`UPDATE world_crises SET started_at = ? WHERE id = ?`)
          .run(Math.floor(Date.now() / 1000), res.id);
      } catch { /* best effort */ }
      // seed the timeline head so the command deck has an opening entry
      try {
        const S = stores();
        const tl = S.crisisTimelines.get(res.id) || [];
        // authority:"declarer" is server-stamped. log_event never copies it,
        // so a client cannot appoint themselves declarer by logging "started".
        tl.push({
          id: crypto.randomUUID(),
          kind: "started",
          note: `Crisis declared (${type})`,
          by: userId,
          at: Date.now(),
          authority: "declarer",
        });
        S.crisisTimelines.set(res.id, tl);
        persist();
      } catch { /* best effort */ }
      return { ok: true, result: { crisisId: res.id, type, worldId: wid, description: CRISIS_TYPES[type] } };
    } catch (err) {
      return { ok: false, reason: "declare_failed", err: String(err?.message || err) };
    }
  }, { note: "Declare a civilization-level crisis (delegates to world-crisis lib)." });

  // ---- crisis map: geospatial plot of active incidents --------------
  // Pulls live USGS earthquakes + NWS active alerts (free, no-key APIs)
  // and merges them into a single marker layer for the ops map.
  register("crisis", "map", async (_ctx, input = {}) => {
    try {
      const out = { incidents: [], sources: {} };
      // USGS earthquakes (M2.5+ past day)
      try {
        const usgs = await cachedFetchJson(USGS_QUAKES, { ttlMs: 5 * 60 * 1000 });
        const feats = Array.isArray(usgs?.features) ? usgs.features : [];
        out.sources.usgs = feats.length;
        for (const f of feats.slice(0, 120)) {
          const c = f?.geometry?.coordinates || [];
          const mag = Number(f?.properties?.mag) || 0;
          out.incidents.push({
            id: `usgs:${f.id}`,
            kind: "earthquake",
            label: f?.properties?.title || `M${mag} earthquake`,
            lat: Number(c[1]),
            lon: Number(c[0]),
            magnitude: mag,
            // 0..1 intensity — M2.5 floor, M8 ceiling
            intensity: Math.max(0, Math.min(1, (mag - 2.5) / 5.5)),
            severity: mag >= 6 ? "critical" : mag >= 4.5 ? "high" : "moderate",
            time: f?.properties?.time || null,
            url: f?.properties?.url || null,
          });
        }
      } catch (e) { out.sources.usgsError = String(e?.message || e); }
      // NWS active weather alerts
      try {
        const nws = await cachedFetchJson(NWS_ALERTS, { ttlMs: 10 * 60 * 1000, opts: { headers: nwsHeaders() } });
        const feats = Array.isArray(nws?.features) ? nws.features : [];
        out.sources.nws = feats.length;
        const sevRank = { Extreme: 1, Severe: 0.8, Moderate: 0.55, Minor: 0.3, Unknown: 0.2 };
        for (const f of feats.slice(0, 120)) {
          const p = f?.properties || {};
          // alert geometry is often a polygon — derive a centroid
          let lat = null, lon = null;
          const g = f?.geometry;
          if (g?.type === "Point") { lon = g.coordinates?.[0]; lat = g.coordinates?.[1]; }
          else if (g?.type === "Polygon" && Array.isArray(g.coordinates?.[0])) {
            const ring = g.coordinates[0];
            lon = ring.reduce((a, c) => a + c[0], 0) / ring.length;
            lat = ring.reduce((a, c) => a + c[1], 0) / ring.length;
          }
          if (lat == null || lon == null) continue;
          out.incidents.push({
            id: `nws:${p.id || f.id}`,
            kind: "weather_alert",
            label: p.event || "Weather alert",
            lat: Number(lat),
            lon: Number(lon),
            intensity: sevRank[p.severity] ?? 0.4,
            severity: p.severity === "Extreme" ? "critical"
              : p.severity === "Severe" ? "high"
              : p.severity === "Moderate" ? "moderate" : "low",
            headline: p.headline || null,
            area: p.areaDesc || null,
            time: p.sent || null,
          });
        }
      } catch (e) { out.sources.nwsError = String(e?.message || e); }
      out.count = out.incidents.length;
      return { ok: true, result: out };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Geospatial incident layer: live USGS quakes + NWS alerts." });

  // ---- severity / priority triage -----------------------------------
  register("crisis", "triage", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "no_db" };
    const { worldId } = input || {};
    if (!worldId) return { ok: false, error: "missing_world_id" };
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const rows = db.prepare(`
        SELECT id, type, description, origin_world_id, started_at
          FROM world_crises
         WHERE origin_world_id = ?
           AND (resolved_at IS NULL OR resolved_at = 0)
         ORDER BY started_at DESC
         LIMIT 50
      `).all(worldId);
      const world = rows
        .map((c) => ({ ...c, source: "world", triage: triageScore(c, nowSec) }));
      const reports = readFiledReports(ctx?.actor?.userId, nowSec);
      const ranked = [...world, ...reports]
        .sort((a, b) => b.triage.score - a.triage.score);
      const summary = {
        critical: ranked.filter((r) => r.triage.priority === "critical").length,
        high: ranked.filter((r) => r.triage.priority === "high").length,
        moderate: ranked.filter((r) => r.triage.priority === "moderate").length,
        low: ranked.filter((r) => r.triage.priority === "low").length,
      };
      return { ok: true, result: { ranked, summary, total: ranked.length, reports: reports.length } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Rank active crises by severity + urgency." });

  // ---- response playbooks -------------------------------------------
  register("crisis", "playbook", async (ctx, input = {}) => {
    try {
      const { crisisType, crisisId } = input || {};
      if (!crisisType) {
        // Catalogue read: the console's Playbooks library lists every
        // playbook without needing a live crisis to attach progress to.
        const playbooks = Object.entries(PLAYBOOKS).map(([key, pb]) => ({
          key, title: pb.title, total: pb.steps.length,
        }));
        return { ok: true, result: { playbooks } };
      }
      const pb = playbookFor(crisisType);
      let done = new Set();
      const userId = ctx?.actor?.userId;
      if (userId && crisisId) {
        const S = stores();
        done = S.crisisPlaybookProgress.get(userId)?.get(crisisId) || new Set();
      }
      const steps = pb.steps.map((label, i) => ({
        id: `step_${i}`,
        order: i + 1,
        label,
        done: done.has(`step_${i}`),
      }));
      const completed = steps.filter((s) => s.done).length;
      return {
        ok: true,
        result: {
          playbookKey: pb.key,
          title: pb.title,
          steps,
          completed,
          total: steps.length,
          progressPct: steps.length ? Math.round((completed / steps.length) * 100) : 0,
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Predefined response checklist for a crisis type." });

  register("crisis", "playbook_step", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { crisisId, stepId, done } = input || {};
      if (!crisisId || !stepId) return { ok: false, error: "missing_crisis_or_step" };
      const S = stores();
      let perUser = S.crisisPlaybookProgress.get(userId);
      if (!perUser) { perUser = new Map(); S.crisisPlaybookProgress.set(userId, perUser); }
      let set = perUser.get(crisisId);
      if (!set) { set = new Set(); perUser.set(crisisId, set); }
      if (done === false) set.delete(stepId);
      else set.add(stepId);
      persist();
      return { ok: true, result: { crisisId, stepId, done: set.has(stepId), completed: set.size } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Toggle completion of a playbook checklist step." });

  // ---- team assignment + command roles ------------------------------
  register("crisis", "assign", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { crisisId, responder, role } = input || {};
      if (!crisisId || !responder) return { ok: false, error: "missing_crisis_or_responder" };
      const missing = requireExistingCrisis(ctx?.db, crisisId);
      if (missing) return missing;
      const useRole = COMMAND_ROLES.includes(role) ? role : "responder";
      const S = stores();
      const team = S.crisisTeams.get(crisisId) || [];
      // incident_commander is singular — demote any prior IC
      if (useRole === "incident_commander") {
        for (const m of team) if (m.role === "incident_commander") m.role = "operations_chief";
      }
      const entry = {
        id: crypto.randomUUID(),
        responder: String(responder).slice(0, 80),
        role: useRole,
        assignedBy: userId,
        assignedAt: Date.now(),
      };
      team.push(entry);
      S.crisisTeams.set(crisisId, team);
      // log it
      const tl = S.crisisTimelines.get(crisisId) || [];
      tl.push({ id: crypto.randomUUID(), kind: "assignment", note: `${entry.responder} assigned as ${useRole}`, by: userId, at: Date.now() });
      S.crisisTimelines.set(crisisId, tl);
      persist();
      return {
        ok: true,
        result: {
          entry: projectMember(ctx?.db, entry, userId, crisisId),
          teamSize: team.length,
          roles: COMMAND_ROLES,
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Assign a responder to a real world crisis with a command role. Refuses an unknown crisisId." });

  register("crisis", "team", async (ctx, input = {}) => {
    try {
      const { crisisId } = input || {};
      if (!crisisId) {
        // Roles-only read: the command structure (roles) renders in the
        // console's at-rest state; the roster itself is per-crisis.
        return { ok: true, result: { crisisId: null, team: [], byRole: {}, roles: COMMAND_ROLES, count: 0 } };
      }
      const viewerId = ctx?.actor?.userId || null;
      const S = stores();
      const team = (S.crisisTeams.get(crisisId) || []).map((m) => projectMember(ctx?.db, m, viewerId, crisisId));
      const byRole = {};
      for (const r of COMMAND_ROLES) byRole[r] = team.filter((m) => m.role === r);
      return { ok: true, result: { crisisId, team, byRole, roles: COMMAND_ROLES, count: team.length } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "List the responder roster for a crisis. Actor ids are display names plus isMe, never raw user ids." });

  register("crisis", "unassign", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { crisisId, entryId } = input || {};
      if (!crisisId || !entryId) return { ok: false, error: "missing_crisis_or_entry" };
      const missing = requireExistingCrisis(ctx?.db, crisisId);
      if (missing) return missing;
      const S = stores();
      const team = S.crisisTeams.get(crisisId) || [];
      const removed = team.find((m) => m.id === entryId);
      if (!removed) return { ok: false, error: "entry_not_found" };
      if (!mayUnassign(crisisId, removed, userId)) {
        return { ok: false, error: "not_authorized" };
      }
      const next = team.filter((m) => m.id !== entryId);
      S.crisisTeams.set(crisisId, next);
      const tl = S.crisisTimelines.get(crisisId) || [];
      tl.push({ id: crypto.randomUUID(), kind: "assignment", note: `${removed.responder} removed from roster`, by: userId, at: Date.now() });
      S.crisisTimelines.set(crisisId, tl);
      persist();
      return { ok: true, result: { crisisId, removed: true, teamSize: next.length } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Remove a roster entry. Only the assigner, the incident-commander appointer, or the declarer may remove it." });

  // ---- timeline / status log ----------------------------------------
  register("crisis", "log_event", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { crisisId, kind, note } = input || {};
      if (!crisisId || !note) return { ok: false, error: "missing_crisis_or_note" };
      const missing = requireExistingCrisis(ctx?.db, crisisId);
      if (missing) return missing;
      const S = stores();
      const tl = S.crisisTimelines.get(crisisId) || [];
      const entry = {
        id: crypto.randomUUID(),
        kind: String(kind || "update").slice(0, 32),
        note: String(note).slice(0, 500),
        by: userId,
        at: Date.now(),
      };
      tl.push(entry);
      S.crisisTimelines.set(crisisId, tl);
      persist();
      return { ok: true, result: { entry: projectEvent(ctx?.db, entry, userId), count: tl.length } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Append a status-log entry to a real crisis timeline. Any signed-in player may log; an unknown crisisId is refused." });

  register("crisis", "timeline", async (ctx, input = {}) => {
    try {
      const db = ctx?.db;
      const { crisisId } = input || {};
      if (!crisisId) return { ok: false, error: "missing_crisis_id" };
      const S = stores();
      const events = (S.crisisTimelines.get(crisisId) || []).slice().sort((a, b) => a.at - b.at);
      // seed the timeline head with the crisis "started" event from DB
      let started = null;
      if (db) {
        try {
          const row = db.prepare(`SELECT type, started_at, resolved_at FROM world_crises WHERE id = ?`).get(crisisId);
          if (row && row.started_at) {
            started = { id: `start_${crisisId}`, kind: "started", note: `Crisis declared (${row.type || "incident"})`, by: "system", at: Number(row.started_at) * 1000 };
          }
        } catch { /* best effort */ }
      }
      const viewerId = ctx?.actor?.userId || null;
      const full = (started ? [started, ...events] : events).map((ev) => projectEvent(db, ev, viewerId));
      return { ok: true, result: { crisisId, events: full, count: full.length } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Chronological event record for a crisis." });

  // ---- alerting + notifications -------------------------------------
  // Returns crises that appeared after `sinceMs`, plus an escalation
  // flag from the triage score. Frontend polls this on an interval.
  register("crisis", "alerts", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, error: "no_db" };
    try {
      const userId = ctx?.actor?.userId;
      const badNum = badEpochMsField(input, ["sinceMs"]);
      if (badNum) return { ok: false, reason: "bad_numeric_field", field: badNum };
      const { worldId, sinceMs } = input || {};
      const since = Number(sinceMs) || 0;
      const sinceSec = Math.floor(since / 1000);
      const nowSec = Math.floor(Date.now() / 1000);
      const params = [];
      let where = "(resolved_at IS NULL OR resolved_at = 0)";
      if (worldId) { where += " AND origin_world_id = ?"; params.push(worldId); }
      const rows = db.prepare(`
        SELECT id, type, description, origin_world_id, started_at
          FROM world_crises
         WHERE ${where}
         ORDER BY started_at DESC
         LIMIT 50
      `).all(...params);
      const S = stores();
      const acks = userId ? (S.crisisAlertAcks.get(userId) || new Set()) : new Set();
      const alerts = rows
        .map((c) => {
          const triage = triageScore(c, nowSec);
          const isNew = Number(c.started_at) >= sinceSec;
          return {
            alertId: `alert:${c.id}`,
            crisisId: c.id,
            type: c.type,
            description: c.description,
            worldId: c.origin_world_id,
            startedAt: Number(c.started_at) * 1000,
            priority: triage.priority,
            score: triage.score,
            isNew,
            escalated: triage.priority === "critical" || triage.priority === "high",
            acknowledged: acks.has(`alert:${c.id}`),
          };
        })
        .filter((a) => a.isNew || a.escalated);
      return {
        ok: true,
        result: {
          alerts,
          unacknowledged: alerts.filter((a) => !a.acknowledged).length,
          cursor: Date.now(),
        },
      };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Push feed of new / escalated crises since a cursor." });

  register("crisis", "acknowledge_alert", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { alertId } = input || {};
      if (!alertId) return { ok: false, error: "missing_alert_id" };
      const S = stores();
      let set = S.crisisAlertAcks.get(userId);
      if (!set) { set = new Set(); S.crisisAlertAcks.set(userId, set); }
      set.add(alertId);
      persist();
      return { ok: true, result: { alertId, acknowledged: true } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Mark an alert acknowledged for the calling user." });

  // ---- resource inventory -------------------------------------------
  register("crisis", "resources", async (ctx, _input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const S = stores();
      const map = S.crisisResources.get(userId);
      const resources = map ? [...map.values()] : [];
      const totals = {
        total: resources.reduce((a, r) => a + (r.quantity || 0), 0),
        deployed: resources.reduce((a, r) => a + (r.deployed || 0), 0),
        available: resources.reduce((a, r) => a + Math.max(0, (r.quantity || 0) - (r.deployed || 0)), 0),
        kinds: resources.length,
      };
      return { ok: true, result: { resources, totals } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "List the player's deployable resource inventory." });

  register("crisis", "resource_upsert", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { resourceId, name, category, quantity, unit } = input || {};
      if (!name) return { ok: false, error: "missing_name" };
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 1_000_000) {
        return { ok: false, error: "invalid_input", field: "quantity", message: "Quantity must be a whole number from 1 to 1,000,000." };
      }
      const S = stores();
      let map = S.crisisResources.get(userId);
      if (!map) { map = new Map(); S.crisisResources.set(userId, map); }
      const id = resourceId && map.has(resourceId) ? resourceId : crypto.randomUUID();
      const prior = map.get(id) || { deployed: 0, createdAt: Date.now() };
      const resource = {
        id,
        name: String(name).slice(0, 80),
        category: String(category || "general").slice(0, 40),
        quantity: qty,
        unit: String(unit || "units").slice(0, 20),
        deployed: Math.min(prior.deployed || 0, qty),
        createdAt: prior.createdAt,
        updatedAt: Date.now(),
      };
      map.set(id, resource);
      persist();
      return { ok: true, result: { resource } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Add or update a deployable resource." });

  register("crisis", "resource_deploy", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { resourceId, crisisId, amount } = input || {};
      if (!resourceId) return { ok: false, error: "missing_resource_id" };
      // amount may be negative (recall) — guard magnitude/finiteness only.
      if (amount !== undefined && amount !== null) {
        const a = Number(amount);
        if (!Number.isFinite(a) || Math.abs(a) > 1e6) {
          return { ok: false, error: "bad_numeric_field", field: "amount" };
        }
      }
      const S = stores();
      const map = S.crisisResources.get(userId);
      const resource = map?.get(resourceId);
      if (!resource) return { ok: false, error: "resource_not_found" };
      const delta = Math.floor(Number(amount) || 0);
      const available = resource.quantity - resource.deployed;
      if (delta > 0 && delta > available) return { ok: false, error: "insufficient_available" };
      resource.deployed = Math.max(0, Math.min(resource.quantity, resource.deployed + delta));
      resource.updatedAt = Date.now();
      map.set(resourceId, resource);
      if (crisisId) {
        const tl = S.crisisTimelines.get(crisisId) || [];
        tl.push({
          id: crypto.randomUUID(),
          kind: "resource",
          note: `${delta > 0 ? "Deployed" : "Recalled"} ${Math.abs(delta)} ${resource.unit} of ${resource.name}`,
          by: userId,
          at: Date.now(),
        });
        S.crisisTimelines.set(crisisId, tl);
      }
      persist();
      return { ok: true, result: { resource, available: resource.quantity - resource.deployed } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Deploy (or recall) a resource quantity against a crisis." });

  register("crisis", "resource_delete", async (ctx, input = {}) => {
    try {
      const userId = ctx?.actor?.userId;
      if (!userId) return { ok: false, error: "no_actor" };
      const { resourceId } = input || {};
      if (!resourceId) return { ok: false, error: "missing_resource_id" };
      const S = stores();
      const map = S.crisisResources.get(userId);
      const resource = map?.get(resourceId);
      if (!resource) return { ok: false, error: "resource_not_found" };
      if ((resource.deployed || 0) > 0) {
        return { ok: false, error: "resource_deployed", message: "Recall the deployed units before deleting this asset." };
      }
      map.delete(resourceId);
      persist();
      return { ok: true, result: { deleted: resourceId } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }, { note: "Delete a deployable resource from the player's inventory (refused while units are deployed)." });
}
