// server/lib/place-now.js
//
// What is happening at one point right now, for a person or an agent. Five
// public sources, asked at once. A source that fails or has nothing nearby says
// so on its own card and never holds up or fills in for the others. A slow
// source answers "still_reading" and keeps going, so asking again finds it.

import { cachedFetchJson } from "./external-fetch.js";
import { loadAirQuality } from "./keyless-atmosphere.js";
import { openMeteoJson } from "./weather-feed-sources.js";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const RIVER_BOX_DEG = 0.35; // about 39 km north to south
const TIDE_MAX_KM = 80;
const RIVER_TIMEOUT_MS = 40_000; // USGS often takes 10 to 15 seconds over an area
const WAIT_MS = 7_000; // how long the other cards wait for a slow one

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null);

export function distanceKm(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// WMO code table 4677, the groups Open-Meteo reports.
const SKY = [[0, "Clear"], [2, "Partly cloudy"], [3, "Overcast"], [48, "Fog"], [57, "Drizzle"], [67, "Rain"], [77, "Snow"], [82, "Rain showers"], [86, "Snow showers"], [99, "Thunderstorm"]];
const sky = (code) => (num(code) === null ? null : SKY.find(([max]) => code <= max)?.[1] ?? null);

async function weather(lat, lon) {
  // Through the shared weather cache, which spares the free service and asks about a point rounded to about 1 km.
  const d = await openMeteoJson({ lat, lon, params: {
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,uv_index",
    daily: "sunrise,sunset", forecast_days: 1, timeformat: "unixtime", timezone: "auto",
  } });
  const c = d?.current;
  if (!c || num(c.temperature_2m) === null) throw new Error("no current reading");
  return {
    ok: true, sky: sky(c.weather_code), temperatureC: num(c.temperature_2m), feelsLikeC: num(c.apparent_temperature), humidityPct: num(c.relative_humidity_2m),
    windKmh: num(c.wind_speed_10m), windFromDeg: num(c.wind_direction_10m), rainMm: num(c.precipitation), uvIndex: num(c.uv_index),
    sunrise: iso(d.daily?.sunrise?.[0]), sunset: iso(d.daily?.sunset?.[0]), timeZone: d.timezone ?? null,
    readAt: iso(c.time), modelled: true, source: "Open-Meteo", sourceUrl: "https://open-meteo.com/",
  };
}

async function air(lat, lon) {
  const a = await loadAirQuality({ latitude: lat, longitude: lon });
  if (!a.ok) throw new Error(a.reason || "no reading");
  const o = a.observations?.[0] ?? {};
  // The model answers for the start of an hour, in the place's own time.
  return {
    ok: true, aqi: num(o.aqi), category: o.category ?? null, pm25: num(a.pollutants?.pm2_5), ozone: num(a.pollutants?.ozone),
    readAt: null, readAtLocal: a.observedAt ?? null, timeZone: a.localTimeZone ?? null, modelled: true, source: "Open-Meteo, CAMS model", sourceUrl: "https://open-meteo.com/en/docs/air-quality-api",
  };
}

async function river(lat, lon, get) {
  const box = [lon - RIVER_BOX_DEG, lat - RIVER_BOX_DEG, lon + RIVER_BOX_DEG, lat + RIVER_BOX_DEG].map((n) => n.toFixed(4)).join(",");
  let d;
  try {
    d = await get(`https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=${box}&parameterCd=00060,00065&siteType=ST&siteStatus=active`, 10 * MIN, RIVER_TIMEOUT_MS);
  } catch (e) {
    if (/\b404\b/.test(String(e?.message))) return { ok: false, reason: "none_near" }; // USGS answers 404 for "no gauges here"
    throw e;
  }
  const sites = new Map();
  for (const s of d?.value?.timeSeries ?? []) {
    const id = s.sourceInfo?.siteCode?.[0]?.value, at = s.sourceInfo?.geoLocation?.geogLocation;
    const last = s.values?.[0]?.value?.at(-1), v = num(last?.value);
    if (!id || !at || v === null || v === num(s.variable?.noDataValue)) continue;
    const site = sites.get(id) ?? { id, name: s.sourceInfo.siteName, latitude: num(at.latitude), longitude: num(at.longitude), km: distanceKm(lat, lon, at.latitude, at.longitude), readAt: null, url: `https://waterdata.usgs.gov/monitoring-location/${id}/` };
    if (s.variable?.variableCode?.[0]?.value === "00060") site.flowCfs = v; else site.heightFt = v;
    site.readAt = new Date(last.dateTime).toISOString();
    sites.set(id, site);
  }
  const near = [...sites.values()].sort((a, b) => a.km - b.km).slice(0, 3);
  if (!near.length) return { ok: false, reason: "none_near" };
  return { ok: true, gauges: near, readAt: near[0].readAt, source: "USGS Water Services", sourceUrl: "https://waterdata.usgs.gov/" };
}

async function quakes(lat, lon, get, radiusKm) {
  const since = new Date(Math.floor(Date.now() / DAY) * DAY - 7 * DAY).toISOString().slice(0, 10);
  const d = await get(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time&limit=20&minmagnitude=2.5&starttime=${since}&latitude=${lat}&longitude=${lon}&maxradiuskm=${radiusKm}`, 5 * MIN);
  if (!Array.isArray(d?.features)) throw new Error("no list");
  return {
    ok: true, radiusKm, since,
    events: d.features.map((f) => ({ id: f.id, magnitude: num(f.properties?.mag), place: f.properties?.place ?? null, at: iso(f.properties?.time / 1000), latitude: num(f.geometry?.coordinates?.[1]), longitude: num(f.geometry?.coordinates?.[0]), depthKm: num(f.geometry?.coordinates?.[2]), url: f.properties?.url ?? null })),
    readAt: iso(d.metadata?.generated / 1000), source: "USGS Earthquake Catalog", sourceUrl: "https://earthquake.usgs.gov/",
  };
}

async function tide(lat, lon, get) {
  const list = await get("https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions", DAY);
  let best = null;
  for (const s of list?.stations ?? []) {
    const km = distanceKm(lat, lon, s.lat, s.lng);
    if (km <= TIDE_MAX_KM && (!best || km < best.km)) best = { id: s.id, name: s.name, latitude: s.lat, longitude: s.lng, km };
  }
  if (!best) return { ok: false, reason: "none_near" };
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const d = await get(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&interval=hilo&application=Concord&datum=MLLW&station=${best.id}&begin_date=${day}&range=48&time_zone=gmt&units=metric&format=json`, 60 * MIN);
  const next = (d?.predictions ?? []).map((p) => ({ at: `${p.t.replace(" ", "T")}:00.000Z`, kind: p.type === "H" ? "High" : "Low", heightM: num(p.v) })).filter((p) => Date.parse(p.at) > Date.now()).slice(0, 4);
  if (!next.length) throw new Error("no predictions");
  return { ok: true, station: best, next, predicted: true, readAt: null, source: "NOAA Tides and Currents", sourceUrl: `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${best.id}` };
}

/** `get(url, ttlMs)` is injectable so tests never reach the network. */
export async function placeNow(raw = {}, get = (url, ttlMs, timeoutMs) => cachedFetchJson(url, { ttlMs, timeoutMs }), airOf = air, waitMs = WAIT_MS) {
  const lat = num(raw.latitude), lon = num(raw.longitude);
  if (lat === null || Math.abs(lat) > 90) return { ok: false, field: "latitude", error: "Give the latitude, from -90 to 90." };
  if (lon === null || Math.abs(lon) > 180) return { ok: false, field: "longitude", error: "Give the longitude, from -180 to 180." };
  const radius = raw.radiusKm === undefined || raw.radiusKm === null || raw.radiusKm === "" ? 300 : num(raw.radiusKm);
  if (radius === null || radius < 1 || radius > 2000) return { ok: false, field: "radiusKm", error: "Look for earthquakes within 1 to 2,000 km." };
  // Three decimals is about 100 m: close enough for every source here, and the exact spot stays with Concord.
  const la = Number(lat.toFixed(3)), lo = Number(lon.toFixed(3));
  const asks = { weather: weather(la, lo), air: airOf(la, lo), river: river(la, lo, get), quakes: quakes(la, lo, get, radius), tide: tide(la, lo, get) };
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, { ok: false, reason: "still_reading" }); });
  const failed = (e) => ({ ok: false, reason: /\b429\b/.test(String(e?.message)) ? "over_limit" : "unreachable" });
  const cards = Object.fromEntries(await Promise.all(Object.entries(asks).map(async ([name, p]) => [name, await Promise.race([p.catch(failed), late])])));
  clearTimeout(timer);
  return { ok: true, result: { latitude: lat, longitude: lon, askedAt: new Date().toISOString(), cards } };
}
