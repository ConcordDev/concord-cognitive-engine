
// AR-W28 day/night. Deterministic solar state from real inputs:
// epoch ms + latitude/longitude -> elevation/azimuth (standard
// low-precision solar position math), phase from elevation bands
// (civil twilight -6deg, day above +6deg proposal band edges for
// the editor look pass), intensity = clamp(sin(elevation)).
// No internal clock read, no sky claim: applying this to lights/
// skybox is editor work (AR-W09 cross-lane, proof-blocked-editor).
// Game-time acceleration is explicit config (dayLengthSec) and
// labelled tuningPending — no canon day length exists in tree.
// JS mirror of DayNightClock.cs.
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
export function sunState(epochMs, { latitudeDeg, longitudeDeg } = {}) {
  if (!Number.isFinite(epochMs)) return { error: "invalid-time" };
  if (!Number.isFinite(latitudeDeg) || Math.abs(latitudeDeg) > 90)
    return { error: "invalid-latitude" };
  if (!Number.isFinite(longitudeDeg) || Math.abs(longitudeDeg) > 180)
    return { error: "invalid-longitude" };
  const d = new Date(epochMs);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((epochMs - start) / 86400000);
  const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  // Solar declination + equation-of-time approximation (NOAA low precision).
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
  const eqTimeMin = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma)
    - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma)
    - 0.040849 * Math.sin(2 * gamma));
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const trueSolarMin = ((utcHours * 60 + eqTimeMin + 4 * longitudeDeg) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarMin / 4 - 180;
  const lat = rad(latitudeDeg), ha = rad(hourAngleDeg);
  const cosZenith = Math.sin(lat) * Math.sin(decl)
    + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith)));
  const elevationDeg = 90 - deg(zenith);
  let azimuthDeg = deg(Math.atan2(Math.sin(ha),
    Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat))) + 180;
  azimuthDeg = ((azimuthDeg % 360) + 360) % 360;
  const rising = hourAngleDeg < 0;
  const phase = elevationDeg > 6 ? "day"
    : elevationDeg > -6 ? (rising ? "dawn" : "dusk") : "night";
  return {
    elevationDeg, azimuthDeg, phase, rising,
    intensity: Math.min(1, Math.max(0, Math.sin(rad(elevationDeg)))),
    declinationDeg: deg(decl), dayOfYear,
  };
}
/** Accelerated game clock: explicit epoch + day length config.
 * tuningPending: no canon day length in tree; caller owns the value. */
export function gameClock(nowMs, { epochMs = 0, dayLengthSec } = {}) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(dayLengthSec) || dayLengthSec <= 0)
    return { error: "invalid-clock-config", tuningPending: true };
  const elapsedSec = Math.max(0, (nowMs - epochMs) / 1000);
  const dayFraction = (elapsedSec % dayLengthSec) / dayLengthSec;
  return { dayFraction, dayIndex: Math.floor(elapsedSec / dayLengthSec),
           tuningPending: true };
}
