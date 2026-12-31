// server/domains/astronomy.js
// Domain actions for astronomy: celestial position, observation planning,
// orbital mechanics, plus real-data NASA APIs (APOD, ISS location, near-earth-object lookup).
//
// Free data sources:
//   • NASA APOD (Astronomy Picture of the Day): api.nasa.gov/planetary/apod
//     Optional NASA_API_KEY env; falls back to DEMO_KEY (rate-limited to 30/hr).
//   • Where Is The ISS At: api.wheretheiss.at/v1/satellites/25544 — no key needed.
//   • NASA NeoWs (Near Earth Objects): api.nasa.gov/neo/rest/v1/feed — uses NASA_API_KEY.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { openMeteoJson } from "../lib/weather-feed-sources.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

const NASA_API_BASE = "https://api.nasa.gov";
const ISS_API_BASE = "https://api.wheretheiss.at/v1/satellites/25544";

// ─── Ephemeris / sky-chart astronomical computation ────────────────────
// All pure math — no synthetic catalogues, every value derived from
// standard astronomy algorithms (Meeus) given observer lat/lon/time.

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

// Real J2000 mean RA/Dec (degrees) + apparent magnitude for the brightest
// fixed stars. These are catalogued physical constants (Hipparcos/Yale
// Bright Star), not seed/demo data — they identify real objects in the sky.
const BRIGHT_STARS = [
  { name: "Sirius", ra: 101.287, dec: -16.716, mag: -1.46, con: "CMa" },
  { name: "Canopus", ra: 95.988, dec: -52.696, mag: -0.74, con: "Car" },
  { name: "Arcturus", ra: 213.915, dec: 19.182, mag: -0.05, con: "Boo" },
  { name: "Vega", ra: 279.234, dec: 38.784, mag: 0.03, con: "Lyr" },
  { name: "Capella", ra: 79.172, dec: 45.998, mag: 0.08, con: "Aur" },
  { name: "Rigel", ra: 78.634, dec: -8.202, mag: 0.13, con: "Ori" },
  { name: "Procyon", ra: 114.825, dec: 5.225, mag: 0.34, con: "CMi" },
  { name: "Betelgeuse", ra: 88.793, dec: 7.407, mag: 0.50, con: "Ori" },
  { name: "Achernar", ra: 24.429, dec: -57.237, mag: 0.46, con: "Eri" },
  { name: "Altair", ra: 297.696, dec: 8.868, mag: 0.77, con: "Aql" },
  { name: "Aldebaran", ra: 68.980, dec: 16.509, mag: 0.85, con: "Tau" },
  { name: "Antares", ra: 247.352, dec: -26.432, mag: 1.09, con: "Sco" },
  { name: "Spica", ra: 201.298, dec: -11.161, mag: 1.04, con: "Vir" },
  { name: "Pollux", ra: 116.329, dec: 28.026, mag: 1.14, con: "Gem" },
  { name: "Fomalhaut", ra: 344.413, dec: -29.622, mag: 1.16, con: "PsA" },
  { name: "Deneb", ra: 310.358, dec: 45.280, mag: 1.25, con: "Cyg" },
  { name: "Regulus", ra: 152.093, dec: 11.967, mag: 1.35, con: "Leo" },
  { name: "Castor", ra: 113.650, dec: 31.888, mag: 1.58, con: "Gem" },
  { name: "Bellatrix", ra: 81.283, dec: 6.350, mag: 1.64, con: "Ori" },
  { name: "Polaris", ra: 37.954, dec: 89.264, mag: 1.98, con: "UMi" },
  { name: "Alnitak", ra: 85.190, dec: -1.943, mag: 1.74, con: "Ori" },
  { name: "Alnilam", ra: 84.053, dec: -1.202, mag: 1.69, con: "Ori" },
  { name: "Mintaka", ra: 83.002, dec: -0.299, mag: 2.23, con: "Ori" },
  { name: "Dubhe", ra: 165.932, dec: 61.751, mag: 1.79, con: "UMa" },
  { name: "Merak", ra: 165.460, dec: 56.382, mag: 2.37, con: "UMa" },
  { name: "Alkaid", ra: 206.885, dec: 49.313, mag: 1.86, con: "UMa" },
  { name: "Mizar", ra: 200.981, dec: 54.925, mag: 2.23, con: "UMa" },
  { name: "Alioth", ra: 193.507, dec: 55.960, mag: 1.77, con: "UMa" },
  { name: "Megrez", ra: 183.857, dec: 57.033, mag: 3.31, con: "UMa" },
  { name: "Phecda", ra: 178.458, dec: 53.695, mag: 2.44, con: "UMa" },
];

// Constellation stick-figure lines — each pair references BRIGHT_STARS by
// name. Standard IAU asterism connectivity, a topological fact not data.
const CONSTELLATION_LINES = [
  { name: "Orion", segments: [["Betelgeuse", "Bellatrix"], ["Bellatrix", "Mintaka"], ["Mintaka", "Alnilam"], ["Alnilam", "Alnitak"], ["Alnitak", "Betelgeuse"], ["Bellatrix", "Rigel"], ["Alnitak", "Rigel"]] },
  { name: "Ursa Major (Big Dipper)", segments: [["Dubhe", "Merak"], ["Merak", "Phecda"], ["Phecda", "Megrez"], ["Megrez", "Dubhe"], ["Megrez", "Alioth"], ["Alioth", "Mizar"], ["Mizar", "Alkaid"]] },
  { name: "Gemini", segments: [["Castor", "Pollux"]] },
];

function julianDate(d) {
  return d.getTime() / 86400000 + 2440587.5;
}
// Greenwich Mean Sidereal Time in degrees (Meeus 12.4, low precision form).
function gmstDeg(d) {
  const jd = julianDate(d);
  const T = (jd - 2451545.0) / 36525.0;
  let gmst = 280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T - (T * T * T) / 38710000.0;
  return ((gmst % 360) + 360) % 360;
}
// Equatorial (RA deg, Dec deg) -> horizontal (alt, az) for observer.
function equatorialToHorizontal(raDeg, decDeg, latDeg, lonDeg, date) {
  const lst = (gmstDeg(date) + lonDeg) % 360;
  const ha = (((lst - raDeg) % 360) + 360) % 360 * DEG;
  const dec = decDeg * DEG, lat = latDeg * DEG;
  const alt = Math.asin(Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha));
  let az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  az = (az * RAD + 180) % 360;
  return { altitude: alt * RAD, azimuth: az };
}
// Sun ecliptic position -> equatorial (Meeus 25, low precision).
function sunEquatorial(date) {
  const jd = julianDate(date);
  const n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = 23.439 * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda)) * RAD;
  return { ra: ((ra % 360) + 360) % 360, dec, lambdaDeg: ((lambda * RAD) % 360 + 360) % 360 };
}
// Closest a telescope may be sent to the Sun. A slew can sweep past its
// target, so this is a margin, not the size of the Sun's glare.
const SUN_GUARD_DEG = 15;
/** Degrees on the sky between a target and the Sun. */
function sunSeparation(ra, dec, date) {
  const sun = sunEquatorial(date);
  const a = dec * DEG, b = sun.dec * DEG, d = (ra - sun.ra) * DEG;
  return Math.acos(Math.max(-1, Math.min(1,
    Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d)))) * RAD;
}
/**
 * Why a slew to this target is refused, or null when it is fine. The guard
 * lifts only when a known place says the Sun is properly down; with no place
 * it always holds.
 */
function sunRefusal(name, ra, dec, obs, date = new Date()) {
  const sep = sunSeparation(ra, dec, date);
  if (sep >= SUN_GUARD_DEG) return null;
  if (obs) {
    const sun = sunEquatorial(date);
    if (equatorialToHorizontal(sun.ra, sun.dec, obs.latitude, obs.longitude, date).altitude < -6) return null;
  }
  return {
    ok: false,
    error: "too_close_to_sun",
    message: `${name} is ${sep.toFixed(1)}° from the Sun right now. Pointing a telescope that close can blind you and burn the camera, so Concord won't send it. Try again once it is more than ${SUN_GUARD_DEG}° away.`,
    sunSeparationDeg: Math.round(sep * 10) / 10,
  };
}
// Moon position (Meeus low-precision) -> equatorial + illuminated fraction.
function moonState(date) {
  const jd = julianDate(date);
  const T = (jd - 2451545.0) / 36525.0;
  const Lp = 218.316 + 481267.881 * T;
  const M = (357.529 + 35999.050 * T) * DEG;
  const Mp = (134.963 + 477198.867 * T) * DEG;
  const D = (297.850 + 445267.112 * T) * DEG;
  const F = (93.272 + 483202.018 * T) * DEG;
  const lon = Lp + 6.289 * Math.sin(Mp) - 1.274 * Math.sin(Mp - 2 * D) + 0.658 * Math.sin(2 * D)
    + 0.214 * Math.sin(2 * Mp) - 0.186 * Math.sin(M) - 0.114 * Math.sin(2 * F);
  const lat = 5.128 * Math.sin(F) + 0.281 * Math.sin(Mp + F) - 0.278 * Math.sin(F - Mp)
    + 0.173 * Math.sin(2 * D - F);
  const lambda = lon * DEG, beta = lat * DEG, eps = 23.439 * DEG;
  const ra = Math.atan2(Math.sin(lambda) * Math.cos(eps) - Math.tan(beta) * Math.sin(eps), Math.cos(lambda)) * RAD;
  const dec = Math.asin(Math.sin(beta) * Math.cos(eps) + Math.cos(beta) * Math.sin(eps) * Math.sin(lambda)) * RAD;
  // Phase angle from Sun-Moon elongation.
  const sun = sunEquatorial(date);
  const elong = Math.acos(Math.cos((lon - sun.lambdaDeg) * DEG) * Math.cos(beta));
  const phaseAngle = Math.PI - elong;
  const illum = (1 + Math.cos(phaseAngle)) / 2;
  // Age in days since new moon.
  const age = ((((lon - sun.lambdaDeg) % 360) + 360) % 360) / 360 * 29.530588853;
  return { ra: ((ra % 360) + 360) % 360, dec, illumination: illum, ageDays: age };
}
// Parse a user-supplied numeric, rejecting non-finite poison (Infinity/NaN/
// 1e308 overflow). Returns the fallback when the value is absent or empty and
// `null` when the value is present but non-finite — so callers can fail CLOSED
// instead of leaking Infinity/NaN into computed astronomy results.
function finiteOr(v, fallback, maxAbs = 1e15) {
  if (v === undefined || v === null || v === "") return fallback;
  const n = parseFloat(v);
  // Reject non-finite (Infinity/NaN) AND absurd magnitudes that overflow
  // downstream products (e.g. 1e308 × 9.461e12 → Infinity). 1e15 is far
  // beyond any sane astronomy input (RA/Dec, AU, light-years, solar masses).
  if (!Number.isFinite(n) || Math.abs(n) > maxAbs) return null;
  return n;
}
const MOON_PHASE_NAMES = [
  "New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous",
  "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent",
];
function moonPhaseName(ageDays) {
  const idx = Math.floor(((ageDays / 29.530588853) * 8 + 0.5)) % 8;
  return MOON_PHASE_NAMES[idx];
}
// ─── Planet ephemeris (real Keplerian elements) ───────────────────────
// J2000 mean orbital elements + secular rates for the 8 planets, from
// NASA JPL "Keplerian Elements for Approximate Positions of the Major
// Planets" (E. M. Standish, ssd.jpl.nasa.gov/planets/approx_pos.html,
// table 1, epoch J2000, valid 1800-2050). Columns: a (AU), e, I (deg),
// L (mean longitude, deg), ϖ (longitude of perihelion, deg), Ω
// (longitude of ascending node, deg); the second value of each pair is
// the per-century rate. These are documented physical constants, NOT
// synthetic/demo data — they identify the real planets' real orbits.
const PLANET_ELEMENTS = {
  Mercury: { a: [0.38709927, 0.00000037], e: [0.20563593, 0.00001906], I: [7.00497902, -0.00594749], L: [252.25032350, 149472.67411175], peri: [77.45779628, 0.16047689], node: [48.33076593, -0.12534081] },
  Venus:   { a: [0.72333566, 0.00000390], e: [0.00677672, -0.00004107], I: [3.39467605, -0.00078890], L: [181.97909950, 58517.81538729], peri: [131.60246718, 0.00268329], node: [76.67984255, -0.27769418] },
  Earth:   { a: [1.00000261, 0.00000562], e: [0.01671123, -0.00004392], I: [-0.00001531, -0.01294668], L: [100.46457166, 35999.37244981], peri: [102.93768193, 0.32327364], node: [0.0, 0.0] },
  Mars:    { a: [1.52371034, 0.00001847], e: [0.09339410, 0.00007882], I: [1.84969142, -0.00813131], L: [-4.55343205, 19140.30268499], peri: [-23.94362959, 0.44441088], node: [49.55953891, -0.29257343] },
  Jupiter: { a: [5.20288700, -0.00011607], e: [0.04838624, -0.00013253], I: [1.30439695, -0.00183714], L: [34.39644051, 3034.74612775], peri: [14.72847983, 0.21252668], node: [100.47390909, 0.20469106] },
  Saturn:  { a: [9.53667594, -0.00125060], e: [0.05386179, -0.00050991], I: [2.48599187, 0.00193609], L: [49.95424423, 1222.49362201], peri: [92.59887831, -0.41897216], node: [113.66242448, -0.28867794] },
  Uranus:  { a: [19.18916464, -0.00196176], e: [0.04725744, -0.00004397], I: [0.77263783, -0.00242939], L: [313.23810451, 428.48202785], peri: [170.95427630, 0.40805281], node: [74.01692503, 0.04240589] },
  Neptune: { a: [30.06992276, 0.00026291], e: [0.00859048, 0.00005105], I: [1.77004347, 0.00035372], L: [-55.12002969, 218.45945325], peri: [44.96476227, -0.32241464], node: [131.78422574, -0.00508664] },
};

// Solve Kepler's equation M = E - e·sinE (radians) by Newton iteration.
function solveKepler(Mrad, e) {
  let E = Mrad;
  for (let i = 0; i < 12; i++) {
    const dE = (E - e * Math.sin(E) - Mrad) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-9) break;
  }
  return E;
}

// Heliocentric ecliptic rectangular coords (AU, J2000 frame) of a planet
// from its Keplerian elements at the given date. Standard two-body math.
function planetHelio(name, date) {
  const el = PLANET_ELEMENTS[name];
  if (!el) return null;
  const jd = julianDate(date);
  const T = (jd - 2451545.0) / 36525.0; // Julian centuries past J2000
  const a = el.a[0] + el.a[1] * T;
  const e = el.e[0] + el.e[1] * T;
  const I = (el.I[0] + el.I[1] * T) * DEG;
  const L = el.L[0] + el.L[1] * T;
  const peri = el.peri[0] + el.peri[1] * T;
  const node = (el.node[0] + el.node[1] * T) * DEG;
  const w = (peri - el.node[0] - el.node[1] * T) * DEG; // argument of perihelion
  let M = (L - peri) % 360; // mean anomaly (deg)
  M = ((M + 180) % 360 + 360) % 360 - 180; // wrap to [-180,180]
  const E = solveKepler(M * DEG, e);
  // Position in orbital plane.
  const xv = a * (Math.cos(E) - e);
  const yv = a * Math.sqrt(1 - e * e) * Math.sin(E);
  // Rotate orbital plane → J2000 ecliptic (by ω, I, Ω).
  const cosw = Math.cos(w), sinw = Math.sin(w);
  const cosO = Math.cos(node), sinO = Math.sin(node);
  const cosI = Math.cos(I), sinI = Math.sin(I);
  const x = (cosw * cosO - sinw * sinO * cosI) * xv + (-sinw * cosO - cosw * sinO * cosI) * yv;
  const y = (cosw * sinO + sinw * cosO * cosI) * xv + (-sinw * sinO + cosw * cosO * cosI) * yv;
  const z = (sinw * sinI) * xv + (cosw * sinI) * yv;
  return { x, y, z };
}

