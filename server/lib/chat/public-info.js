// server/lib/chat/public-info.js
//
// The approved list of free public information Kay, agents and lenses share.
// One entry per kind: what it needs, who publishes it, the terms, how long an
// answer may be reused, and how to read it. Every entry reuses a reader Concord
// already has (feed cache, budgets, SSRF guard); none takes an address from the
// caller. CONCORD_PUBLIC_INFO_OFF="news,recalls" switches kinds off.
//
// run(params, deps) -> { ok:true, query, value, source:{name,url}, publishedAt?, retrievedAt?, stale? }
//                    | { ok:false, error }

import { cachedFetchJson } from "../external-fetch.js";
import { loadUsWeather, loadAirQuality } from "../keyless-atmosphere.js";
import { geocodePlace } from "../weather-feed-sources.js";
import { getNewsRssPool } from "../news-sources.js";
import { getFdaFoodRecalls } from "../food-feed-sources.js";
import { getEonetEvents, getFemaDisasters, getGutendexBooks, getNvdCves, getUsgsQuakes, USGS_FEEDS, NVD_SEVERITIES } from "../public-data-sources.js";
import { getWikiSearch, getWikiSummary, LOOKUP_ATTRIBUTION } from "../public-lookup-sources.js";
import { callPublicMcp } from "../public-mcp.js";

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const no = (error) => ({ ok: false, error });
const text = (v, max = 120) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) : "");
const plain = (v, max) => text(String(v ?? "").replace(/<[^>]+>/g, " "), max);
const iso = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toISOString() : undefined);
const words = (q) => text(q).toLowerCase().split(" ").filter((w) => w.length > 1);
const matches = (q, hay) => { const h = String(hay).toLowerCase(); return words(q).every((w) => h.includes(w)); };
const count = (p, max = 10) => Math.max(1, Math.min(max, Math.round(Number(p.limit)) || Math.min(5, max)));
const upstream = (who, r) => no(`${who} is not answering right now (${text(r?.reason || r?.error || "unavailable", 160)})`);

const NEWS_CATEGORIES = ["top", "world", "business", "tech", "science", "health", "politics", "sports", "entertainment"];

async function news(p, d) {
  const category = text(p.category).toLowerCase() || "top";
  if (!NEWS_CATEGORIES.includes(category)) return no(`category must be one of ${NEWS_CATEGORIES.join(", ")}`);
  const pool = await (d.newsPool || getNewsRssPool)(category);
  if (!pool.items.length) return no("no headlines have been collected yet; try again in a few minutes");
  const seen = new Set();
  const items = pool.items
    .filter((i) => !p.query || matches(p.query, i.title))
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .filter((i) => !seen.has(i.dedupHash || i.url) && seen.add(i.dedupHash || i.url))
    .slice(0, count(p));
  if (!items.length) return no(`no collected ${category} headline mentions "${text(p.query)}"`);
  // Headline, link, date and outlet only: the outlets' terms do not cover more.
  return {
    ok: true, query: [category, text(p.query)].filter(Boolean).join(": "),
    value: { headlines: items.map((i) => ({ title: i.title, outlet: i.source, publishedAt: i.publishedAt, url: i.url })) },
    source: { name: [...new Set(items.map((i) => i.source))].join(", "), url: items[0].url },
    retrievedAt: iso(pool.fetchedAt), stale: !pool.anyFresh,
  };
}

async function weather(p, d) {
  const r = await (d.weather || loadUsWeather)({ city: text(p.place), zipCode: text(p.zip) || undefined });
  if (!r.ok) return r.reason === "missing_location" ? no('weather needs a US place or 5-digit zip, e.g. {"kind":"weather","place":"Austin"}') : no(text(r.error, 200) || "weather is not available there");
  return {
    ok: true, query: [r.city, r.state || r.country].filter(Boolean).join(", "),
    value: {
      place: [r.city, r.state || r.country].filter(Boolean).join(", "), units: r.units, now: r.current || null,
      forecast: (r.forecasts || []).slice(0, 6).map((f) => ({ when: f.dtTxt, temp: f.temp, unit: f.temperatureUnit, sky: f.weather, wind: [f.windSpeed, f.windDirection].filter(Boolean).join(" "), chanceOfRain: f.pop })),
      alerts: (r.alerts || []).slice(0, 5).map((a) => ({ event: a.event, severity: a.severity, headline: a.headline, expires: a.expires })),
    },
    source: { name: r.source, url: /weather\.gov/.test(r.source || "") ? "https://www.weather.gov" : "https://openweathermap.org" },
    publishedAt: r.updated || undefined,
  };
}

