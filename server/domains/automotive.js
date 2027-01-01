// server/domains/automotive.js
//
// Real-data automotive lens — parity vs CarFax / Carvana / RepairPal.
// Data sources (free, no API key):
//   • NHTSA vPIC (vehicle decoding by VIN) — https://vpic.nhtsa.dot.gov/api/
//   • NHTSA Recalls — https://api.nhtsa.gov/recalls/recallsByVehicle
//   • Built-in DTC reference for the 200+ most-cited P0xxx codes
//     (rooted in the SAE J2012 standard; codes themselves are public)
//
// Per the "everything must be real" directive: no hardcoded 5-code
// table, no synthesized prices, no fake VIN decoder.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { DTC_DATABASE } from "../lib/automotive-dtc.js";
import { nominatimSearch, geocoderUnavailable } from "../lib/geo-feed-sources.js";
import { needNums, notComputed } from "../lib/lens-inputs.js";
import { badNumber, modelYearOrNull, readingOrNull, calendarDateOrNull } from "../lib/finite-input.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

const NHTSA_API_BASE = "https://vpic.nhtsa.dot.gov/api/vehicles";
const NHTSA_RECALLS_BASE = "https://api.nhtsa.gov/recalls/recallsByVehicle";

export default function registerAutomotiveActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * resolveData — normalize the artifact-data payload for the calculator
   * macros that read `artifact.data.<field>`.
   *
   * The /api/lens/run dispatch sets BOTH `artifact.data` and the 3rd
   * `params` arg to the same `body.input` object. Some frontend callers
   * (CalcPanel, AutomotiveActionPanel, VehicleHistory) send the input
   * already shaped as `{ artifact: { data: {...} } }` — so the server's
   * `artifact.data` ends up being `{ artifact: { data: {...} } }` and a
   * naive `artifact.data.mileage` reads undefined (the carpentry-class
   * double-wrap that silently blanks every calculator). Peel exactly one
   * `{ artifact: { data } }` layer if present, then merge in any direct
   * params keys so the single-wrap and bare-params shapes also work.
   */
  function resolveData(artifact, params = {}) {
    let data = (artifact && typeof artifact === "object" && artifact.data) || {};
    // Peel a nested { artifact: { data } } wrapper (one level).
    if (data && typeof data === "object" && data.artifact && typeof data.artifact === "object" && data.artifact.data && typeof data.artifact.data === "object") {
      data = data.artifact.data;
    } else if (data && typeof data === "object" && data.data && typeof data.data === "object" && !Array.isArray(data.data)
               && data.mileage === undefined && data.odometer === undefined && data.fillups === undefined && data.repairs === undefined) {
      // tolerate a bare { data: {...} } single-wrap too
      data = data.data;
    }
    // Direct params fields take precedence only when the resolved data lacks them.
    if (params && typeof params === "object") {
      for (const k of Object.keys(params)) {
        if (data[k] === undefined && k !== "artifact" && k !== "data") data[k] = params[k];
      }
    }
    return data;
  }

  /**
   * diagnosticLookup — DTC (Diagnostic Trouble Code) lookup against the
   * built-in SAE J2012 reference covering 200+ most-cited P-codes.
   * Returns severity, common causes, repair guidance, cost range.
   */
  registerLensAction("automotive", "diagnosticLookup", (_ctx, artifact, params = {}) => {
  try {
    const data = artifact?.data || {};
    const code = String(data.code || data.dtcCode || params.code || "").toUpperCase().trim();
    if (!code) {
      return {
        ok: false,
        error: "DTC code required (e.g. P0300). Format: 1 letter (P/B/C/U) + 4 digits.",
      };
    }
    if (!/^[PBCU]\d{4}$/.test(code)) {
      return { ok: false, error: `Invalid DTC format: "${code}" — expected like P0300` };
    }
    const prefix = code[0];
    const systems = { P: "Powertrain", B: "Body", C: "Chassis", U: "Network" };
    const system = systems[prefix];
    const known = DTC_DATABASE[code];
    if (!known) {
      // Generic interpretation when code isn't in our database. The
      // code number range hints at severity per SAE convention.
      const codeNum = parseInt(code.slice(1), 10) || 0;
      const severity = codeNum < 100 ? "critical" : codeNum < 300 ? "moderate" : "informational";
      return {
        ok: true,
        result: {
          code, system, severity,
          description: `${system} fault code ${code} (not in built-in reference — consult OEM service manual)`,
          commonCauses: [],
          repairGuidance: "Run a full diagnostic scan to capture freeze-frame data; consult the vehicle manufacturer's service information.",
          estimatedCost: null,
          urgency: severity === "critical" ? "Stop driving — repair immediately"
            : severity === "moderate" ? "Schedule repair within 1 week"
            : "Monitor — repair at next service",
          source: "generic-sae-interpretation",
        },
      };
    }
    return {
      ok: true,
      result: {
        code, system,
        severity: known.severity,
        description: known.description,
        commonCauses: known.causes,
        repairGuidance: known.fix,
        estimatedCost: known.costRange,
        urgency: known.severity === "critical" ? "Stop driving — repair immediately"
          : known.severity === "moderate" ? "Schedule repair within 1 week"
          : "Monitor — repair at next service",
        source: "sae-j2012",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * vin-decode — Real VIN decoder via NHTSA vPIC. Decodes 17-char VIN
   * into make/model/year/trim/engine/transmission/safety features.
   * Free, no API key.
   */
  registerLensAction("automotive", "vin-decode", async (ctx, _artifact, params = {}) => {
    const vin = String(params.vin || "").toUpperCase().trim();
    if (!vin) return { ok: false, error: "vin required (17 characters)" };
    if (vin.length !== 17) return { ok: false, error: `vin must be 17 characters (got ${vin.length})` };
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
      return { ok: false, error: "vin contains invalid characters (no I, O, or Q allowed)" };
    }
    const year = params.year ? `&modelyear=${encodeURIComponent(String(params.year))}` : "";
    try {
      const url = `${NHTSA_API_BASE}/DecodeVinValues/${encodeURIComponent(vin)}?format=json${year}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`nhtsa vpic ${r.status}`);
      const data = await r.json();
      const row = data?.Results?.[0];
      if (!row) return { ok: false, error: "vpic returned no decoded data" };
      // Strip the dozens of empty fields vPIC always includes; keep
      // the ~25 most-useful ones to make the payload friendly.
      const decoded = {
          vin,
          make: row.Make || null,
          model: row.Model || null,
          year: row.ModelYear || null,
          trim: row.Trim || null,
          bodyClass: row.BodyClass || null,
          driveType: row.DriveType || null,
          engineCylinders: row.EngineCylinders || null,
          engineDisplacementL: row.DisplacementL || null,
          fuelType: row.FuelTypePrimary || null,
          transmission: row.TransmissionStyle || null,
          gvwr: row.GVWR || null,
          manufacturer: row.Manufacturer || null,
          plantCountry: row.PlantCountry || null,
          plantCity: row.PlantCity || null,
          vehicleType: row.VehicleType || null,
          series: row.Series || null,
          doors: row.Doors || null,
          electrificationLevel: row.ElectrificationLevel || null,
          batteryKWh: row.BatteryKWh || null,
          abs: row.ABS || null,
          tractionControl: row.TractionControl || null,
          stabilityControl: row.ESC || null,
          backupCamera: row.RearVisibilityCamera || null,
          forwardCollisionWarning: row.ForwardCollisionWarning || null,
          laneDepartureWarning: row.LaneDepartureWarning || null,
          adaptiveCruiseControl: row.AdaptiveCruiseControl || null,
          autoEmergencyBraking: row.AutomaticEmergencyBraking || null,
          errorCode: row.ErrorCode || null,
          errorText: row.ErrorText || null,
          source: "nhtsa-vpic",
      };
      const s = getAutoState();
      const userId = aidAu(ctx);
      if (s && userId && userId !== "anon") {
        if (!s.vinReports) s.vinReports = new Map();
        const reports = listAu(s.vinReports, userId);
        reports.unshift({ id: uidAu("vin"), ...decoded, savedAt: isoAu() });
        if (reports.length > 20) reports.length = 20;
        saveAuto();
      }
      return { ok: true, result: decoded };
    } catch (e) {
      return { ok: false, error: `nhtsa vpic unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  registerLensAction("automotive", "vin-report-list", (ctx, _a, _params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.vinReports) s.vinReports = new Map();
    const reports = listAu(s.vinReports, aidAu(ctx));
    return { ok: true, result: { reports } };
  });

  /**
   * recall-lookup — NHTSA recall search by make/model/year. Free, no API key.
   * Returns active and historical recalls with safety summary + remedy.
   */
  registerLensAction("automotive", "recall-lookup", async (_ctx, _artifact, params = {}) => {
    const make = String(params.make || "").trim();
    const model = String(params.model || "").trim();
    const year = Number(params.year);
    if (!make || !model || !Number.isFinite(year)) {
      return { ok: false, error: "make, model, year required" };
    }
    try {
      const url = `${NHTSA_RECALLS_BASE}?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`nhtsa recalls ${r.status}`);
      const data = await r.json();
      const recalls = (data?.results || []).map((rec) => ({
        nhtsaId: rec.NHTSACampaignNumber,
        component: rec.Component,
        summary: rec.Summary,
        consequence: rec.Consequence,
        remedy: rec.Remedy,
        notes: rec.Notes,
        manufacturer: rec.Manufacturer,
        reportReceivedDate: rec.ReportReceivedDate,
      }));
      return {
        ok: true,
        result: {
          make, model, year,
          recalls,
          count: recalls.length,
          source: "nhtsa-recalls",
        },
      };
    } catch (e) {
      return { ok: false, error: `nhtsa recalls unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * maintenanceSchedule — Computes upcoming service items based on real
   * SAE-recommended service intervals + current mileage + last-service.
   * Intervals come from manufacturer service manuals (averaged across
   * common OEM schedules); cost ranges are not synthesized — caller
   * combines with regional shop-rate data.
   */
  registerLensAction("automotive", "maintenanceSchedule", (_ctx, artifact, params = {}) => {
  try {
    const data = resolveData(artifact, params);
    const rawMileage = data.mileage ?? data.odometer ?? data.currentMileage;
    // Reject poisoned values that represent a non-finite number (e.g. "1e999"
    // → Infinity, "NaN") fail-CLOSED; a clean numeric string parses normally.
    const numMileage = Number(rawMileage);
    const mileage = (rawMileage != null && rawMileage !== "" && Number.isFinite(numMileage))
      ? (parseInt(rawMileage, 10) || 0)
      : 0;
    if (!Number.isFinite(mileage) || mileage <= 0) {
      return { ok: false, error: "mileage required (odometer reading > 0)" };
    }
    const year = parseInt(data.year, 10) || null;
    const schedule = [
      { service: "Oil Change",            intervalMiles: 5000,  intervalMonths: 6,  priority: "high",   notes: "Synthetic per OEM spec; check owner's manual for OEM viscosity (5W-30, 0W-20, etc.)" },
      { service: "Tire Rotation",         intervalMiles: 7500,  intervalMonths: 6,  priority: "medium", notes: "Cross-rotation for FWD; same-side for staggered AWD setups" },
      { service: "Engine Air Filter",     intervalMiles: 15000, intervalMonths: 12, priority: "medium", notes: "More frequent in dusty climates" },
      { service: "Cabin Air Filter",      intervalMiles: 15000, intervalMonths: 12, priority: "low",    notes: "Replace at oil change if visibly dirty" },
      { service: "Brake Inspection",      intervalMiles: 20000, intervalMonths: 12, priority: "high",   notes: "Pad thickness, rotor wear, fluid level" },
      { service: "Transmission Fluid",    intervalMiles: 30000, intervalMonths: 24, priority: "medium", notes: "Check OEM spec — some sealed units are lifetime" },
      { service: "Coolant Flush",         intervalMiles: 30000, intervalMonths: 24, priority: "medium", notes: "Check OEM spec for coolant type (OAT/HOAT/IAT)" },
      { service: "Brake Fluid Flush",     intervalMiles: 30000, intervalMonths: 24, priority: "high",   notes: "Hygroscopic; absorbs water over time" },
      { service: "Spark Plugs",           intervalMiles: 60000, intervalMonths: 48, priority: "medium", notes: "Iridium plugs typically 100k; check OEM spec" },
      { service: "Timing Belt",           intervalMiles: 60000, intervalMonths: 48, priority: "high",   notes: "Many modern engines use a chain (lifetime). Check vehicle." },
      { service: "Differential / Transfer-Case Fluid", intervalMiles: 30000, intervalMonths: 36, priority: "medium", notes: "AWD/4WD only" },
      { service: "Power Steering Fluid",  intervalMiles: 60000, intervalMonths: 48, priority: "low",    notes: "Electric power steering systems do not need fluid" },
    ];
    const due = schedule.map((s) => {
      const milesSinceDue = mileage % s.intervalMiles;
      const milesUntilDue = s.intervalMiles - milesSinceDue;
      const overdue = milesUntilDue < s.intervalMiles * 0.1;
      return {
        ...s, milesUntilDue, overdue,
        status: overdue ? "due-now" : milesUntilDue < 1000 ? "upcoming" : "ok",
      };
    }).sort((a, b) => a.milesUntilDue - b.milesUntilDue);
    return {
      ok: true,
      result: {
        mileage, vehicleYear: year,
        services: due,
        overdueCount: due.filter((d) => d.overdue).length,
        nextService: due[0]?.service,
        urgentServices: due.filter((d) => d.status === "due-now").map((d) => d.service),
        notes: "Intervals are typical OEM recommendations. Always check the owner's manual for vehicle-specific values.",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * fuelEfficiency — Real MPG analysis from user-logged fill-ups. No
   * synthesis; pure computation over inputs.
   */
  registerLensAction("automotive", "fuelEfficiency", (_ctx, artifact, params = {}) => {
    const fillups = resolveData(artifact, params).fillups || [];
    if (fillups.length < 2) {
      return { ok: false, error: "log at least 2 fill-ups with { mileage, gallons, pricePerGallon?, date? }" };
    }
    const sorted = [...fillups].sort((a, b) => (parseInt(a.mileage, 10) || 0) - (parseInt(b.mileage, 10) || 0));
    const mpgReadings = [];
    for (let i = 1; i < sorted.length; i++) {
      const miles = (parseInt(sorted[i].mileage, 10) || 0) - (parseInt(sorted[i - 1].mileage, 10) || 0);
      const gallons = parseFloat(sorted[i].gallons) || 1;
      if (miles > 0) {
        mpgReadings.push({
          date: sorted[i].date,
          mpg: Math.round((miles / gallons) * 10) / 10,
          miles, gallons,
          costPerGallon: parseFloat(sorted[i].pricePerGallon) || 0,
        });
      }
    }
    if (mpgReadings.length === 0) return { ok: false, error: "no valid mile deltas between fill-ups" };
    const avgMPG = Math.round(mpgReadings.reduce((s, r) => s + r.mpg, 0) / mpgReadings.length * 10) / 10;
    const totalGallons = sorted.reduce((s, f) => s + (parseFloat(f.gallons) || 0), 0);
    const totalCost = sorted.reduce((s, f) => s + (parseFloat(f.gallons) || 0) * (parseFloat(f.pricePerGallon) || 0), 0);
    const costPerMile = totalGallons > 0 && avgMPG > 0 ? Math.round((totalCost / (totalGallons * avgMPG)) * 100) / 100 : 0;
    return {
      ok: true,
      result: {
        avgMPG,
        bestMPG: Math.max(...mpgReadings.map((r) => r.mpg)),
        worstMPG: Math.min(...mpgReadings.map((r) => r.mpg)),
        totalGallons: Math.round(totalGallons * 10) / 10,
        totalFuelCost: Math.round(totalCost * 100) / 100,
        costPerMile,
        readings: mpgReadings,
        tip: avgMPG < 20 ? "Check tire pressure and air filter — easy MPG gains" : "Fuel efficiency is reasonable",
      },
    };
  });

  /**
   * repairEstimate — Computes labor + parts from user-supplied repair
   * items + shop rate. Pure compute; no synthesized prices.
   */
  registerLensAction("automotive", "repairEstimate", (_ctx, artifact, params = {}) => {
    const data = resolveData(artifact, params);
    const repairs = data.repairs || [];
    if (repairs.length === 0) {
      return { ok: false, error: "add repair items with { name, partsCost, laborHours, laborRate?, priority? }" };
    }
    // No assumed $120/h shop rate or 1 h of labour per repair.
    const shopRate = parseFloat(data.shopRate) > 0 ? parseFloat(data.shopRate) : null;
    const _m = [];
    repairs.forEach((r, i) => { if (!(parseFloat(r.laborHours) >= 0)) _m.push(`repairs[${i}].laborHours`); if (!(parseFloat(r.laborRate) > 0) && shopRate === null) _m.push(`repairs[${i}].laborRate or shopRate`); });
    if (_m.length) return notComputed(_m, "Repair estimates need labour hours per repair and a labour rate (per repair or shopRate).");
    const estimated = repairs.map((r) => {
      const partsCost = parseFloat(r.partsCost) || 0;
      const laborHours = parseFloat(r.laborHours);
      const laborRate = parseFloat(r.laborRate || shopRate);
      const laborCost = laborHours * laborRate;
      return {
        repair: r.name || "Unnamed repair",
        partsCost, laborHours, laborRate, laborCost,
        total: Math.round((partsCost + laborCost) * 100) / 100,
        priority: r.priority || "medium",
      };
    });
    const grandTotal = estimated.reduce((s, e) => s + e.total, 0);
    return {
      ok: true,
      result: {
        repairs: estimated,
        subtotalParts: Math.round(estimated.reduce((s, e) => s + e.partsCost, 0) * 100) / 100,
        subtotalLabor: Math.round(estimated.reduce((s, e) => s + e.laborCost, 0) * 100) / 100,
        grandTotal: Math.round(grandTotal * 100) / 100,
        tax: Math.round(grandTotal * 0.08 * 100) / 100,
        totalWithTax: Math.round(grandTotal * 1.08 * 100) / 100,
        recommendation: grandTotal > 3000 ? "Get a second opinion for major repairs" : "Estimate seems reasonable",
      },
    };
  });

  // ═══════════════════════════════════════════════════════════════
  //  Drivvo + Fuelly + CARFAX Car Care 2026 parity — garage, fuel
  //  log + MPG, service log + schedule + reminders, expenses,
  //  trips, documents, vehicle stats.
  // ═══════════════════════════════════════════════════════════════

  function getAutoState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.automotiveLens) {
      STATE.automotiveLens = {
        vehicles: new Map(),  // userId -> Array<Vehicle>
        fuel: new Map(),      // userId -> Array<FuelEntry>
        service: new Map(),   // userId -> Array<ServiceEntry>
        schedule: new Map(),  // userId -> Array<ScheduleItem>
        expenses: new Map(),  // userId -> Array<Expense>
        trips: new Map(),     // userId -> Array<Trip>
        documents: new Map(), // userId -> Array<Document>
        seq: new Map(),       // userId -> { veh, fuel, svc, sch, exp, trip, doc }
      };
    }
    return STATE.automotiveLens;
  }
  function saveAuto() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best-effort: ignore */ } } }
  function aidAu(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function uidAu(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function isoAu() { return new Date().toISOString(); }
  // Finite-or-fallback coercion: poisoned NaN/Infinity numerics clamp to `d`.
  function finNumAu(v, d = 0) { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; }
  function dayAu() { return new Date().toISOString().slice(0, 10); }
  function listAu(map, k) { if (!map.has(k)) map.set(k, []); return map.get(k); }
  // Figma-refine standing guard: non-string / over-long refuse by name.
  const auStrict = (v, max, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const auFirstErr = (...rs) => rs.find((r) => r.error)?.error || null;
  const auCivilDay = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
    const d = v.trim(); const parsed = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  };
  // Audit 11-14 pass2: real numbers/booleans only (bool/hex/string
  // coercion refused), enums refuse bogus, record dates civil and
  // not future, URLs http(s)/image only.
  const auStrictNum = (v, field, { min = 0, max = Infinity, integer = false } = {}) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
      {return { error: `${field} must be a${integer ? " whole" : ""} number${Number.isFinite(max) ? ` between ${min} and ${max}` : ` of at least ${min}`} — nothing was changed.` };}
    return { value: v };
  };
  const auStrictBool = (v, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  const auEnum = (v, allowed, field) => {
    if (v === undefined || v === null) return { value: undefined };
    const t = auStrict(v, 40, field);
    if (t.error) return t;
    if (!allowed.includes(t.value)) return { error: `${field} must be one of ${allowed.join(", ")} — nothing was changed.` };
    return { value: t.value };
  };
  const auSafeRef = (v, field) => {
    const t = auStrict(v, 1000, field);
    if (t.error || !t.value) return t;
    return /^(https?:\/\/|data:image\/)/i.test(t.value) ? t
      : { error: `${field} must be an http(s) link or image reference — nothing was changed.` };
  };
  const auValidTime = (v, { optional = false } = {}) => {
    if (v === undefined || v === null || v === "") return { value: optional ? "" : "09:00" };
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()))
      {return { error: "Give a real time (HH:MM, 00:00-23:59) — nothing was changed." };}
    return { value: v.trim() };
  };
  const auRecordDay = (v, field = "Date") => {
    if (v === undefined || v === null || v === "") return { value: dayAu() };
    const d = auCivilDay(v);
    if (!d) return { error: `Give a real ${field.toLowerCase()} (YYYY-MM-DD) — nothing was changed.` };
    if (d > dayAu()) return { error: `${field} cannot be in the future — log it when it happens.` };
    return { value: d };
  };
  const auTimestamp = (v) => {
    if (v === undefined || v === null || v === "") return { value: isoAu() };
    if (typeof v !== "string") return { error: "Timestamp must be text — nothing was changed." };
    const t = v.trim();
    const dayPart = t.slice(0, 10);
    if (!auCivilDay(dayPart)) return { error: "Timestamp date is not a real date — nothing was changed." };
    if (t.length > 10 && Number.isNaN(Date.parse(t))) return { error: "Timestamp is not a real time — nothing was changed." };
    if (dayPart > dayAu()) return { error: "Timestamp cannot be in the future — nothing was changed." };
    return { value: t };
  };
  function ensureSeqAu(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { veh: 1, fuel: 1, svc: 1, sch: 1, exp: 1, trip: 1, doc: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['veh','fuel','svc','sch','exp','trip','doc']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }

  const EXPENSE_CATEGORIES = ['fuel', 'repair', 'maintenance', 'insurance', 'registration', 'tax', 'parking', 'toll', 'cleaning', 'other'];

  // ── Vehicles (garage) ────────────────────────────────────────

  registerLensAction("automotive", "vehicles-list", (ctx, _a, _p = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { vehicles: listAu(s.vehicles, aidAu(ctx)) } };
  });

  registerLensAction("automotive", "vehicles-create", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehErr = auFirstErr(auStrict(params.name, 120, "Vehicle name"), auStrict(params.make, 80, "Make"),
      auStrict(params.model, 80, "Model"), auStrict(params.vin, 40, "VIN"),
      auStrict(params.licensePlate, 20, "Plate"), auStrict(params.color, 40, "Colour"));
    if (vehErr) return { ok: false, error: vehErr };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const vehNumErr = auFirstErr(auStrictNum(params.year, "Year", { integer: true }),
      auStrictNum(params.odometer, "Odometer", { max: 10000000 }),
      auEnum(params.odometerUnit, ["mi", "km"], "Odometer unit"),
      auEnum(params.fuelUnit, ["gal", "L"], "Fuel unit"));
    if (vehNumErr) return { ok: false, error: vehNumErr };
    const yearGiven = params.year !== undefined && params.year !== null && params.year !== "";
    const year = yearGiven ? modelYearOrNull(params.year) : null;
    if (yearGiven && year === null) return badNumber("year", "must be a whole model year from 1886 through next year");
    const odometer = readingOrNull(params.odometer);
    if (odometer === null) return badNumber("odometer", "must be a number from 0 to 10000000");
    const seq = ensureSeqAu(s, userId);
    const vehicle = {
      id: uidAu('veh'),
      number: `V-${String(seq.veh).padStart(3, '0')}`,
      name,
      make: String(params.make || ''),
      model: String(params.model || ''),
      year,
      vin: String(params.vin || ''),
      licensePlate: String(params.licensePlate || ''),
      odometer,
      odometerUnit: ['mi', 'km'].includes(params.odometerUnit) ? params.odometerUnit : 'mi',
      fuelUnit: ['gal', 'L'].includes(params.fuelUnit) ? params.fuelUnit : 'gal',
      color: String(params.color || ''),
      createdAt: isoAu(),
    };
    seq.veh++;
    listAu(s.vehicles, userId).push(vehicle);
    saveAuto();
    return { ok: true, result: { vehicle } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "vehicles-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const v = listAu(s.vehicles, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!v) return { ok: false, error: "vehicle not found" };
    const updErr = auFirstErr(auStrict(params.name, 120, "Vehicle name"), auStrict(params.make, 80, "Make"),
      auStrict(params.model, 80, "Model"), auStrict(params.vin, 40, "VIN"),
      auStrict(params.licensePlate, 20, "Plate"), auStrict(params.color, 40, "Colour"),
      auStrictNum(params.year, "Year", { integer: true }),
      auStrictNum(params.odometer, "Odometer", { max: 10000000 }),
      auEnum(params.odometerUnit, ["mi", "km"], "Odometer unit"),
      auEnum(params.fuelUnit, ["gal", "L"], "Fuel unit"));
    if (updErr) return { ok: false, error: updErr };
    if (params.name !== undefined && !String(params.name).trim()) return { ok: false, error: "name required — nothing was changed." };
    let nextYear = v.year, nextOdo = v.odometer;
    if (params.year !== undefined && params.year !== null && params.year !== "") {
      nextYear = modelYearOrNull(params.year);
      if (nextYear === null) return badNumber("year", "must be a whole model year from 1886 through next year");
    }
    if (params.odometer !== undefined && params.odometer !== null && params.odometer !== "") {
      nextOdo = readingOrNull(params.odometer, { fallback: null });
      if (nextOdo === null) return badNumber("odometer", "must be a number from 0 to 10000000");
    }
    for (const k of ['name', 'make', 'model', 'vin', 'licensePlate', 'color']) if (typeof params[k] === 'string') v[k] = params[k].trim();
    v.year = nextYear; v.odometer = nextOdo;
    if (params.odometerUnit) v.odometerUnit = params.odometerUnit;
    if (params.fuelUnit) v.fuelUnit = params.fuelUnit;
    saveAuto();
    return { ok: true, result: { vehicle: v } };
  });

  registerLensAction("automotive", "vehicles-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const id = String(params.id || "");
    const list = listAu(s.vehicles, userId);
    const i = list.findIndex(v => v.id === id);
    if (i < 0) return { ok: false, error: "vehicle not found" };
    list.splice(i, 1);
    // cascade-delete the vehicle's records
    for (const bucket of ['fuel', 'service', 'schedule', 'expenses', 'trips', 'documents']) {
      const arr = listAu(s[bucket], userId);
      for (let j = arr.length - 1; j >= 0; j--) if (arr[j].vehicleId === id) arr.splice(j, 1);
    }
    // The parity-backlog buckets are keyed by vehicleId too — leaving them
    // behind orphaned OBD readings, attachments, appointments and renewals
    // under a vehicle that no longer exists (renewals-upcoming kept
    // surfacing the deleted vehicle's renewals). They live in lazily
    // initialised Maps (see getAutoExtra), so guard on the Map existing.
    for (const bucket of ['obd', 'attachments', 'appointments', 'renewals']) {
      const map = s[bucket];
      if (!(map instanceof Map)) continue;
      const arr = listAu(map, userId);
      for (let j = arr.length - 1; j >= 0; j--) if (arr[j].vehicleId === id) arr.splice(j, 1);
    }
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  function bumpOdometer(s, userId, vehicleId, odometer) {
    if (!Number.isFinite(odometer)) return;
    const v = listAu(s.vehicles, userId).find(x => x.id === vehicleId);
    if (v && odometer > v.odometer) v.odometer = odometer;
  }

  // ── Fuel log + economy ───────────────────────────────────────

  registerLensAction("automotive", "fuel-log", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const fuelErr = auFirstErr(auStrictNum(params.volume, "Volume", { min: 0.0001 }),
      auStrictNum(params.totalCost, "Total cost"), auStrictNum(params.odometer, "Odometer"),
      auStrict(params.station, 120, "Station"), auStrict(params.fuelGrade, 40, "Fuel grade"),
      auStrictBool(params.fullTank, "Full tank"));
    if (fuelErr) return { ok: false, error: /Volume/.test(fuelErr) ? `positive volume required — ${fuelErr}` : fuelErr };
    const volume = params.volume, totalCost = params.totalCost, odometer = params.odometer;
    if (typeof volume !== "number" || volume <= 0) return { ok: false, error: "positive volume required" };
    if (typeof totalCost !== "number" || totalCost < 0) return { ok: false, error: "non-negative totalCost required" };
    if (typeof odometer !== "number" || odometer < 0) return { ok: false, error: "odometer required" };
    const dateS = auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const seq = ensureSeqAu(s, userId);
    const entry = {
      id: uidAu('fuel'),
      number: `F-${String(seq.fuel).padStart(6, '0')}`,
      vehicleId,
      date: dateS.value,
      odometer,
      volume,
      totalCost,
      pricePerUnit: Math.round((totalCost / volume) * 1000) / 1000,
      fuelGrade: typeof params.fuelGrade === "string" && params.fuelGrade.trim() ? params.fuelGrade.trim() : 'regular',
      fullTank: params.fullTank !== false,
      station: String(params.station || ''),
      mpg: null,            // computed on list against the previous fill
      createdAt: isoAu(),
    };
    seq.fuel++;
    listAu(s.fuel, userId).push(entry);
    bumpOdometer(s, userId, vehicleId, odometer);
    // mirror an expense
    const expSeq = seq;
    listAu(s.expenses, userId).push({
      id: uidAu('exp'), number: `E-${String(expSeq.exp).padStart(6, '0')}`,
      vehicleId, category: 'fuel', amount: totalCost, date: entry.date,
      note: `${volume} ${vehicle.fuelUnit} @ ${entry.pricePerUnit}`, odometer, autoFromFuel: entry.id, createdAt: isoAu(),
    });
    expSeq.exp++;
    saveAuto();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "fuel-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.fuel, userId);
    if (vehicleId) list = list.filter(f => f.vehicleId === vehicleId);
    // Compute MPG/economy per fill against the previous full-tank fill of the same vehicle.
    const byVehicle = new Map();
    for (const f of list.slice().sort((a, b) => a.odometer - b.odometer)) {
      const prev = byVehicle.get(f.vehicleId);
      if (prev && f.fullTank && f.odometer > prev.odometer) {
        const dist = f.odometer - prev.odometer;
        f.mpg = f.volume > 0 ? Math.round((dist / f.volume) * 100) / 100 : null;
        f.distanceSincePrev = dist;
      } else {
        f.mpg = null;
      }
      if (f.fullTank) byVehicle.set(f.vehicleId, f);
    }
    return { ok: true, result: { fuel: list.slice().sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer) } };
  });

  registerLensAction("automotive", "fuel-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.fuel, aidAu(ctx)).find(f => f.id === String(params.id || ""));
    if (!row) return { ok: false, error: "fuel entry not found" };
    const err = auFirstErr(auStrictNum(params.volume, "Volume", { min: 0.0001 }),
      auStrictNum(params.totalCost, "Total cost"), auStrictNum(params.odometer, "Odometer"),
      auStrict(params.station, 120, "Station"), auStrict(params.fuelGrade, 40, "Fuel grade"),
      auStrictBool(params.fullTank, "Full tank"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    const dateS = params.date == null ? { value: undefined } : auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: "invalid_input", message: dateS.error };
    if (params.volume != null) row.volume = params.volume;
    if (params.totalCost != null) row.totalCost = params.totalCost;
    if (row.volume > 0) row.pricePerUnit = Math.round((row.totalCost / row.volume) * 1000) / 1000;
    if (params.odometer != null) row.odometer = params.odometer;
    if (params.station != null) row.station = params.station.trim();
    if (params.fuelGrade != null) row.fuelGrade = params.fuelGrade.trim() || row.fuelGrade;
    if (params.fullTank != null) row.fullTank = params.fullTank;
    if (dateS.value) row.date = dateS.value;
    saveAuto();
    return { ok: true, result: { entry: row } };
  });

  registerLensAction("automotive", "fuel-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const id = String(params.id || "");
    const list = listAu(s.fuel, userId);
    const i = list.findIndex(f => f.id === id);
    if (i < 0) return { ok: false, error: "fuel entry not found" };
    list.splice(i, 1);
    const exp = listAu(s.expenses, userId);
    for (let j = exp.length - 1; j >= 0; j--) if (exp[j].autoFromFuel === id) exp.splice(j, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Service log ──────────────────────────────────────────────

  registerLensAction("automotive", "service-log", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const svcErr = auFirstErr(auStrict(params.serviceType, 120, "Service type"), auStrict(params.shop, 120, "Shop"), auStrict(params.notes, 500, "Notes"));
    if (svcErr) return { ok: false, error: svcErr };
    const svcNumErr = auFirstErr(auStrictNum(params.odometer, "Odometer"), auStrictNum(params.cost, "Cost"));
    if (svcNumErr) return { ok: false, error: svcNumErr };
    const dateS = auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const serviceType = String(params.serviceType || "").trim();
    if (!serviceType) return { ok: false, error: "serviceType required" };
    const seq = ensureSeqAu(s, userId);
    const odometer = typeof params.odometer === "number" ? params.odometer : NaN;
    const cost = typeof params.cost === "number" ? params.cost : 0;
    const entry = {
      id: uidAu('svc'),
      number: `S-${String(seq.svc).padStart(5, '0')}`,
      vehicleId,
      serviceType,
      date: dateS.value,
      odometer: Number.isFinite(odometer) ? odometer : vehicle.odometer,
      cost,
      shop: String(params.shop || ''),
      notes: String(params.notes || ''),
      createdAt: isoAu(),
    };
    seq.svc++;
    listAu(s.service, userId).push(entry);
    if (Number.isFinite(odometer)) bumpOdometer(s, userId, vehicleId, odometer);
    if (cost > 0) {
      listAu(s.expenses, userId).push({
        id: uidAu('exp'), number: `E-${String(seq.exp).padStart(6, '0')}`,
        vehicleId, category: 'maintenance', amount: cost, date: entry.date,
        note: serviceType, odometer: entry.odometer, autoFromService: entry.id, createdAt: isoAu(),
      });
      seq.exp++;
    }
    saveAuto();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "service-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.service, aidAu(ctx));
    if (vehicleId) list = list.filter(x => x.vehicleId === vehicleId);
    return { ok: true, result: { service: list.slice().sort((a, b) => b.date.localeCompare(a.date)) } };
  });

  registerLensAction("automotive", "service-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.service, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "service entry not found" };
    const err = auFirstErr(auStrict(params.serviceType, 120, "Service type"), auStrict(params.shop, 120, "Shop"),
      auStrict(params.notes, 500, "Notes"), auStrictNum(params.cost, "Cost"), auStrictNum(params.odometer, "Odometer"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    const dateS = params.date == null ? { value: undefined } : auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: "invalid_input", message: dateS.error };
    if (params.serviceType != null && !params.serviceType.trim())
      {return { ok: false, error: "invalid_input", message: "Service type is required." };}
    if (params.serviceType != null) row.serviceType = params.serviceType.trim();
    if (params.cost != null) row.cost = params.cost;
    if (params.odometer != null && params.odometer !== "") row.odometer = params.odometer;
    if (params.shop != null) row.shop = params.shop.trim();
    if (params.notes != null) row.notes = params.notes.trim();
    if (dateS.value) row.date = dateS.value;
    saveAuto();
    return { ok: true, result: { entry: row } };
  });

  registerLensAction("automotive", "service-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const id = String(params.id || "");
    const list = listAu(s.service, userId);
    const i = list.findIndex(x => x.id === id);
    if (i < 0) return { ok: false, error: "service entry not found" };
    list.splice(i, 1);
    const exp = listAu(s.expenses, userId);
    for (let j = exp.length - 1; j >= 0; j--) if (exp[j].autoFromService === id) exp.splice(j, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Service schedule + reminders ─────────────────────────────

  registerLensAction("automotive", "schedule-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.schedule, aidAu(ctx));
    if (vehicleId) list = list.filter(x => x.vehicleId === vehicleId);
    return { ok: true, result: { schedule: list } };
  });

  registerLensAction("automotive", "schedule-create", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const err = auFirstErr(auStrict(params.serviceType, 120, "Service type"),
      auStrictNum(params.intervalMiles, "Interval miles", { min: 1, integer: true }),
      auStrictNum(params.intervalMonths, "Interval months", { min: 1, integer: true }),
      auStrictNum(params.lastDoneOdometer, "Last done odometer"));
    if (err) return { ok: false, error: err };
    const serviceType = typeof params.serviceType === "string" ? params.serviceType.trim() : "";
    if (!serviceType) return { ok: false, error: "serviceType required" };
    const intervalMiles = params.intervalMiles ?? null;
    const intervalMonths = params.intervalMonths ?? null;
    if (!intervalMiles && !intervalMonths) return { ok: false, error: "intervalMiles or intervalMonths required" };
    let lastDoneDate = null;
    if (params.lastDoneDate !== undefined && params.lastDoneDate !== null && params.lastDoneDate !== "") {
      const dS = auRecordDay(params.lastDoneDate, "Last done date");
      if (dS.error) return { ok: false, error: dS.error };
      lastDoneDate = dS.value;
    }
    const seq = ensureSeqAu(s, userId);
    const item = {
      id: uidAu('sch'),
      number: `SCH-${String(seq.sch).padStart(3, '0')}`,
      vehicleId,
      serviceType,
      intervalMiles,
      intervalMonths,
      lastDoneOdometer: params.lastDoneOdometer ?? null,
      lastDoneDate,
      createdAt: isoAu(),
    };
    seq.sch++;
    listAu(s.schedule, userId).push(item);
    saveAuto();
    return { ok: true, result: { item } };
  });

  registerLensAction("automotive", "schedule-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.schedule, aidAu(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "schedule item not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // Compute which scheduled services are due / overdue / upcoming.
  registerLensAction("automotive", "service-reminders", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    const vehicles = listAu(s.vehicles, userId);
    const serviceLog = listAu(s.service, userId);
    let schedule = listAu(s.schedule, userId);
    if (vehicleId) schedule = schedule.filter(x => x.vehicleId === vehicleId);
    const now = Date.now();
    const reminders = [];
    for (const item of schedule) {
      const vehicle = vehicles.find(v => v.id === item.vehicleId);
      if (!vehicle) continue;
      // last-done: explicit on the schedule item, else the most recent matching service log entry
      const matchingServices = serviceLog
        .filter(sv => sv.vehicleId === item.vehicleId && sv.serviceType.toLowerCase() === item.serviceType.toLowerCase())
        .sort((a, b) => b.odometer - a.odometer);
      const lastOdo = item.lastDoneOdometer ?? matchingServices[0]?.odometer ?? 0;
      const lastDateStr = item.lastDoneDate ?? matchingServices[0]?.date ?? null;
      let milesStatus = null, dateStatus = null;
      if (item.intervalMiles) {
        const dueAt = lastOdo + item.intervalMiles;
        const milesRemaining = dueAt - vehicle.odometer;
        milesStatus = { dueAtOdometer: dueAt, milesRemaining, overdue: milesRemaining < 0, dueSoon: milesRemaining >= 0 && milesRemaining <= 500 };
      }
      if (item.intervalMonths && lastDateStr) {
        const dueDate = new Date(lastDateStr);
        dueDate.setMonth(dueDate.getMonth() + item.intervalMonths);
        const daysRemaining = Math.round((dueDate.getTime() - now) / 86_400_000);
        dateStatus = { dueDate: dueDate.toISOString().slice(0, 10), daysRemaining, overdue: daysRemaining < 0, dueSoon: daysRemaining >= 0 && daysRemaining <= 14 };
      }
      const overdue = (milesStatus?.overdue) || (dateStatus?.overdue) || false;
      const dueSoon = !overdue && ((milesStatus?.dueSoon) || (dateStatus?.dueSoon) || false);
      reminders.push({
        scheduleId: item.id,
        vehicleId: item.vehicleId,
        vehicleName: vehicle.name,
        serviceType: item.serviceType,
        status: overdue ? 'overdue' : dueSoon ? 'due_soon' : 'ok',
        milesStatus, dateStatus,
        lastDoneOdometer: lastOdo, lastDoneDate: lastDateStr,
      });
    }
    reminders.sort((a, b) => {
      const rank = { overdue: 0, due_soon: 1, ok: 2 };
      return rank[a.status] - rank[b.status];
    });
    return {
      ok: true,
      result: {
        reminders,
        overdueCount: reminders.filter(r => r.status === 'overdue').length,
        dueSoonCount: reminders.filter(r => r.status === 'due_soon').length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Expenses ──────────────────────────────────────────────────

  registerLensAction("automotive", "expenses-log", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const err = auFirstErr(auEnum(params.category, EXPENSE_CATEGORIES, "Category"),
      auStrictNum(params.amount, "Amount"), auStrict(params.note, 500, "Note"),
      auStrictNum(params.odometer, "Odometer"));
    if (err) return { ok: false, error: err };
    const dateS = auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    if (typeof params.amount !== "number") return { ok: false, error: "non-negative amount required" };
    const seq = ensureSeqAu(s, userId);
    const expense = {
      id: uidAu('exp'),
      number: `E-${String(seq.exp).padStart(6, '0')}`,
      vehicleId, category: params.category || 'other', amount: params.amount,
      date: dateS.value,
      note: typeof params.note === "string" ? params.note.trim() : '',
      odometer: params.odometer ?? null,
      createdAt: isoAu(),
    };
    seq.exp++;
    listAu(s.expenses, userId).push(expense);
    saveAuto();
    return { ok: true, result: { expense } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "expenses-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    const days = Math.max(1, Math.min(3650, Number(params.days) || 365));
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    let list = listAu(s.expenses, userId).filter(e => e.date >= cutoff);
    if (vehicleId) list = list.filter(e => e.vehicleId === vehicleId);
    const byCategory = {};
    for (const e of list) byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
    const total = list.reduce((sum, e) => sum + e.amount, 0);
    return {
      ok: true,
      result: {
        expenses: list.slice().sort((a, b) => b.date.localeCompare(a.date)),
        total: Math.round(total * 100) / 100,
        byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      },
    };
  });

  registerLensAction("automotive", "expenses-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.expenses, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "expense not found" };
    const err = auFirstErr(auStrictNum(params.amount, "Amount"), auStrict(params.note, 500, "Note"),
      auEnum(params.category, EXPENSE_CATEGORIES, "Category"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    const dateS = params.date == null ? { value: undefined } : auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: "invalid_input", message: dateS.error };
    if (params.amount != null) row.amount = params.amount;
    if (params.note != null) row.note = params.note.trim();
    if (params.category != null) row.category = params.category;
    if (dateS.value) row.date = dateS.value;
    saveAuto();
    return { ok: true, result: { entry: row } };
  });

  registerLensAction("automotive", "expenses-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.expenses, aidAu(ctx));
    const i = list.findIndex(e => e.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "expense not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Trips ─────────────────────────────────────────────────────

  registerLensAction("automotive", "trips-log", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const err = auFirstErr(auStrictNum(params.distance, "Distance", { min: 0.0001 }),
      auEnum(params.purpose, ['business', 'personal', 'commute', 'other'], "Purpose"),
      auStrict(params.from, 120, "From"), auStrict(params.to, 120, "To"), auStrict(params.note, 500, "Note"));
    if (err) return { ok: false, error: err };
    const dateS = auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    if (typeof params.distance !== "number" || params.distance <= 0) return { ok: false, error: "positive distance required" };
    const seq = ensureSeqAu(s, userId);
    const trip = {
      id: uidAu('trip'),
      number: `TR-${String(seq.trip).padStart(5, '0')}`,
      vehicleId,
      date: dateS.value,
      distance: params.distance,
      purpose: params.purpose || 'personal',
      from: typeof params.from === "string" ? params.from.trim() : '',
      to: typeof params.to === "string" ? params.to.trim() : '',
      note: typeof params.note === "string" ? params.note.trim() : '',
      createdAt: isoAu(),
    };
    seq.trip++;
    listAu(s.trips, userId).push(trip);
    saveAuto();
    return { ok: true, result: { trip } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "trips-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.trips, aidAu(ctx));
    if (vehicleId) list = list.filter(t => t.vehicleId === vehicleId);
    const businessMiles = list.filter(t => t.purpose === 'business').reduce((sum, t) => sum + t.distance, 0);
    const totalMiles = list.reduce((sum, t) => sum + t.distance, 0);
    return {
      ok: true,
      result: {
        trips: list.slice().sort((a, b) => b.date.localeCompare(a.date)),
        totalMiles: Math.round(totalMiles * 10) / 10,
        businessMiles: Math.round(businessMiles * 10) / 10,
      },
    };
  });

  registerLensAction("automotive", "trips-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.trips, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "trip not found" };
    const err = auFirstErr(auStrictNum(params.distance, "Distance", { min: 0.0001 }),
      auEnum(params.purpose, ['business', 'personal', 'commute', 'other'], "Purpose"),
      auStrict(params.from, 120, "From"), auStrict(params.to, 120, "To"), auStrict(params.note, 500, "Note"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    const dateS = params.date == null ? { value: undefined } : auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: "invalid_input", message: dateS.error };
    if (params.distance != null) row.distance = params.distance;
    if (params.purpose != null) row.purpose = params.purpose;
    if (params.from != null) row.from = params.from.trim();
    if (params.to != null) row.to = params.to.trim();
    if (params.note != null) row.note = params.note.trim();
    if (dateS.value) row.date = dateS.value;
    saveAuto();
    return { ok: true, result: { trip: row } };
  });

  registerLensAction("automotive", "trips-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.trips, aidAu(ctx));
    const i = list.findIndex(t => t.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "trip not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Documents (insurance, registration, etc) ─────────────────

  registerLensAction("automotive", "documents-list", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.documents, aidAu(ctx));
    if (vehicleId) list = list.filter(d => d.vehicleId === vehicleId);
    const now = Date.now();
    for (const d of list) {
      d.expiringSoon = d.expiryDate ? (new Date(d.expiryDate).getTime() - now) <= 30 * 86_400_000 && new Date(d.expiryDate).getTime() > now : false;
      d.expired = d.expiryDate ? new Date(d.expiryDate).getTime() < now : false;
    }
    return { ok: true, result: { documents: list } };
  });

  registerLensAction("automotive", "documents-create", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const DOC_KINDS = ['insurance', 'registration', 'inspection', 'warranty', 'title', 'other'];
    const err = auFirstErr(auEnum(params.kind, DOC_KINDS, "Document kind"),
      auStrict(params.title, 200, "Title"), auStrict(params.provider, 120, "Provider"),
      auStrict(params.policyNumber, 80, "Policy number"), auSafeRef(params.fileUrl, "File link"),
      auStrict(params.note, 500, "Note"));
    if (err) return { ok: false, error: err };
    const kind = params.kind || 'other';
    let expiryDate = null;
    if (params.expiryDate !== undefined && params.expiryDate !== null && String(params.expiryDate).trim() !== "") {
      expiryDate = calendarDateOrNull(params.expiryDate);
      if (!expiryDate) return { ok: false, error: "expiryDate must be a real date as YYYY-MM-DD" };
    }
    const seq = ensureSeqAu(s, userId);
    const doc = {
      id: uidAu('doc'),
      number: `D-${String(seq.doc).padStart(4, '0')}`,
      vehicleId, kind,
      title: typeof params.title === "string" && params.title.trim() ? params.title.trim() : kind,
      provider: typeof params.provider === "string" ? params.provider.trim() : '',
      policyNumber: typeof params.policyNumber === "string" ? params.policyNumber.trim() : '',
      expiryDate,
      fileUrl: typeof params.fileUrl === "string" ? params.fileUrl.trim() : '',
      note: typeof params.note === "string" ? params.note.trim() : '',
      createdAt: isoAu(),
    };
    seq.doc++;
    listAu(s.documents, userId).push(doc);
    saveAuto();
    return { ok: true, result: { document: doc } };
  });

  registerLensAction("automotive", "documents-update", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.documents, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "document not found" };
    const DOC_KINDS = ['insurance', 'registration', 'inspection', 'warranty', 'title', 'other'];
    const err = auFirstErr(auEnum(params.kind, DOC_KINDS, "Document kind"),
      auStrict(params.title, 200, "Title"), auStrict(params.provider, 120, "Provider"),
      auStrict(params.policyNumber, 80, "Policy number"), auSafeRef(params.fileUrl, "File link"),
      auStrict(params.note, 500, "Note"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    if (params.title != null && !params.title.trim())
      {return { ok: false, error: "invalid_input", message: "Title is required." };}
    let expiryDate = row.expiryDate;
    if (params.expiryDate != null && String(params.expiryDate).trim() !== "") {
      expiryDate = calendarDateOrNull(params.expiryDate);
      if (!expiryDate) return { ok: false, error: "invalid_input", message: "Expiry must be a real date as YYYY-MM-DD." };
    }
    if (params.title != null) row.title = params.title.trim();
    if (params.kind != null) row.kind = params.kind;
    if (params.provider != null) row.provider = params.provider.trim();
    if (params.policyNumber != null) row.policyNumber = params.policyNumber.trim();
    if (params.fileUrl != null) row.fileUrl = params.fileUrl.trim();
    if (params.note != null) row.note = params.note.trim();
    row.expiryDate = expiryDate;
    saveAuto();
    return { ok: true, result: { document: row } };
  });

  registerLensAction("automotive", "documents-delete", (ctx, _a, params = {}) => {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.documents, aidAu(ctx));
    const i = list.findIndex(d => d.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "document not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Vehicle stats ────────────────────────────────────────────

  registerLensAction("automotive", "vehicle-stats", (ctx, _a, params = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const fuel = listAu(s.fuel, userId).filter(f => f.vehicleId === vehicleId).sort((a, b) => a.odometer - b.odometer);
    // Lifetime MPG: total distance between first & last fill ÷ total volume of fills after the first.
    let lifetimeMpg = null;
    if (fuel.length >= 2) {
      const dist = fuel[fuel.length - 1].odometer - fuel[0].odometer;
      const vol = fuel.slice(1).reduce((sum, f) => sum + f.volume, 0);
      if (dist > 0 && vol > 0) lifetimeMpg = Math.round((dist / vol) * 100) / 100;
    }
    const expenses = listAu(s.expenses, userId).filter(e => e.vehicleId === vehicleId);
    const totalSpend = expenses.reduce((sum, e) => sum + e.amount, 0);
    const fuelSpend = expenses.filter(e => e.category === 'fuel').reduce((sum, e) => sum + e.amount, 0);
    const odoEntries = [...fuel.map(f => f.odometer), ...listAu(s.service, userId).filter(x => x.vehicleId === vehicleId).map(x => x.odometer)].filter(Number.isFinite);
    const milesTracked = odoEntries.length >= 2 ? Math.max(...odoEntries) - Math.min(...odoEntries) : 0;
    const costPerMile = milesTracked > 0 ? Math.round((totalSpend / milesTracked) * 1000) / 1000 : null;
    return {
      ok: true,
      result: {
        vehicleId, vehicleName: vehicle.name,
        odometer: vehicle.odometer,
        lifetimeMpg,
        totalSpend: Math.round(totalSpend * 100) / 100,
        fuelSpend: Math.round(fuelSpend * 100) / 100,
        fillCount: fuel.length,
        serviceCount: listAu(s.service, userId).filter(x => x.vehicleId === vehicleId).length,
        milesTracked,
        costPerMile,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Dashboard summary ────────────────────────────────────────

  registerLensAction("automotive", "automotive-dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getAutoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicles = listAu(s.vehicles, userId);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    const yearExpenses = listAu(s.expenses, userId).filter(e => e.date >= yearAgo);
    const spend12mo = yearExpenses.reduce((sum, e) => sum + e.amount, 0);
    // reminders rollup
    let overdue = 0, dueSoon = 0;
    const serviceLog = listAu(s.service, userId);
    for (const item of listAu(s.schedule, userId)) {
      const vehicle = vehicles.find(v => v.id === item.vehicleId);
      if (!vehicle) continue;
      const matching = serviceLog.filter(sv => sv.vehicleId === item.vehicleId && sv.serviceType.toLowerCase() === item.serviceType.toLowerCase()).sort((a, b) => b.odometer - a.odometer);
      const lastOdo = item.lastDoneOdometer ?? matching[0]?.odometer ?? 0;
      if (item.intervalMiles) {
        const rem = (lastOdo + item.intervalMiles) - vehicle.odometer;
        if (rem < 0) overdue++; else if (rem <= 500) dueSoon++;
      }
    }
    return {
      ok: true,
      result: {
        vehicleCount: vehicles.length,
        spend12moUsd: Math.round(spend12mo * 100) / 100,
        fuelEntryCount: listAu(s.fuel, userId).length,
        serviceEntryCount: serviceLog.length,
        overdueServices: overdue,
        dueSoonServices: dueSoon,
        scheduleCount: listAu(s.schedule, userId).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════
  //  Feature-parity backlog — OBD telemetry, TCO rollups, predictive
  //  maintenance, photo attachments, multi-vehicle comparison,
  //  shop locator + appointments, warranty/insurance renewals.
  // ═══════════════════════════════════════════════════════════════

  function getAutoExtra() {
    const s = getAutoState();
    if (!s) return null;
    if (!s.obd) s.obd = new Map();             // userId -> Array<ObdReading>
    if (!s.attachments) s.attachments = new Map(); // userId -> Array<Attachment>
    if (!s.shops) s.shops = new Map();         // userId -> Array<Shop>
    if (!s.appointments) s.appointments = new Map(); // userId -> Array<Appointment>
    if (!s.renewals) s.renewals = new Map();   // userId -> Array<Renewal>
    if (!s.seqX) s.seqX = new Map();           // userId -> { obd, att, shop, appt, ren }
    return s;
  }
  function ensureSeqX(s, userId) {
    if (!s.seqX.has(userId)) s.seqX.set(userId, { obd: 1, att: 1, shop: 1, appt: 1, ren: 1 });
    const seq = s.seqX.get(userId);
    for (const k of ['obd', 'att', 'shop', 'appt', 'ren']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }

  // ── OBD-II live telemetry import (Bluetooth dongle bridge) ────
  // The frontend reads the OBD-II ELM327 dongle over Web Bluetooth and
  // POSTs decoded PID readings here. No synthesis — every value is what
  // the dongle reported.

  registerLensAction("automotive", "obd-import", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const readings = Array.isArray(params.readings) ? params.readings : null;
    if (!readings || readings.length === 0) return { ok: false, error: "readings array required (decoded OBD-II PIDs from the dongle)" };
    const dongleErr = auStrict(params.dongle, 80, "Dongle").error;
    if (dongleErr) return { ok: false, error: dongleErr };
    const seq = ensureSeqX(s, userId);
    const KNOWN_PIDS = ['rpm', 'speed', 'coolantTemp', 'engineLoad', 'intakeTemp', 'throttlePos', 'fuelLevel', 'batteryVoltage', 'mafRate', 'fuelRate', 'distanceWithMil'];
    const stored = [];
    const rejected = [];
    readings.forEach((r, i) => {
      if (!r || typeof r !== "object" || Array.isArray(r)) { rejected.push(`reading ${i + 1}: not a reading record`); return; }
      const metricS = auStrict(r.metric ?? r.pid, 60, "Metric");
      const unitS = auStrict(r.unit, 30, "Unit");
      const valueS = auStrictNum(r.value, "Value", { min: -Infinity });
      const dongleS = auStrict(r.dongle, 80, "Dongle");
      const err = auFirstErr(metricS, unitS, valueS, dongleS);
      if (err) { rejected.push(`reading ${i + 1}: ${err}`); return; }
      const metric = metricS.value || "";
      if (!metric || typeof r.value !== "number") { rejected.push(`reading ${i + 1}: needs metric and numeric value`); return; }
      const tsS = auTimestamp(r.timestamp);
      if (tsS.error) { rejected.push(`reading ${i + 1}: ${tsS.error}`); return; }
      const entry = {
        id: uidAu('obd'),
        number: `OBD-${String(seq.obd).padStart(6, '0')}`,
        vehicleId,
        metric,
        value: r.value,
        unit: unitS.value || '',
        timestamp: tsS.value,
        known: KNOWN_PIDS.includes(metric),
        dongle: dongleS.value || (typeof params.dongle === "string" && params.dongle.trim()) || 'ELM327',
        createdAt: isoAu(),
      };
      seq.obd++;
      stored.push(entry);
      listAu(s.obd, userId).push(entry);
    });
    if (stored.length === 0) return { ok: false, error: `no valid readings (${rejected.join("; ")})`, rejected };
    const all = listAu(s.obd, userId).filter(o => o.vehicleId === vehicleId);
    if (all.length > 2000) {
      const overflow = all.slice(0, all.length - 2000).map(o => o.id);
      const list = listAu(s.obd, userId);
      for (let i = list.length - 1; i >= 0; i--) if (overflow.includes(list[i].id)) list.splice(i, 1);
    }
    saveAuto();
    return { ok: true, result: { imported: stored.length, rejected, readings: stored } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "obd-list", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.obd, userId);
    if (vehicleId) list = list.filter(o => o.vehicleId === vehicleId);
    if (params.metric) list = list.filter(o => o.metric === String(params.metric));
    list = list.slice().sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    // Latest snapshot: most recent value per metric.
    const latest = {};
    for (const o of list) if (!latest[o.metric]) latest[o.metric] = { value: o.value, unit: o.unit, timestamp: o.timestamp };
    return { ok: true, result: { readings: list.slice(0, 500), count: list.length, latest } };
  });

  registerLensAction("automotive", "obd-delete", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const list = listAu(s.obd, userId);
    if (params.vehicleId && params.all) {
      const vid = String(params.vehicleId);
      const before = list.length;
      for (let i = list.length - 1; i >= 0; i--) if (list[i].vehicleId === vid) list.splice(i, 1);
      saveAuto();
      return { ok: true, result: { deleted: before - list.length } };
    }
    const i = list.findIndex(o => o.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "obd reading not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: 1 } };
  });

  // ── Cost-per-mile / total-cost-of-ownership rollups ───────────

  registerLensAction("automotive", "cost-of-ownership", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const tcoErr = auFirstErr(auStrictNum(params.purchasePrice, "Purchase price"),
      auStrictNum(params.salvageValue, "Salvage value"));
    if (tcoErr) return { ok: false, error: tcoErr };
    const purchasePrice = params.purchasePrice ?? 0;
    const salvageValue = params.salvageValue ?? 0;
    const expenses = listAu(s.expenses, userId).filter(e => e.vehicleId === vehicleId);
    const fuel = listAu(s.fuel, userId).filter(f => f.vehicleId === vehicleId).sort((a, b) => a.odometer - b.odometer);
    const service = listAu(s.service, userId).filter(x => x.vehicleId === vehicleId);
    // miles tracked across logged odometer points
    const odoPts = [...fuel.map(f => f.odometer), ...service.map(x => x.odometer)].filter(Number.isFinite);
    if (Number.isFinite(Number(vehicle.odometer))) odoPts.push(Number(vehicle.odometer));
    const milesTracked = odoPts.length >= 2 ? Math.max(...odoPts) - Math.min(...odoPts) : 0;
    const milesNote = milesTracked === 0 && Number(vehicle.odometer) > 0
      ? `Odometer reads ${Number(vehicle.odometer)}. Miles driven need a second reading.`
      : null;
    // expense breakdown by category
    const byCategory = {};
    for (const e of expenses) byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
    const operatingTotal = expenses.reduce((sum, e) => sum + e.amount, 0);
    // depreciation: purchase - salvage (only counted if a purchase price was supplied)
    const depreciation = purchasePrice > 0 ? Math.max(0, purchasePrice - salvageValue) : 0;
    const totalCostOfOwnership = operatingTotal + depreciation;
    // ownership duration in months
    const createdMs = new Date(vehicle.createdAt).getTime();
    const ownedMonths = Number.isFinite(createdMs)
      ? Math.max(1, Math.round((Date.now() - createdMs) / (30 * 86_400_000)))
      : 1;
    const round2 = (n) => Math.round(n * 100) / 100;
    const round3 = (n) => Math.round(n * 1000) / 1000;
    return {
      ok: true,
      result: {
        vehicleId,
        vehicleName: vehicle.name,
        milesTracked,
        ownedMonths,
        purchasePrice,
        salvageValue,
        depreciation: round2(depreciation),
        operatingCost: round2(operatingTotal),
        totalCostOfOwnership: round2(totalCostOfOwnership),
        costPerMile: milesTracked > 0 ? round3(totalCostOfOwnership / milesTracked) : null,
        operatingCostPerMile: milesTracked > 0 ? round3(operatingTotal / milesTracked) : null,
        costPerMonth: round2(totalCostOfOwnership / ownedMonths),
        byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, round2(v)])),
        note: [purchasePrice === 0 ? "Supply purchasePrice for a full TCO including depreciation." : null, milesNote].filter(Boolean).join(" ") || null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Predictive maintenance alerts ────────────────────────────
  // Projects each scheduled service forward using the vehicle's recent
  // mileage accumulation rate (computed from logged odometer points).

  registerLensAction("automotive", "predictive-maintenance", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    const vehicles = listAu(s.vehicles, userId).filter(v => !vehicleId || v.id === vehicleId);
    if (vehicleId && vehicles.length === 0) return { ok: false, error: "vehicle not found" };
    const serviceLog = listAu(s.service, userId);
    const fuelLog = listAu(s.fuel, userId);
    const schedule = listAu(s.schedule, userId);
    const now = Date.now();
    const alerts = [];
    for (const vehicle of vehicles) {
      // miles/day from dated odometer points (fuel + service)
      const pts = [...fuelLog.filter(f => f.vehicleId === vehicle.id).map(f => ({ date: f.date, odo: f.odometer })),
                   ...serviceLog.filter(x => x.vehicleId === vehicle.id).map(x => ({ date: x.date, odo: x.odometer }))]
        .filter(p => p.date && Number.isFinite(p.odo))
        .sort((a, b) => a.date.localeCompare(b.date));
      let milesPerDay = null;
      if (pts.length >= 2) {
        const first = pts[0], last = pts[pts.length - 1];
        const days = Math.max(1, (new Date(last.date).getTime() - new Date(first.date).getTime()) / 86_400_000);
        const dist = last.odo - first.odo;
        if (dist > 0) milesPerDay = Math.round((dist / days) * 100) / 100;
      }
      const sched = schedule.filter(item => item.vehicleId === vehicle.id);
      for (const item of sched) {
        if (!item.intervalMiles) continue;
        const matching = serviceLog
          .filter(sv => sv.vehicleId === vehicle.id && sv.serviceType.toLowerCase() === item.serviceType.toLowerCase())
          .sort((a, b) => b.odometer - a.odometer);
        const lastOdo = item.lastDoneOdometer ?? matching[0]?.odometer ?? 0;
        const dueAt = lastOdo + item.intervalMiles;
        const milesRemaining = dueAt - vehicle.odometer;
        const daysUntilDue = milesPerDay && milesPerDay > 0 ? Math.round(milesRemaining / milesPerDay) : null;
        const predictedDate = daysUntilDue !== null
          ? new Date(now + daysUntilDue * 86_400_000).toISOString().slice(0, 10)
          : null;
        let risk = 'low';
        if (milesRemaining < 0) risk = 'overdue';
        else if (daysUntilDue !== null && daysUntilDue <= 14) risk = 'high';
        else if (daysUntilDue !== null && daysUntilDue <= 45) risk = 'medium';
        else if (milesRemaining <= 500) risk = 'medium';
        alerts.push({
          vehicleId: vehicle.id,
          vehicleName: vehicle.name,
          serviceType: item.serviceType,
          dueAtOdometer: dueAt,
          milesRemaining,
          milesPerDay,
          daysUntilDue,
          predictedDate,
          risk,
          recommendation: risk === 'overdue'
            ? `${item.serviceType} is ${Math.abs(milesRemaining).toLocaleString()} mi overdue — schedule now.`
            : daysUntilDue !== null
              ? `At ${milesPerDay} mi/day, ${item.serviceType} is due in about ${daysUntilDue} days.`
              : `${item.serviceType} due in ${milesRemaining.toLocaleString()} mi — log fill-ups to enable a date forecast.`,
        });
      }
    }
    const rank = { overdue: 0, high: 1, medium: 2, low: 3 };
    alerts.sort((a, b) => rank[a.risk] - rank[b.risk] || a.milesRemaining - b.milesRemaining);
    return {
      ok: true,
      result: {
        alerts,
        overdueCount: alerts.filter(a => a.risk === 'overdue').length,
        highRiskCount: alerts.filter(a => a.risk === 'high').length,
        forecastable: alerts.filter(a => a.daysUntilDue !== null).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Photo attachments for receipts + odometer readings ───────
  // The frontend uploads images to the artifact store and passes the
  // resulting URL/data-URI here; the macro stores the reference.

  registerLensAction("automotive", "attachments-add", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const urlRaw = params.url ?? params.dataUri;
    const err = auFirstErr(auSafeRef(urlRaw, "Attachment link"),
      auEnum(params.kind, ['receipt', 'odometer', 'damage', 'document', 'other'], "Attachment kind"),
      auStrict(params.caption, 300, "Caption"),
      auEnum(params.linkedType, ['fuel', 'service', 'expense', 'document', 'none'], "Linked type"),
      auStrict(params.linkedId, 120, "Linked id"),
      auStrictNum(params.odometerReading, "Odometer reading"));
    if (err) return { ok: false, error: err };
    const url = typeof urlRaw === "string" ? urlRaw.trim() : "";
    if (!url) return { ok: false, error: "url or dataUri required (upload the photo first)" };
    const dateS = auRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const seq = ensureSeqX(s, userId);
    const att = {
      id: uidAu('att'),
      number: `IMG-${String(seq.att).padStart(5, '0')}`,
      vehicleId,
      kind: params.kind || 'other',
      url,
      caption: typeof params.caption === "string" ? params.caption.trim() : '',
      linkedType: params.linkedType || 'none',
      linkedId: typeof params.linkedId === "string" ? params.linkedId.trim() : '',
      odometerReading: params.odometerReading ?? null,
      date: dateS.value,
      createdAt: isoAu(),
    };
    seq.att++;
    listAu(s.attachments, userId).push(att);
    if (att.odometerReading !== null) bumpOdometer(s, userId, vehicleId, att.odometerReading);
    saveAuto();
    return { ok: true, result: { attachment: att } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "attachments-list", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.attachments, userId);
    if (vehicleId) list = list.filter(a => a.vehicleId === vehicleId);
    if (params.kind) list = list.filter(a => a.kind === String(params.kind));
    if (params.linkedId) list = list.filter(a => a.linkedId === String(params.linkedId));
    return { ok: true, result: { attachments: list.slice().sort((a, b) => b.date.localeCompare(a.date)), count: list.length } };
  });

  registerLensAction("automotive", "attachments-delete", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.attachments, aidAu(ctx));
    const i = list.findIndex(a => a.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "attachment not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Multi-vehicle comparison dashboard ───────────────────────

  registerLensAction("automotive", "compare-vehicles", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const all = listAu(s.vehicles, userId);
    const ids = Array.isArray(params.vehicleIds) && params.vehicleIds.length > 0
      ? params.vehicleIds.map(String)
      : all.map(v => v.id);
    const vehicles = all.filter(v => ids.includes(v.id));
    if (vehicles.length === 0) return { ok: false, error: "no vehicles to compare" };
    const rows = vehicles.map(vehicle => {
      const fuel = listAu(s.fuel, userId).filter(f => f.vehicleId === vehicle.id).sort((a, b) => a.odometer - b.odometer);
      const service = listAu(s.service, userId).filter(x => x.vehicleId === vehicle.id);
      const expenses = listAu(s.expenses, userId).filter(e => e.vehicleId === vehicle.id);
      let lifetimeMpg = null;
      if (fuel.length >= 2) {
        const dist = fuel[fuel.length - 1].odometer - fuel[0].odometer;
        const vol = fuel.slice(1).reduce((sum, f) => sum + f.volume, 0);
        if (dist > 0 && vol > 0) lifetimeMpg = Math.round((dist / vol) * 100) / 100;
      }
      const totalSpend = expenses.reduce((sum, e) => sum + e.amount, 0);
      const fuelSpend = expenses.filter(e => e.category === 'fuel').reduce((sum, e) => sum + e.amount, 0);
      const odoPts = [...fuel.map(f => f.odometer), ...service.map(x => x.odometer)].filter(Number.isFinite);
      const milesTracked = odoPts.length >= 2 ? Math.max(...odoPts) - Math.min(...odoPts) : 0;
      return {
        vehicleId: vehicle.id,
        vehicleName: vehicle.name,
        year: vehicle.year,
        make: vehicle.make,
        model: vehicle.model,
        odometer: vehicle.odometer,
        lifetimeMpg,
        totalSpend: Math.round(totalSpend * 100) / 100,
        fuelSpend: Math.round(fuelSpend * 100) / 100,
        serviceCount: service.length,
        fillCount: fuel.length,
        milesTracked,
        costPerMile: milesTracked > 0 ? Math.round((totalSpend / milesTracked) * 1000) / 1000 : null,
      };
    });
    const numeric = (key) => rows.map(r => r[key]).filter((v) => typeof v === 'number');
    const best = {};
    const mpgVals = numeric('lifetimeMpg');
    if (mpgVals.length) best.bestMpg = rows.filter(r => r.lifetimeMpg === Math.max(...mpgVals))[0]?.vehicleName;
    const cpmVals = numeric('costPerMile');
    if (cpmVals.length) best.lowestCostPerMile = rows.filter(r => r.costPerMile === Math.min(...cpmVals))[0]?.vehicleName;
    const spendVals = numeric('totalSpend');
    if (spendVals.length) best.highestSpend = rows.filter(r => r.totalSpend === Math.max(...spendVals))[0]?.vehicleName;
    return {
      ok: true,
      result: {
        rows,
        vehicleCount: rows.length,
        fleetTotalSpend: Math.round(rows.reduce((sum, r) => sum + r.totalSpend, 0) * 100) / 100,
        fleetMilesTracked: rows.reduce((sum, r) => sum + r.milesTracked, 0),
        highlights: best,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Service-shop locator + appointment notes ─────────────────

  registerLensAction("automotive", "shops-create", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const err = auFirstErr(auStrict(params.name, 160, "Shop name"), auStrict(params.address, 300, "Address"),
      auStrict(params.phone, 40, "Phone"), auStrict(params.note, 500, "Note"),
      auStrictNum(params.laborRate, "Labor rate"), auStrictNum(params.rating, "Rating", { max: 5 }),
      auStrictNum(params.lat, "Latitude", { min: -90, max: 90 }),
      auStrictNum(params.lon, "Longitude", { min: -180, max: 180 }));
    if (err) return { ok: false, error: err };
    const name = typeof params.name === "string" ? params.name.trim() : "";
    if (!name) return { ok: false, error: "name required" };
    let specialties = [];
    if (params.specialties !== undefined && params.specialties !== null) {
      if (!Array.isArray(params.specialties)) return { ok: false, error: "Specialties must be a list — nothing was changed." };
      for (const sp of params.specialties) {
        const t = auStrict(sp, 60, "Specialty");
        if (t.error) return { ok: false, error: t.error };
        if (t.value && !specialties.includes(t.value)) specialties.push(t.value);
      }
    }
    const seq = ensureSeqX(s, userId);
    const shop = {
      id: uidAu('shop'),
      number: `SH-${String(seq.shop).padStart(4, '0')}`,
      name,
      address: typeof params.address === "string" ? params.address.trim() : '',
      phone: typeof params.phone === "string" ? params.phone.trim() : '',
      specialties,
      laborRate: params.laborRate ?? null,
      rating: params.rating ?? null,
      note: typeof params.note === "string" ? params.note.trim() : '',
      lat: params.lat ?? null,
      lon: params.lon ?? null,
      createdAt: isoAu(),
    };
    seq.shop++;
    listAu(s.shops, userId).push(shop);
    saveAuto();
    return { ok: true, result: { shop } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "shops-geocode", async (_ctx, _a, params = {}) => {
    const query = String(params.query || params.address || "").trim();
    if (!query) return { ok: false, error: "invalid_input", field: "query", reason: "required", message: "query (address or place) required" };
    try {
      const geo = await nominatimSearch(query, { limit: 5 });
      // Same Nominatim door as atlas: a real outage is the shared
      // geocoder_unavailable shape (HTTP 503), not a 400.
      if (!geo.ok) return geocoderUnavailable(geo.reason, geo.lastOkAt);
      const data = geo.data;
      const matches = (Array.isArray(data) ? data : []).map(m => ({
        displayName: m.display_name,
        lat: Number(m.lat),
        lon: Number(m.lon),
        type: m.type,
      }));
      return { ok: true, result: { matches, count: matches.length, source: "osm-nominatim" } };
    } catch (e) {
      return geocoderUnavailable(`upstream_error: ${e instanceof Error ? e.message : String(e)}`);
    }
  });


  registerLensAction("automotive", "shops-list", (ctx, _a, _p = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { shops: listAu(s.shops, aidAu(ctx)).slice().sort((a, b) => a.name.localeCompare(b.name)) } };
  });

  registerLensAction("automotive", "shops-delete", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const list = listAu(s.shops, userId);
    const i = list.findIndex(sh => sh.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "shop not found" };
    const shopId = list[i].id;
    list.splice(i, 1);
    // detach appointments
    for (const appt of listAu(s.appointments, userId)) if (appt.shopId === shopId) appt.shopId = '';
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("automotive", "appointments-create", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === vehicleId);
    if (!vehicle) return { ok: false, error: "vehicle not found" };
    const err = auFirstErr(auStrict(params.serviceType, 160, "Service type"),
      auStrict(params.notes, 500, "Notes"),
      auEnum(params.status, ['scheduled', 'confirmed', 'completed', 'cancelled'], "Status"),
      auStrictNum(params.estimatedCost, "Estimated cost"));
    if (err) return { ok: false, error: err };
    const date = auCivilDay(params.date);
    if (!date) return { ok: false, error: "date required (YYYY-MM-DD)" };
    const timeS = auValidTime(params.time, { optional: true });
    if (timeS.error) return { ok: false, error: timeS.error };
    let shop = null;
    if (params.shopId) {
      shop = listAu(s.shops, userId).find(x => x.id === String(params.shopId));
      if (!shop) return { ok: false, error: "shop not found" };
    }
    const seq = ensureSeqX(s, userId);
    const appt = {
      id: uidAu('appt'),
      number: `AP-${String(seq.appt).padStart(4, '0')}`,
      vehicleId,
      vehicleName: vehicle.name,
      shopId: shop?.id || '',
      shopName: shop?.name || '',
      date,
      time: timeS.value,
      serviceType: typeof params.serviceType === "string" && params.serviceType.trim() ? params.serviceType.trim() : 'Service visit',
      status: params.status || 'scheduled',
      estimatedCost: params.estimatedCost ?? null,
      notes: typeof params.notes === "string" ? params.notes.trim() : '',
      createdAt: isoAu(),
    };
    seq.appt++;
    listAu(s.appointments, userId).push(appt);
    saveAuto();
    return { ok: true, result: { appointment: appt } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "appointments-update", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const row = listAu(s.appointments, userId).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "appointment not found" };
    const err = auFirstErr(auStrict(params.serviceType, 160, "Service type"),
      auStrict(params.notes, 500, "Notes"),
      auEnum(params.status, ['scheduled', 'confirmed', 'completed', 'cancelled'], "Status"),
      auStrictNum(params.estimatedCost, "Estimated cost"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    let date = row.date;
    if (params.date != null) {
      date = auCivilDay(params.date);
      if (!date) return { ok: false, error: "invalid_input", message: "Give a real date (YYYY-MM-DD)." };
    }
    const timeS = params.time == null ? { value: row.time } : auValidTime(params.time, { optional: true });
    if (timeS.error) return { ok: false, error: "invalid_input", message: timeS.error };
    let shop = null;
    if (params.shopId != null && params.shopId !== "") {
      shop = listAu(s.shops, userId).find(x => x.id === String(params.shopId));
      if (!shop) return { ok: false, error: "invalid_input", message: "Shop not found." };
    }
    if (params.serviceType != null && !params.serviceType.trim())
      {return { ok: false, error: "invalid_input", message: "Service type is required." };}
    row.date = date; row.time = timeS.value;
    if (params.status != null) row.status = params.status;
    if (params.serviceType != null) row.serviceType = params.serviceType.trim();
    if (params.notes != null) row.notes = params.notes.trim();
    if (params.estimatedCost != null) row.estimatedCost = params.estimatedCost;
    if (params.shopId != null) { row.shopId = shop?.id || ""; row.shopName = shop?.name || ""; }
    saveAuto();
    return { ok: true, result: { appointment: row } };
  });

  registerLensAction("automotive", "appointments-list", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.appointments, userId);
    if (vehicleId) list = list.filter(a => a.vehicleId === vehicleId);
    if (params.status) list = list.filter(a => a.status === String(params.status));
    const shops = listAu(s.shops, userId);
    const enriched = list.slice().sort((a, b) => a.date.localeCompare(b.date)).map(a => ({
      ...a,
      shopName: shops.find(sh => sh.id === a.shopId)?.name || null,
    }));
    const today = dayAu();
    return {
      ok: true,
      result: {
        appointments: enriched,
        upcomingCount: enriched.filter(a => a.date >= today && a.status !== 'cancelled' && a.status !== 'completed').length,
      },
    };
  });


  registerLensAction("automotive", "appointments-delete", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.appointments, aidAu(ctx));
    const i = list.findIndex(a => a.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "appointment not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  // ── Warranty + insurance renewal tracking ────────────────────

  const RENEWAL_KINDS = ['warranty', 'insurance', 'registration', 'inspection', 'lease', 'extended_warranty', 'roadside', 'other'];

  registerLensAction("automotive", "renewals-create", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = String(params.vehicleId || "");
    if (!listAu(s.vehicles, userId).find(v => v.id === vehicleId)) return { ok: false, error: "vehicle not found" };
    const KINDS = ['insurance', 'registration', 'inspection', 'warranty', 'lease', 'other'];
    const err = auFirstErr(auEnum(params.kind, KINDS, "Renewal kind"),
      auStrict(params.title, 200, "Title"), auStrict(params.provider, 120, "Provider"),
      auStrict(params.policyNumber, 80, "Policy number"), auStrict(params.note, 500, "Note"),
      auStrictNum(params.premium, "Premium"),
      auStrictNum(params.coverageLimitMiles, "Coverage limit miles", { integer: true }),
      auStrictNum(params.reminderDays, "Reminder days", { integer: true, max: 365 }),
      auStrictBool(params.autoRenew, "Auto-renew"));
    if (err) return { ok: false, error: err };
    if (params.title !== undefined && params.title !== null && !String(params.title).trim())
      {return { ok: false, error: "title required" };}
    const kind = params.kind || 'other';
    const renewalDate = calendarDateOrNull(params.renewalDate);
    if (!renewalDate) return { ok: false, error: "renewalDate required (YYYY-MM-DD)" };
    const seq = ensureSeqX(s, userId);
    const renewal = {
      id: uidAu('ren'),
      number: `RN-${String(seq.ren).padStart(4, '0')}`,
      vehicleId, kind,
      title: typeof params.title === "string" && params.title.trim() ? params.title.trim() : kind,
      provider: typeof params.provider === "string" ? params.provider.trim() : '',
      policyNumber: typeof params.policyNumber === "string" ? params.policyNumber.trim() : '',
      renewalDate,
      premium: params.premium ?? null,
      autoRenew: params.autoRenew === true,
      coverageLimitMiles: params.coverageLimitMiles ?? null,
      reminderDays: params.reminderDays ?? 30,
      note: typeof params.note === "string" ? params.note.trim() : '',
      createdAt: isoAu(),
    };
    seq.ren++;
    listAu(s.renewals, userId).push(renewal);
    saveAuto();
    return { ok: true, result: { renewal } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("automotive", "renewals-update", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const row = listAu(s.renewals, aidAu(ctx)).find(x => x.id === String(params.id || ""));
    if (!row) return { ok: false, error: "renewal not found" };
    const KINDS = ['insurance', 'registration', 'inspection', 'warranty', 'lease', 'other'];
    const err = auFirstErr(auEnum(params.kind, KINDS, "Renewal kind"),
      auStrict(params.title, 200, "Title"), auStrict(params.provider, 120, "Provider"),
      auStrict(params.policyNumber, 80, "Policy number"), auStrict(params.note, 500, "Note"),
      auStrictNum(params.premium, "Premium"),
      auStrictNum(params.coverageLimitMiles, "Coverage limit miles", { integer: true }),
      auStrictNum(params.reminderDays, "Reminder days", { integer: true, max: 365 }),
      auStrictBool(params.autoRenew, "Auto-renew"));
    if (err) return { ok: false, error: "invalid_input", message: err };
    if (params.title != null && !params.title.trim())
      {return { ok: false, error: "invalid_input", message: "Title is required." };}
    let renewalDate = row.renewalDate;
    if (params.renewalDate != null) {
      renewalDate = calendarDateOrNull(params.renewalDate);
      if (!renewalDate) return { ok: false, error: "invalid_input", message: "Renewal date must be a real date as YYYY-MM-DD." };
    }
    if (params.title != null) row.title = params.title.trim();
    if (params.kind != null) row.kind = params.kind;
    if (params.provider != null) row.provider = params.provider.trim();
    if (params.policyNumber != null) row.policyNumber = params.policyNumber.trim();
    if (params.note != null) row.note = params.note.trim();
    if (params.premium != null) row.premium = params.premium;
    if (params.autoRenew != null) row.autoRenew = params.autoRenew;
    if (params.coverageLimitMiles != null) row.coverageLimitMiles = params.coverageLimitMiles;
    if (params.reminderDays != null) row.reminderDays = params.reminderDays;
    row.renewalDate = renewalDate;
    saveAuto();
    return { ok: true, result: { renewal: row } };
  });

  function decorateRenewal(s, userId, r) {
    const now = Date.now();
    const renewMs = new Date(r.renewalDate).getTime();
    const daysRemaining = Number.isFinite(renewMs) ? Math.round((renewMs - now) / 86_400_000) : null;
    const vehicle = listAu(s.vehicles, userId).find(v => v.id === r.vehicleId);
    let milesRemaining = null;
    if (r.coverageLimitMiles !== null && vehicle) milesRemaining = r.coverageLimitMiles - vehicle.odometer;
    let status = 'ok';
    if (daysRemaining !== null && daysRemaining < 0) status = 'expired';
    else if (milesRemaining !== null && milesRemaining < 0) status = 'expired';
    else if (daysRemaining !== null && daysRemaining <= r.reminderDays) status = 'due_soon';
    else if (milesRemaining !== null && milesRemaining <= 1000) status = 'due_soon';
    return { ...r, daysRemaining, milesRemaining, status, vehicleName: vehicle?.name || null };
  }

  registerLensAction("automotive", "renewals-list", (ctx, _a, params = {}) => {
  try {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicleId = params.vehicleId ? String(params.vehicleId) : null;
    let list = listAu(s.renewals, userId);
    if (vehicleId) list = list.filter(r => r.vehicleId === vehicleId);
    if (params.kind) list = list.filter(r => r.kind === String(params.kind));
    const decorated = list.map(r => decorateRenewal(s, userId, r))
      .sort((a, b) => a.renewalDate.localeCompare(b.renewalDate));
    return {
      ok: true,
      result: {
        renewals: decorated,
        expiredCount: decorated.filter(r => r.status === 'expired').length,
        dueSoonCount: decorated.filter(r => r.status === 'due_soon').length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});


  registerLensAction("automotive", "renewals-upcoming", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const withinDays = Math.max(1, Math.min(365, Number(params.withinDays) || 60));
    const decorated = listAu(s.renewals, userId)
      .map(r => decorateRenewal(s, userId, r))
      .filter(r => r.status !== 'ok' || (r.daysRemaining !== null && r.daysRemaining <= withinDays))
      .sort((a, b) => {
        const rank = { expired: 0, due_soon: 1, ok: 2 };
        return rank[a.status] - rank[b.status] || a.renewalDate.localeCompare(b.renewalDate);
      });
    return { ok: true, result: { renewals: decorated, count: decorated.length, withinDays } };
  });


  registerLensAction("automotive", "renewals-delete", (ctx, _a, params = {}) => {
    const s = getAutoExtra(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listAu(s.renewals, aidAu(ctx));
    const i = list.findIndex(r => r.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "renewal not found" };
    list.splice(i, 1);
    saveAuto();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("automotive", "feed", async (ctx, _a, params = {}) => {
    const STATE = globalThis._concordSTATE; if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!STATE.automotiveLens) STATE.automotiveLens = {};
    if (!(STATE.automotiveLens.feedSeen instanceof Set)) STATE.automotiveLens.feedSeen = new Set();
    const seen = STATE.automotiveLens.feedSeen;
    const make = String(params.make || "honda").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim() || "honda";
    const model = String(params.model || "accord").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim() || "accord";
    const year = String(Math.max(1990, Math.min(2027, Math.round(Number(params.year) || 2024))));
    try {
      const r = await fetch(`https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`);
      if (!r.ok) return { ok: false, error: `nhtsa ${r.status}` };
      const data = await r.json();
      const results = (data.results || []).slice(0, 15);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const rc of results) {
        const id = rc.NHTSACampaignNumber;
        if (!id || seen.has(id)) { skipped++; continue; }
        const title = `Recall ${id}: ${String(rc.Component || "").slice(0, 80)}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${rc.Component || "Recall"} - ${make} ${model} ${year}\nCampaign: ${id}\n\nSummary: ${String(rc.Summary || "").slice(0, 600)}\n\nRemedy: ${String(rc.Remedy || "").slice(0, 400)}`,
          tags: ["automotive", "feed", "recall", "nhtsa"],
          source: "nhtsa-recalls-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { campaign: id, make, model, year, component: rc.Component },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); seen.add(id); }
      }
      if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } }
      return { ok: true, result: { ingested, skipped, source: `nhtsa-recalls (${make} ${model} ${year})`, dtuIds } };
    } catch (e) { return { ok: false, error: `nhtsa unreachable: ${e instanceof Error ? e.message : String(e)}` }; }
  });
  // ── The Glovebox (approved look 2026-12-22 17:43 ET) ──────────
  // Own record, not a live link to the car. Odometer derived from the
  // highest reading on record; out-of-order readings flagged, never
  // silently reordered. Economy only from full-tank pairs or logged
  // charge sessions; no charge % or range invented. Sticker only from
  // recorded service; overdue only server-derived. VIN masked on board.
  function gloveMaps(s) {
    if (!s.gloveSettings) s.gloveSettings = new Map();
    if (!s.gloveReceipts) s.gloveReceipts = new Map();
    return s;
  }
  function gloveSettings(s, userId) {
    if (!s.gloveSettings.has(userId)) s.gloveSettings.set(userId, { currency: "" });
    return s.gloveSettings.get(userId);
  }
  function gloveValidDay(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T12:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
  }
  const gloveRound2 = (n) => Math.round(n * 100) / 100;
  function gloveAddMonths(dateStr, months) {
    const d = new Date(`${dateStr}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + months);
    return d.toISOString().slice(0, 10);
  }
  function gloveDaysBetween(fromDay, toDay) {
    return Math.round((Date.parse(`${toDay}T12:00:00Z`) - Date.parse(`${fromDay}T12:00:00Z`)) / 86400000);
  }

  registerLensAction("automotive", "glove-board", (ctx, _a, params = {}) => {
    const s = gloveMaps(getAutoExtra()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    if (params.today !== undefined && params.today !== null && params.today !== "" && !gloveValidDay(params.today))
      {return { ok: false, error: "Give a real today (YYYY-MM-DD) — nothing was changed." };}
    const today = gloveValidDay(params.today) || dayAu();
    const vehicles = listAu(s.vehicles, userId);
    const fuel = listAu(s.fuel, userId);
    const service = listAu(s.service, userId);
    const schedule = listAu(s.schedule, userId);
    const expenses = listAu(s.expenses, userId);
    const trips = listAu(s.trips, userId);
    const documents = listAu(s.documents, userId);
    const renewals = listAu(s.renewals, userId);
    const shops = listAu(s.shops, userId);
    const appointments = listAu(s.appointments, userId);
    const obd = listAu(s.obd, userId);
    const attachments = listAu(s.attachments, userId);
    const vehicleName = new Map(vehicles.map((v) => [v.id, v.name]));
    const isCharge = (f) => String(f.fuelGrade || "").toLowerCase() === "electric";

    // Out-of-order readings: in date order, a reading below the max
    // already seen is flagged. Derived odometer is the max reading.
    const outOfOrderIds = new Set();
    for (const v of vehicles) {
      const readings = [
        ...fuel.filter((f) => f.vehicleId === v.id).map((f) => ({ id: f.id, date: f.date, odometer: f.odometer, createdAt: f.createdAt || "" })),
        ...service.filter((x) => x.vehicleId === v.id).map((x) => ({ id: x.id, date: x.date, odometer: x.odometer, createdAt: x.createdAt || "" })),
      ].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
      let maxSeen = -Infinity;
      for (const r of readings) {
        if (Number.isFinite(r.odometer) && r.odometer < maxSeen) outOfOrderIds.add(r.id);
        if (Number.isFinite(r.odometer)) maxSeen = Math.max(maxSeen, r.odometer);
      }
    }
    const derivedOdometer = (v) => Math.max(
      Number(v.odometer) || 0,
      ...fuel.filter((f) => f.vehicleId === v.id).map((f) => Number(f.odometer) || 0),
      ...service.filter((x) => x.vehicleId === v.id).map((x) => Number(x.odometer) || 0),
    );

    const scheduleViews = schedule.map((item) => {
      const vehicle = vehicles.find((v) => v.id === item.vehicleId);
      const matching = service
        .filter((sv) => sv.vehicleId === item.vehicleId && sv.serviceType.toLowerCase() === item.serviceType.toLowerCase())
        .sort((a, b) => b.odometer - a.odometer);
      const lastOdo = item.lastDoneOdometer ?? matching[0]?.odometer ?? null;
      const lastDate = item.lastDoneDate ?? matching[0]?.date ?? null;
      const odo = vehicle ? derivedOdometer(vehicle) : 0;
      let dueAtOdometer = null, milesRemaining = null, dueDate = null, daysRemaining = null;
      if (item.intervalMiles && lastOdo !== null) {
        dueAtOdometer = lastOdo + item.intervalMiles;
        milesRemaining = dueAtOdometer - odo;
      }
      if (item.intervalMonths && lastDate) {
        dueDate = gloveAddMonths(lastDate, item.intervalMonths);
        daysRemaining = gloveDaysBetween(today, dueDate);
      }
      const overdue = (milesRemaining !== null && milesRemaining < 0) || (daysRemaining !== null && daysRemaining < 0);
      const dueSoon = !overdue && ((milesRemaining !== null && milesRemaining <= 500) || (daysRemaining !== null && daysRemaining <= 14));
      return {
        id: item.id, vehicleId: item.vehicleId, vehicleName: vehicleName.get(item.vehicleId) || null,
        serviceType: item.serviceType, intervalMiles: item.intervalMiles, intervalMonths: item.intervalMonths,
        lastDoneOdometer: lastOdo, lastDoneDate: lastDate,
        dueAtOdometer, milesRemaining, dueDate, daysRemaining,
        status: overdue ? "overdue" : dueSoon ? "due_soon" : "ok",
        basis: lastOdo === null && !lastDate
          ? "No last-done record — due cannot be derived until a service is recorded."
          : `Derived from last done ${lastDate || "date not stated"}${lastOdo !== null ? ` at ${lastOdo}` : ""} + interval, against derived odometer ${odo} and ${today}.`,
      };
    }).sort((a, b) => ({ overdue: 0, due_soon: 1, ok: 2 }[a.status] - { overdue: 0, due_soon: 1, ok: 2 }[b.status]));

    const paperwork = [
      ...documents.map((d) => ({
        id: d.id, source: "document", kind: d.kind, title: d.title, provider: d.provider || "",
        policyMasked: d.policyNumber ? `…${String(d.policyNumber).slice(-4)}` : "",
        vehicleId: d.vehicleId, vehicleName: vehicleName.get(d.vehicleId) || null,
        expiryDate: d.expiryDate || null, fileUrl: d.fileUrl || "", note: d.note || "",
      })),
      ...renewals.map((r) => ({
        id: r.id, source: "renewal", kind: r.kind, title: r.title, provider: r.provider || "",
        policyMasked: r.policyNumber ? `…${String(r.policyNumber).slice(-4)}` : "",
        vehicleId: r.vehicleId, vehicleName: vehicleName.get(r.vehicleId) || null,
        expiryDate: r.renewalDate || null, fileUrl: "", note: r.note || "",
        premium: r.premium ?? null, autoRenew: !!r.autoRenew,
      })),
    ].map((p) => {
      const daysLeft = p.expiryDate ? gloveDaysBetween(today, p.expiryDate) : null;
      return {
        ...p, daysLeft,
        status: daysLeft === null ? "no_expiry" : daysLeft < 0 ? "expired" : daysLeft <= 30 ? "due_soon" : "ok",
      };
    }).sort((a, b) => {
      const rank = { expired: 0, due_soon: 1, ok: 2, no_expiry: 3 };
      return rank[a.status] - rank[b.status] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9);
    });

    const vehicleViews = vehicles.map((v) => {
      const vFuel = fuel.filter((f) => f.vehicleId === v.id);
      const fills = vFuel.filter((f) => !isCharge(f));
      const charges = vFuel.filter(isCharge);
      const fullFills = fills.filter((f) => f.fullTank !== false).slice().sort((a, b) => a.odometer - b.odometer);
      let fuelEconomy = null;
      if (fullFills.length >= 2) {
        let dist = 0, vol = 0, pairs = 0;
        for (let i = 1; i < fullFills.length; i++) {
          const d = fullFills[i].odometer - fullFills[i - 1].odometer;
          if (d > 0 && fullFills[i].volume > 0) { dist += d; vol += fullFills[i].volume; pairs++; }
        }
        if (pairs > 0 && vol > 0) {
          fuelEconomy = {
            value: gloveRound2(dist / vol), unit: `${v.odometerUnit || "mi"}/${v.fuelUnit || "gal"}`,
            basis: `Full-tank pairs only: ${dist} ${v.odometerUnit || "mi"} over ${gloveRound2(vol)} ${v.fuelUnit || "gal"} across ${pairs} pair${pairs === 1 ? "" : "s"}. Partial fills excluded.`,
            partialFillsExcluded: fills.filter((f) => f.fullTank === false).length,
          };
        }
      }
      let chargeEconomy = null;
      const sortedCharges = charges.slice().sort((a, b) => a.odometer - b.odometer);
      if (sortedCharges.length >= 2) {
        let dist = 0, kwh = 0, pairs = 0;
        for (let i = 1; i < sortedCharges.length; i++) {
          const d = sortedCharges[i].odometer - sortedCharges[i - 1].odometer;
          if (d > 0 && sortedCharges[i].volume > 0) { dist += d; kwh += sortedCharges[i].volume; pairs++; }
        }
        if (pairs > 0 && kwh > 0) {
          chargeEconomy = {
            value: gloveRound2(dist / kwh), unit: `${v.odometerUnit || "mi"}/kWh`,
            basis: `Logged charge sessions only: ${dist} ${v.odometerUnit || "mi"} over ${gloveRound2(kwh)} kWh across ${pairs} pair${pairs === 1 ? "" : "s"}. No charge level or range is recorded or estimated.`,
            partialFillsExcluded: 0,
          };
        }
      }
      const vService = service.filter((x) => x.vehicleId === v.id)
        .slice().sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer);
      const latest = vService[0] || null;
      let sticker = null;
      if (latest) {
        const sched = schedule.find((x) => x.vehicleId === v.id
          && x.serviceType.toLowerCase() === latest.serviceType.toLowerCase());
        sticker = {
          serviceType: latest.serviceType, date: latest.date, odometer: latest.odometer,
          shop: latest.shop || "",
          nextDueOdometer: sched?.intervalMiles ? latest.odometer + sched.intervalMiles : null,
          nextDueDate: sched?.intervalMonths ? gloveAddMonths(latest.date, sched.intervalMonths) : null,
          basis: sched
            ? "Printed from the recorded service + its schedule interval."
            : "Printed from the recorded service. No schedule interval on record, so no next-due is printed.",
        };
      }
      const nextService = scheduleViews.find((x) => x.vehicleId === v.id) || null;
      const nearestPaper = paperwork.find((p) => p.vehicleId === v.id && p.expiryDate) || null;
      const year = today.slice(0, 4);
      return {
        id: v.id, number: v.number, name: v.name, make: v.make, model: v.model, year: v.year,
        color: v.color, licensePlate: v.licensePlate,
        vinMasked: v.vin ? `…${String(v.vin).slice(-4)}` : "",
        odometerDerived: derivedOdometer(v), odometerRecorded: v.odometer,
        odometerUnit: v.odometerUnit || "mi", fuelUnit: v.fuelUnit || "gal",
        fuelTotals: {
          entries: fills.length,
          volume: gloveRound2(fills.reduce((a, f) => a + (Number(f.volume) || 0), 0)),
          cost: gloveRound2(fills.reduce((a, f) => a + (Number(f.totalCost) || 0), 0)),
          lastDate: fills.slice().sort((a, b) => b.date.localeCompare(a.date))[0]?.date || null,
        },
        chargeTotals: {
          sessions: charges.length,
          kwh: gloveRound2(charges.reduce((a, f) => a + (Number(f.volume) || 0), 0)),
          cost: gloveRound2(charges.reduce((a, f) => a + (Number(f.totalCost) || 0), 0)),
          lastDate: charges.slice().sort((a, b) => b.date.localeCompare(a.date))[0]?.date || null,
        },
        economy: chargeEconomy && fills.length === 0 ? chargeEconomy : (fuelEconomy || chargeEconomy),
        fuelEconomy, chargeEconomy,
        serviceCount: vService.length,
        lastService: latest ? { serviceType: latest.serviceType, date: latest.date, odometer: latest.odometer } : null,
        sticker, nextService, paperworkNearest: nearestPaper,
        expensesYear: gloveRound2(expenses.filter((e) => e.vehicleId === v.id && String(e.date).startsWith(year))
          .reduce((a, e) => a + (Number(e.amount) || 0), 0)),
      };
    });

    const year = today.slice(0, 4);
    const yearExpenses = expenses.filter((e) => String(e.date).startsWith(year));
    const byCategoryYear = {};
    for (const e of yearExpenses) {
      byCategoryYear[e.category] = gloveRound2((byCategoryYear[e.category] || 0) + (Number(e.amount) || 0));
    }
    const upcoming = appointments.filter((a) => a.date >= today && a.status !== "cancelled" && a.status !== "completed");
    const obdLatest = {};
    for (const o of obd.slice().sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))) {
      if (!obdLatest[o.vehicleId]) obdLatest[o.vehicleId] = {};
      if (!obdLatest[o.vehicleId][o.metric]) {
        obdLatest[o.vehicleId][o.metric] = { value: o.value, unit: o.unit, timestamp: o.timestamp, dongle: o.dongle };
      }
    }

    return { ok: true, result: {
      today,
      settings: gloveSettings(s, userId),
      aggregate: {
        vehicles: vehicles.length,
        fuelEntries: fuel.filter((f) => !isCharge(f)).length,
        chargeSessions: fuel.filter(isCharge).length,
        serviceEntries: service.length,
        overdue: scheduleViews.filter((x) => x.status === "overdue").length,
        dueSoon: scheduleViews.filter((x) => x.status === "due_soon").length,
        paperworkExpired: paperwork.filter((p) => p.status === "expired").length,
        paperworkDueSoon: paperwork.filter((p) => p.status === "due_soon").length,
        appointmentsUpcoming: upcoming.length,
        shops: shops.length,
        outOfOrderReadings: outOfOrderIds.size,
      },
      vehicles: vehicleViews,
      fuel: fuel.slice().sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer).map((f) => ({
        ...f, vehicleName: vehicleName.get(f.vehicleId) || null,
        kind: isCharge(f) ? "charge" : "fill", outOfOrder: outOfOrderIds.has(f.id),
      })),
      service: service.slice().sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer).map((x) => ({
        ...x, vehicleName: vehicleName.get(x.vehicleId) || null, outOfOrder: outOfOrderIds.has(x.id),
      })),
      schedule: scheduleViews,
      paperwork,
      money: {
        year,
        byCategoryYear,
        totalYear: gloveRound2(yearExpenses.reduce((a, e) => a + (Number(e.amount) || 0), 0)),
        totalAll: gloveRound2(expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0)),
        expenses: expenses.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 100).map((e) => ({
          ...e, vehicleName: vehicleName.get(e.vehicleId) || null,
          source: e.autoFromFuel ? "fuel log" : e.autoFromService ? "service log" : "manual",
        })),
      },
      trips: {
        list: trips.slice().sort((a, b) => b.date.localeCompare(a.date)).map((t) => ({
          ...t, vehicleName: vehicleName.get(t.vehicleId) || null,
        })),
        totalMiles: gloveRound2(trips.reduce((a, t) => a + (Number(t.distance) || 0), 0)),
        businessMiles: gloveRound2(trips.filter((t) => t.purpose === "business")
          .reduce((a, t) => a + (Number(t.distance) || 0), 0)),
      },
      shops: shops.slice().sort((a, b) => a.name.localeCompare(b.name)),
      appointments: appointments.slice().sort((a, b) => a.date.localeCompare(b.date)).map((a) => ({
        ...a, vehicleName: vehicleName.get(a.vehicleId) || null,
        shopName: shops.find((sh) => sh.id === a.shopId)?.name || null,
      })),
      obd: { count: obd.length, latestByVehicle: obdLatest },
      attachments: attachments.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map((a) => ({
        ...a, vehicleName: vehicleName.get(a.vehicleId) || null,
      })),
      note: "Your own record — not a live link to the car. Nothing here reads the vehicle; every number comes from a record you logged or a stated expiry/interval.",
    } };
  });

  registerLensAction("automotive", "glove-settings", (ctx, _a, params = {}) => {
    const s = gloveMaps(getAutoExtra()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const curS = auStrict(params.currency, 8, "Currency");
    if (curS.error) return { ok: false, error: curS.error };
    const currency = (curS.value || "").toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      return { ok: false, error: "Currency must be a 3-letter code (e.g. USD) or blank." };
    }
    const settings = gloveSettings(s, userId);
    settings.currency = currency;
    saveAuto();
    return { ok: true, result: { settings, note: currency
      ? `Amounts shown in ${currency}. Older amounts were entered without a currency — check totals before relying on them.`
      : "Amounts shown as plain numbers; no currency or locale assumed." } };
  });

  registerLensAction("automotive", "glove-export", (ctx, _a, _params = {}) => {
    const s = gloveMaps(getAutoExtra()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const vehicles = listAu(s.vehicles, userId);
    const nameOf = (id) => vehicles.find((v) => v.id === id)?.name || null;
    const payload = {
      provenance: "Provenance: Automotive (The Glovebox) export from Concord. Your own records — not a live link to any vehicle. This file carries VINs, plates and policy numbers exactly as you entered them; keep it private.",
      exportedAt: isoAu(),
      settings: gloveSettings(s, userId),
      vehicles,
      fuel: listAu(s.fuel, userId).map((f) => ({ ...f, vehicleName: nameOf(f.vehicleId) })),
      service: listAu(s.service, userId).map((x) => ({ ...x, vehicleName: nameOf(x.vehicleId) })),
      schedule: listAu(s.schedule, userId).map((x) => ({ ...x, vehicleName: nameOf(x.vehicleId) })),
      expenses: listAu(s.expenses, userId).filter((e) => !e.autoFromFuel && !e.autoFromService)
        .map((e) => ({ ...e, vehicleName: nameOf(e.vehicleId) })),
      trips: listAu(s.trips, userId).map((t) => ({ ...t, vehicleName: nameOf(t.vehicleId) })),
      documents: listAu(s.documents, userId).map((d) => ({ ...d, vehicleName: nameOf(d.vehicleId) })),
      renewals: listAu(s.renewals, userId).map((r) => ({ ...r, vehicleName: nameOf(r.vehicleId) })),
      shops: listAu(s.shops, userId),
      appointments: listAu(s.appointments, userId).map((a) => ({ ...a, vehicleName: nameOf(a.vehicleId) })),
    };
    return { ok: true, result: {
      filename: "glovebox.json",
      content: JSON.stringify(payload, null, 2),
      note: "Export carries provenance and your records as entered, VINs and plates included — keep the file private. Fuel/service expense mirrors are rebuilt on import, not duplicated.",
    } };
  });

  registerLensAction("automotive", "glove-import", (ctx, _a, params = {}) => {
    const s = gloveMaps(getAutoExtra()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    if (!params || typeof params !== "object" || Array.isArray(params))
      {return { ok: false, error: "Import needs a Glovebox export object." };}
    const rejected = [];
    const counts = {};
    const KNOWN = ["vehicles", "fuel", "service", "schedule", "expenses", "trips", "documents",
      "renewals", "shops", "appointments", "settings", "provenance", "exportedAt"];
    for (const k of Object.keys(params)) if (!KNOWN.includes(k)) rejected.push(`${k}: unknown bucket, not imported`);
    const bucket = (name) => {
      const v = params[name];
      if (v === undefined) return [];
      if (!Array.isArray(v)) { rejected.push(`${name}: bucket is not a list, not imported`); return null; }
      return v;
    };
    if (params.vehicles !== undefined && !Array.isArray(params.vehicles))
      {rejected.push("vehicles: bucket is not a list, not imported");}
    const vehicleRows = Array.isArray(params.vehicles) ? params.vehicles : [];
    const seq = ensureSeqAu(s, userId);
    const seqX = ensureSeqX(s, userId);
    const byName = new Map(listAu(s.vehicles, userId).map((v) => [v.name.toLowerCase(), v]));
    let vehiclesImported = 0, vehiclesDeduped = 0;
    vehicleRows.forEach((row, i) => {
      if (i >= 200) { rejected.push(`vehicle row ${i + 1}: over the 200-vehicle import cap`); return; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`vehicle row ${i + 1}: not a vehicle record`); return; }
      const err = auFirstErr(auStrict(row.name, 120, "Vehicle name"), auStrict(row.make, 80, "Make"),
        auStrict(row.model, 80, "Model"), auStrict(row.vin, 40, "VIN"),
        auStrict(row.licensePlate, 20, "Plate"), auStrict(row.color, 40, "Colour"),
        auStrictNum(row.year, "Year", { integer: true }), auStrictNum(row.odometer, "Odometer"),
        auEnum(row.odometerUnit, ["mi", "km"], "Odometer unit"), auEnum(row.fuelUnit, ["gal", "L"], "Fuel unit"));
      if (err) { rejected.push(`vehicle row ${i + 1}: ${err}`); return; }
      const name = (row.name || "").trim();
      if (!name) { rejected.push(`vehicle row ${i + 1}: no name`); return; }
      const existing = byName.get(name.toLowerCase());
      const sameIdentity = existing && ((!row.vin && !row.licensePlate)
        || (row.vin && existing.vin === row.vin)
        || (row.licensePlate && existing.licensePlate === row.licensePlate)
        || (!existing.vin && !existing.licensePlate));
      if (sameIdentity) { vehiclesDeduped++; return; }
      const vehicle = {
        id: uidAu("veh"), number: `V-${String(seq.veh).padStart(3, "0")}`, name,
        make: (row.make || "").trim(), model: (row.model || "").trim(),
        year: row.year ?? null, vin: (row.vin || "").trim(), licensePlate: (row.licensePlate || "").trim(),
        odometer: row.odometer ?? 0,
        odometerUnit: row.odometerUnit || "mi", fuelUnit: row.fuelUnit || "gal",
        color: (row.color || "").trim(), createdAt: isoAu(),
      };
      seq.veh++;
      listAu(s.vehicles, userId).push(vehicle);
      byName.set(name.toLowerCase(), vehicle);
      vehiclesImported++;
    });
    const resolveVehicle = (row) => {
      const n = auStrict(row?.vehicleName, 120, "Vehicle name");
      if (n.error || !n.value) return null;
      return byName.get(n.value.toLowerCase()) || null;
    };
    // Generic accounted row importer: every row imported, deduped, or
    // rejected by bucket+row+reason. validate returns {error} or
    // {record} (record without id/number/createdAt added by caller).
    const importBucket = (name, store, validate, dupeFn, numberFn) => {
      const rows = bucket(name);
      counts[name] = { imported: 0, deduped: 0 };
      if (!rows) return;
      rows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) {
          rejected.push(`${name} row ${i + 1}: not a record`); return;
        }
        const out = validate(row);
        if (out.error) { rejected.push(`${name} row ${i + 1}: ${out.error}`); return; }
        if (listAu(s[store], userId).some((x) => dupeFn(x, out.record))) { counts[name].deduped++; return; }
        const rec = { id: uidAu(store.slice(0, 4)), number: numberFn(), ...out.record, createdAt: isoAu() };
        listAu(s[store], userId).push(rec);
        counts[name].imported++;
        if (out.after) out.after(rec);
      });
    };
    const needVehicle = (row) => {
      const v = resolveVehicle(row);
      return v || null;
    };
    importBucket("fuel", "fuel", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auStrictNum(row.volume, "Volume", { min: 0.0001 }),
        auStrictNum(row.totalCost, "Total cost"), auStrictNum(row.odometer, "Odometer"),
        auStrict(row.station, 120, "Station"), auStrict(row.fuelGrade, 40, "Fuel grade"),
        auStrictBool(row.fullTank, "Full tank"));
      if (err) return { error: err };
      const dS = auRecordDay(row.date); if (dS.error) return { error: dS.error };
      if (typeof row.volume !== "number") return { error: "volume required" };
      const record = { vehicleId: v.id, date: dS.value, odometer: row.odometer ?? 0,
        volume: row.volume, totalCost: row.totalCost ?? 0,
        pricePerUnit: Math.round((row.totalCost ?? 0) / row.volume * 1000) / 1000,
        fuelGrade: (row.fuelGrade || "").trim() || "regular", fullTank: row.fullTank !== false,
        station: (row.station || "").trim(), mpg: null };
      return { record, after: (rec) => {
        bumpOdometer(s, userId, v.id, rec.odometer);
        listAu(s.expenses, userId).push({ id: uidAu("exp"), number: `E-${String(seq.exp++).padStart(6, "0")}`,
          vehicleId: v.id, category: "fuel", amount: rec.totalCost, date: rec.date,
          note: `${rec.volume} ${v.fuelUnit} @ ${rec.pricePerUnit}`, odometer: rec.odometer,
          autoFromFuel: rec.id, createdAt: isoAu() });
      } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.date === r.date && x.odometer === r.odometer && x.volume === r.volume,
    () => `F-${String(seq.fuel++).padStart(6, "0")}`);
    importBucket("service", "service", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auStrict(row.serviceType, 120, "Service type"), auStrict(row.shop, 120, "Shop"),
        auStrict(row.notes, 500, "Notes"), auStrictNum(row.cost, "Cost"), auStrictNum(row.odometer, "Odometer"));
      if (err) return { error: err };
      if (!(row.serviceType || "").trim()) return { error: "serviceType required" };
      const dS = auRecordDay(row.date); if (dS.error) return { error: dS.error };
      const record = { vehicleId: v.id, serviceType: row.serviceType.trim(), date: dS.value,
        odometer: row.odometer ?? v.odometer, cost: row.cost ?? 0,
        shop: (row.shop || "").trim(), notes: (row.notes || "").trim() };
      return { record, after: (rec) => {
        bumpOdometer(s, userId, v.id, rec.odometer);
        if (rec.cost > 0) {listAu(s.expenses, userId).push({ id: uidAu("exp"),
          number: `E-${String(seq.exp++).padStart(6, "0")}`, vehicleId: v.id, category: "maintenance",
          amount: rec.cost, date: rec.date, note: rec.serviceType, odometer: rec.odometer,
          autoFromService: rec.id, createdAt: isoAu() });}
      } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.date === r.date && x.serviceType === r.serviceType && x.odometer === r.odometer,
    () => `S-${String(seq.svc++).padStart(5, "0")}`);
    importBucket("schedule", "schedule", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auStrict(row.serviceType, 120, "Service type"),
        auStrictNum(row.intervalMiles, "Interval miles", { min: 1, integer: true }),
        auStrictNum(row.intervalMonths, "Interval months", { min: 1, integer: true }),
        auStrictNum(row.lastDoneOdometer, "Last done odometer"));
      if (err) return { error: err };
      if (!(row.serviceType || "").trim()) return { error: "serviceType required" };
      if (!row.intervalMiles && !row.intervalMonths) return { error: "interval required" };
      let lastDoneDate = null;
      if (row.lastDoneDate != null && row.lastDoneDate !== "") {
        const dS = auRecordDay(row.lastDoneDate, "Last done date");
        if (dS.error) return { error: dS.error };
        lastDoneDate = dS.value;
      }
      return { record: { vehicleId: v.id, serviceType: row.serviceType.trim(),
        intervalMiles: row.intervalMiles ?? null, intervalMonths: row.intervalMonths ?? null,
        lastDoneOdometer: row.lastDoneOdometer ?? null, lastDoneDate } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.serviceType === r.serviceType,
    () => `SCH-${String(seq.sch++).padStart(3, "0")}`);
    importBucket("expenses", "expenses", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auEnum(row.category, EXPENSE_CATEGORIES, "Category"),
        auStrictNum(row.amount, "Amount"), auStrict(row.note, 500, "Note"),
        auStrictNum(row.odometer, "Odometer"));
      if (err) return { error: err };
      if (typeof row.amount !== "number") return { error: "amount required" };
      const dS = auRecordDay(row.date); if (dS.error) return { error: dS.error };
      return { record: { vehicleId: v.id, category: row.category || "other", amount: row.amount,
        date: dS.value, note: (row.note || "").trim(), odometer: row.odometer ?? null } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.date === r.date && x.category === r.category
      && x.amount === r.amount && (x.note || "") === r.note,
    () => `E-${String(seq.exp++).padStart(6, "0")}`);
    importBucket("trips", "trips", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auStrictNum(row.distance, "Distance", { min: 0.0001 }),
        auEnum(row.purpose, ["business", "personal", "commute", "other"], "Purpose"),
        auStrict(row.from, 120, "From"), auStrict(row.to, 120, "To"), auStrict(row.note, 500, "Note"));
      if (err) return { error: err };
      if (typeof row.distance !== "number") return { error: "distance required" };
      const dS = auRecordDay(row.date); if (dS.error) return { error: dS.error };
      return { record: { vehicleId: v.id, date: dS.value, distance: row.distance,
        purpose: row.purpose || "personal", from: (row.from || "").trim(),
        to: (row.to || "").trim(), note: (row.note || "").trim() } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.date === r.date && x.distance === r.distance,
    () => `TR-${String(seq.trip++).padStart(5, "0")}`);
    importBucket("documents", "documents", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auEnum(row.kind, ["insurance", "registration", "inspection", "warranty", "title", "other"], "Document kind"),
        auStrict(row.title, 200, "Title"), auStrict(row.provider, 120, "Provider"),
        auStrict(row.policyNumber, 80, "Policy number"), auSafeRef(row.fileUrl, "File link"),
        auStrict(row.note, 500, "Note"));
      if (err) return { error: err };
      let expiryDate = null;
      if (row.expiryDate != null && String(row.expiryDate).trim() !== "") {
        expiryDate = calendarDateOrNull(row.expiryDate);
        if (!expiryDate) return { error: "expiryDate is not a real date" };
      }
      return { record: { vehicleId: v.id, kind: row.kind || "other",
        title: (row.title || "").trim() || row.kind || "document",
        provider: (row.provider || "").trim(), policyNumber: (row.policyNumber || "").trim(),
        expiryDate, fileUrl: (row.fileUrl || "").trim(), note: (row.note || "").trim() } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.title === r.title && x.expiryDate === r.expiryDate,
    () => `D-${String(seq.doc++).padStart(4, "0")}`);
    importBucket("renewals", "renewals", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auEnum(row.kind, RENEWAL_KINDS, "Renewal kind"),
        auStrict(row.title, 200, "Title"), auStrict(row.provider, 120, "Provider"),
        auStrict(row.policyNumber, 80, "Policy number"), auStrict(row.note, 500, "Note"),
        auStrictNum(row.premium, "Premium"),
        auStrictNum(row.coverageLimitMiles, "Coverage limit miles", { integer: true }),
        auStrictNum(row.reminderDays, "Reminder days", { integer: true, max: 365 }),
        auStrictBool(row.autoRenew, "Auto-renew"));
      if (err) return { error: err };
      const renewalDate = calendarDateOrNull(row.renewalDate);
      if (!renewalDate) return { error: "renewalDate is not a real date" };
      return { record: { vehicleId: v.id, kind: row.kind || "other",
        title: (row.title || "").trim() || "renewal", provider: (row.provider || "").trim(),
        policyNumber: (row.policyNumber || "").trim(), renewalDate, premium: row.premium ?? null,
        coverageLimitMiles: row.coverageLimitMiles ?? null, reminderDays: row.reminderDays ?? 30,
        autoRenew: row.autoRenew === true, note: (row.note || "").trim() } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.title === r.title && x.renewalDate === r.renewalDate,
    () => `RN-${String(seqX.ren++).padStart(4, "0")}`);
    importBucket("shops", "shops", (row) => {
      const err = auFirstErr(auStrict(row.name, 160, "Shop name"), auStrict(row.address, 300, "Address"),
        auStrict(row.phone, 40, "Phone"), auStrict(row.note, 500, "Note"),
        auStrictNum(row.laborRate, "Labor rate"), auStrictNum(row.rating, "Rating", { max: 5 }),
        auStrictNum(row.lat, "Latitude", { min: -90, max: 90 }),
        auStrictNum(row.lon, "Longitude", { min: -180, max: 180 }));
      if (err) return { error: err };
      if (!(row.name || "").trim()) return { error: "name required" };
      let specialties = [];
      if (row.specialties !== undefined && row.specialties !== null) {
        if (!Array.isArray(row.specialties)) return { error: "specialties must be a list" };
        for (const sp of row.specialties) {
          const t = auStrict(sp, 60, "Specialty");
          if (t.error) return { error: t.error };
          if (t.value && !specialties.includes(t.value)) specialties.push(t.value);
        }
      }
      return { record: { name: row.name.trim(), address: (row.address || "").trim(),
        phone: (row.phone || "").trim(), specialties, laborRate: row.laborRate ?? null,
        rating: row.rating ?? null, note: (row.note || "").trim(),
        lat: row.lat ?? null, lon: row.lon ?? null } };
    }, (x, r) => x.name.toLowerCase() === r.name.toLowerCase() && (x.address || "") === r.address,
    () => `SH-${String(seqX.shop++).padStart(4, "0")}`);
    const shopByName = new Map(listAu(s.shops, userId).map((x) => [x.name.toLowerCase(), x]));
    importBucket("appointments", "appointments", (row) => {
      const v = needVehicle(row); if (!v) return { error: "vehicle not in the garage" };
      const err = auFirstErr(auStrict(row.serviceType, 160, "Service type"),
        auStrict(row.notes, 500, "Notes"), auStrict(row.shopName, 160, "Shop name"),
        auEnum(row.status, ["scheduled", "confirmed", "completed", "cancelled"], "Status"),
        auStrictNum(row.estimatedCost, "Estimated cost"));
      if (err) return { error: err };
      const date = auCivilDay(row.date);
      if (!date) return { error: "date is not a real date" };
      const timeS = auValidTime(row.time, { optional: true });
      if (timeS.error) return { error: timeS.error };
      let shop = null;
      if ((row.shopName || "").trim()) {
        shop = shopByName.get(row.shopName.trim().toLowerCase()) || null;
        if (!shop) return { error: `shop "${row.shopName.trim()}" not in the garage` };
      }
      return { record: { vehicleId: v.id, vehicleName: v.name, shopId: shop?.id || "",
        shopName: shop?.name || "", date, time: timeS.value,
        serviceType: (row.serviceType || "").trim() || "Service visit",
        status: row.status || "scheduled", estimatedCost: row.estimatedCost ?? null,
        notes: (row.notes || "").trim() } };
    }, (x, r) => x.vehicleId === r.vehicleId && x.date === r.date && x.time === r.time
      && x.serviceType === r.serviceType && (x.shopName || "") === r.shopName,
    () => `AP-${String(seqX.appt++).padStart(4, "0")}`);
    let settingsNote = "";
    if (params.settings !== undefined) {
      const st = params.settings;
      if (!st || typeof st !== "object" || Array.isArray(st)) rejected.push("settings: not a settings record, not imported");
      else {
        const cur = auStrict(st.currency, 12, "Currency");
        if (cur.error) rejected.push(`settings: ${cur.error}`);
        else if (cur.value) {
          const target = gloveSettings(s, userId);
          target.currency = cur.value;
          settingsNote = " Settings currency imported.";
        }
      }
    }
    saveAuto();
    const fuelImported = counts.fuel?.imported || 0;
    const serviceImported = counts.service?.imported || 0;
    const shopsImported = counts.shops?.imported || 0;
    const appointmentsImported = counts.appointments?.imported || 0;
    const otherImported = ["schedule", "expenses", "trips", "documents", "renewals"]
      .reduce((a, k) => a + (counts[k]?.imported || 0), 0);
    const dedupedTotal = vehiclesDeduped + Object.values(counts).reduce((a, c) => a + c.deduped, 0);
    const bucketNote = Object.entries(counts)
      .map(([k, c]) => `${k} ${c.imported} imported/${c.deduped} deduped`).join(", ");
    return { ok: true, result: {
      vehiclesImported, vehiclesDeduped, fuelImported, serviceImported, otherImported,
      shopsImported, appointmentsImported, counts, rejected,
      note: `Import: ${vehiclesImported} vehicles imported, ${dedupedTotal} deduped; ${bucketNote}; ${rejected.length} rejected${rejected.length ? ` (${rejected.join("; ")})` : ""}.${settingsNote} Expense mirrors rebuilt once from fuel/service, never duplicated.`,
    } };
  });

  registerLensAction("automotive", "glove-calendar", async (ctx, _a, params = {}) => {
    const s = gloveMaps(getAutoExtra()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidAu(ctx);
    const titleS = auStrict(params.title, 200, "Reminder title");
    if (titleS.error) return { ok: false, error: titleS.error };
    const title = titleS.value || "";
    if (!title) return { ok: false, error: "reminder title required" };
    const date = gloveValidDay(params.date);
    if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the reminder." };
    const timeS = auValidTime(params.time);
    if (timeS.error) return { ok: false, error: timeS.error };
    const endParts = timeS.value.split(":").map(Number);
    const endTotal = endParts[0] * 60 + endParts[1] + 30;
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}`;
    const marker = `automotive-glovebox:${title.toLowerCase()}:${date}`;
    if (s.gloveReceipts.has(key)) {
      const existing = s.gloveReceipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) s.gloveReceipts.delete(key);
      }
      if (s.gloveReceipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true,
          note: "Already in Calendar for that title and date — verified alive, no duplicate made." } };
      }
      if (s.gloveReceipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false,
          note: "A Calendar receipt exists for that title and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title,
        start: `${date}T${timeS.value}:00.000Z`,
        end: `${date}T${endTime}:00.000Z`,
        allDay: false,
        description: `Glovebox reminder from your own vehicle records. Concord does not read the car — check the odometer and paperwork yourself. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch (_e) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    s.gloveReceipts.set(key, { eventId: calEventId || null, marker, at: isoAu() });
    saveAuto();
    return { ok: true, result: { confirmed: true, deduped: false,
      note: `Reminder in Calendar for ${date}. Reminder only — the service or renewal is recorded when it happens.` } };
  });

  // Generic export: own vehicles/fuel/service once, VIN/plate/policy
  // masked (full values only in glove-export with its warning);
  // raw state leg excluded.
  registerLensExportProvider("automotive", (ctx) => {
    const s = gloveMaps(getAutoExtra());
    if (!s) return [];
    const userId = aidAu(ctx);
    const rows = [];
    const mask = (v) => v ? `…${String(v).slice(-4)}` : "";
    for (const v of listAu(s.vehicles, userId)) {
      rows.push({ id: v.id, type: "automotive-vehicle", title: v.name,
        content: `${v.name} — ${v.year || ""} ${v.make || ""} ${v.model || ""}, odometer ${v.odometer} ${v.odometerUnit || "mi"}`.trim(),
        data: { name: v.name, make: v.make, model: v.model, year: v.year, odometer: v.odometer,
          odometerUnit: v.odometerUnit, fuelUnit: v.fuelUnit, color: v.color,
          vinMasked: mask(v.vin), plateMasked: mask(v.licensePlate), createdAt: v.createdAt } });
    }
    const nameOf = (id) => listAu(s.vehicles, userId).find((v) => v.id === id)?.name || null;
    for (const f of listAu(s.fuel, userId)) {
      rows.push({ id: f.id, type: "automotive-fuel", title: `${nameOf(f.vehicleId) || "Vehicle"} fuel ${f.date}`,
        content: `${f.date}: ${f.volume} at odometer ${f.odometer}`,
        data: { vehicleName: nameOf(f.vehicleId), date: f.date, odometer: f.odometer, volume: f.volume,
          totalCost: f.totalCost, fuelGrade: f.fuelGrade, fullTank: f.fullTank } });
    }
    for (const x of listAu(s.service, userId)) {
      rows.push({ id: x.id, type: "automotive-service", title: `${nameOf(x.vehicleId) || "Vehicle"} ${x.serviceType}`,
        content: `${x.date}: ${x.serviceType} at odometer ${x.odometer}`,
        data: { vehicleName: nameOf(x.vehicleId), serviceType: x.serviceType, date: x.date,
          odometer: x.odometer, cost: x.cost, shop: x.shop } });
    }
    for (const d of listAu(s.documents, userId)) {
      rows.push({ id: d.id, type: "automotive-document", title: d.title || d.kind,
        content: `${d.kind || "document"}${d.expiryDate ? ` expires ${d.expiryDate}` : ""}`,
        data: { vehicleName: nameOf(d.vehicleId), kind: d.kind, title: d.title, provider: d.provider,
          policyMasked: mask(d.policyNumber), expiryDate: d.expiryDate } });
    }
    return rows;
  }, { excludeStateLeg: true });
}
