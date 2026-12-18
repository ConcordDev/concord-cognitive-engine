import { runMrp } from "../lib/ops-mrp.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { saveAfterWrites } from "../lib/lens-save-on-write.js";
import { nextNumber, releaseReservation, reserveForOrder, applyProduction } from "../lib/ops-production.js";
import { bomList, findBom, cleanLines, rollUp, explode, wouldLoop, currentVersion, parseBomCsv } from "../lib/ops-bom.js";
export default function registerManufacturingActions(registerLensAction) {
  registerLensAction = saveAfterWrites(guardAnonWrites(registerLensAction)); // anonymous callers can read, not write (lib/lens-authz.js)
  // saveAfterWrites() guesses writes from the action name, and "raise",
  // "advance" and "allocate" are not on its list, so those records were only
  // saved when some other write happened to follow. Name them here so every
  // shop-floor write schedules the state save itself.
  const EXPLICIT_SAVE = new Set(["andon-raise", "ncr-advance", "inventory-allocate", "work-order-release", "work-order-unrelease"]);
  const baseRegister = registerLensAction;
  registerLensAction = function (domain, name, handler, ...rest) {
    if (!EXPLICIT_SAVE.has(name) || typeof handler !== "function") return baseRegister.call(this, domain, name, handler, ...rest);
    const saving = function (...args) {
      const res = handler.apply(this, args);
      if (res && res.ok !== false && !res.error) saveMfg();
      return res;
    };
    return baseRegister.call(this, domain, name, saving, ...rest);
  };
  registerLensAction("manufacturing", "scheduleOptimize", (ctx, artifact, _params) => {
    const workOrders = artifact.data?.workOrders || [artifact];
    const sorted = [...workOrders].sort((a, b) => {
      const pa = a.priority || 3; const pb = b.priority || 3;
      if (pa !== pb) return pa - pb;
      const da = a.dueDate || '9999'; const db = b.dueDate || '9999';
      return da.localeCompare(db);
    });
    return { ok: true, result: { sequence: sorted.map((wo, i) => ({ position: i + 1, id: wo.id || wo.title, priority: wo.priority, dueDate: wo.dueDate })), count: sorted.length } };
  });

  registerLensAction("manufacturing", "bomCost", (ctx, artifact, _params) => {
    const components = artifact.data?.components || [];
    // Fail CLOSED: coerce quantity/unitCost to finite numbers so a poisoned
    // string field (e.g. "lots") can never poison the total with NaN.
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    let totalCost = 0;
    const breakdown = components.map(c => {
      const quantity = num(c.quantity);
      const unitCost = num(c.unitCost);
      const lineCost = Math.round(quantity * unitCost * 100) / 100;
      totalCost += lineCost;
      return { part: c.name || c.partRef, quantity, unitCost, lineCost };
    });
    const product = artifact.title || artifact.data?.product || null;
    return { ok: true, result: { product, components: breakdown, totalCost: Math.round(totalCost * 100) / 100, componentCount: components.length } };
  });

  registerLensAction("manufacturing", "oeeCalculate", (ctx, artifact, params) => {
    const plannedTime = artifact.data?.plannedTime || params.plannedTime || 480;
    const downtime = artifact.data?.downtime || params.downtime || 0;
    const idealCycleTime = artifact.data?.idealCycleTime || params.idealCycleTime || 1;
    const totalPieces = artifact.data?.totalPieces || params.totalPieces || 0;
    const goodPieces = artifact.data?.goodPieces || params.goodPieces || totalPieces;
    const runTime = plannedTime - downtime;
    const availability = plannedTime > 0 ? runTime / plannedTime : 0;
    const performance = (runTime > 0 && idealCycleTime > 0) ? (idealCycleTime * totalPieces) / runTime : 0;
    const quality = totalPieces > 0 ? goodPieces / totalPieces : 0;
    const oee = availability * performance * quality;
    return {
      ok: true,
      result: {
        machine: artifact.title,
        availability: Math.round(availability * 100),
        performance: Math.round(performance * 100),
        quality: Math.round(quality * 100),
        oee: Math.round(oee * 100),
        rating: oee >= 0.85 ? 'world_class' : oee >= 0.65 ? 'typical' : 'needs_improvement',
      },
    };
  });

  registerLensAction("manufacturing", "safetyRate", (ctx, artifact, params) => {
    const incidents = artifact.data?.incidents || [];
    const hoursWorked = artifact.data?.hoursWorked || params.hoursWorked || 200000;
    // OSHA-recordable flag — accept either `oshaRecordable` or the `recordable`
    // alias (both are explicit per-incident flags, never inferred from severity).
    const recordable = incidents.filter(i => i.oshaRecordable || i.recordable).length;
    const rate = hoursWorked > 0 ? (recordable * 200000) / hoursWorked : 0;
    return { ok: true, result: { incidentRate: Math.round(rate * 100) / 100, recordableIncidents: recordable, totalIncidents: incidents.length, hoursWorked, benchmark: rate <= 3 ? 'below_average' : rate <= 5 ? 'average' : 'above_average' } };
  });

  // ─── Parity-sprint macros (real MES/SCADA feeds) ──
  //
  // Manufacturing telemetry (OEE, work orders, SPC) comes from a wired
  // shop-floor feed: OPC-UA endpoint (IEC 62541), MQTT broker
  // (Sparkplug B), MTConnect agent, or a per-shop ERP webhook
  // (Tulip, Plex, NetSuite Manufacturing). Per the "everything must
  // be real" directive, no hardcoded machine list / work-order stream
  // / SPC sample series is synthesized.

  function getMfgState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.manufacturingLens || typeof STATE.manufacturingLens !== "object") {
      STATE.manufacturingLens = {
        machines: new Map(),    // userId -> Array<{ id, name, status, availability, performance, quality, oee, lastDowntimeReason }>
        workOrders: new Map(),  // userId -> Array<{ id, number, product, quantity, ... }>
        spcSamples: new Map(),  // `${userId}::${product}` -> Array<{ at, value, subgroup? }>
      };
    }
    const s = STATE.manufacturingLens;
    // A partial object (hydrate miss, or a caller that set one map) must
    // still have the three collections the board reads. Never replace a Map.
    if (!(s.machines instanceof Map)) s.machines = new Map();
    if (!(s.workOrders instanceof Map)) s.workOrders = new Map();
    if (!(s.spcSamples instanceof Map)) s.spcSamples = new Map();
    return s;
  }

  registerLensAction("manufacturing", "oee-status", (ctx, _artifact, _params = {}) => {
    const state = getMfgState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const machines = state.machines.get(userId) || [];
    return {
      ok: true,
      result: {
        machines,
        source: machines.length === 0 ? "empty" : "entered-by-hand",
        notes: machines.length === 0
          ? "Add a machine on this board, then enter readings from its card."
          : null,
      },
    };
  });

  registerLensAction("manufacturing", "mrp-run", (ctx, _artifact, _params = {}) => {
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    if (!globalThis._concordSTATE) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: runMrp(userId) };
  });

  registerLensAction("manufacturing", "work-orders", (ctx, _artifact, _params = {}) => {
    const state = getMfgState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const orders = state.workOrders.get(userId) || [];
    return {
      ok: true,
      result: {
        orders,
        source: orders.length === 0 ? "empty" : "entered-by-hand",
        notes: orders.length === 0
          ? "Create one with New work order."
          : null,
      },
    };
  });

  registerLensAction("manufacturing", "spc-chart", (ctx, _artifact, params = {}) => {
  try {
    const state = getMfgState();
    if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const product = String(params.product || "");
    if (!product) return { ok: false, error: "product required" };
    const samples = state.spcSamples.get(`${userId}::${product}`) || [];
    if (samples.length === 0) {
      return {
        ok: true,
        result: {
          product,
          samples: [],
          source: "empty",
          notes: "Enter a measurement to start the chart.",
        },
      };
    }
    // Real-data path: compute statistics over the actual samples.
    const values = samples.map((s) => s.value);
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const std = Math.sqrt(values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / values.length);
    // upperSpec / lowerSpec come from a sample envelope when the samples
    // carry a real spec; otherwise they fall back to the data-derived
    // ±3σ control range — and specSource says which, because Cpk against
    // derived limits is 1.00 by construction, not a measurement.
    const specSample = samples.find((s) => s.upperSpec != null && s.lowerSpec != null);
    const upperSpec = specSample?.upperSpec ?? mean + 3 * std;
    const lowerSpec = specSample?.lowerSpec ?? mean - 3 * std;
    // FIX-manufacturing-009: with zero spread (a single sample, or all
    // samples identical) Cpk is not measurable — report null, never 0.00
    // beside a note claiming it reads 1.00 by construction.
    const cpk = std > 0 ? Math.min((upperSpec - mean) / (3 * std), (mean - lowerSpec) / (3 * std)) : null;
    const outOfSpec = samples.filter((s) => s.value > upperSpec || s.value < lowerSpec).length;
    const ppm = (outOfSpec / samples.length) * 1_000_000;
    const inControl = !samples.some((s) => Math.abs(s.value - mean) > 3 * std);
    return {
      ok: true,
      result: {
        product,
        upperSpec, lowerSpec,
        upperControl: mean + 3 * std,
        lowerControl: mean - 3 * std,
        centerLine: mean,
        samples,
        cpk: cpk == null ? null : Math.round(cpk * 100) / 100,
        ppm: Math.round(ppm),
        inControl,
        specSource: specSample ? "samples" : "derived",
        source: "entered-by-hand",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ───────────────────────────────────────────────────────────────────────
  // Parity backlog (vs Tulip / Plex MES) — full shop-floor execution layer.
  // Persistent per-user data lives in globalThis._concordSTATE.manufacturingLens,
  // extended with extra Maps below. All handlers wrap work in try/catch.
  // ───────────────────────────────────────────────────────────────────────

  function getExtState() {
    const s = getMfgState();
    if (!s) return null;
    if (!s.workInstructions) s.workInstructions = new Map();   // userId -> Array<instructionSet>
    if (!s.iotReadings) s.iotReadings = new Map();             // `${userId}::${machineId}` -> Array<reading>
    if (!s.scheduleJobs) s.scheduleJobs = new Map();           // userId -> Array<job>
    if (!s.lots) s.lots = new Map();                           // userId -> Array<lot>
    if (!s.andonAlerts) s.andonAlerts = new Map();             // userId -> Array<alert>
    if (!s.ncrs) s.ncrs = new Map();                           // userId -> Array<ncr/capa>
    if (!s.maintenancePlans) s.maintenancePlans = new Map();   // userId -> Array<plan>
    if (!s.inventory) s.inventory = new Map();                 // userId -> Array<inventoryItem>
    return s;
  }
  function uid(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function getList(map, key) { if (!map.has(key)) map.set(key, []); return map.get(key); }
  function nid(prefix) { return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; }
  function saveMfg() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  // Finite number or numeric string. Reject booleans (Number(true) === 1),
  // blanks, and non-numeric text so a poisoned sample cannot enter the chart.
  function finiteInput(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v.trim());
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }
  const WO_PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
  const WO_STATUSES = new Set(["queued", "in_progress", "on_hold", "complete"]);
  const MACHINE_STATUSES = new Set(["running", "idle", "down", "maintenance"]);

  // Availability = share of readings in machineState "running".
  // Performance = (idealCycleTime × cycles) / run minutes — idealCycleTime
  // is minutes, the same unit oeeCalculate uses against plannedTime.
  // Quality is not present on an IoT reading. Leave it null and leave OEE
  // null rather than inventing 0% or 100%.
  function refreshRegisteredMachine(machine, readings) {
    if (!machine || !Array.isArray(readings) || readings.length === 0) return;
    const latest = readings[readings.length - 1];
    const state = String(latest.machineState || "");
    if (MACHINE_STATUSES.has(state)) machine.status = state;
    if (latest.downtimeReason) machine.lastDowntimeReason = String(latest.downtimeReason);
    else if (machine.status === "running") machine.lastDowntimeReason = null;

    let runCount = 0;
    for (const r of readings) if (r.machineState === "running") runCount++;
    const availabilityRatio = runCount / readings.length;
    machine.availability = Math.round(availabilityRatio * 100);

    // Performance: the span path first — at least two readings with elapsed
    // run time between their timestamps. A reading that carries its own
    // runTimeMinutes (collected at ingest — the S3 re-pass remainder) is
    // the fallback denominator: the cycles since the previous reading over
    // that stated run time, so a single fresh reading can derive. Until
    // one of the two exists it is NOT DERIVABLE — leave it null, the same
    // treatment quality gets below, rather than writing a measured-looking 0.
    let performanceRatio = null;
    const ideal = Number(machine.idealCycleTime);
    if (Number.isFinite(ideal) && ideal > 0 && readings.length >= 2) {
      const t0 = Date.parse(readings[0].at);
      const t1 = Date.parse(readings[readings.length - 1].at);
      const cycles = Number(readings[readings.length - 1].cycleCount) - Number(readings[0].cycleCount);
      const elapsedMin = (t1 - t0) / 60000;
      const runTimeMin = elapsedMin * availabilityRatio;
      if (Number.isFinite(t0) && Number.isFinite(t1) && runTimeMin > 0 && Number.isFinite(cycles) && cycles >= 0) {
        performanceRatio = (ideal * cycles) / runTimeMin;
      }
    }
    if (performanceRatio == null && Number.isFinite(ideal) && ideal > 0) {
      const rt = Number(latest.runTimeMinutes);
      if (Number.isFinite(rt) && rt > 0) {
        const prev = readings.length >= 2 ? Number(readings[readings.length - 2].cycleCount) : 0;
        const cycles = Number(latest.cycleCount) - (Number.isFinite(prev) ? prev : 0);
        if (Number.isFinite(cycles) && cycles >= 0) {
          performanceRatio = (ideal * cycles) / rt;
        }
      }
    }
    machine.performance = performanceRatio == null ? null : Math.round(performanceRatio * 100);
    // Quality derives from the part counts collected at ingest (the S3
    // re-pass remainder): good / (good + defect) over the readings that
    // carry counts. No count-carrying reading → not derivable → null,
    // never a measured-looking 0 or 100.
    let good = 0;
    let bad = 0;
    let counted = false;
    for (const r of readings) {
      if (r.goodCount != null && r.defectCount != null) {
        const g = Number(r.goodCount);
        const d = Number(r.defectCount);
        if (Number.isFinite(g) && Number.isFinite(d)) { good += g; bad += d; counted = true; }
      }
    }
    machine.quality = counted && (good + bad) > 0 ? Math.round((good / (good + bad)) * 100) : null;
    const q = machine.quality;
    if (performanceRatio != null && typeof q === "number" && Number.isFinite(q)) {
      machine.oee = Math.round(availabilityRatio * performanceRatio * (q / 100) * 100);
    } else {
      machine.oee = null;
    }
    machine.updatedAt = new Date().toISOString();
  }

  // ─── OEE machines, work orders, SPC samples (the three board writes) ──
  // oee-status / work-orders / spc-chart only read these maps. Nothing else
  // in the server writes them, so the boards stayed empty and their notes
  // named actions that were not registered.

  registerLensAction("manufacturing", "machine-register", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId ?? "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      const name = String(params.name ?? "").trim();
      if (!name) return { ok: false, error: "name required" };
      let ideal = null;
      if (params.idealCycleTime != null && params.idealCycleTime !== "") {
        ideal = finiteInput(params.idealCycleTime);
        if (ideal == null || ideal <= 0) return { ok: false, error: "idealCycleTime must be a finite number > 0" };
      }
      const line = params.line == null ? "" : String(params.line).trim();
      const userId = uid(ctx);
      const machines = getList(s.machines, userId);
      let machine = machines.find((m) => m.id === machineId);
      const now = new Date().toISOString();
      if (!machine) {
        machine = {
          id: machineId,
          name,
          line,
          idealCycleTime: ideal,
          status: "idle",
          availability: null, // no readings yet: unknown, not 0%
          performance: null,
          quality: null,
          oee: null,
          lastDowntimeReason: null,
          registeredAt: now,
          updatedAt: now,
        };
        machines.push(machine);
      } else {
        machine.name = name;
        machine.line = line;
        if (params.idealCycleTime != null && params.idealCycleTime !== "") machine.idealCycleTime = ideal;
        machine.updatedAt = now;
      }
      const prior = s.iotReadings instanceof Map ? s.iotReadings.get(`${userId}::${machineId}`) : null;
      if (Array.isArray(prior) && prior.length) refreshRegisteredMachine(machine, prior);
      saveMfg();
      return { ok: true, result: { machine } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-order-create", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const product = String(params.product ?? "").trim();
      if (!product) return { ok: false, error: "product required" };
      const quantity = finiteInput(params.quantity);
      if (quantity == null || quantity <= 0) return { ok: false, error: "quantity must be a finite number > 0" };
      let dueDate = null;
      if (params.dueDate != null && String(params.dueDate).trim() !== "") {
        const raw = String(params.dueDate).trim();
        if (!Number.isFinite(Date.parse(raw))) return { ok: false, error: "dueDate must be a valid date" };
        dueDate = raw;
      }
      let priority = "medium";
      if (params.priority != null && String(params.priority).trim() !== "") {
        priority = String(params.priority).trim().toLowerCase();
        if (!WO_PRIORITIES.has(priority)) return { ok: false, error: "priority must be low, medium, high, or urgent" };
      }
      const id = nid("wo");
      const order = {
        id,
        number: nextNumber(uid(ctx), "wo", "WO") || `WO-${id.slice(3).toUpperCase()}`,
        product,
        quantity,
        quantityProduced: 0,
        priority,
        status: "queued",
        dueDate,
        assignedTo: null,
        bomVersion: (findBom(uid(ctx), product) || {}).currentVersion || null,
        reserved: {},
        released: false,
        machine: params.machine == null || String(params.machine).trim() === "" ? null : String(params.machine).trim(),
      };
      getList(s.workOrders, uid(ctx)).push(order);
      saveMfg();
      return { ok: true, result: { order } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-order-update", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const id = String(params.id ?? "").trim();
      if (!id) return { ok: false, error: "id required" };
      // Status, produced quantity and (while queued) the order's own fields are
      // independent updates; any may be supplied.
      const hasStatus = params.status != null && String(params.status).trim() !== "";
      const hasQty = params.quantityProduced != null;
      const hasEdit = ["product", "quantity", "priority", "dueDate"].some((k) => params[k] !== undefined);
      if (!hasStatus && !hasQty && !hasEdit) return { ok: false, error: "nothing to update: pass status, quantityProduced, or a field to edit" };
      let status = null;
      if (hasStatus) {
        status = String(params.status).trim();
        if (!WO_STATUSES.has(status)) return { ok: false, error: "status must be queued, in_progress, on_hold, or complete" };
      }
      let qty = null;
      if (hasQty) {
        qty = finiteInput(params.quantityProduced);
        if (qty == null || qty < 0) return { ok: false, error: "quantityProduced must be a finite number >= 0" };
      }
      // Caller-scoped: another user's id is not found. Do not read their list.
      const userId = uid(ctx);
      const order = getList(s.workOrders, userId).find((o) => o.id === id);
      if (!order) return { ok: false, error: "not found" };

      // Edits to what is being made are only allowed before work starts.
      const edits = {};
      if (hasEdit) {
        if (order.status !== "queued" || order.quantityProduced > 0) return { ok: false, error: `${order.number} has started; product, quantity, priority and due date can only be changed while it is queued` };
        if (params.product !== undefined) {
          const p = String(params.product ?? "").trim();
          if (!p) return { ok: false, error: "product required" };
          edits.product = p;
        }
        if (params.quantity !== undefined) {
          const q = finiteInput(params.quantity);
          if (q == null || q <= 0) return { ok: false, error: "quantity must be a finite number > 0" };
          edits.quantity = q;
        }
        if (params.priority !== undefined) {
          const pr = String(params.priority ?? "").trim().toLowerCase();
          if (!WO_PRIORITIES.has(pr)) return { ok: false, error: "priority must be low, medium, high, or urgent" };
          edits.priority = pr;
        }
        if (params.dueDate !== undefined) {
          const raw = String(params.dueDate ?? "").trim();
          if (raw && !Number.isFinite(Date.parse(raw))) return { ok: false, error: "dueDate must be a valid date" };
          edits.dueDate = raw || null;
        }
      }

      // Production moves stock. Work it out against the new quantity first;
      // a refusal here changes nothing.
      const newQuantity = edits.quantity ?? order.quantity;
      let note = null;
      let stock = null;
      if (hasQty) {
        const delta = qty - order.quantityProduced;
        const probe = { ...order, quantity: newQuantity };
        stock = applyProduction(userId, probe, delta);
        if (stock.error) return { ok: false, error: stock.error };
        order.reserved = probe.reserved;
        note = stock.note || null;
      }
      if (Object.keys(edits).length) {
        const changesPlan = (edits.product !== undefined && edits.product !== order.product) || (edits.quantity !== undefined && edits.quantity !== order.quantity);
        if (changesPlan && order.released) { releaseReservation(userId, order); order.reservationCleared = true; }
        Object.assign(order, edits);
        if (edits.product !== undefined) order.bomVersion = (findBom(userId, order.product) || {}).currentVersion || null;
      }
      if (hasStatus) order.status = status;
      if (hasQty) order.quantityProduced = qty;
      // S2 re-pass remainder: status follows production when the caller
      // did not name a status in the same call. Full quantity completes
      // the order; partial production starts it — unless it is on hold,
      // an operator's act that recording production does not silently
      // clear. An explicit status always wins; status-only calls and
      // quantity-0 recordings leave status exactly as they found it.
      if (hasQty && !hasStatus) {
        if (qty >= order.quantity) order.status = "complete";
        else if (qty > 0 && order.status !== "on_hold") order.status = "in_progress";
      }
      let warning = null;
      if (order.status === "complete") {
        if (order.quantityProduced < order.quantity) warning = `${order.number} was marked complete with ${order.quantityProduced} of ${order.quantity} recorded, so no stock moved for the rest.`;
        if (order.released) releaseReservation(userId, order);
      }
      order.updatedAt = new Date().toISOString();
      saveMfg();
      return { ok: true, result: { order, ...(stock?.moved ? { stock } : {}), ...(note ? { note } : {}), ...(warning ? { warning } : {}) } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-order-release", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = uid(ctx);
      const order = getList(s.workOrders, userId).find((o) => o.id === String(params.id ?? "").trim());
      if (!order) return { ok: false, error: "not found" };
      const r = reserveForOrder(userId, order, params.allowShort === true);
      if (r.error) return { ok: false, error: r.error, ...(r.shortages ? { shortages: r.shortages } : {}) };
      order.updatedAt = new Date().toISOString();
      saveMfg();
      return { ok: true, result: { order, reserved: r.reserved, shortages: r.shortages } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-order-unrelease", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = uid(ctx);
      const order = getList(s.workOrders, userId).find((o) => o.id === String(params.id ?? "").trim());
      if (!order) return { ok: false, error: "not found" };
      if (!order.released) return { ok: false, error: `${order.number} is not released` };
      releaseReservation(userId, order);
      saveMfg();
      return { ok: true, result: { order } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });


  registerLensAction("manufacturing", "spc-sample-log", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const product = String(params.product ?? "").trim();
      if (!product) return { ok: false, error: "product required" };
      const value = finiteInput(params.value);
      if (value == null) return { ok: false, error: "value must be a finite number" };
      const subgroup = params.subgroup == null || String(params.subgroup).trim() === ""
        ? null
        : String(params.subgroup).trim().slice(0, 80);
      // Optional real spec limits. Both or neither, and upper must exceed
      // lower — a sample carrying a spec is what makes Cpk a measurement
      // rather than a tautology against data-derived limits.
      const hasUpper = params.upperSpec != null;
      const hasLower = params.lowerSpec != null;
      if (hasUpper !== hasLower) return { ok: false, error: "upperSpec and lowerSpec must be supplied together" };
      let upperSpec = null;
      let lowerSpec = null;
      if (hasUpper) {
        upperSpec = finiteInput(params.upperSpec);
        lowerSpec = finiteInput(params.lowerSpec);
        if (upperSpec == null || lowerSpec == null || !(upperSpec > lowerSpec)) {
          return { ok: false, error: "upperSpec and lowerSpec must be finite numbers with upperSpec > lowerSpec" };
        }
      }
      const sample = { at: new Date().toISOString(), value, subgroup };
      if (upperSpec != null) { sample.upperSpec = upperSpec; sample.lowerSpec = lowerSpec; }
      const list = getList(s.spcSamples, `${uid(ctx)}::${product}`);
      list.push(sample);
      if (list.length > 500) list.splice(0, list.length - 500);
      saveMfg();
      return { ok: true, result: { product, sample, count: list.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // FIX-manufacturing-009: SPC samples gain a delete (by index into the
  // caller's own list for the product, as rendered by spc-chart).
  registerLensAction("manufacturing", "spc-sample-delete", (ctx, _a, params = {}) => {
    try {
      const s = getMfgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const product = String(params.product ?? "").trim();
      if (!product) return { ok: false, error: "product required" };
      const idx = Number(params.index);
      const list = getList(s.spcSamples, `${uid(ctx)}::${product}`);
      if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { ok: false, error: "sample index out of range" };
      const [removed] = list.splice(idx, 1);
      saveMfg();
      return { ok: true, result: { product, removed, count: list.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 1: Digital work instructions ──────────────────────────────
  registerLensAction("manufacturing", "work-instruction-create", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const title = String(params.title || "").trim();
      if (!title) return { ok: false, error: "title required" };
      const steps = Array.isArray(params.steps) ? params.steps : [];
      if (steps.length === 0) return { ok: false, error: "at least one step required" };
      const set = {
        id: nid("wi"),
        title,
        workOrderId: params.workOrderId || null,
        product: params.product || null,
        revision: params.revision || "A",
        createdAt: new Date().toISOString(),
        steps: steps.map((st, i) => ({
          index: i + 1,
          instruction: String(st.instruction || st.text || `Step ${i + 1}`),
          imageUrl: st.imageUrl || null,
          estimatedSeconds: Number(st.estimatedSeconds) || 0,
          requiredTool: st.requiredTool || null,
          checkpoint: Boolean(st.checkpoint),
          completed: false,
        })),
      };
      getList(s.workInstructions, uid(ctx)).push(set);
      return { ok: true, result: { instructionSet: set } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-instructions-list", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let sets = getList(s.workInstructions, uid(ctx));
      if (params.workOrderId) sets = sets.filter((x) => x.workOrderId === params.workOrderId);
      return { ok: true, result: { instructionSets: sets, count: sets.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-instruction-step-complete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const sets = getList(s.workInstructions, uid(ctx));
      const set = sets.find((x) => x.id === params.instructionSetId);
      if (!set) return { ok: false, error: "instruction set not found" };
      const step = set.steps.find((st) => st.index === Number(params.stepIndex));
      if (!step) return { ok: false, error: "step not found" };
      step.completed = Boolean(params.completed ?? true);
      step.completedAt = step.completed ? new Date().toISOString() : null;
      const done = set.steps.filter((st) => st.completed).length;
      return { ok: true, result: { instructionSet: set, progress: { done, total: set.steps.length, pct: Math.round((done / set.steps.length) * 100) } } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 2: Machine / IoT data integration ─────────────────────────
  registerLensAction("manufacturing", "iot-reading-ingest", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId || "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      // S3 re-pass remainder inputs: run time (performance's denominator)
      // and the good/defect part counts (quality's numerator/denominator).
      // All optional — a reading without them behaves exactly as before —
      // but the counts travel as a pair or not at all.
      let runTimeMinutes = null;
      if (params.runTimeMinutes != null && params.runTimeMinutes !== "") {
        runTimeMinutes = finiteInput(params.runTimeMinutes);
        if (runTimeMinutes == null || runTimeMinutes < 0) return { ok: false, error: "runTimeMinutes must be a finite number >= 0" };
      }
      const hasGood = params.goodCount != null && params.goodCount !== "";
      const hasDefect = params.defectCount != null && params.defectCount !== "";
      if (hasGood !== hasDefect) return { ok: false, error: "goodCount and defectCount must be supplied together" };
      let goodCount = null;
      let defectCount = null;
      if (hasGood) {
        goodCount = finiteInput(params.goodCount);
        defectCount = finiteInput(params.defectCount);
        if (goodCount == null || goodCount < 0 || defectCount == null || defectCount < 0) {
          return { ok: false, error: "goodCount and defectCount must be finite numbers >= 0" };
        }
      }
      const reading = {
        at: params.at || new Date().toISOString(),
        machineState: params.machineState || "running",
        cycleCount: Number(params.cycleCount) || 0,
        spindleLoad: params.spindleLoad != null ? Number(params.spindleLoad) : null,
        temperature: params.temperature != null ? Number(params.temperature) : null,
        downtimeReason: params.downtimeReason || null,
        runTimeMinutes,
        goodCount,
        defectCount,
      };
      const list = getList(s.iotReadings, `${uid(ctx)}::${machineId}`);
      list.push(reading);
      if (list.length > 500) list.splice(0, list.length - 500);
      // A registered machine's OEE board row tracks the readings just stored.
      // Unregistered machines stay off the board — ingest does not invent one.
      const machines = s.machines instanceof Map ? (s.machines.get(uid(ctx)) || []) : [];
      const registered = machines.find((m) => m.id === machineId);
      if (registered) {
        refreshRegisteredMachine(registered, list);
        saveMfg();
      }
      return { ok: true, result: { machineId, reading, totalReadings: list.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // FIX-manufacturing-009: IoT readings gain a delete. The index addresses
  // the same window iot-machine-state renders (the last 60 readings).
  registerLensAction("manufacturing", "iot-reading-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId || "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      const idx = Number(params.index);
      const list = getList(s.iotReadings, `${uid(ctx)}::${machineId}`);
      const offset = Math.max(0, list.length - 60);
      if (!Number.isInteger(idx) || idx < 0 || offset + idx >= list.length) return { ok: false, error: "reading index out of range" };
      const [removed] = list.splice(offset + idx, 1);
      saveMfg();
      return { ok: true, result: { machineId, removed, totalReadings: list.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "iot-machine-state", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId || "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      const list = getList(s.iotReadings, `${uid(ctx)}::${machineId}`);
      if (list.length === 0) {
        return { ok: true, result: { machineId, source: "empty", readings: [], notes: "Enter a reading by hand to start this machine's history." } };
      }
      const latest = list[list.length - 1];
      const downtimeReasons = {};
      let runCount = 0;
      for (const r of list) {
        if (r.machineState === "running") runCount++;
        if (r.downtimeReason) downtimeReasons[r.downtimeReason] = (downtimeReasons[r.downtimeReason] || 0) + 1;
      }
      // A span needs two readings; with one reading there is no window
      // delta to report — null, not a 0 that contradicts latestCycleCount.
      const cycleSpan = list.length > 1 ? (list[list.length - 1].cycleCount - list[0].cycleCount) : null;
      return {
        ok: true,
        result: {
          machineId,
          currentState: latest.machineState,
          latestCycleCount: latest.cycleCount,
          cyclesInWindow: cycleSpan,
          uptimePct: Math.round((runCount / list.length) * 100),
          downtimeReasons: Object.entries(downtimeReasons).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
          latest,
          readings: list.slice(-60),
          source: "entered-by-hand",
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 3: Production scheduling Gantt (finite-capacity) ───────────
  registerLensAction("manufacturing", "schedule-job-add", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const name = String(params.name || params.product || "").trim();
      if (!name) return { ok: false, error: "name/product required" };
      const durationHours = Number(params.durationHours);
      if (!(durationHours > 0)) return { ok: false, error: "durationHours must be > 0" };
      const job = {
        id: nid("job"),
        name,
        resource: params.resource || "Line A",
        workOrderId: params.workOrderId || null,
        durationHours,
        priority: Number(params.priority) || 3,
        dueDate: params.dueDate || null,
        startAt: params.startAt || null,
      };
      getList(s.scheduleJobs, uid(ctx)).push(job);
      return { ok: true, result: { job } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "schedule-gantt", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const jobs = getList(s.scheduleJobs, uid(ctx));
      const shiftHoursPerDay = Number(params.shiftHoursPerDay) || 8;
      const horizonStart = params.horizonStart ? new Date(params.horizonStart) : new Date();
      // Finite-capacity forward scheduling: per resource, place jobs back-to-back
      // ordered by priority then due date. No two jobs on a resource overlap.
      const byResource = {};
      const sorted = [...jobs].sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
      });
      const placed = [];
      const cursor = {}; // resource -> ms cursor
      for (const j of sorted) {
        const res = j.resource;
        if (cursor[res] == null) cursor[res] = horizonStart.getTime();
        const start = j.startAt ? new Date(j.startAt).getTime() : cursor[res];
        const end = start + j.durationHours * 3600 * 1000;
        // FIX-manufacturing-011 (server leg): an unpinned job's start
        // was recomputed from the horizon on every read, so the Gantt
        // drifted with the wall clock across reloads (the panel pins
        // its horizon only for its own tab's lifetime). Persist the
        // first computed placement onto the stored job — the same
        // by-reference write schedule-job-reschedule uses — so every
        // later read places it at the same start; and never let a
        // pinned start move the resource cursor backwards into an
        // overlap with the job placed after it.
        if (!j.startAt) j.startAt = new Date(start).toISOString();
        cursor[res] = Math.max(cursor[res], end);
        const lateMs = j.dueDate ? end - new Date(j.dueDate).getTime() : 0;
        const slot = {
          ...j,
          startAt: new Date(start).toISOString(),
          endAt: new Date(end).toISOString(),
          late: lateMs > 0,
          lateHours: lateMs > 0 ? Math.round(lateMs / 3600000 * 10) / 10 : 0,
        };
        placed.push(slot);
        (byResource[res] = byResource[res] || []).push(slot);
      }
      const resources = Object.keys(byResource);
      const capacity = resources.map((res) => {
        const loadHours = byResource[res].reduce((t, j) => t + j.durationHours, 0);
        return { resource: res, loadHours, jobCount: byResource[res].length, dailyCapacityHours: shiftHoursPerDay };
      });
      return {
        ok: true,
        result: {
          jobs: placed,
          byResource,
          resources,
          capacity,
          lateJobs: placed.filter((j) => j.late).length,
          source: placed.length === 0 ? "empty" : "computed",
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "schedule-job-reschedule", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const jobs = getList(s.scheduleJobs, uid(ctx));
      const job = jobs.find((j) => j.id === params.jobId);
      if (!job) return { ok: false, error: "job not found" };
      if (params.resource) job.resource = params.resource;
      if (params.startAt) job.startAt = params.startAt;
      if (params.priority != null) job.priority = Number(params.priority);
      return { ok: true, result: { job } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 4: Material traceability (lot/serial genealogy) ───────────
  registerLensAction("manufacturing", "lot-register", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const lotNumber = String(params.lotNumber || "").trim();
      if (!lotNumber) return { ok: false, error: "lotNumber required" };
      const material = String(params.material || "").trim();
      if (!material) return { ok: false, error: "material required" };
      const lots = getList(s.lots, uid(ctx));
      if (lots.some((l) => l.lotNumber === lotNumber)) return { ok: false, error: "lot already registered" };
      const parentLots = Array.isArray(params.parentLots) ? params.parentLots.map(String) : [];
      if (parentLots.includes(lotNumber)) return { ok: false, error: "a lot cannot be its own parent" };
      const skuKey = String(params.sku ?? "").trim();
      if (skuKey && !(getList(s.inventory, uid(ctx)).some((x) => x.sku === skuKey))) {
        return { ok: false, error: `${skuKey} is not in stock; add the SKU first` };
      }
      const lot = {
        id: nid("lot"),
        lotNumber,
        material,
        sku: skuKey || null,
        kind: params.kind || "raw_material", // raw_material | wip | finished_good
        quantity: Number(params.quantity) || 0,
        supplier: params.supplier || null,
        workOrderId: params.workOrderId || null,
        parentLots,
        createdAt: new Date().toISOString(),
      };
      lots.push(lot);
      return { ok: true, result: { lot } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // FIX-manufacturing-006: lots gain an update verb (register rejects
  // duplicate lot numbers, so edits had no path at all).
  registerLensAction("manufacturing", "lot-update", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const lots = getList(s.lots, uid(ctx));
      const lot = lots.find((l) => l.id === params.id);
      if (!lot) return { ok: false, error: "lot not found" };
      if (params.material != null) {
        const material = String(params.material).trim();
        if (!material) return { ok: false, error: "material required" };
        lot.material = material;
      }
      if (params.kind != null) lot.kind = String(params.kind);
      if (params.quantity != null) {
        const qty = Number(params.quantity);
        if (!Number.isFinite(qty) || qty < 0) return { ok: false, error: "quantity must be a finite number >= 0" };
        lot.quantity = qty;
      }
      if (params.supplier !== undefined) lot.supplier = params.supplier ? String(params.supplier) : null;
      if (params.workOrderId !== undefined) lot.workOrderId = params.workOrderId ? String(params.workOrderId) : null;
      if (params.parentLots != null) {
        const parentLots = Array.isArray(params.parentLots) ? params.parentLots.map(String) : [];
        if (parentLots.includes(lot.lotNumber)) return { ok: false, error: "a lot cannot be its own parent" };
        lot.parentLots = parentLots;
      }
      lot.updatedAt = new Date().toISOString();
      saveMfg();
      return { ok: true, result: { lot } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "lot-genealogy", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const lots = getList(s.lots, uid(ctx));
      const target = String(params.lotNumber || "").trim();
      if (!target) return { ok: false, error: "lotNumber required" };
      const root = lots.find((l) => l.lotNumber === target);
      if (!root) return { ok: false, error: "lot not found" };
      const byNumber = new Map(lots.map((l) => [l.lotNumber, l]));
      // Upstream: ancestors (where this lot came from).
      function buildUp(lot, seen) {
        if (!lot || seen.has(lot.lotNumber)) return null;
        seen.add(lot.lotNumber);
        return {
          lotNumber: lot.lotNumber, material: lot.material, kind: lot.kind, supplier: lot.supplier,
          children: lot.parentLots.map((p) => buildUp(byNumber.get(p), seen)).filter(Boolean),
        };
      }
      // Downstream: descendants (lots that consumed this lot).
      function buildDown(lotNumber, seen) {
        if (seen.has(lotNumber)) return [];
        seen.add(lotNumber);
        return lots.filter((l) => l.parentLots.includes(lotNumber)).map((c) => ({
          lotNumber: c.lotNumber, material: c.material, kind: c.kind, workOrderId: c.workOrderId,
          children: buildDown(c.lotNumber, seen),
        }));
      }
      // Upstream is the forest of PARENT trees — the lot itself is the
      // panel's subject (result.lot), never its own ancestor. The root's
      // number is pre-seeded into the seen set so a cyclic parent chain
      // back to the root terminates instead of listing the root upstream.
      const seenUp = new Set([root.lotNumber]);
      return {
        ok: true,
        result: {
          lot: root,
          upstream: root.parentLots.map((p) => buildUp(byNumber.get(p), seenUp)).filter(Boolean),
          downstream: buildDown(target, new Set()),
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "lots-list", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let lots = getList(s.lots, uid(ctx));
      if (params.kind) lots = lots.filter((l) => l.kind === params.kind);
      return { ok: true, result: { lots, count: lots.length } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 5: Andon / downtime alerting ──────────────────────────────
  registerLensAction("manufacturing", "andon-raise", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const reason = String(params.reason || "").trim();
      if (!reason) return { ok: false, error: "reason required" };
      const alert = {
        id: nid("andon"),
        station: params.station || params.machineId || "Unknown station",
        machineId: params.machineId || null,
        reason,
        category: params.category || "downtime", // downtime | quality | material | safety
        severity: params.severity || "medium", // low | medium | high | critical
        status: "open",
        raisedAt: new Date().toISOString(),
        raisedBy: params.raisedBy || uid(ctx),
        acknowledgedAt: null,
        resolvedAt: null,
        responseSeconds: null,
      };
      getList(s.andonAlerts, uid(ctx)).unshift(alert);
      return { ok: true, result: { alert } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "andon-update", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const alerts = getList(s.andonAlerts, uid(ctx));
      const alert = alerts.find((x) => x.id === params.alertId);
      if (!alert) return { ok: false, error: "alert not found" };
      const action = params.action;
      if (action === "acknowledge") {
        alert.status = "acknowledged";
        alert.acknowledgedAt = new Date().toISOString();
      } else if (action === "resolve") {
        alert.status = "resolved";
        alert.resolvedAt = new Date().toISOString();
        alert.responseSeconds = Math.round((Date.parse(alert.resolvedAt) - Date.parse(alert.raisedAt)) / 1000);
      } else {
        return { ok: false, error: "action must be acknowledge|resolve" };
      }
      return { ok: true, result: { alert } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "andon-board", (ctx, _a, _params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const alerts = getList(s.andonAlerts, uid(ctx));
      const open = alerts.filter((a) => a.status !== "resolved");
      const resolved = alerts.filter((a) => a.status === "resolved");
      const responses = resolved.map((a) => a.responseSeconds).filter((n) => n != null);
      const avgResponseSeconds = responses.length ? Math.round(responses.reduce((t, n) => t + n, 0) / responses.length) : 0;
      return {
        ok: true,
        result: {
          alerts,
          openCount: open.length,
          criticalOpen: open.filter((a) => a.severity === "critical").length,
          avgResponseSeconds,
          source: alerts.length === 0 ? "empty" : "entered-by-hand",
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 6: Quality non-conformance / CAPA workflow ────────────────
  registerLensAction("manufacturing", "ncr-create", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const title = String(params.title || "").trim();
      if (!title) return { ok: false, error: "title required" };
      const ncr = {
        id: nid("ncr"),
        number: `NCR-${(getList(s.ncrs, uid(ctx)).length + 1).toString().padStart(4, "0")}`,
        title,
        product: params.product || null,
        workOrderId: params.workOrderId || null,
        lotNumber: params.lotNumber || null,
        defectType: params.defectType || "unspecified",
        severity: params.severity || "minor", // minor | major | critical
        quantityAffected: Number(params.quantityAffected) || 0,
        disposition: params.disposition || null, // use_as_is | rework | scrap | return_to_supplier
        rootCause: null,
        correctiveAction: null,
        preventiveAction: null,
        stage: "open", // open | investigation | capa | verification | closed
        createdAt: new Date().toISOString(),
        closedAt: null,
      };
      getList(s.ncrs, uid(ctx)).unshift(ncr);
      return { ok: true, result: { ncr } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "ncr-advance", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const ncrs = getList(s.ncrs, uid(ctx));
      const ncr = ncrs.find((x) => x.id === params.ncrId);
      if (!ncr) return { ok: false, error: "ncr not found" };
      const STAGES = ["open", "investigation", "capa", "verification", "closed"];
      if (params.rootCause != null) ncr.rootCause = String(params.rootCause);
      if (params.correctiveAction != null) ncr.correctiveAction = String(params.correctiveAction);
      if (params.preventiveAction != null) ncr.preventiveAction = String(params.preventiveAction);
      if (params.disposition != null) ncr.disposition = String(params.disposition);
      if (params.stage) {
        if (!STAGES.includes(params.stage)) return { ok: false, error: "invalid stage" };
        ncr.stage = params.stage;
        if (params.stage === "closed") ncr.closedAt = new Date().toISOString();
      } else {
        const idx = STAGES.indexOf(ncr.stage);
        if (idx < STAGES.length - 1) ncr.stage = STAGES[idx + 1];
        if (ncr.stage === "closed") ncr.closedAt = new Date().toISOString();
      }
      return { ok: true, result: { ncr } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "ncr-list", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let ncrs = getList(s.ncrs, uid(ctx));
      if (params.stage) ncrs = ncrs.filter((n) => n.stage === params.stage);
      const open = ncrs.filter((n) => n.stage !== "closed").length;
      return { ok: true, result: { ncrs, count: ncrs.length, openCount: open, source: ncrs.length === 0 ? "empty" : "entered-by-hand" } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 7: Maintenance management (preventive) ────────────────────
  registerLensAction("manufacturing", "maintenance-plan-create", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId || "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      const task = String(params.task || "").trim();
      if (!task) return { ok: false, error: "task required" };
      const intervalDays = Number(params.intervalDays);
      if (!(intervalDays > 0)) return { ok: false, error: "intervalDays must be > 0" };
      const lastDone = params.lastPerformed ? new Date(params.lastPerformed) : new Date();
      const plan = {
        id: nid("pm"),
        machineId,
        machineName: params.machineName || machineId,
        task,
        intervalDays,
        lastPerformed: lastDone.toISOString(),
        nextDue: new Date(lastDone.getTime() + intervalDays * 86400000).toISOString(),
        assignedTo: params.assignedTo || null,
      };
      getList(s.maintenancePlans, uid(ctx)).push(plan);
      return { ok: true, result: { plan } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "maintenance-complete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const plans = getList(s.maintenancePlans, uid(ctx));
      const plan = plans.find((p) => p.id === params.planId);
      if (!plan) return { ok: false, error: "plan not found" };
      const now = new Date();
      plan.lastPerformed = now.toISOString();
      plan.nextDue = new Date(now.getTime() + plan.intervalDays * 86400000).toISOString();
      return { ok: true, result: { plan } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "maintenance-schedule", (ctx, _a, _params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const plans = getList(s.maintenancePlans, uid(ctx));
      const now = Date.now();
      const annotated = plans.map((p) => {
        const due = Date.parse(p.nextDue);
        const daysUntil = Math.round((due - now) / 86400000);
        return { ...p, daysUntilDue: daysUntil, state: daysUntil < 0 ? "overdue" : daysUntil <= 7 ? "due_soon" : "scheduled" };
      }).sort((a, b) => a.daysUntilDue - b.daysUntilDue);
      return {
        ok: true,
        result: {
          plans: annotated,
          overdueCount: annotated.filter((p) => p.state === "overdue").length,
          dueSoonCount: annotated.filter((p) => p.state === "due_soon").length,
          source: plans.length === 0 ? "empty" : "entered-by-hand",
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Feature 8: Inventory / WIP tracking tied to work orders ───────────
  registerLensAction("manufacturing", "inventory-upsert", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const sku = String(params.sku || "").trim();
      if (!sku) return { ok: false, error: "sku required" };
      const items = getList(s.inventory, uid(ctx));
      let item = items.find((x) => x.sku === sku);
      if (!item) {
        item = { id: nid("inv"), sku, name: params.name || sku, location: params.location || "Stockroom", kind: params.kind || "raw_material", onHand: 0, allocated: 0, reorderPoint: 0, unitCost: 0, workOrderId: null };
        items.push(item);
      }
      if (params.name != null) item.name = String(params.name);
      if (params.location != null) item.location = String(params.location);
      if (params.kind != null) item.kind = String(params.kind);
      if (params.onHand != null) item.onHand = Number(params.onHand);
      if (params.reorderPoint != null) item.reorderPoint = Number(params.reorderPoint);
      if (params.unitCost != null) item.unitCost = Number(params.unitCost);
      if (params.workOrderId != null) item.workOrderId = params.workOrderId || null;
      return { ok: true, result: { item } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "inventory-allocate", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const items = getList(s.inventory, uid(ctx));
      const item = items.find((x) => x.sku === params.sku);
      if (!item) return { ok: false, error: "sku not found" };
      const woKey = String(params.workOrderId ?? "").trim();
      if (woKey) {
        const wo = getList(s.workOrders, uid(ctx)).find((o) => o.id === woKey || o.number === woKey);
        if (wo && wo.status === "complete") return { ok: false, error: `${wo.number} is already complete; nothing can be allocated to it` };
      }
      const qty = Number(params.quantity);
      if (!(qty > 0)) return { ok: false, error: "quantity must be > 0" };
      const available = item.onHand - item.allocated;
      if (qty > available) return { ok: false, error: `insufficient stock: ${available} available` };
      item.allocated += qty;
      item.workOrderId = params.workOrderId || item.workOrderId;
      return { ok: true, result: { item, allocated: qty } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "inventory-status", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      let items = getList(s.inventory, uid(ctx));
      if (params.kind) items = items.filter((x) => x.kind === params.kind);
      if (params.workOrderId) items = items.filter((x) => x.workOrderId === params.workOrderId);
      const enriched = items.map((x) => ({
        ...x,
        available: x.onHand - x.allocated,
        belowReorder: (x.onHand - x.allocated) <= x.reorderPoint,
        value: Math.round(x.onHand * x.unitCost * 100) / 100,
      }));
      return {
        ok: true,
        result: {
          items: enriched,
          totalValue: Math.round(enriched.reduce((t, x) => t + x.value, 0) * 100) / 100,
          belowReorderCount: enriched.filter((x) => x.belowReorder).length,
          wipCount: enriched.filter((x) => x.kind === "wip").length,
          source: items.length === 0 ? "empty" : "entered-by-hand",
        },
      };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Saved BOMs: versions, scrap %, sub-assemblies, cost roll-up ───────
  function bomSummary(userId, bom) {
    const r = rollUp(userId, bom.product);
    return { id: bom.id, product: bom.product, name: bom.name, currentVersion: bom.currentVersion, versionCount: bom.versions.length, lineCount: currentVersion(bom).lines.length, unitCost: r?.error ? null : r.unitCost, problem: r?.error || null, updatedAt: bom.updatedAt };
  }

  function saveBomLines(ctx, params, rawLines) {
    const userId = uid(ctx);
    if (!bomList(userId)) return { ok: false, error: "STATE unavailable" };
    const product = String(params.product ?? "").trim();
    if (!product) return { ok: false, error: "Product is required" };
    const cleaned = cleanLines(rawLines);
    if (cleaned.error) return { ok: false, error: cleaned.error };
    if (cleaned.lines.some((l) => l.component === product)) return { ok: false, error: `${product} cannot be a component of itself` };
    if (wouldLoop(userId, product, cleaned.lines)) return { ok: false, error: "That would make a sub-assembly contain itself" };
    const now = new Date().toISOString();
    let bom = findBom(userId, product);
    if (!bom) {
      bom = { id: nid("bom"), product, name: String(params.name ?? "").trim() || product, currentVersion: 0, versions: [], createdAt: now, updatedAt: now };
      bomList(userId).push(bom);
    } else if (params.name != null && String(params.name).trim()) bom.name = String(params.name).trim();
    const version = bom.versions.length + 1;
    bom.versions.push({ version, createdAt: now, note: String(params.note ?? "").trim().slice(0, 200), lines: cleaned.lines });
    bom.currentVersion = version;
    bom.updatedAt = now;
    return { ok: true, result: { bom: bomSummary(userId, bom), costing: rollUp(userId, product) } };
  }

  registerLensAction("manufacturing", "bom-save", (ctx, _a, params = {}) => {
    try { return saveBomLines(ctx, params, params.lines); } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "bom-import-csv", (ctx, _a, params = {}) => {
    try {
      const p = parseBomCsv(params.csv);
      if (p.error) return { ok: false, error: p.error };
      return saveBomLines(ctx, params, p.lines);
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "bom-list", (ctx, _a, _params = {}) => {
    try {
      const userId = uid(ctx);
      const list = bomList(userId); if (!list) return { ok: false, error: "STATE unavailable" };
      return { ok: true, result: { boms: list.map((b) => bomSummary(userId, b)), source: list.length === 0 ? "empty" : "entered-by-hand" } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "bom-get", (ctx, _a, params = {}) => {
    try {
      const userId = uid(ctx);
      const bom = findBom(userId, params.product ?? params.id);
      if (!bom) return { ok: false, error: "BOM not found" };
      const costing = rollUp(userId, bom.product, params.version ?? null);
      if (costing?.error) return { ok: false, error: costing.error };
      return { ok: true, result: { bom: bomSummary(userId, bom), versions: bom.versions.map((v) => ({ version: v.version, createdAt: v.createdAt, note: v.note, lineCount: v.lines.length })), costing, lines: (bom.versions.find((v) => v.version === costing.version)).lines } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "bom-explode", (ctx, _a, params = {}) => {
    try {
      const userId = uid(ctx);
      const qty = Number(params.quantity);
      if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "Quantity must be a number above 0" };
      const r = explode(userId, String(params.product ?? "").trim(), qty);
      if (r.error) return { ok: false, error: r.error };
      return { ok: true, result: { product: params.product, quantity: qty, requirements: [...r.requirements.entries()].map(([component, quantity]) => ({ component, quantity: Math.round(quantity * 10000) / 10000 })) } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "bom-delete", (ctx, _a, params = {}) => {
    try {
      const userId = uid(ctx);
      const list = bomList(userId); if (!list) return { ok: false, error: "STATE unavailable" };
      const bom = findBom(userId, params.product ?? params.id);
      if (!bom) return { ok: false, error: "BOM not found" };
      const usedBy = list.filter((b) => b !== bom && currentVersion(b).lines.some((l) => l.component === bom.product)).map((b) => b.product);
      if (usedBy.length) return { ok: false, error: `${bom.product} is a sub-assembly in ${usedBy.join(", ")}; change those first` };
      list.splice(list.indexOf(bom), 1);
      return { ok: true, result: { removed: bom.product } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ─── Exits: one delete verb per object type ────────────────────────────
  // Every collection the lens creates can also be removed by its owner.
  // All deletes are caller-scoped (another user's id is simply not found)
  // and return the removed record so the caller can receipt or undo it.

  registerLensAction("manufacturing", "machine-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const machineId = String(params.machineId ?? "").trim();
      if (!machineId) return { ok: false, error: "machineId required" };
      const machines = getList(s.machines, uid(ctx));
      const idx = machines.findIndex((m) => m.id === machineId);
      if (idx < 0) return { ok: false, error: "machine not found" };
      const [machine] = machines.splice(idx, 1);
      if (s.iotReadings instanceof Map) s.iotReadings.delete(`${uid(ctx)}::${machineId}`);
      saveMfg();
      return { ok: true, result: { deleted: machine } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-order-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const id = String(params.id ?? "").trim();
      if (!id) return { ok: false, error: "id required" };
      const orders = getList(s.workOrders, uid(ctx));
      const idx = orders.findIndex((o) => o.id === id);
      if (idx < 0) return { ok: false, error: "not found" };
      const [order] = orders.splice(idx, 1);
      if (order.released) releaseReservation(uid(ctx), order);
      saveMfg();
      return { ok: true, result: { deleted: order } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "work-instruction-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const sets = getList(s.workInstructions, uid(ctx));
      const idx = sets.findIndex((x) => x.id === params.instructionSetId);
      if (idx < 0) return { ok: false, error: "instruction set not found" };
      const [set] = sets.splice(idx, 1);
      return { ok: true, result: { deleted: set } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "schedule-job-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const jobs = getList(s.scheduleJobs, uid(ctx));
      const idx = jobs.findIndex((j) => j.id === params.jobId);
      if (idx < 0) return { ok: false, error: "job not found" };
      const [job] = jobs.splice(idx, 1);
      return { ok: true, result: { deleted: job } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "lot-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const lotNumber = String(params.lotNumber || "").trim();
      if (!lotNumber) return { ok: false, error: "lotNumber required" };
      const lots = getList(s.lots, uid(ctx));
      const idx = lots.findIndex((l) => l.lotNumber === lotNumber);
      if (idx < 0) return { ok: false, error: "lot not found" };
      const [lot] = lots.splice(idx, 1);
      return { ok: true, result: { deleted: lot } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "andon-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const alerts = getList(s.andonAlerts, uid(ctx));
      const idx = alerts.findIndex((x) => x.id === params.alertId);
      if (idx < 0) return { ok: false, error: "alert not found" };
      const [alert] = alerts.splice(idx, 1);
      return { ok: true, result: { deleted: alert } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "ncr-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const ncrs = getList(s.ncrs, uid(ctx));
      const idx = ncrs.findIndex((x) => x.id === params.ncrId);
      if (idx < 0) return { ok: false, error: "ncr not found" };
      const [ncr] = ncrs.splice(idx, 1);
      return { ok: true, result: { deleted: ncr } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "maintenance-plan-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const plans = getList(s.maintenancePlans, uid(ctx));
      const idx = plans.findIndex((p) => p.id === params.planId);
      if (idx < 0) return { ok: false, error: "plan not found" };
      const [plan] = plans.splice(idx, 1);
      return { ok: true, result: { deleted: plan } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  registerLensAction("manufacturing", "inventory-delete", (ctx, _a, params = {}) => {
    try {
      const s = getExtState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const sku = String(params.sku || "").trim();
      if (!sku) return { ok: false, error: "sku required" };
      const items = getList(s.inventory, uid(ctx));
      const idx = items.findIndex((x) => x.sku === sku);
      if (idx < 0) return { ok: false, error: "sku not found" };
      const [item] = items.splice(idx, 1);
      return { ok: true, result: { deleted: item } };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });

  // ── Work-order / quality / downtime actions (deterministic; artifact-based) ──
  // Surface the manufacturing lens buttons that previously hit no macro
  // (advanceStep / generateTraveler / logDowntime / defectAnalysis). Each reads
  // the work-order/defect data off the artifact and computes a real result.

  registerLensAction("manufacturing", "advanceStep", (ctx, artifact, params = {}) => {
    const steps = Array.isArray(artifact.data?.steps) ? artifact.data.steps
      : Array.isArray(params.steps) ? params.steps : [];
    const total = steps.length;
    const cur = Math.max(0, Number(artifact.data?.currentStep ?? params.currentStep ?? 0));
    const next = Math.min(total, cur + 1);
    const done = total > 0 && next >= total;
    return {
      ok: true,
      result: {
        workOrder: artifact.title || artifact.data?.workOrder || "work order",
        currentStep: next,
        totalSteps: total,
        status: done ? "complete" : total === 0 ? "no_steps_defined" : "in_progress",
        currentStepName: steps[next - 1]?.name || steps[next - 1] || (total ? `Step ${next}` : null),
        nextStepName: done ? null : (steps[next]?.name || steps[next] || (total ? `Step ${next + 1}` : null)),
        percentComplete: total > 0 ? Math.round((next / total) * 100) : 0,
      },
    };
  });

  registerLensAction("manufacturing", "defectAnalysis", (ctx, artifact, params = {}) => {
    const defects = Array.isArray(artifact.data?.defects) ? artifact.data.defects
      : Array.isArray(params.defects) ? params.defects : [];
    const byType = {};
    const bySeverity = { critical: 0, major: 0, minor: 0 };
    for (const d of defects) {
      const type = String(d?.type || d?.category || "unspecified");
      byType[type] = (byType[type] || 0) + 1;
      const sev = String(d?.severity || "minor").toLowerCase();
      if (bySeverity[sev] !== undefined) bySeverity[sev] += 1; else bySeverity.minor += 1;
    }
    const total = defects.length;
    const inspected = Number(artifact.data?.inspected ?? params.inspected ?? total) || total;
    const defectRate = inspected > 0 ? Math.round((total / inspected) * 10000) / 100 : 0;
    const topDefect = Object.entries(byType).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const riskLevel = bySeverity.critical > 0 ? "high" : bySeverity.major > 2 ? "elevated" : total > 0 ? "low" : "none";
    return {
      ok: true,
      result: { defectCount: total, inspected, defectRatePct: defectRate, byType, bySeverity, topDefect, riskLevel },
    };
  });

  registerLensAction("manufacturing", "generateTraveler", (ctx, artifact, params = {}) => {
    const steps = Array.isArray(artifact.data?.steps) ? artifact.data.steps
      : Array.isArray(params.steps) ? params.steps : [];
    const partNumber = artifact.data?.partNumber || params.partNumber || "N/A";
    const qty = Number(artifact.data?.quantity ?? params.quantity ?? 1) || 1;
    // F10 re-pass remainder: the work order identity comes from the
    // caller (the panel's Work order field, flat or artifact-wrapped).
    // The production dispatch's virtual artifact carries no title, so
    // reading artifact.title printed the literal placeholder "work order"
    // for a real WO-MW3X… — name the caller's work order, never a stub.
    const woRaw = String(params.workOrderId ?? artifact.data?.workOrderId ?? artifact.title ?? "").trim();
    const workOrder = woRaw || "work order";
    const travelerId = `TRV-${String(artifact.id || workOrder).replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const lines = [
      `ROUTING TRAVELER  ${travelerId}`,
      `Part: ${partNumber}    Qty: ${qty}    WO: ${workOrder}`,
      `${"-".repeat(48)}`,
      ...(steps.length
        ? steps.map((s, i) => `  ${String(i + 1).padStart(2, "0")}. ${s?.name || s}   [ op:____  insp:____  date:____ ]`)
        : ["  (no routing steps supplied — add steps in the form to print them here)"]),
      `${"-".repeat(48)}`,
      `Sign-off: __________________   QA: __________________`,
    ];
    return {
      ok: true,
      result: { travelerId, workOrder, partNumber, quantity: qty, stepCount: steps.length, content: lines.join("\n") },
    };
  });

  registerLensAction("manufacturing", "logDowntime", (ctx, artifact, params = {}) => {
    const machine = artifact.data?.machine || artifact.title || params.machine || "machine";
    const reason = String(params.reason || artifact.data?.reason || "unplanned");
    // Fail CLOSED: a poisoned duration/plannedTime string must coerce to a safe
    // numeric, never NaN (which would poison availabilityImpactPct).
    const safeNum = (v, fallback) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };
    const durationMinutes = Math.max(0, safeNum(params.durationMinutes ?? artifact.data?.durationMinutes ?? 0, 0));
    const plannedTime = Math.max(1, safeNum(artifact.data?.plannedTime ?? params.plannedTime ?? 480, 480));
    const availabilityImpactPct = Math.round((durationMinutes / plannedTime) * 10000) / 100;
    const downtimeId = `DT-${Date.now().toString(36).toUpperCase()}`;
    return {
      ok: true,
      result: {
        downtimeId, machine, reason, durationMinutes,
        plannedTimeMinutes: plannedTime,
        availabilityImpactPct,
        category: /maint|repair|break/i.test(reason) ? "maintenance" : /setup|changeover/i.test(reason) ? "setup" : "unplanned",
        loggedAt: new Date().toISOString(),
      },
    };
  });
};