// Geocentric equatorial RA (deg) / Dec (deg) of a planet at the date.
function planetEquatorial(name, date) {
  const p = planetHelio(name, date);
  const earth = planetHelio("Earth", date);
  if (!p || !earth) return null;
  // Geocentric ecliptic vector = planet - Earth.
  const xe = p.x - earth.x, ye = p.y - earth.y, ze = p.z - earth.z;
  // Ecliptic → equatorial rotation by the obliquity ε.
  const eps = 23.43928 * DEG;
  const xq = xe;
  const yq = ye * Math.cos(eps) - ze * Math.sin(eps);
  const zq = ye * Math.sin(eps) + ze * Math.cos(eps);
  let ra = Math.atan2(yq, xq) * RAD;
  ra = ((ra % 360) + 360) % 360;
  const dec = Math.atan2(zq, Math.hypot(xq, yq)) * RAD;
  return { ra, dec };
}

// Resolve a body NAME → geocentric equatorial { ra(deg), dec(deg) } at the
// given date. Planets are computed live (Standish elements above); the Sun
// and Moon via the existing low-precision ephemeris; bright stars from the
// real J2000 BRIGHT_STARS catalog. Returns null for an unknown name.
function resolveBodyEquatorial(name, date) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  if (!key) return null;
  if (key === "sun") { const s = sunEquatorial(date); return { ra: s.ra, dec: s.dec, kind: "sun" }; }
  if (key === "moon") { const m = moonState(date); return { ra: m.ra, dec: m.dec, kind: "moon" }; }
  const planetName = Object.keys(PLANET_ELEMENTS).find((p) => p.toLowerCase() === key);
  if (planetName && planetName !== "Earth") {
    const eq = planetEquatorial(planetName, date);
    if (eq) return { ra: eq.ra, dec: eq.dec, kind: "planet" };
  }
  const star = BRIGHT_STARS.find((s) => s.name.toLowerCase() === key);
  if (star) return { ra: star.ra, dec: star.dec, kind: "star", constellation: star.con, magnitude: star.mag };
  return null;
}

// Rise/set time (UTC ms) for given equatorial coords by sampling altitude.
function riseSetTimes(raFn, latDeg, lonDeg, baseDate, horizonDeg = 0) {
  let rise = null, set = null, prevAlt = null;
  const start = new Date(baseDate); start.setUTCHours(0, 0, 0, 0);
  for (let m = 0; m <= 1440; m += 10) {
    const t = new Date(start.getTime() + m * 60000);
    const eq = raFn(t);
    const h = equatorialToHorizontal(eq.ra, eq.dec, latDeg, lonDeg, t).altitude;
    if (prevAlt !== null) {
      if (prevAlt < horizonDeg && h >= horizonDeg && rise === null) rise = t.getTime();
      if (prevAlt >= horizonDeg && h < horizonDeg && set === null) set = t.getTime();
    }
    prevAlt = h;
  }
  return { rise, set };
}

