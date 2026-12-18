// server/domains/logistics.js
// Domain actions for logistics: route optimization, HOS compliance, vehicle maintenance, inventory audit.

import { createShipment as createShipmentRecord, setStatus as setShipmentStatus, findShipment as findShipmentRecord, carrierStatus } from "../lib/ops-shipments.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { stockList, findSku, ensureSku, requestSave, qtyOrNull } from "../lib/ops-stock.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";
import { buildPackingSlipPdf } from "../lib/ops-documents.js";
import { measuredPercent } from "../lib/measured-rate.js";
import { nominatimSearch } from "../lib/geo-feed-sources.js";

// route-optimize geocodes one stop per Nominatim request (1 req/s app-wide).
const MAX_GEOCODED_STOPS = 10;
export default function registerLogisticsActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * optimizeRoute
   * Reorder delivery stops for shortest total distance using nearest-neighbor heuristic.
   * artifact.data.stops: [{ stopId, name, lat, lng, timeWindowStart, timeWindowEnd, serviceMins }]
   * artifact.data.origin: { lat, lng } (starting point)
   */
  registerLensAction("logistics", "optimizeRoute", (ctx, artifact, params) => {
  try {
    const stops = requireList(artifact.data.stops, "stops");
    if (!Array.isArray(stops)) return stops;
    const origin = artifact.data.origin || params.origin || (stops.length > 0 ? { lat: stops[0].lat, lng: stops[0].lng } : null);
    const returnToOrigin = params.returnToOrigin !== false;

    if (stops.length === 0) {
      return { ok: true, result: { error: "No stops provided." } };
    }

    // Haversine distance in miles
    function haversine(lat1, lng1, lat2, lng2) {
      const R = 3958.8; // Earth radius in miles
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLng = ((lng2 - lng1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    // Nearest-neighbor greedy algorithm
    const remaining = stops.map((s, i) => ({ ...s, _idx: i }));
    const ordered = [];
    let currentLat = origin ? origin.lat : remaining[0].lat;
    let currentLng = origin ? origin.lng : remaining[0].lng;
    let totalDistance = 0;

    while (remaining.length > 0) {
      let nearest = null;
      let nearestDist = Infinity;
      let nearestIdx = -1;

      for (let i = 0; i < remaining.length; i++) {
        const d = haversine(currentLat, currentLng, remaining[i].lat, remaining[i].lng);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = remaining[i];
          nearestIdx = i;
        }
      }

      totalDistance += nearestDist;
      ordered.push({
        sequence: ordered.length + 1,
        stopId: nearest.stopId,
        name: nearest.name,
        lat: nearest.lat,
        lng: nearest.lng,
        distanceFromPrevious: Math.round(nearestDist * 100) / 100,
        cumulativeDistance: Math.round(totalDistance * 100) / 100,
        serviceMins: Number.isFinite(Number(nearest.serviceMins)) && nearest.serviceMins !== null && nearest.serviceMins !== "" ? Number(nearest.serviceMins) : null,
        timeWindowStart: nearest.timeWindowStart || null,
        timeWindowEnd: nearest.timeWindowEnd || null,
      });

      currentLat = nearest.lat;
      currentLng = nearest.lng;
      remaining.splice(nearestIdx, 1);
    }

    // Return leg
    if (returnToOrigin && origin) {
      const returnDist = haversine(currentLat, currentLng, origin.lat, origin.lng);
      totalDistance += returnDist;
    }

    // Time needs a caller-supplied average speed (previously an assumed 30 mph)
    // and per-stop service minutes (previously 15 each); missing → null + missingInputs.
    const avgSpeed = Number(params.avgSpeedMph) > 0 ? Number(params.avgSpeedMph) : null;
    const missingService = ordered.filter((st) => st.serviceMins === null).length;
    const totalDriveMinutes = avgSpeed === null ? null : Math.round((totalDistance / avgSpeed) * 60);
    const totalServiceMinutes = missingService ? null : ordered.reduce((s, stop) => s + stop.serviceMins, 0);
    const totalMinutes = totalDriveMinutes === null || totalServiceMinutes === null ? null : totalDriveMinutes + totalServiceMinutes;
    const timeMissing = [...(avgSpeed === null ? ["avgSpeedMph"] : []), ...(missingService ? ["stops[].serviceMins"] : [])];

    const result = {
      generatedAt: new Date().toISOString(),
      origin,
      stopCount: ordered.length,
      totalDistanceMiles: Math.round(totalDistance * 100) / 100,
      estimatedDriveMinutes: totalDriveMinutes,
      estimatedServiceMinutes: totalServiceMinutes,
      estimatedTotalMinutes: totalMinutes,
      ...(timeMissing.length ? { missingInputs: timeMissing } : {}),
      returnToOrigin,
      optimizedRoute: ordered,
    };

    artifact.data.optimizedRoute = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * hosCheck
   * Verify driver hours of service against FMCSA regulations.
   * artifact.data.drivers: [{ driverId, name, logs: [{ date, drivingHours, onDutyHours, offDutyHours, sleeperHours }] }]
   * Regulations: 11-hour driving limit, 14-hour on-duty window, 60/70 hour 7/8-day limit
   */
  registerLensAction("logistics", "hosCheck", (ctx, artifact, params) => {
  try {
    const drivers = artifact.data.drivers || [];
    const cycleType = params.cycleType || "70-8"; // "60-7" or "70-8"
    const cycleDays = cycleType === "60-7" ? 7 : 8;
    const cycleLimit = cycleType === "60-7" ? 60 : 70;
    const drivingLimit = 11;
    const onDutyWindow = 14;

    const today = new Date();
    const results = [];

    for (const driver of drivers) {
      const logs = (driver.logs || []).sort((a, b) => new Date(b.date) - new Date(a.date));
      const todayLog = logs[0] || {};

      // Today's check
      const todayDriving = parseFloat(todayLog.drivingHours) || 0;
      const todayOnDuty = parseFloat(todayLog.onDutyHours) || 0;
      const drivingRemaining = Math.max(0, drivingLimit - todayDriving);
      const windowRemaining = Math.max(0, onDutyWindow - todayOnDuty);

      // Cycle check: sum on-duty hours in last N days
      const cycleStart = new Date(today);
      cycleStart.setDate(cycleStart.getDate() - cycleDays);
      const cycleLogs = logs.filter((l) => new Date(l.date) > cycleStart);
      const cycleHours = cycleLogs.reduce((s, l) => s + (parseFloat(l.onDutyHours) || 0), 0);
      const cycleRemaining = Math.max(0, cycleLimit - cycleHours);

      // 34-hour restart check
      let consecutiveOffDuty = 0;
      for (const log of logs) {
        const offDuty = (parseFloat(log.offDutyHours) || 0) + (parseFloat(log.sleeperHours) || 0);
        if (offDuty >= 10) {
          consecutiveOffDuty += offDuty;
        } else {
          break;
        }
      }
      const restartAvailable = consecutiveOffDuty >= 34;

      const violations = [];
      if (todayDriving > drivingLimit) violations.push(`Driving hours exceeded: ${todayDriving}/${drivingLimit}`);
      if (todayOnDuty > onDutyWindow) violations.push(`On-duty window exceeded: ${todayOnDuty}/${onDutyWindow}`);
      if (cycleHours > cycleLimit) violations.push(`Cycle hours exceeded: ${cycleHours}/${cycleLimit}`);

      results.push({
        driverId: driver.driverId,
        name: driver.name,
        today: {
          drivingHours: todayDriving,
          onDutyHours: todayOnDuty,
          drivingRemaining: Math.round(drivingRemaining * 10) / 10,
          windowRemaining: Math.round(windowRemaining * 10) / 10,
        },
        cycle: {
          type: cycleType,
          hoursUsed: Math.round(cycleHours * 10) / 10,
          hoursRemaining: Math.round(cycleRemaining * 10) / 10,
          restartAvailable,
        },
        violations,
        status: violations.length > 0 ? "violation" : drivingRemaining <= 1 || cycleRemaining <= 5 ? "warning" : "compliant",
      });
    }

    const report = {
      checkedAt: new Date().toISOString(),
      cycleType,
      driversChecked: results.length,
      violationCount: results.filter((r) => r.status === "violation").length,
      warningCount: results.filter((r) => r.status === "warning").length,
      drivers: results,
    };

    artifact.data.hosReport = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * maintenanceDue
   * Flag vehicles past their service interval (mileage or calendar).
   * artifact.data.vehicles: [{ vehicleId, name, type, currentMileage, lastServiceMileage, serviceIntervalMiles, lastServiceDate, serviceIntervalDays }]
   */
  registerLensAction("logistics", "maintenanceDue", (ctx, artifact, _params) => {
  try {
    const vehicles = artifact.data.vehicles || [];
    const now = new Date();

    const overdue = [];
    const upcoming = [];
    const current = [];

    for (const vehicle of vehicles) {
      const curMiles = parseFloat(vehicle.currentMileage) || 0;
      const lastMiles = parseFloat(vehicle.lastServiceMileage) || 0;
      const intervalMiles = parseFloat(vehicle.serviceIntervalMiles) || 5000;
      const milesSinceService = curMiles - lastMiles;
      const milesUntilDue = intervalMiles - milesSinceService;

      const lastDate = vehicle.lastServiceDate ? new Date(vehicle.lastServiceDate) : null;
      const intervalDays = parseInt(vehicle.serviceIntervalDays, 10) || 90;
      const daysSince = lastDate ? Math.floor((now - lastDate) / 86400000) : null;
      const daysUntilDue = daysSince !== null ? intervalDays - daysSince : null;

      const isMileageOverdue = milesUntilDue <= 0;
      const isCalendarOverdue = daysUntilDue !== null && daysUntilDue <= 0;
      const isOverdue = isMileageOverdue || isCalendarOverdue;
      const isUpcoming = !isOverdue && (milesUntilDue <= intervalMiles * 0.1 || (daysUntilDue !== null && daysUntilDue <= 14));

      const entry = {
        vehicleId: vehicle.vehicleId,
        name: vehicle.name,
        type: vehicle.type,
        currentMileage: curMiles,
        milesSinceService: Math.round(milesSinceService),
        milesUntilDue: Math.round(milesUntilDue),
        daysSinceService: daysSince,
        daysUntilDue,
        overdueReason: isOverdue
          ? [isMileageOverdue && "mileage", isCalendarOverdue && "calendar"].filter(Boolean)
          : [],
      };

      if (isOverdue) overdue.push({ ...entry, status: "overdue" });
      else if (isUpcoming) upcoming.push({ ...entry, status: "upcoming" });
      else current.push({ ...entry, status: "current" });
    }

    overdue.sort((a, b) => a.milesUntilDue - b.milesUntilDue);

    const report = {
      checkedAt: new Date().toISOString(),
      totalVehicles: vehicles.length,
      overdueCount: overdue.length,
      upcomingCount: upcoming.length,
      currentCount: current.length,
      overdue,
      upcoming,
    };

    artifact.data.vehicleMaintenanceReport = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * complianceAudit
   * Audit shipment compliance: documentation, weight limits, hazmat, customs.
   * artifact.data.shipments: [{ shipmentId, weight, weightLimit, documents, hazmat, customs, ... }]
   */
  registerLensAction("logistics", "complianceAudit", (ctx, artifact, _params) => {
  try {
    const shipments = artifact.data?.shipments || [artifact.data];
    const results = [];
    let passCount = 0;
    let failCount = 0;

    for (const shipment of shipments) {
      const checks = [];
      // Documentation check
      const docs = shipment.documents || [];
      const requiredDocs = ['bill_of_lading', 'packing_list', 'commercial_invoice'];
      const missingDocs = requiredDocs.filter(d => !docs.some(doc => (doc.type || doc.name || '').toLowerCase().replace(/\s+/g, '_') === d));
      checks.push({ check: 'documentation', passed: missingDocs.length === 0, details: missingDocs.length > 0 ? `Missing: ${missingDocs.join(', ')}` : 'All required documents present' });

      // Weight limits
      const weight = parseFloat(shipment.weight) || 0;
      const weightLimit = parseFloat(shipment.weightLimit) || Infinity;
      const weightOk = weight <= weightLimit;
      checks.push({ check: 'weight_limit', passed: weightOk, details: weightOk ? `${weight}/${weightLimit} within limit` : `Overweight: ${weight}/${weightLimit}` });

      // Hazmat
      const hazmat = shipment.hazmat || shipment.hazardousMaterials || null;
      if (hazmat) {
        const hasCert = !!hazmat.certification;
        const hasLabels = !!hazmat.labels || !!hazmat.labeled;
        const hasPackaging = !!hazmat.properPackaging || !!hazmat.packagingApproved;
        const hazmatOk = hasCert && hasLabels && hasPackaging;
        checks.push({ check: 'hazmat', passed: hazmatOk, details: hazmatOk ? 'Hazmat compliant' : `Missing: ${[!hasCert && 'certification', !hasLabels && 'labels', !hasPackaging && 'packaging'].filter(Boolean).join(', ')}` });
      }

      // Customs
      const customs = shipment.customs || null;
      if (customs) {
        const hasDeclaration = !!customs.declaration;
        const hasTariffCode = !!customs.tariffCode || !!customs.hsCode;
        const customsOk = hasDeclaration && hasTariffCode;
        checks.push({ check: 'customs', passed: customsOk, details: customsOk ? 'Customs documentation complete' : `Missing: ${[!hasDeclaration && 'declaration', !hasTariffCode && 'tariff_code'].filter(Boolean).join(', ')}` });
      }

      const allPassed = checks.every(c => c.passed);
      if (allPassed) passCount++; else failCount++;
      results.push({ shipmentId: shipment.shipmentId || shipment.id, status: allPassed ? 'compliant' : 'non-compliant', checks });
    }

    const complianceMeasured = measuredPercent(
      results.length,
      results.length > 0 ? Math.round((passCount / results.length) * 100) : null,
    );
    return {
      ok: true,
      result: {
        auditedAt: new Date().toISOString(),
        shipmentsAudited: results.length,
        compliant: passCount,
        nonCompliant: failCount,
        complianceRate: complianceMeasured.value,
        reason: complianceMeasured.reason,
        shipments: results,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * fleetReport
   * Fleet summary: total vehicles, active/idle, mileage, fuel, maintenance due.
   * artifact.data.vehicles: [{ vehicleId, name, status, currentMileage, fuelConsumed, lastServiceDate, serviceIntervalDays }]
   */
  registerLensAction("logistics", "fleetReport", (ctx, artifact, _params) => {
  try {
    const vehicles = artifact.data?.vehicles || [];
    const now = new Date();
    let totalMileage = 0;
    let totalFuel = 0;
    let maintenanceDueCount = 0;
    const active = [];
    const idle = [];

    for (const v of vehicles) {
      const mileage = parseFloat(v.currentMileage) || 0;
      const fuel = parseFloat(v.fuelConsumed) || parseFloat(v.fuelUsed) || 0;
      totalMileage += mileage;
      totalFuel += fuel;

      const isActive = v.status === 'active' || v.status === 'in_transit' || v.status === 'en_route';
      if (isActive) active.push(v.vehicleId || v.name);
      else idle.push(v.vehicleId || v.name);

      const lastService = v.lastServiceDate ? new Date(v.lastServiceDate) : null;
      const intervalDays = parseInt(v.serviceIntervalDays, 10) || 90;
      if (lastService) {
        const daysSince = Math.floor((now - lastService) / 86400000);
        if (daysSince >= intervalDays) maintenanceDueCount++;
      }
    }

    const avgMileage = vehicles.length > 0 ? Math.round(totalMileage / vehicles.length) : 0;
    const avgFuel = vehicles.length > 0 ? Math.round((totalFuel / vehicles.length) * 100) / 100 : 0;

    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        totalVehicles: vehicles.length,
        activeCount: active.length,
        idleCount: idle.length,
        activeVehicles: active,
        idleVehicles: idle,
        totalMileage: Math.round(totalMileage),
        averageMileage: avgMileage,
        totalFuelConsumed: Math.round(totalFuel * 100) / 100,
        averageFuelPerVehicle: avgFuel,
        maintenanceDueCount,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * maintenanceAlert
   * Check vehicle maintenance schedules for overdue service based on mileage/date thresholds.
   * artifact.data.vehicles: [{ vehicleId, name, currentMileage, lastServiceMileage, serviceIntervalMiles, lastServiceDate, serviceIntervalDays }]
   */
  registerLensAction("logistics", "maintenanceAlert", (ctx, artifact, _params) => {
  try {
    const vehicles = artifact.data?.vehicles || [];
    const now = new Date();
    const alerts = [];

    for (const v of vehicles) {
      const reasons = [];
      const curMiles = parseFloat(v.currentMileage) || 0;
      const lastMiles = parseFloat(v.lastServiceMileage) || 0;
      const intervalMiles = parseFloat(v.serviceIntervalMiles) || 5000;
      const milesSince = curMiles - lastMiles;
      if (milesSince >= intervalMiles) {
        reasons.push({ type: 'mileage', message: `${Math.round(milesSince)} miles since last service (interval: ${intervalMiles})`, overBy: Math.round(milesSince - intervalMiles) });
      }

      const lastDate = v.lastServiceDate ? new Date(v.lastServiceDate) : null;
      const intervalDays = parseInt(v.serviceIntervalDays, 10) || 90;
      if (lastDate) {
        const daysSince = Math.floor((now - lastDate) / 86400000);
        if (daysSince >= intervalDays) {
          reasons.push({ type: 'calendar', message: `${daysSince} days since last service (interval: ${intervalDays})`, overBy: daysSince - intervalDays });
        }
      }

      if (reasons.length > 0) {
        alerts.push({
          vehicleId: v.vehicleId,
          name: v.name,
          currentMileage: curMiles,
          lastServiceDate: v.lastServiceDate || null,
          severity: reasons.some(r => r.overBy > (r.type === 'mileage' ? intervalMiles * 0.5 : intervalDays * 0.5)) ? 'critical' : 'warning',
          reasons,
        });
      }
    }

    alerts.sort((a, b) => (b.severity === 'critical' ? 1 : 0) - (a.severity === 'critical' ? 1 : 0));

    return {
      ok: true,
      result: {
        checkedAt: new Date().toISOString(),
        totalVehicles: vehicles.length,
        alertCount: alerts.length,
        criticalCount: alerts.filter(a => a.severity === 'critical').length,
        alerts,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * inventoryAudit
   * Compare physical count quantities vs system quantities to identify discrepancies.
   * artifact.data.inventoryRecords: [{ sku, name, systemQty, physicalQty, location, unitCost }]
   * params.tolerancePct (default 2) — acceptable variance percentage
   */
  registerLensAction("logistics", "inventoryAudit", (ctx, artifact, params) => {
  try {
    const records = artifact.data.inventoryRecords || [];
    const tolerancePct = params.tolerancePct != null ? params.tolerancePct : 2;

    const discrepancies = [];
    const withinTolerance = [];
    let totalSystemValue = 0;
    let totalPhysicalValue = 0;

    for (const record of records) {
      const systemQty = parseFloat(record.systemQty) || 0;
      const physicalQty = parseFloat(record.physicalQty) || 0;
      const unitCost = parseFloat(record.unitCost) || 0;
      const diff = physicalQty - systemQty;
      const variancePct = systemQty !== 0 ? Math.round((Math.abs(diff) / systemQty) * 10000) / 100 : (diff !== 0 ? 100 : 0);
      const valueDiff = Math.round(diff * unitCost * 100) / 100;

      totalSystemValue += systemQty * unitCost;
      totalPhysicalValue += physicalQty * unitCost;

      const entry = {
        sku: record.sku,
        name: record.name,
        location: record.location,
        systemQty,
        physicalQty,
        difference: diff,
        variancePct,
        valueDifference: valueDiff,
      };

      if (variancePct > tolerancePct) {
        discrepancies.push({ ...entry, status: diff > 0 ? "overage" : "shortage" });
      } else {
        withinTolerance.push({ ...entry, status: "within-tolerance" });
      }
    }

    discrepancies.sort((a, b) => Math.abs(b.valueDifference) - Math.abs(a.valueDifference));

    const totalValueDiscrepancy = discrepancies.reduce((s, d) => s + d.valueDifference, 0);
    const accuracyMeasured = measuredPercent(
      records.length,
      records.length > 0 ? Math.round((withinTolerance.length / records.length) * 10000) / 100 : null,
    );
    const accuracyRate = accuracyMeasured.value;

    const report = {
      auditedAt: new Date().toISOString(),
      tolerancePct,
      totalSkus: records.length,
      discrepancyCount: discrepancies.length,
      withinToleranceCount: withinTolerance.length,
      accuracyRate,
      reason: accuracyMeasured.reason,
      totalSystemValue: Math.round(totalSystemValue * 100) / 100,
      totalPhysicalValue: Math.round(totalPhysicalValue * 100) / 100,
      totalValueDiscrepancy: Math.round(totalValueDiscrepancy * 100) / 100,
      discrepancies,
    };

    artifact.data.inventoryAudit = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Parity-sprint macros ──
  function getLogState() {
    // Read the SAME store the write paths use (ensureLogState → STATE.logisticsLens).
    // Previously this returned a SEPARATE STATE.logLens object, so shipments
    // created via ensureLogBucket(STATE.logisticsLens, "shipments", …) were
    // invisible to shipments-list / shipment-track — created shipments never
    // showed up in the list. Pinned by tests/depth/logistics-behavior.test.js.
    const s = ensureLogState();
    if (!s) return null;
    if (!s.shipments) s.shipments = new Map();
    return s;
  }
  function saveLogState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  registerLensAction("logistics", "shipments-list", (ctx, _artifact, _params = {}) => {
    const state = getLogState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return {
      ok: true,
      result: {
        shipments: state.shipments.get(userId) || [],
        // Whether live tracking can run at all on this server, so the
        // tracker panel can say so up front instead of swallowing the
        // shipment-track refusal after submit (FIX-logistics-012).
        trackingConfigured: Boolean(process.env.SHIPENGINE_API_KEY || process.env.EASYPOST_API_KEY),
      },
    };
  });

  /**
   * shipment-track — Real-time carrier tracking. Per "everything must
   * be real" directive: queries the carrier's tracking API directly
   * via the unified ShipEngine / EasyPost broker, no synthesized
   * status grid. Requires SHIPENGINE_API_KEY or EASYPOST_API_KEY for
   * multi-carrier coverage (UPS/FedEx/USPS/DHL); without one the
   * action refuses honestly and the panel says so up front.
   */
  registerLensAction("logistics", "shipment-track", async (ctx, _artifact, params = {}) => {
    const state = getLogState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const saved = params.shipmentId ? findShipmentRecord(userId, params.shipmentId) : null;
    if (params.shipmentId && !saved) return { ok: false, error: "shipment not found" };
    const trackingNumber = String(params.trackingNumber || saved?.trackingNumber || "").trim();
    const carrier = ["UPS", "FedEx", "USPS", "DHL", "Other"].includes(params.carrier) ? params.carrier : (["UPS", "FedEx", "USPS", "DHL", "Other"].includes(saved?.carrier) ? saved.carrier : "UPS");
    if (!trackingNumber) return { ok: false, error: "trackingNumber required" };

    const apiKey = process.env.SHIPENGINE_API_KEY || process.env.EASYPOST_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        // The old text advertised a USPS_TRACKING_USERID fallback that
        // no code path implements — the refusal fired even with it set.
        // The copy now states only what is true (FIX-logistics-012).
        error: "Live shipment tracking is not configured on this server — it requires SHIPENGINE_API_KEY or EASYPOST_API_KEY, and Concord does not synthesize tracking status.",
        meta: { trackingNumber, carrier },
      };
    }
    // Ask the carrier broker. ShipEngine has the broadest free dev tier; try it first.
    let seen;
    if (process.env.SHIPENGINE_API_KEY) {
      try {
        const url = `https://api.shipengine.com/v1/tracking?carrier_code=${encodeURIComponent(carrier.toLowerCase())}&tracking_number=${encodeURIComponent(trackingNumber)}`;
        const r = await fetch(url, { headers: { "API-Key": process.env.SHIPENGINE_API_KEY } });
        if (!r.ok) throw new Error(`shipengine ${r.status}`);
        const data = await r.json();
        const events = (data.events || []).map((e) => ({
          at: e.occurred_at,
          location: [e.city_locality, e.state_province, e.country_code].filter(Boolean).join(", "),
          description: e.description,
        }));
        seen = { rawStatus: data.status_code, events, etaDate: data.estimated_delivery_date, source: "shipengine" };
      } catch (e) {
        return { ok: false, error: `shipengine unreachable: ${e instanceof Error ? e.message : String(e)}` };
      }
    } else {
      try {
        const r = await fetch(`https://api.easypost.com/v2/trackers`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ tracker: { tracking_code: trackingNumber, carrier } }),
        });
        if (!r.ok) throw new Error(`easypost ${r.status}`);
        const data = await r.json();
        const events = (data.tracking_details || []).map((e) => ({
          at: e.datetime,
          location: [e.tracking_location?.city, e.tracking_location?.state, e.tracking_location?.country].filter(Boolean).join(", "),
          description: e.message,
        }));
        seen = { rawStatus: data.status, events, etaDate: data.est_delivery_date, source: "easypost" };
      } catch (e) {
        return { ok: false, error: `easypost unreachable: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
    // The carrier's word updates the saved shipment (the one matching this
    // tracking number, or the one named); a number we have not saved becomes one.
    let ship = saved || findShipmentRecord(userId, trackingNumber);
    if (!ship) {
      const made = createShipmentRecord(userId, { trackingNumber, carrier }, "logistics");
      if (!made.ok) return made;
      ship = made.shipment;
    }
    if (saved && !saved.trackingNumber) saved.trackingNumber = trackingNumber;
    const mapped = carrierStatus(seen.rawStatus);
    let warning = null;
    if (mapped && mapped !== ship.status) {
      const r = setShipmentStatus(userId, ship, mapped, { location: seen.events[seen.events.length - 1]?.location || "", byHand: false });
      if (r.warning) warning = r.warning;
    } else if (mapped) {
      ship.statusByHand = false;
    }
    Object.assign(ship, {
      carrier, events: seen.events, source: seen.source,
      currentLocation: seen.events[seen.events.length - 1]?.location || ship.currentLocation,
      etaDate: seen.etaDate || ship.etaDate,
    });
    saveLogState();
    return { ok: true, result: { shipment: ship, ...(warning ? { warning } : {}) } };
  });

  /**
   * route-optimize — Nearest-neighbour route-ordering with real driving
   * distances from OSRM (Open Source Routing Machine — free public
   * router at router.project-osrm.org). Per "everything must be real"
   * directive: stop distances come from real road-network routing,
   * not a hash-seeded fake matrix.
   */
  registerLensAction("logistics", "route-optimize", async (_ctx, _artifact, params = {}) => {
    const stops = Array.isArray(params.stops) ? params.stops.filter(s => typeof s === "string" && s.trim()) : [];
    if (stops.length < 2) return { ok: false, error: "need 2+ stops" };
    const startTime = String(params.startTime || "08:00");
    const vehicleType = ["car", "van", "truck", "ev"].includes(params.vehicleType) ? params.vehicleType : "van";
    const mpg = { car: 28, van: 18, truck: 9, ev: 110 }[vehicleType];
    const gasPrice = vehicleType === "ev" ? 0.15 : 3.85;

    // Geocode + distance: prefer caller-supplied stop coords (params.coords
    // = [{ lat, lng }, ...]), else fall back to Nominatim (OSM geocoder,
    // free no key, 1 req/sec courtesy limit) for each address.
    let coords = Array.isArray(params.coords) ? params.coords : null;
    if (!coords) {
      // Nominatim allows 1 req/s app-wide, so geocoding is capped per call
      // (checked before any fetch). Callers with more stops pass params.coords.
      if (stops.length > MAX_GEOCODED_STOPS) {
        return { ok: false, status: 400, error: `too many stops to geocode: ${stops.length} > ${MAX_GEOCODED_STOPS} — pass params.coords=[{lat,lng}...] to route more stops` };
      }
      coords = [];
      try {
        for (const addr of stops) {
          const geo = await nominatimSearch(addr, { limit: 1 });
          if (!geo.ok) throw new Error(geo.error);
          const hit = geo.data[0];
          if (!hit) throw new Error(`address not found: ${addr}`);
          coords.push({ lat: Number(hit.lat), lng: Number(hit.lon) });
        }
      } catch (e) {
        return { ok: false, error: `geocoding unreachable: ${e instanceof Error ? e.message : String(e)} — pass params.coords=[{lat,lng}...] to bypass geocoding` };
      }
    }
    if (coords.length !== stops.length) return { ok: false, error: "coords length must match stops length" };

    // OSRM table service returns a duration+distance matrix for all
    // stop pairs in one call. Distances in metres.
    const coordStr = coords.map((c) => `${c.lng},${c.lat}`).join(";");
    let distMatrix;
    try {
      const url = `https://router.project-osrm.org/table/v1/driving/${coordStr}?annotations=distance,duration`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`osrm ${r.status}`);
      const data = await r.json();
      if (!data?.distances) throw new Error("osrm returned no distance matrix");
      // Convert metres → miles.
      distMatrix = data.distances.map((row) => row.map((d) => (d || 0) / 1609.34));
    } catch (e) {
      return { ok: false, error: `osrm unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
    const enteredOrder = stops.map((_, i) => i);
    function totalDist(order) {
      let total = 0;
      for (let i = 0; i < order.length - 1; i++) total += distMatrix[order[i]][order[i + 1]];
      return total;
    }
    const enteredDist = totalDist(enteredOrder);
    const visited = new Set([0]);
    const order = [0];
    while (visited.size < stops.length) {
      const last = order[order.length - 1];
      let best = -1, bestD = Infinity;
      for (let j = 0; j < stops.length; j++) {
        if (visited.has(j)) continue;
        const d = distMatrix[last][j];
        if (d < bestD) { bestD = d; best = j; }
      }
      visited.add(best);
      order.push(best);
    }
    const optimizedDist = totalDist(order);

    let totalDuration = 0;
    const [hh, mm] = startTime.split(":").map(Number);
    let nowMin = hh * 60 + (mm || 0);
    const optimizedStops = order.map((stopIdx, i) => {
      const dist = i === 0 ? 0 : distMatrix[order[i - 1]][stopIdx];
      const drive = dist / 35 * 60;
      const dwell = i === 0 ? 0 : 10;
      nowMin += drive + dwell;
      totalDuration += drive + dwell;
      return {
        order: i + 1,
        address: stops[stopIdx],
        // Real coords the geocoding/OSRM step above already resolved — not a
        // new lookup. Exposed so the frontend can render an actual route
        // line instead of just the address list.
        lat: coords[stopIdx].lat,
        lng: coords[stopIdx].lng,
        arrivalTime: `${String(Math.floor(nowMin / 60) % 24).padStart(2, "0")}:${String(Math.round(nowMin % 60)).padStart(2, "0")}`,
        durationMin: drive + dwell,
        distanceMi: dist,
      };
    });
    const fuelCostUsd = optimizedDist / mpg * gasPrice;
    return {
      ok: true,
      result: {
        totalDistanceMi: optimizedDist,
        totalDurationMin: totalDuration,
        totalDistanceSavedMi: Math.max(0, enteredDist - optimizedDist),
        totalDurationSavedMin: Math.max(0, (enteredDist - optimizedDist) / 35 * 60),
        fuelCostUsd,
        stops: optimizedStops,
      },
    };
  });

  // The Warehouse tab reads and writes the one stock store the shop floor uses
  // (lib/ops-stock.js), so a SKU added in Manufacturing shows here and back.
  function warehouseRow(x) {
    const available = x.onHand - x.allocated;
    return {
      id: x.id, sku: x.sku, name: x.name,
      quantity: x.onHand, allocated: x.allocated, available,
      reorderPoint: x.reorderPoint, bin: x.location, category: x.kind,
      unitCost: x.unitCost,
      // No sales history is recorded, so no velocity or days-of-stock is shown.
      weeklyVelocity: null, daysOfStock: null,
    };
  }

  registerLensAction("logistics", "inventory-list", (ctx, _artifact, _params = {}) => {
    const list = stockList(logActor(ctx)) || [];
    return {
      ok: true,
      result: {
        items: list.map(warehouseRow),
        source: list.length === 0 ? "empty" : "entered-by-hand",
        notes: list.length === 0 ? "Add the first SKU to start your stock list." : null,
      },
    };
  });

  registerLensAction("logistics", "inventory-add", (ctx, _artifact, params = {}) => {
    const userId = logActor(ctx);
    const sku = String(params.sku ?? "").trim();
    if (!sku) return { ok: false, error: "SKU is required" };
    if (!stockList(userId)) return { ok: false, error: "STATE unavailable" };
    if (findSku(userId, sku)) return { ok: false, error: `${sku} is already in stock; use Count to change the quantity` };
    const qty = params.quantity == null || params.quantity === "" ? 0 : qtyOrNull(params.quantity);
    if (qty == null) return { ok: false, error: "Quantity must be zero or more" };
    const reorder = params.reorderPoint == null || params.reorderPoint === "" ? 0 : qtyOrNull(params.reorderPoint);
    if (reorder == null) return { ok: false, error: "Reorder point must be zero or more" };
    const item = ensureSku(userId, sku, { name: String(params.name || "").trim() || sku, location: String(params.bin || "").trim() || "Stockroom", kind: params.category || "raw_material" });
    item.onHand = qty; item.reorderPoint = reorder;
    if (params.unitCost != null && params.unitCost !== "") {
      const c = qtyOrNull(params.unitCost);
      if (c == null) return { ok: false, error: "Unit cost must be zero or more" };
      item.unitCost = c;
    }
    requestSave();
    return { ok: true, result: { item: warehouseRow(item) } };
  });

  registerLensAction("logistics", "inventory-count", (ctx, _artifact, params = {}) => {
    const item = findSku(logActor(ctx), params.sku);
    if (!item) return { ok: false, error: "SKU not found" };
    const counted = qtyOrNull(params.counted);
    if (counted == null) return { ok: false, error: "Counted quantity must be zero or more" };
    if (counted < item.allocated) return { ok: false, error: `${item.allocated} are allocated to work orders; the count cannot be lower` };
    const before = item.onHand;
    item.onHand = counted;
    requestSave();
    return { ok: true, result: { item: warehouseRow(item), before, after: counted, difference: counted - before } };
  });

  registerLensAction("logistics", "inventory-move", (ctx, _artifact, params = {}) => {
    const item = findSku(logActor(ctx), params.sku);
    if (!item) return { ok: false, error: "SKU not found" };
    const bin = String(params.bin ?? "").trim();
    if (!bin) return { ok: false, error: "Bin is required" };
    const from = item.location;
    item.location = bin;
    requestSave();
    return { ok: true, result: { item: warehouseRow(item), from, to: bin } };
  });

  // ─── Full-app parity: FedEx + Project44 + SAP TMS 2026 ─────────────

  function uidLog(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function logActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function ensureLogState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.logisticsLens) STATE.logisticsLens = {};
    return STATE.logisticsLens;
  }
  function ensureLogBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }
  function findOwnedShipment(s, userId, key) {
    const k = String(key || "").trim();
    if (!k) return null;
    return ensureLogBucket(s, "shipments", userId).find((x) =>
      x.id === k || x.reference === k || (x.trackingNumber && x.trackingNumber === k) || (x.poNumber && x.poNumber === k)
    ) || null;
  }
  // LG-F1: a date-only estimated delivery ("2026-12-04", what the
  // date input sends) names a calendar date, not an instant — a
  // delivery anywhere on that date is on time. The old comparison
  // parsed the date as UTC midnight and added a 12-hour grace, a
  // deadline of noon UTC: a shipment delivered 07:10 ET on its
  // estimated date (12:10 UTC) scored late by ten minutes, while
  // the same scenario delivered before 07:00 ET scored on time.
  // Date-only estimates now compare by calendar date (the domain's
  // UTC calendar, as deliveredToday already reads it); a full
  // timestamp estimate keeps the instant comparison with its
  // 12-hour grace.
  function deliveryOnTime(estimatedDelivery, actualDelivery) {
    const actual = new Date(actualDelivery).getTime();
    if (!Number.isFinite(actual)) return false;
    const raw = String(estimatedDelivery || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return new Date(actual).toISOString().slice(0, 10) <= raw;
    }
    const estimated = new Date(raw).getTime();
    return Number.isFinite(estimated) && actual <= estimated + 12 * 3600_000;
  }
  // ── Shipments CRUD ────────────────────────────────────────────

  registerLensAction("logistics", "shipments-create", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const origin = String(params.origin || "").trim();
    const destination = String(params.destination || "").trim();
    const fromPo = params.direction === "inbound" && String(params.poNumber || "").trim();
    // An inbound shipment made from a purchase order takes its origin from the supplier.
    if ((!origin && !fromPo) || !destination) return { ok: false, error: "origin and destination required" };
    // One store with Supply Chain (lib/ops-shipments.js): validates the date and
    // stock lines, numbers it SH-<n>, and records inbound/outbound.
    const r = createShipmentRecord(userId, params, "logistics");
    if (!r.ok) return r;
    saveLogState();
    return { ok: true, result: { shipment: r.shipment } };
  });

  // Outbound: take the shipment's stock lines off the shelf and send it.
  registerLensAction("logistics", "shipments-dispatch", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shp = findShipmentRecord(userId, params.id);
    if (!shp) return { ok: false, error: "shipment not found" };
    const r = setShipmentStatus(userId, shp, "picked_up", { location: String(params.location || ""), byHand: true });
    if (!r.ok) return r;
    saveLogState();
    return { ok: true, result: { shipment: shp, stockMoved: r.moved } };
  });

  registerLensAction("logistics", "shipments-get", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const shipment = ensureLogBucket(s, "shipments", userId).find(x => x.id === id || x.trackingNumber === id);
    if (!shipment) return { ok: false, error: "shipment not found" };
    return { ok: true, result: { shipment } };
  });

  registerLensAction("logistics", "shipments-delete", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const list = ensureLogBucket(s, "shipments", userId);
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) return { ok: false, error: "shipment not found" };
    list.splice(idx, 1);
    for (const bucket of ["pods", "dockAppointments", "shipmentEvents", "exceptions"]) {
      const related = ensureLogBucket(s, bucket, userId);
      for (let i = related.length - 1; i >= 0; i--) {
        if (related[i].shipmentId === id) related.splice(i, 1);
      }
    }
    saveLogState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("logistics", "shipments-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shp = ensureLogBucket(s, "shipments", userId).find(x => x.id === String(params.id || ""));
    if (!shp) return { ok: false, error: "shipment not found" };
    if (params.origin != null) shp.origin = String(params.origin).trim().slice(0, 160);
    if (params.destination != null) shp.destination = String(params.destination).trim().slice(0, 160);
    if (params.poNumber != null) shp.poNumber = String(params.poNumber).trim().slice(0, 40);
    if (params.consignee != null) shp.consignee = String(params.consignee).trim().slice(0, 120);
    if (params.trackingNumber != null) shp.trackingNumber = String(params.trackingNumber).trim().slice(0, 40) || null;
    saveLogState();
    return { ok: true, result: { shipment: shp } };
  });

  function deleteLogRow(ctx, bucket, id) {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const list = ensureLogBucket(s, bucket, userId);
    const idx = list.findIndex(x => x.id === String(id || ""));
    if (idx < 0) return { ok: false, error: "not found" };
    list.splice(idx, 1);
    saveLogState();
    return { ok: true, result: { id: String(id), deleted: true } };
  }

  registerLensAction("logistics", "pickups-delete", (ctx, _a, params = {}) => deleteLogRow(ctx, "pickups", params.id));
  registerLensAction("logistics", "pods-delete", (ctx, _a, params = {}) => deleteLogRow(ctx, "pods", params.id));
  registerLensAction("logistics", "loads-delete", (ctx, _a, params = {}) => deleteLogRow(ctx, "loads", params.id));
  registerLensAction("logistics", "freight-invoices-delete", (ctx, _a, params = {}) => deleteLogRow(ctx, "freightInvoices", params.id));
  registerLensAction("logistics", "dock-appointments-delete", (ctx, _a, params = {}) => deleteLogRow(ctx, "dockAppointments", params.id));
  registerLensAction("logistics", "docks-delete", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const list = ensureLogBucket(s, "docks", userId);
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) return { ok: false, error: "not found" };
    list.splice(idx, 1);
    const appts = ensureLogBucket(s, "dockAppointments", userId);
    for (let i = appts.length - 1; i >= 0; i--) if (appts[i].dockId === id) appts.splice(i, 1);
    saveLogState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("logistics", "shipments-set-status", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const status = ["label_created", "picked_up", "in_transit", "out_for_delivery", "delivered", "exception", "returned", "booked", "customs"].includes(params.status) ? params.status : null;
    if (!status) return { ok: false, error: "invalid status" };
    const shp = ensureLogBucket(s, "shipments", userId).find(x => x.id === id);
    if (!shp) return { ok: false, error: "shipment not found" };
    // Going out moves outbound stock first; a refusal leaves everything as it was.
    const r = setShipmentStatus(userId, shp, status, { location: String(params.location || ""), byHand: true });
    if (!r.ok) return r;
    saveLogState();
    return { ok: true, result: { shipment: shp, stockMoved: r.moved } };
  });

  // ── Carriers ──────────────────────────────────────────────────

  registerLensAction("logistics", "carriers-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const carriers = ensureLogBucket(s, "carriers", userId);
    return { ok: true, result: { carriers } };
  });

  registerLensAction("logistics", "carriers-add", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const name = String(params.name || "").trim();
    const code = String(params.code || "").trim().toUpperCase();
    if (!name || !code) return { ok: false, error: "name and code required" };
    const carrier = {
      id: uidLog("car"), name, code,
      scac: String(params.scac || "").toUpperCase(),
      modes: Array.isArray(params.modes) ? params.modes : ["parcel"],
      accountNumber: String(params.accountNumber || ""),
      // Per-carrier secrets are not kept. Live rates use the same server
      // env keys as shipment-track (SHIPENGINE_API_KEY / EASYPOST_API_KEY).
      apiKey: params.apiKey ? "[redacted]" : null,
      active: true,
      createdAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "carriers", userId).push(carrier);
    saveLogState();
    return { ok: true, result: { carrier } };
  });

  registerLensAction("logistics", "carriers-delete", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const list = ensureLogBucket(s, "carriers", userId);
    const idx = list.findIndex(c => c.id === id);
    if (idx < 0) return { ok: false, error: "carrier not found" };
    list.splice(idx, 1);
    saveLogState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("logistics", "carriers-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const row = ensureLogBucket(s, "carriers", userId).find(c => c.id === String(params.id || ""));
    if (!row) return { ok: false, error: "carrier not found" };
    const name = params.name != null ? String(params.name).trim() : row.name;
    if (!name || name.length > 80) return { ok: false, error: "invalid_input", message: "Carrier name must be 1 to 80 characters." };
    row.name = name;
    saveLogState();
    return { ok: true, result: { carrier: row } };
  });

  registerLensAction("logistics", "pickups-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const row = ensureLogBucket(s, "pickups", userId).find(p => p.id === String(params.id || ""));
    if (!row) return { ok: false, error: "pickup not found" };
    if (params.address != null) row.address = String(params.address).trim().slice(0, 160);
    if (params.confirmationNumber != null) row.confirmationNumber = String(params.confirmationNumber).trim().slice(0, 40) || null;
    saveLogState();
    return { ok: true, result: { pickup: row } };
  });

  registerLensAction("logistics", "docks-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const row = ensureLogBucket(s, "docks", userId).find(d => d.id === String(params.id || ""));
    if (!row) return { ok: false, error: "not found" };
    const name = params.name != null ? String(params.name).trim() : row.name;
    if (!name) return { ok: false, error: "invalid_input", message: "A dock needs a name." };
    row.name = name.slice(0, 80);
    if (params.facility != null) row.facility = String(params.facility).trim().slice(0, 80);
    saveLogState();
    return { ok: true, result: { dock: row } };
  });

  registerLensAction("logistics", "loads-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const row = ensureLogBucket(s, "loads", userId).find(l => l.id === String(params.id || ""));
    if (!row) return { ok: false, error: "not found" };
    if (params.origin != null) row.origin = String(params.origin).trim().slice(0, 160);
    if (params.destination != null) row.destination = String(params.destination).trim().slice(0, 160);
    saveLogState();
    return { ok: true, result: { load: row } };
  });

  // ── Rate quoting ──────────────────────────────────────────────
  // Live dollars come only from ShipEngine or EasyPost, the same env keys
  // shipment-track already uses. With no key, either say so or return a
  // straight-line distance from the route-optimize geocoder, labeled as an
  // estimate. Never a hash of the address.

  // User-stored codes (SCAC or a short name) vs the codes the brokers return.
  // Exact after normalization, plus a few aliases. "ups" must not match "usps".
  function normCarrierCode(code) {
    return String(code || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  }
  const CARRIER_CODE_GROUPS = [
    ["ups"],
    ["fedex", "fdx", "fxfe", "fdeg"],
    ["usps", "stampscom", "endicia"],
    ["dhl", "dhlexpress", "dhlglobalmail"],
  ];
  function carriersMatch(userCode, apiCode) {
    const a = normCarrierCode(userCode);
    const b = normCarrierCode(apiCode);
    if (!a || !b) return false;
    if (a === b) return true;
    return CARRIER_CODE_GROUPS.some((g) => g.includes(a) && g.includes(b));
  }

  function parseLaneAddress(raw) {
    const line1 = String(raw || "").trim();
    const zipMatch = line1.match(/\b(\d{5})(?:-\d{4})?\s*$/);
    const postal = zipMatch ? zipMatch[1] : "";
    let rest = postal ? line1.slice(0, zipMatch.index).trim().replace(/,\s*$/, "") : line1;
    let state = "";
    const commaState = rest.match(/^(.*),\s*([A-Za-z]{2})$/);
    const spaceState = rest.match(/^(.*)\s+([A-Za-z]{2})$/);
    if (commaState) { rest = commaState[1].trim(); state = commaState[2].toUpperCase(); }
    else if (spaceState) { rest = spaceState[1].trim(); state = spaceState[2].toUpperCase(); }
    const city = rest.split(",").map((part) => part.trim()).filter(Boolean).pop() || rest;
    return { line1, city, state, postal, country: "US" };
  }

  function brokerAddress(lane, name) {
    const addr = {
      name,
      address_line1: lane.line1 || lane.city || "Unknown",
      city_locality: lane.city || lane.line1,
      country_code: lane.country || "US",
    };
    if (lane.state) addr.state_province = lane.state;
    if (lane.postal) addr.postal_code = lane.postal;
    return addr;
  }

  function ratesNotConfigured(message) {
    return {
      ok: false,
      error: "carrier_rates_not_configured",
      message: message || "Live carrier rates require SHIPENGINE_API_KEY or EASYPOST_API_KEY. Concord does not fabricate shipping quotes.",
    };
  }

  function mapBrokerRate(rate, source) {
    const amount = source === "easypost" ? Number(rate.rate) : Number(rate?.shipping_amount?.amount);
    const daysRaw = rate.delivery_days;
    const transitDays = daysRaw == null || daysRaw === "" ? null : Number(daysRaw);
    return {
      apiCode: source === "easypost" ? rate.carrier : rate.carrier_code,
      serviceLevel: String((source === "easypost" ? rate.service : (rate.service_code || rate.service_type)) || "standard"),
      rateUsd: amount,
      transitDays: Number.isFinite(transitDays) ? transitDays : null,
      // Only the broker's own flag. A short transit time is not a guarantee.
      guaranteed: source === "easypost" ? rate.delivery_date_guaranteed === true : rate.guaranteed_service === true,
    };
  }

  async function fetchShipEngineRates(apiKey, params) {
    const r = await fetch("https://api.shipengine.com/v1/rates", {
      method: "POST",
      headers: { "API-Key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        shipment: {
          validate_address: "no_validation",
          ship_from: brokerAddress(parseLaneAddress(params.origin), "Shipper"),
          ship_to: brokerAddress(parseLaneAddress(params.destination), "Recipient"),
          packages: [{ weight: { value: params.weightLbs, unit: "pound" } }],
        },
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const detail = data?.errors?.[0]?.message || data?.message || "";
      throw new Error(`shipengine ${r.status}${detail ? `: ${detail}` : ""}`);
    }
    const rates = Array.isArray(data?.rate_response?.rates) ? data.rate_response.rates : [];
    return rates.map((rate) => mapBrokerRate(rate, "shipengine")).filter((q) => Number.isFinite(q.rateUsd) && q.rateUsd >= 0);
  }

  async function fetchEasyPostRates(apiKey, params) {
    const from = parseLaneAddress(params.origin);
    const to = parseLaneAddress(params.destination);
    const addr = (lane, name) => {
      const row = {
        name,
        street1: lane.line1 || lane.city || "Unknown",
        country: lane.country || "US",
      };
      if (lane.city) row.city = lane.city;
      if (lane.state) row.state = lane.state;
      if (lane.postal) row.zip = lane.postal;
      return row;
    };
    const r = await fetch("https://api.easypost.com/v2/shipments", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        shipment: {
          from_address: addr(from, "Shipper"),
          to_address: addr(to, "Recipient"),
          // EasyPost parcel weight is ounces.
          parcel: { weight: params.weightLbs * 16 },
        },
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const detail = data?.error?.message || data?.message || "";
      throw new Error(`easypost ${r.status}${detail ? `: ${detail}` : ""}`);
    }
    const rates = Array.isArray(data?.rates) ? data.rates : [];
    return rates.map((rate) => mapBrokerRate(rate, "easypost")).filter((q) => Number.isFinite(q.rateUsd) && q.rateUsd >= 0);
  }

  function attachCarrierQuotes(apiRates, carriers, source) {
    const quotes = [];
    for (const rate of apiRates) {
      const carrier = carriers.find((c) => carriersMatch(c.code, rate.apiCode));
      if (!carrier) continue;
      quotes.push({
        carrierId: carrier.id,
        carrierName: carrier.name,
        carrierCode: carrier.code,
        rateUsd: Math.round(rate.rateUsd * 100) / 100,
        transitDays: rate.transitDays,
        serviceLevel: rate.serviceLevel,
        guaranteed: rate.guaranteed === true,
        estimate: false,
        source,
      });
    }
    quotes.sort((a, b) => a.rateUsd - b.rateUsd);
    return quotes;
  }

  // Same Nominatim lookup route-optimize uses. Miles are straight-line
  // between the two geocoded points, not a driving route and not a price.
  async function geocodeAddress(addr) {
    const geo = await nominatimSearch(addr, { limit: 1 });
    if (!geo.ok) throw new Error(geo.error);
    const lat = Number(geo.data[0]?.lat);
    const lng = Number(geo.data[0]?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error(`address not found: ${addr}`);
    return { lat, lng };
  }

  async function geocodeEstimate(origin, destination, carriers, meta) {
    const from = await geocodeAddress(origin);
    const to = await geocodeAddress(destination);
    const distanceMi = Math.round(haversineMi(from.lat, from.lng, to.lat, to.lng) * 100) / 100;
    return {
      ok: true,
      result: {
        estimate: true,
        guaranteed: false,
        label: "not a carrier quote",
        distanceKind: "geodesic",
        source: "geocode_estimate",
        distanceMi,
        origin,
        destination,
        weightLbs: meta.weightLbs,
        mode: meta.mode,
        quotes: carriers.map((c) => ({
          carrierId: c.id,
          carrierName: c.name,
          carrierCode: c.code,
          rateUsd: null,
          transitDays: null,
          serviceLevel: null,
          guaranteed: false,
          estimate: true,
          label: "not a carrier quote",
        })),
      },
    };
  }

  registerLensAction("logistics", "rates-quote", async (ctx, _a, params = {}) => {
    try {
      const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = logActor(ctx);
      const origin = String(params.origin || "").trim();
      const destination = String(params.destination || "").trim();
      let weightLbs = 1;
      if (params.weightLbs != null && params.weightLbs !== "") {
        weightLbs = Number(params.weightLbs);
        if (!Number.isFinite(weightLbs) || weightLbs <= 0 || weightLbs > 200_000) {
          return { ok: false, error: "invalid_input", message: "Weight must be a number greater than 0." };
        }
      }
      const mode = ["parcel", "ltl", "ftl"].includes(params.mode) ? params.mode : "parcel";
      if (!origin || !destination) return { ok: false, error: "origin and destination required" };
      // This user's carriers only. Another account's rows are a different bucket.
      const mine = ensureLogBucket(s, "carriers", userId);
      if (mine.length === 0) return { ok: false, error: "no carriers configured (use carriers-add first)" };
      const carriers = mine.filter((c) => Array.isArray(c.modes) && c.modes.includes(mode));
      if (carriers.length === 0) return { ok: false, error: "no carriers configured for this mode" };

      const shipKey = process.env.SHIPENGINE_API_KEY;
      const easyKey = process.env.EASYPOST_API_KEY;
      if (!shipKey && !easyKey) {
        try {
          return await geocodeEstimate(origin, destination, carriers, { weightLbs, mode });
        } catch (_geoErr) {
          return ratesNotConfigured();
        }
      }

      try {
        const source = shipKey ? "shipengine" : "easypost";
        const apiRates = shipKey
          ? await fetchShipEngineRates(shipKey, { origin, destination, weightLbs })
          : await fetchEasyPostRates(easyKey, { origin, destination, weightLbs });
        const quotes = attachCarrierQuotes(apiRates, carriers, source);
        const result = {
          quotes,
          origin,
          destination,
          weightLbs,
          mode,
          estimate: false,
          source,
        };
        if (quotes.length === 0) result.note = "The carrier API returned no rates for the carriers on this account.";
        return { ok: true, result };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith("shipengine") || msg.startsWith("easypost")) return { ok: false, error: msg };
        return { ok: false, error: `carrier rates unreachable: ${msg}` };
      }
    } catch (e) { return handlerFailure(e); }
  });

  // ── Pickup scheduling ─────────────────────────────────────────

  registerLensAction("logistics", "pickups-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const pickups = ensureLogBucket(s, "pickups", userId);
    return { ok: true, result: { pickups } };
  });

  registerLensAction("logistics", "pickups-schedule", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const carrierId = String(params.carrierId || "");
    const address = String(params.address || "").trim();
    const date = String(params.date || "").slice(0, 10);
    if (!carrierId || !address || !date) return { ok: false, error: "carrierId, address, date required" };
    const carriers = ensureLogBucket(s, "carriers", userId);
    const carrier = carriers.find(c => c.id === carrierId);
    if (!carrier) return { ok: false, error: "carrier not found" };
    const pickup = {
      id: uidLog("pkp"), carrierId, carrierName: carrier.name,
      address, date,
      timeWindow: String(params.timeWindow || "9am-5pm"),
      packageCount: Math.max(1, Number(params.packageCount) || 1),
      status: "scheduled",
      // Concord does not contact the carrier; only a confirmation the user got from them is stored.
      confirmationNumber: String(params.confirmationNumber || "").trim().slice(0, 40) || null,
      carrierNotified: false,
      createdAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "pickups", userId).push(pickup);
    saveLogState();
    return { ok: true, result: { pickup } };
  });

  registerLensAction("logistics", "pickups-cancel", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const pickup = ensureLogBucket(s, "pickups", userId).find(p => p.id === id);
    if (!pickup) return { ok: false, error: "pickup not found" };
    pickup.status = "cancelled";
    saveLogState();
    return { ok: true, result: { pickup } };
  });

  // ── Proof of delivery (signature/photo/GPS) ───────────────────

  registerLensAction("logistics", "delivery-confirm", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = String(params.shipmentId || "");
    if (!shipmentId) return { ok: false, error: "shipmentId required" };
    const shp = findOwnedShipment(s, userId, shipmentId);
    if (!shp) return { ok: false, error: "shipment not found" };
    const pod = {
      id: uidLog("pod"), shipmentId,
      signatureName: String(params.signatureName || ""),
      signatureUrl: params.signatureUrl || null,
      photoUrl: params.photoUrl || null,
      gpsLat: params.gpsLat != null ? Number(params.gpsLat) : null,
      gpsLng: params.gpsLng != null ? Number(params.gpsLng) : null,
      deliveredAt: new Date().toISOString(),
      receivedBy: String(params.receivedBy || params.signatureName || ""),
    };
    ensureLogBucket(s, "pods", userId).push(pod);
    shp.status = "delivered";
    shp.actualDelivery = pod.deliveredAt;
    shp.podId = pod.id;
    saveLogState();
    return { ok: true, result: { pod, shipment: shp } };
  });

  // Packing slip PDF for one saved shipment. A printout, not a carrier label.
  registerLensAction("logistics", "packing-slip-pdf", async (ctx, _a, params = {}) => {
    try {
      const shp = findShipmentRecord(logActor(ctx), params.shipmentId);
      if (!shp) return { ok: false, error: "shipment not found" };
      const buf = await buildPackingSlipPdf({ shipment: shp });
      return { ok: true, result: { fileName: `packing-slip-${String(shp.reference).replace(/[^A-Za-z0-9]+/g, "-")}.pdf`, mime: "application/pdf", base64: buf.toString("base64") } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("logistics", "pods-list", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = params.shipmentId ? String(params.shipmentId) : null;
    const all = ensureLogBucket(s, "pods", userId);
    const filtered = shipmentId ? all.filter(p => p.shipmentId === shipmentId) : all;
    return { ok: true, result: { pods: filtered.slice().reverse() } };
  });

  // ── Dock appointments + scheduling (Project44-style) ──────────

  registerLensAction("logistics", "docks-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const docks = ensureLogBucket(s, "docks", userId);
    return { ok: true, result: { docks } };
  });

  registerLensAction("logistics", "docks-create", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const name = String(params.name || "").trim();
    const facility = String(params.facility || "").trim();
    if (!name || !facility) return { ok: false, error: "name and facility required" };
    const dock = {
      id: uidLog("dock"), name, facility,
      kind: ["loading", "unloading", "cross_dock"].includes(params.kind) ? params.kind : "loading",
      status: "available",
      hoursStart: String(params.hoursStart || "06:00"),
      hoursEnd: String(params.hoursEnd || "22:00"),
      createdAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "docks", userId).push(dock);
    saveLogState();
    return { ok: true, result: { dock } };
  });

  registerLensAction("logistics", "dock-appointments-list", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const date = params.date ? String(params.date).slice(0, 10) : null;
    const all = ensureLogBucket(s, "dockAppointments", userId);
    const filtered = date ? all.filter(a => a.date === date) : all;
    return { ok: true, result: { appointments: filtered } };
  });

  registerLensAction("logistics", "dock-appointments-book", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const dockId = String(params.dockId || "");
    const date = String(params.date || "").slice(0, 10);
    const startTime = String(params.startTime || "");
    const durationMin = Math.max(15, Number(params.durationMin) || 60);
    if (!dockId || !date || !startTime) return { ok: false, error: "dockId, date, startTime required" };
    const dock = ensureLogBucket(s, "docks", userId).find(d => d.id === dockId);
    if (!dock) return { ok: false, error: "dock not found" };
    // Check for conflicts
    const existing = ensureLogBucket(s, "dockAppointments", userId).filter(a => a.dockId === dockId && a.date === date && a.status === "scheduled");
    const newStart = parseInt(startTime.split(":")[0]) * 60 + parseInt(startTime.split(":")[1] || "0");
    const newEnd = newStart + durationMin;
    for (const ex of existing) {
      const exStart = parseInt(ex.startTime.split(":")[0]) * 60 + parseInt(ex.startTime.split(":")[1] || "0");
      const exEnd = exStart + ex.durationMin;
      if (newStart < exEnd && newEnd > exStart) {
        return { ok: false, error: `slot conflicts with existing appointment ${ex.startTime}` };
      }
    }
    const apt = {
      id: uidLog("dap"), dockId, dockName: dock.name, date, startTime, durationMin,
      carrierId: params.carrierId ? String(params.carrierId) : null,
      shipmentId: params.shipmentId ? String(params.shipmentId) : null,
      truckNumber: String(params.truckNumber || ""),
      kind: ["pickup", "delivery"].includes(params.kind) ? params.kind : "delivery",
      status: "scheduled",
      createdAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "dockAppointments", userId).push(apt);
    saveLogState();
    return { ok: true, result: { appointment: apt } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("logistics", "dock-appointments-cancel", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const apt = ensureLogBucket(s, "dockAppointments", userId).find(a => a.id === id);
    if (!apt) return { ok: false, error: "appointment not found" };
    apt.status = "cancelled";
    saveLogState();
    return { ok: true, result: { appointment: apt } };
  });

  // ── Fleet vehicles ────────────────────────────────────────────

  registerLensAction("logistics", "fleet-vehicles-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const vehicles = ensureLogBucket(s, "fleetVehicles", userId);
    return { ok: true, result: { vehicles } };
  });

  registerLensAction("logistics", "fleet-vehicles-add", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const number = String(params.number || "").trim();
    if (!number) return { ok: false, error: "number (truck/unit number) required", message: "Truck number is required." };
    if (number.length > 40) return { ok: false, error: "invalid_input", message: "Truck number must be 40 characters or fewer." };
    let year = null;
    if (params.year != null && params.year !== "") {
      year = Number(params.year);
      const maxYear = new Date().getFullYear() + 1;
      if (!Number.isInteger(year) || year < 1900 || year > maxYear) {
        return { ok: false, error: "invalid_input", message: `Year must be a whole year from 1900 to ${maxYear}.` };
      }
    }
    let capacityLbs = 0;
    if (params.capacityLbs != null && params.capacityLbs !== "") {
      capacityLbs = Number(params.capacityLbs);
      if (!Number.isFinite(capacityLbs) || capacityLbs < 0 || capacityLbs > 200000) {
        return { ok: false, error: "invalid_input", message: "Capacity must be a number from 0 to 200,000 pounds." };
      }
    }
    const vehicle = {
      id: uidLog("veh"), number,
      kind: ["box_truck", "tractor", "trailer", "van", "pickup"].includes(params.kind) ? params.kind : "box_truck",
      make: String(params.make || ""),
      model: String(params.model || ""),
      year,
      vin: String(params.vin || ""),
      mileage: Math.max(0, Number(params.mileage) || 0),
      fuelType: String(params.fuelType || "diesel"),
      capacityLbs,
      status: "available",
      assignedDriverId: null,
      lat: params.lat != null ? Number(params.lat) : null,
      lng: params.lng != null ? Number(params.lng) : null,
      lastMaintenanceMileage: 0,
      addedAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "fleetVehicles", userId).push(vehicle);
    saveLogState();
    return { ok: true, result: { vehicle } };
  });

  registerLensAction("logistics", "fleet-vehicles-update-status", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const status = ["available", "in_use", "maintenance", "out_of_service"].includes(params.status) ? params.status : null;
    if (!status) return { ok: false, error: "valid status required" };
    const vehicle = ensureLogBucket(s, "fleetVehicles", userId).find(v => v.id === id);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    vehicle.status = status;
    if (params.mileage != null) vehicle.mileage = Math.max(vehicle.mileage, Number(params.mileage));
    if (params.lat != null) vehicle.lat = Number(params.lat);
    if (params.lng != null) vehicle.lng = Number(params.lng);
    saveLogState();
    return { ok: true, result: { vehicle } };
  });

  registerLensAction("logistics", "fleet-vehicles-delete", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const list = ensureLogBucket(s, "fleetVehicles", userId);
    const idx = list.findIndex(v => v.id === id);
    if (idx < 0) return { ok: false, error: "vehicle not found" };
    list.splice(idx, 1);
    saveLogState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Load board (DAT-shape FTL marketplace) ────────────────────

  registerLensAction("logistics", "loads-list", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const status = params.status ? String(params.status) : null;
    const all = ensureLogBucket(s, "loads", userId);
    const loads = status ? all.filter(l => l.status === status) : all;
    return { ok: true, result: { loads } };
  });

  registerLensAction("logistics", "loads-post", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const origin = String(params.origin || "").trim();
    const destination = String(params.destination || "").trim();
    const ratePerMile = Number(params.ratePerMile);
    const weightLbs = Number(params.weightLbs);
    if (!origin || !destination) return { ok: false, error: "origin and destination required", message: "Origin and destination are required." };
    if (!Number.isFinite(ratePerMile) || ratePerMile <= 0) return { ok: false, error: "ratePerMile must be > 0", message: "Rate per mile must be a number greater than 0." };
    if (!Number.isFinite(weightLbs) || weightLbs <= 0) return { ok: false, error: "invalid_input", message: "Weight must be a number greater than 0." };
    const load = {
      id: uidLog("load"), origin, destination, ratePerMile, weightLbs,
      equipment: String(params.equipment || "dry_van"),
      pickupDate: params.pickupDate || null,
      deliveryDate: params.deliveryDate || null,
      commodity: String(params.commodity || ""),
      status: "available",
      bids: [],
      postedAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "loads", userId).push(load);
    saveLogState();
    return { ok: true, result: { load } };
  });

  registerLensAction("logistics", "loads-bid", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const amount = Number(params.amount);
    const carrierId = String(params.carrierId || "");
    if (!id || !carrierId) return { ok: false, error: "id and carrierId required" };
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const load = ensureLogBucket(s, "loads", userId).find(l => l.id === id);
    if (!load) return { ok: false, error: "load not found" };
    if (load.status !== "available") return { ok: false, error: `load is ${load.status}` };
    load.bids.push({ carrierId, amount, bidAt: new Date().toISOString() });
    saveLogState();
    return { ok: true, result: { load } };
  });

  registerLensAction("logistics", "loads-accept-bid", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const carrierId = String(params.carrierId || "");
    const load = ensureLogBucket(s, "loads", userId).find(l => l.id === id);
    if (!load) return { ok: false, error: "load not found" };
    const bid = load.bids.find(b => b.carrierId === carrierId);
    if (!bid) return { ok: false, error: "bid from that carrier not found" };
    load.status = "booked";
    load.bookedCarrierId = carrierId;
    load.bookedAt = new Date().toISOString();
    load.bookedAmount = bid.amount;
    saveLogState();
    return { ok: true, result: { load } };
  });

  // ── Shipment events stream (EDI-shape) ────────────────────────

  registerLensAction("logistics", "shipment-events", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = params.shipmentId ? String(params.shipmentId) : null;
    const all = ensureLogBucket(s, "shipmentEvents", userId);
    const events = shipmentId ? all.filter(e => e.shipmentId === shipmentId) : all;
    return { ok: true, result: { events: events.slice().reverse() } };
  });

  // ── Dashboard summary (TmsShell data source) ──────────────────

  registerLensAction("logistics", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipments = ensureLogBucket(s, "shipments", userId);
    const carriers = ensureLogBucket(s, "carriers", userId);
    const vehicles = ensureLogBucket(s, "fleetVehicles", userId);
    const pickups = ensureLogBucket(s, "pickups", userId);
    const docks = ensureLogBucket(s, "docks", userId);
    const loads = ensureLogBucket(s, "loads", userId);
    const today = new Date().toISOString().slice(0, 10);
    const inTransit = shipments.filter(s => s.status === "in_transit" || s.status === "out_for_delivery").length;
    const deliveredToday = shipments.filter(s => (s.actualDelivery || "").slice(0, 10) === today).length;
    const exceptions = shipments.filter(s => s.status === "exception").length;
    const onTimePct = (() => {
      const completed = shipments.filter(s => s.status === "delivered" && s.estimatedDelivery);
      if (completed.length === 0) return null;
      const onTime = completed.filter(s => deliveryOnTime(s.estimatedDelivery, s.actualDelivery));
      return Math.round((onTime.length / completed.length) * 100);
    })();
    return {
      ok: true,
      result: {
        totalShipments: shipments.length,
        inTransit,
        deliveredToday,
        exceptions,
        onTimePct,
        onTimeReason: onTimePct == null ? "no_sample" : null,
        carrierCount: carriers.length,
        vehicles: vehicles.length,
        vehiclesInUse: vehicles.filter(v => v.status === "in_use").length,
        pickupsToday: pickups.filter(p => p.date === today && p.status === "scheduled").length,
        dockCount: docks.length,
        loadsAvailable: loads.filter(l => l.status === "available").length,
        loadsBooked: loads.filter(l => l.status === "booked").length,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ════════════════════════════════════════════════════════════════
  //  Feature-parity backlog (vs Project44 / FourKites visibility)
  // ════════════════════════════════════════════════════════════════

  function haversineMi(lat1, lng1, lat2, lng2) {
    const R = 3958.8;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // ── [L] Real-time GPS / ELD tracking feed with live ETA recalc ──
  // A shipment carries a tracking record: an origin/destination geo pair,
  // a list of timestamped GPS pings (real user/ELD input), and a target
  // distance. Each ping recomputes remaining distance + a live ETA from
  // the average speed measured between the last two real pings.

  function initGpsTrack(ctx, _a, params = {}) {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const typedId = String(params.shipmentId || "").trim();
    if (!typedId) return { ok: false, error: "shipmentId required" };
    const known = findOwnedShipment(s, userId, typedId);
    const shipmentId = known ? known.id : typedId;
    const oLat = Number(params.originLat), oLng = Number(params.originLng);
    const dLat = Number(params.destLat), dLng = Number(params.destLng);
    if (![oLat, oLng, dLat, dLng].every(Number.isFinite)) {
      return { ok: false, error: "originLat, originLng, destLat, destLng required (numeric)" };
    }
    const totalDistanceMi = haversineMi(oLat, oLng, dLat, dLng);
    const track = {
      id: uidLog("trk"), shipmentId,
      origin: { lat: oLat, lng: oLng },
      destination: { lat: dLat, lng: dLng },
      totalDistanceMi: Math.round(totalDistanceMi * 100) / 100,
      pings: [],
      etaIso: null,
      status: "awaiting_first_ping",
      createdAt: new Date().toISOString(),
    };
    const list = ensureLogBucket(s, "gpsTracks", userId);
    const existingIdx = list.findIndex(t => t.shipmentId === shipmentId);
    if (existingIdx >= 0) list.splice(existingIdx, 1);
    list.push(track);
    saveLogState();
    return { ok: true, result: { track } };
    } catch (e) { return handlerFailure(e); }
}
  registerLensAction("logistics", "gps-track-init", initGpsTrack);

  // Start a track for a saved shipment: its two cities are looked up (OpenStreetMap
  // Nominatim, the same lookup route-optimize uses), so nobody types coordinates.
  registerLensAction("logistics", "gps-track-from-shipment", async (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shp = findOwnedShipment(s, userId, params.shipmentId);
    if (!shp) return { ok: false, error: "shipment not found" };
    if (!shp.origin || !shp.destination) return { ok: false, error: "This shipment needs an origin and a destination first." };
    try {
      const from = await geocodeAddress(shp.origin);
      const to = await geocodeAddress(shp.destination);
      return initGpsTrack(ctx, _a, { shipmentId: shp.id, originLat: from.lat, originLng: from.lng, destLat: to.lat, destLng: to.lng });
    } catch (e) {
      return { ok: false, error: `Could not look up the cities: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  registerLensAction("logistics", "gps-ping", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const typedId = String(params.shipmentId || "").trim();
    const lat = Number(params.lat), lng = Number(params.lng);
    if (!typedId) return { ok: false, error: "shipmentId required" };
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng required (numeric)" };
    const known = findOwnedShipment(s, userId, typedId);
    const shipmentId = known ? known.id : typedId;
    const track = ensureLogBucket(s, "gpsTracks", userId).find(t => t.shipmentId === shipmentId);
    if (!track) return { ok: false, error: "track not found (call gps-track-init first)" };
    const at = params.at ? new Date(params.at).toISOString() : new Date().toISOString();
    const ping = {
      lat, lng, at,
      speedMph: params.speedMph != null ? Math.max(0, Number(params.speedMph)) : null,
      eldStatus: ["driving", "on_duty", "off_duty", "sleeper"].includes(params.eldStatus) ? params.eldStatus : null,
    };
    track.pings.push(ping);
    track.pings.sort((a, b) => new Date(a.at) - new Date(b.at));

    const remainingMi = haversineMi(lat, lng, track.destination.lat, track.destination.lng);
    // Measured speed: prefer the segment between the last two real pings.
    let measuredMph = null;
    if (track.pings.length >= 2) {
      const a = track.pings[track.pings.length - 2];
      const b = track.pings[track.pings.length - 1];
      const segMi = haversineMi(a.lat, a.lng, b.lat, b.lng);
      const segHr = (new Date(b.at) - new Date(a.at)) / 3_600_000;
      if (segHr > 0) measuredMph = segMi / segHr;
    }
    const speed = (ping.speedMph && ping.speedMph > 0) ? ping.speedMph
      : (measuredMph && measuredMph > 0) ? measuredMph : null;
    let etaIso = null, etaMinutes = null;
    if (speed && speed > 0) {
      etaMinutes = Math.round((remainingMi / speed) * 60);
      etaIso = new Date(new Date(at).getTime() + etaMinutes * 60_000).toISOString();
    }
    track.etaIso = etaIso;
    track.lastPingAt = at;
    track.currentLat = lat;
    track.currentLng = lng;
    track.remainingMi = Math.round(remainingMi * 100) / 100;
    track.progressPct = track.totalDistanceMi > 0
      ? Math.min(100, Math.round((1 - remainingMi / track.totalDistanceMi) * 100)) : 0;
    track.status = remainingMi <= 0.5 ? "arrived" : "in_transit";
    saveLogState();
    return {
      ok: true,
      result: {
        track,
        ping,
        remainingMi: track.remainingMi,
        measuredSpeedMph: measuredMph != null ? Math.round(measuredMph * 10) / 10 : null,
        etaIso, etaMinutes,
        progressPct: track.progressPct,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("logistics", "gps-track-get", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const typedId = String(params.shipmentId || "").trim();
    const list = ensureLogBucket(s, "gpsTracks", userId);
    if (typedId) {
      const known = findOwnedShipment(s, userId, typedId);
      const shipmentId = known ? known.id : typedId;
      const track = list.find(t => t.shipmentId === shipmentId);
      if (!track) return { ok: false, error: "track not found" };
      return { ok: true, result: { track } };
    }
    return { ok: true, result: { tracks: list.slice() } };
  });

  // ── [M] Predictive ETA + delay-risk scoring per shipment ────────
  // Combines a shipment's distance, scheduled ETA, GPS progress, and
  // carrier on-time history into a 0–100 delay-risk score.

  registerLensAction("logistics", "delay-risk-score", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = String(params.shipmentId || "").trim();
    if (!shipmentId) return { ok: false, error: "shipmentId required" };
    const shp = findOwnedShipment(s, userId, shipmentId);
    if (!shp) return { ok: false, error: "shipment not found" };
    const track = ensureLogBucket(s, "gpsTracks", userId).find(t => t.shipmentId === shp.id);

    const factors = [];
    let risk = 0;

    // Factor 1: live ETA vs scheduled ETA
    let predictedEtaIso = shp.estimatedDelivery || null;
    if (track && track.etaIso) {
      predictedEtaIso = track.etaIso;
      if (shp.estimatedDelivery) {
        const slipMin = (new Date(track.etaIso) - new Date(shp.estimatedDelivery)) / 60_000;
        if (slipMin > 0) {
          const f = Math.min(45, Math.round(slipMin / 30));
          risk += f;
          factors.push({ factor: "eta_slip", detail: `live ETA ${Math.round(slipMin)} min past schedule`, points: f });
        }
      }
    }
    // Factor 2: status-based risk
    if (shp.status === "exception") { risk += 35; factors.push({ factor: "status_exception", detail: "shipment in exception state", points: 35 }); }
    if (shp.status === "returned") { risk += 25; factors.push({ factor: "status_returned", detail: "shipment returned", points: 25 }); }
    // Factor 3: GPS staleness
    if (track && track.lastPingAt) {
      const staleHr = (Date.now() - new Date(track.lastPingAt).getTime()) / 3_600_000;
      if (staleHr > 6) {
        const f = Math.min(30, Math.round(staleHr * 2));
        risk += f;
        factors.push({ factor: "stale_gps", detail: `${Math.round(staleHr)}h since last GPS ping`, points: f });
      }
    } else if (shp.status === "in_transit" || shp.status === "out_for_delivery") {
      risk += 20;
      factors.push({ factor: "no_gps", detail: "in transit with no GPS track", points: 20 });
    }
    // Factor 4: carrier on-time history
    if (shp.carrierId) {
      const delivered = ensureLogBucket(s, "shipments", userId)
        .filter(x => x.carrierId === shp.carrierId && x.status === "delivered" && x.estimatedDelivery && x.actualDelivery);
      if (delivered.length >= 2) {
        const onTime = delivered.filter(x => deliveryOnTime(x.estimatedDelivery, x.actualDelivery)).length;
        const otRate = onTime / delivered.length;
        if (otRate < 0.85) {
          const f = Math.round((0.85 - otRate) * 60);
          risk += f;
          factors.push({ factor: "carrier_history", detail: `carrier on-time ${Math.round(otRate * 100)}%`, points: f });
        }
      }
    }

    risk = Math.min(100, Math.max(0, risk));
    const tier = risk >= 60 ? "high" : risk >= 30 ? "medium" : "low";
    return {
      ok: true,
      result: {
        shipmentId, riskScore: risk, riskTier: tier,
        predictedEtaIso, scheduledEtaIso: shp.estimatedDelivery || null,
        factors, scoredAt: new Date().toISOString(),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── [M] VRP — multi-stop optimization with capacity constraints ─
  // Sweep-then-nearest-neighbour: splits stops across vehicles by
  // capacity, then nearest-neighbour orders each vehicle's route.

  registerLensAction("logistics", "vrp-optimize", (ctx, _a, params = {}) => {
  try {
    const depot = params.depot || {};
    const dLat = Number(depot.lat), dLng = Number(depot.lng);
    if (!Number.isFinite(dLat) || !Number.isFinite(dLng)) return { ok: false, error: "depot {lat,lng} required" };
    const stops = Array.isArray(params.stops) ? params.stops.filter(st =>
      Number.isFinite(Number(st.lat)) && Number.isFinite(Number(st.lng))) : [];
    if (stops.length === 0) return { ok: false, error: "stops required (each with numeric lat,lng)" };
    const vehicleCount = Math.max(1, Math.floor(Number(params.vehicleCount) || 1));
    const vehicleCapacity = Math.max(0, Number(params.vehicleCapacity) || 0);
    const avgSpeedMph = Number(params.avgSpeedMph) > 0 ? Number(params.avgSpeedMph) : null; // no assumed 35 mph

    // Sort stops by polar angle from depot (sweep algorithm).
    const enriched = stops.map((st, i) => ({
      stopId: st.stopId || `stop_${i + 1}`,
      name: String(st.name || st.stopId || `Stop ${i + 1}`),
      lat: Number(st.lat), lng: Number(st.lng),
      demand: Math.max(0, Number(st.demand) || 0),
      serviceMins: st.serviceMins == null || st.serviceMins === "" || !Number.isFinite(Number(st.serviceMins)) ? null : Math.max(0, Number(st.serviceMins)),
      angle: Math.atan2(Number(st.lat) - dLat, Number(st.lng) - dLng),
    })).sort((a, b) => a.angle - b.angle);

    // Assign to vehicles by capacity, sweeping around the depot.
    const routes = [];
    let cur = [], curLoad = 0;
    for (const st of enriched) {
      const wouldOverflow = vehicleCapacity > 0 && curLoad + st.demand > vehicleCapacity && cur.length > 0;
      const wouldExceedVehicles = routes.length >= vehicleCount - 1;
      if (wouldOverflow && !wouldExceedVehicles) {
        routes.push(cur); cur = []; curLoad = 0;
      }
      cur.push(st); curLoad += st.demand;
    }
    if (cur.length > 0) routes.push(cur);

    let overCapacity = false;
    const vehicleRoutes = routes.map((routeStops, vIdx) => {
      // Nearest-neighbour order within the route, starting from depot.
      const remaining = routeStops.slice();
      const ordered = [];
      let curLat = dLat, curLng = dLng, total = 0;
      while (remaining.length > 0) {
        let best = 0, bestD = Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const d = haversineMi(curLat, curLng, remaining[i].lat, remaining[i].lng);
          if (d < bestD) { bestD = d; best = i; }
        }
        total += bestD;
        const st = remaining[best];
        ordered.push({
          sequence: ordered.length + 1,
          stopId: st.stopId, name: st.name, lat: st.lat, lng: st.lng,
          demand: st.demand, serviceMins: st.serviceMins,
          legDistanceMi: Math.round(bestD * 100) / 100,
        });
        curLat = st.lat; curLng = st.lng;
        remaining.splice(best, 1);
      }
      const returnMi = haversineMi(curLat, curLng, dLat, dLng);
      total += returnMi;
      const load = ordered.reduce((sum, st) => sum + st.demand, 0);
      if (vehicleCapacity > 0 && load > vehicleCapacity) overCapacity = true;
      const serviceMin = ordered.some((st) => st.serviceMins === null) ? null : ordered.reduce((sum, st) => sum + st.serviceMins, 0);
      const driveMin = avgSpeedMph === null ? null : Math.round((total / avgSpeedMph) * 60);
      return {
        vehicleIndex: vIdx + 1,
        stopCount: ordered.length,
        load,
        capacity: vehicleCapacity || null,
        utilizationPct: vehicleCapacity > 0 ? Math.round((load / vehicleCapacity) * 100) : null,
        routeDistanceMi: Math.round(total * 100) / 100,
        returnToDepotMi: Math.round(returnMi * 100) / 100,
        estimatedMinutes: driveMin === null || serviceMin === null ? null : driveMin + serviceMin,
        stops: ordered,
      };
    });

    return {
      ok: true,
      result: {
        depot: { lat: dLat, lng: dLng },
        vehiclesUsed: vehicleRoutes.length,
        vehiclesRequested: vehicleCount,
        totalStops: enriched.length,
        totalDistanceMi: Math.round(vehicleRoutes.reduce((s, r) => s + r.routeDistanceMi, 0) * 100) / 100,
        overCapacity,
        routes: vehicleRoutes,
        generatedAt: new Date().toISOString(),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── [M] Carrier scorecard — on-time %, damage, tender acceptance ─
  // Computed entirely from the user's real shipments + carriers +
  // recorded tender offers. Carriers with no shipments report nulls.

  registerLensAction("logistics", "tender-record", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const carrierId = String(params.carrierId || "").trim();
    const outcome = ["accepted", "rejected"].includes(params.outcome) ? params.outcome : null;
    if (!carrierId) return { ok: false, error: "carrierId required" };
    if (!outcome) return { ok: false, error: "outcome must be 'accepted' or 'rejected'" };
    const carrier = ensureLogBucket(s, "carriers", userId).find(c => c.id === carrierId);
    if (!carrier) return { ok: false, error: "carrier not found" };
    const tender = {
      id: uidLog("tnd"), carrierId, outcome,
      shipmentId: params.shipmentId ? String(params.shipmentId) : null,
      lane: String(params.lane || ""),
      recordedAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "tenders", userId).push(tender);
    saveLogState();
    return { ok: true, result: { tender } };
  });

  registerLensAction("logistics", "damage-report", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = String(params.shipmentId || "").trim();
    if (!shipmentId) return { ok: false, error: "shipmentId required" };
    const shp = findOwnedShipment(s, userId, shipmentId);
    if (!shp) return { ok: false, error: "shipment not found" };
    const report = {
      id: uidLog("dmg"), shipmentId: shp.id, carrierId: shp.carrierId || "",
      severity: ["minor", "moderate", "severe", "total_loss"].includes(params.severity) ? params.severity : "minor",
      description: String(params.description || ""),
      claimAmountUsd: Math.max(0, Number(params.claimAmountUsd) || 0),
      reportedAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "damageReports", userId).push(report);
    saveLogState();
    return { ok: true, result: { report } };
  });

  registerLensAction("logistics", "carrier-scorecard", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const carriers = ensureLogBucket(s, "carriers", userId);
    const shipments = ensureLogBucket(s, "shipments", userId);
    const tenders = ensureLogBucket(s, "tenders", userId);
    const damages = ensureLogBucket(s, "damageReports", userId);
    const onlyId = params.carrierId ? String(params.carrierId) : null;

    const cards = carriers.filter(c => !onlyId || c.id === onlyId).map(c => {
      const carrierShipments = shipments.filter(x => x.carrierId === c.id);
      const completed = carrierShipments.filter(x => x.status === "delivered" && x.estimatedDelivery && x.actualDelivery);
      const onTime = completed.filter(x => deliveryOnTime(x.estimatedDelivery, x.actualDelivery)).length;
      const onTimePct = completed.length > 0 ? Math.round((onTime / completed.length) * 100) : null;
      const carrierTenders = tenders.filter(t => t.carrierId === c.id);
      const accepted = carrierTenders.filter(t => t.outcome === "accepted").length;
      const tenderAcceptancePct = carrierTenders.length > 0
        ? Math.round((accepted / carrierTenders.length) * 100) : null;
      const carrierDamages = damages.filter(d => d.carrierId === c.id);
      const damageRatePct = carrierShipments.length > 0
        ? Math.round((carrierDamages.length / carrierShipments.length) * 1000) / 10 : null;
      const exceptions = carrierShipments.filter(x => x.status === "exception").length;
      // Composite 0–100 grade; null inputs are treated as neutral (no data).
      const otScore = onTimePct == null ? 70 : onTimePct;
      const taScore = tenderAcceptancePct == null ? 70 : tenderAcceptancePct;
      const dmgScore = damageRatePct == null ? 95 : Math.max(0, 100 - damageRatePct * 5);
      const grade = Math.round(otScore * 0.45 + taScore * 0.30 + dmgScore * 0.25);
      const letter = grade >= 90 ? "A" : grade >= 80 ? "B" : grade >= 70 ? "C" : grade >= 60 ? "D" : "F";
      return {
        carrierId: c.id, carrierName: c.name, carrierCode: c.code,
        shipmentCount: carrierShipments.length,
        completedCount: completed.length,
        onTimePct, tenderAcceptancePct, damageRatePct,
        exceptionCount: exceptions,
        tenderOffers: carrierTenders.length,
        damageReports: carrierDamages.length,
        grade, letterGrade: letter,
      };
    }).sort((a, b) => b.grade - a.grade);

    return { ok: true, result: { scorecards: cards, generatedAt: new Date().toISOString() } };
    } catch (e) { return handlerFailure(e); }
});

  // ── [S] Geofence / milestone auto-events (departed, arrived, dwell) ─
  // Define a circular geofence; a GPS coordinate is evaluated against
  // all geofences and milestone events are emitted on enter/exit/dwell.

  registerLensAction("logistics", "geofences-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    return { ok: true, result: { geofences: ensureLogBucket(s, "geofences", userId).slice() } };
  });

  registerLensAction("logistics", "geofence-create", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const name = String(params.name || "").trim();
    const lat = Number(params.lat), lng = Number(params.lng);
    const radiusMi = Number(params.radiusMi);
    if (!name) return { ok: false, error: "name required" };
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng required (numeric)" };
    if (!Number.isFinite(radiusMi) || radiusMi <= 0) return { ok: false, error: "radiusMi must be > 0" };
    const geofence = {
      id: uidLog("geo"), name, lat, lng, radiusMi,
      kind: ["origin", "destination", "stop", "hub", "checkpoint"].includes(params.kind) ? params.kind : "checkpoint",
      createdAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "geofences", userId).push(geofence);
    saveLogState();
    return { ok: true, result: { geofence } };
  });

  registerLensAction("logistics", "geofence-delete", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const list = ensureLogBucket(s, "geofences", userId);
    const idx = list.findIndex(g => g.id === id);
    if (idx < 0) return { ok: false, error: "geofence not found" };
    list.splice(idx, 1);
    saveLogState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("logistics", "geofence-evaluate", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = String(params.shipmentId || "").trim();
    const lat = Number(params.lat), lng = Number(params.lng);
    if (!shipmentId) return { ok: false, error: "shipmentId required" };
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng required (numeric)" };
    const at = params.at ? new Date(params.at).toISOString() : new Date().toISOString();
    const geofences = ensureLogBucket(s, "geofences", userId);
    if (geofences.length === 0) return { ok: false, error: "no geofences defined (use geofence-create first)" };
    if (!s.geofenceState) s.geofenceState = new Map();
    if (!s.geofenceState.has(userId)) s.geofenceState.set(userId, new Map());
    const stateMap = s.geofenceState.get(userId);
    const milestoneEvents = ensureLogBucket(s, "milestoneEvents", userId);
    const emitted = [];

    for (const g of geofences) {
      const distMi = haversineMi(lat, lng, g.lat, g.lng);
      const inside = distMi <= g.radiusMi;
      const key = `${shipmentId}:${g.id}`;
      const prior = stateMap.get(key) || null;
      let event = null;
      if (inside && (!prior || !prior.inside)) {
        event = { kind: "arrived", enteredAt: at };
        stateMap.set(key, { inside: true, enteredAt: at });
      } else if (inside && prior && prior.inside) {
        const dwellMin = Math.round((new Date(at) - new Date(prior.enteredAt)) / 60_000);
        event = { kind: "dwell", enteredAt: prior.enteredAt, dwellMinutes: dwellMin };
        stateMap.set(key, { inside: true, enteredAt: prior.enteredAt });
      } else if (!inside && prior && prior.inside) {
        const dwellMin = Math.round((new Date(at) - new Date(prior.enteredAt)) / 60_000);
        event = { kind: "departed", departedAt: at, dwellMinutes: dwellMin };
        stateMap.set(key, { inside: false });
      }
      if (event) {
        const milestone = {
          id: uidLog("mst"), shipmentId,
          geofenceId: g.id, geofenceName: g.name, geofenceKind: g.kind,
          ...event, at,
          distanceMi: Math.round(distMi * 100) / 100,
        };
        milestoneEvents.push(milestone);
        emitted.push(milestone);
      }
    }
    saveLogState();
    return { ok: true, result: { shipmentId, evaluatedAt: at, milestones: emitted } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("logistics", "milestones-list", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = params.shipmentId ? String(params.shipmentId) : null;
    const all = ensureLogBucket(s, "milestoneEvents", userId);
    const filtered = shipmentId ? all.filter(m => m.shipmentId === shipmentId) : all;
    return { ok: true, result: { milestones: filtered.slice().reverse() } };
  });

  // ── [M] Freight-cost audit — invoice reconciliation vs quoted rate ─

  registerLensAction("logistics", "freight-invoices-list", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    return { ok: true, result: { invoices: ensureLogBucket(s, "freightInvoices", userId).slice().reverse() } };
  });

  registerLensAction("logistics", "freight-invoice-audit", (ctx, _a, params = {}) => {
  try {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const carrierId = String(params.carrierId || "").trim();
    const invoiceNumber = String(params.invoiceNumber || "").trim();
    const quotedAmountUsd = Number(params.quotedAmountUsd);
    const invoicedAmountUsd = Number(params.invoicedAmountUsd);
    if (!invoiceNumber) return { ok: false, error: "invoiceNumber required" };
    if (!Number.isFinite(quotedAmountUsd) || quotedAmountUsd < 0) return { ok: false, error: "quotedAmountUsd must be >= 0" };
    if (!Number.isFinite(invoicedAmountUsd) || invoicedAmountUsd < 0) return { ok: false, error: "invoicedAmountUsd must be >= 0" };
    const tolerancePct = params.tolerancePct != null ? Math.max(0, Number(params.tolerancePct)) : 2;
    // Accessorial line items the user enters (fuel surcharge, detention, etc.)
    const accessorials = Array.isArray(params.accessorials)
      ? params.accessorials.filter(a => a && a.label != null).map(a => ({
          label: String(a.label),
          amountUsd: Number(a.amountUsd) || 0,
          approved: a.approved === true,
        }))
      : [];
    const accessorialTotal = Math.round(accessorials.reduce((s, a) => s + a.amountUsd, 0) * 100) / 100;
    const unapprovedAccessorial = Math.round(
      accessorials.filter(a => !a.approved).reduce((s, a) => s + a.amountUsd, 0) * 100) / 100;

    const varianceUsd = Math.round((invoicedAmountUsd - quotedAmountUsd) * 100) / 100;
    const variancePct = quotedAmountUsd > 0
      ? Math.round((varianceUsd / quotedAmountUsd) * 10000) / 100
      : (varianceUsd !== 0 ? 100 : 0);
    const withinTolerance = Math.abs(variancePct) <= tolerancePct;
    const status = withinTolerance ? "approved"
      : (varianceUsd > 0 ? "overbilled" : "underbilled");
    // Disputable amount = the unfavourable variance not explained by approved accessorials.
    const disputableUsd = status === "overbilled"
      ? Math.round(Math.max(0, varianceUsd - (accessorialTotal - unapprovedAccessorial)) * 100) / 100
      : 0;

    const invoice = {
      id: uidLog("frt"), invoiceNumber, carrierId,
      shipmentId: params.shipmentId ? String(params.shipmentId) : null,
      quotedAmountUsd: Math.round(quotedAmountUsd * 100) / 100,
      invoicedAmountUsd: Math.round(invoicedAmountUsd * 100) / 100,
      varianceUsd, variancePct, tolerancePct,
      accessorials, accessorialTotal, unapprovedAccessorial,
      withinTolerance, status, disputableUsd,
      auditedAt: new Date().toISOString(),
    };
    ensureLogBucket(s, "freightInvoices", userId).push(invoice);
    saveLogState();
    return { ok: true, result: { invoice } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("logistics", "freight-invoice-dispute", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const inv = ensureLogBucket(s, "freightInvoices", userId).find(i => i.id === id);
    if (!inv) return { ok: false, error: "invoice not found" };
    const action = ["dispute", "resolve", "accept"].includes(params.action) ? params.action : null;
    if (!action) return { ok: false, error: "action must be 'dispute', 'resolve', or 'accept'" };
    inv.status = action === "dispute" ? "disputed" : action === "resolve" ? "resolved" : "approved";
    inv.disputeNote = String(params.note || inv.disputeNote || "");
    inv.disputeUpdatedAt = new Date().toISOString();
    saveLogState();
    return { ok: true, result: { invoice: inv } };
  });

  registerLensAction("logistics", "freight-audit-summary", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const invoices = ensureLogBucket(s, "freightInvoices", userId);
    const totalQuoted = Math.round(invoices.reduce((s, i) => s + i.quotedAmountUsd, 0) * 100) / 100;
    const totalInvoiced = Math.round(invoices.reduce((s, i) => s + i.invoicedAmountUsd, 0) * 100) / 100;
    const totalDisputable = Math.round(invoices.reduce((s, i) => s + (i.disputableUsd || 0), 0) * 100) / 100;
    return {
      ok: true,
      result: {
        invoiceCount: invoices.length,
        totalQuoted, totalInvoiced,
        totalVarianceUsd: Math.round((totalInvoiced - totalQuoted) * 100) / 100,
        totalDisputableUsd: totalDisputable,
        overbilledCount: invoices.filter(i => i.status === "overbilled").length,
        disputedCount: invoices.filter(i => i.status === "disputed").length,
        approvedCount: invoices.filter(i => i.status === "approved").length,
      },
    };
  });

  // ── [S] Exception management dashboard — flag + triage at-risk loads ─

  registerLensAction("logistics", "exceptions-flag", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const shipmentId = String(params.shipmentId || "").trim();
    if (!shipmentId) return { ok: false, error: "shipmentId required" };
    const shp = findOwnedShipment(s, userId, shipmentId);
    if (!shp) return { ok: false, error: "shipment not found" };
    const kind = ["delay", "damage", "lost", "weather", "customs_hold", "documentation", "carrier_issue", "other"]
      .includes(params.kind) ? params.kind : "other";
    const severity = ["low", "medium", "high", "critical"].includes(params.severity) ? params.severity : "medium";
    const exception = {
      id: uidLog("exc"), shipmentId: shp.id, kind, severity,
      description: String(params.description || ""),
      status: "open",
      assignee: String(params.assignee || ""),
      flaggedAt: new Date().toISOString(),
      resolvedAt: null,
      resolutionNote: "",
    };
    ensureLogBucket(s, "exceptions", userId).push(exception);
    // Reflect the exception on the shipment record.
    if (shp.status !== "delivered" && shp.status !== "returned") shp.status = "exception";
    saveLogState();
    return { ok: true, result: { exception } };
  });

  registerLensAction("logistics", "exceptions-update", (ctx, _a, params = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const id = String(params.id || "");
    const exc = ensureLogBucket(s, "exceptions", userId).find(e => e.id === id);
    if (!exc) return { ok: false, error: "exception not found" };
    if (params.status != null) {
      const st = ["open", "investigating", "resolved", "escalated"].includes(params.status) ? params.status : null;
      if (!st) return { ok: false, error: "invalid status" };
      exc.status = st;
      if (st === "resolved") exc.resolvedAt = new Date().toISOString();
    }
    if (params.severity != null && ["low", "medium", "high", "critical"].includes(params.severity)) {
      exc.severity = params.severity;
    }
    if (params.assignee != null) exc.assignee = String(params.assignee);
    if (params.resolutionNote != null) exc.resolutionNote = String(params.resolutionNote);
    exc.updatedAt = new Date().toISOString();
    saveLogState();
    return { ok: true, result: { exception: exc } };
  });

  registerLensAction("logistics", "exceptions-dashboard", (ctx, _a, _p = {}) => {
    const s = ensureLogState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = logActor(ctx);
    const exceptions = ensureLogBucket(s, "exceptions", userId);
    const open = exceptions.filter(e => e.status !== "resolved");
    const sevRank = { critical: 4, high: 3, medium: 2, low: 1 };
    const triageQueue = open.slice().sort((a, b) =>
      (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0) ||
      new Date(a.flaggedAt) - new Date(b.flaggedAt));
    const byKind = {};
    for (const e of exceptions) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const e of open) bySeverity[e.severity] = (bySeverity[e.severity] || 0) + 1;
    return {
      ok: true,
      result: {
        totalExceptions: exceptions.length,
        openCount: open.length,
        resolvedCount: exceptions.filter(e => e.status === "resolved").length,
        escalatedCount: exceptions.filter(e => e.status === "escalated").length,
        criticalCount: bySeverity.critical,
        byKind, bySeverity,
        triageQueue,
        generatedAt: new Date().toISOString(),
      },
    };
  });
};