async function airQuality(p, d) {
  const zip = text(p.zip);
  let where = { zipCode: zip };
  let name = zip && `ZIP ${zip}`;
  if (!zip) {
    const place = text(p.place);
    if (!place) return no('air_quality needs a place or US zip, e.g. {"kind":"air_quality","place":"Lagos"}');
    const g = await (d.geocode || geocodePlace)(place);
    if (!g.ok) return upstream("The place lookup", g);
    const hit = g.data?.results?.[0];
    if (!hit) return no(`no place called "${place}" was found`);
    where = { latitude: hit.latitude, longitude: hit.longitude };
    name = [hit.name, hit.admin1, hit.country].filter(Boolean).join(", ");
  }
  const r = await (d.air || loadAirQuality)(where);
  if (!r.ok) return no(text(r.error, 200) || "air quality is not available there");
  const o = r.observations?.[0] || {};
  return {
    ok: true, query: name,
    value: { place: name, usAqi: o.us_aqi, category: o.category, pm2_5: o.pm2_5, pm10: o.pm10, ozone: o.ozone, no2: o.no2, co: o.co, units: "µg/m³ (US AQI has no unit)", localTime: o.observedAt, timeZone: o.localTimeZone, note: "Modelled for the area, not a reading from a sensor at the address." },
    source: { name: "Open-Meteo air quality (CAMS)", url: "https://open-meteo.com/en/docs/air-quality-api" },
  };
}

async function recalls(p, d) {
  const type = text(p.type).toLowerCase();
  const json = d.json || cachedFetchJson;
  const limit = count(p);
  if (type === "vehicle") {
    const make = text(p.make, 40), model = text(p.model, 60), year = Math.round(Number(p.year));
    if (!make || !model || !(year >= 1949 && year <= 2100)) return no('a vehicle recall needs make, model and year, e.g. {"kind":"recalls","type":"vehicle","make":"Honda","model":"Accord","year":2021}');
    const r = await json(`https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`, { ttlMs: 6 * HOUR });
    if (!Array.isArray(r?.results)) return no("NHTSA sent an answer Concord could not read");
    return {
      ok: true, query: `${year} ${make} ${model}`,
      value: { found: r.results.length, recalls: r.results.slice(0, limit).map((x) => ({ campaign: x.NHTSACampaignNumber, part: x.Component, problem: plain(x.Summary, 400), risk: plain(x.Consequence, 250), fix: plain(x.Remedy, 300), reported: x.ReportReceivedDate })), note: "This covers the model, not one car. Check the car's VIN at nhtsa.gov/recalls. None found can also mean the make or model was spelled differently." },
      source: { name: "NHTSA (US road safety agency)", url: "https://www.nhtsa.gov/recalls" },
    };
  }
  if (type === "food") {
    const r = await (d.food || getFdaFoodRecalls)();
    if (!r.ok) return upstream("The FDA", r);
    const all = r.data?.results || [];
    const hit = all.filter((x) => !p.query || matches(p.query, `${x.product_description} ${x.recalling_firm} ${x.reason_for_recall}`));
    return {
      ok: true, query: text(p.query) || "latest food recalls",
      value: { found: hit.length, searched: `the ${all.length} newest FDA food reports`, recalls: hit.slice(0, limit).map((x) => ({ product: plain(x.product_description, 200), reason: plain(x.reason_for_recall, 200), company: x.recalling_firm, risk: x.classification, where: plain(x.distribution_pattern, 150), lots: plain(x.code_info, 150), reported: x.report_date })), note: "Meat, poultry and egg products are recalled by the USDA and are not in this list." },
      source: { name: "US Food and Drug Administration", url: "https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts" }, publishedAt: r.data?.lastUpdated || undefined, retrievedAt: iso(r.fetchedAt), stale: r.stale,
    };
  }
  if (type === "product") {
    const q = text(p.query, 80);
    if (!q) return no('a product recall needs a query, e.g. {"kind":"recalls","type":"product","query":"space heater"}');
    const r = await json(`https://www.saferproducts.gov/RestWebServices/Recall?format=json&ProductName=${encodeURIComponent(q)}`, { ttlMs: 6 * HOUR });
    if (!Array.isArray(r)) return no("The CPSC sent an answer Concord could not read");
    // Its own filter is not relied on: only recalls that name every word are passed on.
    const hit = r.filter((x) => matches(q, `${x.Title} ${(x.Products || []).map((y) => y.Name).join(" ")}`))
      .sort((a, b) => (Date.parse(b.RecallDate) || 0) - (Date.parse(a.RecallDate) || 0));
    return {
      ok: true, query: q,
      value: { found: hit.length, recalls: hit.slice(0, limit).map((x) => ({ title: plain(x.Title, 200), hazard: plain(x.Hazards?.[0]?.Name, 250), fix: plain(x.Remedies?.[0]?.Name, 250), date: x.RecallDate, url: x.URL })), note: "None found does not prove a product is safe." },
      source: { name: "US Consumer Product Safety Commission", url: "https://www.cpsc.gov/Recalls" },
    };
  }
  return no("recalls needs type: vehicle, food or product");
}