export default function registerAstronomyActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // celestialPosition — "where is this object in my sky right now?"
  //
  // TWO input shapes, both real:
  //   (1) BODY NAME path (what the AstronomyActionPanel sends):
  //       { body | name, observerLat | latitude, observerLng | longitude, date? }
  //       The name is resolved to RA/Dec via resolveBodyEquatorial — planets
  //       from live Standish/JPL Keplerian elements, Sun/Moon from the
  //       ephemeris, bright stars from the real J2000 catalog.
  //   (2) RA/DEC COORDINATE path (still supported, unchanged contract):
  //       { rightAscension (hours), declination (deg), latitude, longitude }
  //
  // Output carries BOTH the canonical long field names (object/altitude/
  // azimuth) AND the panel's short aliases (body/alt/az) so the rendering
  // side resolves whichever it reads.
  registerLensAction("astronomy", "celestialPosition", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    // Observer accepts either {observerLat,observerLng} (panel) or
    // {latitude,longitude} (coordinate path); both default to NYC.
    const lat = finiteOr(data.observerLat ?? data.latitude, 40.7);
    const lon = finiteOr(data.observerLng ?? data.longitude, -74.0);
    if (lat === null || lon === null) {
      return { ok: false, error: "observerLat/observerLng (latitude/longitude) must be finite numbers" };
    }
    // Resolve the observing instant: the panel sends an ISO `date`.
    let when = new Date();
    if (data.date != null) {
      const d = new Date(String(data.date));
      if (!Number.isNaN(d.getTime())) when = d;
    }

    // Determine RA(deg)/Dec(deg) — by NAME if given, else from raw coords.
    const bodyName = data.body ?? data.name ?? artifact.title;
    let raDeg, decDeg, raHours, resolvedName, kind = null, constellation = null, magnitude = null;
    const resolved = bodyName ? resolveBodyEquatorial(bodyName, when) : null;
    if (resolved) {
      raDeg = resolved.ra;
      decDeg = resolved.dec;
      raHours = raDeg / 15;
      resolvedName = String(bodyName);
      kind = resolved.kind;
      constellation = resolved.constellation ?? null;
      magnitude = resolved.magnitude ?? null;
    } else {
      // Coordinate path: rightAscension is in HOURS, declination in degrees.
      const raH = finiteOr(data.rightAscension, 0);
      const dec = finiteOr(data.declination, 0);
      if (raH === null || dec === null) {
        return { ok: false, error: "rightAscension/declination must be finite numbers (or pass a known body name)" };
      }
      // A name was supplied but unknown ⇒ fail honestly, don't silently
      // pretend it's at RA/Dec 0,0.
      if (bodyName && data.rightAscension == null && data.declination == null) {
        return { ok: false, error: `unknown body "${bodyName}" — pass a known planet/star/Sun/Moon or rightAscension+declination` };
      }
      raHours = raH;
      raDeg = ((raH * 15) % 360 + 360) % 360;
      decDeg = dec;
      resolvedName = bodyName ? String(bodyName) : null;
    }

    // Real horizontal coords via the Meeus equatorial→horizontal transform
    // (degrees in, alt/az out) at the resolved instant for the observer.
    const h = equatorialToHorizontal(raDeg, decDeg, lat, lon, when);
    const altitude = Math.round(h.altitude * 10) / 10;
    const azimuth = Math.round(((h.azimuth % 360) + 360) % 360 * 10) / 10;
    const bestViewing = altitude > 30 ? "excellent" : altitude > 15 ? "good" : altitude > 0 ? "low-on-horizon" : "below-horizon";
    return {
      ok: true,
      result: {
        // Canonical long names (coordinate-path callers + tests).
        object: resolvedName,
        ra: `${Math.round(raHours * 1000) / 1000}h`,
        dec: `${Math.round(decDeg * 100) / 100}°`,
        altitude, azimuth,
        // Panel-facing short aliases (AstronomyActionPanel renders these).
        body: resolvedName,
        alt: altitude,
        az: azimuth,
        kind, constellation, magnitude,
        visible: altitude > 0,
        bestViewing,
        when: when.toISOString(),
        observerLocation: { lat, lon },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("astronomy", "planObservation", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const targets = data.targets || [];
    if (targets.length === 0) return { ok: true, result: { message: "Add observation targets with RA/Dec coordinates." } };
    const moonPhase = ((new Date().getTime() / 86400000 - 10) % 29.53) / 29.53; // approximate
    const moonIllumination = Math.round(Math.abs(Math.cos(moonPhase * 2 * Math.PI)) * 100);
    const darknessFactor = moonIllumination < 25 ? "excellent" : moonIllumination < 50 ? "good" : moonIllumination < 75 ? "fair" : "poor";
    const planned = targets.map(t => ({ name: t.name, type: t.type || "star", magnitude: parseFloat(t.magnitude) || 0, difficulty: parseFloat(t.magnitude) > 6 ? "telescope-only" : parseFloat(t.magnitude) > 4 ? "binoculars" : "naked-eye", priority: parseFloat(t.magnitude) <= 2 ? "high" : "medium" }));
    return { ok: true, result: { moonIllumination: `${moonIllumination}%`, darknessFactor, targets: planned, bestTargets: planned.filter(t => t.difficulty === "naked-eye"), equipmentNeeded: planned.some(t => t.difficulty === "telescope-only") ? "Telescope recommended" : "Binoculars sufficient" } };
  });

  registerLensAction("astronomy", "lightTravelTime", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const distanceLY = finiteOr(data.distanceLightYears, 0);
    const distancePC = finiteOr(data.distanceParsecs, 0);
    const distanceAU = finiteOr(data.distanceAU, 0);
    if (distanceLY === null || distancePC === null || distanceAU === null) {
      return { ok: false, error: "distance must be a finite number" };
    }
    const lyFinal = distanceLY || distancePC * 3.2616 || distanceAU * 0.0000158;
    if (lyFinal === 0) return { ok: true, result: { message: "Provide distance in light-years, parsecs, or AU." } };
    const lightSpeed = 299792.458; // km/s
    const seconds = lyFinal * 365.25 * 86400;
    const km = lyFinal * 9.461e12;
    return { ok: true, result: { object: data.name || artifact.title, distanceLightYears: Math.round(lyFinal * 1000) / 1000, distanceParsecs: Math.round(lyFinal / 3.2616 * 1000) / 1000, distanceKm: km.toExponential(3), travelTimeLight: lyFinal < 0.001 ? `${Math.round(seconds)} seconds` : lyFinal < 1 ? `${Math.round(lyFinal * 365.25)} days` : `${Math.round(lyFinal * 100) / 100} years`, lookbackTime: `We see this object as it was ${Math.round(lyFinal * 100) / 100} years ago` } };
  });

  registerLensAction("astronomy", "orbitalMechanics", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const semiMajorRaw = finiteOr(data.semiMajorAxis, 1); // AU
    const eccRaw = finiteOr(data.eccentricity, 0);
    const massRaw = finiteOr(data.centralMass, 1); // solar masses
    if (semiMajorRaw === null || eccRaw === null || massRaw === null) {
      return { ok: false, error: "semiMajorAxis/eccentricity/centralMass must be finite numbers" };
    }
    // Clamp to physically-valid ranges so Kepler's law can't divide-by-zero
    // or take a root of a negative — fail CLOSED, never emit NaN/Infinity.
    const semiMajorAU = semiMajorRaw > 0 ? semiMajorRaw : 1;
    const eccentricity = Math.max(0, Math.min(0.999999, eccRaw));
    const massSolar = massRaw > 0 ? massRaw : 1;
    // Kepler's third law: T² = a³/M (years, AU, solar masses)
    const periodYears = Math.sqrt(Math.pow(semiMajorAU, 3) / massSolar);
    const perihelion = semiMajorAU * (1 - eccentricity);
    const aphelion = semiMajorAU * (1 + eccentricity);
    const orbitalVelocity = 29.78 / Math.sqrt(semiMajorAU); // km/s, simplified
    return { ok: true, result: { object: data.name || artifact.title, semiMajorAxisAU: semiMajorAU, eccentricity, periodYears: Math.round(periodYears * 1000) / 1000, periodDays: Math.round(periodYears * 365.25 * 10) / 10, perihelionAU: Math.round(perihelion * 1000) / 1000, aphelionAU: Math.round(aphelion * 1000) / 1000, avgOrbitalVelocityKmS: Math.round(orbitalVelocity * 10) / 10, orbitType: eccentricity < 0.05 ? "nearly-circular" : eccentricity < 0.5 ? "elliptical" : "highly-eccentric" } };
  });

  /**
   * apod — Astronomy Picture of the Day from NASA.
   * Free; NASA_API_KEY env optional (falls back to DEMO_KEY).
   * params: { date?: "YYYY-MM-DD" — defaults to today }
   */
  registerLensAction("astronomy", "apod", async (_ctx, _artifact, params = {}) => {
    const apiKey = process.env.NASA_API_KEY || "DEMO_KEY";
    const date = params.date ? `&date=${encodeURIComponent(String(params.date))}` : "";
    const url = `${NASA_API_BASE}/planetary/apod?api_key=${encodeURIComponent(apiKey)}${date}`;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`nasa apod ${r.status}`);
      const data = await r.json();
      return {
        ok: true,
        result: {
          date: data.date,
          title: data.title,
          explanation: data.explanation,
          mediaType: data.media_type,
          url: data.url,
          hdurl: data.hdurl || null,
          copyright: data.copyright || null,
          source: "nasa-apod",
          usingDemoKey: apiKey === "DEMO_KEY",
        },
      };
    } catch (e) {
      return { ok: false, error: `nasa apod unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * iss-current-location — Real-time International Space Station
   * latitude/longitude/altitude/velocity. Free, no API key.
   */
  registerLensAction("astronomy", "iss-current-location", async (_ctx, _artifact, _params = {}) => {
    try {
      const r = await fetch(ISS_API_BASE);
      if (!r.ok) throw new Error(`iss api ${r.status}`);
      const data = await r.json();
      return {
        ok: true,
        result: {
          satelliteId: data.id,
          name: data.name,
          latitude: data.latitude,
          longitude: data.longitude,
          altitudeKm: data.altitude,
          velocityKmH: data.velocity,
          visibility: data.visibility,
          footprintKm: data.footprint,
          solarLatitude: data.solar_lat,
          solarLongitude: data.solar_lon,
          timestamp: data.timestamp,
          daynum: data.daynum,
          units: data.units,
          source: "wheretheiss.at",
        },
      };
    } catch (e) {
      return { ok: false, error: `iss api unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * near-earth-objects — NASA NeoWs feed of asteroids/comets passing
   * close to Earth in a given date range (max 7 days).
   * Requires NASA_API_KEY (DEMO_KEY rate-limited).
   * params: { startDate: "YYYY-MM-DD", endDate?: "YYYY-MM-DD" }
   */
  registerLensAction("astronomy", "near-earth-objects", async (_ctx, _artifact, params = {}) => {
    const startDate = String(params.startDate || new Date().toISOString().slice(0, 10));
    const endDate = String(params.endDate || startDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return { ok: false, error: "startDate / endDate must be YYYY-MM-DD" };
    }
    const apiKey = process.env.NASA_API_KEY || "DEMO_KEY";
    const url = `${NASA_API_BASE}/neo/rest/v1/feed?start_date=${startDate}&end_date=${endDate}&api_key=${encodeURIComponent(apiKey)}`;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`neows ${r.status}`);
      const data = await r.json();
      const objects = [];
      for (const [date, list] of Object.entries(data.near_earth_objects || {})) {
        for (const obj of list) {
          const approach = obj.close_approach_data?.[0];
          objects.push({
            id: obj.id,
            name: obj.name,
            absoluteMagnitude: obj.absolute_magnitude_h,
            estimatedDiameterMeters: {
              min: obj.estimated_diameter?.meters?.estimated_diameter_min,
              max: obj.estimated_diameter?.meters?.estimated_diameter_max,
            },
            potentiallyHazardous: obj.is_potentially_hazardous_asteroid,
            sentryObject: obj.is_sentry_object || false,
            approach: approach ? {
              date,
              relativeVelocityKmH: parseFloat(approach.relative_velocity?.kilometers_per_hour),
              missDistanceKm: parseFloat(approach.miss_distance?.kilometers),
              missDistanceLunar: parseFloat(approach.miss_distance?.lunar),
              orbitingBody: approach.orbiting_body,
            } : null,
            nasaJplUrl: obj.nasa_jpl_url,
          });
        }
      }
      objects.sort((a, b) => (a.approach?.missDistanceKm || Infinity) - (b.approach?.missDistanceKm || Infinity));
      return {
        ok: true,
        result: {
          startDate, endDate,
          objects,
          count: objects.length,
          hazardousCount: objects.filter((o) => o.potentiallyHazardous).length,
          source: "nasa-neows",
          usingDemoKey: apiKey === "DEMO_KEY",
        },
      };
    } catch (e) {
      return { ok: false, error: `neows unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Stellarium + SkySafari 2026 parity — sky observation ───────────
  // Observing targets, observation log, sessions with sky conditions,
  // equipment, a wishlist, astronomical events, and a built-in catalog
  // of real famous deep-sky objects.

  function getAstroState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.astronomyLens) STATE.astronomyLens = {};
    const s = STATE.astronomyLens;
    for (const k of ["targets", "observations", "sessions", "equipment", "wishlist", "events"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveAstroState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const asId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const asNow = () => new Date().toISOString();
  const asAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const asListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const asNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const asClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const asDay = (v) => asClean(v, 10).slice(0, 10);
  const findTarget = (s, userId, id) => (s.targets.get(userId) || []).find((t) => t.id === id) || null;

  const OBJECT_TYPES = ["planet", "moon", "star", "double_star", "galaxy", "nebula", "cluster", "comet", "asteroid", "other"];

  // ── Standing hardening (lens 19): strict/atomic writes, no coercion ──
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const sErr = (message) => ({ ok: false, error: "invalid_input", message });
  const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
  function vStr(v, max, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string") return { error: `${label} must be text.` };
    const t = v.trim();
    if (!t) return required ? { error: `${label} is required.` } : { value: null };
    if (t.length > max) return { error: `${label} must be ${max} characters or fewer.` };
    return { value: t };
  }
  function vNum(v, min, max, label, required = false, integer = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "number" || !Number.isFinite(v)) return { error: `${label} must be a number.` };
    if (integer && !Number.isInteger(v)) return { error: `${label} must be a whole number.` };
    if (v < min || v > max) return { error: `${label} must be between ${min} and ${max}.` };
    return { value: v };
  }
  function vEnum(v, values, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string" || !values.includes(v.toLowerCase())) return { error: `${label} must be one of: ${values.join(", ")}.` };
    return { value: v.toLowerCase() };
  }
  function vDate(v, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `${label} must be a real date (YYYY-MM-DD).` };
    const d = new Date(`${v}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return { error: `${label} must be a real date (YYYY-MM-DD).` };
    return { value: v };
  }
  function vId(v, label) {
    if (typeof v !== "string" || !v.trim() || v.trim().length > 80 || RESERVED_IDS.has(v.trim()))
      {return { error: `${label} is required.` };}
    return { value: v.trim() };
  }
  function vKeys(params, allowed, label) {
    if (!isObj(params)) return { error: `${label} input must be an object.` };
    const extra = Object.keys(params).filter((k) => !allowed.includes(k));
    return extra.length ? { error: `Unknown field${extra.length > 1 ? "s" : ""} for ${label}: ${extra.join(", ")}.` } : {};
  }
  const SEEING = ["excellent", "good", "average", "poor"];
  const EQUIP_KINDS = ["telescope", "eyepiece", "camera", "binoculars", "mount", "filter", "other"];
  const EVENT_KINDS = ["eclipse", "meteor_shower", "conjunction", "opposition", "transit", "comet", "other"];
  // Record specs drive legacy clone-reconcile AND strict import with one
  // field table, so export always reimports. Legacy: clamp/truncate/
  // skip-and-name, stored rows byte-preserved. Strict: any issue refuses.
  const RECORD_SPECS = {
    targets: [
      ["name", "str", 120, true], ["type", "enum", OBJECT_TYPES, false, "other"],
      ["constellation", "str", 60], ["magnitude", "num", -30, 30],
      ["ra", "str", 24], ["dec", "str", 24], ["catalogId", "str", 24],
    ],
    observations: [
      ["targetId", "id"], ["targetName", "str", 120, true], ["sessionId", "id"],
      ["date", "date", null, true], ["equipment", "str", 120],
      ["conditions", "str", 120], ["notes", "str", 800],
      ["rating", "int", 0, 5, false, 0],
    ],
    sessions: [
      ["date", "date", null, true], ["location", "str", 120],
      ["bortle", "int", 1, 9, false, 5], ["seeing", "enum", SEEING, false, "average"],
      ["transparency", "enum", SEEING, false, "average"], ["notes", "str", 500],
      ["roomId", "id"], ["shared", "bool"],
    ],
    equipment: [
      ["name", "str", 120, true], ["kind", "enum", EQUIP_KINDS, false, "telescope"],
      ["specs", "str", 200], ["aperture", "num", 0, 100000], ["focalLength", "num", 0, 1000000],
    ],
    wishlist: [
      ["name", "str", 120, true], ["type", "enum", OBJECT_TYPES, false, "other"],
      ["constellation", "str", 60], ["priority", "enum", ["high", "medium", "low"], false, "medium"],
    ],
    events: [
      ["name", "str", 120, true], ["date", "date", null, true],
      ["kind", "enum", EVENT_KINDS, false, "other"], ["notes", "str", 400],
    ],
  };
  const RECORD_CAPS = { targets: 500, observations: 2000, sessions: 1000, equipment: 500, wishlist: 500, events: 500 };
  function cleanRecord(kind, raw, issues, strict = false) {
    const label = kind.slice(0, -1);
    if (!isObj(raw)) { issues.push(`${label} skipped: not an object`); return null; }
    const spec = RECORD_SPECS[kind];
    const known = new Set(["id", "createdAt", "updatedAt", "importedFrom", ...spec.map((f) => f[0])]);
    for (const k of Object.keys(raw)) if (!known.has(k)) issues.push(`${label} ${raw.id || "?"}: unknown field ${k} dropped`);
    const idR = vId(raw.id, `${label} id`);
    if (idR.error) { issues.push(`${label} skipped: ${idR.error}`); return null; }
    const out = { id: idR.value };
    let bad = false;
    for (const [key, type, a, b, def] of spec) {
      const required = b === true;
      const v = raw[key];
      const fail = (msg) => { issues.push(`${label} ${out.id}: ${msg}`); bad = true; };
      if (v === undefined || v === null || v === "") {
        if (required) fail(`${key} is required`);
        out[key] = def !== undefined ? def : null;
        continue;
      }
      if (type === "str") {
        if (typeof v !== "string") { fail(`${key} must be text`); out[key] = def ?? null; continue; }
        if (v.trim().length > a) issues.push(`${label} ${out.id}: ${key} truncated to ${a} characters`);
        out[key] = v.trim().slice(0, a) || (def ?? null);
        if (required && !out[key]) fail(`${key} is required`);
      } else if (type === "num" || type === "int") {
        if (typeof v !== "number" || !Number.isFinite(v)) { fail(`${key} must be a number`); out[key] = def ?? null; continue; }
        let n = type === "int" ? Math.round(v) : v;
        if (n !== v) issues.push(`${label} ${out.id}: ${key} rounded to a whole number`);
        if (n < a || n > b) { issues.push(`${label} ${out.id}: ${key} clamped to ${a}–${b}`); n = Math.max(a, Math.min(b, n)); }
        out[key] = n;
      } else if (type === "enum") {
        if (typeof v !== "string" || !a.includes(v.toLowerCase())) { fail(`${key} must be one of: ${a.join(", ")}`); out[key] = def ?? null; continue; }
        out[key] = v.toLowerCase();
      } else if (type === "date") {
        const r = vDate(v, key, required);
        if (r.error) { fail(r.error); out[key] = null; continue; }
        out[key] = r.value;
      } else if (type === "id") {
        const r = vId(v, key);
        if (r.error) { fail(r.error); out[key] = null; continue; }
        out[key] = r.value;
      } else if (type === "bool") {
        if (typeof v !== "boolean") { fail(`${key} must be true or false`); out[key] = null; continue; }
        out[key] = v;
      }
    }
    for (const k of ["createdAt", "updatedAt", "importedFrom"]) {
      const v = raw[k];
      if (v === undefined || v === null) { if (k !== "updatedAt") out[k] = null; continue; }
      if (typeof v !== "string" || v.length > 64 || RESERVED_IDS.has(v)) {
        issues.push(`${label} ${out.id}: ${k} dropped (must be short text)`); bad = true; continue;
      }
      out[k] = v;
    }
    if (bad && strict) return null;
    if (bad && spec.some(([key, , , req]) => req === true && (out[key] === null || out[key] === undefined))) return null;
    return out;
  }
  function cleanList(kind, rows, issues, strict = false) {
    if (!Array.isArray(rows)) { if (rows !== undefined) issues.push(`${kind} is not a list`); return []; }
    if (rows.length > RECORD_CAPS[kind]) issues.push(`${kind} has ${rows.length} rows, over the ${RECORD_CAPS[kind]} cap`);
    const seen = new Set(); const out = [];
    for (const raw of rows.slice(0, strict ? rows.length : RECORD_CAPS[kind])) {
      const row = cleanRecord(kind, raw, issues, strict);
      if (!row) continue;
      if (seen.has(row.id)) { issues.push(`${kind.slice(0, -1)} ${row.id}: duplicate id skipped`); continue; }
      seen.add(row.id); out.push(row);
    }
    return out;
  }
  // Clone-reconcile every stored list; ghost refs unassigned + named.
  function reconciledLists(s, userId) {
    const issues = [];
    const lists = {};
    for (const kind of Object.keys(RECORD_SPECS)) lists[kind] = cleanList(kind, s[kind].get(userId) || [], issues);
    const targetIds = new Set(lists.targets.map((t) => t.id));
    const sessionIds = new Set(lists.sessions.map((x) => x.id));
    for (const o of lists.observations) {
      if (o.targetId && !targetIds.has(o.targetId)) { issues.push(`observation ${o.id}: target ${o.targetId} not found — unassigned`); o.targetId = null; }
      if (o.sessionId && !sessionIds.has(o.sessionId)) { issues.push(`observation ${o.id}: session ${o.sessionId} not found — unassigned`); o.sessionId = null; }
    }
    return { lists, issues: [...new Set(issues)].slice(0, 50) };
  }
  const substantiveKey = (row) => {
    const { id, importedFrom, createdAt, updatedAt, roomId, shared, ...rest } = row;
    return JSON.stringify(rest);
  };

  // Built-in catalog of real, well-known deep-sky objects (Messier).
  const MESSIER_CATALOG = [
    { id: "M1", name: "Crab Nebula", type: "nebula", constellation: "Taurus", magnitude: 8.4 },
    { id: "M8", name: "Lagoon Nebula", type: "nebula", constellation: "Sagittarius", magnitude: 6.0 },
    { id: "M13", name: "Hercules Globular Cluster", type: "cluster", constellation: "Hercules", magnitude: 5.8 },
    { id: "M16", name: "Eagle Nebula", type: "nebula", constellation: "Serpens", magnitude: 6.0 },
    { id: "M27", name: "Dumbbell Nebula", type: "nebula", constellation: "Vulpecula", magnitude: 7.5 },
    { id: "M31", name: "Andromeda Galaxy", type: "galaxy", constellation: "Andromeda", magnitude: 3.4 },
    { id: "M42", name: "Orion Nebula", type: "nebula", constellation: "Orion", magnitude: 4.0 },
    { id: "M44", name: "Beehive Cluster", type: "cluster", constellation: "Cancer", magnitude: 3.7 },
    { id: "M45", name: "Pleiades", type: "cluster", constellation: "Taurus", magnitude: 1.6 },
    { id: "M51", name: "Whirlpool Galaxy", type: "galaxy", constellation: "Canes Venatici", magnitude: 8.4 },
    { id: "M57", name: "Ring Nebula", type: "nebula", constellation: "Lyra", magnitude: 8.8 },
    { id: "M63", name: "Sunflower Galaxy", type: "galaxy", constellation: "Canes Venatici", magnitude: 8.6 },
    { id: "M81", name: "Bode's Galaxy", type: "galaxy", constellation: "Ursa Major", magnitude: 6.9 },
    { id: "M97", name: "Owl Nebula", type: "nebula", constellation: "Ursa Major", magnitude: 9.9 },
    { id: "M101", name: "Pinwheel Galaxy", type: "galaxy", constellation: "Ursa Major", magnitude: 7.9 },
    { id: "M104", name: "Sombrero Galaxy", type: "galaxy", constellation: "Virgo", magnitude: 8.0 },
  ];

  // ── Observing targets ───────────────────────────────────────────────
  registerLensAction("astronomy", "target-add", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "type", "constellation", "magnitude", "ra", "dec", "catalogId"], "target"); if (k.error) return sErr(k.error);
    const name = vStr(params.name, 120, "Target name", true); if (name.error) return sErr(name.error);
    const type = vEnum(params.type, OBJECT_TYPES, "Target type"); if (type.error) return sErr(type.error);
    const constellation = vStr(params.constellation, 60, "Constellation"); if (constellation.error) return sErr(constellation.error);
    const magnitude = vNum(params.magnitude, -30, 30, "Magnitude"); if (magnitude.error) return sErr(magnitude.error);
    const ra = vStr(params.ra, 24, "RA"); if (ra.error) return sErr(ra.error);
    const dec = vStr(params.dec, 24, "Dec"); if (dec.error) return sErr(dec.error);
    const catalogId = vStr(params.catalogId, 24, "Catalogue id"); if (catalogId.error) return sErr(catalogId.error);
    const draft = { name: name.value, type: type.value || "other", constellation: constellation.value,
      magnitude: magnitude.value, ra: ra.value, dec: dec.value, catalogId: catalogId.value };
    const arr = asListB(s.targets, asAid(ctx));
    const issues = [];
    const existing = arr.map((t) => cleanRecord("targets", t, issues)).filter(Boolean)
      .find((t) => substantiveKey(t) === substantiveKey(draft));
    if (existing) return { ok: true, result: { target: existing, deduped: true, note: `“${existing.name}” is already a target — no duplicate made.` } };
    const target = { id: asId("tgt"), ...draft, createdAt: asNow(), importedFrom: null };
    arr.push(target);
    saveAstroState();
    return { ok: true, result: { target } };
  });

  registerLensAction("astronomy", "target-list", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    let targets = [...(s.targets.get(userId) || [])];
    if (params.type) targets = targets.filter((t) => t.type === String(params.type).toLowerCase());
    const obs = s.observations.get(userId) || [];
    const observedIds = new Set(obs.map((o) => o.targetId));
    targets = targets.map((t) => ({ ...t, observed: observedIds.has(t.id), observationCount: obs.filter((o) => o.targetId === t.id).length }));
    return { ok: true, result: { targets, count: targets.length } };
  });

  registerLensAction("astronomy", "target-update", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id", "name", "type", "constellation", "magnitude", "ra", "dec", "catalogId"], "target update"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Target id"); if (id.error) return sErr(id.error);
    const target = findTarget(s, asAid(ctx), id.value);
    if (!target) return { ok: false, error: "target not found" };
    const patch = {};
    const fields = [["name", () => vStr(params.name, 120, "Target name", true)],
      ["type", () => vEnum(params.type, OBJECT_TYPES, "Target type", true)],
      ["constellation", () => vStr(params.constellation, 60, "Constellation")],
      ["magnitude", () => vNum(params.magnitude, -30, 30, "Magnitude")],
      ["ra", () => vStr(params.ra, 24, "RA")], ["dec", () => vStr(params.dec, 24, "Dec")],
      ["catalogId", () => vStr(params.catalogId, 24, "Catalogue id")]];
    for (const [key, fn] of fields) {if (params[key] !== undefined) {
      const r = fn(); if (r.error) return sErr(r.error); patch[key] = r.value;
    }}
    Object.assign(target, patch, { updatedAt: asNow() });
    saveAstroState();
    return { ok: true, result: { target } };
  });

  registerLensAction("astronomy", "target-delete", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Target id"); if (id.error) return sErr(id.error);
    const userId = asAid(ctx);
    const arr = s.targets.get(userId) || [];
    const i = arr.findIndex((t) => isObj(t) && t.id === id.value);
    if (i < 0) return { ok: false, error: "target not found" };
    arr.splice(i, 1);
    let unassigned = 0;
    for (const o of s.observations.get(userId) || []) if (isObj(o) && o.targetId === id.value) { o.targetId = null; unassigned++; }
    saveAstroState();
    return { ok: true, result: { deleted: id.value, observationsUnassigned: unassigned } };
  });

  registerLensAction("astronomy", "target-detail", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const target = findTarget(s, userId, params.id);
    if (!target) return { ok: false, error: "target not found" };
    const observations = (s.observations.get(userId) || [])
      .filter((o) => o.targetId === target.id)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { ok: true, result: { target, observations } };
  });

  // ── Observation log ─────────────────────────────────────────────────
  registerLensAction("astronomy", "observation-log", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["targetId", "sessionId", "date", "equipment", "conditions", "notes", "rating"], "observation"); if (k.error) return sErr(k.error);
    const userId = asAid(ctx);
    const tid = vId(params.targetId, "Target id"); if (tid.error) return sErr(tid.error);
    const target = findTarget(s, userId, tid.value);
    if (!target) return { ok: false, error: "target not found" };
    let sessionId = null;
    if (params.sessionId !== undefined && params.sessionId !== null && params.sessionId !== "") {
      const sid = vId(params.sessionId, "Session id"); if (sid.error) return sErr(sid.error);
      sessionId = sid.value;
      if (!(s.sessions.get(userId) || []).some((ses) => isObj(ses) && ses.id === sessionId)) return { ok: false, error: "session not found" };
    }
    const date = vDate(params.date, "Observation date"); if (date.error) return sErr(date.error);
    const equipment = vStr(params.equipment, 120, "Equipment"); if (equipment.error) return sErr(equipment.error);
    const conditions = vStr(params.conditions, 120, "Conditions"); if (conditions.error) return sErr(conditions.error);
    const notes = vStr(params.notes, 800, "Notes"); if (notes.error) return sErr(notes.error);
    const rating = vNum(params.rating, 0, 5, "Rating", false, true); if (rating.error) return sErr(rating.error);
    const obs = { id: asId("obs"), targetId: target.id, targetName: asClean(target.name, 120),
      sessionId, date: date.value || asDay(asNow()), equipment: equipment.value,
      conditions: conditions.value, notes: notes.value, rating: rating.value ?? 0,
      createdAt: asNow(), importedFrom: null };
    asListB(s.observations, userId).push(obs);
    saveAstroState();
    return { ok: true, result: { observation: obs } };
  });

  registerLensAction("astronomy", "observation-list", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let obs = [...(s.observations.get(asAid(ctx)) || [])];
    if (params.targetId) obs = obs.filter((o) => o.targetId === params.targetId);
    obs.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { ok: true, result: { observations: obs, count: obs.length } };
  });

  registerLensAction("astronomy", "observation-delete", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Observation id"); if (id.error) return sErr(id.error);
    const arr = s.observations.get(asAid(ctx)) || [];
    const i = arr.findIndex((o) => isObj(o) && o.id === id.value);
    if (i < 0) return { ok: false, error: "observation not found" };
    arr.splice(i, 1);
    saveAstroState();
    return { ok: true, result: { deleted: id.value } };
  });

  // ── Observing sessions ──────────────────────────────────────────────
  registerLensAction("astronomy", "session-create", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["date", "location", "bortle", "seeing", "transparency", "notes"], "session"); if (k.error) return sErr(k.error);
    const date = vDate(params.date, "Session date"); if (date.error) return sErr(date.error);
    const location = vStr(params.location, 120, "Location"); if (location.error) return sErr(location.error);
    const bortle = vNum(params.bortle, 1, 9, "Bortle class", false, true); if (bortle.error) return sErr(bortle.error);
    const seeing = vEnum(params.seeing, SEEING, "Seeing"); if (seeing.error) return sErr(seeing.error);
    const transparency = vEnum(params.transparency, SEEING, "Transparency"); if (transparency.error) return sErr(transparency.error);
    const notes = vStr(params.notes, 500, "Notes"); if (notes.error) return sErr(notes.error);
    const session = { id: asId("ses"), date: date.value || asDay(asNow()), location: location.value,
      bortle: bortle.value ?? 5, seeing: seeing.value || "average",
      transparency: transparency.value || "average", notes: notes.value,
      roomId: null, shared: null, createdAt: asNow(), importedFrom: null };
    asListB(s.sessions, asAid(ctx)).push(session);
    saveAstroState();
    return { ok: true, result: { session } };
  });

  registerLensAction("astronomy", "session-list", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const obs = s.observations.get(userId) || [];
    const sessions = (s.sessions.get(userId) || [])
      .map((ses) => ({ ...ses, observationCount: obs.filter((o) => o.sessionId === ses.id).length }))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { ok: true, result: { sessions, count: sessions.length } };
  });

  registerLensAction("astronomy", "session-delete", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Session id"); if (id.error) return sErr(id.error);
    const userId = asAid(ctx);
    const arr = asListB(s.sessions, userId);
    const i = arr.findIndex((ses) => isObj(ses) && ses.id === id.value);
    if (i < 0) return { ok: false, error: "session not found" };
    arr.splice(i, 1);
    let unassigned = 0;
    for (const o of s.observations.get(userId) || []) if (isObj(o) && o.sessionId === id.value) { o.sessionId = null; unassigned++; }
    saveAstroState();
    return { ok: true, result: { deleted: id.value, observationsUnassigned: unassigned } };
  });

  // FIX-astronomy-008: sessions could be created and deleted but never
  // edited — a mistyped date or location meant delete-and-recreate.
  // session-update applies only the provided fields, each validated
  // exactly as session-create validates it. One bound differs from
  // create on purpose: a provided seeing/transparency outside the
  // enum REFUSES instead of defaulting to "average" — on create there
  // is no stored value to lose; on edit, defaulting would silently
  // rewrite a stored "excellent" on a typo.
  registerLensAction("astronomy", "session-update", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id", "date", "location", "bortle", "seeing", "transparency", "notes"], "session update"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Session id"); if (id.error) return sErr(id.error);
    const arr = s.sessions.get(asAid(ctx)) || [];
    const ses = arr.find((x) => isObj(x) && x.id === id.value);
    if (!ses) return { ok: false, error: "session not found" };
    const patch = {};
    const fields = [["date", () => vDate(params.date, "Session date", true)],
      ["location", () => vStr(params.location, 120, "Location")],
      ["bortle", () => vNum(params.bortle, 1, 9, "Bortle class", true, true)],
      ["seeing", () => vEnum(params.seeing, SEEING, "Seeing", true)],
      ["transparency", () => vEnum(params.transparency, SEEING, "Transparency", true)],
      ["notes", () => vStr(params.notes, 500, "Notes")]];
    for (const [key, fn] of fields) {if (params[key] !== undefined) {
      const r = fn(); if (r.error) return sErr(r.error); patch[key] = r.value;
    }}
    Object.assign(ses, patch, { updatedAt: asNow() });
    saveAstroState();
    return { ok: true, result: { session: ses } };
  });

  registerLensAction("astronomy", "session-detail", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const session = (s.sessions.get(userId) || []).find((x) => x.id === params.id);
    if (!session) return { ok: false, error: "session not found" };
    const observations = (s.observations.get(userId) || [])
      .filter((o) => o.sessionId === session.id)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { ok: true, result: { session, observations } };
  });

  // ── Shared co-observing sessions ────────────────────────────────────
  //
  // Multi-observer live sessions ("co-observing"). A `session-create`
  // record above is private (Bortle/seeing/transparency logged for
  // yourself). `session-share` upgrades one of your own sessions into a
  // joinable room by creating a companion cross-user artifact in the
  // SAME `STATE.lensArtifacts` store — shape `{domain:'collab',
  // type:'session', ...}` — that `server/domains/collab.js#getSessionArtifact`
  // already recognizes. From there the live roster is genuinely REUSED,
  // not reinvented: astronomy calls collab's own `sessionJoin` /
  // `sessionLeave` / `sessionRoster` registerLensAction handlers directly
  // (via `globalThis.__concordLensActions`, the documented cross-module
  // call path also used by `chat-agent.js` / `agent-marathon.js`), and
  // membership is read straight off collab's own live roster
  // (`STATE.collabLens.sessionRosters`, an in-memory-only Map — never
  // persisted, so a restart drops it exactly like collab's own doc
  // presence does; no fabricated "still connected" state survives a
  // crash). Astronomy layers exactly two things collab doesn't have on
  // top of that reused roster: a shared "current target" (broadcast over
  // a dedicated `astronomy:session:${roomId}` room so it never collides
  // with collab's own `collab:${roomId}` doc/session traffic) and a
  // shared observation log every member can post to.
  //
  // Honesty invariant: each observer's altitude/azimuth for the shared
  // target is computed FRESH from THEIR OWN submitted lat/long via the
  // real Meeus equatorialToHorizontal transform (see `session-target-get`
  // below) — the broadcast only ever carries the target's RA/Dec (the one
  // thing that's actually shared: what everyone is looking at), never a
  // pre-computed alt/az that would silently mirror one observer's sky
  // onto everyone else's.
  //
  // Deliberately NOT routed through the generic `lens.create` macro:
  // `lens.create` validates `type` against `EXTENDED_DOMAIN_RULES.get
  // ("collab").types`, which does not currently list "session" (a
  // pre-existing gap in that unrelated validation table, confirmed by
  // direct call — out of scope to fix here since it isn't part of the
  // astronomy/collab realtime substrate this closes). We construct the
  // artifact directly in the exact shape `lens.create` would have
  // produced and `getSessionArtifact` already reads.
  function lensActionMap() {
    const m = globalThis.__concordLensActions;
    return m instanceof Map ? m : null;
  }
  async function runCollabLensAction(name, ctx, params) {
    const handler = lensActionMap()?.get(`collab.${name}`);
    if (!handler) return { ok: false, error: "collab_roster_unavailable" };
    return await handler(ctx, null, params);
  }
  function getSharedRoomArtifact(roomId) {
    try {
      const STATE = globalThis._concordSTATE;
      const art = STATE?.lensArtifacts?.get(roomId);
      if (art && art.domain === "collab" && art.type === "session" && art.data?.kind === "astronomy-observing") return art;
    } catch (_e) { /* ignore */ }
    return null;
  }
  function isRoomMember(roomId, userId) {
    try {
      const roster = globalThis._concordSTATE?.collabLens?.sessionRosters?.get(roomId);
      return !!(roster && roster.has(userId));
    } catch (_e) { return false; }
  }
  function getCoObserveState() {
    const s = getAstroState(); if (!s) return null;
    if (!(s.coObserve instanceof Map)) s.coObserve = new Map(); // roomId -> { target, log[] }
    return s;
  }
  function coObserveRoom(s, roomId) {
    if (!s.coObserve.has(roomId)) s.coObserve.set(roomId, { target: null, log: [] });
    return s.coObserve.get(roomId);
  }
  // Distinct room prefix from collab's own `collab:${sessionId}` room so
  // astronomy's target/log broadcasts never mix with collab's doc/session
  // traffic on the same id. Membership-gated at the `room:join` socket
  // handler in server.js (reads the same live collab roster above).
  function emitToAstroRoom(roomId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`astronomy:session:${roomId}`).emit(name, { roomId, ...payload, ts: Date.now() });
    } catch (_e) { /* best effort — clients fall back to a poll */ }
  }
  const asName = (ctx) => ctx?.actor?.name || ctx?.actor?.displayName || ctx?.userName || asAid(ctx);

  // session-share — upgrade one of the caller's own private sessions into
  // a joinable co-observing room. Idempotent: calling it again on an
  // already-shared session returns the same roomId and (re)joins the
  // caller.
  registerLensAction("astronomy", "session-share", async (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = asAid(ctx);
    const sessionId = asClean(params.id ?? params.sessionId, 80);
    if (!sessionId) return { ok: false, error: "sessionId is required" };
    const session = (s.sessions.get(uid) || []).find((x) => x.id === sessionId);
    if (!session) return { ok: false, error: "session not found" };

    const STATE = globalThis._concordSTATE;
    if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!(STATE.lensArtifacts instanceof Map)) STATE.lensArtifacts = new Map();

    let roomId = session.roomId;
    if (!roomId || !getSharedRoomArtifact(roomId)) {
      roomId = asId("lart");
      const artifact = {
        id: roomId, domain: "collab", type: "session",
        ownerId: uid,
        title: `Astronomy co-observing — ${session.date}${session.location ? ` · ${session.location}` : ""}`,
        data: {
          kind: "astronomy-observing",
          astronomySessionId: session.id,
          astronomyOwnerId: uid,
          date: session.date, location: session.location,
          bortle: session.bortle, seeing: session.seeing, transparency: session.transparency,
        },
        meta: { tags: ["astronomy", "co-observing"], status: "active", visibility: "private", scope: "local" },
        createdAt: asNow(), updatedAt: asNow(), version: 1,
      };
      STATE.lensArtifacts.set(roomId, artifact);
      session.roomId = roomId;
      session.shared = true;
      saveAstroState();
    }
    const joined = await runCollabLensAction("sessionJoin", ctx, { sessionId: roomId });
    return {
      ok: true,
      result: { session, roomId, roster: joined?.ok ? joined.result.participants : [] },
    };
  });

  // session-join / session-leave / session-observers — thin, kind-checked
  // wrappers over collab's real live roster (see block comment above). The
  // kind check (`getSharedRoomArtifact`) means this surface can only ever
  // join/read an astronomy co-observing room, never an arbitrary collab
  // session id.
  registerLensAction("astronomy", "session-join", async (ctx, _a, params = {}) => {
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    return await runCollabLensAction("sessionJoin", ctx, { sessionId: roomId });
  });

  registerLensAction("astronomy", "session-leave", async (ctx, _a, params = {}) => {
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    return await runCollabLensAction("sessionLeave", ctx, { sessionId: roomId });
  });

  registerLensAction("astronomy", "session-observers", async (ctx, _a, params = {}) => {
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    return await runCollabLensAction("sessionRoster", ctx, { sessionId: roomId });
  });

  // session-target-set — the room's shared "what are we all looking at
  // right now" pointer. Any joined member can set it; resolved via the
  // exact same `resolveBodyEquatorial` real ephemeris used by
  // `celestialPosition`/`sky-chart` above — never a client-supplied
  // alt/az. Broadcasts only RA/Dec + identity fields; alt/az is computed
  // per-observer in `session-target-get`.
  registerLensAction("astronomy", "session-target-set", (ctx, _a, params = {}) => {
    const s = getCoObserveState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = asAid(ctx);
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    if (!isRoomMember(roomId, uid)) return { ok: false, error: "join the session before setting the target" };
    const bodyName = asClean(params.body ?? params.name, 120);
    if (!bodyName) return { ok: false, error: "body/name is required" };
    let when = new Date();
    if (params.when != null) {
      const d = new Date(String(params.when));
      if (!Number.isNaN(d.getTime())) when = d;
    }
    const resolved = resolveBodyEquatorial(bodyName, when);
    if (!resolved) return { ok: false, error: `unknown body "${bodyName}" — pass a known planet/star/Sun/Moon name` };

    const rs = coObserveRoom(s, roomId);
    const target = {
      name: bodyName, ra: resolved.ra, dec: resolved.dec, kind: resolved.kind,
      constellation: resolved.constellation ?? null, magnitude: resolved.magnitude ?? null,
      setBy: uid, setByName: asName(ctx), setAt: asNow(),
    };
    rs.target = target;
    const entry = {
      id: asId("log"), kind: "target", userId: uid, userName: asName(ctx),
      message: `set the current target to ${bodyName}`, targetName: bodyName, createdAt: asNow(),
    };
    rs.log.push(entry);
    if (rs.log.length > 200) rs.log.splice(0, rs.log.length - 200);
    saveAstroState();
    emitToAstroRoom(roomId, "astronomy:session-target", { target });
    emitToAstroRoom(roomId, "astronomy:session-log", { entry });
    return { ok: true, result: { target, roomId } };
  });

  // session-target-get — read the shared target's RA/Dec, PLUS (when the
  // caller supplies their own latitude/longitude) THAT OBSERVER'S OWN
  // altitude/azimuth for it, computed fresh from their real coordinates.
  // Two observers at different lat/long calling this for the same room
  // get different `mine.altitude`/`mine.azimuth` — the whole point: a
  // shared target, never a mirrored sky.
  registerLensAction("astronomy", "session-target-get", (ctx, _a, params = {}) => {
    const s = getCoObserveState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = asAid(ctx);
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    if (!isRoomMember(roomId, uid)) return { ok: false, error: "join the session first" };
    const rs = s.coObserve.get(roomId) || null;
    const target = rs?.target || null;
    let mine = null;
    if (target) {
      const obs = parseObserver(params);
      if (obs) {
        const when = parseWhen(params);
        const h = equatorialToHorizontal(target.ra, target.dec, obs.latitude, obs.longitude, when);
        mine = {
          altitude: Math.round(h.altitude * 10) / 10,
          azimuth: Math.round(((h.azimuth % 360) + 360) % 360 * 10) / 10,
          visible: h.altitude > 0,
          observer: obs,
          when: when.toISOString(),
        };
      }
    }
    return { ok: true, result: { target, mine, roomId } };
  });

  // session-log-post / session-log-list — the shared observation log
  // every joined member can read and post to.
  registerLensAction("astronomy", "session-log-post", (ctx, _a, params = {}) => {
    const s = getCoObserveState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = asAid(ctx);
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    if (!isRoomMember(roomId, uid)) return { ok: false, error: "join the session before posting" };
    const message = asClean(params.message, 500);
    if (!message) return { ok: false, error: "message is required" };
    const rs = coObserveRoom(s, roomId);
    const entry = {
      id: asId("log"), kind: "note", userId: uid, userName: asName(ctx),
      message, targetName: rs.target?.name || null, createdAt: asNow(),
    };
    rs.log.push(entry);
    if (rs.log.length > 200) rs.log.splice(0, rs.log.length - 200);
    saveAstroState();
    emitToAstroRoom(roomId, "astronomy:session-log", { entry });
    return { ok: true, result: { entry, roomId } };
  });

  registerLensAction("astronomy", "session-log-list", (ctx, _a, params = {}) => {
    const s = getCoObserveState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = asAid(ctx);
    const roomId = asClean(params.roomId ?? params.sessionId, 80);
    if (!roomId) return { ok: false, error: "roomId is required" };
    if (!getSharedRoomArtifact(roomId)) return { ok: false, error: "shared astronomy session not found" };
    if (!isRoomMember(roomId, uid)) return { ok: false, error: "join the session first" };
    const rs = s.coObserve.get(roomId) || null;
    const log = rs?.log ? [...rs.log].reverse() : [];
    return { ok: true, result: { log, count: log.length, target: rs?.target || null, roomId } };
  });

  // ── Equipment ───────────────────────────────────────────────────────
  registerLensAction("astronomy", "equipment-add", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "kind", "specs", "aperture", "focalLength"], "equipment"); if (k.error) return sErr(k.error);
    const name = vStr(params.name, 120, "Equipment name", true); if (name.error) return sErr(name.error);
    const kind = vEnum(params.kind, EQUIP_KINDS, "Equipment kind"); if (kind.error) return sErr(kind.error);
    const specs = vStr(params.specs, 200, "Specs"); if (specs.error) return sErr(specs.error);
    const aperture = vNum(params.aperture, 0, 100000, "Aperture"); if (aperture.error) return sErr(aperture.error);
    const focalLength = vNum(params.focalLength, 0, 1000000, "Focal length"); if (focalLength.error) return sErr(focalLength.error);
    const draft = { name: name.value, kind: kind.value || "telescope", specs: specs.value,
      aperture: aperture.value, focalLength: focalLength.value };
    const arr = asListB(s.equipment, asAid(ctx));
    const existing = arr.map((t) => cleanRecord("equipment", t, [])).filter(Boolean)
      .find((t) => substantiveKey(t) === substantiveKey(draft));
    if (existing) return { ok: true, result: { equipment: existing, deduped: true, note: `“${existing.name}” is already recorded — no duplicate made.` } };
    const item = { id: asId("eq"), ...draft, createdAt: asNow(), importedFrom: null };
    arr.push(item);
    saveAstroState();
    return { ok: true, result: { equipment: item } };
  });

  registerLensAction("astronomy", "equipment-list", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { equipment: s.equipment.get(asAid(ctx)) || [] } };
  });

  registerLensAction("astronomy", "equipment-delete", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Equipment id"); if (id.error) return sErr(id.error);
    const arr = s.equipment.get(asAid(ctx)) || [];
    const i = arr.findIndex((e) => isObj(e) && e.id === id.value);
    if (i < 0) return { ok: false, error: "equipment not found" };
    arr.splice(i, 1);
    saveAstroState();
    return { ok: true, result: { deleted: id.value } };
  });

  // ── Wishlist ────────────────────────────────────────────────────────
  registerLensAction("astronomy", "wishlist-add", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "type", "constellation", "priority"], "wishlist entry"); if (k.error) return sErr(k.error);
    const name = vStr(params.name, 120, "Object name", true); if (name.error) return sErr(name.error);
    const type = vEnum(params.type, OBJECT_TYPES, "Object type"); if (type.error) return sErr(type.error);
    const constellation = vStr(params.constellation, 60, "Constellation"); if (constellation.error) return sErr(constellation.error);
    const priority = vEnum(params.priority, ["high", "medium", "low"], "Priority"); if (priority.error) return sErr(priority.error);
    const draft = { name: name.value, type: type.value || "other", constellation: constellation.value,
      priority: priority.value || "medium" };
    const arr = asListB(s.wishlist, asAid(ctx));
    const existing = arr.map((t) => cleanRecord("wishlist", t, [])).filter(Boolean)
      .find((t) => substantiveKey(t) === substantiveKey(draft));
    if (existing) return { ok: true, result: { entry: existing, deduped: true, note: `“${existing.name}” is already on the wishlist — no duplicate made.` } };
    const entry = { id: asId("wl"), ...draft, createdAt: asNow(), importedFrom: null };
    arr.push(entry);
    saveAstroState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("astronomy", "wishlist-list", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const obsNames = new Set((s.observations.get(userId) || []).map((o) => String(o.targetName).toLowerCase()));
    const PRI = { high: 0, medium: 1, low: 2 };
    const items = (s.wishlist.get(userId) || [])
      .map((w) => ({ ...w, observed: obsNames.has(w.name.toLowerCase()) }))
      .sort((a, b) => (PRI[a.priority] - PRI[b.priority]));
    return { ok: true, result: { items, count: items.length, remaining: items.filter((w) => !w.observed).length } };
  });

  registerLensAction("astronomy", "wishlist-remove", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Wishlist entry id"); if (id.error) return sErr(id.error);
    const arr = s.wishlist.get(asAid(ctx)) || [];
    const i = arr.findIndex((e) => isObj(e) && e.id === id.value);
    if (i < 0) return { ok: false, error: "wishlist entry not found" };
    arr.splice(i, 1);
    saveAstroState();
    return { ok: true, result: { deleted: id.value } };
  });

  // ── Astronomical events ─────────────────────────────────────────────
  registerLensAction("astronomy", "event-add", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "date", "kind", "notes"], "event"); if (k.error) return sErr(k.error);
    const name = vStr(params.name, 120, "Event name", true); if (name.error) return sErr(name.error);
    const date = vDate(params.date, "Event date", true); if (date.error) return sErr(date.error);
    const kind = vEnum(params.kind, EVENT_KINDS, "Event kind"); if (kind.error) return sErr(kind.error);
    const notes = vStr(params.notes, 400, "Notes"); if (notes.error) return sErr(notes.error);
    const draft = { name: name.value, date: date.value, kind: kind.value || "other", notes: notes.value };
    const arr = asListB(s.events, asAid(ctx));
    const existing = arr.map((t) => cleanRecord("events", t, [])).filter(Boolean)
      .find((t) => substantiveKey(t) === substantiveKey(draft));
    if (existing) return { ok: true, result: { event: existing, deduped: true, note: `“${existing.name}” is already recorded for ${existing.date} — no duplicate made.` } };
    const event = { id: asId("evt"), ...draft, createdAt: asNow(), importedFrom: null };
    arr.push(event);
    saveAstroState();
    return { ok: true, result: { event } };
  });

  registerLensAction("astronomy", "event-list", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = asDay(asNow());
    const events = (s.events.get(asAid(ctx)) || [])
      .map((e) => ({ ...e, upcoming: e.date >= today }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return {
      ok: true,
      result: {
        events,
        upcoming: events.filter((e) => e.upcoming).length,
        next: events.find((e) => e.upcoming) || null,
      },
    };
  });

  registerLensAction("astronomy", "event-delete", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = vId(params.id, "Event id"); if (id.error) return sErr(id.error);
    const arr = s.events.get(asAid(ctx)) || [];
    const i = arr.findIndex((e) => isObj(e) && e.id === id.value);
    if (i < 0) return { ok: false, error: "event not found" };
    arr.splice(i, 1);
    saveAstroState();
    return { ok: true, result: { deleted: id.value } };
  });

  // ── Built-in Messier catalog ────────────────────────────────────────
  registerLensAction("astronomy", "catalog-list", (_ctx, _a, params = {}) => {
    let rows = MESSIER_CATALOG.slice();
    if (params.type) rows = rows.filter((r) => r.type === String(params.type).toLowerCase());
    if (params.maxMagnitude != null) {
      const m = asNum(params.maxMagnitude);
      rows = rows.filter((r) => r.magnitude <= m);
    }
    rows.sort((a, b) => a.magnitude - b.magnitude);
    return { ok: true, result: { catalog: rows, count: rows.length, source: "Messier catalogue (built-in)" } };
  });

  registerLensAction("astronomy", "catalog-import", (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cid = vStr(params.catalogId, 24, "Catalogue id", true); if (cid.error) return sErr(cid.error);
    const entry = MESSIER_CATALOG.find((r) => r.id === cid.value);
    if (!entry) return { ok: false, error: "catalog object not found" };
    const arr = asListB(s.targets, asAid(ctx));
    const existing = arr.find((t) => isObj(t) && t.catalogId === entry.id);
    if (existing) return { ok: true, result: { target: existing, deduped: true, note: `“${entry.id} — ${entry.name}” is already a target — no duplicate made.` } };
    const target = { id: asId("tgt"), name: `${entry.id} — ${entry.name}`,
      type: entry.type, constellation: entry.constellation,
      magnitude: entry.magnitude, ra: null, dec: null,
      catalogId: entry.id, createdAt: asNow(), importedFrom: null };
    arr.push(target);
    saveAstroState();
    return { ok: true, result: { target } };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("astronomy", "astro-dashboard", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const today = asDay(asNow());
    const targets = s.targets.get(userId) || [];
    const obs = s.observations.get(userId) || [];
    const observedTargetIds = new Set(obs.map((o) => o.targetId));
    const events = s.events.get(userId) || [];
    return {
      ok: true,
      result: {
        targets: targets.length,
        observed: observedTargetIds.size,
        observations: obs.length,
        sessions: (s.sessions.get(userId) || []).length,
        equipment: (s.equipment.get(userId) || []).length,
        wishlistRemaining: (s.wishlist.get(userId) || []).filter((w) => {
          const names = new Set(obs.map((o) => String(o.targetName).toLowerCase()));
          return !names.has(w.name.toLowerCase());
        }).length,
        upcomingEvents: events.filter((e) => e.date >= today).length,
      },
    };
  });

  registerLensAction("astronomy", "feed", async (ctx, _a, params = {}) => {
    const STATE = globalThis._concordSTATE; if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!STATE.astronomyLens) STATE.astronomyLens = {};
    if (!(STATE.astronomyLens.feedSeen instanceof Set)) STATE.astronomyLens.feedSeen = new Set();
    const seen = STATE.astronomyLens.feedSeen;
    const limit = Math.max(1, Math.min(15, Math.round(Number(params.limit) || 8)));
    try {
      const key = process.env.NASA_API_KEY || "DEMO_KEY";
      const r = await fetch(`https://api.nasa.gov/planetary/apod?api_key=${key}&count=${limit}`);
      if (!r.ok) return { ok: false, error: `nasa ${r.status}` };
      const items = await r.json();
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const a of (Array.isArray(items) ? items : [])) {
        const id = `${a.date}|${a.title || ""}`;
        if (seen.has(id)) { skipped++; continue; }
        const res = await ctx.macro.run("dtu", "create", {
          title: `APOD: ${a.title}`,
          creti: `${a.title} (${a.date})\n\n${(a.explanation || "").slice(0, 1000)}\n\n${a.url || ""}`,
          tags: ["astronomy", "feed", "apod", "nasa"],
          source: "nasa-apod-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { date: a.date, mediaType: a.media_type, url: a.url },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); seen.add(id); }
      }
      if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } }
      return { ok: true, result: { ingested, skipped, source: "nasa-apod", dtuIds } };
    } catch (e) { return { ok: false, error: `nasa unreachable: ${e instanceof Error ? e.message : String(e)}` }; }
  });

  // ─────────────────────────────────────────────────────────────────────
  // SkySafari / Stellarium feature-parity macros
  // ─────────────────────────────────────────────────────────────────────

  function parseObserver(params) {
    // Read-only compute macros keep the fail-closed clamp envelope;
    // writes/slews use strictObserver below (no coercion, no clamp).
    const lat = asNum(params?.latitude, NaN);
    const lon = asNum(params?.longitude, NaN);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { latitude: Math.max(-90, Math.min(90, lat)),
      longitude: Math.max(-180, Math.min(180, lon)) };
  }
  function strictObserver(params) {
    const lat = params?.latitude, lon = params?.longitude;
    if (typeof lat !== "number" || typeof lon !== "number"
      || !Number.isFinite(lat) || !Number.isFinite(lon)
      || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { latitude: lat, longitude: lon };
  }
  const observerSupplied = (params) => params?.latitude !== undefined || params?.longitude !== undefined;
  function parseWhen(params) {
    if (params.when) {
      const d = new Date(String(params.when));
      if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  }
  const whenValid = (params) => params?.when === undefined
    || (typeof params.when === "string" && params.when.length <= 64
      && !Number.isNaN(new Date(params.when).getTime()));

  /**
   * sky-chart — interactive real-time sky chart: returns alt/az for every
   * bright star + the Sun + Moon for an observer at lat/long/time, plus
   * constellation line topology. Pure ephemeris math, no synthetic data.
   * params: { latitude, longitude, when? (ISO) }
   */
  registerLensAction("astronomy", "sky-chart", (_ctx, _a, params = {}) => {
  try {
    const obs = parseObserver(params);
    if (!obs) return { ok: false, error: "latitude and longitude required" };
    const when = parseWhen(params);
    const stars = BRIGHT_STARS.map((st) => {
      const h = equatorialToHorizontal(st.ra, st.dec, obs.latitude, obs.longitude, when);
      return {
        name: st.name, constellation: st.con, magnitude: st.mag,
        ra: st.ra, dec: st.dec,
        altitude: Math.round(h.altitude * 100) / 100,
        azimuth: Math.round(h.azimuth * 100) / 100,
        visible: h.altitude > 0,
      };
    });
    const sun = sunEquatorial(when);
    const sunH = equatorialToHorizontal(sun.ra, sun.dec, obs.latitude, obs.longitude, when);
    const moon = moonState(when);
    const moonH = equatorialToHorizontal(moon.ra, moon.dec, obs.latitude, obs.longitude, when);
    return {
      ok: true,
      result: {
        observer: obs,
        when: when.toISOString(),
        siderealTimeDeg: Math.round(((gmstDeg(when) + obs.longitude) % 360 + 360) % 360 * 100) / 100,
        sun: {
          altitude: Math.round(sunH.altitude * 100) / 100,
          azimuth: Math.round(sunH.azimuth * 100) / 100,
          isDaytime: sunH.altitude > -0.833,
        },
        moon: {
          altitude: Math.round(moonH.altitude * 100) / 100,
          azimuth: Math.round(moonH.azimuth * 100) / 100,
          illumination: Math.round(moon.illumination * 1000) / 1000,
          phase: moonPhaseName(moon.ageDays),
          visible: moonH.altitude > 0,
        },
        stars,
        constellationLines: CONSTELLATION_LINES,
        visibleCount: stars.filter((s) => s.visible).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * whats-up — tonight's-best visibility list: ranks bright stars, the
   * Messier catalogue, planets and the Moon by current altitude for the
   * observer. Real ephemeris ranking.
   * params: { latitude, longitude, when?, minAltitude? }
   */
  registerLensAction("astronomy", "whats-up", (_ctx, _a, params = {}) => {
  try {
    const obs = parseObserver(params);
    if (!obs) return { ok: false, error: "latitude and longitude required" };
    const when = parseWhen(params);
    const minAlt = Number.isFinite(asNum(params.minAltitude, NaN)) ? asNum(params.minAltitude) : 10;
    const out = [];
    for (const st of BRIGHT_STARS) {
      const h = equatorialToHorizontal(st.ra, st.dec, obs.latitude, obs.longitude, when);
      if (h.altitude >= minAlt) {
        out.push({
          name: st.name, kind: "star", magnitude: st.mag,
          constellation: st.con,
          altitude: Math.round(h.altitude * 10) / 10,
          azimuth: Math.round(h.azimuth * 10) / 10,
        });
      }
    }
    const moon = moonState(when);
    const moonH = equatorialToHorizontal(moon.ra, moon.dec, obs.latitude, obs.longitude, when);
    if (moonH.altitude >= minAlt) {
      out.push({
        name: "Moon", kind: "moon",
        magnitude: -12.7, constellation: null,
        altitude: Math.round(moonH.altitude * 10) / 10,
        azimuth: Math.round(moonH.azimuth * 10) / 10,
        phase: moonPhaseName(moon.ageDays),
      });
    }
    out.sort((a, b) => b.altitude - a.altitude);
    const sun = sunEquatorial(when);
    const sunH = equatorialToHorizontal(sun.ra, sun.dec, obs.latitude, obs.longitude, when);
    return {
      ok: true,
      result: {
        observer: obs,
        when: when.toISOString(),
        darkSky: sunH.altitude < -12,
        twilight: sunH.altitude >= -12 && sunH.altitude < -0.833,
        sunAltitude: Math.round(sunH.altitude * 10) / 10,
        objects: out,
        count: out.length,
        best: out[0] || null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * constellations — constellation stick-figure line topology with the
   * J2000 coordinates of every endpoint star. Used to draw lines on the
   * sky chart. Pure catalogue topology.
   */
  registerLensAction("astronomy", "constellations", (_ctx, _a, params = {}) => {
  try {
    const obs = parseObserver(params);
    const when = obs ? parseWhen(params) : null;
    const byName = Object.fromEntries(BRIGHT_STARS.map((s) => [s.name, s]));
    const constellations = CONSTELLATION_LINES.map((c) => ({
      name: c.name,
      segments: c.segments.map(([a, b]) => {
        const sa = byName[a], sb = byName[b];
        const seg = {
          from: a, to: b,
          fromRaDec: sa ? { ra: sa.ra, dec: sa.dec } : null,
          toRaDec: sb ? { ra: sb.ra, dec: sb.dec } : null,
        };
        if (obs && when && sa && sb) {
          const ha = equatorialToHorizontal(sa.ra, sa.dec, obs.latitude, obs.longitude, when);
          const hb = equatorialToHorizontal(sb.ra, sb.dec, obs.latitude, obs.longitude, when);
          seg.fromAltAz = { altitude: Math.round(ha.altitude * 100) / 100, azimuth: Math.round(ha.azimuth * 100) / 100 };
          seg.toAltAz = { altitude: Math.round(hb.altitude * 100) / 100, azimuth: Math.round(hb.azimuth * 100) / 100 };
        }
        return seg;
      }),
    }));
    return {
      ok: true,
      result: {
        constellations,
        deepSky: MESSIER_CATALOG,
        count: constellations.length,
        deepSkyCount: MESSIER_CATALOG.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * ephemeris-calendar — moon phase + Sun/Moon rise & set for a span of
   * days at the observer location. All pure rise/set sampling math.
   * params: { latitude, longitude, startDate? (YYYY-MM-DD), days? }
   */
  registerLensAction("astronomy", "ephemeris-calendar", (_ctx, _a, params = {}) => {
  try {
    const obs = parseObserver(params);
    if (!obs) return { ok: false, error: "latitude and longitude required" };
    const days = Math.max(1, Math.min(60, Math.round(asNum(params.days, 14))));
    const startStr = asDay(params.startDate) || asDay(asNow());
    const start = new Date(`${startStr}T00:00:00Z`);
    if (Number.isNaN(start.getTime())) return { ok: false, error: "startDate must be YYYY-MM-DD" };
    const calendar = [];
    for (let i = 0; i < days; i++) {
      const day = new Date(start.getTime() + i * 86400000);
      const moon = moonState(new Date(day.getTime() + 43200000));
      const sunRS = riseSetTimes((t) => sunEquatorial(t), obs.latitude, obs.longitude, day, -0.833);
      const moonRS = riseSetTimes((t) => moonState(t), obs.latitude, obs.longitude, day, 0.125);
      calendar.push({
        date: day.toISOString().slice(0, 10),
        moonPhase: moonPhaseName(moon.ageDays),
        moonIllumination: Math.round(moon.illumination * 1000) / 1000,
        moonAgeDays: Math.round(moon.ageDays * 10) / 10,
        sunrise: sunRS.rise ? new Date(sunRS.rise).toISOString() : null,
        sunset: sunRS.set ? new Date(sunRS.set).toISOString() : null,
        moonrise: moonRS.rise ? new Date(moonRS.rise).toISOString() : null,
        moonset: moonRS.set ? new Date(moonRS.set).toISOString() : null,
      });
    }
    return {
      ok: true,
      result: { observer: obs, days, calendar, count: calendar.length },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * observing-forecast — light-pollution proxy + sky-conditions forecast
   * from Open-Meteo (free, keyless): cloud cover, visibility, humidity for
   * the next nights at the observer location.
   * params: { latitude, longitude }
   */
  registerLensAction("astronomy", "observing-forecast", async (_ctx, _a, params = {}) => {
    const obs = parseObserver(params);
    if (!obs) return { ok: false, error: "latitude and longitude required" };
    try {
      const data = await openMeteoJson({ lat: obs.latitude, lon: obs.longitude, params: {
        hourly: "cloud_cover,visibility,relative_humidity_2m,temperature_2m", forecast_days: 3, timezone: "UTC",
      } });
      const h = data.hourly || {};
      const times = h.time || [];
      const hours = times.map((t, i) => {
        const cloud = asNum(h.cloud_cover?.[i]);
        const vis = asNum(h.visibility?.[i]);
        const hum = asNum(h.relative_humidity_2m?.[i]);
        // Observing quality: low cloud + high visibility + moderate humidity.
        const score = Math.round(
          (100 - cloud) * 0.6
          + Math.min(100, vis / 240) * 0.3
          + (100 - Math.abs(hum - 50)) * 0.1,
        );
        return {
          time: t,
          cloudCover: cloud,
          visibilityM: vis,
          humidity: hum,
          temperatureC: asNum(h.temperature_2m?.[i]),
          observingScore: Math.max(0, Math.min(100, score)),
          rating: score >= 75 ? "excellent" : score >= 55 ? "good" : score >= 35 ? "fair" : "poor",
        };
      });
      // Best dark-hours window (22:00–04:00 UTC) per night.
      const nightHours = hours.filter((x) => {
        const hr = new Date(x.time).getUTCHours();
        return hr >= 21 || hr <= 4;
      });
      const bestNight = nightHours.slice().sort((a, b) => b.observingScore - a.observingScore)[0] || null;
      return {
        ok: true,
        result: {
          observer: obs,
          hours,
          nightHours,
          bestWindow: bestNight,
          source: "open-meteo",
          count: hours.length,
        },
      };
    } catch (e) {
      return { ok: false, error: `open-meteo unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Telescope GoTo (INDI/ASCOM bridge) ──────────────────────────────
  // The bridge persists a command queue + connection profile per user.
  // Commands carry resolved alt/az so any INDI/ASCOM mount driver can
  // consume them. No mock hardware — the queue is real user state.
  function getGotoState() {
    const s = getAstroState();
    if (!s) return null;
    for (const k of ["gotoQueue", "gotoMounts"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  // Legacy mount/queue clone-reconcile (AUDIT-19 P2-3): junk profiles
  // and commands are dropped + named, never boarded raw or slewed to;
  // stored rows stay byte-preserved until an explicit write.
  const MOUNT_PROTOCOLS = ["indi", "ascom", "lx200", "stellarium"];
  const GOTO_STATUSES = ["queued", "unpointed", "no-mount", "slewing", "completed", "failed", "cancelled"];
  function cleanMount(raw, issues) {
    if (raw === undefined || raw === null) return null;
    if (!isObj(raw)) { issues.push("mount profile ignored: not an object — no valid mount profile"); return null; }
    for (const k of Object.keys(raw))
      {if (!["name", "protocol", "host", "port", "updatedAt"].includes(k))
        {issues.push(`mount profile: unknown field ${k} dropped`);}}
    const proto = vEnum(raw.protocol, MOUNT_PROTOCOLS, "Mount protocol", true);
    const name = vStr(raw.name, 80, "Mount name");
    const host = vStr(raw.host, 120, "Mount host");
    const port = vNum(raw.port, 1, 65535, "Mount port", false, true);
    const bad = [proto, name, host, port].find((r) => r.error);
    if (bad) { issues.push(`mount profile ignored: ${bad.error} No valid mount profile.`); return null; }
    if (!name.value) issues.push("mount profile: name missing — shown as “My Mount”");
    if (!host.value) issues.push("mount profile: host missing — shown as localhost");
    if (port.value === null) issues.push("mount profile: port missing — shown as the protocol default");
    const mount = { name: name.value || "My Mount", protocol: proto.value,
      host: host.value || "localhost",
      port: port.value ?? (proto.value === "indi" ? 7624 : 11880) };
    if (typeof raw.updatedAt === "string" && raw.updatedAt.length <= 64) mount.updatedAt = raw.updatedAt;
    else if (raw.updatedAt !== undefined && raw.updatedAt !== null)
      {issues.push("mount profile: updatedAt dropped (must be short text)");}
    return mount;
  }
  function cleanQueue(raw, issues) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) { issues.push("goto queue ignored: not a list — no commands shown"); return []; }
    if (raw.length > 500) issues.push(`goto queue has ${raw.length} rows, over the 500 cap`);
    const seen = new Set(); const out = [];
    for (const cmd of raw.slice(0, 500)) {
      if (!isObj(cmd)) { issues.push("goto command skipped: not an object"); continue; }
      const id = vId(cmd.id, "Command id");
      const targetName = vStr(cmd.targetName, 120, "Target name", true);
      const ra = vNum(cmd.ra, 0, 360, "RA (degrees)", true);
      const dec = vNum(cmd.dec, -90, 90, "Dec (degrees)", true);
      const status = vEnum(cmd.status, GOTO_STATUSES, "Command status", true);
      const protocol = cmd.protocol === null || cmd.protocol === undefined
        ? { value: null } : vEnum(cmd.protocol, MOUNT_PROTOCOLS, "Mount protocol", true);
      const bad = [id, targetName, ra, dec, status, protocol].find((r) => r.error);
      if (bad) { issues.push(`goto command ${cmd.id || "?"} skipped: ${bad.error}`); continue; }
      if (seen.has(id.value)) { issues.push(`goto command ${id.value}: duplicate id skipped`); continue; }
      let altAz = null;
      if (cmd.altAz !== null && cmd.altAz !== undefined) {
        if (isObj(cmd.altAz) && typeof cmd.altAz.altitude === "number" && Number.isFinite(cmd.altAz.altitude)
          && cmd.altAz.altitude >= -90 && cmd.altAz.altitude <= 90
          && typeof cmd.altAz.azimuth === "number" && Number.isFinite(cmd.altAz.azimuth)) {
          altAz = { altitude: Math.round(cmd.altAz.altitude * 100) / 100,
            azimuth: Math.round((((cmd.altAz.azimuth % 360) + 360) % 360) * 10) / 10 % 360 };
        } else issues.push(`goto command ${id.value}: altAz dropped (not a valid altitude/azimuth)`);
      }
      const clean = { id: id.value, targetName: targetName.value,
        ra: Math.round(ra.value * 1000) / 1000, dec: Math.round(dec.value * 1000) / 1000,
        altAz, protocol: protocol.value, status: status.value,
        belowHorizon: typeof cmd.belowHorizon === "boolean" ? cmd.belowHorizon : null,
        createdAt: typeof cmd.createdAt === "string" && cmd.createdAt.length <= 64 ? cmd.createdAt : null };
      if (typeof cmd.sunSeparationDeg === "number" && Number.isFinite(cmd.sunSeparationDeg))
        {clean.sunSeparationDeg = Math.round(cmd.sunSeparationDeg * 10) / 10;}
      if (typeof cmd.updatedAt === "string" && cmd.updatedAt.length <= 64) clean.updatedAt = cmd.updatedAt;
      seen.add(id.value); out.push(clean);
    }
    return out;
  }
  function reconciledGoto(s, userId) {
    const issues = [];
    const mount = cleanMount(s.gotoMounts.get(userId), issues);
    const queue = cleanQueue(s.gotoQueue.get(userId), issues);
    return { mount, queue, issues };
  }
  function writableQueue(s, userId) {
    // A write may replace a non-list legacy queue; list rows (even
    // junk entries) are preserved until an explicit clear/update.
    if (!Array.isArray(s.gotoQueue.get(userId))) s.gotoQueue.set(userId, []);
    return s.gotoQueue.get(userId);
  }
  // Pointing recheck at server now (AUDIT-19 P2-2): Sun guard first
  // (holds with no observer), then observer required, then horizon.
  function pointingRefusal(name, ra, dec, params) {
    const obs = strictObserver(params);
    const sun = sunRefusal(name, ra, dec, obs, new Date());
    if (sun) return { refusal: sun };
    if (!obs) {return { refusal: { ok: false, error: "observer_required",
      message: `Refused: an observer location (latitude/longitude) is required before ${name} can be pointed at — altitude is computed for your sky at server time, never assumed. Nothing moved.` } };}
    const h = equatorialToHorizontal(ra, dec, obs.latitude, obs.longitude, new Date());
    const altAz = { altitude: Math.round(h.altitude * 100) / 100,
      azimuth: Math.round((((h.azimuth % 360) + 360) % 360) * 10) / 10 % 360 };
    if (h.altitude <= 0) {return { refusal: { ok: false, error: "below_horizon",
      message: `Refused: ${name} is below the horizon (${altAz.altitude}°) at server time — nothing queued or moved.` } };}
    return { obs, altAz, sunSeparationDeg: Math.round(sunSeparation(ra, dec, new Date()) * 10) / 10 };
  }

  /**
   * goto-mount-set — register/update the telescope mount profile (driver
   * protocol, host, port). params: { protocol, host, port, name }
   */
  registerLensAction("astronomy", "goto-mount-set", (ctx, _a, params = {}) => {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "protocol", "host", "port"], "mount profile"); if (k.error) return sErr(k.error);
    const protocol = vEnum(params.protocol, ["indi", "ascom", "lx200", "stellarium"], "Mount protocol"); if (protocol.error) return sErr(protocol.error);
    const name = vStr(params.name, 80, "Mount name"); if (name.error) return sErr(name.error);
    const host = vStr(params.host, 120, "Mount host"); if (host.error) return sErr(host.error);
    const port = vNum(params.port, 1, 65535, "Mount port", false, true); if (port.error) return sErr(port.error);
    const proto = protocol.value || "indi";
    const mount = { name: name.value || "My Mount", protocol: proto,
      host: host.value || "localhost",
      port: port.value ?? (proto === "indi" ? 7624 : 11880), updatedAt: asNow() };
    s.gotoMounts.set(asAid(ctx), mount);
    saveAstroState();
    return { ok: true, result: { mount, mountConnected: false,
      note: "Mount profile saved only — no hardware was contacted or verified." } };
  });

  /**
   * goto-mount-get — read the configured mount profile (reconciled:
   * a legacy junk profile reads as no valid mount, named).
   */
  registerLensAction("astronomy", "goto-mount-get", (ctx, _a, _params = {}) => {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const { mount, issues } = reconciledGoto(s, asAid(ctx));
    return { ok: true, result: { mount, legacyReconciled: issues } };
  });

  /**
   * goto-command — record a slew command for a target at server time.
   * Queued only with observer + horizon/Sun pass + a valid mount
   * profile; without an observer it is explicitly unpointed, never
   * queued (AUDIT-19 P2-2). params: { targetName, ra, dec, latitude?, longitude? }
   */
  registerLensAction("astronomy", "goto-command", (ctx, _a, params = {}) => {
  try {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params?.when !== undefined)
      {return sErr("A slew command is for server time now — a client-supplied when is refused. Use the dome board to plan a future sky.");}
    const k = vKeys(params, ["targetName", "ra", "dec", "latitude", "longitude"], "goto command"); if (k.error) return sErr(k.error);
    const targetName = vStr(params.targetName, 120, "Target name", true); if (targetName.error) return sErr(targetName.error);
    const ra = vNum(params.ra, 0, 360, "RA (degrees)", true); if (ra.error) return sErr(ra.error);
    const dec = vNum(params.dec, -90, 90, "Dec (degrees)", true); if (dec.error) return sErr(dec.error);
    if (observerSupplied(params) && !strictObserver(params))
      {return sErr("Latitude must be a number between -90 and 90 and longitude between -180 and 180.");}
    if (targetName.value.toLowerCase() === "sun")
      {return { ok: false, error: "sun_guard", message: "Refused: never slew to the Sun. Nothing queued." };}
    const userId = asAid(ctx);
    const { mount, issues: legacyReconciled } = reconciledGoto(s, userId);
    const obs = strictObserver(params);
    let altAz = null; let sunSep = null;
    if (obs) {
      const check = pointingRefusal(targetName.value, ra.value, dec.value, params);
      if (check.refusal) return check.refusal;
      altAz = check.altAz; sunSep = check.sunSeparationDeg;
    } else {
      const refused = sunRefusal(targetName.value, ra.value, dec.value, null, new Date());
      if (refused) return refused;
    }
    const status = !obs ? (mount ? "unpointed" : "no-mount") : (mount ? "queued" : "no-mount");
    const cmd = { id: asId("goto"), targetName: targetName.value,
      ra: Math.round(ra.value * 1000) / 1000, dec: Math.round(dec.value * 1000) / 1000,
      altAz, protocol: mount ? mount.protocol : null, status,
      belowHorizon: altAz ? false : null,
      ...(sunSep !== null ? { sunSeparationDeg: sunSep } : {}), createdAt: asNow() };
    writableQueue(s, userId).push(cmd);
    saveAstroState();
    return { ok: true, result: { command: cmd, mountConnected: false, mountProfileSaved: !!mount, legacyReconciled,
      note: status === "queued"
        ? "Queued for the saved mount profile — driver connection not verified, nothing has moved."
        : status === "unpointed"
          ? "Recorded as unpointed — no observer location supplied, so altitude was not computed and nothing is queued. Supply latitude/longitude to point it."
          : "No valid mount profile saved — recorded as no-mount, nothing queued to hardware." } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * goto-queue — list slew commands, newest first (reconciled).
   */
  registerLensAction("astronomy", "goto-queue", (ctx, _a, _params = {}) => {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const { queue: cleaned, issues } = reconciledGoto(s, asAid(ctx));
    const queue = [...cleaned].sort(
      (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
    );
    return { ok: true, result: { queue, count: queue.length, legacyReconciled: issues } };
  });

  /**
   * goto-command-update — mark a command slewing/completed/failed/
   * cancelled/queued. Pointing transitions (queued/slewing/completed)
   * recheck Sun + observer + horizon at server now and need a valid
   * mount profile; failed/cancelled never need an observer.
   */
  registerLensAction("astronomy", "goto-command-update", (ctx, _a, params = {}) => {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params?.when !== undefined)
      {return sErr("A slew command is for server time now — a client-supplied when is refused.");}
    const k = vKeys(params, ["id", "status", "latitude", "longitude"], "goto command update"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Command id"); if (id.error) return sErr(id.error);
    const status = vEnum(params.status, ["queued", "slewing", "completed", "failed", "cancelled"], "Command status", true);
    if (status.error) return sErr(status.error);
    if (observerSupplied(params) && !strictObserver(params))
      {return sErr("Latitude must be a number between -90 and 90 and longitude between -180 and 180.");}
    const userId = asAid(ctx);
    const { mount, queue: cleaned, issues: legacyReconciled } = reconciledGoto(s, userId);
    const clean = cleaned.find((c) => c.id === id.value);
    if (!clean) {return { ok: false, error: "command not found",
      message: "That command is not in the reconciled queue — it may be a legacy row that could not be read safely. Nothing was changed." };}
    let check = null;
    if (["queued", "slewing", "completed"].includes(status.value)
      && clean.targetName.toLowerCase() === "sun")
      {return { ok: false, error: "sun_guard", message: "Refused: never slew to the Sun. Nothing was changed." };}
    if (["queued", "slewing", "completed"].includes(status.value)) {
      check = pointingRefusal(clean.targetName, clean.ra, clean.dec, params);
      if (check.refusal) return check.refusal;
      if (!mount) {return { ok: false, error: "no_mount",
        message: "No mount profile saved — a command cannot be queued, slewing or completed without one. Nothing was changed." };}
    }
    const arr = writableQueue(s, userId);
    const cmd = arr.find((c) => isObj(c) && c.id === id.value);
    if (!cmd) return { ok: false, error: "command not found" };
    cmd.status = status.value;
    if (check) {
      cmd.altAz = check.altAz; cmd.belowHorizon = false;
      cmd.sunSeparationDeg = check.sunSeparationDeg; cmd.protocol = mount.protocol;
    }
    cmd.updatedAt = asNow();
    saveAstroState();
    const { queue: after } = reconciledGoto(s, userId);
    return { ok: true, result: { command: after.find((c) => c.id === id.value) || cmd,
      mountConnected: false, legacyReconciled } };
  });

  /**
   * goto-clear — remove all completed/cancelled commands from the
   * reconciled queue (explicit write; legacy junk rows drop, named).
   */
  registerLensAction("astronomy", "goto-clear", (ctx, _a, _params = {}) => {
    const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const { queue: cleaned, issues } = reconciledGoto(s, userId);
    const kept = cleaned.filter((c) => c.status !== "completed" && c.status !== "cancelled");
    const removed = cleaned.length - kept.length;
    s.gotoQueue.set(userId, kept);
    saveAstroState();
    return { ok: true, result: { removed, remaining: kept.length, legacyReconciled: issues } };
  });

  /**
   * ar-resolve — augmented-reality "point at sky" resolver: given the
   * device's pointing direction (altitude/azimuth from DeviceOrientation
   * sensors) and observer location, returns the bright stars nearest to
   * that direction. Pure angular-distance math.
   * params: { latitude, longitude, altitude, azimuth, when?, fov? }
   */
  registerLensAction("astronomy", "ar-resolve", (_ctx, _a, params = {}) => {
  try {
    const obs = parseObserver(params);
    if (!obs) return { ok: false, error: "latitude and longitude required" };
    const pAlt = asNum(params.altitude, NaN);
    const pAz = asNum(params.azimuth, NaN);
    if (!Number.isFinite(pAlt) || !Number.isFinite(pAz)) {
      return { ok: false, error: "altitude and azimuth (device orientation) required" };
    }
    const fov = Math.max(5, Math.min(90, asNum(params.fov, 30)));
    const when = parseWhen(params);
    const a1 = pAlt * DEG, z1 = ((pAz % 360) + 360) % 360 * DEG;
    const matches = [];
    for (const st of BRIGHT_STARS) {
      const h = equatorialToHorizontal(st.ra, st.dec, obs.latitude, obs.longitude, when);
      const a2 = h.altitude * DEG, z2 = h.azimuth * DEG;
      // Angular separation on the celestial sphere.
      const sep = Math.acos(
        Math.max(-1, Math.min(1,
          Math.sin(a1) * Math.sin(a2) + Math.cos(a1) * Math.cos(a2) * Math.cos(z1 - z2),
        )),
      ) * RAD;
      if (sep <= fov && h.altitude > 0) {
        matches.push({
          name: st.name, constellation: st.con, magnitude: st.mag,
          altitude: Math.round(h.altitude * 10) / 10,
          azimuth: Math.round(h.azimuth * 10) / 10,
          separationDeg: Math.round(sep * 10) / 10,
        });
      }
    }
    matches.sort((a, b) => a.separationDeg - b.separationDeg);
    return {
      ok: true,
      result: {
        observer: obs,
        pointing: { altitude: pAlt, azimuth: pAz },
        fov,
        matches,
        count: matches.length,
        nearest: matches[0] || null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  // ─── The Dome board (approved look 2026-12-22 08:57 ET) ─────────
  // Dome dial rotates to the server-computed azimuth (normalised
  // 0–360, never negative); slit opens only when the selected
  // target is above the horizon. Below-horizon and Sun-proximity
  // refusals keep the slit shut with the reason. No location is
  // invented: without observer coords the board says so. Mount
  // profile is a saved profile only — never claimed connected.
  const domeNormAz = (az) => Math.round((((az % 360) + 360) % 360) * 10) / 10 % 360;
  function domeSeparation(ra1, dec1, ra2, dec2) {
    const a1 = dec1 * DEG, a2 = dec2 * DEG, dra = (ra1 - ra2) * DEG;
    return Math.acos(Math.max(-1, Math.min(1,
      Math.sin(a1) * Math.sin(a2) + Math.cos(a1) * Math.cos(a2) * Math.cos(dra)))) * RAD;
  }
  function domeObjects(obs, when) {
    const sun = sunEquatorial(when);
    const out = [];
    const push = (name, kind, eq, extra = {}) => {
      if (!eq) return;
      const h = equatorialToHorizontal(eq.ra, eq.dec, obs.latitude, obs.longitude, when);
      out.push({
        name, kind, ra: Math.round(eq.ra * 1000) / 1000, dec: Math.round(eq.dec * 1000) / 1000,
        altitude: Math.round(h.altitude * 10) / 10,
        azimuth: domeNormAz(h.azimuth),
        visible: h.altitude > 0,
        sunSeparationDeg: Math.round(domeSeparation(eq.ra, eq.dec, sun.ra, sun.dec) * 10) / 10,
        ...extra,
      });
    };
    for (const name of Object.keys(PLANET_ELEMENTS)) {
      if (name === "Earth") continue;
      push(name, "planet", planetEquatorial(name, when));
    }
    const moon = moonState(when);
    push("Moon", "moon", { ra: moon.ra, dec: moon.dec },
      { phase: moonPhaseName(moon.ageDays), illumination: Math.round(moon.illumination * 1000) / 1000 });
    for (const st of BRIGHT_STARS) {
      push(st.name, "star", { ra: st.ra, dec: st.dec },
        { constellation: st.con, magnitude: st.mag });
    }
    out.sort((a, b) => b.altitude - a.altitude);
    return out;
  }
  function domeNight(obs, when) {
    // Sample Sun altitude across the UTC day containing `when` plus
    // the next 24h so sunset→sunrise pairs stay together even when
    // sunrise falls just past UTC noon the next day. Times are
    // ISO UTC; the client renders them in the observer's timezone.
    const start = new Date(when); start.setUTCHours(0, 0, 0, 0);
    const marks = { sunset: null, astroDusk: null, astroDawn: null, sunrise: null };
    let prev = null;
    for (let m = 0; m <= 48 * 60; m += 10) {
      const t = new Date(start.getTime() + m * 60000);
      const eq = sunEquatorial(t);
      const alt = equatorialToHorizontal(eq.ra, eq.dec, obs.latitude, obs.longitude, t).altitude;
      if (prev !== null) {
        if (prev >= -0.833 && alt < -0.833 && !marks.sunset) marks.sunset = t.toISOString();
        if (prev >= -18 && alt < -18 && !marks.astroDusk) marks.astroDusk = t.toISOString();
        if (prev < -18 && alt >= -18 && marks.astroDusk && !marks.astroDawn) marks.astroDawn = t.toISOString();
        if (prev < -0.833 && alt >= -0.833 && marks.sunset && !marks.sunrise) marks.sunrise = t.toISOString();
      }
      prev = alt;
    }
    const moonRS = riseSetTimes((t) => moonState(t), obs.latitude, obs.longitude, start, 0.125);
    return {
      ...marks,
      moonrise: moonRS.rise ? new Date(moonRS.rise).toISOString() : null,
      moonset: moonRS.set ? new Date(moonRS.set).toISOString() : null,
      basis: "Sun altitude sampled every 10 min; sunset/sunrise at -0.833°, astronomical dark at -18°. Null means it does not occur in the sampled window (polar day/night).",
    };
  }
  function domeBoard(ctx, params = {}) {
    const s = getAstroState(); if (!s) return null;
    const userId = asAid(ctx);
    const obs = strictObserver(params);
    const when = parseWhen(params);
    const { lists, issues: legacyReconciled } = reconciledLists(s, userId);
    const observations = [...lists.observations]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const observedIds = new Set(observations.map((o) => o.targetId));
    const targets = lists.targets.map((t) => ({ ...t, observed: observedIds.has(t.id),
      observationCount: observations.filter((o) => o.targetId === t.id).length }));
    const sessions = [...lists.sessions]
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const goto = getGotoState();
    const gotoRec = goto ? reconciledGoto(goto, userId) : { mount: null, queue: [], issues: [] };
    const mount = gotoRec.mount;
    const queue = [...gotoRec.queue]
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const allLegacy = [...new Set([...legacyReconciled, ...gotoRec.issues])].slice(0, 50);
    // Unknown requested target selects nothing (AUDIT-19 P2-3) — the
    // dial never substitutes a different object than asked.
    const wantedRaw = typeof params.targetName === "string" ? params.targetName.trim().slice(0, 120) : "";
    const wanted = wantedRaw.toLowerCase();
    const knownWanted = !wanted || wanted === "sun" || wanted === "moon"
      || Object.keys(PLANET_ELEMENTS).some((n) => n !== "Earth" && n.toLowerCase() === wanted)
      || BRIGHT_STARS.some((st) => st.name.toLowerCase() === wanted);
    const targetRefusal = wanted && !knownWanted
      ? `\u201c${wantedRaw}\u201d is not a planet, the Moon, or a catalogue bright star — no coordinates, nothing selected. The dial does not substitute another object.`
      : null;
    const base = {
      when: when.toISOString(),
      targets, observations, sessions,
      equipment: lists.equipment,
      wishlist: lists.wishlist,
      events: lists.events,
      legacyReconciled: allLegacy,
      targetRefusal,
      catalog: MESSIER_CATALOG,
      catalogNote: "Built-in Messier catalogue names/types/magnitudes only — it carries no coordinates, so no position is claimed for catalogue objects until you record RA/Dec on a target.",
      mount, queue,
      counts: {
        targets: targets.length, observations: observations.length,
        sessions: sessions.length, equipment: lists.equipment.length,
        wishlist: lists.wishlist.length,
        events: lists.events.length,
        queuedCommands: queue.filter((c) => c.status === "queued").length,
      },
    };
    if (!obs) {
      return { ...base, needsLocation: true, observer: null, objects: [],
        selected: null, dial: null, sun: null, moon: null, skyState: null, night: null,
        basis: "No observer location supplied — nothing computed, no place invented.",
        note: "Set your observer location (latitude/longitude) to compute the sky. Location stays on this device; positions are computed from ephemeris math, weather is never invented here." };
    }
    const objects = domeObjects(obs, when);
    const sun = sunEquatorial(when);
    const sunH = equatorialToHorizontal(sun.ra, sun.dec, obs.latitude, obs.longitude, when);
    const moon = moonState(when);
    const moonH = equatorialToHorizontal(moon.ra, moon.dec, obs.latitude, obs.longitude, when);
    let selected = null;
    if (wanted === "sun") {
      selected = { name: "Sun", kind: "sun", ra: Math.round(sun.ra * 1000) / 1000,
        dec: Math.round(sun.dec * 1000) / 1000,
        altitude: Math.round(sunH.altitude * 10) / 10, azimuth: domeNormAz(sunH.azimuth),
        visible: sunH.altitude > 0, sunSeparationDeg: 0 };
    } else if (wanted) {
      selected = objects.find((o) => o.name.toLowerCase() === wanted) || null;
    }
    if (!selected && !wanted) selected = objects.find((o) => o.altitude > 0) || objects[0] || null;
    if (selected) {
      const refusal = selected.name === "Sun"
        ? "The Sun — slit stays shut. Never point optics at the Sun without a certified solar filter."
        : selected.altitude <= 0
          ? `${selected.name} is below the horizon (${selected.altitude}°) at this time and place — slit stays shut.`
          : selected.sunSeparationDeg < 15
            ? `${selected.name} is ${selected.sunSeparationDeg}° from the Sun — inside the 15° Sun guard, slit stays shut.`
            : null;
      selected = { ...selected, slitOpen: !refusal, refusal };
    }
    return {
      ...base, needsLocation: false, observer: obs, objects,
      visibleCount: objects.filter((o) => o.visible).length,
      selected,
      dial: selected ? { azimuth: selected.azimuth, altitude: selected.altitude, slitOpen: selected.slitOpen } : null,
      sun: { altitude: Math.round(sunH.altitude * 10) / 10, azimuth: domeNormAz(sunH.azimuth) },
      moon: { altitude: Math.round(moonH.altitude * 10) / 10, azimuth: domeNormAz(moonH.azimuth),
        illumination: Math.round(moon.illumination * 1000) / 1000,
        phase: moonPhaseName(moon.ageDays), visible: moonH.altitude > 0 },
      skyState: sunH.altitude < -18 ? "dark" : sunH.altitude < -0.833 ? "twilight" : "day",
      night: domeNight(obs, when),
      basis: "Positions computed from ephemeris math (Keplerian planet elements, low-precision Sun/Moon, J2000 bright-star catalogue) for the supplied observer location and time. Azimuth 0°=north, 90°=east. Seeing/weather not computed here.",
      note: "Dome dial turns to the server azimuth; slit opens only above the horizon and outside the 15° Sun guard. A saved mount profile is not a connected mount — queued commands wait for a real INDI/ASCOM driver.",
    };
  }
  registerLensAction("astronomy", "dome-board", (ctx, _a, params = {}) => {
    if (observerSupplied(params) && !strictObserver(params))
      {return sErr("Latitude must be a number between -90 and 90 and longitude between -180 and 180 — nothing was computed from a guessed place.");}
    if (!whenValid(params)) return sErr("Time must be a valid ISO date-time.");
    if (params.targetName !== undefined && (typeof params.targetName !== "string" || params.targetName.length > 120))
      {return sErr("Target name must be text of 120 characters or fewer.");}
    const board = domeBoard(ctx, params);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });
  registerLensAction("astronomy", "dome-slew", (ctx, _a, params = {}) => {
    try {
      // A slew is a command for server time now (AUDIT-19 P2-2): a
      // client-supplied when is refused; board planning keeps when.
      if (params?.when !== undefined)
        {return sErr("A slew command is for server time now — a client-supplied when is refused. Use the dome board to plan a future sky; nothing was queued.");}
      const k = vKeys(params, ["latitude", "longitude", "targetName"], "dome slew"); if (k.error) return sErr(k.error);
      const obs = strictObserver(params);
      if (!obs) return { ok: false, error: "latitude and longitude required", message: "Set a valid observer location (latitude -90 to 90, longitude -180 to 180) before slewing — altitude is computed for your sky, not assumed." };
      const when = new Date();
      const tn = vStr(params.targetName, 120, "Target name", true);
      if (tn.error) return sErr(tn.error);
      const targetName = tn.value;
      if (targetName.toLowerCase() === "sun") {
        return { ok: false, error: "sun_guard", message: "Refused: never slew to the Sun. The slit stays shut." };
      }
      const eq = resolveBodyEquatorial(targetName, when);
      if (!eq) return { ok: false, error: "unknown_target", message: `“${targetName}” is not a planet, the Moon, or a catalogue bright star — no coordinates, no slew invented.` };
      const h = equatorialToHorizontal(eq.ra, eq.dec, obs.latitude, obs.longitude, when);
      if (h.altitude <= 0) {
        return { ok: false, error: "below_horizon", message: `Refused: ${targetName} is below the horizon (${Math.round(h.altitude * 10) / 10}°) — slit stays shut.` };
      }
      const sun = sunEquatorial(when);
      const sep = domeSeparation(eq.ra, eq.dec, sun.ra, sun.dec);
      if (sep < 15) {
        return { ok: false, error: "sun_guard", message: `Refused: ${targetName} is ${Math.round(sep * 10) / 10}° from the Sun, inside the 15° Sun guard — slit stays shut.` };
      }
      const s = getGotoState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const { mount, issues: legacyReconciled } = reconciledGoto(s, asAid(ctx));
      if (!mount) {
        return { ok: false, error: "no_mount", message: "No mount profile saved — nothing queued. Save a valid mount profile first; a profile alone never claims a connected mount." };
      }
      const cmd = {
        id: asId("goto"), targetName,
        ra: Math.round(eq.ra * 1000) / 1000, dec: Math.round(eq.dec * 1000) / 1000,
        altAz: { altitude: Math.round(h.altitude * 100) / 100, azimuth: domeNormAz(h.azimuth) },
        protocol: mount.protocol, status: "queued", belowHorizon: false,
        sunSeparationDeg: Math.round(sep * 10) / 10, createdAt: asNow(),
      };
      writableQueue(s, asAid(ctx)).push(cmd);
      saveAstroState();
      return { ok: true, result: { command: cmd, legacyReconciled, board: domeBoard(ctx, { latitude: obs.latitude, longitude: obs.longitude, targetName }),
        note: `Slew to ${targetName} queued for mount profile “${mount.name}” (${mount.protocol}). Profile saved only — driver connection not verified, nothing has moved yet.` } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  registerLensAction("astronomy", "dome-export", (ctx, _a, _params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const { lists, issues } = reconciledLists(s, userId);
    const sessions = lists.sessions.map(({ roomId, shared, ...rest }) => rest);
    const payload = {
      kind: "concord-dome-export", version: 1, exportedAt: asNow(),
      provenance: "Exported from Sky The Dome. Targets, observations, sessions, equipment, wishlist and events. Session locations and notes you wrote travel in this file — share it carefully. Observer coordinates, mount profile and co-observing rooms do not travel.",
      legacyReconciled: issues,
      targets: lists.targets, observations: lists.observations,
      sessions, equipment: lists.equipment,
      wishlist: lists.wishlist, events: lists.events,
    };
    return { ok: true, result: { filename: "dome-export.json", content: JSON.stringify(payload, null, 2),
      legacyReconciled: issues,
      note: "Dome log exported — targets, observations and sessions. Session locations and notes travel in this file, so share it carefully; observer coordinates, mount profile and co-observing rooms stay here."
        + (issues.length ? ` ${issues.length} legacy record issue(s) reconciled in the export and named in legacyReconciled; stored records were not rewritten.` : "") } };
  });
  registerLensAction("astronomy", "dome-import", (ctx, _a, params = {}) => {
    try {
      const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = asAid(ctx);
      let payload = params?.content;
      if (typeof payload === "string") {
        if (payload.length > 2000000) return { ok: false, error: "invalid_import", message: "That export is over the 2 MB import cap — nothing was imported." };
        try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
      } else if (isObj(payload) && JSON.stringify(payload).length > 2000000) {
        return { ok: false, error: "invalid_import", message: "That export is over the 2 MB import cap — nothing was imported." };
      }
      const refuse = (message) => ({ ok: false, error: "invalid_import", message: `${message} — nothing was imported.` });
      if (!isObj(payload) || payload.kind !== "concord-dome-export") return refuse("That is not a Dome export");
      if (payload.version !== undefined && payload.version !== 1) return refuse(`Unsupported Dome export version ${payload.version}`);
      const allowedTop = ["kind", "version", "exportedAt", "provenance", "legacyReconciled", ...Object.keys(RECORD_SPECS)];
      const extraTop = Object.keys(payload).filter((k) => !allowedTop.includes(k));
      if (extraTop.length) return refuse(`Unknown field(s) in export: ${extraTop.join(", ")}`);
      // Strict whole-refuse validation of every list before any mutation.
      const cleaned = {}; const issues = [];
      for (const kind of Object.keys(RECORD_SPECS)) {
        const rows = payload[kind] === undefined ? [] : payload[kind];
        if (!Array.isArray(rows)) return refuse(`${kind} must be a list`);
        if (rows.length > RECORD_CAPS[kind]) return refuse(`${kind} has ${rows.length} rows, over the ${RECORD_CAPS[kind]} cap`);
        const before = issues.length;
        cleaned[kind] = cleanList(kind, rows, issues, true);
        if (issues.length > before) return refuse(`Invalid ${kind}: ${issues[before]}`);
        if (cleaned[kind].length !== rows.length) return refuse(`Invalid ${kind} rows`);
      }
      const { lists: existingLists } = reconciledLists(s, userId);
      const knownTargets = new Set([...existingLists.targets.map((t) => t.id), ...cleaned.targets.map((t) => t.id)]);
      const knownSessions = new Set([...existingLists.sessions.map((x) => x.id), ...cleaned.sessions.map((x) => x.id)]);
      for (const o of cleaned.observations) {
        if (o.targetId && !knownTargets.has(o.targetId)) return refuse(`Observation ${o.id} points at unknown target ${o.targetId}`);
        if (o.sessionId && !knownSessions.has(o.sessionId)) return refuse(`Observation ${o.id} points at unknown session ${o.sessionId}`);
      }
      // Apply: identical substantive rows dedupe; a changed row with a
      // known id/importedFrom lands as a new record, never silently lost.
      // Sessions land before observations so session linkage remaps
      // (AUDIT-19 P2-1); observation dedupe also compares in source-id
      // space, so a changed session/target relinks the one existing
      // observation instead of duplicating it.
      const buckets = {}; const idMaps = { targets: new Map(), sessions: new Map() };
      const APPLY_ORDER = ["targets", "sessions", "observations", "equipment", "wishlist", "events"];
      const sourceRef = (kind, ref) => {
        if (!ref) return null;
        if (cleaned[kind].some((r) => r.id === ref)) return ref;
        const ex = existingLists[kind].find((r) => r.id === ref);
        return ex ? (ex.importedFrom || ex.id) : ref;
      };
      const obsSourceKey = (row, targetRef, sessionRef) => substantiveKey(
        { ...row, targetId: targetRef, sessionId: sessionRef });
      for (const kind of APPLY_ORDER) {
        const arr = asListB(s[kind], userId);
        const existing = existingLists[kind];
        const byKey = new Map(existing.map((r) => [substantiveKey(r), r]));
        const bySourceKey = kind === "observations" ? new Map(existing.map((r) => [
          obsSourceKey(r, sourceRef("targets", r.targetId), sourceRef("sessions", r.sessionId)), r])) : null;
        let imported = 0, deduped = 0;
        for (const src of cleaned[kind]) {
          let row = { ...src };
          if (kind === "observations") {
            row = { ...row,
              targetId: row.targetId ? (idMaps.targets.get(row.targetId) || row.targetId) : null,
              sessionId: row.sessionId ? (idMaps.sessions.get(row.sessionId) || row.sessionId) : null };
          }
          const key = substantiveKey(row);
          let dupe = byKey.get(key);
          if (!dupe && bySourceKey) {
            dupe = bySourceKey.get(obsSourceKey(src,
              sourceRef("targets", src.targetId), sourceRef("sessions", src.sessionId)));
            if (dupe) {
              // Same observation, changed session/target: relink the
              // stored row to the newly landed record, keep exactly one.
              const stored = arr.find((r) => isObj(r) && r.id === dupe.id);
              if (stored) { stored.targetId = row.targetId; stored.sessionId = row.sessionId; }
              dupe = { ...dupe, targetId: row.targetId, sessionId: row.sessionId };
              byKey.set(key, dupe);
            }
          }
          if (dupe) {
            deduped++;
            if (idMaps[kind]) idMaps[kind].set(src.id, dupe.id);
            continue;
          }
          const landed = { ...row, id: asId(kind.slice(0, 3)), importedFrom: src.id };
          if (kind === "sessions") { landed.roomId = null; landed.shared = null; }
          arr.push(landed); imported++;
          byKey.set(key, landed);
          if (bySourceKey) {bySourceKey.set(obsSourceKey(src,
            sourceRef("targets", src.targetId), sourceRef("sessions", src.sessionId)), landed);}
          if (idMaps[kind]) idMaps[kind].set(src.id, landed.id);
        }
        buckets[kind] = { imported, deduped };
      }
      saveAstroState();
      const importedTotal = Object.values(buckets).reduce((n, b) => n + b.imported, 0);
      const dedupedTotal = Object.values(buckets).reduce((n, b) => n + b.deduped, 0);
      return { ok: true, result: { deduped: importedTotal === 0 && dedupedTotal > 0,
        imported: buckets.targets.imported,
        observationsImported: buckets.observations.imported,
        sessionsImported: buckets.sessions.imported,
        buckets, skipped: dedupedTotal,
        board: domeBoard(ctx, params),
        note: importedTotal
          ? `Imported ${buckets.targets.imported} targets, ${buckets.observations.imported} observations, ${buckets.sessions.imported} sessions, ${buckets.equipment.imported} equipment, ${buckets.wishlist.imported} wishlist, ${buckets.events.imported} events (${dedupedTotal} identical rows deduped). Session locations and notes travelled with the file; observer coordinates and mount profile did not travel.`
          : "Already imported — no duplicates made." } };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  });
  const domeCalendarLocks = new Map();
  async function withDomeCalendarLock(slotKey, fn) {
    const prev = domeCalendarLocks.get(slotKey) || Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const chained = prev.then(() => gate);
    domeCalendarLocks.set(slotKey, chained);
    await prev.catch(() => {});
    try { return await fn(); }
    finally {
      release();
      if (domeCalendarLocks.get(slotKey) === chained) domeCalendarLocks.delete(slotKey);
    }
  }
  registerLensAction("astronomy", "dome-calendar", async (ctx, _a, params = {}) => {
    const s = getAstroState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = asAid(ctx);
    const dateR = vDate(params?.date, "Plan date", true);
    if (dateR.error) return { ok: false, error: "invalid_date", message: "Give a real date (YYYY-MM-DD) for the observing plan." };
    const date = dateR.value;
    const titleR = vStr(params?.title, 160, "Plan title"); if (titleR.error) return sErr(titleR.error);
    const title = titleR.value || "Observing session";
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}`;
    const marker = `sky-dome:${date}:${title.toLowerCase()}`;
    return withDomeCalendarLock(key, async () => {
      if (!(s.domeReceipts instanceof Map)) s.domeReceipts = new Map();
      if (s.domeReceipts.has(key)) {
        const existing = s.domeReceipts.get(key) || {};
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
                || String(e.description || "").includes(existing.marker || marker)
                || (!existing.eventId && !existing.marker && e.title === title
                  && String(e.start || "").startsWith(date)))) { alive = true; verifiedAlive = true; }
              if (typeof total !== "number" || total > events.length) conclusive = false;
            } catch { conclusive = false; }
          }
          if (!alive && conclusive) s.domeReceipts.delete(key); // heal exactly-one below
        }
        if (s.domeReceipts.has(key) && verifiedAlive)
          {return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that plan and date — verified alive, no duplicate made." } };}
        if (s.domeReceipts.has(key))
          {return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that plan and date but Calendar search could not verify the plan is still there — it may have been moved or deleted. No duplicate was made and no plan is confirmed." } };}
      }
      const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No plan was created anywhere else." } };
      let calEventId = null;
      try {
        const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
          title, start: `${date}T23:00:00.000Z`, end: `${date}T23:30:00.000Z`, allDay: false,
          description: `Sky The Dome observing plan. Check the dome board for computed altitude/azimuth and the Sun guard before slewing. [${marker}]`,
        });
        if (res?.ok === false) throw new Error(res.error || "calendar refused");
        calEventId = res?.result?.event?.id || res?.event?.id || res?.result?.id || null;
      } catch {
        return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No plan was created." } };
      }
      s.domeReceipts.set(key, { eventId: calEventId, marker, at: asNow() });
      saveAstroState();
      return { ok: true, result: { confirmed: true, deduped: false, note: `Observing plan in Calendar for ${date}.` } };
    });
  });

  // Generic export: counts only, masked (no notes, locations, mount
  // host, receipts or observer coords), raw state leg excluded.
  registerLensExportProvider("astronomy", (ctx) => {
    const s = getAstroState(); if (!s) return [];
    const userId = asAid(ctx);
    const { lists } = reconciledLists(s, userId);
    const counts = Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length]));
    if (!Object.values(counts).some((n) => n > 0)) return [];
    return [{ id: `sky-dome-${userId}`, type: "sky-dome-log", title: "Sky — The Dome log",
      createdAt: null, updatedAt: null,
      content: `Sky The Dome: ${counts.targets} targets, ${counts.observations} observations, ${counts.sessions} sessions, ${counts.equipment} equipment, ${counts.wishlist} wishlist, ${counts.events} events. Counts only in generic export; use Export log JSON in the Log room for the full record.`,
      data: { title: "Sky — The Dome log", counts } }];
  }, { excludeStateLeg: true });

}
