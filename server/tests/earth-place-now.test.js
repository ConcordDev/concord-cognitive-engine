// environment.place-now: five sources, each answering for itself.
import test from "node:test";
import assert from "node:assert/strict";
import { distanceKm, placeNow as realPlaceNow } from "../lib/place-now.js";
import { _resetWeatherFeedForTests, setWeatherTransportForTests } from "../lib/weather-feed-sources.js";

// Weather goes through the shared weather cache, so the same fake answers are wired under it.
const placeNow = (raw, get, ...rest) => {
  _resetWeatherFeedForTests();
  setWeatherTransportForTests(async (url) => {
    try { const body = await get(url); return { ok: true, status: 200, json: async () => body }; }
    catch (e) { return { ok: false, status: Number(/\d{3}/.exec(e.message)?.[0]) || 503 }; }
  });
  return realPlaceNow(raw, get, ...rest);
};
test.after(_resetWeatherFeedForTests);

const sec = (iso) => Date.parse(iso) / 1000;
const gauge = (id, lat, lon, code, value) => ({ sourceInfo: { siteName: `GAUGE ${id}`, siteCode: [{ value: id }], geoLocation: { geogLocation: { latitude: lat, longitude: lon } } }, variable: { variableCode: [{ value: code }], noDataValue: -999999 }, values: [{ value: [{ value, dateTime: "2026-12-23T09:15:00.000-05:00" }] }] });
const soon = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const past = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const ANSWERS = {
  "open-meteo": { timezone: "America/New_York", current: { time: sec("2026-12-23T14:00:00Z"), temperature_2m: 3.4, apparent_temperature: -1, relative_humidity_2m: 60, weather_code: 3, wind_speed_10m: 12, wind_direction_10m: 270, uv_index: 1 }, daily: { sunrise: [sec("2026-12-23T12:20:00Z")], sunset: [sec("2026-12-23T21:30:00Z")] } },
  waterservices: { value: { timeSeries: [gauge("01", 41.9, -73.9, "00060", "120"), gauge("02", 41.71, -73.94, "00065", "2.5"), gauge("02", 41.71, -73.94, "00060", "88"), gauge("03", 41.7, -73.93, "00060", "-999999")] } },
  earthquake: { metadata: { generated: 1.7e12 }, features: [{ id: "q1", properties: { mag: 3.1, place: "9 km N of Here", time: 1.7e12, url: "https://earthquake.usgs.gov/q1" }, geometry: { coordinates: [-74, 41.8, 5] } }] },
  mdapi: { stations: [{ id: "far", name: "Far", lat: 25, lng: -80 }, { id: "8518962", name: "Turkey Point", lat: 42.01, lng: -73.94 }] },
  datagetter: { predictions: [{ t: past, v: "0.1", type: "L" }, { t: soon, v: "1.312", type: "H" }] },
};
const get = (broken = {}) => async (url) => { const k = Object.keys(ANSWERS).find((name) => url.includes(name)); if (broken[k]) throw new Error(broken[k]); return ANSWERS[k]; };
const airOf = async () => ({ ok: true, aqi: 31, category: "Good" });
const here = { latitude: 41.7004, longitude: -73.9209 };

test("answers for one point, with where and when each number came from", async () => {
  const { result: { cards } } = await placeNow(here, get(), airOf);
  assert.equal(cards.weather.sky, "Overcast");
  assert.equal(cards.weather.readAt, "2026-12-23T14:00:00.000Z");
  assert.deepEqual(cards.river.gauges.map((g) => g.id), ["02", "01"], "nearest first; a no-data gauge is not a reading");
  assert.equal(cards.river.gauges[0].flowCfs, 88);
  assert.equal(cards.river.gauges[0].heightFt, 2.5);
  assert.equal(cards.quakes.events[0].magnitude, 3.1);
  assert.equal(cards.tide.station.name, "Turkey Point");
  assert.deepEqual(cards.tide.next.map((t) => [t.kind, t.heightM]), [["High", 1.312]], "a tide that has passed is not next");
  for (const c of ["weather", "river", "quakes", "tide"]) assert.ok(cards[c].source, c);
});

test("a source that is down says so and leaves the rest standing", async () => {
  const { result: { cards } } = await placeNow(here, get({ "open-meteo": "HTTP 500", waterservices: "HTTP 404" }), async () => { throw new Error("timeout"); });
  assert.deepEqual(cards.weather, { ok: false, reason: "unreachable" });
  assert.deepEqual(cards.air, { ok: false, reason: "unreachable" });
  assert.deepEqual(cards.river, { ok: false, reason: "none_near" }, "USGS says 404 for no gauges, which is an answer");
  assert.equal(cards.quakes.ok, true);
});

test("an inland point has no tide", async () => {
  const { result: { cards } } = await placeNow({ latitude: 39.1, longitude: -98.5 }, get(), airOf);
  assert.deepEqual(cards.tide, { ok: false, reason: "none_near" });
});

test("no place is ever assumed, and the exact spot is not sent out", async () => {
  const urls = [];
  const spy = async (u) => { urls.push(u); return get()(u); };
  for (const [bad, field] of [[{}, "latitude"], [{ latitude: 91, longitude: 0 }, "latitude"], [{ latitude: 1 }, "longitude"], [{ latitude: "", longitude: 2 }, "latitude"], [{ ...here, radiusKm: "wide" }, "radiusKm"]]) {
    const r = await placeNow(bad, spy, airOf);
    assert.equal(r.ok, false);
    assert.equal(r.field, field);
  }
  assert.equal(urls.length, 0);
  await placeNow(here, spy, airOf);
  assert.ok(urls.length && !urls.some((u) => u.includes("41.7004")));
});

test("distance is right to a kilometre", () => {
  assert.ok(Math.abs(distanceKm(40.7128, -74.006, 34.0522, -118.2437) - 3936) < 2);
});

test("a slow source does not hold up the rest, and asking again finds it", async () => {
  let arrive;
  const river = new Promise((r) => { arrive = r; });
  const slow = async (url) => { if (url.includes("waterservices")) await river; return get()(url); };
  const first = (await placeNow(here, slow, airOf, 20)).result.cards;
  assert.deepEqual(first.river, { ok: false, reason: "still_reading" });
  assert.equal(first.weather.ok && first.tide.ok, true);
  arrive();
  assert.equal((await placeNow(here, slow, airOf, 2000)).result.cards.river.ok, true);
});

test("a source over its free limit says that, not that it is down", async () => {
  const { result: { cards } } = await placeNow(here, get({ "open-meteo": "HTTP 429" }), airOf);
  assert.deepEqual(cards.weather, { ok: false, reason: "over_limit" });
});