const INDICATORS = {
  population: ["SP.POP.TOTL", "people"], gdp: ["NY.GDP.MKTP.CD", "current US$"], gdp_per_person: ["NY.GDP.PCAP.CD", "current US$"],
  gdp_growth: ["NY.GDP.MKTP.KD.ZG", "% a year"], inflation: ["FP.CPI.TOTL.ZG", "% a year"], unemployment: ["SL.UEM.TOTL.ZS", "% of labour force"],
  life_expectancy: ["SP.DYN.LE00.IN", "years"], internet_users: ["IT.NET.USER.ZS", "% of people"],
};

async function economy(p, d) {
  const topic = text(p.topic).toLowerCase().replace(/[\s-]+/g, "_");
  const country = text(p.country).toUpperCase();
  if (!Object.hasOwn(INDICATORS, topic)) return no(`topic must be one of ${Object.keys(INDICATORS).join(", ")}`);
  if (!/^[A-Z]{2,3}$/.test(country)) return no("country must be a 2 or 3 letter code, e.g. US, NG or WLD for the world");
  const [id, unit] = INDICATORS[topic];
  const r = await (d.json || cachedFetchJson)(`https://api.worldbank.org/v2/country/${country}/indicator/${id}?format=json&per_page=70`, { ttlMs: DAY });
  const rows = (Array.isArray(r?.[1]) ? r[1] : []).filter((x) => x.value != null).sort((a, b) => Number(b.date) - Number(a.date)).slice(0, 5);
  if (!rows.length) return no(`the World Bank has no ${topic.replace(/_/g, " ")} figures for ${country}`);
  return {
    ok: true, query: `${topic} ${country}`,
    value: { country: rows[0].country?.value || country, measure: rows[0].indicator?.value || topic, unit, years: rows.map((x) => ({ year: Number(x.date), value: x.value })), note: "Yearly figures; the newest year is not this month." },
    source: { name: "World Bank Open Data", url: `https://data.worldbank.org/indicator/${id}?locations=${country}` }, publishedAt: r[0]?.lastupdated || undefined,
  };
}

async function earthquakes(p, d) {
  const feed = text(p.feed) || "significant_week";
  if (!USGS_FEEDS.includes(feed)) return no(`feed must be one of ${USGS_FEEDS.join(", ")}`);
  const r = await (d.quakes || getUsgsQuakes)({ feed });
  if (!r.ok) return upstream("USGS", r);
  const hit = (r.data?.features || []).map((f) => ({ magnitude: f.properties?.mag, place: f.properties?.place, time: iso(f.properties?.time), depthKm: f.geometry?.coordinates?.[2], tsunamiInfo: !!f.properties?.tsunami, url: f.properties?.url }))
    .filter((q) => !p.place || matches(p.place, q.place));
  return {
    ok: true, query: [feed, text(p.place)].filter(Boolean).join(": "),
    value: { found: hit.length, earthquakes: hit.slice(0, count(p)), note: "Not an early warning. In danger, follow local officials." },
    source: { name: "US Geological Survey", url: "https://earthquake.usgs.gov" }, publishedAt: iso(r.data?.metadata?.generated), retrievedAt: iso(r.fetchedAt), stale: r.stale,
  };
}

