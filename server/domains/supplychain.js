// server/domains/supplychain.js
import { guardAnonWrites } from "../lib/lens-authz.js";
import { displayName } from "../lib/media-release-shop.js";
import { randomBytes } from "crypto";
import { findSku, ensureSku, stockList, qtyOrNull } from "../lib/ops-stock.js";
import { buildPurchaseOrderPdf } from "../lib/ops-documents.js";
import { createShipment, setStatus, adoptLegacy, findShipment, createdMs, SHIPMENT_STATUSES } from "../lib/ops-shipments.js";
import { up as ensureScOrgAuthSchema } from "../migrations/475_supplychain_org_access.js";
import {
  createOrganization, getOrganization, joinOrganization, leaveOrganization,
  setMemberRole, getOrgMembers, getOrgsForUser, listOrganizations,
  projectPublicOrganization,
} from "../lib/world-organizations.js";

import { needNums, optNum, notComputed } from "../lib/lens-inputs.js";

export default function registerSupplychainActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("supplychain", "leadTimeAnalysis", (ctx, artifact, _params) => { const orders = artifact.data?.orders || []; if (orders.length === 0) return { ok: true, result: { message: "Add orders with dates to analyze lead times." } }; const leadTimes = orders.map(o => { const ordered = new Date(o.orderDate || o.created); const received = o.receivedDate ? new Date(o.receivedDate) : null; const days = received ? Math.ceil((received.getTime() - ordered.getTime()) / 86400000) : null; return { order: o.id || o.name, supplier: o.supplier, leadTimeDays: days, status: received ? "delivered" : "pending" }; }).filter(o => o.leadTimeDays !== null); const avg = leadTimes.length > 0 ? Math.round(leadTimes.reduce((s,o) => s + o.leadTimeDays, 0) / leadTimes.length) : 0; return { ok: true, result: { ordersAnalyzed: leadTimes.length, avgLeadTimeDays: avg, minDays: Math.min(...leadTimes.map(o => o.leadTimeDays)), maxDays: Math.max(...leadTimes.map(o => o.leadTimeDays)), reliability: avg <= 7 ? "excellent" : avg <= 14 ? "good" : avg <= 30 ? "acceptable" : "poor" } }; });
  registerLensAction("supplychain", "inventoryOptimize", (ctx, artifact, _params) => { const items = artifact.data?.items || []; if (items.length === 0) return { ok: true, result: { message: "Add inventory items to optimize." } }; const analyzed = items.map(i => { const _r = needNums(i, ["dailyDemand>0", "leadTimeDays>=0", "currentStock>=0", "orderCost>0", "holdingCost>0"]); if (_r.missing.length) return { item: i?.name, status: "NOT_COMPUTED", missingInputs: _r.missing }; const demand = _r.values.dailyDemand; const leadTime = Math.trunc(_r.values.leadTimeDays); const current = Math.trunc(_r.values.currentStock); const safetyStock = Math.ceil(demand * leadTime * 0.5); const reorderPoint = Math.ceil(demand * leadTime + safetyStock); const eoq = Math.round(Math.sqrt(2 * demand * 365 * (parseFloat(i.orderCost) || 50) / (parseFloat(i.holdingCost) || 5))); return { item: i.name, currentStock: current, reorderPoint, safetyStock, eoq, daysOfStock: demand > 0 ? Math.round(current / demand) : 999, needsReorder: current <= reorderPoint }; }); return { ok: true, result: { items: analyzed, needsReorder: analyzed.filter(i => i.needsReorder).length, totalItems: analyzed.length, notComputed: analyzed.filter(i => i.status === "NOT_COMPUTED").length, method: "EOQ = √(2·D·S/H) (Harris 1913); safety stock = 0.5·d·L (rule of thumb, not service-level based)" } }; });
  registerLensAction("supplychain", "supplierScore", (ctx, artifact, _params) => { const suppliers = artifact.data?.suppliers || []; if (suppliers.length === 0) return { ok: true, result: { message: "Add suppliers to score." } }; const WEIGHTS = { qualityScore: 0.3, onTimePercent: 0.3, priceCompetitiveness: 0.2, responsiveness: 0.2 }; const scored = suppliers.map(s => { const present = {}; let wsum = 0; for (const [k, w] of Object.entries(WEIGHTS)) { const v = optNum(s?.[k]); if (v !== null) { present[k] = v; wsum += w; } } const missingInputs = Object.keys(WEIGHTS).filter(k => !(k in present)); if (wsum === 0) return { supplier: s?.name, status: "NOT_COMPUTED", missingInputs, scoredOn: [], totalScore: null, tier: null }; let acc = 0; for (const [k, v] of Object.entries(present)) acc += v * WEIGHTS[k]; const total = Math.round(acc / wsum); return { supplier: s.name, quality: present.qualityScore ?? null, delivery: present.onTimePercent ?? null, price: present.priceCompetitiveness ?? null, responsiveness: present.responsiveness ?? null, scoredOn: Object.keys(present), missingInputs, totalScore: total, tier: total >= 85 ? "preferred" : total >= 70 ? "approved" : total >= 50 ? "conditional" : "at-risk" }; }).sort((a,b) => (b.totalScore ?? -Infinity) - (a.totalScore ?? -Infinity)); return { ok: true, result: { suppliers: scored, topSupplier: scored.find(x => x.totalScore !== null)?.supplier ?? null, atRisk: scored.filter(s => s.tier === "at-risk").length, method: "Weighted score over the metrics supplied for each supplier (quality 30 · on-time 30 · price 20 · responsiveness 20); when a metric is absent the weights renormalize over the metrics present, and scoredOn names them." } }; });
  registerLensAction("supplychain", "demandForecast", (ctx, artifact, params) => { const history = artifact.data?.history || []; if (history.length < 3) return { ok: true, result: { message: "Need 3+ data points to forecast." } }; const alphaRaw = params?.alpha ?? artifact.data?.alpha; if (alphaRaw !== undefined && alphaRaw !== null && alphaRaw !== "") { const aTry = Number(alphaRaw); if (!Number.isFinite(aTry) || aTry < 0.05) return { ok: true, result: { message: "Alpha must be a number from 0.05 to 0.95." } }; } const values = history.map(h => parseFloat(h.demand || h.value) || 0); const n = values.length; const avg = values.reduce((s,v)=>s+v,0)/n; const alpha = Math.min(0.95, Math.max(0.05, optNum(params?.alpha) ?? optNum(artifact.data?.alpha) ?? 0.3)); let level = values[0]; let errSum = 0, errCnt = 0; for (let i = 1; i < n; i++) { if (values[i] !== 0) { errSum += Math.abs((values[i] - level) / values[i]); errCnt++; } level = alpha * values[i] + (1 - alpha) * level; } const mape = errCnt > 0 ? Math.round((errSum / errCnt) * 1000) / 10 : 0; const trendSlope = (values[n-1] - values[0]) / n; const predicted = Math.max(0, Math.round(level)); const forecast = [1,2,3].map(p => ({ period: `+${p}`, predicted, confidence: p === 1 ? "high" : p === 2 ? "medium" : "low" })); return { ok: true, result: { historicalPeriods: n, avgDemand: Math.round(avg), trend: trendSlope > 0.5 ? "increasing" : trendSlope < -0.5 ? "decreasing" : "stable", method: "simple-exponential-smoothing", alpha, mapePct: mape, accuracy: mape <= 10 ? "excellent" : mape <= 20 ? "good" : mape <= 35 ? "fair" : "poor", flat: true, note: "Every period shows the same number: simple smoothing estimates a level, with no trend or season. Use the seasonal forecast for a shape that varies by period.", forecast } }; });

  // ─── Supply-chain planning substrate (per-user, STATE-backed) ────────
  // Powers the SAP-IBP-parity workbench: live shipment tracking, supply
  // network/BOM graph, multi-echelon inventory, what-if scenarios,
  // seasonal forecasting, exception management, PO workflow, spend.

  function scState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.supplychainLens) STATE.supplychainLens = {};
    const s = STATE.supplychainLens;
    // Shipments live in the one store shared with Logistics (lib/ops-shipments.js).
    // `shipments` is a non-enumerable view onto it, so state saves keep one copy.
    if (!Object.getOwnPropertyDescriptor(s, "shipments")?.get) {
      const legacy = s.shipments;
      Object.defineProperty(s, "shipments", {
        configurable: true, enumerable: false,
        get() {
          const ls = STATE.logisticsLens && typeof STATE.logisticsLens === "object" ? STATE.logisticsLens : (STATE.logisticsLens = {});
          if (!(ls.shipments instanceof Map)) ls.shipments = new Map();
          return ls.shipments;
        },
      });
      adoptLegacy(legacy);
    }
    if (!(s.network instanceof Map)) s.network = new Map();       // userId -> { nodes:[], edges:[] }
    if (!(s.scenarios instanceof Map)) s.scenarios = new Map();   // userId -> Array<scenario>
    if (!(s.workOrders instanceof Map)) s.workOrders = new Map(); // userId -> Array<workOrder>
    if (!(s.exceptionScans instanceof Map)) s.exceptionScans = new Map(); // scopeKey -> last persisted inventory/supplier scan (exceptionLatest)
    return s;
  }
  function scSave() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const scActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const scId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const scClean = (v, max = 240) => String(v == null ? "" : v).trim().slice(0, max);
  const scNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const scArr = (s, map, userId) => { if (!map.has(userId)) map.set(userId, []); return map.get(userId); };

  // ── Org-scoped collaboration (planner / buyer / analyst views) ───────
  // WAVE4_INVENTORY.md flagged "no role-based collaboration" as needing new
  // substrate — it doesn't. `server/lib/world-organizations.js` already has
  // a real org/roster/role primitive (createOrganization / joinOrganization /
  // setMemberRole / getOrgMembers). This block is additive: every
  // state-bearing macro below still defaults to the original per-user path
  // byte-for-byte when no `orgId` is supplied. When `orgId` IS supplied, the
  // macro reads/writes a shared per-org slot in the SAME Maps instead of a
  // per-user slot, keyed as `org:${orgId}` (a "parallel store keyed by
  // orgId" implemented as a key-namespace on the existing Map rather than a
  // second set of Maps — same storage shape, one membership source).
  //
  // SC role is stored on sc_org_grants and kept in step with the org role
  // ladder when a planner changes it (orgSetRole). A bare org_members row
  // is not enough: guild/world/EMS joins share that table and must not
  // open this firm's shipments. The leader (world_organizations.leader_id)
  // is the one implicit grant, because orgCreate inserts them itself.
  //   leader / officer -> planner  (full read+write)
  //   member           -> buyer    (shipments/purchasing write; only after promotion)
  //   apprentice       -> analyst  (read-only; the role an approval grants)
  // Self-join does not write org_members or a grant. It writes a pending
  // request. orgApprove (or a single-use orgInvite) then joins them as
  // apprentice / analyst. A planner promotes with orgSetRole.
  const ORG_ROLE_TO_SC_ROLE = { leader: "planner", officer: "planner", member: "buyer", apprentice: "analyst" };
  // Reverse mapping used only by orgSetRole so a caller can request an SC
  // role by its supplychain name. "planner" maps to "officer" (the highest
  // role a setMemberRole caller can grant a peer — a second "leader" can't
  // be created by role-change).
  const SC_ROLE_TO_ORG_ROLE = { planner: "officer", buyer: "member", analyst: "apprentice" };
  const PLANNER_ONLY_WRITE = ["planner"];
  const PLANNER_OR_BUYER_WRITE = ["planner", "buyer"];
  const SC_ROLES = new Set(["planner", "buyer", "analyst"]);
  const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const _scAuthReady = new WeakSet();

  function ensureScAuth(db) {
    if (!db || typeof db.exec !== "function") return false;
    if (_scAuthReady.has(db)) return true;
    try {
      ensureScOrgAuthSchema(db);
      _scAuthReady.add(db);
      return true;
    } catch {
      return false;
    }
  }

  function readGrant(db, orgId, userId) {
    if (!db || !orgId || !userId || !ensureScAuth(db)) return null;
    try {
      return db.prepare(
        `SELECT sc_role AS scRole, org_role AS orgRole FROM sc_org_grants WHERE org_id = ? AND user_id = ?`
      ).get(orgId, userId) || null;
    } catch {
      return null;
    }
  }

  function readAllGrants(db, orgId) {
    const map = new Map();
    if (!db || !orgId || !ensureScAuth(db)) return map;
    try {
      const rows = db.prepare(
        `SELECT user_id AS userId, sc_role AS scRole, org_role AS orgRole FROM sc_org_grants WHERE org_id = ?`
      ).all(orgId);
      for (const row of rows) map.set(row.userId, row);
    } catch { /* empty map: fail closed */ }
    return map;
  }

  function writeGrant(db, orgId, userId, scRole, orgRole, grantedBy) {
    if (!ensureScAuth(db)) return false;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sc_org_grants (org_id, user_id, sc_role, org_role, granted_by, granted_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(org_id, user_id) DO UPDATE SET
        sc_role = excluded.sc_role,
        org_role = excluded.org_role,
        granted_by = excluded.granted_by,
        granted_at = excluded.granted_at
    `).run(orgId, userId, scRole, orgRole, grantedBy || null, now);
    return true;
  }

  function clearScAccess(db, orgId, userId) {
    if (!ensureScAuth(db)) return;
    try {
      db.prepare(`DELETE FROM sc_org_grants WHERE org_id = ? AND user_id = ?`).run(orgId, userId);
      db.prepare(`DELETE FROM sc_org_join_requests WHERE org_id = ? AND user_id = ?`).run(orgId, userId);
    } catch { /* leave already succeeded; a stale grant is repaired on the next read */ }
  }

  function upsertPending(db, orgId, userId) {
    if (!ensureScAuth(db)) return { ok: false, error: "join_unavailable" };
    const now = new Date().toISOString();
    const existing = db.prepare(
      `SELECT status, created_at AS createdAt FROM sc_org_join_requests WHERE org_id = ? AND user_id = ?`
    ).get(orgId, userId);
    if (!existing) {
      db.prepare(
        `INSERT INTO sc_org_join_requests (org_id, user_id, status, created_at) VALUES (?, ?, 'pending', ?)`
      ).run(orgId, userId, now);
      return { ok: true, status: "pending", pending: true, createdAt: now };
    }
    if (existing.status === "pending") {
      return { ok: true, status: "pending", pending: true, createdAt: existing.createdAt };
    }
    db.prepare(
      `UPDATE sc_org_join_requests SET status = 'pending', created_at = ?, resolved_at = NULL, resolved_by = NULL WHERE org_id = ? AND user_id = ?`
    ).run(now, orgId, userId);
    return { ok: true, status: "pending", pending: true, createdAt: now };
  }

  function resolveRequest(db, orgId, userId, status, actorId) {
    if (!ensureScAuth(db)) return;
    db.prepare(
      `UPDATE sc_org_join_requests SET status = ?, resolved_at = ?, resolved_by = ? WHERE org_id = ? AND user_id = ?`
    ).run(status, new Date().toISOString(), actorId, orgId, userId);
  }

  function listPending(db, orgId) {
    if (!ensureScAuth(db)) return [];
    try {
      return db.prepare(
        `SELECT user_id AS userId, created_at AS createdAt FROM sc_org_join_requests WHERE org_id = ? AND status = 'pending' ORDER BY created_at ASC`
      ).all(orgId);
    } catch {
      return [];
    }
  }

  // Approval and invite redemption both land here. The granted org role is
  // always apprentice (analyst). A requested "member"/"officer" is ignored.
  function grantAnalyst(db, orgId, userId, actorId) {
    const org = getOrganization(db, orgId);
    if (!org) return { ok: false, error: "org_not_found" };
    if (org.leaderId === userId || readGrant(db, orgId, userId)) return { ok: false, error: "already_member" };
    const existing = getOrgMembers(db, orgId).find((m) => m.userId === userId);
    if (!existing) {
      const joined = joinOrganization(db, orgId, userId, "apprentice");
      if (!joined.ok) return joined;
    } else if (existing.role !== "apprentice") {
      const demoted = setMemberRole(db, orgId, userId, "apprentice", actorId);
      if (!demoted.ok) return demoted;
    }
    if (!writeGrant(db, orgId, userId, "analyst", "apprentice", actorId)) {
      return { ok: false, error: "join_unavailable" };
    }
    return { ok: true, role: "apprentice", scRole: "analyst", status: "approved" };
  }

  /**
   * Resolves the storage key + SC role for a macro call.
   * - No orgId -> legacy per-user scope, unchanged behavior, role:null.
   * - orgId supplied -> leader, or a row in sc_org_grants. A pending
   *   request and a bare org_members row (open guild/world join) are
   *   not_a_member. writeRoles rejects analyst, and rejects buyer on
   *   planner-only macros.
   */
  function scScope(ctx, params, writeRoles) {
    const userId = scActor(ctx);
    const orgId = params?.orgId ? scClean(params.orgId, 100) : null;
    if (!orgId) return { ok: true, key: userId, scope: "user", role: null };
    const org = getOrganization(ctx?.db, orgId);
    if (!org) return { ok: false, error: "org_not_found" };
    let scRole = null;
    let orgRole = null;
    if (org.leaderId === userId) {
      scRole = "planner";
      orgRole = "leader";
    } else {
      const grant = readGrant(ctx?.db, orgId, userId);
      if (!grant) return { ok: false, error: "not_a_member" };
      scRole = SC_ROLES.has(grant.scRole) ? grant.scRole : "analyst";
      orgRole = grant.orgRole || "apprentice";
    }
    if (writeRoles && !writeRoles.includes(scRole)) return { ok: false, error: "insufficient_role" };
    return { ok: true, key: `org:${orgId}`, scope: "org", role: scRole, orgRole };
  }

  // Deterministic geo-coordinate lookup for common shipment hubs so the
  // network/route map renders real positions without an external API.
  const HUB_COORDS = {
    shanghai: [31.23, 121.47], shenzhen: [22.54, 114.06], ningbo: [29.87, 121.54],
    singapore: [1.29, 103.85], "hong kong": [22.32, 114.17], busan: [35.18, 129.08],
    rotterdam: [51.95, 4.14], hamburg: [53.55, 9.99], antwerp: [51.26, 4.40],
    "los angeles": [33.74, -118.27], "long beach": [33.75, -118.19], "new york": [40.71, -74.01],
    savannah: [32.08, -81.10], houston: [29.76, -95.37], chicago: [41.88, -87.63],
    dubai: [25.20, 55.27], mumbai: [19.08, 72.88], tokyo: [35.68, 139.69],
    london: [51.51, -0.13], "san francisco": [37.77, -122.42], dallas: [32.78, -96.80],
    atlanta: [33.75, -84.39], seattle: [47.61, -122.33], memphis: [35.15, -90.05],
  };
  function geoFor(place) {
    if (!place) return null;
    const key = String(place).trim().toLowerCase();
    if (HUB_COORDS[key]) return HUB_COORDS[key];
    for (const [k, v] of Object.entries(HUB_COORDS)) if (key.includes(k) || k.includes(key)) return v;
    // Stable pseudo-coordinate derived from the name so a node still maps.
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return [((h % 1400) / 10) - 70, ((h >> 8) % 3600) / 10 - 180];
  }

  // ── 1. Shipment tracking — live status, ETA drift, route map ─────────
  registerLensAction("supplychain", "shipmentCreate", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_OR_BUYER_WRITE);
      if (!scope.ok) return scope;
      const r = createShipment(scope.key, params || {}, "control-tower");
      if (!r.ok) return r;
      return { ok: true, result: { shipment: r.shipment } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "shipmentCheckpoint", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_OR_BUYER_WRITE);
      if (!scope.ok) return scope;
      const sh = findShipment(scope.key, params?.shipmentId);
      if (!sh) return { ok: false, error: "shipment not found" };
      const status = SHIPMENT_STATUSES.includes(params?.status) ? params.status : "in_transit";
      const r = setStatus(scope.key, sh, status, { location: scClean(params?.location) || "in transit", byHand: true });
      if (!r.ok) return r;
      return { ok: true, result: { shipment: sh, stockMoved: r.moved } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "shipmentList", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const arr = scArr(s, s.shipments, scope.key);
      const now = Date.now();
      const shipments = arr.map(sh => {
        const delivered = sh.status === "delivered";
        const etaDriftDays = delivered
          ? Math.round(((sh.deliveredAt - createdMs(sh)) / 86400000) - (sh.plannedEtaDays || 14))
          : Math.round((now - sh.etaAt) / 86400000);
        const late = !delivered && now > sh.etaAt;
        return {
          ...sh,
          etaDriftDays,
          late,
          health: sh.status === "exception" ? "exception" : late ? "delayed" : delivered ? "delivered" : "on_track",
          route: [
            { id: `${sh.id}_o`, lat: geoFor(sh.origin)?.[0], lon: geoFor(sh.origin)?.[1], label: sh.origin || "Origin", tone: "info" },
            { id: `${sh.id}_d`, lat: geoFor(sh.destination)?.[0], lon: geoFor(sh.destination)?.[1], label: sh.destination || "Destination", tone: delivered ? "good" : late ? "bad" : "default" },
          ].filter(p => Number.isFinite(p.lat)),
        };
      });
      return {
        ok: true,
        result: {
          shipments,
          inTransit: shipments.filter(x => !["delivered", "exception"].includes(x.status)).length,
          delivered: shipments.filter(x => x.status === "delivered").length,
          delayed: shipments.filter(x => x.late).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "shipmentDelete", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_OR_BUYER_WRITE);
      if (!scope.ok) return scope;
      const id = String(params?.shipmentId || params?.id || "");
      const arr = s.shipments.get(scope.key);
      if (!id || !Array.isArray(arr)) return { ok: false, error: "not_found" };
      const idx = arr.findIndex(x => x.id === id);
      if (idx < 0) return { ok: false, error: "not_found" };
      arr.splice(idx, 1);
      scSave();
      return { ok: true, result: { removed: 1 } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 2. Supply network / BOM — node graph supplier→warehouse→customer ─
  registerLensAction("supplychain", "networkSet", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const nodes = Array.isArray(params?.nodes) ? params.nodes.slice(0, 200).map(n => ({
        id: scClean(n?.id) || scId("node"),
        label: scClean(n?.label) || "Node",
        kind: ["supplier", "warehouse", "factory", "customer"].includes(n?.kind) ? n.kind : "warehouse",
        location: scClean(n?.location),
        capacity: scNum(n?.capacity),
      })) : [];
      const ids = new Set(nodes.map(n => n.id));
      const edges = Array.isArray(params?.edges) ? params.edges.slice(0, 400)
        .filter(e => ids.has(e?.from) && ids.has(e?.to))
        .map(e => ({ from: e.from, to: e.to, leadTimeDays: scNum(e?.leadTimeDays, 7), volume: scNum(e?.volume) })) : [];
      s.network.set(scope.key, { nodes, edges });
      scSave();
      return { ok: true, result: { nodeCount: nodes.length, edgeCount: edges.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "networkGraph", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const net = s.network.get(scope.key) || { nodes: [], edges: [] };
      const { nodes, edges } = net;
      // Build a supplier-rooted tree for TreeDiagram + map markers + critical-path tier.
      const outgoing = new Map();
      const indeg = new Map();
      for (const n of nodes) { outgoing.set(n.id, []); indeg.set(n.id, 0); }
      for (const e of edges) { if (outgoing.has(e.from)) outgoing.get(e.from).push(e); if (indeg.has(e.to)) indeg.set(e.to, indeg.get(e.to) + 1); }
      const TONE = { supplier: "info", factory: "warn", warehouse: "default", customer: "good" };
      const byId = new Map(nodes.map(n => [n.id, n]));
      const seen = new Set();
      const buildTree = (id, depth) => {
        const n = byId.get(id); if (!n || depth > 8 || seen.has(id)) return null;
        seen.add(id);
        return {
          id: n.id, label: `${n.label} (${n.kind})`,
          detail: n.location || (n.capacity ? `cap ${n.capacity}` : ""),
          tone: TONE[n.kind] || "default",
          children: (outgoing.get(id) || []).map(e => buildTree(e.to, depth + 1)).filter(Boolean),
        };
      };
      const roots = nodes.filter(n => (indeg.get(n.id) || 0) === 0);
      const tree = roots.map(r => buildTree(r.id, 0)).filter(Boolean);
      // Longest cumulative lead-time path = critical path.
      const memo = new Map();
      const longest = (id, guard) => {
        if (memo.has(id)) return memo.get(id);
        if (guard.has(id)) return 0;
        guard.add(id);
        let best = 0;
        for (const e of (outgoing.get(id) || [])) best = Math.max(best, e.leadTimeDays + longest(e.to, guard));
        guard.delete(id);
        memo.set(id, best);
        return best;
      };
      const criticalLeadTime = roots.length ? Math.max(0, ...roots.map(r => longest(r.id, new Set()))) : 0;
      const markers = nodes.map(n => {
        const g = geoFor(n.location || n.label);
        return { id: n.id, lat: g?.[0], lon: g?.[1], label: n.label, value: n.capacity, tone: TONE[n.kind] || "default" };
      }).filter(m => Number.isFinite(m.lat));
      return {
        ok: true,
        result: {
          tree, markers,
          counts: {
            supplier: nodes.filter(n => n.kind === "supplier").length,
            factory: nodes.filter(n => n.kind === "factory").length,
            warehouse: nodes.filter(n => n.kind === "warehouse").length,
            customer: nodes.filter(n => n.kind === "customer").length,
          },
          edgeCount: edges.length,
          criticalLeadTime,
          orphans: nodes.filter(n => (indeg.get(n.id) || 0) === 0 && (outgoing.get(n.id) || []).length === 0).map(n => n.label),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 2b. Saved network, raw — the editors reload what networkSet saved ─
  registerLensAction("supplychain", "networkGet", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const stored = s.network.get(scope.key);
      const net = stored || { nodes: [], edges: [] };
      return { ok: true, result: { nodes: net.nodes, edges: net.edges, saved: !!stored } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 3. Multi-echelon inventory optimization across warehouses ────────
  registerLensAction("supplychain", "multiEchelonOptimize", (ctx, _artifact, params) => {
    try {
      const echelons = Array.isArray(params?.echelons) ? params.echelons : [];
      if (echelons.length === 0) return { ok: true, result: { message: "Add warehouse echelons (location, dailyDemand, leadTimeDays, currentStock) to optimize." } };
      const zRaw = params?.serviceLevelZ;
      if (zRaw !== undefined && zRaw !== null && zRaw !== "") {
        const zTry = Number(zRaw);
        if (!Number.isFinite(zTry) || zTry < 0 || zTry > 5) {
          return { ok: true, result: { message: "Service level Z must be a number from 0 to 5." } };
        }
      }
      for (const ec of echelons) {
        const where = scClean(ec?.location) || "Echelon";
        for (const [key, min] of [["dailyDemand", 0], ["leadTimeDays", 0], ["currentStock", 0], ["demandStdDev", 0]]) {
          const raw = ec?.[key];
          if (raw === undefined || raw === null || raw === "") continue;
          const n = Number(raw);
          if (!Number.isFinite(n) || n < min) {
            return { ok: true, result: { message: `${where} ${key} must be a number of at least ${min}.` } };
          }
        }
      }
      const Z = scNum(params?.serviceLevelZ, 1.65); // ~95% service level
      const analyzed = echelons.map(ec => {
        const demand = Math.max(0, scNum(ec?.dailyDemand, 1));
        const leadTime = Math.max(1, scNum(ec?.leadTimeDays, 7));
        const sigma = Math.max(0, scNum(ec?.demandStdDev, demand * 0.3));
        const current = Math.max(0, scNum(ec?.currentStock));
        // Echelon safety stock = Z * sigma * sqrt(leadTime).
        const safetyStock = Math.ceil(Z * sigma * Math.sqrt(leadTime));
        const reorderPoint = Math.ceil(demand * leadTime + safetyStock);
        const cycleStock = Math.ceil(demand * leadTime);
        return {
          location: scClean(ec?.location) || "Echelon",
          tier: scClean(ec?.tier) || "regional",
          dailyDemand: demand, leadTimeDays: leadTime,
          currentStock: current, cycleStock, safetyStock, reorderPoint,
          targetStock: cycleStock + safetyStock,
          daysOfStock: demand > 0 ? Math.round(current / demand) : 999,
          imbalance: current - (cycleStock + safetyStock),
          needsReplenish: current <= reorderPoint,
        };
      });
      // Network rebalance: move excess from over-stocked to deficit nodes.
      const surplus = analyzed.filter(a => a.imbalance > 0).sort((a, b) => b.imbalance - a.imbalance);
      const deficit = analyzed.filter(a => a.imbalance < 0).sort((a, b) => a.imbalance - b.imbalance);
      const transfers = [];
      let si = 0;
      for (const d of deficit) {
        let need = -d.imbalance;
        while (need > 0 && si < surplus.length) {
          const src = surplus[si];
          const move = Math.min(need, src.imbalance);
          if (move > 0) {
            transfers.push({ from: src.location, to: d.location, units: move });
            src.imbalance -= move; need -= move;
          }
          if (src.imbalance <= 0) si++;
        }
      }
      return {
        ok: true,
        result: {
          echelons: analyzed,
          totalSafetyStock: analyzed.reduce((s, a) => s + a.safetyStock, 0),
          totalTargetStock: analyzed.reduce((s, a) => s + a.targetStock, 0),
          needsReplenish: analyzed.filter(a => a.needsReplenish).length,
          rebalanceTransfers: transfers,
          serviceLevelZ: Z,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 4. What-if scenario planning — disruption + alternate sourcing ───
  // The disruption table and the per-source evaluation live at module
  // scope so scenarioList can re-derive a stored scenario's options from
  // its stored inputs at read time (see the recompute note there) through
  // exactly the code the simulator runs — one implementation, two callers.
  const SCENARIO_DISRUPTIONS = {
    none: { lead: 1, demand: 1, cost: 1 },
    port_closure: { lead: 2.2, demand: 1, cost: 1.15 },
    supplier_failure: { lead: 1.8, demand: 1, cost: 1.35 },
    demand_spike: { lead: 1, demand: 1.6, cost: 1.1 },
    transport_strike: { lead: 1.7, demand: 1, cost: 1.25 },
    material_shortage: { lead: 1.4, demand: 1, cost: 1.5 },
  };
  function evalScenarioSource(d, baseDemand, onHand, lead, cost, label) {
    const effLead = Math.ceil(lead * d.lead);
    const effDemand = baseDemand * d.demand;
    const effCost = cost * d.cost;
    const demandDuringLead = effDemand * effLead;
    const stockoutUnits = Math.max(0, demandDuringLead - onHand);
    const daysToStockout = effDemand > 0 ? Math.floor(onHand / effDemand) : 999;
    return {
      source: label,
      effectiveLeadTimeDays: effLead,
      effectiveUnitCost: Math.round(effCost * 100) / 100,
      demandDuringLead: Math.round(demandDuringLead),
      projectedStockoutUnits: Math.round(stockoutUnits),
      daysToStockout,
      // Replenishing covers the projected stockout, not the whole lead
      // period's demand — price the units that actually run out.
      replenishCost: Math.round(stockoutUnits * effCost),
      stocksOut: stockoutUnits > 0,
    };
  }
  registerLensAction("supplychain", "scenarioSimulate", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const baseDemand = Math.max(0, scNum(params?.baseDailyDemand, 100));
      const baseLeadTime = Math.max(1, scNum(params?.baseLeadTimeDays, 14));
      const baseUnitCost = Math.max(0, scNum(params?.baseUnitCost, 10));
      const onHand = Math.max(0, scNum(params?.currentStock, baseDemand * baseLeadTime));
      const disruption = scClean(params?.disruption) || "none";
      // Disruption multipliers: lead-time inflation, demand shock, cost shock
      // (SCENARIO_DISRUPTIONS at module scope, shared with scenarioList's
      // read-time recompute).
      const d = SCENARIO_DISRUPTIONS[disruption] || SCENARIO_DISRUPTIONS.none;
      // NOTE: no Math.max(1, …) floor here — a 0 default must stay 0 so the
      // `altLeadTime > 0` gate below skips a phantom alternate source when the
      // caller supplies none (the floor made every scenario fabricate a magic
      // 1-day alternate that always won the ranking).
      const altLeadTime = Math.max(0, scNum(params?.altLeadTimeDays, 0));
      const altUnitCost = Math.max(0, scNum(params?.altUnitCost, 0));
      const primary = evalScenarioSource(d, baseDemand, onHand, baseLeadTime, baseUnitCost, "Primary source");
      const options = [primary];
      if (altLeadTime > 0) options.push(evalScenarioSource(d, baseDemand, onHand, altLeadTime, altUnitCost || baseUnitCost, "Alternate source"));

      // Rank by projected stockout first; break ties on lead-demand exposure
      // (demand during lead × effective unit cost). replenishCost cannot be
      // the tie-break: it prices only the stockout units, so it is 0 for
      // every source that does not stock out and the ranking would degenerate
      // to insertion order — an explicit alternate could never win a
      // no-stockout comparison.
      const ranked = [...options].sort((a, b) =>
        (a.projectedStockoutUnits - b.projectedStockoutUnits) ||
        ((a.demandDuringLead * a.effectiveUnitCost) - (b.demandDuringLead * b.effectiveUnitCost)));
      const scenario = {
        id: scId("scn"), name: scClean(params?.name) || `${disruption} scenario`,
        disruption, baseDemand, baseLeadTime, baseUnitCost, onHand,
        // The alternate's terms ride the record so scenarioList's read-time
        // recompute can re-derive the alternate option too; absent for
        // records stored before this field existed (their stored options
        // are then re-derived for the primary and kept as stored beyond).
        altLeadTime: altLeadTime > 0 ? altLeadTime : undefined,
        altUnitCost: altLeadTime > 0 ? (altUnitCost || baseUnitCost) : undefined,
        options, recommendation: ranked[0]?.source,
        resilient: !ranked[0]?.stocksOut, createdAt: Date.now(),
      };
      const arr = scArr(s, s.scenarios, scope.key);
      arr.unshift(scenario);
      if (arr.length > 50) arr.length = 50;
      scSave();
      return { ok: true, result: scenario };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "scenarioList", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      // Read-time recompute: a stored scenario's options were priced when
      // the record was created, under whatever pricing rule then stood —
      // a record saved before the replenish-pricing correction still
      // carries the superseded figure (the standing card's $35,650). The
      // record's stored inputs fully determine its options, so re-derive
      // them here through the simulator's own evaluation: pre-correction
      // records read at today's pricing, current records recompute
      // identically, and the stored record itself is never rewritten by
      // a read. A record without stored inputs keeps its stored options.
      const scenarios = scArr(s, s.scenarios, scope.key).map((sc) => {
        if (!sc || typeof sc !== "object") return sc;
        const { baseDemand, baseLeadTime, baseUnitCost, onHand } = sc;
        if (![baseDemand, baseLeadTime, baseUnitCost, onHand].every((v) => Number.isFinite(Number(v)))) return sc;
        const d = SCENARIO_DISRUPTIONS[sc.disruption] || SCENARIO_DISRUPTIONS.none;
        const options = [evalScenarioSource(d, Number(baseDemand), Number(onHand), Number(baseLeadTime), Number(baseUnitCost), "Primary source")];
        const storedAlt = Array.isArray(sc.options) ? sc.options[1] : undefined;
        if (Number(sc.altLeadTime) > 0) {
          options.push(evalScenarioSource(d, Number(baseDemand), Number(onHand), Number(sc.altLeadTime), Number(sc.altUnitCost) || Number(baseUnitCost), "Alternate source"));
        } else if (storedAlt && Number.isFinite(Number(storedAlt.effectiveLeadTimeDays)) && Number.isFinite(Number(storedAlt.effectiveUnitCost))) {
          // Pre-alt-fields record: the alternate's effective terms are the
          // stored option's own outputs, and the disruption multipliers
          // are already inside them (effective = base × multiplier, with
          // the cost rounded to cents at storage) — re-derive through the
          // neutral multiplier so the alternate is repriced, not dropped.
          options.push(evalScenarioSource(SCENARIO_DISRUPTIONS.none, Number(baseDemand), Number(onHand), Number(storedAlt.effectiveLeadTimeDays), Number(storedAlt.effectiveUnitCost), "Alternate source"));
        }
        const ranked = [...options].sort((a, b) =>
          (a.projectedStockoutUnits - b.projectedStockoutUnits) ||
          ((a.demandDuringLead * a.effectiveUnitCost) - (b.demandDuringLead * b.effectiveUnitCost)));
        return { ...sc, options, recommendation: ranked[0]?.source, resilient: !ranked[0]?.stocksOut };
      });
      return { ok: true, result: { scenarios } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "scenarioDelete", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      if (!s.scenarios.has(scope.key)) return { ok: true, result: { removed: 0 } };
      const arr = s.scenarios.get(scope.key);
      const before = arr.length;
      s.scenarios.set(scope.key, arr.filter(x => x.id !== params?.scenarioId));
      scSave();
      return { ok: true, result: { removed: before - s.scenarios.get(scope.key).length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 5. Better forecasting — seasonality + exponential smoothing ──────
  registerLensAction("supplychain", "seasonalForecast", (ctx, _artifact, params) => {
    try {
      const history = Array.isArray(params?.history) ? params.history : [];
      const values = history.map(h => (typeof h === "object" ? scNum(h?.demand ?? h?.value) : scNum(h)));
      if (values.length < 4) return { ok: true, result: { message: "Need 4+ data points for seasonal forecasting." } };
      if (params?.seasonLength !== undefined && params?.seasonLength !== null && params?.seasonLength !== "") {
        const sLen = Number(params.seasonLength);
        if (!Number.isFinite(sLen) || sLen < 2) {
          return { ok: true, result: { message: "Season length must be a number of at least 2." } };
        }
      }
      const n = values.length;
      const periods = Math.max(2, Math.min(scNum(params?.seasonLength, 4), Math.floor(n / 2)));
      const alpha = Math.min(0.95, Math.max(0.05, scNum(params?.alpha, 0.4)));   // level
      const beta = Math.min(0.95, Math.max(0.01, scNum(params?.beta, 0.15)));    // trend
      const gamma = Math.min(0.95, Math.max(0.01, scNum(params?.gamma, 0.25)));  // seasonal
      // Holt-Winters additive triple exponential smoothing.
      const seasonAvg = [];
      const cycles = Math.floor(n / periods);
      for (let c = 0; c < cycles; c++) {
        let sum = 0;
        for (let i = 0; i < periods; i++) sum += values[c * periods + i];
        seasonAvg.push(sum / periods);
      }
      let level = seasonAvg[0];
      let trend = (seasonAvg[Math.min(1, cycles - 1)] - seasonAvg[0]) / periods;
      const seasonal = [];
      for (let i = 0; i < periods; i++) {
        let acc = 0;
        for (let c = 0; c < cycles; c++) acc += values[c * periods + i] - seasonAvg[c];
        seasonal[i] = acc / cycles;
      }
      const fitted = [];
      for (let i = 0; i < n; i++) {
        const si = i % periods;
        const predicted = level + trend + seasonal[si];
        fitted.push(Math.round(predicted));
        const lastLevel = level;
        level = alpha * (values[i] - seasonal[si]) + (1 - alpha) * (level + trend);
        trend = beta * (level - lastLevel) + (1 - beta) * trend;
        seasonal[si] = gamma * (values[i] - level) + (1 - gamma) * seasonal[si];
      }
      // Mean absolute percentage error over the fit.
      let mape = 0, cnt = 0;
      for (let i = periods; i < n; i++) {
        if (values[i] !== 0) { mape += Math.abs((values[i] - fitted[i]) / values[i]); cnt++; }
      }
      mape = cnt > 0 ? Math.round((mape / cnt) * 1000) / 10 : 0;
      const horizon = Math.max(1, Math.min(scNum(params?.horizon, periods), 12));
      const forecast = [];
      for (let h = 1; h <= horizon; h++) {
        const si = (n + h - 1) % periods;
        forecast.push({
          period: `+${h}`,
          predicted: Math.max(0, Math.round(level + h * trend + seasonal[si])),
          confidence: h <= periods ? (h <= periods / 2 ? "high" : "medium") : "low",
        });
      }
      return {
        ok: true,
        result: {
          method: "holt-winters-additive",
          seasonLength: periods, alpha, beta, gamma,
          mapePct: mape,
          accuracy: mape <= 10 ? "excellent" : mape <= 20 ? "good" : mape <= 35 ? "fair" : "poor",
          trend: trend > 0.5 ? "increasing" : trend < -0.5 ? "decreasing" : "stable",
          seasonalIndices: seasonal.map(v => Math.round(v * 10) / 10),
          fitted, forecast,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 6. Alerts / exceptions dashboard ────────────────────────────────
  registerLensAction("supplychain", "exceptionScan", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      // Untouched scan: with BOTH supplied inputs empty there is nothing
      // supplied to judge, so the scan declines explicitly — the same
      // empty-input shape spendAnalysis gives — instead of returning an
      // all-clear result on no input. (The panel's mount scan passes
      // stateOnly, below, when it wants the live-STATE half alone.)
      const suppliedInventory = Array.isArray(params?.inventory) ? params.inventory : [];
      const suppliedSuppliers = Array.isArray(params?.suppliers) ? params.suppliers : [];
      if (suppliedInventory.length === 0 && suppliedSuppliers.length === 0 && params?.stateOnly !== true) {
        return { ok: true, result: { emptyInput: true, message: "Add inventory or supplier rows to scan for exceptions.", alerts: [], critical: 0, warning: 0, byKind: {}, rows: [], ropModel: "A supplied reorder point is used as given; a row without one derives ROP = daily demand × lead time × 1.5 (0.5 safety factor — the inventory optimizer's rule)." } };
      }
      const now = Date.now();
      const alerts = [];
      const rows = [];
      // Stockouts / low-stock from supplied inventory rows.
      const inventory = Array.isArray(params?.inventory) ? params.inventory : [];
      for (const it of inventory) {
        const cur = scNum(it?.currentStock);
        // A row without a reorder point derives one by the inventory
        // optimizer's disclosed rule — demand during lead + 0.5·d·L safety
        // stock (d·L × 1.5) — never a silent second model.
        const ropDerived = it?.reorderPoint == null || !Number.isFinite(Number(it.reorderPoint));
        const rop = ropDerived
          ? Math.ceil(scNum(it?.dailyDemand) * scNum(it?.leadTimeDays, 7) * 1.5)
          : Number(it.reorderPoint);
        const dd = scNum(it?.dailyDemand);
        // Every supplied row's judgment is printed with the scan result —
        // the ROP it was judged against (and whether that ROP was derived)
        // — not only the rows that breach: a stockout or a comfortable row
        // otherwise shows no number at all.
        rows.push({ name: scClean(it?.name) || "item", currentStock: cur, rop, ropDerived });
        if (cur <= 0) alerts.push({ id: scId("alx"), severity: "critical", kind: "stockout", subject: scClean(it?.name) || "item", message: `${scClean(it?.name) || "Item"} is out of stock`, detail: dd > 0 ? `${dd}/day demand unmet` : "" });
        else if (rop > 0 && cur <= rop) alerts.push({ id: scId("alx"), severity: "warning", kind: "low_stock", subject: scClean(it?.name) || "item", message: `${scClean(it?.name) || "Item"} below reorder point`, detail: ropDerived ? `${cur} on hand vs ROP ${rop} (derived: demand × lead × 1.5)` : `${cur} on hand vs ROP ${rop}` });
      }
      // Late / exception shipments from STATE.
      for (const sh of scArr(s, s.shipments, scope.key)) {
        if (sh.status === "delivered") continue;
        if (sh.status === "exception") alerts.push({ id: scId("alx"), severity: "critical", kind: "shipment_exception", subject: sh.reference, message: `Shipment ${sh.reference} flagged exception`, detail: `${sh.origin || "?"} -> ${sh.destination || "?"}` });
        else if (now > sh.etaAt) { const lateDays = Math.round((now - sh.etaAt) / 86400000); alerts.push({ id: scId("alx"), severity: lateDays > 5 ? "critical" : "warning", kind: "late_shipment", subject: sh.reference, message: `Shipment ${sh.reference} is ${lateDays}d late`, detail: `carrier ${sh.carrier}` }); }
      }
      // At-risk suppliers from supplied supplier scores.
      const suppliers = Array.isArray(params?.suppliers) ? params.suppliers : [];
      for (const sup of suppliers) {
        const q = scNum(sup?.qualityScore, 70), del = scNum(sup?.onTimePercent, 80);
        if (q < 50 || del < 60) alerts.push({ id: scId("alx"), severity: "warning", kind: "at_risk_supplier", subject: scClean(sup?.name) || "supplier", message: `${scClean(sup?.name) || "Supplier"} performance at risk`, detail: `quality ${q}, on-time ${del}%` });
      }
      // Overdue work orders.
      for (const wo of scArr(s, s.workOrders, scope.key)) {
        if (wo.stage === "received" || wo.stage === "closed") continue;
        if (wo.dueAt && now > wo.dueAt) alerts.push({ id: scId("alx"), severity: "warning", kind: "overdue_po", subject: wo.poNumber || wo.id, message: `PO ${wo.poNumber || wo.id} overdue at stage ${wo.stage}`, detail: scClean(wo.item) });
      }
      const order = { critical: 0, warning: 1, info: 2 };
      alerts.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
      const critical = alerts.filter(a => a.severity === "critical").length;
      const warning = alerts.filter(a => a.severity === "warning").length;
      // On request, persist the inventory/supplier half of this scan so the
      // control tower (exceptionLatest) shows the same exception system the
      // Planner computed — scan results used to die inside the scan panel.
      // Shipment/PO alerts stay live from STATE and are never snapshotted.
      if (params?.persist === true) {
        const scannedKinds = ["stockout", "low_stock", "at_risk_supplier"];
        const scannedAlerts = alerts.filter(a => scannedKinds.includes(a.kind));
        s.exceptionScans.set(scope.key, {
          scannedAt: now,
          alerts: scannedAlerts,
          critical: scannedAlerts.filter(a => a.severity === "critical").length,
          warning: scannedAlerts.filter(a => a.severity === "warning").length,
          inventoryRows: inventory.length,
          supplierRows: suppliers.length,
          rows,
        });
        scSave();
      }
      return {
        ok: true,
        result: {
          alerts,
          critical,
          warning,
          byKind: alerts.reduce((m, a) => { m[a.kind] = (m[a.kind] || 0) + 1; return m; }, {}),
          rows,
          ropModel: "A supplied reorder point is used as given; a row without one derives ROP = daily demand × lead time × 1.5 (0.5 safety factor — the inventory optimizer's rule).",
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // The tower's read of the last persisted inventory/supplier scan (see
  // exceptionScan's persist). Returns scan: null until a scan is persisted.
  registerLensAction("supplychain", "exceptionLatest", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      return { ok: true, result: { scan: s.exceptionScans.get(scope.key) || null } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 7. Order → PO → receipt workflow automation ─────────────────────
  const WO_STAGES = ["requisition", "approved", "ordered", "shipped", "received", "closed"];
  // PO numbers are unique across every scope (personal + each org): the old
  // per-scope counter made every store's first PO "PO-1000", so a team PO
  // and a personal PO shared a number. The sequence lives on the lens
  // state, seeded from the highest number already issued so existing
  // stores keep their numbers and no number is ever reissued.
  function nextPoNumber(s) {
    if (typeof s.poSeq !== "number") {
      s.poSeq = 999;
      for (const arr of s.workOrders.values()) {
        for (const wo of arr) {
          const m = /^PO-(\d+)$/.exec(wo?.poNumber || "");
          if (m) s.poSeq = Math.max(s.poSeq, Number(m[1]));
        }
      }
    }
    s.poSeq += 1;
    return `PO-${s.poSeq}`;
  }
  registerLensAction("supplychain", "workOrderCreate", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const arr = scArr(s, s.workOrders, scope.key);
      // Junk or negative numbers are refused, not quietly turned into 1 or 0.
      let qty = 1;
      if (params?.quantity !== undefined && params.quantity !== "") {
        qty = Number(params.quantity);
        if (typeof params.quantity === "boolean" || !Number.isFinite(qty) || qty <= 0) return { ok: false, error: "Quantity must be a number above 0" };
      }
      let unitCost = 0;
      if (params?.unitCost !== undefined && params.unitCost !== "") {
        unitCost = Number(params.unitCost);
        if (typeof params.unitCost === "boolean" || !Number.isFinite(unitCost) || unitCost < 0) return { ok: false, error: "Unit cost must be zero or more" };
      }
      const skuIn = scClean(params?.sku);
      const stockItem = skuIn ? findSku(scActor(ctx), skuIn) : null;
      const now = Date.now();
      const wo = {
        id: scId("wo"),
        poNumber: scClean(params?.poNumber) || nextPoNumber(s),
        item: scClean(params?.item) || (stockItem ? stockItem.name : "") || "Item",
        sku: skuIn || null,
        supplier: scClean(params?.supplier),
        category: scClean(params?.category),
        quantity: qty, unitCost, totalCost: Math.round(qty * unitCost * 100) / 100,
        stage: "requisition",
        createdAt: now,
        dueAt: now + Math.max(1, scNum(params?.leadTimeDays, 14)) * 86400000,
        receivedQty: 0,
        receipts: [],
        history: [{ at: now, stage: "requisition", by: scActor(ctx) }],
      };
      arr.unshift(wo); scSave();
      return { ok: true, result: { workOrder: wo } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "workOrderAdvance", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const arr = scArr(s, s.workOrders, scope.key);
      const wo = arr.find(x => x.id === params?.workOrderId);
      if (!wo) return { ok: false, error: "work order not found" };
      const target = params?.stage && WO_STAGES.includes(params.stage)
        ? params.stage
        : WO_STAGES[Math.min(WO_STAGES.indexOf(wo.stage) + 1, WO_STAGES.length - 1)];
      const curIdx = WO_STAGES.indexOf(wo.stage);
      const tgtIdx = WO_STAGES.indexOf(target);
      if (tgtIdx < curIdx) return { ok: false, error: "cannot move work order backward" };
      // "received" and "closed" follow what actually arrived: Receive records
      // the quantity and adds it to stock, then the order moves itself.
      if (target === "received" && (wo.receivedQty || 0) < wo.quantity) return { ok: false, error: `Use Receive to record what arrived (${wo.quantity - (wo.receivedQty || 0)} still to come). Marking it received without counting would add nothing to stock.` };
      if (target === "closed" && (wo.receivedQty || 0) < wo.quantity && wo.stage !== "closed") return { ok: false, error: "Receive the rest of this order before closing it" };
      wo.stage = target;
      wo.history.push({ at: Date.now(), stage: target, by: scActor(ctx) });
      if (target === "approved") { wo.approvedBy = scActor(ctx); wo.approvedAt = Date.now(); }
      scSave();
      return { ok: true, result: { workOrder: wo } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Receiving adds what arrived to the one stock store and registers a lot.
  // Partial receipts leave the order open at its current stage.
  registerLensAction("supplychain", "poReceive", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const arr = scArr(s, s.workOrders, scope.key);
      const wo = arr.find(x => x.id === params?.workOrderId);
      if (!wo) return { ok: false, error: "purchase order not found" };
      if (wo.stage === "requisition" || wo.stage === "approved") return { ok: false, error: `${wo.poNumber} has not been ordered yet; mark it ordered first` };
      const remaining = wo.quantity - (wo.receivedQty || 0);
      if (remaining <= 0) return { ok: false, error: `${wo.poNumber} is fully received` };
      const qty = qtyOrNull(params?.quantity);
      if (qty == null || qty <= 0) return { ok: false, error: "Quantity received must be a number above 0" };
      if (qty > remaining) return { ok: false, error: `Only ${remaining} are still to come on ${wo.poNumber}` };
      const sku = scClean(params?.sku) || wo.sku;
      if (!sku) return { ok: false, error: "Choose which stock item this adds to (SKU)" };
      const userId = scActor(ctx);
      if (!stockList(userId)) return { ok: false, error: "state unavailable" };
      const lotNumber = scClean(params?.lot, 80) || `${wo.poNumber}-${(wo.receipts?.length || 0) + 1}`;
      const mfg = globalThis._concordSTATE.manufacturingLens;
      if (!(mfg.lots instanceof Map)) mfg.lots = new Map();
      if (!mfg.lots.has(userId)) mfg.lots.set(userId, []);
      const lots = mfg.lots.get(userId);
      if (lots.some((l) => l.lotNumber === lotNumber)) return { ok: false, error: `Lot ${lotNumber} already exists; use another lot number` };
      const item = ensureSku(userId, sku, { name: wo.item, kind: "raw_material" });
      const before = item.onHand;
      // Weighted-average cost, so the BOM roll-up follows what was really paid.
      if (wo.unitCost > 0) item.unitCost = Math.round(((before * (item.unitCost || 0) + qty * wo.unitCost) / (before + qty)) * 10000) / 10000;
      item.onHand = before + qty;
      lots.push({ id: scId("lot"), lotNumber, material: item.name, sku, kind: "raw_material", quantity: qty, supplier: wo.supplier || null, workOrderId: null, poNumber: wo.poNumber, parentLots: [], createdAt: new Date().toISOString() });
      wo.sku = wo.sku || sku;
      wo.receivedQty = (wo.receivedQty || 0) + qty;
      (wo.receipts = wo.receipts || []).push({ at: Date.now(), quantity: qty, lot: lotNumber, sku, by: userId });
      if (wo.receivedQty >= wo.quantity) { wo.stage = "received"; wo.history.push({ at: Date.now(), stage: "received", by: userId }); }
      scSave();
      return { ok: true, result: { workOrder: wo, stock: { sku, before, after: item.onHand }, lot: lotNumber, open: wo.receivedQty < wo.quantity } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Items at or under their reorder point, with a quantity that would bring
  // them back to it, and the supplier they were last received from.
  registerLensAction("supplychain", "reorderSuggestions", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const userId = scActor(ctx);
      const list = stockList(userId) || [];
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const pos = scArr(s, s.workOrders, scope.key);
      const suggestions = [];
      for (const it of list) {
        if (!(it.reorderPoint > 0)) continue;
        const available = it.onHand - it.allocated;
        if (available > it.reorderPoint) continue;
        const open = pos.filter((w) => w.sku === it.sku && w.stage !== "received" && w.stage !== "closed").reduce((t, w) => t + (w.quantity - (w.receivedQty || 0)), 0);
        const need = Math.round((it.reorderPoint - available - open) * 10000) / 10000;
        const last = pos.find((w) => w.sku === it.sku && w.supplier);
        suggestions.push({ sku: it.sku, name: it.name, available, reorderPoint: it.reorderPoint, onOrder: open, quantity: need > 0 ? need : 0, supplier: last?.supplier || null, unitCost: it.unitCost || 0 });
      }
      return { ok: true, result: { suggestions: suggestions.filter((x) => x.quantity > 0) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // Purchase order PDF for one saved order. A printout, not a signed contract.
  registerLensAction("supplychain", "poPdf", async (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const wo = scArr(s, s.workOrders, scope.key).find((x) => x.id === params?.workOrderId || x.poNumber === params?.workOrderId);
      if (!wo) return { ok: false, error: "purchase order not found" };
      const buf = await buildPurchaseOrderPdf({ po: wo });
      return { ok: true, result: { fileName: `purchase-order-${String(wo.poNumber).replace(/[^A-Za-z0-9]+/g, "-")}.pdf`, mime: "application/pdf", base64: buf.toString("base64") } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "workOrderList", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      const arr = scArr(s, s.workOrders, scope.key);
      const now = Date.now();
      const me = scActor(ctx);
      const who = (id) => (!id || id === "anon" ? null : id === me ? "you" : (displayName(id) || "a teammate"));
      const workOrders = arr.map(wo => ({
        ...wo,
        // People by name, never by account id.
        history: (Array.isArray(wo.history) ? wo.history : []).map((h) => ({ at: h.at, stage: h.stage, byName: who(h.by) })),
        overdue: wo.stage !== "received" && wo.stage !== "closed" && wo.dueAt && now > wo.dueAt,
        progressPct: Math.round((WO_STAGES.indexOf(wo.stage) / (WO_STAGES.length - 1)) * 100),
      }));
      const byStage = WO_STAGES.reduce((m, st) => { m[st] = workOrders.filter(w => w.stage === st).length; return m; }, {});
      return {
        ok: true,
        result: {
          workOrders, byStage, stages: WO_STAGES,
          openValue: workOrders.filter(w => w.stage !== "received" && w.stage !== "closed").reduce((s2, w) => s2 + w.totalCost, 0),
          overdueCount: workOrders.filter(w => w.overdue).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "workOrderDelete", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const id = String(params?.workOrderId || params?.id || "");
      const arr = s.workOrders.get(scope.key);
      if (!id || !Array.isArray(arr)) return { ok: false, error: "not_found" };
      const idx = arr.findIndex(x => x.id === id);
      if (idx < 0) return { ok: false, error: "not_found" };
      arr.splice(idx, 1);
      scSave();
      return { ok: true, result: { removed: 1 } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 8. Cost / spend analytics — supplier-spend breakdown ─────────────
  registerLensAction("supplychain", "spendAnalytics", (ctx, _artifact, params) => {
    try {
      const s = scState(); if (!s) return { ok: false, error: "state unavailable" };
      const scope = scScope(ctx, params, null);
      if (!scope.ok) return scope;
      // Aggregate spend from supplied orders + STATE work orders.
      const rows = [];
      for (const o of (Array.isArray(params?.orders) ? params.orders : [])) {
        for (const key of ["quantity", "unitCost"]) {
          const raw = o?.[key];
          if (raw === undefined || raw === null || raw === "") continue;
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0) {
            return { ok: true, result: { message: `${key} must be a number that is 0 or more.`, totalSpend: 0, bySupplier: [], byCategory: [] } };
          }
        }
        const total = scNum(o?.totalCost, scNum(o?.quantity) * scNum(o?.unitCost));
        if (total > 0) rows.push({ supplier: scClean(o?.supplier) || "Unknown", category: scClean(o?.category) || "Uncategorized", amount: total });
      }
      for (const wo of scArr(s, s.workOrders, scope.key)) {
        if (wo.totalCost > 0) rows.push({ supplier: wo.supplier || "Unknown", category: scClean(wo.category) || "Procurement", amount: wo.totalCost });
      }
      if (rows.length === 0) return { ok: true, result: { message: "Add orders or work orders with cost to analyze spend.", totalSpend: 0, bySupplier: [], byCategory: [] } };
      const totalSpend = rows.reduce((sum, r) => sum + r.amount, 0);
      const group = (key) => {
        const m = new Map();
        for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + r.amount);
        return [...m.entries()]
          .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100, sharePct: Math.round((amount / totalSpend) * 1000) / 10 }))
          .sort((a, b) => b.amount - a.amount);
      };
      const bySupplier = group("supplier");
      const byCategory = group("category");
      // Pareto: how many suppliers cover 80% of spend.
      let cum = 0, paretoCount = 0;
      for (const sup of bySupplier) { cum += sup.amount; paretoCount++; if (cum >= totalSpend * 0.8) break; }
      return {
        ok: true,
        result: {
          totalSpend: Math.round(totalSpend * 100) / 100,
          lineItems: rows.length,
          supplierCount: bySupplier.length,
          bySupplier, byCategory,
          topSupplier: bySupplier[0] || null,
          avgLineItem: Math.round((totalSpend / rows.length) * 100) / 100,
          paretoSupplierCount: paretoCount,
          paretoConcentration: bySupplier.length > 0 ? Math.round((paretoCount / bySupplier.length) * 100) : 0,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── 9. Org lifecycle — planner/buyer/analyst collaboration ───────────
  // Firm/department rows still live in world-organizations.js. Supply-chain
  // access does not: orgJoin records a pending request, orgApprove or a
  // planner invite writes an analyst grant, and orgSetRole is what turns
  // that into a buyer or planner. Only "firm" and "department" are offered
  // here. Guilds and the other social types stay on the world join route.
  const SC_ORG_TYPES = new Set(["firm", "department"]);

  registerLensAction("supplychain", "orgCreate", (ctx, _artifact, params) => {
    try {
      const leaderId = scActor(ctx);
      const type = SC_ORG_TYPES.has(params?.type) ? params.type : "firm";
      const name = scClean(params?.name, 120);
      if (!name) return { ok: false, error: "name_required" };
      const res = createOrganization(ctx?.db, {
        name, type, leaderId,
        description: scClean(params?.description, 500),
        districtId: params?.districtId ? scClean(params.districtId, 100) : null,
        purpose: scClean(params?.purpose, 300),
      });
      if (!res.ok) return res;
      return { ok: true, result: { organization: res.organization, role: "planner", orgRole: "leader" } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgJoin", (ctx, _artifact, params) => {
    try {
      const userId = scActor(ctx);
      const orgId = scClean(params?.orgId, 100);
      if (!orgId) return { ok: false, error: "orgId_required" };
      const org = getOrganization(ctx?.db, orgId);
      if (!org) return { ok: false, error: "org_not_found" };
      if (!SC_ORG_TYPES.has(org.type)) return { ok: false, error: "not_a_supplychain_org" };
      if (org.leaderId === userId || readGrant(ctx?.db, orgId, userId)) {
        return { ok: false, error: "already_member" };
      }
      // A planner-minted token is a pre-approval. It still grants analyst
      // only. A missing or spent token does not fall through into a join.
      const inviteToken = params?.inviteToken ? scClean(params.inviteToken, 80) : "";
      if (inviteToken) {
        if (!ensureScAuth(ctx?.db)) return { ok: false, error: "join_unavailable" };
        const invite = ctx.db.prepare(
          `SELECT token, created_by AS createdBy, expires_at AS expiresAt, consumed_at AS consumedAt
           FROM sc_org_invites WHERE token = ? AND org_id = ?`
        ).get(inviteToken, orgId);
        if (!invite || invite.consumedAt) return { ok: false, error: "invalid_invite" };
        if (invite.expiresAt <= new Date().toISOString()) return { ok: false, error: "invite_expired" };
        const granted = grantAnalyst(ctx.db, orgId, userId, invite.createdBy);
        if (!granted.ok) return granted;
        ctx.db.prepare(
          `UPDATE sc_org_invites SET consumed_by = ?, consumed_at = ? WHERE token = ?`
        ).run(userId, new Date().toISOString(), inviteToken);
        resolveRequest(ctx.db, orgId, userId, "approved", invite.createdBy);
        return { ok: true, result: { status: "approved", role: granted.role, scRole: granted.scRole } };
      }
      // Requested role is ignored. Nobody becomes a member, buyer, or
      // planner by asking. A planner approves the pending row.
      const pending = upsertPending(ctx.db, orgId, userId);
      if (!pending.ok) return pending;
      return { ok: true, result: { status: "pending", pending: true, createdAt: pending.createdAt } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgApprove", (ctx, _artifact, params) => {
    try {
      const actorId = scActor(ctx);
      const orgId = scClean(params?.orgId, 100);
      const targetUserId = scClean(params?.targetUserId, 200);
      if (!orgId || !targetUserId) return { ok: false, error: "orgId_and_targetUserId_required" };
      const scope = scScope(ctx, { orgId }, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const org = getOrganization(ctx?.db, orgId);
      if (!org || !SC_ORG_TYPES.has(org.type)) return { ok: false, error: "not_a_supplychain_org" };
      if (!ensureScAuth(ctx?.db)) return { ok: false, error: "join_unavailable" };
      const pending = ctx.db.prepare(
        `SELECT status FROM sc_org_join_requests WHERE org_id = ? AND user_id = ?`
      ).get(orgId, targetUserId);
      if (!pending || pending.status !== "pending") return { ok: false, error: "no_pending_request" };
      const granted = grantAnalyst(ctx.db, orgId, targetUserId, actorId);
      if (!granted.ok) return granted;
      resolveRequest(ctx.db, orgId, targetUserId, "approved", actorId);
      return { ok: true, result: { status: "approved", role: granted.role, scRole: granted.scRole } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgInvite", (ctx, _artifact, params) => {
    try {
      const actorId = scActor(ctx);
      const orgId = scClean(params?.orgId, 100);
      if (!orgId) return { ok: false, error: "orgId_required" };
      const scope = scScope(ctx, { orgId }, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      const org = getOrganization(ctx?.db, orgId);
      if (!org || !SC_ORG_TYPES.has(org.type)) return { ok: false, error: "not_a_supplychain_org" };
      if (!ensureScAuth(ctx?.db)) return { ok: false, error: "join_unavailable" };
      const token = randomBytes(24).toString("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();
      ctx.db.prepare(
        `INSERT INTO sc_org_invites (token, org_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`
      ).run(token, orgId, actorId, now.toISOString(), expiresAt);
      return { ok: true, result: { token, orgId, expiresAt } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgLeave", (ctx, _artifact, params) => {
    try {
      const userId = scActor(ctx);
      const orgId = scClean(params?.orgId, 100);
      if (!orgId) return { ok: false, error: "orgId_required" };
      const res = leaveOrganization(ctx?.db, orgId, userId);
      if (res.ok) clearScAccess(ctx?.db, orgId, userId);
      return res;
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgMembers", (ctx, _artifact, params) => {
    try {
      const orgId = scClean(params?.orgId, 100);
      if (!orgId) return { ok: false, error: "orgId_required" };
      const scope = scScope(ctx, { orgId }, null);
      if (!scope.ok) return scope;
      const org = getOrganization(ctx?.db, orgId);
      const grants = readAllGrants(ctx?.db, orgId);
      const members = getOrgMembers(ctx?.db, orgId)
        .filter((m) => m.userId === org?.leaderId || grants.has(m.userId))
        .map((m) => {
          if (m.userId === org?.leaderId) return { ...m, scRole: "planner" };
          const grant = grants.get(m.userId);
          return { ...m, role: grant.orgRole || m.role, scRole: grant.scRole || "analyst" };
        });
      // Requester ids are visible to planners, who have to approve them.
      const pending = scope.role === "planner" ? listPending(ctx?.db, orgId) : [];
      return { ok: true, result: { organization: org, members, pending, myRole: scope.role, myOrgRole: scope.orgRole } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgSetRole", (ctx, _artifact, params) => {
    try {
      const actorId = scActor(ctx);
      const orgId = scClean(params?.orgId, 100);
      const targetUserId = scClean(params?.targetUserId, 200);
      if (!orgId || !targetUserId) return { ok: false, error: "orgId_and_targetUserId_required" };
      const scope = scScope(ctx, { orgId }, PLANNER_ONLY_WRITE);
      if (!scope.ok) return scope;
      // Accept either a native org role (leader/officer/member/apprentice)
      // or a supplychain-facing SC role name (planner/buyer/analyst).
      const requested = params?.role;
      const newRole = SC_ROLE_TO_ORG_ROLE[requested] || requested;
      const res = setMemberRole(ctx?.db, orgId, targetUserId, newRole, actorId);
      if (!res.ok) return res;
      const scRole = ORG_ROLE_TO_SC_ROLE[res.role] || "analyst";
      if (!writeGrant(ctx?.db, orgId, targetUserId, scRole, res.role, actorId)) {
        return { ok: false, error: "join_unavailable" };
      }
      return { ok: true, result: { role: res.role, scRole } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgMine", (ctx, _artifact, _params) => {
    try {
      const userId = scActor(ctx);
      const memberships = getOrgsForUser(ctx?.db, userId);
      const orgs = memberships.map(m => {
        const org = getOrganization(ctx?.db, m.orgId);
        if (!org) return null;
        const isLeader = org.leaderId === userId;
        const grant = readGrant(ctx?.db, m.orgId, userId);
        if (!isLeader && !grant) return null;
        const scRole = isLeader ? "planner" : (SC_ROLES.has(grant.scRole) ? grant.scRole : "analyst");
        return {
          ...projectPublicOrganization(org),
          myRole: isLeader ? "leader" : (grant.orgRole || m.role),
          myScRole: scRole,
        };
      }).filter(Boolean);
      return { ok: true, result: { organizations: orgs } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("supplychain", "orgList", (ctx, _artifact, params) => {
    try {
      const type = SC_ORG_TYPES.has(params?.type) ? params.type : undefined;
      const orgs = listOrganizations(ctx?.db, { type, districtId: params?.districtId, limit: Math.min(scNum(params?.limit, 50), 100) })
        .filter(o => SC_ORG_TYPES.has(o.type))
        .map(projectPublicOrganization)
        .filter(Boolean);
      return { ok: true, result: { organizations: orgs } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
}
