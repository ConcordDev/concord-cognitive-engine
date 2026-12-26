
// AR-W29 weather. State machine + season derivation + deterministic
// seeded selection. There is NO live weather feed configured in
// tree: resolveWeather says so (liveFeed: "not-configured") and the
// seeded simulation is labelled simulation, never presented as
// observed weather. Season weights are tuning-pending proposals.
// Applying state to sky/particles/audio is editor work
// (proof-blocked-editor). JS mirror of WeatherState.cs (machine +
// season half; seeded pick is server/tooling side).
export const STATES = ["clear", "overcast", "rain", "storm", "snow", "fog"];
const EDGES = {
  clear: ["overcast", "fog"],
  overcast: ["clear", "rain", "snow", "fog"],
  rain: ["overcast", "storm", "clear"],
  storm: ["rain", "overcast"],
  snow: ["overcast", "clear"],
  fog: ["clear", "overcast"],
};
export function canTransition(from, to) {
  if (!STATES.includes(from) || !STATES.includes(to)) return false;
  return from === to || EDGES[from].includes(to);
}
export function transition(from, to) {
  if (!STATES.includes(from) || !STATES.includes(to))
    return { ok: false, from, to, reason: "unknown-state" };
  if (!canTransition(from, to))
    return { ok: false, from, to, reason: "illegal-transition" };
  return { ok: true, from, to, state: to };
}
export function seasonFor(epochMs, hemisphere = "north") {
  if (!Number.isFinite(epochMs)) return null;
  const month = new Date(epochMs).getUTCMonth(); // 0=Jan, meteorological seasons
  const north = ["winter", "winter", "spring", "spring", "spring", "summer",
    "summer", "summer", "autumn", "autumn", "autumn", "winter"][month];
  if (hemisphere !== "south") return north;
  return { winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" }[north];
}
// Tuning-pending proposal weights per season (relative, not measured climate).
const WEIGHTS = {
  spring: { clear: 40, overcast: 25, rain: 20, storm: 5, snow: 0, fog: 10 },
  summer: { clear: 55, overcast: 15, rain: 15, storm: 10, snow: 0, fog: 5 },
  autumn: { clear: 30, overcast: 30, rain: 25, storm: 5, snow: 0, fog: 10 },
  winter: { clear: 30, overcast: 30, rain: 10, storm: 0, snow: 25, fog: 5 },
};
function hash01(str) { // FNV-1a -> [0,1), deterministic across runs/platforms
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 0x100000000;
}
export function seededWeather({ seed, slot, season }) {
  const w = WEIGHTS[season] ?? WEIGHTS.spring;
  const total = STATES.reduce((a, s) => a + w[s], 0);
  let pick = hash01(`${seed}|${slot}|${season}`) * total;
  for (const s of STATES) { pick -= w[s]; if (pick < 0)
    return { state: s, season, source: "seeded-simulation", tuningPending: true }; }
  return { state: "clear", season, source: "seeded-simulation", tuningPending: true };
}
export function resolveWeather({ seed, slot, season, feed = null }) {
  if (feed == null)
    return { ...seededWeather({ seed, slot, season }), liveFeed: "not-configured" };
  if (!STATES.includes(feed.state))
    return { ...seededWeather({ seed, slot, season }), liveFeed: "invalid-feed-state" };
  return { state: feed.state, season, source: "live-feed",
           liveFeed: "configured", observedAtMs: feed.observedAtMs ?? null };
}