async function disasters(p, d) {
  const state = text(p.state).toUpperCase();
  if (state) {
    const r = await (d.fema || getFemaDisasters)({ state });
    if (!r.ok) return r.reason === "invalid_request" ? no("FEMA declarations are not available here for that state; leave state out for events worldwide") : upstream("FEMA", r);
    const list = r.data?.DisasterDeclarationsSummaries || [];
    return {
      ok: true, query: state,
      value: { declarations: list.slice(0, count(p)).map((x) => ({ title: x.declarationTitle, type: x.incidentType, area: x.designatedArea, declared: x.declarationDate, number: x.disasterNumber })) },
      source: { name: "FEMA (OpenFEMA)", url: "https://www.fema.gov/disaster/declarations" }, retrievedAt: iso(r.fetchedAt), stale: r.stale,
    };
  }
  const r = await (d.eonet || getEonetEvents)({ status: "open" });
  if (!r.ok) return upstream("NASA EONET", r);
  return {
    ok: true, query: "open natural events",
    value: { events: (r.data?.events || []).slice(0, count(p)).map((e) => ({ title: e.title, type: e.categories?.[0]?.title, since: e.geometry?.[0]?.date, url: e.sources?.[0]?.url })), note: "Not an early warning. In danger, follow local officials." },
    source: { name: "NASA EONET", url: "https://eonet.gsfc.nasa.gov" }, retrievedAt: iso(r.fetchedAt), stale: r.stale,
  };
}

async function encyclopedia(p, d) {
  const q = text(p.query);
  if (!q) return no("encyclopedia needs a query");
  const s = await (d.wikiSearch || getWikiSearch)("en", q);
  if (!s.ok) return upstream("Wikipedia", s);
  const hits = s.data?.query?.search || [];
  if (!hits.length) return no(`Wikipedia has nothing for "${q}"`);
  const r = await (d.wikiSummary || getWikiSummary)("en", hits[0].title);
  if (!r.ok) return upstream("Wikipedia", r);
  return {
    ok: true, query: q,
    value: { title: r.data.title, summary: text(r.data.extract, 1500), alsoSee: hits.slice(1, 5).map((h) => h.title) },
    source: { name: "Wikipedia", url: r.data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(hits[0].title.replace(/ /g, "_"))}` },
    publishedAt: r.data.timestamp, retrievedAt: iso(r.fetchedAt), stale: r.stale,
  };
}

async function books(p, d) {
  const q = text(p.query);
  if (!q) return no("books needs a title, author or subject as query");
  const r = await (d.books || getGutendexBooks)({ q });
  if (!r.ok) return upstream("Project Gutenberg's catalogue", r);
  return {
    ok: true, query: q,
    value: { found: r.data?.count ?? 0, books: (r.data?.results || []).slice(0, count(p)).map((b) => ({ title: b.title, authors: (b.authors || []).map((a) => a.name), languages: b.languages, url: `https://www.gutenberg.org/ebooks/${b.id}` })) },
    source: { name: "Project Gutenberg (via Gutendex)", url: "https://www.gutenberg.org" }, retrievedAt: iso(r.fetchedAt), stale: r.stale,
  };
}

async function securityAlerts(p, d) {
  const keyword = text(p.query), severity = text(p.severity).toUpperCase();
  if (!keyword && !NVD_SEVERITIES.includes(severity)) return no(`security_alerts needs a product as query, or severity: ${NVD_SEVERITIES.join(", ")}`);
  const r = await (d.nvd || getNvdCves)(keyword ? { keyword } : { severity });
  if (!r.ok) return upstream("NIST's vulnerability database", r);
  return {
    ok: true, query: keyword || severity,
    value: {
      found: r.data?.totalResults ?? 0,
      alerts: (r.data?.vulnerabilities || []).slice(0, count(p)).map(({ cve = {} }) => {
        const m = cve.metrics?.cvssMetricV31?.[0] || cve.metrics?.cvssMetricV40?.[0] || cve.metrics?.cvssMetricV30?.[0];
        return { id: cve.id, published: cve.published, score: m?.cvssData?.baseScore ?? null, severity: m?.cvssData?.baseSeverity || null, summary: text(cve.descriptions?.find((x) => x.lang === "en")?.value, 350), url: `https://nvd.nist.gov/vuln/detail/${cve.id}` };
      }),
      note: "The first matches in the database, not a full scan and not sorted by date.",
    },
    source: { name: "NIST National Vulnerability Database", url: "https://nvd.nist.gov" }, retrievedAt: iso(r.fetchedAt), stale: r.stale,
  };
}

