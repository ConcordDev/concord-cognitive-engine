
// AU-P06 ambient audio per land. Asset reality audited: the only
// audio in Resources is Footsteps/*.ogg — no ambient beds exist
// in tree, so with the real asset list every land reports
// missing-named, never an invented bed. Mapping derives only
// from caller-supplied asset paths that name the land + ambient.
// Modulation logic over real weather types (weather.js
// WEATHER_TYPES) and day/night phase; gain factors are
// tuning-pending logic, not content. Playback proof-blocked-
// runner. Behind cf.audio.ambientPerLand (default OFF).
export const WEATHER_TYPES = Object.freeze(["clear", "overcast",
  "rain", "storm", "snow", "fog", "wind"]);
const WEATHER_GAIN = Object.freeze({ clear: 1, overcast: 0.9,
  rain: 0.7, storm: 0.5, snow: 0.8, fog: 0.85, wind: 0.75 });
export function ambientForLand({ landId = null, assets = [] } = {}) {
  if (!landId) return { ok: false, reason: "missing-land-id" };
  const hit = assets.find((a) => typeof a === "string"
    && a.toLowerCase().includes(landId.toLowerCase())
    && a.toLowerCase().includes("ambient")) || null;
  return { ok: true, landId, asset: hit, present: hit !== null,
    missing: hit ? null
      : `no ambient bed asset for ${landId} in supplied assets; honest-missing, none invented` };
}
export function ambientModulation({ weather = "clear",
    phase = "day" } = {}) {
  if (!WEATHER_TYPES.includes(weather))
    {return { ok: false, reason: "unknown-weather-type-refused", weather };}
  if (!["day", "night", "dawn", "dusk"].includes(phase))
    {return { ok: false, reason: "unknown-phase-refused", phase };}
  const phaseGain = phase === "night" ? 0.6
    : phase === "day" ? 1 : 0.8;
  return { ok: true, weather, phase,
    gain: Math.round(WEATHER_GAIN[weather] * phaseGain * 1000) / 1000,
    basis: "weather.js types; factors tuning-pending logic, not authored content",
    playbackProof: "proof-blocked-runner (audio playback)" };
}
export function ambientPerLand({ landIds = [], assets = [],
    weather = "clear", phase = "day" } = {}) {
  const rows = landIds.map((landId) => ambientForLand({ landId, assets }));
  return { rows, modulation: ambientModulation({ weather, phase }),
    counts: { lands: rows.length,
      present: rows.filter((r) => r.present).length,
      missing: rows.filter((r) => !r.present).length },
    missingLands: rows.filter((r) => !r.present).map((r) => r.landId) };
}
