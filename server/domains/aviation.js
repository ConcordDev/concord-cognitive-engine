import { guardAnonWrites } from "../lib/lens-authz.js";
import { getForecast } from "../lib/weather-feed-sources.js";
import { needNums, notComputed } from "../lib/lens-inputs.js";

import { flightCategory, parseVisibilitySM, readMetar, reportsNoCeiling, NOT_A_BRIEFING } from "../lib/flight-category.js";
const categoryFromMetar = (raw) => { const m = readMetar(raw); return flightCategory(m.visibilitySM, m.ceilingFt); };
export default function registerAviationActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // ── Kneeboard hardening helpers ──────────────────────────────────
  // Strict input: booleans/objects never coerce to numbers, invalid
  // enums/dates/idents refuse instead of inventing a default, and
  // certificate numbers are never stored or returned.
  const avNum = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "" && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.trim())) {
      const n = Number(v.trim()); return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const avStr = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : null);
  const avIdent = (v, max = 4, min = 2) => {
    const t = typeof v === "string" ? v.trim().toUpperCase() : "";
    return new RegExp(`^[A-Z0-9]{${min},${max}}$`).test(t) ? t : null;
  };
  const avDate = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
    const t = v.trim(); const d = new Date(`${t}T00:00:00Z`);
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== t) return null;
    if (d.getTime() > Date.now() + 36 * 3600000) return null; // future record (tz grace)
    return t;
  };
  // Strict date/time: strings only (numbers/booleans never coerce to an
  // instant), parseable, and a YYYY-MM-DD prefix must be a real calendar
  // date — JS Date rolls 2030-02-30 over to March, which would silently
  // move a departure. Returns the ISO instant or null.
  const avDateTime = (v) => {
    if (typeof v !== "string" || !v.trim()) return null;
    const t = v.trim();
    // ISO shape only: YYYY-MM-DD with an optional [T ]HH:MM[:SS[.fff]]
    // clock and Z / ±HH:MM offset. Anything else ("2460Z", "1800Z",
    // "Jan 15 2030") is not an instant here — JS Date would parse the
    // first two as years 2460/1800 and roll 2030-02-30 into March.
    // A clock with NO timezone is not an instant either: JS Date
    // would read it in the server's local timezone, so the same
    // record would be valid on one server and a teleport on
    // another. Date-only stays a UTC calendar date.
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(t);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    if (m[4] !== undefined && (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59))) return null;
    if (m[4] !== undefined && !m[8]) return null; // clock without timezone: refuse, never server-local
    if (m[8] && m[8] !== "Z") {
      const off = /^[+-](\d{2}):?(\d{2})$/.exec(m[8]);
      if (!off || +off[1] > 14 || +off[2] > 59) return null;
    }
    const dt = new Date(t.replace(" ", "T"));
    return Number.isFinite(dt.getTime()) ? dt.toISOString() : null;
  };
  // Present text that is not a string, or longer than its cap, is
  // invalid (undefined) — never silently nulled or truncated. Absent
  // or blank is null. Returns the trimmed string otherwise.
  const avText = (v, max) => {
    if (v == null || (typeof v === "string" && v.trim() === "")) return null;
    if (typeof v !== "string" || v.trim().length > max) return undefined;
    return v.trim();
  };
  const avAuth = (ctx) => {
    const id = ctx?.actor?.userId || ctx?.userId || null;
    return id && !["anon", "anonymous", "guest"].includes(String(id).toLowerCase()) ? String(id) : null;
  };
  const avRefuse = (message) => ({ ok: false, error: message, message });
  // One caps table: aircraft-add, aircraft-update, the board/import
  // projection and fuel-stops all enforce the SAME per-field maxima,
  // so a record can never be updated out of its own board into
  // absurd downstream math.
  const AIRCRAFT_CAPS = {
    cruiseKts: 2000, fuelBurnGph: 10000, fuelCapacityGal: 100000,
    maxTakeoffWeightLbs: 2000000, emptyWeightLbs: 2000000,
    hobbsHours: 1000000, tachHours: 1000000,
  };
  const CURRENCY_KINDS = ["flight_review", "ipc", "medical_first_class", "medical_second_class", "medical_third_class", "checkride", "training"];
  const MEDICAL_KINDS = ["medical_first_class", "medical_second_class", "medical_third_class"];
  // Present-but-invalid numeric (garbage/boolean/object/out of range).
  const avBadNum = (v, lo, hi) => {
    if (v == null || v === "") return false;
    const n = avNum(v);
    return n === null || n < lo || n > hi;
  };
  const avCoords = (c) => {
    if (!c || typeof c !== "object") return null;
    const lat = avNum(c.lat), lng = avNum(c.lng);
    if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    if (lat === 0 && lng === 0) return null;
    return { lat, lng };
  };
  // A sourced frequency must sit in a real aviation band (HF 2-30,
  // VHF nav/comm 108-137, UHF 225-400 MHz) — "banana" and 999.999
  // are malformed source data, never a tower frequency.
  const avFreqOk = (v) => {
    const n = avNum(v);
    return n !== null && ((n >= 2 && n <= 30) || (n >= 108 && n < 137) || (n >= 225 && n <= 400));
  };
  // Present METAR fields must be the type/range the source claims:
  // garbage visib/temp/wind/altimeter/rawOb is a malformed report,
  // never passed through verbatim or nulled into checked weather.
  const avMetarProblem = (m) => {
    if (!m || typeof m !== "object" || Array.isArray(m) || !avIdent(m.icaoId, 5)) return "report";
    if (m.rawOb != null && (typeof m.rawOb !== "string" || !m.rawOb.trim())) return "rawOb";
    if (m.reportTime != null && typeof m.reportTime !== "string") return "reportTime";
    if (avBadNum(m.temp, -100, 60)) return "temp";
    if (avBadNum(m.dewp, -100, 60)) return "dewp";
    if (m.wdir != null && m.wdir !== "VRB" && avBadNum(m.wdir, 0, 360)) return "wdir";
    if (avBadNum(m.wspd, 0, 300)) return "wspd";
    if (avBadNum(m.wgst, 0, 300)) return "wgst";
    if (avBadNum(m.altim, 850, 1100)) return "altim";
    if (avBadNum(m.elev, -500, 6000)) return "elev";
    if (m.visib != null && m.visib !== "") {
      const v = parseVisibilitySM(m.visib);
      if (v === null || v > 100) return "visib";
    }
    if (m.clouds != null && (!Array.isArray(m.clouds) || m.clouds.some((c) => !c || typeof c !== "object" || Array.isArray(c)
      || (c.cover != null && typeof c.cover !== "string") || avBadNum(c.base, 0, 60000)))) return "clouds";
    return null;
  };
  // A sourced timestamp must be a real instant: an ISO date/time
  // string, or epoch seconds in a sane range (TAF validity arrives
  // as epoch seconds). "banana" and 42 are malformed source data,
  // never a report time returned verbatim as sourced.
  const avTimestamp = (v) => {
    if (typeof v === "number" && Number.isInteger(v) && v >= 946684800 && v <= 4102444800) {
      return { value: v, ms: v * 1000 };
    }
    if (typeof v === "string" && /^\d{10}$/.test(v.trim())) {
      const n = Number(v.trim());
      if (n >= 946684800 && n <= 4102444800) return { value: v.trim(), ms: n * 1000 };
      return null;
    }
    const iso = avDateTime(v);
    return iso ? { value: iso, ms: new Date(iso).getTime() } : null;
  };
  // A METAR's observation time, as epoch seconds. Refused when unreadable
  // or more than ten minutes ahead of this clock.
  const avObsTime = (v) => {
    const t = avTimestamp(typeof v === "string" ? v.trim() : v);
    if (!t || t.ms > Date.now() + 10 * 60000) return null;
    return Math.round(t.ms / 1000);
  };
  const avTimestampBad = (v, futureGraceMs = null) => {
    if (v == null || v === "") return false;
    const t = avTimestamp(v);
    if (!t) return true;
    return futureGraceMs !== null && t.ms > Date.now() + futureGraceMs;
  };
  const avLooseDateOk = (v) => {
    if (typeof v !== "string" || !v.trim()) return false;
    if (avDateTime(v)) return true;
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
    if (!m) return false;
    const d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2]));
    return d.getUTCFullYear() === +m[3] && d.getUTCMonth() === +m[1] - 1 && d.getUTCDate() === +m[2];
  };
  // Frequency use must be a known use, and the value must sit in the
  // band for that use: an empty/unknown use silently dropped reads
  // as checked absence, and a tower on the nav band (108.0) or at
  // 400 MHz is malformed source data, never a sourced frequency.
  // Approach/departure are VHF comm (118-136.975, UHF paired),
  // never the 108-117.95 nav band — that band is nav uses only.
  // Tower/ground/clearance/center/approach keep military UHF
  // below 400. Guard frequencies (121.5 VHF / 243.0 UHF emergency)
  // are monitored, never a tower/approach/CTAF assignment, so they
  // are never sourced as a use. A value must also sit ON a channel
  // in its band: VHF comm and UHF channels are on a 25 kHz grid,
  // VHF nav on a 50 kHz grid — 121.501 / 112.501 / 257.801 cannot
  // be tuned or assigned, so they are malformed source data, never
  // a sourced frequency. HF is exempt: aero HF frequencies are
  // assigned values, not a channel grid (8.9 stays sourced).
  const avFreqUseSlot = (raw) => {
    if (typeof raw !== "string" || !raw.trim()) return null;
    const u = ` ${raw.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()} `;
    const has = (...toks) => toks.some((t) => u.includes(` ${t} `));
    if (has("ATIS") || u.includes(" D ATIS ")) return "atis";
    if (has("AWOS", "ASOS") || / AWOS \d/.test(u) || / ASOS \d/.test(u)) return "awos";
    if (has("CTAF")) return "ctaf";
    if (has("UNICOM")) return "unicom";
    if (has("CLEARANCE", "CLNC", "DELIVERY", "CD")) return "clearance";
    if (has("APPROACH", "APP", "DEPARTURE", "DEP")) return "approach";
    if (has("TOWER", "TWR", "LCL", "LOCAL")) return "tower";
    if (has("GROUND", "GND")) return "ground";
    if (has("CENTER", "ARTCC", "CTR")) return "center";
    if (has("FSS", "RCO") || u.includes(" FLIGHT SERVICE ")) return "fss";
    if (has("VOR", "VORTAC", "NDB", "ILS", "LOC", "DME", "TACAN", "NAV")) return "nav";
    if (has("HF", "ARINC")) return "hf";
    return null;
  };
  const avFreqBandOk = (slot, v) => {
    const n = avNum(v);
    if (n === null || !slot) return false;
    const comm = n >= 118 && n <= 136.975;
    const uhf = n >= 225 && n < 400;
    if (n === 121.5 || n === 243) return false;
    // On-channel: whole kHz on the band's grid (25 kHz comm/UHF,
    // 50 kHz nav). The tolerance only absorbs binary float dust.
    const khz = n * 1000;
    const onGrid = (stepKhz) => Math.abs(khz - Math.round(khz)) < 1e-6 && Math.round(khz) % stepKhz === 0;
    if (["tower", "ground", "clearance", "center", "approach"].includes(slot)) return (comm || uhf) && onGrid(25);
    if (["atis", "awos", "ctaf", "unicom", "fss"].includes(slot)) return comm && onGrid(25);
    if (slot === "nav") return n >= 108 && n <= 117.95 && onGrid(50);
    if (slot === "hf") return n >= 2 && n <= 30;
    return false;
  };
  const avMetarInvalidFields = (m) => {
    const fields = [];
    if (m.rawOb != null && (typeof m.rawOb !== "string" || !m.rawOb.trim())) fields.push("rawOb");
    if (avTimestampBad(m.reportTime, 3600000)) fields.push("reportTime");
    if (avBadNum(m.temp, -100, 60)) fields.push("temp");
    if (avBadNum(m.dewp, -100, 60)) fields.push("dewp");
    if (m.wdir != null && m.wdir !== "VRB" && avBadNum(m.wdir, 0, 360)) fields.push("wdir");
    if (avBadNum(m.wspd, 0, 300)) fields.push("wspd");
    if (avBadNum(m.wgst, 0, 300)) fields.push("wgst");
    if (avBadNum(m.altim, 850, 1100)) fields.push("altim");
    if (avBadNum(m.elev, -500, 6000)) fields.push("elev");
    if (m.visib != null && m.visib !== "" && (parseVisibilitySM(m.visib) === null || parseVisibilitySM(m.visib) > 100)) fields.push("visib");
    // Cross-field relations: a dewpoint above the temperature or a
    // gust below the sustained speed (or a gust in calm air, or a
    // 000 direction with wind blowing) is impossible weather —
    // named and nulled, never returned sourced.
    const tempN = avNum(m.temp), dewpN = avNum(m.dewp);
    if (tempN !== null && dewpN !== null && !fields.includes("temp") && !fields.includes("dewp") && dewpN > tempN + 1) fields.push("dewp");
    const wspdN = avNum(m.wspd), wgstN = avNum(m.wgst);
    if (wspdN !== null && wgstN !== null && !fields.includes("wspd") && !fields.includes("wgst") && (wgstN < wspdN || (wspdN === 0 && wgstN > 0))) fields.push("wgst");
    if (m.wdir !== "VRB" && avNum(m.wdir) === 0 && wspdN !== null && wspdN > 0 && !fields.includes("wdir")) fields.push("wdir");
    return fields;
  };
  const avTafInvalidFields = (t) => {
    const fields = [];
    if (avTimestampBad(t.issueTime, 3600000)) fields.push("issueTime");
    if (avTimestampBad(t.validTimeFrom)) fields.push("validTimeFrom");
    if (avTimestampBad(t.validTimeTo)) fields.push("validTimeTo");
    const from = avTimestamp(t.validTimeFrom), to = avTimestamp(t.validTimeTo), issue = avTimestamp(t.issueTime);
    if (from && to && to.ms <= from.ms && !fields.includes("validTimeTo")) fields.push("validTimeTo");
    if (issue && to && issue.ms > to.ms && !fields.includes("issueTime")) fields.push("issueTime");
    return fields;
  };
  // A single track leg faster than any recorded ground speed can
  // explain is a teleport, not distance flown. The distance floor
  // is 50 nm: short operator-entered legs (sparse points typed in
  // after a flight, genuinely short) stay allowed, but a 485 nm
  // leg in zero/60 seconds is the same teleport as a >500 nm one
  // and refuses — staying under an old 500 nm floor is no evasion.
  // Import timestamps are claimed flight times, so the same test
  // invalidates there.
  const avTrackJump = (prev, pt) => {
    const distNm = kbGcNm(prev, pt);
    const dtSec = (new Date(avDateTime(pt.timestamp)).getTime() - new Date(avDateTime(prev.timestamp)).getTime()) / 1000;
    if (!Number.isFinite(dtSec) || dtSec < 0) return { distNm, dtSec, impliedKts: null, problem: true };
    const impliedKts = distNm / (Math.max(dtSec, 1) / 3600);
    return { distNm, dtSec, impliedKts, problem: distNm > 50 && impliedKts > 2000 };
  };
  // Cumulative teleport: chained short hops in seconds are the
  // same teleport class as one long leg. Any window of the track
  // covering >50 nm at >2000 kt implied (path distance over the
  // window, not displacement) is a teleport, however the hops are
  // chopped. Short operator-entered legs under the window distance
  // stay allowed, as before.
  const avTrackTeleport = (points) => {
    if (!Array.isArray(points) || points.length < 2) return null;
    const k = 2000 / 3600; // nm per second at 2000 kt
    const prefix = [0];
    const tSec = points.map((pt) => new Date(avDateTime(pt.timestamp)).getTime() / 1000);
    if (tSec.some((t) => !Number.isFinite(t))) return { distNm: 0, dtSec: 0, impliedKts: null };
    for (let i = 1; i < points.length; i++) {
      if (tSec[i] < tSec[i - 1]) return { distNm: kbGcNm(points[i - 1], points[i]), dtSec: tSec[i] - tSec[i - 1], impliedKts: null };
      prefix.push(prefix[i - 1] + kbGcNm(points[i - 1], points[i]));
    }
    let jAdd = 0, minV = Infinity, minIdx = 0;
    for (let i = 1; i < points.length; i++) {
      while (jAdd < i && prefix[jAdd] < prefix[i] - 50) {
        const v = prefix[jAdd] - k * tSec[jAdd];
        if (v < minV) { minV = v; minIdx = jAdd; }
        jAdd++;
      }
      if (minV !== Infinity && prefix[i] - k * tSec[i] > minV) {
        const distNm = prefix[i] - prefix[minIdx];
        const dtSec = tSec[i] - tSec[minIdx];
        return { distNm, dtSec, impliedKts: distNm / (Math.max(dtSec, 1) / 3600) };
      }
    }
    return null;
  };
  const avStripSecrets = (rec) => {
    if (!rec || typeof rec !== "object") return rec;
    const { certificateNumber, cfiCertNumber, pilotName, ...rest } = rec;
    return rest;
  };
  // ── Weight & Balance shape normalizer ────────────────────────────
  //
  // The W&B editor (components/aviation/aviation-editors.tsx WeightBalanceEditor) persists a
  // FLAT artifact.data shape — emptyWeight/emptyArm + per-station
  // <name>Weight/<name>Arm pairs (fuel/pilot/copilot/paxRow1/paxRow2/cargo/
  // baggage) + maxGross/fwdCGLimit/aftCGLimit + a STRING `aircraft` (type
  // label). The calculate-wb / validate-wb handlers were written to read a
  // STRUCTURED shape — `aircraft: { emptyWeight, emptyArm, maxGrossWeight,
  // cgEnvelope:{fwd,aft} }` + `loading: [{station,weight,arm}]`. The two
  // never met, so the W&B Calculate button returned gross 0 / cg 0 for every
  // input (a DEAD safety-critical calculator). This helper accepts BOTH:
  // structured shape passes through; flat shape is folded into the same
  // canonical { aircraft, loading } the math runs on. Non-finite numerics
  // are dropped (treated as 0 weight / 0 arm) so a poisoned field never
  // produces NaN/Infinity gross weight or CG.
  const WB_STATIONS = [
    ["fuel", "Fuel"], ["pilot", "Pilot"], ["copilot", "Copilot / Front PAX"],
    ["paxRow1", "PAX Row 1"], ["paxRow2", "PAX Row 2"],
    ["cargo", "Cargo"], ["baggage", "Baggage"],
  ];
  function _fin(v, d = 0) { const n = avNum(v); return n === null ? d : n; }
  function normalizeWBInput(artifact, params) {
    const d = (artifact && artifact.data) || {};
    const p = params || {};
    const rawAircraft = d.aircraft ?? p.aircraft;
    const rawLoading = d.loading ?? p.loading;
    // A present-but-non-array load is refused by name, never dropped
    // whole into a verdict over ignored weight (string/object/number
    // loading, in either shape). Same for a malformed aircraft or
    // envelope object.
    let loadingProblem = null;
    if (rawLoading != null && !Array.isArray(rawLoading)) {
      loadingProblem = "loading must be a list of stations ({station, weight, arm}) — a non-list load was given, so nothing was computed over an ignored load.";
    } else if (rawAircraft != null && typeof rawAircraft !== "string" && (typeof rawAircraft !== "object" || Array.isArray(rawAircraft))) {
      loadingProblem = "aircraft must be a type label or an object with emptyWeight/emptyArm — nothing was computed over a malformed aircraft.";
    }
    // Structured shape: aircraft is an object OR an explicit loading array exists.
    const structured =
      (rawAircraft && typeof rawAircraft === "object" && !Array.isArray(rawAircraft)) ||
      Array.isArray(rawLoading);
    if (structured) {
      const acObj = (rawAircraft && typeof rawAircraft === "object") ? rawAircraft : {};
      if (!loadingProblem && acObj.cgEnvelope != null && (typeof acObj.cgEnvelope !== "object" || Array.isArray(acObj.cgEnvelope))) {
        loadingProblem = "cgEnvelope must be an object {fwd, aft} — nothing was computed over a malformed envelope.";
      }
      if (!loadingProblem) {
        for (const k of ["emptyWeight", "emptyArm", "maxGrossWeight"]) {
          if (acObj[k] != null && acObj[k] !== "" && avNum(acObj[k]) === null) {
            loadingProblem = `aircraft.${k} is not a number — nothing was computed over an ignored aircraft figure.`;
            break;
          }
        }
        if (!loadingProblem && acObj.cgEnvelope && typeof acObj.cgEnvelope === "object") {
          for (const k of ["fwd", "aft"]) {
            const v = acObj.cgEnvelope[k];
            if (v != null && v !== "" && avNum(v) === null) {
              loadingProblem = `cgEnvelope.${k} is not a number — nothing was computed over an ignored CG limit.`;
              break;
            }
          }
        }
        if (!loadingProblem && acObj.tailNumber != null && (typeof acObj.tailNumber !== "string" || acObj.tailNumber.trim().length > 20)) {
          loadingProblem = "aircraft.tailNumber must be text of at most 20 characters.";
        }
      }
      if (!loadingProblem && Array.isArray(rawLoading)) {
        for (const l of rawLoading) {
          if (l && typeof l === "object" && l.station != null && (typeof l.station !== "string" || l.station.trim().length > 80)) {
            loadingProblem = "each loading station name must be text of at most 80 characters — nothing was computed over an altered station.";
            break;
          }
          // A present-but-garbage arm refuses even at zero weight:
          // the recorded station is not the station supplied.
          if (l && typeof l === "object" && l.arm != null && l.arm !== "" && avNum(l.arm) === null) {
            loadingProblem = "each loading station arm must be a number when recorded — nothing was computed over an ignored arm.";
            break;
          }
          if (l && typeof l === "object" && l.weight != null && l.weight !== "" && avNum(l.weight) === null) {
            loadingProblem = "each loading station weight must be a number when recorded — nothing was computed over an ignored weight.";
            break;
          }
        }
      }
      return {
        aircraft: {
          tailNumber: acObj.tailNumber ?? d.tailNumber ?? p.tailNumber ?? null,
          emptyWeight: avNum(acObj.emptyWeight),
          emptyArm: avNum(acObj.emptyArm),
          maxGrossWeight: avNum(acObj.maxGrossWeight),
          cgEnvelope: acObj.cgEnvelope && typeof acObj.cgEnvelope === "object"
            ? { fwd: avNum(acObj.cgEnvelope.fwd), aft: avNum(acObj.cgEnvelope.aft) }
            : null,
        },
        loading: Array.isArray(rawLoading)
          ? rawLoading.slice(0, 50).map((l) => ({
              station: avStr(l?.station, 80) || "Station",
              weight: avNum(l?.weight), arm: avNum(l?.arm),
            }))
          : [],
        // Over-cap loading is refused by name (wbInputProblem), never
        // sliced into a verdict over dropped weight.
        loadingOverCap: Array.isArray(rawLoading) && rawLoading.length > 50 ? rawLoading.length : 0,
        loadingProblem,
      };
    }
    // Flat editor shape — fold each <name>Weight/<name>Arm pair into a station.
    const src = Object.keys(d).length ? d : p;
    const loading = [];
    for (const [key, label] of WB_STATIONS) {
      const wRaw = src[`${key}Weight`], armRaw = src[`${key}Arm`];
      if (wRaw == null && armRaw == null) continue;
      const w = wRaw == null ? 0 : avNum(wRaw);
      const arm = armRaw == null ? null : avNum(armRaw);
      if (w !== 0 || arm !== 0) loading.push({ station: label, weight: w, arm });
    }
    if (!loadingProblem) {
      for (const [key] of WB_STATIONS) {
        for (const suffix of ["Weight", "Arm"]) {
          const v = src[`${key}${suffix}`];
          if (v != null && v !== "" && avNum(v) === null) {
            loadingProblem = `${key}${suffix} is not a number — nothing was computed over an ignored station figure.`;
            break;
          }
        }
        if (loadingProblem) break;
      }
    }
    if (!loadingProblem) {
      for (const k of ["emptyWeight", "emptyArm", "maxGross", "maxGrossWeight", "fwdCGLimit", "fwdCG", "aftCGLimit", "aftCG"]) {
        if (src[k] != null && src[k] !== "" && avNum(src[k]) === null) {
          loadingProblem = `${k} is not a number — nothing was computed over an ignored weight-and-balance figure.`;
          break;
        }
      }
    }
    const maxGross = src.maxGross ?? src.maxGrossWeight;
    const fwd = src.fwdCGLimit ?? src.fwdCG;
    const aft = src.aftCGLimit ?? src.aftCG;
    const hasEnvelope = fwd != null || aft != null;
    return {
      aircraft: {
        tailNumber: avStr(src.tailNumber, 20),
        emptyWeight: avNum(src.emptyWeight),
        emptyArm: avNum(src.emptyArm),
        maxGrossWeight: avNum(maxGross),
        cgEnvelope: hasEnvelope ? { fwd: avNum(fwd), aft: avNum(aft) } : null,
      },
      loading,
      loadingProblem,
    };
  }

  registerLensAction("aviation", "currencyCheck", (ctx, artifact, _params) => {
    if (artifact.data?.certifications != null && !Array.isArray(artifact.data.certifications)) return { ok: false, error: "certifications must be a list — currency was not checked over an ignored list" };
    if (artifact.data?.medicalExpiry != null && artifact.data.medicalExpiry !== "" && !avDateTime(artifact.data.medicalExpiry)) return { ok: false, error: "medicalExpiry must be a real date — currency was not checked over an impossible expiry" };
    const certifications = Array.isArray(artifact.data?.certifications) ? artifact.data.certifications : [];
    const medicalExpiry = artifact.data?.medicalExpiry ? new Date(avDateTime(artifact.data.medicalExpiry)) : null;
    const now = new Date();
    const checks = [];
    if (medicalExpiry) {
      checks.push({ type: 'Medical Certificate', expiry: artifact.data.medicalExpiry, current: medicalExpiry > now, daysRemaining: Math.ceil((medicalExpiry - now) / (1000 * 60 * 60 * 24)) });
    }
    certifications.forEach(cert => {
      const expiry = cert?.expiry && avDateTime(cert.expiry) ? new Date(avDateTime(cert.expiry)) : null;
      const expiryValid = expiry && Number.isFinite(expiry.getTime());
      checks.push({ type: avStr(cert?.name, 120) || "Certificate", expiry: expiryValid ? cert.expiry : null, current: expiryValid ? expiry > now : null, daysRemaining: expiryValid ? Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)) : null });
    });
    const landingsRaw = avNum(artifact.data?.recentLandings);
    const landingsLast90 = landingsRaw !== null && landingsRaw >= 0 && landingsRaw <= 1000 ? Math.floor(landingsRaw) : null;
    checks.push({ type: 'Passenger Currency (3 landings/90 days)', current: landingsLast90 === null ? null : landingsLast90 >= 3, value: landingsLast90 });
    const allCurrent = checks.length > 0 && checks.every(c => c.current === true) ? true : checks.some(c => c.current === false) ? false : null;
    return { ok: true, result: { crewMember: artifact.title, checks, allCurrent, expiringSoon: checks.filter(c => c.daysRemaining !== null && c.daysRemaining <= 30 && c.daysRemaining > 0) } };
  });

  registerLensAction("aviation", "maintenanceDue", (ctx, artifact, _params) => {
    if (artifact.data?.adCompliance != null && !Array.isArray(artifact.data.adCompliance)) return { ok: false, error: "adCompliance must be a list — maintenance was not checked over an ignored list" };
    if (artifact.data?.lastAnnual != null && artifact.data.lastAnnual !== "" && !avDateTime(artifact.data.lastAnnual)) return { ok: false, error: "lastAnnual must be a real date — maintenance was not checked over an impossible annual date" };
    if (avBadNum(artifact.data?.totalTime, 0, 1000000)) return { ok: false, error: "totalTime must be a non-negative number — maintenance was not checked over an ignored meter reading" };
    if (avBadNum(artifact.data?.oilChangeInterval, 0.0001, 100000) || avBadNum(artifact.data?.hoursSinceOilChange, 0, 1000000)) {
      return { ok: false, error: "oil interval/hours must be numbers (interval positive) — maintenance was not checked over ignored oil figures" };
    }
    if (artifact.data?.registration != null && avText(artifact.data.registration, 20) === undefined) return { ok: false, error: "registration must be text of at most 20 characters" };
    const totalTime = avNum(artifact.data?.totalTime);
    const lastAnnual = artifact.data?.lastAnnual ? new Date(avDateTime(artifact.data.lastAnnual)) : null;
    if (lastAnnual && lastAnnual.getTime() > Date.now() + 36 * 3600000) return { ok: false, error: "lastAnnual is in the future — maintenance was not checked over an impossible annual date" };
    const now = new Date();
    const items = [];
    if (lastAnnual) {
      const daysSinceAnnual = Math.ceil((now - lastAnnual) / (1000 * 60 * 60 * 24));
      items.push({ type: 'Annual Inspection', lastCompleted: artifact.data.lastAnnual, daysSince: daysSinceAnnual, overdue: daysSinceAnnual > 365, dueIn: Math.max(0, 365 - daysSinceAnnual) });
    }
    const oilChangeInterval = avNum(artifact.data?.oilChangeInterval);
    const hoursSinceOil = avNum(artifact.data?.hoursSinceOilChange);
    if (oilChangeInterval !== null && oilChangeInterval > 0 && hoursSinceOil !== null && hoursSinceOil >= 0) {
      items.push({ type: 'Oil Change', hoursSinceLast: hoursSinceOil, interval: oilChangeInterval, overdue: hoursSinceOil >= oilChangeInterval, hoursRemaining: Math.max(0, oilChangeInterval - hoursSinceOil) });
    } else {
      items.push({ type: 'Oil Change', hoursSinceLast: hoursSinceOil, interval: oilChangeInterval, overdue: null, hoursRemaining: null, note: "Oil interval/hours not recorded — due state not computed." });
    }
    const adCompliance = Array.isArray(artifact.data?.adCompliance) ? artifact.data.adCompliance : [];
    // A garbage AD entry is never filtered into a zero-overdue read:
    // every entry must name its AD number and status, or the whole
    // check refuses over the unreadable entry.
    for (const ad of adCompliance) {
      if (!ad || typeof ad !== 'object' || Array.isArray(ad)
        || !avText(ad.number, 40) || !avText(ad.status, 40)
        || avText(ad.description, 500) === undefined) {
        return { ok: false, error: "each AD entry needs a number and status — maintenance was not checked over an unreadable AD entry" };
      }
    }
    adCompliance.filter(ad => ad.status !== 'complied').forEach(ad => {
      items.push({ type: `AD: ${avText(ad.number, 40)}`, description: avText(ad.description, 500), status: avText(ad.status, 40), overdue: true });
    });
    return { ok: true, result: { aircraft: artifact.title, registration: artifact.data?.registration, totalTime, items, overdueCount: items.filter(i => i.overdue).length } };
  });

  registerLensAction("aviation", "hobbsLog", (ctx, artifact, _params) => {
    if (artifact.data?.flights != null && !Array.isArray(artifact.data.flights)) return { ok: false, error: "flights must be a list — hours were not totalled over an ignored list" };
    const flights = Array.isArray(artifact.data?.flights) ? artifact.data.flights : [];
    let totalTime = 0, picTime = 0, nightTime = 0, instrumentTime = 0, crossCountry = 0, excluded = 0;
    const hrs = (v) => { const n = avNum(v); return n !== null && n >= 0 && n <= 100 ? n : null; };
    flights.forEach(f => {
      // A flight is totalled whole or excluded and named: category
      // time past the Hobbs time, garbage category figures, and
      // non-boolean PIC/cross-country flags ("false"/"no" strings
      // are truthy) never total as recorded.
      const h = f && typeof f === "object" ? hrs(f.hobbsTime) : null;
      const night = f?.nightTime == null ? 0 : hrs(f.nightTime);
      const instr = f?.instrumentTime == null ? 0 : hrs(f.instrumentTime);
      if (h === null || night === null || instr === null || night > h || instr > h
        || (f.isPIC != null && typeof f.isPIC !== "boolean")
        || (f.crossCountry != null && typeof f.crossCountry !== "boolean")) { excluded++; return; }
      totalTime += h;
      if (f.isPIC === true) picTime += h;
      nightTime += night;
      instrumentTime += instr;
      if (f.crossCountry === true) crossCountry += h;
    });
    return {
      ok: true,
      result: {
        pilot: artifact.title,
        totalTime: Math.round(totalTime * 10) / 10,
        picTime: Math.round(picTime * 10) / 10,
        nightTime: Math.round(nightTime * 10) / 10,
        instrumentTime: Math.round(instrumentTime * 10) / 10,
        crossCountry: Math.round(crossCountry * 10) / 10,
        totalFlights: flights.length - excluded,
        excludedInvalidFlights: excluded,
      },
    };
  });

  registerLensAction("aviation", "dutyTimeCheck", (ctx, artifact, _params) => {
  try {
    if ((artifact.data?.shifts != null && !Array.isArray(artifact.data.shifts)) || (artifact.data?.flights != null && !Array.isArray(artifact.data.flights))) {
      return { ok: false, error: "shifts/flights must be lists — duty was not checked over an ignored list" };
    }
    const shifts = artifact.data?.shifts || [];
    const flights = artifact.data?.flights || [];
    const now = new Date();
    const msPerHour = 3600000;
    const msPerDay = 86400000;

    // Combine shifts and flights into duty periods. Coerce hours through
    // Number() with a finite guard — a poisoned string like "NaN" is truthy
    // and would slip past `||`, NaN-ing every downstream reduction.
    const finiteHours = (...vals) => {
      for (const v of vals) {
        if (v == null) continue;
        const n = avNum(v);
        if (n !== null && n >= 0 && n <= 1000) return n;
        return null;
      }
      return 0;
    };
    // Every supplied period is accounted: a period with no start, a
    // garbage/non-object entry, an end before its start, no duration
    // at all, or a declared duration that contradicts its start/end
    // span is excluded AND named (compliant reads unknown), never
    // dropped into a compliant verdict or counted as negative hours.
    const dutyPeriods = [];
    let excludedInvalidPeriods = 0;
    for (const s of [...shifts, ...flights]) {
      if (!s || typeof s !== "object" || Array.isArray(s)) { excludedInvalidPeriods++; continue; }
      const startIso = avDateTime(s.startTime ?? s.date);
      const declared = finiteHours(s.dutyHours, s.hobbsTime, s.hours);
      const hasDeclared = s.dutyHours != null || s.hobbsTime != null || s.hours != null;
      if (!startIso || declared === null) { excludedInvalidPeriods++; continue; }
      const start = new Date(startIso);
      if (start.getTime() > now.getTime() + 36 * msPerHour) { excludedInvalidPeriods++; continue; }
      if (s.endTime != null && s.endTime !== "") {
        const endIso = avDateTime(s.endTime);
        if (!endIso) { excludedInvalidPeriods++; continue; }
        const end = new Date(endIso);
        const spanHours = (end - start) / msPerHour;
        if (spanHours < 0 || spanHours > 1000) { excludedInvalidPeriods++; continue; }
        if (hasDeclared && Math.abs(spanHours - declared) > 0.11) { excludedInvalidPeriods++; continue; }
        dutyPeriods.push({ start, end, hours: spanHours });
      } else if (hasDeclared) {
        dutyPeriods.push({ start, end: new Date(start.getTime() + declared * msPerHour), hours: declared });
      } else {
        excludedInvalidPeriods++;
      }
    }

    // Current duty period (most recent)
    const sorted = dutyPeriods.slice().sort((a, b) => b.start - a.start);
    const currentDuty = sorted.length > 0 ? sorted[0] : null;
    const currentDutyHours = currentDuty ? Math.round(currentDuty.hours * 10) / 10 : 0;

    // 7-day window
    const sevenDaysAgo = new Date(now.getTime() - 7 * msPerDay);
    const last7 = dutyPeriods.filter(d => d.start >= sevenDaysAgo);
    const hours7days = Math.round(last7.reduce((s, d) => s + d.hours, 0) * 10) / 10;

    // 28-day window
    const twentyEightDaysAgo = new Date(now.getTime() - 28 * msPerDay);
    const last28 = dutyPeriods.filter(d => d.start >= twentyEightDaysAgo);
    const hours28days = Math.round(last28.reduce((s, d) => s + d.hours, 0) * 10) / 10;

    // FAR 117 limits
    const limits = {
      flightDuty: { limit: 10, actual: currentDutyHours, exceeded: currentDutyHours > 10 },
      sevenDay: { limit: 60, actual: hours7days, exceeded: hours7days > 60 },
      twentyEightDay: { limit: 190, actual: hours28days, exceeded: hours28days > 190 },
    };
    const anyExceeded = Object.values(limits).some(l => l.exceeded);

    return {
      ok: true,
      result: {
        crewMember: artifact.title,
        checkedAt: now.toISOString(),
        limits,
        compliant: excludedInvalidPeriods > 0 ? null : !anyExceeded,
        excludedInvalidPeriods,
        totalDutyPeriods: dutyPeriods.length,
        remainingFlightDuty: Math.max(0, Math.round((10 - currentDutyHours) * 10) / 10),
        remaining7day: Math.max(0, Math.round((60 - hours7days) * 10) / 10),
        remaining28day: Math.max(0, Math.round((190 - hours28days) * 10) / 10),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "flightSummary", (ctx, artifact, _params) => {
    if (artifact.data?.flights != null && !Array.isArray(artifact.data.flights)) return { ok: false, error: "flights must be a list — the summary was not computed over an ignored list" };
    let flights = artifact.data?.flights || [];
    if (!Array.isArray(flights) || flights.length === 0) {
      // FIX-aviation-007: the Dashboard's Flight Summary quick action
      // targets a single flight record, whose data holds that flight's
      // own hobbs/fuel fields — not a logbook's flights array — so the
      // summary came back "no data" and the result panel rendered
      // nothing at all. A flight record summarizes as a one-flight
      // summary of itself.
      const d = artifact.data || {};
      const hobbsEnd = avNum(d.hobbsEnd), hobbsStart = avNum(d.hobbsStart);
      const hobbsDelta = hobbsEnd !== null && hobbsStart !== null ? hobbsEnd - hobbsStart : 0;
      const hoursRaw = avNum(d.hobbsTime ?? d.duration ?? d.hours);
      const hours = hobbsDelta > 0 ? hobbsDelta : (hoursRaw !== null && hoursRaw > 0 ? hoursRaw : 0);
      // Present-but-garbage fuel/legs/meter figures poison the
      // one-flight summary whole — never summarised as 0 fuel / 1 leg.
      const fuelPresent = (d.fuelBurn ?? d.fuelUsed ?? d.fuelConsumed) != null;
      const legsPresent = d.legs != null;
      const meterPoisoned = (d.hobbsStart != null && hobbsStart === null) || (d.hobbsEnd != null && hobbsEnd === null)
        || (hobbsStart !== null && hobbsEnd !== null && hobbsEnd < hobbsStart);
      const fuelRaw = avNum(d.fuelBurn ?? d.fuelUsed ?? d.fuelConsumed);
      const fuel = fuelRaw !== null && fuelRaw >= 0 ? fuelRaw : 0;
      flights = (hours > 0 || fuel > 0 || d.date || d.hobbsStart != null || d.hobbsEnd != null)
        ? [{ hobbsTime: hours, fuelUsed: fuelPresent && (fuelRaw === null || fuelRaw < 0) ? "invalid" : fuel, legs: legsPresent ? d.legs : 1, _meterPoisoned: meterPoisoned }]
        : [];
    }
    if (flights.length === 0) {
      // The full field set, so the panel's summary grid can render the
      // zero state and its message instead of an empty panel.
      return { ok: true, result: { totalFlights: 0, totalLegs: 0, excludedInvalidFlights: 0, totalHours: 0, averageDuration: 0, longestFlight: 0, shortestFlight: 0, totalFuelConsumed: 0, avgFuelPerHour: 0, message: "No flight data available." } };
    }
    let totalHours = 0, totalFuel = 0, totalLegs = 0, excludedFlights = 0;
    const durations = [];
    flights.forEach(f => {
      // Whole-flight validity: garbage/negative fuel or legs exclude
      // the flight and are named — legs are never invented from a
      // garbage value or counted from an excluded flight.
      const hours = f && typeof f === "object" ? avNum(f.hobbsTime ?? f.duration ?? f.hours) : null;
      const fuelPresent = f && (f.fuelUsed ?? f.fuelConsumed) != null;
      const fuel = fuelPresent ? avNum(f.fuelUsed ?? f.fuelConsumed) : 0;
      const legsRaw = f?.legs == null ? 1 : avNum(f.legs);
      if (hours === null || hours < 0 || hours > 100 || f._meterPoisoned
        || fuel === null || fuel < 0 || fuel > 100000
        || legsRaw === null || !Number.isInteger(legsRaw) || legsRaw < 1 || legsRaw > 100) { excludedFlights++; return; }
      totalHours += hours;
      durations.push(hours);
      totalFuel += fuel;
      totalLegs += legsRaw;
    });
    if (durations.length === 0) {
      return { ok: true, result: { totalFlights: 0, totalLegs: 0, totalHours: 0, averageDuration: 0, longestFlight: 0, shortestFlight: 0, totalFuelConsumed: 0, avgFuelPerHour: 0, excludedInvalidFlights: excludedFlights, message: "No valid flight data available." } };
    }
    const avgDuration = durations.length > 0 ? Math.round((totalHours / durations.length) * 10) / 10 : 0;
    const longestFlight = Math.max(...durations);
    const shortestFlight = Math.min(...durations);

    return {
      ok: true,
      result: {
        pilot: artifact.title,
        totalFlights: durations.length,
        excludedInvalidFlights: excludedFlights,
        totalLegs,
        totalHours: Math.round(totalHours * 10) / 10,
        averageDuration: avgDuration,
        longestFlight: Math.round(longestFlight * 10) / 10,
        shortestFlight: Math.round(shortestFlight * 10) / 10,
        totalFuelConsumed: Math.round(totalFuel * 10) / 10,
        avgFuelPerHour: totalHours > 0 ? Math.round((totalFuel / totalHours) * 10) / 10 : 0,
      },
    };
  });

  registerLensAction("aviation", "maintenanceAlert", (ctx, artifact, _params) => {
  try {
    if (artifact.data?.maintenanceItems != null && !Array.isArray(artifact.data.maintenanceItems)) return { ok: false, error: "maintenanceItems must be a list — alerts were not checked over an ignored list" };
    const items = artifact.data?.maintenanceItems || [];
    if (items.some(item => !item || typeof item !== "object" || Array.isArray(item)
      || (item.dueDate != null && item.dueDate !== "" && !avDateTime(item.dueDate))
      || avBadNum(item.dueAtHours, 0, 1000000) || avBadNum(item.dueAtCycles, 0, 10000000)
      || avText(item.name ?? item.description, 200) === undefined
      || (item.priority != null && !["critical", "high", "normal", "low"].includes(item.priority)))) {
      return { ok: false, error: "maintenance items need real due dates and numeric limits — alerts were not checked over an impossible item" };
    }
    // A poisoned meter reading refuses whole: sanitising "abc"/true
    // to 0 read an item due at 100 hours as all-clear over an
    // ignored meter. A missing meter is unknown, never 0.
    const hoursRaw = artifact.data?.totalTime ?? artifact.data?.currentHours;
    const cyclesRaw = artifact.data?.totalCycles ?? artifact.data?.currentCycles;
    if (avBadNum(hoursRaw, 0, 1000000) || avBadNum(cyclesRaw, 0, 10000000)) {
      return { ok: false, error: "totalTime/totalCycles must be non-negative numbers — alerts were not checked over an ignored meter reading" };
    }
    const now = new Date();
    const currentHours = hoursRaw == null || hoursRaw === "" ? null : avNum(hoursRaw);
    const currentCycles = cyclesRaw == null || cyclesRaw === "" ? null : avNum(cyclesRaw);
    const alerts = [];
    let unknownItems = 0;

    for (const item of items) {
      const reasons = [];
      let unknown = false;
      const dueHours = item.dueAtHours == null ? null : avNum(item.dueAtHours);
      const dueCycles = item.dueAtCycles == null ? null : avNum(item.dueAtCycles);

      // Check hours-based limit
      if (dueHours !== null) {
        if (currentHours === null) unknown = true;
        else if (currentHours >= dueHours) reasons.push(`hours exceeded: ${currentHours}/${dueHours}`);
      }
      // Check cycles-based limit
      if (dueCycles !== null) {
        if (currentCycles === null) unknown = true;
        else if (currentCycles >= dueCycles) reasons.push(`cycles exceeded: ${currentCycles}/${dueCycles}`);
      }
      if (unknown && reasons.length === 0) unknownItems++;
      // Check date-based limit
      if (item.dueDate) {
        const due = new Date(avDateTime(item.dueDate));
        if (due <= now) {
          const daysOverdue = Math.ceil((now - due) / 86400000);
          reasons.push(`date overdue by ${daysOverdue} days`);
        }
      }

      if (reasons.length > 0) {
        alerts.push({
          name: item.name || item.description,
          category: item.category || "general",
          reasons,
          dueAtHours: item.dueAtHours == null ? null : avNum(item.dueAtHours),
          dueAtCycles: item.dueAtCycles == null ? null : avNum(item.dueAtCycles),
          dueDate: item.dueDate || null,
          priority: item.priority || "normal",
          overdue: true,
        });
      }
    }

    alerts.sort((a, b) => {
      const priorityOrder = { critical: 0, high: 1, normal: 2, low: 3 };
      // Use ?? not || — `critical` maps to 0, which `||` would wrongly treat
      // as missing and demote to 2, so critical alerts never sorted to the top.
      return (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2);
    });

    return {
      ok: true,
      result: {
        aircraft: artifact.title,
        registration: artifact.data?.registration,
        currentHours,
        currentCycles,
        checkedAt: now.toISOString(),
        totalItems: items.length,
        overdueCount: alerts.length,
        unknownItems,
        alerts,
        // All-clear only when every item was actually checked: a
        // missing meter makes the verdict unknown, never clear.
        allClear: alerts.length > 0 ? false : unknownItems > 0 ? null : true,
        note: unknownItems > 0 ? `${unknownItems} item(s) could not be checked — the meter reading they are due against is not recorded.` : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "weatherCheck", (ctx, artifact, _params) => {
  try {
    // Accept BOTH the structured `wind: { direction, speed, gust }` shape and
    // the flat editor shape (windDirection / windSpeed / windGust) the
    // Weather editor (renderWeatherEditor) actually persists — otherwise the
    // METAR-format wind string read 000/00KT for every observation.
    const d = artifact.data || {};
    if (d.wind != null && (typeof d.wind !== "object" || Array.isArray(d.wind))) return { ok: false, error: "wind must be an object {direction, speed, gust} — weather was not read over an ignored wind" };
    const wind = (d.wind && typeof d.wind === "object")
      ? d.wind
      : { direction: d.windDirection, speed: d.windSpeed, gust: d.windGust };
    const visibility = d.visibility != null ? d.visibility : null;
    const ceiling = d.ceiling != null ? d.ceiling : null;
    const conditions = d.conditions || d.weather || d.wxConditions || "not reported";
    const temperature = d.temperature;
    const dewpoint = d.dewpoint;
    const altimeter = d.altimeter;

    // The typed numbers win; a pasted METAR fills whichever one is missing.
    // Anything still missing or unreadable stays unknown, never "good".
    // Present-but-invalid typed figures are named invalid and read
    // unknown — a boolean ceiling never coerces through Number()
    // to a 1 ft LIFR ceiling. A recorded 0 is real (0 ft / 0 SM).
    const invalidInputs = [];
    const rawMetarText = typeof (d.rawMetar ?? d.metar) === "string" ? (d.rawMetar ?? d.metar) : null;
    if ((d.rawMetar ?? d.metar) != null && rawMetarText === null) invalidInputs.push("rawMetar");
    const metar = readMetar(rawMetarText);
    const typedVis = visibility != null && visibility !== "" ? parseVisibilitySM(visibility) : null;
    if (visibility != null && visibility !== "" && (typedVis === null || typedVis > 100)) invalidInputs.push("visibility");
    const visSM = (typedVis !== null && typedVis <= 100 ? typedVis : null) ?? metar.visibilitySM;
    const ceilingText = typeof ceiling === "string" ? ceiling.trim() : null;
    const typedCeiling = ceiling == null || ceiling === "" ? null : avNum(ceiling);
    const ceilingIsSkyText = ceilingText !== null && reportsNoCeiling(ceilingText);
    if (ceiling != null && ceiling !== "" && !ceilingIsSkyText && (typedCeiling === null || typedCeiling < 0 || typedCeiling > 60000)) invalidInputs.push("ceiling");
    const ceil = typedCeiling !== null && typedCeiling >= 0 && typedCeiling <= 60000 ? typedCeiling
      : metar.ceilingFt ?? (reportsNoCeiling(`${typeof d.cloudLayers === "string" ? d.cloudLayers : ""} ${ceilingText ?? ""}`) ? Infinity : null);
    const category = flightCategory(visSM, ceil);

    // Every present-but-invalid field is named, never read as not
    // reported: garbage/impossible wind, temperature, dewpoint and
    // altimeter join ceiling/visibility in invalidInputs.
    const structuredWind = d.wind && typeof d.wind === "object";
    const windNames = structuredWind
      ? { direction: "windDirection", speed: "windSpeed", gust: "windGust" }
      : { direction: "windDirection", speed: "windSpeed", gust: "windGust" };
    if (avBadNum(wind.direction, 0, 360)) invalidInputs.push(windNames.direction);
    if (avBadNum(wind.speed, 0, 300)) invalidInputs.push(windNames.speed);
    if (avBadNum(wind.gust, 0, 300)) invalidInputs.push(windNames.gust);
    if ((wind.direction == null) !== (wind.speed == null) && (wind.direction != null || wind.speed != null)) {
      invalidInputs.push(wind.direction == null ? windNames.direction : windNames.speed);
    }
    if (avBadNum(temperature, -100, 60)) invalidInputs.push("temperature");
    if (avBadNum(dewpoint, -100, 60)) invalidInputs.push("dewpoint");
    if (avNum(temperature) !== null && avNum(dewpoint) !== null && avNum(dewpoint) > avNum(temperature) + 1) invalidInputs.push("dewpoint");
    if (avBadNum(altimeter, 25, 33)) invalidInputs.push("altimeter");
    if ((d.conditions ?? d.weather ?? d.wxConditions) != null && typeof (d.conditions ?? d.weather ?? d.wxConditions) !== "string") invalidInputs.push("conditions");
    if (d.cloudLayers != null && typeof d.cloudLayers !== "string") invalidInputs.push("cloudLayers");
    if (avTimestampBad(d.observedAt ?? d.observationTime, 3600000)) invalidInputs.push("observedAt");
    if ((d.station ?? d.stationId) != null && typeof (d.station ?? d.stationId) !== "string") invalidInputs.push("station");

    // Format wind string (METAR-like)
    const windDirN = avNum(wind.direction), windSpdN = avNum(wind.speed), windGustN = avNum(wind.gust);
    if (windGustN !== null && windSpdN !== null && (windGustN < windSpdN || (windSpdN === 0 && windGustN > 0)) && !invalidInputs.includes("windGust")) invalidInputs.push("windGust");
    if (windDirN === 0 && windSpdN !== null && windSpdN > 0 && !invalidInputs.includes("windDirection")) invalidInputs.push("windDirection");
    const windValid = windDirN !== null && windSpdN !== null && windDirN >= 0 && windDirN <= 360 && windSpdN >= 0 && windSpdN <= 300;
    const windString = windValid
      ? `${String(Math.round(windDirN)).padStart(3, "0")}${String(Math.round(windSpdN)).padStart(2, "0")}${windGustN !== null && windGustN > windSpdN ? `G${String(Math.round(windGustN)).padStart(2, "0")}` : ""}KT`
      : "not reported";

    // Format visibility
    const visString = visSM != null ? `${typeof visibility === "string" && parseVisibilitySM(visibility) != null ? visibility.replace(/\s*SM$/i, "") : Math.round(visSM * 100) / 100}SM` : "not reported";

    // Format ceiling
    const ceilString = ceil == null ? "not reported"
      : ceil === Infinity ? "CLR"
        : `${String(Math.round(ceil / 100)).padStart(3, "0")} (${ceil} ft AGL)`;

    return {
      ok: true,
      result: {
        station: artifact.title || (typeof (d.station ?? d.stationId) === "string" ? (d.station ?? d.stationId) : null),
        observedAt: invalidInputs.includes("observedAt") ? null : (avTimestamp(d.observedAt ?? d.observationTime)?.value ?? null),
        wind: windString,
        windComponents: { direction: windValid ? windDirN : null, speed: windValid ? windSpdN : null, gust: windGustN !== null && windGustN >= 0 && windGustN <= 300 && !invalidInputs.includes("windGust") ? windGustN : null },
        visibility: visString,
        visibilityValue: visSM,
        ceiling: ceilString,
        // null: none reported, or not known. `flightCategory` says which.
        ceilingValue: ceil === Infinity ? null : ceil,
        conditions: typeof conditions === "string" ? conditions : "not reported",
        temperature: invalidInputs.includes("temperature") ? null : avNum(temperature),
        dewpoint: invalidInputs.includes("dewpoint") ? null : avNum(dewpoint),
        altimeter: invalidInputs.includes("altimeter") ? null : avNum(altimeter),
        flightCategory: category,
        invalidInputs,
        notice: category === "UNK"
          ? `Category unknown: ${[visSM == null && "visibility", ceil == null && "ceiling"].filter(Boolean).join(" and ")} not reported. ${NOT_A_BRIEFING}`
          : NOT_A_BRIEFING,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "slipUtilization", (ctx, artifact, _params) => {
    if (artifact.data?.slips != null && !Array.isArray(artifact.data.slips)) return { ok: false, error: "slips must be a list — utilization was not computed over an ignored list" };
    const slips = Array.isArray(artifact.data?.slips) ? artifact.data.slips : [];
    // A slip is counted whole or excluded and named: a non-object
    // entry, a "false" assignedVessel string, an unknown status, or
    // a garbage rate never reads as vacant/occupied/$0 revenue.
    const valid = slips.filter(s => s && typeof s === "object" && !Array.isArray(s)
      && (s.assignedVessel == null || (typeof s.assignedVessel === "string" && s.assignedVessel.trim() !== "" && s.assignedVessel.trim().toLowerCase() !== "false"))
      && (s.status == null || ["occupied", "vacant", "available", "reserved", "maintenance"].includes(s.status))
      && !avBadNum(s.rate, 0, 1000000));
    const excludedInvalidSlips = slips.length - valid.length;
    if (valid.length === 0) return { ok: true, result: { utilization: slips.length ? null : 0, occupied: 0, vacant: 0, total: 0, excludedInvalidSlips, monthlyRevenue: slips.length ? null : 0 } };
    const occupied = valid.filter(s => (typeof s.assignedVessel === "string" && s.assignedVessel.trim()) || s.status === 'occupied').length;
    const vacant = valid.length - occupied;
    const utilization = Math.round((occupied / valid.length) * 100);
    const revenueKnown = valid.every(s => !((typeof s.assignedVessel === "string" && s.assignedVessel.trim()) || s.status === 'occupied') || s.rate != null);
    const revenue = revenueKnown
      ? valid.filter(s => (typeof s.assignedVessel === "string" && s.assignedVessel.trim()) || s.status === 'occupied')
        .reduce((sum, s) => sum + (avNum(s.rate) ?? 0), 0)
      : null;
    return { ok: true, result: { marina: artifact.title, utilization, occupied, vacant, total: valid.length, excludedInvalidSlips, monthlyRevenue: revenue } };
  });

  // Names of W&B inputs carrying a negative weight (the aircraft's empty
  // weight plus any loading station), for the spoken refusal both W&B
  // macros share.
  function wbNegativeNames(ac, loading) {
    const names = [];
    if (ac?.emptyWeight != null && ac.emptyWeight < 0) names.push("empty weight");
    for (const l of Array.isArray(loading) ? loading : []) {
      if (l.weight != null && l.weight < 0) names.push(l.station || "a station");
    }
    return names;
  }
  function wbInputProblem(ac, loading, loadingOverCap = 0, loadingProblem = null) {
    if (loadingProblem) return loadingProblem;
    if (loadingOverCap > 50) return `Weight & balance accepts at most 50 loading stations — ${loadingOverCap} were given, so nothing was computed over a truncated load. Combine stations and retry.`;
    const neg = wbNegativeNames(ac, loading);
    if (neg.length) return `Weights can't be negative: ${neg.join(", ")}.`;
    if (ac.emptyWeight != null && ac.emptyWeight > 200000) return "Empty weight is outside a plausible range.";
    if (ac.emptyArm != null && (ac.emptyArm < 0 || ac.emptyArm > 1000)) return "Empty arm must be between 0 and 1000 in.";
    for (const l of loading) {
      if (l.weight === null) return `Station ${l.station}: weight is not a number.`;
      if (l.weight > 0 && l.arm === null) return `Station ${l.station}: arm is required when weight is recorded.`;
      if (l.arm != null && (l.arm < 0 || l.arm > 1000)) return `Station ${l.station}: arm must be between 0 and 1000 in.`;
      if (l.weight > 200000) return `Station ${l.station}: weight is outside a plausible range.`;
    }
    if (ac.maxGrossWeight != null && ac.maxGrossWeight <= 0) return "Max gross weight must be positive.";
    if (ac.cgEnvelope) {
      const { fwd, aft } = ac.cgEnvelope;
      if (fwd != null && aft != null && fwd >= aft) return "CG envelope is inverted — forward limit must be less than aft limit.";
      if ((fwd != null && (fwd < 0 || fwd > 1000)) || (aft != null && (aft < 0 || aft > 1000))) return "CG limits must be between 0 and 1000 in.";
    }
    return null;
  }

  /**
   * calculate-wb (Weight & Balance)
   * Reads aircraft empty W/Arm + loading stations (pilot, copilot, fuel,
   * baggage, etc.) and returns gross weight + CG. Pre-this-macro the
   * "W&B Calculate" UI button was a dead click — the alias resolved
   * to "calculate-wb" but no handler was registered for that name.
   *
   * artifact.data.aircraft: { tailNumber, emptyWeight, emptyArm,
   *                           maxGrossWeight, cgEnvelope: {fwd, aft} }
   * artifact.data.loading: [{ station, weight, arm }]
   */
  registerLensAction("aviation", "calculate-wb", (ctx, artifact, params) => {
  try {
    const { aircraft: ac, loading, loadingOverCap, loadingProblem } = normalizeWBInput(artifact, params);
    // FIX-aviation-011 (server half): a negative weight is an impossible
    // input, not a loading choice — refuse it in words rather than
    // computing a plausible-looking answer over it.
    const wbProblem = wbInputProblem(ac, loading, loadingOverCap, loadingProblem);
    if (wbProblem) return { ok: false, error: "invalid_wb_input", message: wbProblem };

    // CLAMP-AND-COMPUTE: inputs are already _fin'd by normalizeWBInput, but a
    // large-but-finite input (e.g. 1e308) can overflow a product/sum to Infinity.
    // Clamp every COMPUTED numeric output with _fin so no NaN/Infinity ever leaks.
    const emptyWeight = _fin(ac.emptyWeight);
    const emptyArm = _fin(ac.emptyArm);
    const emptyMoment = _fin(emptyWeight * emptyArm);

    const stations = loading.map((l, i) => {
      const w = _fin(l.weight);
      const arm = _fin(l.arm);
      return {
        idx: i + 1,
        station: l.station || `Station ${i + 1}`,
        weight: _fin(Math.round(w * 10) / 10),
        arm: _fin(Math.round(arm * 100) / 100),
        moment: _fin(Math.round(w * arm * 10) / 10),
      };
    });

    const totalLoadWeight = _fin(stations.reduce((s, st) => s + st.weight, 0));
    const totalLoadMoment = _fin(stations.reduce((s, st) => s + st.moment, 0));
    const grossWeight = _fin(Math.round((emptyWeight + totalLoadWeight) * 10) / 10);
    const totalMoment = _fin(Math.round((emptyMoment + totalLoadMoment) * 10) / 10);
    const cg = grossWeight > 0 ? _fin(Math.round((totalMoment / grossWeight) * 100) / 100) : null;

    const result = {
      generatedAt: new Date().toISOString(),
      aircraft: { tailNumber: ac.tailNumber, emptyWeight, emptyArm, emptyMoment: _fin(Math.round(emptyMoment * 10) / 10) },
      stations,
      totals: { loadWeight: _fin(Math.round(totalLoadWeight * 10) / 10), loadMoment: _fin(Math.round(totalLoadMoment * 10) / 10) },
      grossWeight,
      totalMoment,
      cg,
      maxGrossWeight: (ac.maxGrossWeight != null && Number.isFinite(Number(ac.maxGrossWeight))) ? _fin(ac.maxGrossWeight) : null,
      cgEnvelope: ac.cgEnvelope || null,
      summary: cg === null ? "No weight recorded — CG is not computed." : `Gross ${grossWeight} lb @ CG ${cg} in. Total moment ${totalMoment} lb-in.`,
    };
    if (artifact.data) artifact.data.lastWB = result;
    return { ok: true, result };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * validate-wb
   * Verify W&B is within the aircraft's envelope. Runs the same math
   * as calculate-wb and then checks gross weight against maxGrossWeight
   * + CG against the fwd/aft envelope. Returns severity (ok/warning/
   * critical) with specific failure reasons. Pre-this-macro the
   * "Validate W&B" feature in lens-features.js had no handler.
   */
  registerLensAction("aviation", "validate-wb", (ctx, artifact, params) => {
  try {
    const { aircraft: ac, loading, loadingOverCap, loadingProblem } = normalizeWBInput(artifact, params);
    // FIX-aviation-011 (server half): never return a "within limits"
    // verdict over negative weights — refuse them in words instead.
    const wbProblem = wbInputProblem(ac, loading, loadingOverCap, loadingProblem);
    if (wbProblem) return { ok: false, error: "invalid_wb_input", message: wbProblem };
    const emptyWeight = Number(ac.emptyWeight) || 0;
    const emptyArm = Number(ac.emptyArm) || 0;
    const totalLoadWeight = loading.reduce((s, l) => s + (Number(l.weight) || 0), 0);
    const totalLoadMoment = loading.reduce((s, l) => s + ((Number(l.weight) || 0) * (Number(l.arm) || 0)), 0);
    const grossWeight = emptyWeight + totalLoadWeight;
    const totalMoment = emptyWeight * emptyArm + totalLoadMoment;
    const cg = grossWeight > 0 ? totalMoment / grossWeight : 0;

    const maxGross = ac.maxGrossWeight ?? null;
    const cgFwd = ac.cgEnvelope?.fwd ?? null;
    const cgAft = ac.cgEnvelope?.aft ?? null;

    const issues = [];
    if (maxGross != null && grossWeight > maxGross) {
      issues.push({
        severity: 'critical', kind: 'over-gross',
        message: `Gross weight ${grossWeight.toFixed(1)} lb exceeds max ${maxGross.toFixed(1)} lb by ${(grossWeight - maxGross).toFixed(1)} lb. DO NOT FLY.`,
      });
    }
    if (cgFwd != null && cg < cgFwd) {
      issues.push({
        severity: 'critical', kind: 'cg-forward',
        message: `CG ${cg.toFixed(2)} in is forward of envelope (${cgFwd.toFixed(2)} in). Move weight aft.`,
      });
    }
    if (cgAft != null && cg > cgAft) {
      issues.push({
        severity: 'critical', kind: 'cg-aft',
        message: `CG ${cg.toFixed(2)} in is aft of envelope (${cgAft.toFixed(2)} in). Move weight forward.`,
      });
    }
    if (maxGross != null && grossWeight > maxGross * 0.95 && grossWeight <= maxGross) {
      issues.push({
        severity: 'warning', kind: 'near-max-gross',
        message: `Gross weight ${grossWeight.toFixed(1)} lb is within 5% of max ${maxGross.toFixed(1)} lb. Performance margin reduced.`,
      });
    }

    // Missing limits can never read as a pass: without a recorded max
    // gross and CG envelope there is nothing to check against.
    const missingLimits = [
      ...(maxGross == null ? ['max gross weight'] : []),
      ...(cgFwd == null || cgAft == null ? ['CG envelope (forward/aft limits)'] : []),
      ...(emptyWeight > 0 ? [] : ['empty weight']),
      ...(ac.emptyArm != null ? [] : ['empty arm']),
    ];
    if (missingLimits.length > 0) {
      issues.push({
        severity: 'warning', kind: 'limits-not-recorded',
        message: `Cannot check limits — not recorded: ${missingLimits.join(', ')}. Enter the aircraft's POH limits; no within-limits verdict is possible without them.`,
      });
    }
    const canCheck = missingLimits.length === 0;
    const result = {
      validatedAt: new Date().toISOString(),
      aircraft: ac.tailNumber || '(unknown)',
      grossWeight: Math.round(grossWeight * 10) / 10,
      cg: Math.round(cg * 100) / 100,
      canCheck,
      missingLimits,
      withinEnvelope: canCheck ? issues.filter(i => i.severity === 'critical').length === 0 : null,
      issues,
      overallSeverity: issues.some(i => i.severity === 'critical') ? 'critical' : issues.length > 0 ? 'warning' : 'ok',
      message: !canCheck
        ? issues.map(i => i.message).join(' ')
        : issues.length === 0
          ? 'Within limits — checked against this aircraft\'s recorded limits. Gross weight and CG within envelope.'
          : issues.map(i => i.message).join(' '),
    };
    if (artifact.data) artifact.data.lastWBValidation = result;
    return { ok: true, result };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── 2026 parity — ForeFlight/Garmin Pilot/Jeppesen FliteDeck Pro ──
  //
  // Adds real weather/airport/perf/flight-plan substrate alongside the
  // existing artifact-based macros. All free-data sources: aviationweather.gov
  // (no-key REST), OurAirports CC0 seed (bundled), POH perf tables (seed
  // included), Open-Meteo for general winds.

  function getAviationState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.aviationLens) {
      STATE.aviationLens = {
        plans: new Map(),  // userId -> Map<planId, plan>
        logs:  new Map(),  // userId -> Array<logEntry>
      };
    }
    return STATE.aviationLens;
  }
  function saveAviationState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function avActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function nextAvId(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function nowIsoAv() { return new Date().toISOString(); }

  // ── Airport lookup (live: aviationapi.com — free, no key, FAA-backed) ──
  //
  // aviationapi.com proxies the FAA NASR + airport facility directory + chart
  // supplement data. Covers all ~20,000 US public-use airports.
  // GET https://api.aviationapi.com/v1/airports?apt=KSFO
  // Returns { KSFO: [{...}] } with runways + frequencies + fuel + remarks.
  //
  // For international airports (non-FAA), we fall back to the OurAirports CC0
  // dataset proxied via a small public mirror.


  // ── OurAirports fallback (FIX-aviation-005) ──────────────────────────
  // The header above this action has always promised an OurAirports CC0
  // fallback for when aviationapi.com cannot serve a lookup; it was
  // never built, so a network-level failure of the one free API (the
  // walker's KJFK 'fetch failed', reproduced independently at fix time)
  // failed the whole lookup. The fallback below is that promise kept:
  // the CC0 airports.csv, fetched once, indexed by ident / gps_code /
  // iata_code, cached for the process lifetime (a failed load cools down
  // for 10 minutes instead of re-pulling 12 MB per lookup). It only ever
  // REPLACES an error when it actually finds the airport — when it
  // misses or cannot load, the primary's original error stands verbatim.
  const OUR_AIRPORTS_CSV_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
  let _oaIndex = null; // Map<string, airport> once loaded
  let _oaLoading = null; // in-flight load promise
  let _oaFailedAt = 0; // last failed load (ms epoch)
  function splitCsvLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false; }
        else cur += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }
  async function loadOurAirportsIndex() {
    if (_oaIndex) return _oaIndex;
    if (_oaLoading) return _oaLoading;
    if (Date.now() - _oaFailedAt < 10 * 60 * 1000) return null;
    _oaLoading = (async () => {
      try {
        const r = await globalThis.fetch(OUR_AIRPORTS_CSV_URL);
        if (!r || !r.ok || typeof r.text !== "function") throw new Error("ourairports unavailable");
        const text = await r.text();
        const index = new Map();
        const lines = String(text).split("\n");
        for (let i = 1; i < lines.length; i++) {
          const f = splitCsvLine(lines[i]);
          if (f.length < 14 || !f[1]) continue;
          const region = String(f[9] || "");
          const rec = {
            ident: f[1],
            name: f[3] || f[1],
            city: f[10] ? `${f[10]}${region.includes("-") ? `, ${region.split("-").pop()}` : ""}` : "",
            lat: avCoords({ lat: f[4], lng: f[5] })?.lat ?? null,
            lng: avCoords({ lat: f[4], lng: f[5] })?.lng ?? null,
            elev_ft: avNum(f[6]),
            runways: [],
            frequencies: { tower: "", ground: "", atis: "", approach: "", awos: "", ctaf: "", unicom: "", clearance: "", center: "", fss: "", nav: "", hf: "" },
            fuel: [],
          };
          index.set(f[1].toUpperCase(), rec);
          if (f[12]) index.set(String(f[12]).toUpperCase(), rec);
          if (f[13]) index.set(String(f[13]).toUpperCase(), rec);
        }
        if (index.size === 0) throw new Error("ourairports index empty");
        _oaIndex = index;
        return index;
      } catch (_e) {
        _oaFailedAt = Date.now();
        return null;
      } finally {
        _oaLoading = null;
      }
    })();
    return _oaLoading;
  }
  async function ourAirportsFallback(ident) {
    const index = await loadOurAirportsIndex();
    if (!index) return null;
    return index.get(ident) || null;
  }
  // The fallback record carries no frequencies/runways/fuel: those
  // parts are named unavailable, never empty-and-silent.
  function ourAirportsResult(fb) {
    const unavailableParts = ["frequencies", "runways", "fuel",
      ...(avCoords(fb) ? [] : ["coordinates"]),
      ...(fb.elev_ft == null ? ["elevation"] : [])];
    return { ok: true, result: { airport: fb, source: "OurAirports (CC0) — aviationapi.com fallback", unavailableParts, note: `Not retrieved: ${unavailableParts.join(", ")} — empty here does not mean none exist.` } };
  }

  registerLensAction("aviation", "airport-lookup", async (_ctx, _artifact, params = {}) => {
    const ident = avIdent(params.ident, 5);
    if (!ident) return { ok: false, error: "ident required (e.g. KSFO)" };
    try {
      // Primary: aviationapi.com for US (and many ICAO) airports
      const url = `https://api.aviationapi.com/v1/airports?apt=${encodeURIComponent(ident)}`;
      const r = await globalThis.fetch(url);
      if (!r.ok) {
        const fb = await ourAirportsFallback(ident);
        if (fb) return ourAirportsResult(fb);
        return { ok: false, error: `aviationapi.com ${r.status}` };
      }
      const data = await r.json();
      const records = data?.[ident];
      if (!Array.isArray(records) || records.length === 0) {
        const fb = await ourAirportsFallback(ident);
        if (fb) return ourAirportsResult(fb);
        return { ok: false, error: `${ident} not found in FAA database` };
      }
      const a = records[0];
      if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, error: `${ident} record from aviationapi.com was malformed — no airport was read from it` };
      // Pull frequencies for this airport in a second call
      let frequencies = { tower: "", ground: "", atis: "", approach: "", awos: "", ctaf: "", unicom: "", clearance: "", center: "", fss: "", nav: "", hf: "" };
      const unavailableParts = [];
      try {
        const fr = await globalThis.fetch(`https://api.aviationapi.com/v1/airports/frequencies?apt=${encodeURIComponent(ident)}`);
        if (fr.ok) {
          const freqData = await fr.json();
          const freqs = freqData?.[ident];
          // A 200 with a non-list (or malformed-entry) payload is
          // unavailable, never empty-and-silent.
          // Use and band-by-use are validated together: an empty or
          // unknown freq_use, a missing frequency, or a value
          // outside the band for its use names frequencies
          // unavailable — never silently dropped, never sourced.
          const freqSlot = (f) => avFreqUseSlot(typeof f.freq_use === "string" && f.freq_use.trim() ? f.freq_use : f.description);
          if (!Array.isArray(freqs) || freqs.some((f) => !f || typeof f !== "object" || Array.isArray(f)
            || !freqSlot(f) || f.freq == null || f.freq === "" || !avFreqBandOk(freqSlot(f), f.freq))) {
            unavailableParts.push("frequencies");
          } else {
            for (const f of freqs) {
              const slot = freqSlot(f);
              // Normalized channel text: "+121.9", "121.900" and
              // 121.9 are the same channel, shown (and deduped) as
              // "121.9" — never sourced verbatim in a signed or
              // padded form.
              const freqText = String(avNum(f.freq));
              // Multiple frequencies for one use are joined, never
              // silently overwritten by the last entry.
              if (!frequencies[slot]) frequencies[slot] = freqText;
              else if (!frequencies[slot].split(" / ").includes(freqText)) frequencies[slot] = `${frequencies[slot]} / ${freqText}`;
            }
          }
        }
        if (!fr.ok) unavailableParts.push("frequencies");
      } catch (_e) { unavailableParts.push("frequencies"); }
      let runways = [];
      try {
        const rw = await globalThis.fetch(`https://api.aviationapi.com/v1/airports/runways?apt=${encodeURIComponent(ident)}`);
        if (rw.ok) {
          const rwData = await rw.json();
          const rws = rwData?.[ident];
          if (!Array.isArray(rws) || rws.some((r) => !r || typeof r !== "object" || Array.isArray(r)
            || (r.length != null && (avNum(r.length) === null || avNum(r.length) <= 0 || avNum(r.length) > 30000))
            || (r.width != null && (avNum(r.width) === null || avNum(r.width) <= 0 || avNum(r.width) > 1000))
            || [r.id, r.base_end_id, r.reciprocal_end_id].some((v) => v != null && typeof v !== "string")
            || ((r.surface_type_code ?? r.surface) != null && typeof (r.surface_type_code ?? r.surface) !== "string"))) {
            unavailableParts.push("runways");
          } else {
            runways = rws.map((r) => ({
              id: avStr(r.id, 20) || (r.base_end_id || r.reciprocal_end_id ? `${avStr(r.base_end_id, 10) || "?"}/${avStr(r.reciprocal_end_id, 10) || "?"}` : null),
              length: avNum(r.length),
              surface: (avStr(r.surface_type_code || r.surface, 40) || "").toLowerCase() || null,
            }));
          }
        }
        if (!rw.ok) unavailableParts.push("runways");
      if (a.fuel_types != null && typeof a.fuel_types !== "string") unavailableParts.push("fuel");
      } catch (_e) { unavailableParts.push("runways"); }
      // Impossible/garbage coordinates, elevation, name or city are
      // named unavailable — a silent null reads as checked absence.
      const mainCoords = avCoords({ lat: a.latitude_decimal ?? a.latitude, lng: a.longitude_decimal ?? a.longitude });
      if (!mainCoords) unavailableParts.push("coordinates");
      if (a.elevation != null && (avNum(a.elevation) === null || avNum(a.elevation) < -1500 || avNum(a.elevation) > 20000)) unavailableParts.push("elevation");
      if ((a.facility_name != null && typeof a.facility_name !== "string") || (a.name != null && typeof a.name !== "string")
        || (!avStr(a.facility_name, 160) && !avStr(a.name, 160))) unavailableParts.push("name");
      if ((a.city != null && typeof a.city !== "string") || ((a.state_code ?? a.state) != null && typeof (a.state_code ?? a.state) !== "string")) unavailableParts.push("city");
      return {
        ok: true,
        result: {
          airport: {
            ident,
            name: avStr(a.facility_name, 160) || avStr(a.name, 160) || ident,
            city: avStr(a.city, 120) ? `${avStr(a.city, 120)}, ${avStr(a.state_code, 40) || avStr(a.state, 40) || ""}`.trim().replace(/, $/, "") : "",
            lat: mainCoords?.lat ?? null,
            lng: mainCoords?.lng ?? null,
            elev_ft: unavailableParts.includes("elevation") ? null : avNum(a.elevation),
            runways,
            frequencies,
            fuel: typeof a.fuel_types === "string" ? a.fuel_types.split(/[,;]\s*/).filter(Boolean) : [],
          },
          source: "aviationapi.com (FAA NASR)",
          unavailableParts,
          note: unavailableParts.length ? `Not retrieved: ${unavailableParts.join(", ")} — empty here does not mean none exist.` : null,
        },
      };
    } catch (e) {
      const fb = await ourAirportsFallback(ident).catch(() => null);
      if (fb) return ourAirportsResult(fb);
      return { ok: false, error: `airport lookup failed: ${e?.message || "network"}` };
    }
  });

  // ── Weather (aviationweather.gov free no-key REST) ──

  // Station cap: at most 10 fetched per request; stations past the cap
  // are named as truncated/missing, never silently dropped — absence
  // must not read as checked.
  const avStationRequest = (params) => {
    const raw = (Array.isArray(params.ids) ? params.ids : typeof params.ids === "string" ? params.ids.split(",") : params.ids == null ? [] : [params.ids])
      .map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "" && x != null);
    const valid = raw.map((x) => avIdent(x, 5)).filter(Boolean);
    const invalidStations = raw.filter((x) => !avIdent(x, 5)).map((x) => String(x).slice(0, 20));
    return {
      requested: valid,
      fetchList: valid.slice(0, 10),
      truncatedStations: valid.slice(10),
      invalidStations,
    };
  };
  const avStationNote = (req) => [
    req.truncatedStations.length ? `Station cap is 10 per request — not fetched: ${req.truncatedStations.join(", ")}. Request them separately; they were not checked.` : "",
    req.invalidStations.length ? `Not valid station idents, not fetched: ${req.invalidStations.join(", ")}.` : "",
  ].filter(Boolean).join(" ") || null;

  registerLensAction("aviation", "weather-metar", async (_ctx, _artifact, params = {}) => {
    const req = avStationRequest(params);
    const idList = req.fetchList;
    const ids = idList.join(",");
    if (!ids) return { ok: false, error: "ids required (e.g. KSFO or [KSFO,KLAX])" };
    try {
      const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(ids)}&format=json&taf=false`;
      const r = await globalThis.fetch(url);
      if (!r.ok) return { ok: false, error: `aviationweather.gov ${r.status}` };
      const data = await r.json();
      if (!Array.isArray(data)) return { ok: false, error: "aviationweather.gov returned no report list — absence here is not checked weather" };
      // Malformed report/cloud shapes refuse cleanly by name — never
      // a raw TypeError, never a partial sky read as checked.
      for (const m of data) {
        if (!m || typeof m !== "object" || Array.isArray(m) || !avIdent(m.icaoId, 5)) {
          return { ok: false, error: "aviationweather.gov returned a malformed METAR report — no weather was read from it" };
        }
        if (m.clouds != null && (!Array.isArray(m.clouds) || m.clouds.some((c) => !c || typeof c !== "object" || Array.isArray(c)
          || (c.cover != null && typeof c.cover !== "string") || avBadNum(c.base, 0, 60000)))) {
          return { ok: false, error: "aviationweather.gov returned malformed METAR clouds — no weather was read from that report" };
        }
      }
      const reports = data.map((m) => {
        // Category provenance: a source-reported fltCat is labelled
        // "source"; a category Concord derives from the raw report's
        // visibility/ceiling is labelled "derived", never presented
        // as source-reported. An unrecognised fltCat earns nothing.
        const reported = ["VFR", "MVFR", "IFR", "LIFR", "UNK"].includes(m.fltCat) ? m.fltCat
          : ["VFR", "MVFR", "IFR", "LIFR", "UNK"].includes(m.fltcat) ? m.fltcat : null;
        const derived = reported ? null : categoryFromMetar(m.rawOb);
        // Field-level garbage (visib "banana", boolean temp, 720°
        // wind) reads null and is named in invalidFields — never
        // returned verbatim, never silently checked weather.
        const invalidFields = avMetarInvalidFields(m);
        const clean = (field, value) => invalidFields.includes(field) ? null : value;
        return {
          icaoId: avIdent(m.icaoId, 5),
          rawText: clean("rawOb", typeof m.rawOb === "string" ? m.rawOb : null),
          reportTime: clean("reportTime", avTimestamp(m.reportTime)?.value ?? null),
          // When the weather was observed (obsTime, epoch seconds). reportTime
          // is the rounded reporting hour and can sit minutes in the future.
          observedTime: avObsTime(m.obsTime),
          tempC: clean("temp", avNum(m.temp)),
          dewpC: clean("dewp", avNum(m.dewp)),
          windDir: clean("wdir", m.wdir === "VRB" ? null : avNum(m.wdir)),
          windVariable: m.wdir === "VRB",
          windSpd: clean("wspd", avNum(m.wspd)),
          windGust: clean("wgst", avNum(m.wgst)),
          visibilityMi: clean("visib", typeof m.visib === "string" ? m.visib : avNum(m.visib)),
          altim: clean("altim", avNum(m.altim)),
          invalidFields,
          flightCategory: reported || derived,
          flightCategorySource: reported ? "source" : derived && derived !== "UNK" ? "derived" : "unknown",
          clouds: (Array.isArray(m.clouds) ? m.clouds : []).map((c) => ({ cover: typeof c.cover === "string" ? c.cover : null, base: avNum(c.base) })),
        };
      });
      const returned = new Set(reports.map((r) => r.icaoId));
      return { ok: true, result: { reports, count: reports.length, requested: req.requested, missingStations: req.requested.filter((i) => !returned.has(i)), truncatedStations: req.truncatedStations, invalidStations: req.invalidStations, note: avStationNote(req), fetchedAt: nowIsoAv(), source: "aviationweather.gov" } };
    } catch (e) {
      return { ok: false, error: e?.message || "weather fetch failed" };
    }
  });

  registerLensAction("aviation", "weather-taf", async (_ctx, _artifact, params = {}) => {
    const req = avStationRequest(params);
    const idList = req.fetchList;
    const ids = idList.join(",");
    if (!ids) return { ok: false, error: "ids required" };
    try {
      const url = `https://aviationweather.gov/api/data/taf?ids=${encodeURIComponent(ids)}&format=json`;
      const r = await globalThis.fetch(url);
      if (!r.ok) return { ok: false, error: `aviationweather.gov ${r.status}` };
      const data = await r.json();
      if (!Array.isArray(data)) return { ok: false, error: "aviationweather.gov returned no forecast list — absence here is not checked weather" };
      for (const t of data) {
        if (!t || typeof t !== "object" || Array.isArray(t) || !avIdent(t.icaoId, 5) || typeof t.rawTAF !== "string" || !t.rawTAF.trim()) {
          return { ok: false, error: "aviationweather.gov returned a malformed TAF forecast — no forecast was read from it" };
        }
      }
      // Garbage/impossible issue and validity times read null and
      // are named in invalidFields — never returned verbatim as a
      // sourced forecast window.
      const forecasts = data.map((t) => {
        const invalidFields = avTafInvalidFields(t);
        const cleanT = (field, v) => invalidFields.includes(field) ? null : (avTimestamp(v)?.value ?? null);
        return {
          icaoId: avIdent(t.icaoId, 5),
          rawText: t.rawTAF,
          issueTime: cleanT("issueTime", t.issueTime),
          validTimeFrom: cleanT("validTimeFrom", t.validTimeFrom),
          validTimeTo: cleanT("validTimeTo", t.validTimeTo),
          invalidFields,
        };
      });
      const returned = new Set(forecasts.map((r) => r.icaoId));
      return { ok: true, result: { forecasts, count: forecasts.length, requested: req.requested, missingStations: req.requested.filter((i) => !returned.has(i)), truncatedStations: req.truncatedStations, invalidStations: req.invalidStations, note: avStationNote(req), fetchedAt: nowIsoAv(), source: "aviationweather.gov" } };
    } catch (e) {
      return { ok: false, error: e?.message || "weather fetch failed" };
    }
  });

  // ── Performance calculators (POH-style table interpolation, simplified) ──
  //
  // Seed table for Cessna 172 (representative single-engine GA). User can
  // override altitude/temp/weight/headwind/slope.


  // METAR-sourced perf inputs: with params.station (ICAO), pressure altitude
  // and OAT come from the latest aviationweather.gov METAR (field elevation +
  // altimeter setting), headwind from wind vs params.runwayHeading. Explicit
  // params always win. Failure → NOT_COMPUTED, never a guessed value.
  async function metarPerfInputs(station) {
    const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(station)}&format=json&taf=false`;
    const r = await globalThis.fetch(url);
    if (!r.ok) throw new Error(`aviationweather.gov ${r.status}`);
    const payload = await r.json();
    if (!Array.isArray(payload)) throw new Error("aviationweather.gov returned no report list");
    const m = payload[0];
    if (!m || typeof m !== "object") throw new Error(`no METAR for ${station}`);
    const problem = avMetarProblem({ icaoId: station, ...m });
    if (problem) throw new Error(`malformed METAR for ${station} (${problem})`);
    return { m, url };
  }
  function withMetarPerf(core, ctx, a, params) {
    if (params.station != null && params.station !== "" && !avIdent(params.station, 5)) return { ok: false, error: "station must be an airport ident" };
    const station = typeof params.station === "string" ? params.station.trim().toUpperCase() : "";
    if (!station) return core(ctx, a, params);
    return (async () => {
      let got;
      try { got = await metarPerfInputs(station); } catch (e) {
        return notComputed([], `METAR unavailable for ${station}: ${e instanceof Error ? e.message : String(e)}`, { station, source: "aviationweather.gov" });
      }
      const { m, url } = got;
      const p = { ...params };
      const derived = {};
      if (p.oat == null && Number.isFinite(m.temp)) { p.oat = m.temp; derived.oat = "METAR temp"; }
      if (p.pressureAlt == null && Number.isFinite(m.elev) && Number.isFinite(m.altim)) {
        const inHg = m.altim * 0.0295300; // altim is hPa
        p.pressureAlt = Math.round(m.elev * 3.28084 + (29.92 - inHg) * 1000);
        derived.pressureAlt = "field elevation + (29.92 − altimeter inHg)·1000 ft (FAA-H-8083-25)";
      }
      if (p.headwind == null && avNum(params.runwayHeading) !== null && Number.isFinite(m.wdir) && Number.isFinite(m.wspd)) {
        p.headwind = Math.round(m.wspd * Math.cos((m.wdir - avNum(params.runwayHeading)) * Math.PI / 180));
        derived.headwind = "METAR wind component on runwayHeading";
      }
      const r = core(ctx, a, p);
      if (!r?.ok || r.result?.status === "NOT_COMPUTED") return r;
      return { ...r, result: { ...r.result, provenance: { source: "aviationweather.gov METAR", url, station: m.icaoId || station, observed: m.reportTime || null, raw: m.rawOb || null, derived } } };
    })();
  }

  const perfTakeoffCore = (_ctx, _artifact, params = {}) => {
    for (const k of ["pressureAlt", "oat", "weight"]) if (params[k] != null && avNum(params[k]) === null) return { ok: false, error: `${k} must be a number` };
    const _req = needNums(params, ["pressureAlt", "oat", "weight>0"]);
    if (_req.missing.length) return notComputed(_req.missing, "Performance needs pressure altitude (ft), OAT (°C) and weight (lb) — or pass station (ICAO) to take pressure altitude and OAT from the current METAR. Nothing is assumed (previously 0 ft / 15 °C / 2400 lb).");
    // avNum, never `Number(x) || default`: a recorded 0 ft / 0 °C
    // computes as recorded, not as the old assumed standard day.
    const pressureAlt = avNum(params.pressureAlt);
    const oat = avNum(params.oat); // °C
    const weight = avNum(params.weight); // lb
    const headwind = params.headwind == null ? 0 : avNum(params.headwind);
    const slope = params.slope == null ? 0 : avNum(params.slope);
    if (headwind === null || headwind < -30 || headwind > 60) return { ok: false, error: "headwind -30..60 kt" };
    if (slope === null || slope < -5 || slope > 5) return { ok: false, error: "slope -5..5 %" };
    if (pressureAlt < -1000 || pressureAlt > 14_000) return { ok: false, error: "pressureAlt -1000..14000 ft" };
    if (oat < -40 || oat > 50) return { ok: false, error: "oat -40..50 °C" };
    if (weight < 1500 || weight > 2550) return { ok: false, error: "weight 1500-2550 lb" };
    // Base ground roll (KSFO sea level, 15°C, 2400lb, no wind): ~860 ft for C172.
    const baseGroundRoll = 860;
    // Altitude correction: +12% per 1000 ft pressure altitude.
    const altFactor = 1 + (pressureAlt / 1000) * 0.12;
    // Temp correction: +10% per 10°C above ISA at that altitude.
    const isaTemp = 15 - (pressureAlt / 1000) * 2;
    const tempFactor = 1 + ((oat - isaTemp) / 10) * 0.10;
    // Weight correction: scale by weight^2 above 2200 lb baseline.
    const weightFactor = Math.pow(weight / 2200, 2);
    // Wind correction: −10% per 10 kts headwind, +20% per 10 kts tailwind.
    const windFactor = 1 - (headwind / 10) * (headwind >= 0 ? 0.10 : 0.20);
    // Slope correction: +10% per 1% uphill.
    const slopeFactor = 1 + slope * 0.10;
    const groundRoll = Math.round(baseGroundRoll * altFactor * tempFactor * weightFactor * Math.max(0.5, windFactor) * Math.max(0.5, slopeFactor));
    const over50ft = Math.round(groundRoll * 1.83); // ~1.8x for over 50ft obstacle
    return {
      ok: true,
      result: {
        groundRoll_ft: groundRoll,
        over50ft_ft: over50ft,
        inputs: { pressureAlt, oat, weight, headwind, slope, isaTemp: Math.round(isaTemp) },
        densityAltitude_ft: Math.round(pressureAlt + 118.8 * (oat - isaTemp)),
        densityAltitudeMethod: "DA ≈ PA + 118.8·(OAT − ISA) (FAA-H-8083-25 approximation)",
        assumptions: [...(params.headwind == null ? ["headwind 0 kt (none supplied)"] : []), ...(params.slope == null ? ["runway slope 0 %"] : [])],
        notes: "Simplified C172 perf model. Always consult POH for actual operations.",
      },
    };
  };
  registerLensAction("aviation", "perf-takeoff", (ctx, a, params = {}) => withMetarPerf(perfTakeoffCore, ctx, a, params));

  const perfLandingCore = (_ctx, _artifact, params = {}) => {
    for (const k of ["pressureAlt", "oat", "weight"]) if (params[k] != null && avNum(params[k]) === null) return { ok: false, error: `${k} must be a number` };
    const _req = needNums(params, ["pressureAlt", "oat", "weight>0"]);
    if (_req.missing.length) return notComputed(_req.missing, "Performance needs pressure altitude (ft), OAT (°C) and weight (lb) — or pass station (ICAO) to take pressure altitude and OAT from the current METAR. Nothing is assumed (previously 0 ft / 15 °C / 2400 lb).");
    const pressureAlt = avNum(params.pressureAlt);
    const oat = avNum(params.oat);
    const weight = avNum(params.weight);
    const headwind = params.headwind == null ? 0 : avNum(params.headwind);
    if (headwind === null || headwind < -30 || headwind > 60) return { ok: false, error: "headwind -30..60 kt" };
    if (pressureAlt < -1000 || pressureAlt > 14_000) return { ok: false, error: "pressureAlt -1000..14000 ft" };
    if (oat < -40 || oat > 50) return { ok: false, error: "oat -40..50 °C" };
    if (weight < 1500 || weight > 2550) return { ok: false, error: "weight 1500-2550 lb" };
    // Base landing ground roll C172 at gross weight: ~575 ft.
    const baseGroundRoll = 575;
    const altFactor = 1 + (pressureAlt / 1000) * 0.04;
    const isaTemp = 15 - (pressureAlt / 1000) * 2;
    const tempFactor = 1 + ((oat - isaTemp) / 10) * 0.05;
    const weightFactor = Math.pow(weight / 2200, 1.5);
    const windFactor = 1 - (headwind / 10) * (headwind >= 0 ? 0.10 : 0.20);
    const groundRoll = Math.round(baseGroundRoll * altFactor * tempFactor * weightFactor * Math.max(0.5, windFactor));
    const over50ft = Math.round(groundRoll * 2.4);
    return {
      ok: true,
      result: {
        groundRoll_ft: groundRoll,
        over50ft_ft: over50ft,
        inputs: { pressureAlt, oat, weight, headwind, isaTemp: Math.round(isaTemp) },
        densityAltitude_ft: Math.round(pressureAlt + 118.8 * (oat - isaTemp)),
        densityAltitudeMethod: "DA ≈ PA + 118.8·(OAT − ISA) (FAA-H-8083-25 approximation)",
        assumptions: [...(params.headwind == null ? ["headwind 0 kt (none supplied)"] : [])],
        notes: "Simplified C172 perf model. Always consult POH.",
      },
    };
  };
  registerLensAction("aviation", "perf-landing", (ctx, a, params = {}) => withMetarPerf(perfLandingCore, ctx, a, params));

  // ── Flight plan composer ──

  registerLensAction("aviation", "plan-list", (ctx, _artifact, _params = {}) => {
    const s = getAviationState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const map = s.plans.get(userId);
    if (!map) return { ok: true, result: { plans: [] } };
    const rawPlans = Array.from(map.values());
    const plans = rawPlans
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
      .map((pl) => kbProjectPlan(pl)).filter(Boolean)
      .map((pl) => kbWithFuelIssues(pl, s, userId));
    return { ok: true, result: { plans, excludedInvalidPlans: rawPlans.length - plans.length } };
  });

  registerLensAction("aviation", "plan-create", async (ctx, _artifact, params = {}) => {
    const s = getAviationState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const from = avIdent(params.from), to = avIdent(params.to);
    if (!from || !to) return { ok: false, error: "from and to required (ICAO ids, 2-4 chars)" };
    if (from === to) return { ok: false, error: "from and to must differ — a plan to the same airport has no route" };
    if (params.status != null && !["draft", "saved"].includes(params.status)) return { ok: false, error: "status must be draft or saved" };
    const identList = (v, max) => {
      if (v == null) return [];
      if (!Array.isArray(v) || v.length > max) return null;
      const out = v.map((x) => avIdent(x, 5));
      // Duplicates are not silently deduped away — the record as
      // written is invalid, not a shorter route.
      return out.every(Boolean) && new Set(out).size === out.length ? out : null;
    };
    const waypoints = identList(params.waypoints, 50);
    const alternates = identList(params.alternates, 5);
    if (!waypoints || !alternates) return { ok: false, error: "waypoints/alternates must be airport idents" };
    if (waypoints.includes(from) || waypoints.includes(to)) return { ok: false, error: "waypoints must not repeat the departure or destination" };
    if (alternates.some((a) => a === from || a === to || waypoints.includes(a))) return { ok: false, error: "alternates must not repeat the departure, destination, or a waypoint" };
    const optNum = (v) => (v == null || v === "" ? null : avNum(v));
    const altitude = optNum(params.altitude);
    const tas = optNum(params.tas);
    const fuelGallons = optNum(params.fuelGallons);
    const burnGph = optNum(params.fuelBurnGph);
    const reserveMin = optNum(params.reserveMinutes);
    // Present-but-garbage figures refuse whole, nothing stored —
    // the saved record is the record supplied (altitude alone
    // refusing while tas/burn/reserve/fuel silently nulled was the
    // pass3 defect).
    for (const [key, val] of [["altitude", altitude], ["tas", tas], ["fuelGallons", fuelGallons], ["fuelBurnGph", burnGph], ["reserveMinutes", reserveMin]]) {
      if (params[key] != null && params[key] !== "" && val === null) return { ok: false, error: `${key} must be a number` };
    }
    if (altitude !== null && (altitude < 0 || altitude > 50_000)) return { ok: false, error: "altitude 0-50000 ft" };
    if (tas !== null && (tas < 50 || tas > 600)) return { ok: false, error: "tas 50-600 kt" };
    if (fuelGallons !== null && (fuelGallons < 0 || fuelGallons > 100000)) return { ok: false, error: "fuelGallons must be 0 or more" };
    if (burnGph !== null && (burnGph <= 0 || burnGph > 10000)) return { ok: false, error: "fuelBurnGph must be positive" };
    if (reserveMin !== null && (reserveMin < 0 || reserveMin > 1440)) return { ok: false, error: "reserveMinutes 0-1440" };
    if (params.aircraftId != null && params.aircraftId !== "" && !ensureAvBucket(s, "aircraft", userId).some((a) => a.id === String(params.aircraftId))) {
      return { ok: false, error: "aircraftId does not name one of your aircraft records" };
    }
    // Type-strict: a numeric epoch or boolean is refused, never stored
    // and projected to a silently dateless plan.
    const departureAt = params.departureAt == null || params.departureAt === "" ? null : avDateTime(params.departureAt);
    if (params.departureAt != null && params.departureAt !== "" && !departureAt) {
      return { ok: false, error: "departureAt must be a valid date/time string" };
    }
    if (params.notes != null && (typeof params.notes !== "string" || params.notes.trim().length > 1000)) return { ok: false, error: "notes must be text of at most 1000 characters" };
    // Great-circle distance via aviationapi.com lookups (real FAA NASR data).
    // If either endpoint isn't in the FAA DB, distance is left null and the
    // client can prompt for manual entry.
    let distance_nm = null;
    let ete_minutes = null;
    async function airportCoords(ident) {
      try {
        const r = await globalThis.fetch(`https://api.aviationapi.com/v1/airports?apt=${encodeURIComponent(ident)}`);
        if (!r.ok) return null;
        const data = await r.json();
        const rec = data?.[ident]?.[0];
        if (!rec) return null;
        return avCoords({ lat: rec.latitude_decimal ?? rec.latitude, lng: rec.longitude_decimal ?? rec.longitude });
      } catch (_e) { return null; }
    }
    async function coordsWithFallback(ident) {
      const primary = await airportCoords(ident);
      if (primary) return { ...primary, source: "aviationapi.com (FAA NASR)" };
      const fb = await ourAirportsFallback(ident).catch(() => null);
      if (fb && avCoords(fb)) {
        return { lat: fb.lat, lng: fb.lng, source: "OurAirports (CC0) fallback" };
      }
      return null;
    }
    const [fromAirport, toAirport, ...waypointAirports] = await Promise.all([
      coordsWithFallback(from), coordsWithFallback(to),
      ...waypoints.map((w) => coordsWithFallback(w)),
    ]);
    const waypointCoords = waypointAirports.map((a) => a ? { lat: a.lat, lng: a.lng } : null);
    const routeComplete = Boolean(fromAirport && toAirport && waypointCoords.every(Boolean));
    if (fromAirport && toAirport) {
      // Distance is the route actually filed: great-circle legs
      // summed over departure, every waypoint, and destination
      // when all coordinates are sourced. An unresolved waypoint
      // leaves direct-leg math that the projection names unchecked.
      const legs = routeComplete
        ? [{ lat: fromAirport.lat, lng: fromAirport.lng }, ...waypointCoords, { lat: toAirport.lat, lng: toAirport.lng }]
        : [{ lat: fromAirport.lat, lng: fromAirport.lng }, { lat: toAirport.lat, lng: toAirport.lng }];
      distance_nm = 0;
      for (let i = 1; i < legs.length; i++) distance_nm += kbGcNm(legs[i - 1], legs[i]);
      ete_minutes = tas ? Math.round((distance_nm / tas) * 60) : null;
    }
    const plan = {
      id: nextAvId("plan"),
      from, to, waypoints, alternates,
      // Kneeboard Chart: a route line exists only for a saved plan.
      // Drafts are records too, but they draw nothing.
      status: params.status === "draft" ? "draft" : "saved",
      aircraftId: params.aircraftId ? String(params.aircraftId) : null,
      departureAt,
      notes: typeof params.notes === "string" ? params.notes.trim() : "",
      fromCoords: fromAirport ? { lat: fromAirport.lat, lng: fromAirport.lng } : null,
      toCoords: toAirport ? { lat: toAirport.lat, lng: toAirport.lng } : null,
      waypointCoords,
      coordSource: fromAirport && toAirport ? Array.from(new Set([fromAirport, ...waypointAirports.filter(Boolean), toAirport].map((a) => a.source))).join(" + ") : null,
      distanceBasis: fromAirport && toAirport ? (routeComplete && waypoints.length ? "great-circle legs summed over sourced route coordinates (departure, waypoints, destination)" : waypoints.length ? "direct great-circle between sourced endpoint coordinates only; waypoint legs unchecked (waypoint coordinates unresolved)" : "direct great-circle between sourced endpoint coordinates") : null,
      eteBasis: tas && fromAirport && toAirport ? "still-air at stated TAS; no wind correction" : null,
      altitude, tas, fuelGallons, reserveMinutes: reserveMin,
      distance_nm, ete_minutes,
      // No assumed 8.5 gph burn / 5 gal reserve: computed only from the caller's
      // fuelBurnGph and reserveMinutes (14 CFR 91.151: 30 min day VFR, 45 min night).
      reserveFuel_gal: burnGph && reserveMin !== null ? Math.round(burnGph * reserveMin / 60 * 10) / 10 : null,
      estBurn_gph: burnGph,
      estFuelBurn_gal: ete_minutes && burnGph ? Math.round((ete_minutes / 60) * burnGph * 10) / 10 : null,
      missingInputs: [...(altitude === null ? ["altitude"] : []), ...(tas === null ? ["tas"] : []), ...(burnGph === null ? ["fuelBurnGph"] : []), ...(reserveMin === null ? ["reserveMinutes"] : []), ...(fuelGallons === null ? ["fuelGallons"] : [])],
      createdAt: nowIsoAv(),
      updatedAt: nowIsoAv(),
    };
    if (!s.plans.has(userId)) s.plans.set(userId, new Map());
    s.plans.get(userId).set(plan.id, plan);
    saveAviationState();
    return { ok: true, result: { plan: kbWithFuelIssues(kbProjectPlan(plan), s, userId) } };
  });

  registerLensAction("aviation", "plan-delete", async (ctx, _artifact, params = {}) => {
    const s = getAviationState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    if (!id) return { ok: false, error: "id required" };
    const map = s.plans.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    const plan = map.get(id);
    kbCancelCalendar(userId, id, "plan deleted");
    map.delete(id);
    saveAviationState();
    let calendarNote = null;
    if (plan.calendarEventId) {
      const removed = await kbRemoveCalendarEvent(ctx, plan.calendarEventId);
      calendarNote = removed ? "Its Calendar event was removed." : `Calendar event ${plan.calendarEventId} could not be removed automatically — delete it in Calendar.`;
    }
    // Filing rehearsals naming the deleted plan stay as history,
    // named here and marked planRecordPresent:false on every
    // filing surface — never a silent filed ghost.
    const filingsRetained = (s.flightFilings?.get(userId) || []).filter((f) => f?.planId === id).length;
    const filingNote = filingsRetained
      ? `${filingsRetained} filing rehearsal(s) naming this plan stay as history; the plan record is deleted and those filings now read plan record deleted.`
      : null;
    return { ok: true, result: { deleted: id, calendarNote, filingsRetained, filingNote } };
  });

  // ─── Full-app parity: ForeFlight + FlightAware 2026 ─────────────────

  function uidAv(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function ensureAvBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }

  // ── Aircraft profiles ────────────────────────────────────────

  registerLensAction("aviation", "aircraft-list", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const rawAircraft = ensureAvBucket(s, "aircraft", userId);
    const aircraft = rawAircraft.map(kbProjectAircraft).filter(Boolean);
    return { ok: true, result: { aircraft, excludedInvalidAircraft: rawAircraft.length - aircraft.length } };
  });

  registerLensAction("aviation", "aircraft-add", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const tail = avText(params.tail, 12)?.toUpperCase() || "";
    const make = avText(params.make, 80) || "";
    const model = avText(params.model, 80) || "";
    const icaoTypeRaw = avText(params.icaoType, 10);
    if (icaoTypeRaw === undefined || (icaoTypeRaw && !/^[A-Za-z0-9-]{2,10}$/.test(icaoTypeRaw))) return { ok: false, error: "icaoType must be a type designator like C172" };
    if (!tail || !make || !model) return { ok: false, error: "tail, make, model required" };
    if (!/^[A-Z0-9-]{2,12}$/.test(tail)) return { ok: false, error: "tail must be a registration like N12345" };
    const KINDS = ["single_engine_piston", "multi_engine_piston", "turboprop", "jet", "helicopter", "light_sport", "experimental"];
    if (params.kind != null && params.kind !== "" && !KINDS.includes(params.kind)) return { ok: false, error: `kind must be one of ${KINDS.join(", ")}` };
    const posOrNull = (v, max) => { if (v == null || v === "") return null; const n = avNum(v); return n !== null && n > 0 && n <= max ? n : undefined; };
    const nonNegOrNull = (v, max) => { if (v == null || v === "") return null; const n = avNum(v); return n !== null && n >= 0 && n <= max ? n : undefined; };
    const year = params.year == null || params.year === "" ? null : avNum(params.year);
    if (params.year != null && params.year !== "" && (year === null || !Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1)) return { ok: false, error: "year out of range" };
    const fields = {
      cruiseKts: posOrNull(params.cruiseKts, AIRCRAFT_CAPS.cruiseKts), fuelBurnGph: posOrNull(params.fuelBurnGph, AIRCRAFT_CAPS.fuelBurnGph),
      fuelCapacityGal: posOrNull(params.fuelCapacityGal, AIRCRAFT_CAPS.fuelCapacityGal), maxTakeoffWeightLbs: posOrNull(params.maxTakeoffWeightLbs, AIRCRAFT_CAPS.maxTakeoffWeightLbs),
      emptyWeightLbs: posOrNull(params.emptyWeightLbs, AIRCRAFT_CAPS.emptyWeightLbs),
      hobbsHours: nonNegOrNull(params.hobbsHours, AIRCRAFT_CAPS.hobbsHours), tachHours: nonNegOrNull(params.tachHours, AIRCRAFT_CAPS.tachHours),
    };
    if (Object.values(fields).some((v) => v === undefined)) return { ok: false, error: "aircraft figures must be positive numbers (Hobbs/tach may be 0); blank stays not recorded" };
    if (fields.emptyWeightLbs !== null && fields.maxTakeoffWeightLbs !== null && fields.emptyWeightLbs > fields.maxTakeoffWeightLbs) {
      return { ok: false, error: "empty weight cannot exceed max takeoff weight" };
    }
    const ac = {
      id: uidAv("ac"), tail, make, model, year,
      kind: params.kind ? params.kind : null,
      icaoType: icaoTypeRaw ? icaoTypeRaw.toUpperCase() : null,
      ...fields,
      addedAt: new Date().toISOString(),
    };
    ensureAvBucket(s, "aircraft", userId).push(ac);
    saveAviationState();
    return { ok: true, result: { aircraft: ac } };
  });

  registerLensAction("aviation", "aircraft-update", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const ac = ensureAvBucket(s, "aircraft", userId).find(a => a.id === id);
    if (!ac) return { ok: false, error: "aircraft not found" };
    // Validate-then-apply: build the next record whole, cross-check
    // it, and only then mutate — a refused update changes nothing.
    const EDITABLE = ["cruiseKts", "fuelBurnGph", "fuelCapacityGal", "maxTakeoffWeightLbs", "emptyWeightLbs", "hobbsHours", "tachHours"];
    const unsupported = Object.keys(params).filter((k) => k !== "id" && !EDITABLE.includes(k));
    if (unsupported.length) return { ok: false, error: `aircraft-update cannot change ${unsupported.join(", ")} — nothing was updated` };
    const next = { ...ac };
    for (const key of EDITABLE) {
      if (params[key] === undefined) continue;
      if (params[key] === null || params[key] === "") { next[key] = null; continue; }
      const n = avNum(params[key]);
      const floor = key === "hobbsHours" || key === "tachHours" ? 0 : Number.MIN_VALUE;
      // Same per-field caps as aircraft-add and the board projection.
      if (n === null || n < floor || n > AIRCRAFT_CAPS[key]) return { ok: false, error: `${key} must be a ${floor === 0 ? "non-negative" : "positive"} number at most ${AIRCRAFT_CAPS[key]}, or null to clear` };
      next[key] = n;
    }
    if (next.emptyWeightLbs != null && next.maxTakeoffWeightLbs != null && next.emptyWeightLbs > next.maxTakeoffWeightLbs) {
      return { ok: false, error: "empty weight cannot exceed max takeoff weight" };
    }
    if (!kbProjectAircraft(next)) return { ok: false, error: "aircraft record is malformed beyond its editable figures — nothing was updated" };
    Object.assign(ac, next);
    saveAviationState();
    return { ok: true, result: { aircraft: ac } };
  });

  registerLensAction("aviation", "aircraft-delete", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const list = ensureAvBucket(s, "aircraft", userId);
    const idx = list.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "aircraft not found" };
    // Deleting an aircraft that plans/logbook/tracks still reference
    // would leave ghost references the pilot's own export cannot
    // reimport — refuse by name with the reference counts instead.
    const refs = {
      plans: kbPlans(s, userId).filter((pl) => pl?.aircraftId === id).length,
      logbook: ensureAvBucket(s, "logbook", userId).filter((e) => e?.aircraftId === id).length,
      tracks: ensureAvBucket(s, "trackLogs", userId).filter((t) => t?.aircraftId === id).length,
    };
    const totalRefs = refs.plans + refs.logbook + refs.tracks;
    if (totalRefs > 0) {
      const named = Object.entries(refs).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ");
      return { ok: false, error: `aircraft is still referenced by ${named} record(s) — delete those records first; the aircraft was not deleted into ghost references`, references: refs };
    }
    list.splice(idx, 1);
    saveAviationState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Pilot logbook ────────────────────────────────────────────

  registerLensAction("aviation", "logbook-list", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const aircraftId = params.aircraftId ? String(params.aircraftId) : null;
    const all = ensureAvBucket(s, "logbook", userId);
    const scoped = aircraftId ? all.filter(e => e?.aircraftId === aircraftId) : all;
    const entries = scoped.map((e) => kbProjectLogbook(e)).filter(Boolean);
    return { ok: true, result: { entries: entries.slice().reverse(), excludedInvalidEntries: scoped.length - entries.length } };
  });

  registerLensAction("aviation", "logbook-add", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const aircraftId = typeof params.aircraftId === "string" ? params.aircraftId : "";
    const date = avDate(params.date);
    const from = avIdent(params.from, 5, 1), to = avIdent(params.to, 5, 1);
    const totalHours = avNum(params.totalHours);
    if (!aircraftId || !date || !from || !to) return { ok: false, error: "aircraftId, a real past date, from, to required" };
    if (totalHours === null || totalHours <= 0 || totalHours > 100) return { ok: false, error: "totalHours > 0 required (at most 100)" };
    const ac = ensureAvBucket(s, "aircraft", userId).find(a => a.id === aircraftId);
    if (!ac) return { ok: false, error: "aircraftId does not name one of your aircraft records" };
    const cat = (v) => { if (v == null || v === "") return 0; const n = avNum(v); return n !== null && n >= 0 && n <= totalHours ? n : undefined; };
    const cats = { pic: cat(params.pic), sic: cat(params.sic), crossCountry: cat(params.crossCountry), night: cat(params.night), instrument: cat(params.instrument), simulated: cat(params.simulated) };
    if (Object.values(cats).some((v) => v === undefined)) return { ok: false, error: "category hours (PIC/SIC/cross-country/night/instrument/simulated) must be between 0 and total hours" };
    const land = (v) => { if (v == null || v === "") return 0; const n = avNum(v); return n !== null && Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined; };
    const dayLandings = land(params.dayLandings), nightLandings = land(params.nightLandings);
    if (dayLandings === undefined || nightLandings === undefined) return { ok: false, error: "landings must be whole numbers 0-100" };
    if (params.conditions != null && params.conditions !== "" && !["VFR", "MVFR", "IFR", "LIFR"].includes(params.conditions)) {
      return { ok: false, error: "conditions must be VFR, MVFR, IFR or LIFR" };
    }
    let route = [from, to];
    if (params.route != null) {
      if (!Array.isArray(params.route) || params.route.length === 0 || params.route.length > 50) return { ok: false, error: "route must be a list of idents" };
      route = params.route.map((x) => avIdent(x, 5));
      if (!route.every(Boolean)) return { ok: false, error: "route must be a list of idents" };
    }
    let approaches = [];
    if (params.approaches != null) {
      if (!Array.isArray(params.approaches) || params.approaches.length > 50) return { ok: false, error: "approaches must be a list" };
      approaches = params.approaches.map((a) => {
        if (typeof a === "string") return avText(a, 40) || null;
        if (a && typeof a === "object" && !Array.isArray(a)) {
          const type = avText(a.type, 40);
          if (type === undefined) return null;
          if (a.airport != null && a.airport !== "" && !avIdent(a.airport, 5)) return null;
          return { type, airport: a.airport ? avIdent(a.airport, 5) : null };
        }
        return null;
      });
      if (approaches.some((a) => !a || (typeof a === "object" && !a.type && !a.airport))) return { ok: false, error: "each approach needs a valid type or airport" };
    }
    if (params.remarks != null && (typeof params.remarks !== "string" || params.remarks.trim().length > 1000)) return { ok: false, error: "remarks must be text of at most 1000 characters" };
    const hobbsApplied = typeof ac.hobbsHours === "number" && Number.isFinite(ac.hobbsHours);
    if (hobbsApplied && Math.round((ac.hobbsHours + totalHours) * 10) / 10 > AIRCRAFT_CAPS.hobbsHours) {
      return { ok: false, error: "logging this flight would push the Hobbs meter past its recorded cap — nothing was logged; correct the meter first" };
    }
    const entry = {
      id: uidAv("log"), aircraftId, date, from, to, totalHours, route, ...cats,
      dayLandings, nightLandings, approaches,
      conditions: params.conditions || null,
      remarks: avText(params.remarks, 1000) || "",
      hobbsApplied,
      createdAt: new Date().toISOString(),
    };
    ensureAvBucket(s, "logbook", userId).push(entry);
    // Auto-roll Hobbs only from a recorded meter; unknown stays unknown.
    if (hobbsApplied) ac.hobbsHours = Math.round((ac.hobbsHours + totalHours) * 10) / 10;
    saveAviationState();
    return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "logbook-delete", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const list = ensureAvBucket(s, "logbook", userId);
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "log entry not found" };
    const [removedEntry] = list.splice(idx, 1);
    // Adding an entry rolled Hobbs forward; deleting it rolls back by the
    // same recorded hours so the meter never counts a deleted flight.
    const ac = ensureAvBucket(s, "aircraft", userId).find(a => a.id === removedEntry.aircraftId);
    if (ac && removedEntry.hobbsApplied !== false && typeof ac.hobbsHours === "number" && Number.isFinite(ac.hobbsHours)) {
      ac.hobbsHours = Math.max(0, Math.round((ac.hobbsHours - (avNum(removedEntry.totalHours) ?? 0)) * 10) / 10);
    }
    saveAviationState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("aviation", "logbook-totals", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const entries = ensureAvBucket(s, "logbook", userId);
    // Totals run over projection-clean entries only: a poisoned
    // category/landing figure excludes its entry whole and is
    // named, never ignored into a smaller total.
    const clean = entries.map((e) => kbProjectLogbook(e)).filter(Boolean);
    const sum = (key) => Math.round(clean.reduce((s, e) => s + e[key], 0) * 10) / 10;
    const landSum = (key) => clean.reduce((s, e) => s + e[key], 0);
    const totalLandings = landSum("dayLandings") + landSum("nightLandings");
    return {
      ok: true,
      result: {
        totalHours: sum("totalHours"),
        pic: sum("pic"),
        sic: sum("sic"),
        crossCountry: sum("crossCountry"),
        night: sum("night"),
        instrument: sum("instrument"),
        simulated: sum("simulated"),
        totalFlights: clean.length,
        excludedInvalidEntries: entries.length - clean.length,
        totalLandings,
        nightLandings: landSum("nightLandings"),
      },
    };
  });

  // ── Currency tracking (BFR / IPC / medical / 90-day) ────────

  registerLensAction("aviation", "currency-status", (ctx, _a, _p = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const events = ensureAvBucket(s, "currencyEvents", userId)
      .map((e) => kbProjectCurrencyEvent(e)).filter(Boolean);
    const logbook = ensureAvBucket(s, "logbook", userId)
      .map(e => kbProjectLogbook(e)).filter(Boolean);
    const today = Date.now();
    const day = 86400000;
    // BFR: most recent 'flight_review' within 24 calendar months
    const bfrEvent = events.filter(e => e.kind === "flight_review").sort((a, b) => b.date.localeCompare(a.date))[0];
    const bfrDays = bfrEvent ? Math.floor((today - new Date(bfrEvent.date).getTime()) / day) : null;
    const bfrCurrent = Boolean(bfrEvent && bfrDays !== null && bfrDays >= 0 && bfrDays < 730);
    // IPC: 'ipc' within 6 calendar months, OR 6 approaches + holding + tracking within last 6 months
    const ipcEvent = events.filter(e => e.kind === "ipc").sort((a, b) => b.date.localeCompare(a.date))[0];
    const ipcDays = ipcEvent ? Math.floor((today - new Date(ipcEvent.date).getTime()) / day) : null;
    // Medical: 'medical_first/second/third_class'
    const medEvent = events.filter(e => MEDICAL_KINDS.includes(e.kind)).sort((a, b) => b.date.localeCompare(a.date))[0];
    const medDays = medEvent ? Math.floor((today - new Date(medEvent.date).getTime()) / day) : null;
    const medValidity = medEvent ? (medEvent.kind === "medical_third_class" ? 730 : 365) : null;
    const medCurrent = Boolean(medEvent && medValidity && medDays !== null && medDays >= 0 && medDays < medValidity);
    // 90-day passenger carrying: 3 takeoffs/landings within preceding 90 days
    const inWindow = (e, days) => { const t = new Date(e.date).getTime(); return Number.isFinite(t) && t <= today && (today - t) < days * day; };
    const landN = (e, k) => { const n = avNum(e?.[k]); return n !== null && Number.isInteger(n) && n >= 0 && n <= 100 ? n : 0; };
    const last90 = logbook.filter(e => inWindow(e, 90));
    const dayTakeoffs90 = last90.reduce((s, e) => s + landN(e, "dayLandings"), 0);
    const nightTakeoffs90 = last90.reduce((s, e) => s + landN(e, "nightLandings"), 0);
    const last180 = logbook.filter(e => inWindow(e, 180));
    const approaches180 = last180.reduce((s, e) => s + e.approaches.length, 0);
    return {
      ok: true,
      result: {
        bfr: { current: bfrCurrent, lastDate: bfrEvent?.date || null, daysSince: bfrDays, expiresInDays: bfrEvent ? 730 - bfrDays : null },
        ipc: { current: ipcDays != null && ipcDays >= 0 && ipcDays < 183, lastDate: ipcEvent?.date || null, daysSince: ipcDays },
        medical: { current: medCurrent, lastDate: medEvent?.date || null, daysSince: medDays, validityDays: medValidity, kind: medEvent?.kind || null },
        passenger90: { dayCurrent: dayTakeoffs90 >= 3, dayCount: dayTakeoffs90, nightCurrent: nightTakeoffs90 >= 3, nightCount: nightTakeoffs90 },
        ifr180: { current: approaches180 >= 6, approaches: approaches180 },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "currency-event-add", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const kind = String(params.kind || "");
    const date = avDate(params.date);
    if (!CURRENCY_KINDS.includes(kind)) return { ok: false, error: `kind must be one of ${CURRENCY_KINDS.join(", ")}` };
    if (!date) return { ok: false, error: "date required (a real past date) — today is never assumed" };
    if (avText(params.cfi, 120) === undefined || avText(params.notes, 1000) === undefined) return { ok: false, error: "cfi/notes must be text within their length caps" };
    const event = {
      id: uidAv("evt"), kind, date,
      cfi: avText(params.cfi, 120) || "",
      notes: avText(params.notes, 1000) || "",
      createdAt: new Date().toISOString(),
    };
    ensureAvBucket(s, "currencyEvents", userId).push(event);
    saveAviationState();
    return { ok: true, result: { event } };
  });

  // ── Track logs (recorded flights) ────────────────────────────

  registerLensAction("aviation", "track-logs-list", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const rawTracks = ensureAvBucket(s, "trackLogs", userId);
    const tracks = rawTracks.map(kbProjectTrack).filter(Boolean);
    return { ok: true, result: { tracks: tracks.slice().reverse(), excludedInvalidTracks: rawTracks.length - tracks.length } };
  });

  registerLensAction("aviation", "track-logs-start", (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const aircraftId = String(params.aircraftId || "");
    if (!aircraftId) return { ok: false, error: "aircraftId required" };
    const ac = ensureAvBucket(s, "aircraft", userId).find(a => a.id === aircraftId);
    if (!ac) return { ok: false, error: "aircraft not found" };
    const tracks = ensureAvBucket(s, "trackLogs", userId);
    const open = tracks.find(t => t.aircraftId === aircraftId && !t.endedAt);
    if (open) return { ok: false, error: "active track already exists for this aircraft" };
    if ((params.from != null && params.from !== "" && !avIdent(params.from, 5)) || (params.to != null && params.to !== "" && !avIdent(params.to, 5))) {
      return { ok: false, error: "from/to must be airport idents" };
    }
    const track = {
      id: uidAv("trk"), aircraftId, tail: ac.tail,
      startedAt: new Date().toISOString(),
      endedAt: null,
      from: params.from ? avIdent(params.from, 5) : null,
      to: params.to ? avIdent(params.to, 5) : null,
      points: [],
      maxAltitudeFt: null,
      maxGroundSpeedKts: null,
      totalDistanceNm: 0,
    };
    tracks.push(track);
    saveAviationState();
    return { ok: true, result: { track } };
  });

  registerLensAction("aviation", "track-logs-append", (ctx, _a, params = {}) => {
  try {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const trackId = String(params.trackId || "");
    const track = ensureAvBucket(s, "trackLogs", userId).find(t => t.id === trackId);
    if (!track) return { ok: false, error: "track not found" };
    if (track.endedAt) return { ok: false, error: "track already ended" };
    if (!Array.isArray(track.points)) return { ok: false, error: "track points are malformed — nothing was appended" };
    if (track.points.length >= 10000) return { ok: false, error: "track is at the 10,000-point cap — end it and start a new track; the point was not dropped silently" };
    const coords = avCoords(params);
    const altitudeFt = params.altitudeFt == null ? null : avNum(params.altitudeFt);
    const groundSpeedKts = params.groundSpeedKts == null ? null : avNum(params.groundSpeedKts);
    const heading = params.heading == null ? null : avNum(params.heading);
    if (!coords) return { ok: false, error: "lat and lng required (-90..90 / -180..180)" };
    if (params.altitudeFt != null && (altitudeFt === null || altitudeFt < -1500 || altitudeFt > 60000)) return { ok: false, error: "altitudeFt -1500..60000" };
    if (params.groundSpeedKts != null && (groundSpeedKts === null || groundSpeedKts < 0 || groundSpeedKts > 2000)) return { ok: false, error: "groundSpeedKts 0..2000" };
    if (params.heading != null && (heading === null || heading < 0 || heading > 360)) return { ok: false, error: "heading 0..360" };
    if (!avDateTime(track.startedAt)
      || avBadNum(track.totalDistanceNm, 0, 1000000)
      || (track.maxAltitudeFt != null && avBadNum(track.maxAltitudeFt, -1500, 60000))
      || (track.maxGroundSpeedKts != null && avBadNum(track.maxGroundSpeedKts, 0, 2000))
      || (track.points.length > 0 && !avCoords(track.points[track.points.length - 1]))) {
      return { ok: false, error: "stored track is malformed — nothing was appended over poisoned track data" };
    }
    const { lat, lng } = coords;
    const point = { lat, lng, altitudeFt, groundSpeedKts, heading, timestamp: new Date().toISOString() };
    // The stored track must project clean whole (points, order,
    // cumulative teleport) before anything appends over it, and the
    // candidate sequence must stay clean: a >50 nm leg (or chained
    // hops accumulating >50 nm) at >2000 kt implied refuses,
    // however the hops are chopped.
    const storedProj = kbProjectTrack(track);
    if (!storedProj) {
      return { ok: false, error: "stored track is malformed, implies a teleport, sits outside its started/ended window, or is in the future — nothing was appended over poisoned track data" };
    }
    const candidate = [...storedProj.points, point];
    const teleport = avTrackTeleport(candidate);
    if (teleport) {
      return { ok: false, error: `track point refused: ${Math.round(teleport.distNm)} nm in ${Math.max(0, Math.round(teleport.dtSec))}s is a teleport (implied ${teleport.impliedKts ? Math.round(teleport.impliedKts) : "unbounded"} kt) — the leg was not added to total distance; check the coordinates or enter intermediate points` };
    }
    // The candidate sequence must also project clean whole
    // (window/future included), not just pass the teleport test.
    if (!kbProjectTrack({ ...track, points: candidate })) {
      return { ok: false, error: "track point refused: the track would sit outside its started/ended window or in the future — the point was not added" };
    }
    let totalNm = 0;
    for (let i = 1; i < candidate.length; i++) {
      const a = candidate[i - 1], b = candidate[i];
      const dLat = (b.lat - a.lat) * Math.PI / 180;
      const dLng = (b.lng - a.lng) * Math.PI / 180;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
      totalNm += 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h)))) * 0.539957;
    }
    track.totalDistanceNm = Math.round(totalNm * 100) / 100;
    track.points.push(point);
    if (altitudeFt !== null && (track.maxAltitudeFt === null || altitudeFt > track.maxAltitudeFt)) track.maxAltitudeFt = altitudeFt;
    if (groundSpeedKts !== null && (track.maxGroundSpeedKts === null || groundSpeedKts > track.maxGroundSpeedKts)) track.maxGroundSpeedKts = groundSpeedKts;
    saveAviationState();
    return { ok: true, result: { track } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "track-logs-end", (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const trackId = String(params.trackId || "");
    const track = ensureAvBucket(s, "trackLogs", userId).find(t => t.id === trackId);
    if (!track) return { ok: false, error: "track not found" };
    if (track.endedAt) return { ok: false, error: "track already ended" };
    if (!avDateTime(track.startedAt) || new Date(avDateTime(track.startedAt)).getTime() > Date.now()) {
      return { ok: false, error: "stored track start is malformed — the track was not ended over a poisoned start time" };
    }
    if (!kbProjectTrack(track)) {
      return { ok: false, error: "stored track is malformed, implies a teleport, sits outside its started/ended window, or is in the future — the track was not ended over poisoned track data" };
    }
    // Ending must keep the whole track inside its window: the
    // candidate ended track projects clean before anything mutates.
    const endedAt = new Date().toISOString();
    if (!kbProjectTrack({ ...track, endedAt })) {
      return { ok: false, error: "stored track points sit outside the window this end time would set — the track was not ended over poisoned track data" };
    }
    track.endedAt = endedAt;
    track.durationMin = Math.round((new Date(track.endedAt).getTime() - new Date(avDateTime(track.startedAt)).getTime()) / 60000);
    saveAviationState();
    return { ok: true, result: { track } };
  });

  // ── Briefing aggregator (METAR + TAF + PIREP + AIRMET + SIGMET) ──

  registerLensAction("aviation", "briefing-graphical", async (_ctx, _a, params = {}) => {
    if (!Array.isArray(params.icaos)) return { ok: false, error: "icaos array required" };
    const req = avStationRequest({ ids: params.icaos });
    const icaos = req.fetchList;
    if (icaos.length === 0) return { ok: false, error: "icaos array required" };
    // aviationweather.gov public API endpoints — no key required
    const fetchOne = async (url) => {
      try {
        const r = await globalThis.fetch(url);
        if (!r.ok) return null;
        return await r.json();
      } catch { return null; }
    };
    try {
      const [metars, tafs, pireps, airmets] = await Promise.all([
        fetchOne(`https://aviationweather.gov/api/data/metar?ids=${icaos.join(",")}&format=json`),
        fetchOne(`https://aviationweather.gov/api/data/taf?ids=${icaos.join(",")}&format=json`),
        fetchOne(`https://aviationweather.gov/api/data/pirep?bbox=24,-130,50,-66&format=json`),
        fetchOne(`https://aviationweather.gov/api/data/airsigmet?format=json`),
      ]);
      // Each list is validated and projected: a malformed entry
      // (numeric rawOb, garbage hazard) marks that part unavailable
      // by name — source payloads never pass through verbatim.
      const metarOk = Array.isArray(metars) && metars.every((m) => !avMetarProblem(m) && typeof m.rawOb === "string");
      const tafOk = Array.isArray(tafs) && tafs.every((t) => t && typeof t === "object" && !Array.isArray(t) && avIdent(t.icaoId, 5) && typeof t.rawTAF === "string");
      const pirepOk = Array.isArray(pireps) && pireps.every((x) => x && typeof x === "object" && !Array.isArray(x)
        && (x.rawOb == null || typeof x.rawOb === "string") && (x.icaoId == null || avIdent(x.icaoId, 5)));
      const airmetOk = Array.isArray(airmets) && airmets.every((x) => x && typeof x === "object" && !Array.isArray(x)
        && [x.hazard, x.severity, x.rawAirSigmet].every((v) => v == null || typeof v === "string"));
      // A fetched-but-malformed list refuses the briefing by name
      // (the external-malformed class); a list that could not be
      // fetched at all is named unavailable and the rest still read.
      const malformed = [
        ...(Array.isArray(metars) && !metarOk ? ["metars"] : []),
        ...(Array.isArray(tafs) && !tafOk ? ["tafs"] : []),
        ...(Array.isArray(pireps) && !pirepOk ? ["pireps"] : []),
        ...(Array.isArray(airmets) && !airmetOk ? ["airmets"] : []),
      ];
      if (malformed.length) return { ok: false, error: `briefing source returned malformed ${malformed.join(", ")} — no briefing was read from it; absence here is not absence of weather` };
      const unavailable = [
        ...(metarOk ? [] : ["metars"]), ...(tafOk ? [] : ["tafs"]),
        ...(pirepOk ? [] : ["pireps"]), ...(airmetOk ? [] : ["airmets"]),
      ];
      if (unavailable.length === 4) return { ok: false, error: "briefing source unavailable — absence here is not absence of weather" };
      const capped = (arr, cap) => Array.isArray(arr) ? { shown: Math.min(arr.length, cap), total: arr.length, truncated: Math.max(0, arr.length - cap) } : { shown: 0, total: 0, truncated: 0 };
      const counts = { metars: capped(metarOk ? metars : [], 30), tafs: capped(tafOk ? tafs : [], 30), pireps: capped(pirepOk ? pireps : [], 50), airmets: capped(airmetOk ? airmets : [], 30) };
      const truncNote = Object.entries(counts).filter(([, c]) => c.truncated > 0).map(([k, c]) => `${k}: showing ${c.shown} of ${c.total}`).join("; ");
      return {
        ok: true,
        result: {
          metars: metarOk ? metars.slice(0, 30).map((m) => {
            const invalidFields = avMetarInvalidFields(m);
            const cleanB = (field, value) => invalidFields.includes(field) ? null : value;
            return {
              icaoId: avIdent(m.icaoId, 5), rawOb: m.rawOb,
              reportTime: cleanB("reportTime", avTimestamp(m.reportTime)?.value ?? null),
              observedTime: avObsTime(m.obsTime),
              temp: cleanB("temp", avNum(m.temp)), dewp: cleanB("dewp", avNum(m.dewp)),
              wdir: cleanB("wdir", m.wdir === "VRB" ? null : avNum(m.wdir)), wspd: cleanB("wspd", avNum(m.wspd)), wgst: cleanB("wgst", avNum(m.wgst)),
              visib: cleanB("visib", m.visib ?? null), altim: cleanB("altim", avNum(m.altim)),
              invalidFields,
              fltCat: ["VFR", "MVFR", "IFR", "LIFR", "UNK"].includes(m.fltCat) ? m.fltCat : null,
            };
          }) : [],
          tafs: tafOk ? tafs.slice(0, 30).map((t) => {
            const invalidFields = avTafInvalidFields(t);
            const cleanB = (field, v) => invalidFields.includes(field) ? null : (avTimestamp(v)?.value ?? null);
            return {
              icaoId: avIdent(t.icaoId, 5), rawTAF: t.rawTAF,
              issueTime: cleanB("issueTime", t.issueTime),
              validTimeFrom: cleanB("validTimeFrom", t.validTimeFrom),
              validTimeTo: cleanB("validTimeTo", t.validTimeTo),
              invalidFields,
            };
          }) : [],
          pireps: pirepOk ? pireps.slice(0, 50).map((x) => ({
            icaoId: x.icaoId ? avIdent(x.icaoId, 5) : null,
            rawOb: typeof x.rawOb === "string" ? x.rawOb : null,
            reportTime: avTimestampBad(x.reportTime, 3600000) ? null : (avTimestamp(x.reportTime)?.value ?? null),
            invalidFields: avTimestampBad(x.reportTime, 3600000) ? ["reportTime"] : [],
          })) : [],
          airmets: airmetOk ? airmets.slice(0, 30).map((x) => ({
            hazard: typeof x.hazard === "string" ? x.hazard : null,
            severity: typeof x.severity === "string" ? x.severity : null,
            rawAirSigmet: typeof x.rawAirSigmet === "string" ? x.rawAirSigmet : null,
          })) : [],
          counts,
          requested: req.requested, truncatedStations: req.truncatedStations, invalidStations: req.invalidStations,
          unavailable,
          note: [avStationNote(req), truncNote ? `Briefing lists capped — ${truncNote}; the rest were not shown.` : "", unavailable.length ? `Unavailable or malformed: ${unavailable.join(", ")} — empty here does not mean none exist.` : ""].filter(Boolean).join(" ") || null,
          fetchedAt: new Date().toISOString(),
          source: "aviationweather.gov (NWS)",
        },
      };
    } catch (e) {
      return { ok: false, error: `briefing fetch failed: ${e?.message || "network"}` };
    }
  });

  // ── NOTAMs (FAA NOTAM API; requires key in production) ───────

  registerLensAction("aviation", "notams-fetch", async (_ctx, _a, params = {}) => {
    const icao = avIdent(params.icao, 5);
    if (!icao) return { ok: false, error: "icao required" };
    const apiKey = process.env.FAA_NOTAM_API_KEY;
    if (!apiKey) {
      return {
        ok: false,
        error: "FAA_NOTAM_API_KEY not configured. Register at https://api.faa.gov/ to receive a free key.",
      };
    }
    try {
      const r = await globalThis.fetch(`https://external-api.faa.gov/notamapi/v1/notams?icaoLocation=${encodeURIComponent(icao)}&pageSize=50`, {
        headers: { client_id: process.env.FAA_NOTAM_CLIENT_ID || "", client_secret: apiKey },
      });
      if (!r.ok) return { ok: false, error: `FAA NOTAM API ${r.status}` };
      const data = await r.json();
      if (!Array.isArray(data?.items)) return { ok: false, error: "FAA NOTAM API returned no item list — absence here is not no NOTAMs" };
      if (data.totalCount != null && (avNum(data.totalCount) === null || !Number.isInteger(avNum(data.totalCount)) || avNum(data.totalCount) < data.items.length)) {
        return { ok: false, error: "FAA NOTAM API returned a malformed total count — absence here is not no NOTAMs" };
      }
      if (data.items.some((x) => !x || typeof x !== "object" || Array.isArray(x))) {
        return { ok: false, error: "FAA NOTAM API returned malformed NOTAM entries — absence here is not no NOTAMs" };
      }
      return {
        ok: true,
        result: {
          icao,
          items: (Array.isArray(data.items) ? data.items : []).slice(0, 50),
          shown: Math.min(Array.isArray(data.items) ? data.items.length : 0, 50),
          totalCount: avNum(data.totalCount) ?? (Array.isArray(data.items) ? data.items.length : 0),
          source: "api.faa.gov (FAA NOTAM API)",
        },
      };
    } catch (e) {
      return { ok: false, error: `NOTAM fetch failed: ${e?.message || "network"}` };
    }
  });

  // ── Route advisor (suggest filed routes) ────────────────────

  registerLensAction("aviation", "route-advisor", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const from = avIdent(params.from, 5), to = avIdent(params.to, 5);
    const altitudeFt = params.altitudeFt == null ? null : avNum(params.altitudeFt);
    if (!from || !to) return { ok: false, error: "from and to ICAO required" };
    if (from === to) return { ok: false, error: "from and to must differ — a route to the same airport has no legs" };
    if (params.altitudeFt != null && (altitudeFt === null || altitudeFt < 0 || altitudeFt > 50000)) return { ok: false, error: "altitudeFt 0..50000" };
    // A supplied waypoint the advisor cannot read refuses by name —
    // never silently dropped from the route the pilot asked about
    // (route-plot already refused the same input).
    if (params.waypoints != null && (!Array.isArray(params.waypoints) || params.waypoints.length > 50)) {
      return { ok: false, error: "waypoints must be a list of at most 50 airport idents" };
    }
    const waypoints = Array.isArray(params.waypoints) ? params.waypoints.map((w) => avIdent(w, 5)) : [];
    if (waypoints.some((w) => !w)) return { ok: false, error: "waypoints must be airport idents — a waypoint that cannot be read was not dropped from the route" };
    if (new Set([from, ...waypoints, to]).size !== waypoints.length + 2) return { ok: false, error: "waypoints must not repeat the departure, destination, or each other" };
    // Surface routes from the user's prior logbook entries on the same city-pair
    const logbook = ensureAvBucket(s, "logbook", userId).map((e) => kbProjectLogbook(e)).filter(Boolean);
    const priorRoutes = logbook.filter(e => e.from === from && e.to === to);
    const uniqueRoutes = new Map();
    for (const e of priorRoutes) {
      const key = e.route.join("→");
      if (!uniqueRoutes.has(key)) uniqueRoutes.set(key, { route: e.route, flownCount: 0, avgHours: 0 });
      const r = uniqueRoutes.get(key);
      r.flownCount++;
      r.avgHours = (r.avgHours * (r.flownCount - 1) + e.totalHours) / r.flownCount;
    }
    // The advisor has no airport-database check: an ident that is
    // not in the pilot's own records is unverified and named as
    // such — an unknown waypoint never reads as a checked route.
    const recordedIdents = new Set();
    for (const e of logbook) { recordedIdents.add(e.from); recordedIdents.add(e.to); for (const r of e.route) recordedIdents.add(r); }
    for (const pl of kbPlans(s, userId).map((x) => kbProjectPlan(x)).filter(Boolean)) {
      recordedIdents.add(pl.from); recordedIdents.add(pl.to);
      for (const w of pl.waypoints) recordedIdents.add(w);
      for (const a of pl.alternates) recordedIdents.add(a);
    }
    const unverifiedWaypoints = waypoints.filter((w) => !recordedIdents.has(w));
    const unverifiedIdents = [from, ...waypoints, to].filter((w) => !recordedIdents.has(w));
    const suggestions = [
      ...(waypoints.length ? [{ route: [from, ...waypoints, to], rationale: `Via ${waypoints.join(", ")} as supplied${unverifiedWaypoints.length ? ` — unverified waypoint ident(s): ${unverifiedWaypoints.join(", ")} (not in your records; the advisor does not check idents against an airport database)` : ""}`, flownCount: 0, altitudeFt, unverifiedWaypoints }] : []),
      { route: [from, to], rationale: "Direct", flownCount: 0, altitudeFt },
      ...Array.from(uniqueRoutes.values()).map(r => ({
        route: r.route,
        rationale: `Flown ${r.flownCount}× before · avg ${r.avgHours.toFixed(1)}h`,
        flownCount: r.flownCount,
        altitudeFt,
      })),
    ];
    return { ok: true, result: { from, to, suggestions, altitudeFt, unverifiedWaypoints, unverifiedIdents, note: unverifiedIdents.length ? `Unverified ident(s): ${unverifiedIdents.join(", ")} — not in your records, and the advisor does not check idents against an airport database. Verify each ident before flight.` : null } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Live flight tracking (FlightAware-shape) ────────────────

  registerLensAction("aviation", "live-flights-tracked", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const rawWatched = ensureAvBucket(s, "watchedFlights", userId);
    const flights = rawWatched.map((w) => kbProjectWatched(w)).filter(Boolean);
    return { ok: true, result: { flights, excludedInvalidWatched: rawWatched.length - flights.length } };
  });

  registerLensAction("aviation", "live-flights-watch", (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const ident = avText(params.ident, 12)?.toUpperCase() || "";
    if (!/^[A-Z0-9-]{2,12}$/.test(ident)) return { ok: false, error: "ident (callsign or tail) required" };
    const watched = ensureAvBucket(s, "watchedFlights", userId);
    if (watched.find(w => w.ident === ident)) return { ok: false, error: "already watching" };
    watched.push({
      id: uidAv("watch"), ident,
      addedAt: new Date().toISOString(),
      lastSeenAt: null,
      lastPosition: null,
    });
    saveAviationState();
    return { ok: true, result: { ident, watched: true } };
  });

  registerLensAction("aviation", "live-flights-unwatch", (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const ident = (avText(params.ident, 12) || "").toUpperCase();
    const watched = ensureAvBucket(s, "watchedFlights", userId);
    const idx = watched.findIndex(w => w.ident === ident);
    if (idx < 0) return { ok: false, error: "not watching" };
    watched.splice(idx, 1);
    saveAviationState();
    return { ok: true, result: { ident, removed: true } };
  });

  // ── Fuel stops calculator ───────────────────────────────────

  registerLensAction("aviation", "fuel-stops-calc", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const aircraftId = String(params.aircraftId || "");
    const totalDistanceNm = avNum(params.totalDistanceNm);
    const _rg = params.reserveGal == null ? null : avNum(params.reserveGal);
    const _rm = params.reserveMinutes == null ? null : avNum(params.reserveMinutes);
    if (!aircraftId || totalDistanceNm === null || totalDistanceNm <= 0 || totalDistanceNm > 20000) return { ok: false, error: "aircraftId and totalDistanceNm (0-20000) required" };
    if ((params.reserveGal != null && (_rg === null || _rg < 0)) || (params.reserveMinutes != null && (_rm === null || _rm < 0 || _rm > 1440))) {
      return { ok: false, error: "reserve must be non-negative (minutes at most 1440)" };
    }
    const ac = ensureAvBucket(s, "aircraft", userId).find(a => a.id === aircraftId);
    if (!ac) return { ok: false, error: "aircraft not found" };
    const inCap = (v, cap) => { const n = avNum(v); return n !== null && n > 0 && n <= cap ? n : null; };
    const cruiseKts = inCap(ac.cruiseKts, AIRCRAFT_CAPS.cruiseKts);
    const burnGph = inCap(ac.fuelBurnGph, AIRCRAFT_CAPS.fuelBurnGph);
    const capacityGal = inCap(ac.fuelCapacityGal, AIRCRAFT_CAPS.fuelCapacityGal);
    const reserveGal = _rg !== null ? _rg : (_rm !== null && burnGph ? Math.round(burnGph * _rm / 60 * 10) / 10 : null);
    const _miss = [...(cruiseKts ? [] : ["aircraft.cruiseKts"]), ...(burnGph ? [] : ["aircraft.fuelBurnGph"]), ...(capacityGal ? [] : ["aircraft.fuelCapacityGal"]), ...(reserveGal === null ? ["reserveGal or reserveMinutes"] : [])];
    if (_miss.length) return notComputed(_miss, "Fuel planning needs the aircraft's cruise speed, fuel burn and capacity, plus a reserve (gal, or minutes — 14 CFR 91.151: 30 min day VFR / 45 min night). Nothing is assumed (previously 110 kt / 8 gph / 5 gal).");
    if (reserveGal >= capacityGal) return notComputed(["usable fuel"], "Reserve meets or exceeds fuel capacity — no usable fuel remains for a leg, so stops are not computed (never zero stops).");
    const usableGal = capacityGal - reserveGal;
    const enduranceHr = burnGph > 0 ? usableGal / burnGph : 0;
    const maxLegNm = enduranceHr * cruiseKts;
    const totalTimeHr = totalDistanceNm / cruiseKts;
    const totalFuelGal = totalTimeHr * burnGph + reserveGal;
    const stops = maxLegNm > 0 ? Math.max(0, Math.ceil(totalDistanceNm / maxLegNm) - 1) : 0;
    return {
      ok: true,
      result: {
        totalDistanceNm,
        totalTimeHr: Math.round(totalTimeHr * 10) / 10,
        totalFuelGal: Math.round(totalFuelGal * 10) / 10,
        maxLegNm: Math.round(maxLegNm),
        fuelStopsRequired: stops,
        reserveGal,
        cruiseKts, fuelBurnGph: burnGph,
        usableFuelGal: usableGal,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Dashboard summary (AvShell data source) ─────────────────

  registerLensAction("aviation", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const aircraftRaw = ensureAvBucket(s, "aircraft", userId);
    const logbookRaw = ensureAvBucket(s, "logbook", userId);
    const tracksRaw = ensureAvBucket(s, "trackLogs", userId);
    const plansRaw = s.plans?.get(userId) ? Array.from(s.plans.get(userId).values()) : [];
    const watchedRaw = s.watchedFlights?.get(userId) || [];
    // Counts run over projection-clean records only; poisoned
    // stored records are excluded and named, never counted as
    // real aircraft/plans/flights or silently dropped.
    const aircraft = aircraftRaw.map(kbProjectAircraft).filter(Boolean);
    const logbook = logbookRaw.map((e) => kbProjectLogbook(e)).filter(Boolean);
    const tracks = tracksRaw.map(kbProjectTrack).filter(Boolean);
    const plans = plansRaw.map((p) => kbProjectPlan(p)).filter(Boolean);
    const watched = watchedRaw.map((w) => kbProjectWatched(w)).filter(Boolean);
    const totalHours = Math.round(logbook.reduce((s, e) => s + e.totalHours, 0) * 10) / 10;
    const last30 = Date.now() - 30 * 86400000;
    const hours30d = Math.round(logbook.filter(e => { const t = new Date(e.date).getTime(); return t > last30 && t <= Date.now(); }).reduce((s, e) => s + e.totalHours, 0) * 10) / 10;
    return {
      ok: true,
      result: {
        aircraftCount: aircraft.length,
        totalHours,
        hours30d,
        totalFlights: logbook.length,
        savedPlanCount: plans.filter((pl) => pl.status !== "draft").length,
        draftPlanCount: plans.filter((pl) => pl.status === "draft").length,
        activeTracks: tracks.filter(t => !t.endedAt).length,
        completedTracks: tracks.filter(t => t.endedAt).length,
        watchedFlights: watched.length,
        excludedInvalidAircraft: aircraftRaw.length - aircraft.length,
        excludedInvalidLogbook: logbookRaw.length - logbook.length,
        excludedInvalidTracks: tracksRaw.length - tracks.length,
        excludedInvalidPlans: plansRaw.length - plans.length,
        excludedInvalidWatched: watchedRaw.length - watched.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "feed", async (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const STATE = globalThis._concordSTATE; if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!STATE.aviationLens) STATE.aviationLens = {};
    if (!(STATE.aviationLens.feedSeen instanceof Set)) STATE.aviationLens.feedSeen = new Set();
    const seen = STATE.aviationLens.feedSeen;
    const limitRaw = params.limit == null ? 10 : avNum(params.limit);
    if (limitRaw === null || !Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 20) return { ok: false, error: "limit must be a whole number 1-20" };
    const limit = limitRaw;
    try {
      const r = await fetch("https://opensky-network.org/api/states/all");
      if (!r.ok) return { ok: false, error: `opensky ${r.status}` };
      const data = await r.json();
      if (!Array.isArray(data?.states)) return { ok: false, error: "opensky returned no state list — nothing was ingested" };
      const validState = (st) => Array.isArray(st) && typeof st[0] === "string" && st[0].trim()
        && typeof st[1] === "string" && st[1].trim() && avCoords({ lat: st[6], lng: st[5] })
        && (st[2] == null || typeof st[2] === "string")
        && !avBadNum(st[7], -1000, 30000) && !avBadNum(st[9], 0, 1500);
      const excludedMalformedStates = data.states.filter((st) => !validState(st)).length;
      const states = data.states.filter(validState).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const st of states) {
        const callsign = String(st[1] || "").trim();
        const key = `${st[0]}-${data.time}`;
        if (seen.has(key)) { skipped++; continue; }
        const title = `Flight ${callsign} (${st[2] || "?"})`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\nICAO24: ${st[0]}\nAltitude: ${st[7] != null ? Math.round(st[7]) + " m" : "?"}\nVelocity: ${st[9] != null ? Math.round(st[9]) + " m/s" : "?"}\nPosition: ${st[6]}, ${st[5]}`,
          tags: ["aviation", "feed", "flight", "opensky"],
          source: "opensky-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { icao24: st[0], callsign, originCountry: st[2], lat: st[6], lon: st[5], altitude: st[7] },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); seen.add(key); }
      }
      if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } }
      return { ok: true, result: { ingested, skipped, excludedMalformedStates, source: "opensky-network", dtuIds } };
    } catch (e) { return { ok: false, error: `opensky unreachable: ${e instanceof Error ? e.message : String(e)}` }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  ForeFlight feature-parity backlog — visual core + EFB tooling
  //  (moving map, route plotting, weather radar overlay, ATC filing,
  //   approach plates, endorsements, synthetic-vision attitude)
  // ═══════════════════════════════════════════════════════════════════

  // ── 1. Moving-map chart catalog (sectional / IFR-low / IFR-high) ──
  //
  // FAA publishes the Digital Aeronautical Chart catalog as a public,
  // keyless XML index. We surface it as a structured list so the client
  // moving-map can offer real, current chart editions as tile/overlay
  // sources. No fabricated data — every entry is a live FAA edition.

  registerLensAction("aviation", "chart-catalog", async (_ctx, _a, params = {}) => {
    const kind = String(params.kind || "all").toLowerCase();
    const VALID = ["all", "sectional", "ifr_low", "ifr_high", "terminal"];
    if (!VALID.includes(kind)) return { ok: false, error: `kind must be one of ${VALID.join(", ")}` };
    try {
      const _url = "https://external-api.faa.gov/apra/vfr/sectional/chart?edition=current&format=tiff&geoname=";
      // FAA chart-API requires a key; the keyless public path is the
      // chart-currency catalog hosted by aeronav. Use the public
      // chart-supplement currency JSON (no key) for edition dates.
      const r = await globalThis.fetch("https://soa.smext.faa.gov/apra/vfr/sectional/chart?edition=current&format=tiff");
      let editions = [];
      let editionsState = "unavailable";
      if (r && r.ok) {
        try {
          const data = await r.json();
          if (!Array.isArray(data?.edition) || data.edition.some((e) => !e || typeof e !== "object" || Array.isArray(e)
            || [e.geoname, e.chart, e.editionName, e.edition_name, e.editionDate, e.edition_date].some((v) => v != null && typeof v !== "string")
            || ((e.editionDate ?? e.edition_date) != null && (e.editionDate ?? e.edition_date) !== "" && !avLooseDateOk(e.editionDate ?? e.edition_date))
            || avBadNum(e.editionNumber ?? e.edition_number, 0, 100000))) {
            editionsState = "malformed";
          } else {
            editionsState = "ok";
            editions = data.edition.map((e) => ({
              name: avStr(e.geoname, 120) || avStr(e.chart, 120) || "",
              editionName: avStr(e.editionName, 120) || avStr(e.edition_name, 120) || "",
              editionDate: avStr(e.editionDate, 40) || avStr(e.edition_date, 40) || "",
              editionNumber: avNum(e.editionNumber ?? e.edition_number),
            }));
          }
        } catch (_e) { editions = []; editionsState = "malformed"; }
      }
      // Chart layer definitions the moving map can render. These are
      // descriptors, not data — the renderer draws from live tiles/WMS.
      const layers = [
        { id: "sectional", label: "VFR Sectional", scale: "1:500,000", category: "sectional",
          wms: "https://wms.chartbundle.com/wms", layer: "sec", visible: kind === "all" || kind === "sectional" },
        { id: "ifr_low", label: "IFR Low Enroute", scale: "varies", category: "ifr_low",
          wms: "https://wms.chartbundle.com/wms", layer: "enrl", visible: kind === "all" || kind === "ifr_low" },
        { id: "ifr_high", label: "IFR High Enroute", scale: "varies", category: "ifr_high",
          wms: "https://wms.chartbundle.com/wms", layer: "enrh", visible: kind === "all" || kind === "ifr_high" },
        { id: "terminal", label: "Terminal Area Chart", scale: "1:250,000", category: "terminal",
          wms: "https://wms.chartbundle.com/wms", layer: "tac", visible: kind === "all" || kind === "terminal" },
      ];
      return {
        ok: true,
        result: {
          kind,
          layers: kind === "all" ? layers : layers.filter((l) => l.category === kind),
          editions,
          source: "FAA Aeronav / ChartBundle WMS",
          fetchedAt: nowIsoAv(),
          editionsState,
          note: editions.length
            ? "Layer descriptors plus the edition entries returned by the FAA index at fetch time; verify currency on official charts before flight."
            : editionsState === "ok"
              ? "Edition index returned no entries — layer descriptors only. This is not a current-edition confirmation."
              : `Edition index ${editionsState} — layer descriptors only. This is not a current-edition confirmation.`,
        },
      };
    } catch (e) {
      // Catalog is best-effort; still return the layer descriptors so the
      // moving map works even if the edition index is unreachable.
      return {
        ok: true,
        result: {
          kind,
          layers: [
            { id: "sectional", label: "VFR Sectional", scale: "1:500,000", category: "sectional", wms: "https://wms.chartbundle.com/wms", layer: "sec", visible: true },
            { id: "ifr_low", label: "IFR Low Enroute", scale: "varies", category: "ifr_low", wms: "https://wms.chartbundle.com/wms", layer: "enrl", visible: false },
            { id: "ifr_high", label: "IFR High Enroute", scale: "varies", category: "ifr_high", wms: "https://wms.chartbundle.com/wms", layer: "enrh", visible: false },
          ],
          editions: [],
          source: "ChartBundle WMS",
          note: `Edition index unreachable (${e?.message || "network"}); layer descriptors still available.`,
        },
      };
    }
  });

  // ── 2. Visual route plotting — resolve a plan into mappable legs ──
  //
  // Takes a plan id (or from/to/waypoints) and returns geo-coordinates
  // for every leg endpoint plus per-leg bearing + distance, so the
  // moving map can draw the magenta route line. Coordinates come from
  // the live FAA airport DB (aviationapi.com). Nothing fabricated.

  registerLensAction("aviation", "route-plot", async (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    let from, to, waypoints;
    if (params.planId) {
      const map = s.plans.get(userId);
      const plan = map?.get(String(params.planId));
      if (!plan) return { ok: false, error: "plan not found" };
      if (plan.status === "draft") return { ok: false, error: "draft plans draw no route line — save the plan first" };
      from = avIdent(plan.from, 5); to = avIdent(plan.to, 5);
      if (!from || !to) return { ok: false, error: "stored plan endpoints are malformed — the route was not plotted" };
      if (plan.waypoints != null && (!Array.isArray(plan.waypoints) || plan.waypoints.length > 50 || plan.waypoints.some((w) => !avIdent(w, 5)))) {
        return { ok: false, error: "stored plan waypoints are malformed — the route was not plotted over dropped waypoints" };
      }
      waypoints = (plan.waypoints || []).map((w) => avIdent(w, 5));
    } else {
      from = avIdent(params.from, 5); to = avIdent(params.to, 5);
      if (params.waypoints != null && (!Array.isArray(params.waypoints) || params.waypoints.length > 50)) {
        return { ok: false, error: "waypoints must be a list of at most 50 airport idents — the route was not plotted over dropped waypoints" };
      }
      waypoints = Array.isArray(params.waypoints) ? params.waypoints.map((w) => avIdent(w, 5)) : [];
      if (waypoints.some((w) => !w)) return { ok: false, error: "waypoints must be airport idents" };
    }
    if (!from || !to) return { ok: false, error: "planId, or from + to required" };
    if (from === to && waypoints.length === 0) return { ok: false, error: "from and to must differ — a route to the same airport has no legs" };
    if (new Set(waypoints).size !== waypoints.length || (from !== to && (waypoints.includes(from) || waypoints.includes(to)))) {
      return { ok: false, error: "waypoints must not repeat the departure, destination, or each other — the route was not plotted over a repeated leg" };
    }
    const idents = [from, ...waypoints, to];
    async function coordsFor(ident) {
      try {
        const r = await globalThis.fetch(`https://api.aviationapi.com/v1/airports?apt=${encodeURIComponent(ident)}`);
        if (!r.ok) return null;
        const data = await r.json();
        const rec = data?.[ident]?.[0];
        if (!rec) return null;
        const coords = avCoords({ lat: rec.latitude_decimal ?? rec.latitude, lng: rec.longitude_decimal ?? rec.longitude });
        if (!coords) return null;
        return { ident, ...coords, name: avStr(rec.facility_name || rec.name, 120) || ident };
      } catch (_e) { return null; }
    }
    const resolved = await Promise.all(idents.map(coordsFor));
    const points = [];
    for (let i = 0; i < resolved.length; i++) {
      if (resolved[i]) points.push(resolved[i]);
      else points.push({ ident: idents[i], lat: null, lng: null, name: idents[i], unresolved: true });
    }
    function gc(a, b) {
      const R = 3440.065;
      const la1 = a.lat * Math.PI / 180, la2 = b.lat * Math.PI / 180;
      const dLa = la2 - la1, dLn = (b.lng - a.lng) * Math.PI / 180;
      const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLn / 2) ** 2;
      const dist = 2 * R * Math.asin(Math.sqrt(h));
      const y = Math.sin(dLn) * Math.cos(la2);
      const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLn);
      let brg = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
      return { distance_nm: Math.round(dist * 10) / 10, bearing_deg: Math.round(brg), bearingBasis: "initial true bearing, great-circle" };
    }
    const legs = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      if (a.lat != null && b.lat != null) {
        const m = gc(a, b);
        total += m.distance_nm;
        legs.push({ from: a.ident, to: b.ident, ...m });
      } else {
        legs.push({ from: a.ident, to: b.ident, distance_nm: null, bearing_deg: null, unresolved: true });
      }
    }
    return {
      ok: true,
      result: {
        points, legs,
        totalDistance_nm: points.some((p) => p.unresolved) ? null : Math.round(total * 10) / 10,
        unresolvedIdents: points.filter((p) => p.unresolved).map((p) => p.ident),
        resolvedCount: points.filter((p) => !p.unresolved).length,
        source: "aviationapi.com (FAA NASR)",
      },
    };
  });

  // ── 2b. Active TFRs + airspace alerts overlay ──────────────────
  //
  // FAA publishes active TFRs at tfr.faa.gov. The machine-readable
  // ATCSCC NAS-status feed is keyless. We surface active TFRs so the
  // moving map can render restricted-area polygons / markers.

  registerLensAction("aviation", "airspace-tfrs", async (_ctx, _a, _params = {}) => {
    try {
      // FAA NOTAM-based TFR list (keyless JSON mirror at tfr.faa.gov)
      const r = await globalThis.fetch("https://tfr.faa.gov/tfrapi/exportTfrList");
      if (!r || !r.ok) return { ok: false, error: `tfr.faa.gov ${r ? r.status : "unreachable"}` };
      const data = await r.json();
      const list = Array.isArray(data) ? data : (Array.isArray(data?.tfrList) ? data.tfrList : Array.isArray(data?.list) ? data.list : null);
      if (!list) return { ok: false, error: "tfr.faa.gov returned no TFR list — absence here is not empty sky" };
      if (list.some((x) => !x || typeof x !== "object" || Array.isArray(x)
        || [x.notam_id, x.notamId, x.id, x.type, x.description, x.txt_desc, x.facility, x.state, x.creation_date, x.creationDate]
          .some((v) => v != null && typeof v !== "string")
        || ((x.creation_date ?? x.creationDate) != null && (x.creation_date ?? x.creationDate) !== "" && !avLooseDateOk(x.creation_date ?? x.creationDate)))) {
        return { ok: false, error: "tfr.faa.gov returned a malformed TFR list — absence here is not empty sky" };
      }
      const tfrs = list.slice(0, 200).map((t) => ({
        notamId: avStr(t.notam_id, 40) || avStr(t.notamId, 40) || avStr(t.id, 40) || "",
        type: avStr(t.type, 40) || "TFR",
        description: avStr(t.description, 500) || avStr(t.txt_desc, 500) || "",
        facility: avStr(t.facility, 80) || "",
        state: avStr(t.state, 40) || "",
        creationDate: avStr(t.creation_date, 40) || avStr(t.creationDate, 40) || "",
        url: avStr(t.notam_id, 40) ? `https://tfr.faa.gov/save_pages/detail_${avStr(t.notam_id, 40).replace(/\//g, "_")}.html` : "",
      }));
      return { ok: true, result: { tfrs, count: list.length, shown: tfrs.length, fetchedAt: nowIsoAv(), source: "tfr.faa.gov" } };
    } catch (e) {
      return { ok: false, error: `TFR fetch failed: ${e?.message || "network"}` };
    }
  });

  // ── 3. Weather radar + winds-aloft overlay ─────────────────────
  //
  // Two keyless sources: NWS RIDGE composite reflectivity (radar WMS
  // descriptor) and Open-Meteo for winds-aloft at requested levels.

  registerLensAction("aviation", "wx-overlay", async (_ctx, _a, params = {}) => {
    const coords = avCoords(params);
    if (!coords) return { ok: false, error: "lat and lng required (-90..90 / -180..180)" };
    const { lat, lng } = coords;
    // Winds aloft: Open-Meteo provides geopotential-level wind speed/dir.
    // Standard cruising pressure levels for GA/turbine ops.
    const levels = [
      { hpa: 850, approxFt: 5000 }, { hpa: 700, approxFt: 10000 },
      { hpa: 500, approxFt: 18000 }, { hpa: 300, approxFt: 30000 },
    ];
    const windsAloft = [];
    let validTime = null;
    try {
      const vars = levels.map((l) => `windspeed_${l.hpa}hPa,winddirection_${l.hpa}hPa,temperature_${l.hpa}hPa`).join(",");
      const wx = await getForecast({ lat, lon: lng, params: { hourly: vars, forecast_days: 2, windspeed_unit: "kn", timezone: "UTC" } });
      if (wx.ok) {
        const h = wx.data?.hourly || {};
        const times = Array.isArray(h.time) ? h.time : [];
        let idx = 0;
        for (let i = 0; i < times.length; i++) { if (new Date(`${times[i]}Z`).getTime() <= Date.now()) idx = i; }
        // A garbage model time is unavailable, never a sourced
        // valid time returned verbatim.
        validTime = times[idx] && avDateTime(`${times[idx]}Z`) ? `${times[idx]}Z` : null;
        if (times.length && !validTime) throw new Error("model valid time malformed");
        for (const l of levels) {
          const spd = avNum(h[`windspeed_${l.hpa}hPa`]?.[idx]);
          const dir = avNum(h[`winddirection_${l.hpa}hPa`]?.[idx]);
          const tmp = avNum(h[`temperature_${l.hpa}hPa`]?.[idx]);
          windsAloft.push({
            level_hpa: l.hpa,
            altitude_ft: l.approxFt,
            windSpeed_kt: spd !== null && spd >= 0 && spd <= 400 ? spd : null,
            windDir_deg: dir !== null && dir >= 0 && dir <= 360 ? dir : null,
            temp_c: tmp !== null && tmp >= -100 && tmp <= 60 ? tmp : null,
          });
        }
      }
    } catch (_e) { /* winds aloft best-effort */ }
    return {
      ok: true,
      result: {
        center: { lat, lng },
        windsAloft,
        windsValidTime: validTime,
        windsUnavailable: windsAloft.length === 0 || windsAloft.every((w) => w.windSpeed_kt === null && w.windDir_deg === null && w.temp_c === null)
          ? "Model winds aloft unavailable or malformed — empty here is not calm air." : null,
        radarLayer: {
          id: "nws_radar",
          label: "NWS Composite Reflectivity",
          wms: "https://opengeo.ncep.noaa.gov/geoserver/conus/conus_cref_qcd/ows",
          layer: "conus_cref_qcd",
          format: "image/png",
          note: "NWS NCEP keyless WMS — base reflectivity mosaic.",
        },
        fetchedAt: nowIsoAv(),
        source: "Open-Meteo (winds aloft) + NWS NCEP (radar)",
      },
    };
  });

  // ── 4. Flight plan filing (simulated DUATS / ICAO filing) ──────
  //
  // No keyless real ATC-filing endpoint exists for civilian use, so we
  // implement a deterministic DUATS-style filing record keyed to a real
  // saved plan: validates the plan, assigns a confirmation, tracks
  // status transitions (filed → activated → closed). All data is the
  // user's own plan — no fabricated flights.

  registerLensAction("aviation", "plan-file", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const planId = String(params.planId || "");
    const map = s.plans.get(userId);
    const plan = map?.get(planId);
    if (!plan) return { ok: false, error: "plan not found" };
    if (plan.status === "draft") return { ok: false, error: "draft plans cannot be rehearsed as filings — save the plan first" };
    const planProj = kbProjectPlan(plan);
    if (!planProj) return { ok: false, error: "stored plan is malformed — no filing rehearsal was recorded over it" };
    if (!["VFR", "IFR"].includes(params.flightRules)) return { ok: false, error: "flightRules must be VFR or IFR" };
    const flightRules = params.flightRules;
    // Strict departure: a real HHMM Zulu clock or a real ISO
    // date/time (avDateTime). Impossible values — 2030-02-30,
    // 2460Z, 2360Z — refuse; JS Date roll-over never files them.
    const departureTime = typeof params.departureTime === "string" ? params.departureTime.trim() : "";
    const depValid = departureTime.length <= 40
      && (/^([01]\d|2[0-3])[0-5]\dZ$/.test(departureTime) || Boolean(avDateTime(departureTime)));
    if (!departureTime || !depValid) return { ok: false, error: "departureTime required (a real ISO date/time or HHMM Zulu)" };
    // The pilot name is checked for rehearsal completeness and then
    // discarded — never stored on the filing record, never returned.
    const pilotNamePresent = Boolean(avStr(params.pilotName, 120));
    const soulsRaw = avNum(params.soulsOnBoard);
    if (soulsRaw === null || !Number.isInteger(soulsRaw) || soulsRaw < 1 || soulsRaw > 1000) return { ok: false, error: "soulsOnBoard must be a whole number 1-1000" };
    const soulsOnBoard = soulsRaw;
    if (!pilotNamePresent) return { ok: false, error: "pilotName required for filing rehearsal" };
    // A plan whose aircraft no longer exists is a ghost reference:
    // the rehearsal refuses by name instead of filing clean.
    if (planProj.aircraftId && !ensureAvBucket(s, "aircraft", userId).some((a) => a.id === planProj.aircraftId)) {
      return { ok: false, error: "plan aircraft record no longer exists — no filing rehearsal was recorded over a ghost aircraft reference; delete or recreate the plan" };
    }
    // Filing-quality validation
    const issues = [];
    if (!planProj.distance_nm) issues.push("route distance unresolved — verify departure/destination idents");
    if (!planProj.alternates.length && flightRules === "IFR") issues.push("IFR plan has no alternate filed");
    if (planProj.alternates.length) issues.push(`estimated burn covers the route to ${planProj.to} only — fuel to alternate ${planProj.alternates.join(", ")} is not included in the estimate`);
    if (planProj.fuelGallons === null) issues.push("fuel on board not specified");
    else if (planProj.fuelGallons <= 0) issues.push("insufficient fuel: fuel on board is 0 gal");
    issues.push(...kbWithFuelIssues(planProj, s, userId).fuelIssues.filter((i) => !issues.includes(i)));
    if (planProj.fuelGallons !== null && planProj.fuelGallons > 0 && planProj.estFuelBurn_gal === null && planProj.distance_nm) {
      issues.push("fuel sufficiency could not be checked — estimated burn is not computed (tas/fuelBurnGph missing)");
    }
    if (!s.flightFilings) s.flightFilings = new Map();
    if (!s.flightFilings.has(userId)) s.flightFilings.set(userId, []);
    const confirmation = `CC${Date.now().toString(36).toUpperCase().slice(-7)}`;
    const filing = {
      id: nextAvId("file"),
      planId, confirmation, flightRules, departureTime,
      soulsOnBoard,
      from: planProj.from, to: planProj.to,
      route: [planProj.from, ...planProj.waypoints, planProj.to],
      alternates: planProj.alternates,
      altitude: planProj.altitude, tas: planProj.tas,
      ete_minutes: planProj.ete_minutes,
      fuelGallons: planProj.fuelGallons,
      status: "filed",
      validationIssues: issues,
      filedAt: nowIsoAv(),
      activatedAt: null,
      closedAt: null,
      history: [{ status: "filed", at: nowIsoAv() }],
    };
    s.flightFilings.get(userId).push(filing);
    saveAviationState();
    return { ok: true, result: { filing: { ...filing, statusWords: "Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord." }, note: "Rehearsal recorded locally — NOT filed with ATC." } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "plan-filings-list", (ctx, _a, _params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const rawFilings = s.flightFilings?.get(userId) || [];
    const planIds = new Set(kbPlans(s, userId).map((pl) => pl?.id));
    const filings = rawFilings
      .filter((f) => f && typeof f === "object" && ["filed", "activated", "closed", "cancelled"].includes(f.status))
      .slice().reverse()
      .map((f) => ({ ...avStripSecrets(f), planRecordPresent: planIds.has(f.planId), statusWords: "Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord." }));
    return { ok: true, result: { filings, excludedInvalidFilings: rawFilings.length - filings.length } };
  });

  registerLensAction("aviation", "plan-filing-update", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const status = String(params.status || "");
    const TRANSITIONS = { filed: ["activated", "cancelled"], activated: ["closed"], closed: [], cancelled: [] };
    const filing = (s.flightFilings?.get(userId) || []).find((f) => f.id === id);
    if (!filing) return { ok: false, error: "filing not found" };
    if (!TRANSITIONS[filing.status]?.includes(status)) {
      return { ok: false, error: `cannot transition ${filing.status} → ${status}` };
    }
    if (filing.history != null && !Array.isArray(filing.history)) return { ok: false, error: "filing history is malformed — the filing was not updated over it" };
    filing.status = status;
    if (status === "activated") filing.activatedAt = nowIsoAv();
    if (status === "closed") filing.closedAt = nowIsoAv();
    if (!Array.isArray(filing.history)) filing.history = [];
    filing.history.push({ status, at: nowIsoAv() });
    saveAviationState();
    return { ok: true, result: { filing: { ...avStripSecrets(filing), statusWords: "Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord." } } };
  });

  // ── 5. Approach-plate / airport-diagram viewer ─────────────────
  //
  // aviationapi.com exposes the FAA d-TPP (Terminal Procedures) chart
  // index — the real list of every published approach plate, SID, STAR,
  // and airport diagram with direct FAA PDF links. Fully keyless.

  registerLensAction("aviation", "approach-plates", async (_ctx, _a, params = {}) => {
    const apt = avIdent(params.apt, 5);
    if (!apt) return { ok: false, error: "apt required (e.g. KSFO)" };
    try {
      const r = await globalThis.fetch(`https://api.aviationapi.com/v1/charts?apt=${encodeURIComponent(apt)}`);
      if (!r || !r.ok) return { ok: false, error: `aviationapi.com ${r ? r.status : "unreachable"}` };
      const data = await r.json();
      // The chart list arrives keyed by ident (or as a charts list);
      // anything else is malformed/unavailable — never read as "no
      // published procedures". Only a genuine empty list is absence.
      const records = Array.isArray(data) ? data
        : data && typeof data === "object" && apt in data ? data[apt]
        : data && typeof data === "object" && "charts" in data ? data.charts
        : undefined;
      if (!Array.isArray(records)) {
        return { ok: false, error: `aviationapi.com returned malformed terminal procedures for ${apt} (no chart list) — plates unavailable, not none published` };
      }
      if (records.length === 0) {
        return { ok: false, error: `no published terminal procedures for ${apt}` };
      }
      if (records.some((c) => !c || typeof c !== "object" || Array.isArray(c)
        || typeof (c.chart_name ?? c.chart) !== "string" || !(c.chart_name ?? c.chart).trim()
        || (c.chart_name ?? c.chart).trim().length > 160
        || [c.chart_code].some((v) => v != null && (typeof v !== "string" || v.length > 80))
        || (c.pdf_name != null && (typeof c.pdf_name !== "string" || !/^[\w][\w.-]{0,79}$/.test(c.pdf_name) || c.pdf_name.includes("..")))
        || [c.cycle, c.chart_cycle, c.effective_cycle].some((v) => v != null && (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(v) || /\.pdf$/i.test(v)))
        || (c.pdf_path != null && (typeof c.pdf_path !== "string" || !/^(https:\/\/[\w.-]+\/[\w./%~-]*|[\w][\w./-]*)$/.test(c.pdf_path))))) {
        return { ok: false, error: `aviationapi.com returned malformed terminal procedures for ${apt} — no plates were read from it` };
      }
      const classify = (name) => {
        const n = String(name || "").toUpperCase();
        if (n.includes("AIRPORT DIAGRAM") || n.includes("APD")) return "airport_diagram";
        if (n.startsWith("ILS") || n.startsWith("RNAV") || n.startsWith("VOR") || n.startsWith("LOC") || n.startsWith("GPS") || n.includes("APPROACH")) return "approach";
        if (n.includes("DEPARTURE") || n.includes("SID")) return "departure";
        if (n.includes("ARRIVAL") || n.includes("STAR")) return "arrival";
        if (n.includes("MIN") || n.includes("TAKEOFF")) return "minimums";
        return "other";
      };
      const charts = records.map((c) => ({
        name: avStr(c.chart_name, 160) || avStr(c.chart, 160) || "",
        code: avStr(c.chart_code, 40) || "",
        category: classify(c.chart_name ?? c.chart),
        pdfUrl: typeof c.pdf_path === "string" && c.pdf_path ? (c.pdf_path.startsWith("http") ? c.pdf_path : `https://aeronav.faa.gov/d-tpp/${c.pdf_path}`) : "",
        // pdf_name is the plate file name, never the chart cycle;
        // cycle comes only from a cycle field the source supplied.
        pdfName: avStr(c.pdf_name, 80) || "",
        cycle: avStr(c.cycle, 40) || avStr(c.chart_cycle, 40) || avStr(c.effective_cycle, 40) || "",
      }));
      const byCategory = {};
      for (const c of charts) { (byCategory[c.category] ||= []).push(c); }
      return {
        ok: true,
        result: {
          apt,
          total: charts.length,
          charts,
          byCategory,
          fetchedAt: nowIsoAv(),
          note: "Plate index at fetch time — verify the current cycle before use.",
          source: "aviationapi.com (FAA d-TPP)",
        },
      };
    } catch (e) {
      return { ok: false, error: `approach-plate fetch failed: ${e?.message || "network"}` };
    }
  });

  // ── 6. Logbook endorsements + ratings tracking ─────────────────
  //
  // Per-user CRUD store for CFI endorsements (61.65, solo, etc.) and
  // pilot certificates / ratings. All data is the user's own input.

  const ENDORSEMENT_TYPES = [
    "solo", "solo_cross_country", "complex", "high_performance", "tailwheel",
    "high_altitude", "flight_review", "ipc", "checkride_recommendation",
    "knowledge_test", "practical_test", "type_specific", "other",
  ];
  const RATING_TYPES = [
    "student_pilot", "sport_pilot", "recreational_pilot", "private_pilot",
    "commercial_pilot", "atp", "instrument_airplane", "multi_engine_land",
    "single_engine_sea", "multi_engine_sea", "cfi", "cfii", "mei",
    "type_rating", "glider", "rotorcraft", "other",
  ];

  registerLensAction("aviation", "endorsements-list", (ctx, _a, _params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const rawEndorsements = ensureAvBucket(s, "endorsements", userId);
    const rawRatings = ensureAvBucket(s, "ratings", userId);
    const endorsements = rawEndorsements.map(kbProjectEndorsement).filter(Boolean).reverse();
    const ratings = rawRatings.map(kbProjectRating).filter(Boolean).reverse();
    return { ok: true, result: { endorsements, ratings, excludedInvalidEndorsements: rawEndorsements.length - endorsements.length, excludedInvalidRatings: rawRatings.length - ratings.length } };
  });

  registerLensAction("aviation", "endorsement-add", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const kind = String(params.kind || "");
    if (!ENDORSEMENT_TYPES.includes(kind)) {
      return { ok: false, error: `kind must be one of ${ENDORSEMENT_TYPES.join(", ")}` };
    }
    const cfiName = avText(params.cfiName, 120) || "";
    if (!cfiName) return { ok: false, error: "cfiName required (text, at most 120 characters)" };
    if (params.cfiExpiry != null && params.cfiExpiry !== "" && !avDate(params.cfiExpiry)) return { ok: false, error: "cfiExpiry must be a real date" };
    if (avText(params.farReference, 40) === undefined || avText(params.text ?? params.notes, 2000) === undefined) return { ok: false, error: "farReference/text must be text within their length caps" };
    const date = avDate(params.date);
    if (!date) return { ok: false, error: "date required (a real past date) — today is never assumed" };
    const farReference = avText(params.farReference, 40) || "";
    const expiresMonths = params.expiresMonths == null ? 0 : avNum(params.expiresMonths);
    if (expiresMonths === null || !Number.isInteger(expiresMonths) || expiresMonths < 0 || expiresMonths > 600) {
      return { ok: false, error: "expiresMonths must be a whole number 0-600" };
    }
    let expiryDate = null;
    if (expiresMonths > 0) {
      const d = new Date(`${date}T00:00:00Z`);
      const dayOfMonth = d.getUTCDate();
      d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + expiresMonths);
      const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(dayOfMonth, lastDay));
      expiryDate = d.toISOString().slice(0, 10);
    }
    const endorsement = {
      id: uidAv("end"), kind, date, cfiName,
      cfiExpiry: params.cfiExpiry ? avDate(params.cfiExpiry) : null,
      farReference, expiresMonths, expiryDate,
      text: avText(params.text ?? params.notes, 2000) || "",
      createdAt: new Date().toISOString(),
    };
    ensureAvBucket(s, "endorsements", userId).push(endorsement);
    saveAviationState();
    return { ok: true, result: { endorsement } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("aviation", "endorsement-delete", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const list = ensureAvBucket(s, "endorsements", userId);
    const idx = list.findIndex((e) => e.id === id);
    if (idx < 0) return { ok: false, error: "endorsement not found" };
    list.splice(idx, 1);
    saveAviationState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("aviation", "rating-add", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const kind = String(params.kind || "");
    if (!RATING_TYPES.includes(kind)) {
      return { ok: false, error: `kind must be one of ${RATING_TYPES.join(", ")}` };
    }
    const dateEarned = avDate(params.dateEarned ?? params.date);
    if (!dateEarned) return { ok: false, error: "dateEarned required (a real past date) — today is never assumed" };
    if (params.checkrideAirport != null && params.checkrideAirport !== "" && !avIdent(params.checkrideAirport, 5)) return { ok: false, error: "checkrideAirport must be an airport ident" };
    if (avText(params.examiner, 120) === undefined || avText(params.limitations, 500) === undefined || avText(params.notes, 1000) === undefined) return { ok: false, error: "examiner/limitations/notes must be text within their length caps" };
    const rating = {
      id: uidAv("rat"), kind, dateEarned,
      examiner: avText(params.examiner, 120) || "",
      checkrideAirport: params.checkrideAirport ? avIdent(params.checkrideAirport, 5) : null,
      limitations: avText(params.limitations, 500) || "",
      notes: avText(params.notes, 1000) || "",
      createdAt: new Date().toISOString(),
    };
    ensureAvBucket(s, "ratings", userId).push(rating);
    saveAviationState();
    return { ok: true, result: { rating } };
  });

  registerLensAction("aviation", "rating-delete", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const id = String(params.id || "");
    const list = ensureAvBucket(s, "ratings", userId);
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, error: "rating not found" };
    list.splice(idx, 1);
    saveAviationState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── 7. Synthetic-vision / EFIS attitude derivation ─────────────
  //
  // Derives an EFIS-style attitude/state snapshot from a recorded track
  // log's two most recent GPS points — pitch (from climb rate vs ground
  // speed), bank estimate (from heading change rate), ground track,
  // ground speed, vertical speed, altitude. All from the user's own
  // recorded points; no synthetic flight data.

  registerLensAction("aviation", "efis-snapshot", (ctx, _a, params = {}) => {
  try {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const trackId = String(params.trackId || "");
    const track = ensureAvBucket(s, "trackLogs", userId).find((t) => t.id === trackId);
    if (!track) return { ok: false, error: "track not found" };
    if (!Array.isArray(track.points)) return { ok: false, error: "track points are malformed — no attitude snapshot was derived" };
    const pts = track.points;
    if (!kbProjectTrack(track)) return { ok: false, error: "track is malformed, implies a teleport, sits outside its started/ended window, or is in the future — no attitude snapshot was derived" };
    if (pts.length < 2) {
      return { ok: false, error: "track needs at least 2 points for an attitude snapshot" };
    }
    const cur = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    if (!avCoords(cur) || !avCoords(prev)) return { ok: false, error: "track points have invalid coordinates" };
    if (!avDateTime(cur.timestamp) || !avDateTime(prev.timestamp)) return { ok: false, error: "track points need real timestamps for an attitude snapshot" };
    const dt = (new Date(avDateTime(cur.timestamp)).getTime() - new Date(avDateTime(prev.timestamp)).getTime()) / 1000;
    if (!Number.isFinite(dt) || dt <= 0) return { ok: false, error: "track points need increasing timestamps for an attitude snapshot" };
    // Ground track from bearing between the two points
    const la1 = prev.lat * Math.PI / 180, la2 = cur.lat * Math.PI / 180;
    const dLn = (cur.lng - prev.lng) * Math.PI / 180;
    const y = Math.sin(dLn) * Math.cos(la2);
    const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLn);
    const groundTrack = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    // Vertical speed (ft/min)
    const curAlt = avNum(cur.altitudeFt), prevAlt = avNum(prev.altitudeFt);
    const vsFpm = curAlt !== null && prevAlt !== null && curAlt >= -1500 && curAlt <= 60000 && prevAlt >= -1500 && prevAlt <= 60000
      ? Math.round(((curAlt - prevAlt) / dt) * 60) : null;
    // Ground speed: recorded value only when it is a real in-range
    // number (a recorded 0 is real); else derive from distance/time.
    const recordedGs = avNum(cur.groundSpeedKts);
    let gsKts = recordedGs !== null && recordedGs >= 0 && recordedGs <= 2000 ? recordedGs : null;
    if (gsKts === null && dt > 0) {
      const R = 3440.065;
      const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLn / 2) ** 2;
      const distNm = 2 * R * Math.asin(Math.sqrt(h));
      gsKts = Math.round((distNm / dt) * 3600);
      if (gsKts > 2000) return { ok: false, error: "track points imply a teleport ground speed — no attitude snapshot was derived" };
    }
    // Pitch estimate: arctan(vertical speed / forward speed)
    const fwdFpm = gsKts * 101.27; // kt → ft/min
    const pitchDeg = vsFpm !== null && fwdFpm > 0 ? Math.round(Math.atan2(vsFpm, fwdFpm) * 180 / Math.PI * 10) / 10 : null;
    // Bank estimate: heading change rate → coordinated-turn bank angle
    let bankDeg = 0;
    const curHdg = avNum(cur.heading), prevHdg = avNum(prev.heading);
    if (curHdg !== null && prevHdg !== null && curHdg >= 0 && curHdg <= 360 && prevHdg >= 0 && prevHdg <= 360 && dt > 0) {
      let dHdg = curHdg - prevHdg;
      while (dHdg > 180) dHdg -= 360;
      while (dHdg < -180) dHdg += 360;
      const turnRateDps = dHdg / dt;
      // Standard coordinated turn: bank ≈ atan(turnRate·V / g)
      const vMs = gsKts * 0.514444;
      bankDeg = Math.round(Math.atan2((turnRateDps * Math.PI / 180) * vMs, 9.80665) * 180 / Math.PI * 10) / 10;
    }
    return {
      ok: true,
      result: {
        trackId,
        tail: track.tail,
        attitude: {
          pitchDeg: pitchDeg === null ? null : Math.max(-30, Math.min(30, pitchDeg)),
          bankDeg: Math.max(-60, Math.min(60, bankDeg)),
        },
        state: {
          altitudeFt: curAlt !== null && curAlt >= -1500 && curAlt <= 60000 ? curAlt : null,
          verticalSpeedFpm: vsFpm,
          groundSpeedKts: gsKts,
          groundTrackDeg: Math.round(groundTrack),
          headingDeg: curHdg !== null && curHdg >= 0 && curHdg <= 360 ? Math.round(curHdg) : Math.round(groundTrack),
          lat: avCoords(cur).lat, lng: avCoords(cur).lng,
        },
        sampleIntervalSec: Math.round(dt * 10) / 10,
        pointCount: pts.length,
        computedAt: nowIsoAv(),
        note: "Attitude derived from GPS track deltas — advisory only, not a certified ADAHRS source.",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Kneeboard Chart board / export / import / calendar ─────────
  // One aggregate over the domain records. Honesty rules baked in:
  // a route line exists only for a SAVED plan with sourced endpoint
  // coordinates; filing records are rehearsals, never ATC filings
  // (plan-file transmits nothing); certificate numbers never leave
  // the server in board/export shapes; watched flights carry no
  // position until a real source supplies one; currency is a
  // simplified day-count model, not a legal determination.
  function kbPlans(s, userId) {
    const map = s.plans instanceof Map ? s.plans.get(userId) : null;
    return map ? Array.from(map.values()) : [];
  }
  function kbPlanStatus(plan) { return plan.status === "draft" ? "draft" : "saved"; }
  function kbStripEvent(e) { return avStripSecrets(e); }
  function kbGcNm(a, b) {
    const R = 3440.065;
    const la1 = a.lat * Math.PI / 180, la2 = b.lat * Math.PI / 180;
    const dLa = la2 - la1, dLn = (b.lng - a.lng) * Math.PI / 180;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLn / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h)))));
  }
  // Allowlist projections: board/export/import never carry a field the
  // record did not earn. Coordinates keep a route line only with a
  // named source; distance/ETE are recomputed, never trusted.
  function kbProjectPlan(p, { forExport = false, forImport = false } = {}) {
    if (!p || typeof p !== "object") return null;
    const from = avIdent(p.from), to = avIdent(p.to);
    if (!from || !to || from === to) return null;
    if (p.status != null && !["draft", "saved"].includes(p.status)) return null;
    const identList = (v, max) => {
      if (v == null) return [];
      if (!Array.isArray(v) || v.length > max) return null;
      const out = v.map((x) => avIdent(x, 5));
      return out.every(Boolean) && new Set(out).size === out.length ? out : null;
    };
    const waypoints = identList(p.waypoints, 50), alternates = identList(p.alternates, 5);
    if (!waypoints || !alternates) return null;
    if (waypoints.includes(from) || waypoints.includes(to)) return null;
    if (alternates.some((a) => a === from || a === to || waypoints.includes(a))) return null;
    const numOrNull = (v, lo, hi) => { if (v == null) return null; const n = avNum(v); return n !== null && n >= lo && n <= hi ? n : undefined; };
    const altitude = numOrNull(p.altitude, 0, 50000), tas = numOrNull(p.tas, 50, 600);
    const fuelGallons = numOrNull(p.fuelGallons, 0, 100000);
    const burnGph = numOrNull(p.estBurn_gph ?? p.fuelBurnGph, 0.0001, 10000);
    if ([altitude, tas, fuelGallons, burnGph].some((v) => v === undefined)) return null;
    // Import is strict: a present departure must be a valid date/time
    // string and a present aircraftId a non-empty string — garbage is
    // counted invalid, never silently dropped to dateless/unlinked.
    // (Board projection of a legacy stored record stays lenient.)
    if (p.departureAt != null && p.departureAt !== "" && !avDateTime(p.departureAt)) return null;
    if (p.aircraftId != null && p.aircraftId !== "" && (typeof p.aircraftId !== "string" || !p.aircraftId.trim())) return null;
    const planNotes = avText(p.notes, 1000);
    if (planNotes === undefined) return null;
    if ((p.createdAt != null && !avDateTime(p.createdAt)) || (p.updatedAt != null && !avDateTime(p.updatedAt))) return null;
    const departureAt = avDateTime(p.departureAt);
    // Imported coordinates are unearned provenance: strip them (and the
    // calendar linkage) so a forged file cannot draw a sourced line.
    const coordSource = forImport ? null : avStr(p.coordSource, 160);
    const fromCoords = coordSource ? avCoords(p.fromCoords) : null;
    const toCoords = coordSource ? avCoords(p.toCoords) : null;
    const hasCoords = Boolean(fromCoords && toCoords);
    // Waypoint coordinates align with the waypoint list or the
    // record is malformed; imported coordinates are stripped, so
    // an imported waypoint route reads unchecked, never direct.
    if (p.waypointCoords != null && (!Array.isArray(p.waypointCoords) || p.waypointCoords.length !== waypoints.length
      || p.waypointCoords.some((c) => c != null && !avCoords(c)))) return null;
    const waypointCoords = coordSource && Array.isArray(p.waypointCoords)
      ? p.waypointCoords.map((c) => avCoords(c))
      : waypoints.map(() => null);
    const routeComplete = hasCoords && waypointCoords.every(Boolean);
    const routeCoords = routeComplete ? [fromCoords, ...waypointCoords, toCoords] : null;
    // A draft draws no line and claims no distance/ETE either.
    const isDraft = kbPlanStatus(p) === "draft";
    // Distance/ETE/burn cover the route actually filed: legs
    // summed over departure, waypoints, destination when every
    // coordinate is sourced; direct-leg math with an unresolved
    // waypoint is named unchecked in fuelIssues below.
    let distance_nm = null;
    if (hasCoords && !isDraft) {
      if (routeComplete) {
        distance_nm = 0;
        for (let i = 1; i < routeCoords.length; i++) distance_nm += kbGcNm(routeCoords[i - 1], routeCoords[i]);
      } else {
        distance_nm = kbGcNm(fromCoords, toCoords);
      }
    }
    const ete_minutes = distance_nm !== null && tas ? Math.round((distance_nm / tas) * 60) : null;
    const reserveMin = numOrNull(p.reserveMinutes, 0, 1440);
    if (reserveMin === undefined) return null;
    const reserveFuel = burnGph && reserveMin ? Math.round(burnGph * reserveMin / 60 * 10) / 10 : null;
    const estFuel = ete_minutes && burnGph ? Math.round((ete_minutes / 60) * burnGph * 10) / 10 : null;
    // Fuel truth on the plan surface: stated fuel below estimated
    // burn + reserve is named insufficient, never a clean record
    // for a flight that cannot be flown on the fuel stated.
    const fuelIssues = [];
    if (!isDraft && waypoints.length && !routeComplete) {
      const unresolved = waypoints.filter((w, i) => !waypointCoords[i]);
      fuelIssues.push(`route fuel unchecked: waypoint coordinates unresolved for ${unresolved.join(", ")} — distance/ETE/estimated burn cover the direct leg only, not the filed route via ${waypoints.join(", ")}`);
    }
    if (fuelGallons !== null && estFuel !== null && fuelGallons < estFuel + (reserveFuel ?? 0)) {
      fuelIssues.push(`insufficient fuel: ${fuelGallons} gal stated, estimated burn ${estFuel} gal${reserveFuel ? ` plus ${reserveFuel} gal reserve` : ""} — add fuel or plan fuel stops`);
    } else if (fuelGallons !== null && reserveFuel !== null && fuelGallons < reserveFuel) {
      fuelIssues.push(`insufficient fuel: ${fuelGallons} gal stated is below the ${reserveFuel} gal reserve alone`);
    }
    return {
      id: typeof p.id === "string" ? p.id : null,
      from, to, waypoints, alternates,
      status: kbPlanStatus(p),
      aircraftId: typeof p.aircraftId === "string" && p.aircraftId ? p.aircraftId : null,
      departureAt,
      notes: planNotes || "",
      fromCoords: hasCoords ? fromCoords : null,
      toCoords: hasCoords ? toCoords : null,
      waypointCoords: hasCoords ? waypointCoords : waypoints.map(() => null),
      routeCoords: isDraft ? null : routeCoords,
      coordSource: hasCoords ? coordSource : null,
      distanceBasis: distance_nm !== null
        ? (routeComplete && waypoints.length
          ? "great-circle legs summed over sourced route coordinates (departure, waypoints, destination)"
          : waypoints.length
            ? "direct great-circle between sourced endpoint coordinates only; waypoint legs unchecked (waypoint coordinates unresolved)"
            : "direct great-circle between sourced endpoint coordinates")
          + (alternates.length ? "; alternate legs not included" : "")
        : null,
      eteBasis: ete_minutes !== null ? "still-air at stated TAS; no wind correction" : null,
      altitude, tas, fuelGallons, distance_nm, ete_minutes,
      reserveMinutes: reserveMin,
      reserveFuel_gal: reserveFuel,
      estBurn_gph: burnGph,
      estFuelBurn_gal: estFuel,
      fuelIssues,
      missingInputs: [
        ...(altitude === null ? ["altitude"] : []), ...(tas ? [] : ["tas"]),
        ...(burnGph ? [] : ["fuelBurnGph"]), ...(reserveMin === null ? ["reserveMinutes"] : []),
        ...(fuelGallons === null ? ["fuelGallons"] : []),
      ],
      ...(forExport || forImport ? {} : {
        calendarEventId: typeof p.calendarEventId === "string" ? p.calendarEventId : null,
        calendarSentAt: typeof p.calendarSentAt === "string" ? p.calendarSentAt : null,
      }),
      createdAt: typeof p.createdAt === "string" ? p.createdAt : null,
      updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : null,
    };
  }
  // Capacity truth needs the aircraft record: stated fuel past the
  // recorded capacity is named on every plan surface that can see
  // the aircraft (create/list/board/status/filing).
  function kbWithFuelIssues(proj, s, userId) {
    if (!proj) return proj;
    const issues = [...(proj.fuelIssues || [])];
    if (proj.fuelGallons !== null && proj.fuelGallons > 0) {
      const ac = proj.aircraftId
        ? ensureAvBucket(s, "aircraft", userId).map(kbProjectAircraft).filter(Boolean).find((a) => a.id === proj.aircraftId)
        : null;
      if (ac && ac.fuelCapacityGal !== null && proj.fuelGallons > ac.fuelCapacityGal) {
        issues.push(`fuel past aircraft capacity: ${proj.fuelGallons} gal stated, recorded capacity ${ac.fuelCapacityGal} gal`);
      } else if (!ac || ac.fuelCapacityGal === null) {
        // Capacity unchecked must be named, never a clean record:
        // 9,999 gal with no recorded capacity (or no aircraft)
        // cannot read as fuel that fits.
        issues.push(`fuel capacity unchecked: ${proj.fuelGallons} gal stated, but ${proj.aircraftId ? (ac ? "the aircraft record has no recorded fuel capacity" : "the aircraft record is missing") : "no aircraft is recorded for this plan"} — record fuel capacity to verify the fuel on board fits`);
      }
    }
    return { ...proj, fuelIssues: issues };
  }
  function kbProjectAircraft(a) {
    if (!a || typeof a !== "object") return null;
    const tailRaw = avText(a.tail, 12), make = avText(a.make, 80), model = avText(a.model, 80);
    const tail = tailRaw ? tailRaw.toUpperCase() : null;
    if (!tail || !make || !model || make === undefined || model === undefined || !/^[A-Z0-9-]{2,12}$/.test(tail)) return null;
    const KINDS = ["single_engine_piston", "multi_engine_piston", "turboprop", "jet", "helicopter", "light_sport", "experimental"];
    // Same validation as aircraft-add: a present kind must be a real
    // kind and a present year a real model year — never nulled/kept.
    if (a.kind != null && a.kind !== "" && !KINDS.includes(a.kind)) return null;
    const yearRaw = a.year == null || a.year === "" ? null : avNum(a.year);
    if (a.year != null && a.year !== "" && (yearRaw === null || !Number.isInteger(yearRaw) || yearRaw < 1900 || yearRaw > new Date().getFullYear() + 1)) return null;
    const icaoRaw = avText(a.icaoType, 10);
    if (icaoRaw === undefined || (icaoRaw && !/^[A-Za-z0-9-]{2,10}$/.test(icaoRaw))) return null;
    if (a.addedAt != null && !avDateTime(a.addedAt)) return null;
    const pos = (v, max) => { if (v == null) return null; const n = avNum(v); return n !== null && n > 0 && n <= max ? n : undefined; };
    const nonNeg = (v, max) => { if (v == null) return null; const n = avNum(v); return n !== null && n >= 0 && n <= max ? n : undefined; };
    const out = {
      id: typeof a.id === "string" ? a.id : null, tail, make, model,
      year: yearRaw,
      kind: a.kind ? a.kind : null,
      icaoType: icaoRaw ? icaoRaw.toUpperCase() : null,
      cruiseKts: pos(a.cruiseKts, AIRCRAFT_CAPS.cruiseKts), fuelBurnGph: pos(a.fuelBurnGph, AIRCRAFT_CAPS.fuelBurnGph),
      fuelCapacityGal: pos(a.fuelCapacityGal, AIRCRAFT_CAPS.fuelCapacityGal), maxTakeoffWeightLbs: pos(a.maxTakeoffWeightLbs, AIRCRAFT_CAPS.maxTakeoffWeightLbs),
      emptyWeightLbs: pos(a.emptyWeightLbs, AIRCRAFT_CAPS.emptyWeightLbs),
      hobbsHours: nonNeg(a.hobbsHours, AIRCRAFT_CAPS.hobbsHours), tachHours: nonNeg(a.tachHours, AIRCRAFT_CAPS.tachHours),
      addedAt: typeof a.addedAt === "string" ? a.addedAt : null,
    };
    if (Object.values(out).some((v) => v === undefined)) return null;
    if (out.emptyWeightLbs !== null && out.maxTakeoffWeightLbs !== null && out.emptyWeightLbs > out.maxTakeoffWeightLbs) return null;
    return out;
  }
  function kbProjectLogbook(e, { forImport = false } = {}) {
    if (!e || typeof e !== "object") return null;
    const date = avDate(e.date), from = avIdent(e.from, 5, 1), to = avIdent(e.to, 5, 1);
    const totalHours = avNum(e.totalHours);
    if (!date || !from || !to || typeof e.aircraftId !== "string" || !e.aircraftId) return null;
    if (totalHours === null || totalHours <= 0 || totalHours > 100) return null;
    const cat = (v) => { if (v == null) return 0; const n = avNum(v); return n !== null && n >= 0 && n <= totalHours ? n : undefined; };
    const land = (v) => { if (v == null) return 0; const n = avNum(v); return n !== null && Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined; };
    const cats = { pic: cat(e.pic), sic: cat(e.sic), crossCountry: cat(e.crossCountry), night: cat(e.night), instrument: cat(e.instrument), simulated: cat(e.simulated) };
    const dayLandings = land(e.dayLandings), nightLandings = land(e.nightLandings);
    if (Object.values(cats).some((v) => v === undefined) || dayLandings === undefined || nightLandings === undefined) return null;
    if (e.conditions != null && !["VFR", "MVFR", "IFR", "LIFR"].includes(e.conditions)) return null;
    // A present route/approaches list is taken whole or the record
    // is invalid: garbage is never replaced with [from, to], entries
    // past the cap are never sliced, invalid entries never filtered.
    let route = [from, to];
    if (e.route != null) {
      if (!Array.isArray(e.route) || e.route.length === 0 || e.route.length > 50) return null;
      const r = e.route.map((x) => avIdent(x, 5, 1));
      if (!r.every(Boolean)) return null;
      route = r;
    }
    let approaches = [];
    if (e.approaches != null) {
      if (!Array.isArray(e.approaches) || e.approaches.length > 50) return null;
      for (const a of e.approaches) {
        if (typeof a === "string") {
          const t = avText(a, 40);
          if (!t) return null;
          approaches.push(t);
        } else if (a && typeof a === "object" && !Array.isArray(a)) {
          const type = avText(a.type, 40);
          if (type === undefined) return null;
          if (a.airport != null && a.airport !== "" && !avIdent(a.airport, 5)) return null;
          const airport = a.airport ? avIdent(a.airport, 5) : null;
          if (!type && !airport) return null;
          approaches.push({ type, airport });
        } else return null;
      }
    }
    const remarks = avText(e.remarks, 1000);
    if (remarks === undefined) return null;
    if (e.createdAt != null && !avDateTime(e.createdAt)) return null;
    return {
      id: typeof e.id === "string" ? e.id : null,
      aircraftId: e.aircraftId, date, from, to, totalHours, route, ...cats,
      dayLandings, nightLandings, approaches,
      conditions: e.conditions || null,
      remarks: remarks || "",
      hobbsApplied: forImport ? false : e.hobbsApplied !== false,
      createdAt: typeof e.createdAt === "string" ? e.createdAt : null,
    };
  }
  function kbProjectCurrencyEvent(e) {
    if (!e || !CURRENCY_KINDS.includes(e.kind) || !avDate(e.date)) return null;
    const cfi = avText(e.cfi, 120), notes = avText(e.notes, 1000);
    if (cfi === undefined || notes === undefined) return null;
    if (e.createdAt != null && !avDateTime(e.createdAt)) return null;
    return {
      id: typeof e.id === "string" ? e.id : null, kind: e.kind, date: avDate(e.date),
      cfi: cfi || "", notes: notes || "",
      createdAt: typeof e.createdAt === "string" ? e.createdAt : null,
    };
  }
  function kbProjectTrack(t) {
    if (!t || typeof t !== "object" || typeof t.aircraftId !== "string" || !t.aircraftId) return null;
    // Points are taken whole or the track is invalid: a non-list, a
    // list past the 10,000 cap, or any invalid point counts invalid
    // — never sliced/filtered into a shorter track with recomputed
    // distance/maxima over dropped points.
    if (t.points != null && (!Array.isArray(t.points) || t.points.length > 10000)) return null;
    if ((t.startedAt != null && !avDateTime(t.startedAt)) || (t.endedAt != null && !avDateTime(t.endedAt))) return null;
    if (t.startedAt && t.endedAt && avDateTime(t.endedAt) < avDateTime(t.startedAt)) return null;
    // The window binds its points, and a recorded track is never
    // in the future: points outside [startedAt, endedAt] (when a
    // bound is present) or any future started/ended/point time
    // count invalid whole — moving endedAt cannot launder a
    // teleport into "485 nm in durationMin 1", and a future track
    // is invalid like a future logbook/currency record. This one
    // projection is what import, board, list, dashboard, export,
    // EFIS, append and end all share.
    const startedMs = t.startedAt ? new Date(avDateTime(t.startedAt)).getTime() : null;
    const endedMs = t.endedAt ? new Date(avDateTime(t.endedAt)).getTime() : null;
    const nowMs = Date.now();
    if ((startedMs !== null && startedMs > nowMs) || (endedMs !== null && endedMs > nowMs)) return null;
    if ((t.from != null && t.from !== "" && !avIdent(t.from, 5)) || (t.to != null && t.to !== "" && !avIdent(t.to, 5))) return null;
    const tailRaw = avText(t.tail, 12);
    if (tailRaw === undefined || (tailRaw && !/^[A-Za-z0-9-]{2,12}$/.test(tailRaw))) return null;
    const rawPoints = Array.isArray(t.points) ? t.points : [];
    const points = rawPoints.map((pt) => {
      const c = avCoords(pt);
      if (!c || !avDateTime(pt?.timestamp)) return null;
      const alt = pt.altitudeFt == null ? null : avNum(pt.altitudeFt);
      const gs = pt.groundSpeedKts == null ? null : avNum(pt.groundSpeedKts);
      const hdg = pt.heading == null ? null : avNum(pt.heading);
      if ((pt.altitudeFt != null && (alt === null || alt < -1500 || alt > 60000))
        || (pt.groundSpeedKts != null && (gs === null || gs < 0 || gs > 2000))
        || (pt.heading != null && (hdg === null || hdg < 0 || hdg > 360))) return null;
      return { ...c, altitudeFt: alt, groundSpeedKts: gs, heading: hdg, timestamp: avDateTime(pt.timestamp) };
    });
    if (points.some((pt) => pt === null)) return null;
    for (const pt of points) {
      const ptMs = new Date(pt.timestamp).getTime();
      if (ptMs > nowMs) return null;
      if (startedMs !== null && ptMs < startedMs) return null;
      if (endedMs !== null && ptMs > endedMs) return null;
    }
    for (let i = 1; i < points.length; i++) {
      if (avTrackJump(points[i - 1], points[i]).problem) return null;
    }
    if (avTrackTeleport(points)) return null;
    let totalDistanceNm = 0;
    for (let i = 1; i < points.length; i++) totalDistanceNm += kbGcNm(points[i - 1], points[i]);
    const alts = points.map((x) => x.altitudeFt).filter((v) => v !== null);
    const speeds = points.map((x) => x.groundSpeedKts).filter((v) => v !== null);
    return {
      id: typeof t.id === "string" ? t.id : null, aircraftId: t.aircraftId,
      tail: tailRaw ? tailRaw.toUpperCase() : null,
      startedAt: typeof t.startedAt === "string" ? t.startedAt : null,
      endedAt: typeof t.endedAt === "string" ? t.endedAt : null,
      from: t.from ? avIdent(t.from, 5) : null, to: t.to ? avIdent(t.to, 5) : null,
      points,
      maxAltitudeFt: alts.length ? Math.max(...alts) : null,
      maxGroundSpeedKts: speeds.length ? Math.max(...speeds) : null,
      totalDistanceNm: Math.round(totalDistanceNm * 100) / 100,
      durationMin: t.startedAt && t.endedAt ? Math.round((new Date(avDateTime(t.endedAt)) - new Date(avDateTime(t.startedAt))) / 60000) : null,
    };
  }
  function kbProjectWatched(w, { forImport = false } = {}) {
    const identRaw = avText(w?.ident, 12);
    const ident = identRaw ? identRaw.toUpperCase() : null;
    if (!ident || !/^[A-Z0-9-]{2,12}$/.test(ident)) return null;
    if (w.addedAt != null && !avDateTime(w.addedAt)) return null;
    // A position is claimed only with valid coords, a timestamp and a
    // named source; imported positions are unearned and stripped.
    const pos = forImport ? null : avCoords(w.lastPosition);
    const source = forImport ? null : avStr(w.positionSource, 120);
    const seenAt = !forImport && w.lastSeenAt ? avDateTime(w.lastSeenAt) : null;
    // A position "seen" in the future is not a sourced position.
    const known = Boolean(pos && source && seenAt && new Date(seenAt).getTime() <= Date.now());
    return {
      id: typeof w.id === "string" ? w.id : null, ident,
      addedAt: typeof w.addedAt === "string" ? w.addedAt : null,
      lastSeenAt: known ? seenAt : null,
      lastPosition: known ? pos : null,
      positionSource: known ? source : null,
    };
  }
  function kbProjectEndorsement(e) {
    const cfiName = avText(e?.cfiName, 120), farReference = avText(e?.farReference, 40), text = avText(e?.text ?? e?.notes, 2000);
    if (!e || !ENDORSEMENT_TYPES.includes(e.kind) || !avDate(e.date) || !cfiName) return null;
    if (farReference === undefined || text === undefined) return null;
    if (e.cfiExpiry != null && e.cfiExpiry !== "" && !avDate(e.cfiExpiry)) return null;
    if (e.createdAt != null && !avDateTime(e.createdAt)) return null;
    const expiresMonths = e.expiresMonths == null ? 0 : avNum(e.expiresMonths);
    if (expiresMonths === null || !Number.isInteger(expiresMonths) || expiresMonths < 0 || expiresMonths > 600) return null;
    let expiryDate = null;
    if (expiresMonths > 0) {
      const d = new Date(`${avDate(e.date)}T00:00:00Z`);
      const dom = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + expiresMonths);
      d.setUTCDate(Math.min(dom, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
      expiryDate = d.toISOString().slice(0, 10);
    }
    return {
      id: typeof e.id === "string" ? e.id : null, kind: e.kind, date: avDate(e.date),
      cfiName, cfiExpiry: e.cfiExpiry ? avDate(e.cfiExpiry) : null,
      farReference: farReference || "", expiresMonths, expiryDate,
      text: text || "",
      createdAt: typeof e.createdAt === "string" ? e.createdAt : null,
    };
  }
  function kbProjectRating(r) {
    const dateEarned = avDate(r?.dateEarned ?? r?.date);
    if (!r || !RATING_TYPES.includes(r.kind) || !dateEarned) return null;
    const examiner = avText(r.examiner, 120), limitations = avText(r.limitations, 500), notes = avText(r.notes, 1000);
    if (examiner === undefined || limitations === undefined || notes === undefined) return null;
    if (r.checkrideAirport != null && r.checkrideAirport !== "" && !avIdent(r.checkrideAirport, 5)) return null;
    if (r.createdAt != null && !avDateTime(r.createdAt)) return null;
    return {
      id: typeof r.id === "string" ? r.id : null, kind: r.kind, dateEarned,
      examiner: examiner || "",
      checkrideAirport: r.checkrideAirport ? avIdent(r.checkrideAirport, 5) : null,
      limitations: limitations || "", notes: notes || "",
      createdAt: typeof r.createdAt === "string" ? r.createdAt : null,
    };
  }
  function kbCurrency(s, userId) {
    const events = ensureAvBucket(s, "currencyEvents", userId).map(kbProjectCurrencyEvent).filter(Boolean);
    const logbook = ensureAvBucket(s, "logbook", userId).map((e) => kbProjectLogbook(e)).filter(Boolean);
    const today = Date.now();
    const day = 86400000;
    const latest = (pred) => events.filter(pred).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
    const daysSince = (e) => e ? Math.floor((today - new Date(e.date).getTime()) / day) : null;
    const bfr = latest((e) => e.kind === "flight_review");
    const ipc = latest((e) => e.kind === "ipc");
    const med = latest((e) => MEDICAL_KINDS.includes(e.kind));
    const medValidity = med ? (med.kind === "medical_third_class" ? 730 : 365) : null;
    const last90 = logbook.filter((e) => { const t = new Date(e.date).getTime(); return t <= today && (today - t) < 90 * day; });
    const dayLandings90 = last90.reduce((sum, e) => sum + e.dayLandings, 0);
    const nightLandings90 = last90.reduce((sum, e) => sum + e.nightLandings, 0);
    const last180 = logbook.filter((e) => { const t = new Date(e.date).getTime(); return t <= today && (today - t) < 180 * day; });
    const approaches180 = last180.reduce((sum, e) => sum + e.approaches.length, 0);
    const state = (e, limit) => {
      if (!e) return "no record";
      const d = daysSince(e);
      if (d === null || d < 0) return "record date in future — check the record";
      return d < limit ? "within the simplified window" : "outside the simplified window";
    };
    return {
      basis: "Simplified day-count model from your records: flight review 730 days, IPC 183 days, medical 365 days (first/second class) or 730 days (third class), passenger currency 3 recorded landings in 90 days from the logbook (takeoffs are not recorded separately), IFR approaches 6 in 180 days (holding/tracking not recorded). This is not a legal currency determination — check 14 CFR Part 61, your certificates, and age/class rules before flight.",
      flightReview: { lastDate: bfr?.date || null, daysSince: daysSince(bfr), state: state(bfr, 730) },
      ipc: { lastDate: ipc?.date || null, daysSince: daysSince(ipc), state: state(ipc, 183) },
      medical: { lastDate: med?.date || null, kind: med?.kind || null, daysSince: daysSince(med), validityDays: medValidity, state: med ? state(med, medValidity) : "no record" },
      passenger90: {
        dayLandings: dayLandings90, nightLandings: nightLandings90,
        dayState: dayLandings90 >= 3 ? "3+ day landings recorded in 90 days" : `${dayLandings90} of 3 day landings recorded in 90 days`,
        nightState: nightLandings90 >= 3 ? "3+ night landings recorded in 90 days" : `${nightLandings90} of 3 night landings recorded in 90 days`,
      },
      ifr180: { approaches: approaches180, state: approaches180 >= 6 ? "6+ approaches recorded in 180 days (holding/tracking not recorded)" : `${approaches180} of 6 approaches recorded in 180 days` },
    };
  }
  function kbBoard(s, userId) {
    const plansRaw = kbPlans(s, userId);
    const aircraft = ensureAvBucket(s, "aircraft", userId).map(kbProjectAircraft).filter(Boolean);
    const aircraftIds = new Set(aircraft.map((a) => a.id));
    const plans = plansRaw.map((p) => kbProjectPlan(p)).filter(Boolean)
      .map((pl) => ({ ...kbWithFuelIssues(pl, s, userId), aircraftRecordPresent: !pl.aircraftId || aircraftIds.has(pl.aircraftId) }))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const logbookRawAll = ensureAvBucket(s, "logbook", userId);
    const logbookValid = logbookRawAll.map((e) => kbProjectLogbook(e)).filter(Boolean);
    const tailById = new Map(aircraft.map((a) => [a.id, a.tail]));
    const logbook = logbookValid.slice().reverse().map((e) => ({
      ...e, tail: tailById.get(e.aircraftId) || null, aircraftRecordPresent: tailById.has(e.aircraftId),
    }));
    const sum = (key) => Math.round(logbookValid.reduce((acc, e) => acc + e[key], 0) * 10) / 10;
    const tracks = ensureAvBucket(s, "trackLogs", userId).map(kbProjectTrack).filter(Boolean).reverse();
    const watched = ensureAvBucket(s, "watchedFlights", userId).map((w) => kbProjectWatched(w)).filter(Boolean).map((w) => ({
      ...w,
      positionKnown: Boolean(w.lastPosition),
      positionWords: w.lastPosition ? `position from ${w.positionSource}, seen ${w.lastSeenAt}` : "no position source has reported this flight — watchlist entry only, not live tracking",
    }));
    const filingsRaw = (s.flightFilings instanceof Map ? s.flightFilings.get(userId) || [] : []).slice().reverse();
    const planIds = new Set(plansRaw.map((pl) => pl?.id));
    const filings = filingsRaw.map((f) => ({
      id: f.id, planId: f.planId, planRecordPresent: planIds.has(f.planId), localReference: f.confirmation || null, rawStatus: f.status,
      statusWords: "Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord.",
      flightRules: f.flightRules || null, departureTime: f.departureTime || null,
      recordedAt: f.filedAt || null,
      issues: Array.isArray(f.validationIssues) ? f.validationIssues : (Array.isArray(f.issues) ? f.issues : []),
    }));
    const saved = plans.filter((p) => p.status === "saved");
    // A route line draws the filed route whole: a saved plan whose
    // waypoint coordinates are unresolved draws no direct line
    // that would misread as the route.
    const routeLines = saved.filter((p) => p.routeCoords).map((p) => ({
      planId: p.id, from: p.from, to: p.to, waypoints: p.waypoints,
      fromCoords: p.fromCoords, toCoords: p.toCoords,
      waypointCoords: p.waypointCoords, routeCoords: p.routeCoords,
      coordSource: p.coordSource, distance_nm: p.distance_nm, ete_minutes: p.ete_minutes,
    }));
    const endorsements = ensureAvBucket(s, "endorsements", userId).map(kbProjectEndorsement).filter(Boolean).reverse();
    const ratings = ensureAvBucket(s, "ratings", userId).map(kbProjectRating).filter(Boolean).reverse();
    const currencyEvents = ensureAvBucket(s, "currencyEvents", userId).map(kbProjectCurrencyEvent).filter(Boolean).reverse();
    return {
      basis: "Counts are this account's aviation domain records only (plans, aircraft, logbook, currency events, track logs, watchlist, filing rehearsals, endorsements, ratings). Generic artifact records are a separate basis and are never summed in. A route line appears only for a saved plan whose endpoint coordinates came from a named source.",
      safety: "Planning aid — check official sources before flight. Not filed with ATC unless filing is confirmed by the filing service itself; Concord filing records are rehearsals and transmit nothing.",
      counts: {
        plans: plans.length, draftPlans: plans.length - saved.length, savedPlans: saved.length,
        savedPlansWithoutCoords: saved.length - routeLines.length, routeLines: routeLines.length,
        aircraft: aircraft.length, logbookEntries: logbookValid.length,
        excludedInvalidPlans: plansRaw.length - plans.length,
        excludedInvalidAircraft: ensureAvBucket(s, "aircraft", userId).length - aircraft.length,
        excludedInvalidLogbook: logbookRawAll.length - logbookValid.length,
        excludedInvalidTracks: ensureAvBucket(s, "trackLogs", userId).length - tracks.length,
        excludedInvalidWatched: ensureAvBucket(s, "watchedFlights", userId).length - watched.length,
        excludedInvalidEndorsements: ensureAvBucket(s, "endorsements", userId).length - endorsements.length,
        excludedInvalidRatings: ensureAvBucket(s, "ratings", userId).length - ratings.length,
        excludedInvalidCurrencyEvents: ensureAvBucket(s, "currencyEvents", userId).length - currencyEvents.length,
        totalHours: sum("totalHours"), tracks: tracks.length,
        activeTracks: tracks.filter((t) => !t.endedAt).length,
        watched: watched.length, filingRehearsals: filings.length,
        endorsements: endorsements.length, ratings: ratings.length, currencyEvents: currencyEvents.length,
      },
      plans, routeLines, aircraft, logbook,
      totals: {
        totalHours: sum("totalHours"), pic: sum("pic"), sic: sum("sic"),
        crossCountry: sum("crossCountry"), night: sum("night"),
        instrument: sum("instrument"), simulated: sum("simulated"),
        totalFlights: logbookValid.length,
        dayLandings: logbookValid.reduce((acc, e) => acc + e.dayLandings, 0),
        nightLandings: logbookValid.reduce((acc, e) => acc + e.nightLandings, 0),
        overlapNote: "PIC, SIC, cross-country, night, instrument and simulated overlap total time and each other — they are never summed into total hours.",
      },
      currency: kbCurrency(s, userId), currencyEvents, tracks, watched, filings, endorsements, ratings,
    };
  }

  registerLensAction("aviation", "kneeboard-board", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: kbBoard(s, avActor(ctx)) };
  });

  // Calendar in-flight claim: concurrent sends share one event;
  // deleting/drafting a plan cancels the send and removes a sent event.
  const kbCalendarInFlight = new Map();
  function kbCancelCalendar(userId, planId, reason) {
    const claim = kbCalendarInFlight.get(`${userId}:${planId}`);
    if (claim && !claim.cancelled) claim.cancelled = reason;
  }
  async function kbRemoveCalendarEvent(ctx, eventId) {
    try {
      const del = globalThis.__concordLensActions?.get?.("calendar.events-delete");
      if (typeof del !== "function") return false;
      const dr = await del(ctx, { id: null, data: {}, meta: {} }, { id: eventId });
      if (!dr?.ok) return false;
      const perm = globalThis.__concordLensActions?.get?.("calendar.events-delete-permanent");
      if (typeof perm === "function") await perm(ctx, { id: null, data: {}, meta: {} }, { id: eventId }).catch(() => {});
      return true;
    } catch (_e) { return false; }
  }

  registerLensAction("aviation", "plan-set-status", async (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const map = s.plans instanceof Map ? s.plans.get(userId) : null;
    const plan = map ? map.get(String(params.id || "")) : null;
    if (!plan) return { ok: false, error: "plan not found" };
    if (!["draft", "saved"].includes(params.status)) return { ok: false, error: "status must be draft or saved" };
    if (!kbProjectPlan(plan)) return { ok: false, error: "stored plan is malformed — its status was not changed" };
    let calendarNote = "";
    if (params.status === "draft") {
      kbCancelCalendar(userId, plan.id, "plan returned to draft");
      if (plan.calendarEventId) {
        const removed = await kbRemoveCalendarEvent(ctx, plan.calendarEventId);
        calendarNote = removed
          ? " Its Calendar event was removed — a draft is not upcoming work."
          : ` Its Calendar event ${plan.calendarEventId} could not be removed automatically — delete it in Calendar.`;
        if (removed) { delete plan.calendarEventId; delete plan.calendarSentAt; }
      }
    }
    plan.status = params.status;
    plan.updatedAt = nowIsoAv();
    saveAviationState();
    return { ok: true, result: { plan: kbWithFuelIssues(kbProjectPlan(plan), s, userId), note: (params.status === "saved" ? "Plan saved — its route line can appear on the chart when endpoint coordinates are sourced." : "Plan back to draft — its route line is removed from the chart.") + calendarNote } };
  });

  registerLensAction("aviation", "kneeboard-export", (ctx, _a, _p = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const b = kbBoard(s, userId);
    // Records referencing an aircraft that no longer exists cannot
    // reimport (import refuses ghost references), so export excludes
    // them and names the counts — the exported set is restorable.
    const aircraftIds = new Set(b.aircraft.map((a) => a.id));
    const ghostPlans = b.plans.filter((pl) => pl.aircraftId && !aircraftIds.has(pl.aircraftId));
    const ghostLogbook = b.logbook.filter((e) => !aircraftIds.has(e.aircraftId));
    const ghostTracks = b.tracks.filter((t) => !aircraftIds.has(t.aircraftId));
    const excludedGhostReferences = { plans: ghostPlans.length, logbook: ghostLogbook.length, tracks: ghostTracks.length };
    return {
      ok: true,
      result: {
        export: {
          kind: "concord-aviation-kneeboard", version: 1, exportedAt: nowIsoAv(),
          provenance: "Exported from Aviation — The Kneeboard Chart. Domain records only; certificate numbers, pilot names, filing rehearsals and Calendar linkage are excluded. Import validates every record, strips unearned provenance (sourced coordinates, watchlist positions) and dedupes exact records.",
          excludedGhostReferences,
          records: {
            plans: b.plans.filter((pl) => !ghostPlans.includes(pl)).map((p) => kbProjectPlan(p, { forExport: true })),
            aircraft: b.aircraft,
            logbook: b.logbook.filter((e) => !ghostLogbook.includes(e)).map(({ tail, aircraftRecordPresent, ...e }) => e),
            currencyEvents: b.currencyEvents,
            tracks: b.tracks.filter((t) => !ghostTracks.includes(t)),
            watched: b.watched.map(({ positionKnown, positionWords, ...w }) => w),
            endorsements: b.endorsements,
            ratings: b.ratings,
          },
        },
      },
    };
  });

  registerLensAction("aviation", "kneeboard-import", (ctx, _a, params = {}) => {
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const payload = params.export && typeof params.export === "object" ? params.export : params;
    if (payload.kind !== "concord-aviation-kneeboard" || !payload.records || typeof payload.records !== "object" || Array.isArray(payload.records)) {
      return { ok: false, error: "not a Kneeboard Chart export (kind concord-aviation-kneeboard with records required)" };
    }
    // Aircraft first: plan/logbook/track references resolve against
    // aircraft actually present after this import (existing valid
    // records plus same-file aircraft that imported), never raw file
    // ids — an invalid same-file aircraft earns no references.
    const SECTIONS = [
      ["aircraft", "aircraft", kbProjectAircraft],
      ["plans", null, (r) => kbProjectPlan(r, { forImport: true })],
      ["logbook", "logbook", (r) => kbProjectLogbook(r, { forImport: true })],
      ["currencyEvents", "currencyEvents", kbProjectCurrencyEvent],
      ["tracks", "trackLogs", kbProjectTrack],
      ["watched", "watchedFlights", (r) => kbProjectWatched(r, { forImport: true })],
      ["endorsements", "endorsements", kbProjectEndorsement],
      ["ratings", "ratings", kbProjectRating],
    ];
    let total = 0;
    for (const [key] of SECTIONS) {
      const arr = payload.records[key];
      if (arr != null && !Array.isArray(arr)) return { ok: false, error: `records.${key} must be a list — nothing imported` };
      total += Array.isArray(arr) ? arr.length : 0;
      const ids = (Array.isArray(arr) ? arr : []).map((r) => r?.id).filter((id) => typeof id === "string");
      if (new Set(ids).size !== ids.length) return { ok: false, error: `duplicate record ids in ${key} — nothing imported` };
    }
    if (total > 10000) return { ok: false, error: "import exceeds 10,000 records — nothing imported" };
    const knownAircraft = () => new Set(
      ensureAvBucket(s, "aircraft", userId).map(kbProjectAircraft).filter(Boolean).map((a) => a.id),
    );
    // Exact-record canon: keys sorted at EVERY depth, so nested
    // fields (track points, logbook approaches) count — records
    // differing only nested are distinct, never deduped away.
    const canonValue = (v) => {
      if (Array.isArray(v)) return v.map(canonValue);
      if (v && typeof v === "object") {
        return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonValue(v[k])]));
      }
      return v;
    };
    const canon = (rec) => {
      const { id, createdAt, addedAt, updatedAt, ...rest } = rec;
      return JSON.stringify(canonValue(rest));
    };
    const added = {}; const skipped = {}; const invalid = {};
    for (const [key, bucketKey, project] of SECTIONS) {
      const incoming = Array.isArray(payload.records[key]) ? payload.records[key] : [];
      added[key] = 0; skipped[key] = 0; invalid[key] = 0;
      let bucket, existing;
      if (key === "plans") {
        if (!(s.plans instanceof Map)) s.plans = new Map();
        if (!s.plans.has(userId)) s.plans.set(userId, new Map());
        bucket = s.plans.get(userId);
        existing = [...bucket.values()].map((r) => kbProjectPlan(r, { forImport: true })).filter(Boolean);
      } else {
        bucket = ensureAvBucket(s, bucketKey, userId);
        existing = bucket.map((r) => project(r)).filter(Boolean);
      }
      const seenIds = new Set(existing.map((r) => r.id).filter(Boolean));
      const seenCanon = new Map();
      for (const r of existing) seenCanon.set(canon(r), (seenCanon.get(canon(r)) || 0) + 1);
      for (const raw of incoming) {
        const rec = project(raw);
        if (!rec || typeof raw?.id !== "string" || !raw.id) { invalid[key]++; continue; }
        if ((key === "logbook" || key === "tracks") && !knownAircraft().has(rec.aircraftId)) { invalid[key]++; continue; }
        if (key === "plans" && rec.aircraftId && !knownAircraft().has(rec.aircraftId)) { invalid[key]++; continue; }
        rec.id = raw.id;
        const c = canon(rec);
        if (seenIds.has(rec.id) || (seenCanon.get(c) || 0) > 0) {
          if ((seenCanon.get(c) || 0) > 0) seenCanon.set(c, seenCanon.get(c) - 1);
          skipped[key]++; continue;
        }
        if (key === "plans") bucket.set(rec.id, rec); else bucket.push(rec);
        seenIds.add(rec.id);
        added[key]++;
      }
    }
    saveAviationState();
    const totalAdded = Object.values(added).reduce((a, n) => a + n, 0);
    const totalSkipped = Object.values(skipped).reduce((a, n) => a + n, 0);
    const totalInvalid = Object.values(invalid).reduce((a, n) => a + n, 0);
    const knownSections = new Set(SECTIONS.map(([key]) => key));
    const unknownSections = Object.keys(payload.records).filter((k) => !knownSections.has(k));
    const noteParts = [
      totalAdded > 0
        ? `Imported ${totalAdded} record(s); existing records were skipped, not overwritten.`
        : totalSkipped > 0
          ? "Nothing added — every valid record was already present (deduped)."
          : "Nothing added.",
      totalInvalid ? `${totalInvalid} invalid record(s) were skipped.` : "",
      unknownSections.length ? `Unknown section(s) not imported: ${unknownSections.join(", ")}.` : "",
      "Sourced coordinates, watchlist positions and Calendar linkage are never imported.",
    ].filter(Boolean);
    return { ok: true, result: { added, skipped, invalid, totalAdded, unknownSections, note: noteParts.join(" ") } };
  });

  registerLensAction("aviation", "kneeboard-calendar-plan", async (ctx, _a, params = {}) => {
    if (!avAuth(ctx)) return avRefuse("Sign in to make changes.");
    const s = getAviationState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = avActor(ctx);
    const map = s.plans instanceof Map ? s.plans.get(userId) : null;
    const plan = map ? map.get(String(params.planId || "")) : null;
    if (!plan) return { ok: false, error: "plan not found" };
    if (plan.status === "draft") return { ok: false, error: "draft plans are not sent to Calendar as upcoming flights — save the plan first" };
    if (!kbProjectPlan(plan)) return { ok: false, error: "stored plan is malformed — nothing was sent to Calendar" };
    if (plan.aircraftId && !ensureAvBucket(s, "aircraft", userId).some((a) => a.id === plan.aircraftId)) {
      return { ok: false, error: "plan aircraft record no longer exists — nothing was sent to Calendar over a ghost aircraft reference" };
    }
    if (!plan.departureAt) return { ok: false, error: "plan has no departure date/time — set one on the plan before sending to Calendar; no departure is invented" };
    const start = new Date(plan.departureAt);
    if (!Number.isFinite(start.getTime())) return { ok: false, error: "plan departureAt is not a valid date/time" };
    if (start.getTime() < Date.now()) return { ok: false, error: "plan departure is in the past — it is not sent to Calendar as an upcoming flight" };
    if (plan.calendarEventId) {
      return { ok: true, result: { deduped: true, eventId: plan.calendarEventId, note: "Already on Calendar — second send created nothing." } };
    }
    const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof fn !== "function") return { ok: false, error: "Calendar is not available in this deployment — nothing was sent." };
    const claimKey = `${userId}:${plan.id}`;
    if (kbCalendarInFlight.has(claimKey)) {
      const shared = await kbCalendarInFlight.get(claimKey).promise;
      if (!shared.ok) return shared;
      return { ok: true, result: { deduped: true, eventId: shared.result.eventId, eventTitle: shared.result.eventTitle || null, note: "Already on Calendar — concurrent send created nothing." } };
    }
    const claim = { promise: null, cancelled: null };
    const send = (async () => {
      const proj = kbProjectPlan(plan);
      const ac = plan.aircraftId ? ensureAvBucket(s, "aircraft", userId).find((a) => a.id === plan.aircraftId) : null;
      const minutes = proj.ete_minutes && proj.ete_minutes > 0 ? proj.ete_minutes : 60;
      let res;
      try {
        res = await fn(ctx, { id: null, data: {}, meta: {} }, {
          title: `Flight ${plan.from} → ${plan.to}${ac ? ` (${ac.tail})` : ""}`,
          description: [
            `Saved flight plan from Aviation — The Kneeboard Chart: ${plan.from} to ${plan.to}${plan.waypoints?.length ? ` via ${plan.waypoints.join(", ")}` : ""}.`,
            proj.distance_nm != null ? `Route distance ${proj.distance_nm} NM (${proj.distanceBasis}).` : "Distance not computed — route coordinates were not sourced.",
            proj.ete_minutes != null ? `Still-air ETE ${proj.ete_minutes} min at stated TAS; no wind correction.` : "ETE not computed — the calendar block length is not an ETE.",
            proj.missingInputs.length ? `Missing plan inputs: ${proj.missingInputs.join(", ")}.` : "",
            "Planning aid only — not filed with ATC. Check official sources before flight.",
          ].filter(Boolean).join(" "),
          start: start.toISOString(),
          end: new Date(start.getTime() + minutes * 60000).toISOString(),
          allDay: false,
        });
      } catch (_e) {
        return { ok: false, error: "Calendar refused the event — nothing was sent." };
      }
      const event = res?.result?.event || res?.event || null;
      if (!res?.ok || !event?.id) return { ok: false, error: "Calendar refused the event — nothing was sent." };
      if (claim.cancelled || !map.has(plan.id) || plan.status === "draft") {
        const removed = await kbRemoveCalendarEvent(ctx, event.id);
        return { ok: false, error: removed
          ? `Calendar send cancelled — ${claim.cancelled || "plan changed in flight"}; the event created in flight was removed.`
          : `Calendar send cancelled — ${claim.cancelled || "plan changed in flight"}; event ${event.id} was created in flight and could not be removed automatically — delete it in Calendar.` };
      }
      plan.calendarEventId = event.id;
      plan.calendarSentAt = nowIsoAv();
      saveAviationState();
      return { ok: true, result: { deduped: false, eventId: event.id, eventTitle: event.title || null, note: "Saved plan is on Calendar at its recorded departure. Sending again dedupes. This does not file anything with ATC." } };
    })();
    claim.promise = send;
    kbCalendarInFlight.set(claimKey, claim);
    try { return await send; } finally { kbCalendarInFlight.delete(claimKey); }
  });


};