async function openData(p, d) {
  const call = d.mcp || callPublicMcp;
  const id = text(p.dataset, 80);
  if (id && !/^[\w-]+$/.test(id)) return no("dataset must be an id from an earlier open_data search");
  const q = text(p.query);
  if (!id && !q) return no("open_data needs a query (French words find more), or a dataset id from an earlier search");
  const r = id ? await call("datagouv", "get_dataset_info", { dataset_id: id }) : await call("datagouv", "search_datasets", { query: q, page_size: count(p) });
  if (!r.ok) return upstream("data.gouv.fr", r);
  return { ok: true, query: id || q, value: { text: r.text.slice(0, 4000) }, source: { name: "data.gouv.fr", url: "https://www.data.gouv.fr" } };
}

export const PUBLIC_INFO = Object.freeze({
  news: { label: "News headlines", params: `category: ${NEWS_CATEGORIES.join("|")}; optional query, limit`, license: "Headlines and links belong to each outlet. Name the outlet and link to it.", ttlMs: 5 * MIN, run: news },
  weather: { label: "US weather and alerts", params: "place (US city) or zip", license: "National Weather Service: US public domain. Credit the source named.", ttlMs: 10 * MIN, run: weather },
  air_quality: { label: "Air quality worldwide", params: "place or US zip", license: "Open-Meteo, CC BY 4.0, with Copernicus Atmosphere Monitoring Service data. Credit both.", ttlMs: 10 * MIN, run: airQuality },
  recalls: { label: "US recalls: cars, food, products", params: "type: vehicle (make, model, year) | food (optional query) | product (query)", license: "US government data, free to reuse. Credit the agency.", ttlMs: HOUR, run: recalls },
  economy: { label: "Country figures", params: `country: 2 or 3 letter code; topic: ${Object.keys(INDICATORS).join("|")}`, license: "World Bank Open Data, CC BY 4.0. Credit the World Bank.", ttlMs: DAY, run: economy },
  earthquakes: { label: "Earthquakes", params: `feed: ${USGS_FEEDS.join("|")}; optional place`, license: "USGS: US public domain. Credit USGS.", ttlMs: 5 * MIN, run: earthquakes },
  disasters: { label: "Disasters and natural events", params: "optional state (US 2 letter code) for FEMA declarations; without it, open events worldwide", license: "NASA and OpenFEMA data, free to reuse with credit. FEMA does not endorse this use.", ttlMs: 15 * MIN, run: disasters },
  encyclopedia: { label: "Wikipedia", params: "query", license: LOOKUP_ATTRIBUTION.wikipedia.text, ttlMs: DAY, run: encyclopedia },
  books: { label: "Free books", params: "query: title, author or subject", license: "Books listed by Project Gutenberg; most are public domain in the US. Check your own country's rules.", ttlMs: DAY, run: books },
  security_alerts: { label: "Software security alerts", params: `query: product; or severity: ${NVD_SEVERITIES.join("|")}`, license: "This uses data from the NVD API but is not endorsed or certified by the NVD.", ttlMs: HOUR, run: securityAlerts },
  open_data: { label: "French government open data", params: "query, or dataset (an id from an earlier search)", license: "Each dataset names its own licence; check it before reuse.", ttlMs: HOUR, run: openData },
});

export function publicInfoOff() {
  return new Set(String(process.env.CONCORD_PUBLIC_INFO_OFF || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** The kinds switched on, for pickers and for Kay's instructions. */
export function publicInfoCatalogue() {
  const off = publicInfoOff();
  return Object.entries(PUBLIC_INFO).filter(([kind]) => !off.has(kind)).map(([kind, k]) => ({ kind, label: k.label, params: k.params, license: k.license }));
}
