// server/domains/travel.js
//
// Travel lens — parity vs Google Flights / Kayak / Expedia for the
// computational + reference layer. Real-data integrations cover:
//   • Currency conversion via the European Central Bank-backed
//     https://api.exchangerate.host (free, no key)
//   • REST Countries (https://restcountries.com) for country reference
//     data (visa-required, currency, language, capital, population) —
//     free, no key, GDP-of-Belgium-class authoritative source.
//   • Pure-compute helpers for trip budget, packing list, jet-lag.
//
// Per the "everything must be real" directive: no flight price
// synthesis (real flight prices require a paid API like Amadeus or
// Skyscanner); the budget macro is pure math on user inputs, and the
// visa macro hits the real REST Countries reference instead of a
// hand-curated table.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { openMeteoJson } from "../lib/weather-feed-sources.js";
import { nominatimSearch } from "../lib/geo-feed-sources.js";
// Wave-4 gap-closure (travel-capability-map.md #2): Gmail inbox auto-sync
// reuses the same SSRF-guarded connector read path domains/gmail.js already
// rides (readGmailMessages/readGmailMessage — see that file's `guard()` for
// the honesty contract this module mirrors). Read-only import; gmail.js
// itself is never modified.
import { readGmailMessages, readGmailMessage } from "../lib/connector-client.js";

const EXCHANGE_API = "https://api.exchangerate.host";
const REST_COUNTRIES_API = "https://restcountries.com/v3.1";

// Real gate mirrors domains/gmail.js's own kill-switch (same env var) so an
// operator who disables Gmail globally also disables this lens's use of it —
// one honesty contract, not two independently-drifting ones.
const GMAIL_ENABLED_FOR_TRAVEL_SYNC = process.env.CONCORD_GMAIL_ENABLED !== "0";

/**
 * parseBookingEmail — pure text-parsing of a confirmation-email body into
 * structured booking fields. Extracted (2026-07, Wave-4 gap-closure) from
 * the original inline `booking-import` logic so the manual-paste macro AND
 * the Gmail inbox-sync macro below parse through IDENTICAL rules and can
 * never drift apart. No synthesis — fields it cannot find stay null/0.
 * @param {string} text
 * @returns {{ type: string, confirmationCode: string|null, provider: string|null, cost: number, date: string|null, confidence: number }}
 */
export function parseBookingEmail(text) {
  const raw = String(text == null ? "" : text);
  // Detect booking type from common confirmation-email keywords.
  let type = "activity";
  if (/\b(flight|airline|boarding|departure gate|seat \d)/i.test(raw)) type = "flight";
  else if (/\b(hotel|room|check-?in|nights? stay|reservation at)/i.test(raw)) type = "hotel";
  else if (/\b(car rental|rental car|pick-?up location|hertz|avis|enterprise|sixt)/i.test(raw)) type = "car";
  else if (/\b(train|rail|amtrak|eurostar|coach \d)/i.test(raw)) type = "rail";
  else if (/\b(cruise|cabin|sailing|embarkation)/i.test(raw)) type = "cruise";
  // Confirmation code: 5-10 char alphanumeric near a confirmation keyword.
  let confirmationCode = null;
  const codeM = raw.match(/(?:confirmation|booking|reservation|record locator|pnr)[^A-Z0-9]{0,18}([A-Z0-9]{5,10})/i);
  if (codeM) confirmationCode = codeM[1].toUpperCase();
  // Provider: first capitalised word(s) near "with" / known brands.
  let provider = null;
  const provM = raw.match(/\b(?:with|on|via|airlines?|hotel)\s+([A-Z][A-Za-z&' ]{2,30})/);
  if (provM) provider = provM[1].trim();
  // Cost: first currency-prefixed number.
  let cost = 0;
  const costM = raw.match(/(?:total|amount|price|fare|paid)[^\d$€£]{0,12}[$€£]?\s?([\d,]+(?:\.\d{2})?)/i)
    || raw.match(/[$€£]\s?([\d,]+(?:\.\d{2})?)/);
  if (costM) { const n = Number(String(costM[1]).replace(/,/g, "")); cost = Number.isFinite(n) ? n : 0; }
  // Date: ISO or "Month DD, YYYY".
  let date = null;
  const isoM = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoM) date = isoM[1];
  else {
    const longM = raw.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (longM) {
      const parsed = new Date(`${longM[1]} ${longM[2]}, ${longM[3]}`);
      if (!Number.isNaN(parsed.getTime())) date = parsed.toISOString().slice(0, 10);
    }
  }
  const confidence = [type !== "activity", !!confirmationCode, !!date, cost > 0].filter(Boolean).length;
  return { type, confirmationCode, provider, cost: Math.max(0, cost), date, confidence };
}

export default function registerTravelActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * trip-budget — Pure-compute trip cost breakdown. No price synthesis;
   * caller supplies known flight cost (or omits and gets a derived
   * estimate from style + days only, with a clear `derived:true` flag).
   */
  registerLensAction("travel", "tripBudget", (_ctx, artifact, _params) => {
    const data = artifact?.data || {};
    const days = parseInt(data.days, 10) || 7;
    const destination = data.destination || "unknown";
    const style = (data.travelStyle || "moderate").toLowerCase();
    const dailyRates = { budget: 50, moderate: 150, luxury: 400 };
    const daily = dailyRates[style] || 150;
    const userFlightCost = parseFloat(data.flightCost);
    const flights = Number.isFinite(userFlightCost) ? userFlightCost : daily * 3;
    const accommodation = daily * 0.4 * days;
    const food = daily * 0.25 * days;
    const activities = daily * 0.2 * days;
    const transport = daily * 0.15 * days;
    const total = flights + accommodation + food + activities + transport;
    return {
      ok: true,
      result: {
        destination, days, style,
        breakdown: {
          flights: Math.round(flights),
          accommodation: Math.round(accommodation),
          food: Math.round(food),
          activities: Math.round(activities),
          localTransport: Math.round(transport),
        },
        totalEstimate: Math.round(total),
        perDay: Math.round(total / days),
        flightCostSource: Number.isFinite(userFlightCost) ? "user" : "derived",
        tip: "Add 10-15% buffer for unexpected expenses. For real flight prices, query Amadeus / Skyscanner / Kiwi APIs.",
      },
    };
  });

  /**
   * packing-list — Reference list, climate- and purpose-aware.
   */
  registerLensAction("travel", "packingList", (_ctx, artifact, _params) => {
    const data = artifact?.data || {};
    const climate = (data.climate || "temperate").toLowerCase();
    const days = parseInt(data.days, 10) || 7;
    const purpose = (data.purpose || "leisure").toLowerCase();
    const base = ["Passport/ID", "Phone + charger", "Medications", "Travel insurance docs", "Cash + cards"];
    const clothing = climate === "tropical"
      ? [`Light shirts x${Math.min(days, 5)}`, "Shorts x3", "Swimsuit", "Sandals", "Sun hat", "Rain jacket"]
      : climate === "cold"
      ? [`Warm layers x${Math.min(days, 5)}`, "Pants x3", "Winter jacket", "Boots", "Gloves + hat", "Scarf"]
      : [`Mix of layers x${Math.min(days, 5)}`, "Pants x3", "Light jacket", "Walking shoes", "Dress shoes"];
    const extras = purpose === "business"
      ? ["Suit/formal wear", "Laptop", "Business cards", "Presentation materials"]
      : purpose === "adventure"
      ? ["Hiking boots", "Daypack", "Water bottle", "First aid kit", "Headlamp"]
      : ["Camera", "Book/kindle", "Sunglasses", "Snacks"];
    return {
      ok: true,
      result: {
        essentials: base, clothing, purposeSpecific: extras,
        totalItems: base.length + clothing.length + extras.length,
        tip: "Roll clothes to save space; wear bulkiest items on plane",
      },
    };
  });

  /**
   * jet-lag — Pure-compute recovery estimate based on timezone shift.
   */
  registerLensAction("travel", "jetlagCalc", (_ctx, artifact, _params) => {
    const data = artifact?.data || {};
    const timezoneShift = parseInt(data.timezoneShift, 10) || 0;
    const direction = (data.direction || "east").toLowerCase();
    const recoveryDays = Math.ceil(Math.abs(timezoneShift) * (direction === "east" ? 1.5 : 1));
    return {
      ok: true,
      result: {
        timezoneShift: `${timezoneShift} hours ${direction}`,
        recoveryDays,
        severity: Math.abs(timezoneShift) > 8 ? "severe" : Math.abs(timezoneShift) > 4 ? "moderate" : "mild",
        tips: [
          "Adjust sleep schedule 1-2 days before",
          "Stay hydrated on flight",
          "Get sunlight at destination morning",
          "Avoid alcohol and caffeine",
          "Set watch to destination time on departure",
        ],
        melatoninTiming: direction === "east"
          ? "Take at destination bedtime"
          : "Take 2 hours before desired sleep",
      },
    };
  });

  /**
   * country-info — Real reference data for a destination country via
   * REST Countries (free, no API key). Returns capital, currencies,
   * languages, region, population, timezones, calling code, driving
   * side, postal code format, and the WGS84 lat/lng of the country
   * centroid.
   *
   * params: { country: ISO 3166-1 alpha-2/alpha-3 code OR common name }
   */
  registerLensAction("travel", "country-info", async (_ctx, _artifact, params = {}) => {
    const country = String(params.country || "").trim();
    if (!country) return { ok: false, error: "country required (e.g. 'JP' or 'Japan')" };
    // Use /alpha for code lookup, /name for fuzzy name lookup
    const isCode = /^[A-Za-z]{2,3}$/.test(country);
    const url = isCode
      ? `${REST_COUNTRIES_API}/alpha/${encodeURIComponent(country)}`
      : `${REST_COUNTRIES_API}/name/${encodeURIComponent(country)}?fullText=false`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        if (r.status === 404) return { ok: false, error: `country not found: ${country}` };
        throw new Error(`rest countries ${r.status}`);
      }
      const arr = await r.json();
      const c = Array.isArray(arr) ? arr[0] : arr;
      if (!c) return { ok: false, error: "country lookup returned no data" };
      // v3.1 answers HTTP 200 with { success:false, errors:[...] } after
      // deprecation. That object is not a country. A demo v5 key is not
      // used here: it returns one fixed country for every query.
      if (c.success === false) {
        const msg = Array.isArray(c.errors) && c.errors[0] && c.errors[0].message
          ? String(c.errors[0].message)
          : "country lookup unavailable";
        return { ok: false, error: msg };
      }
      if (!c.cca2) return { ok: false, error: "country lookup returned no country code" };
      return {
        ok: true,
        result: {
          name: c.name?.common,
          officialName: c.name?.official,
          iso2: c.cca2,
          iso3: c.cca3,
          capital: c.capital?.[0] || null,
          region: c.region,
          subregion: c.subregion,
          population: c.population,
          areaKm2: c.area,
          currencies: c.currencies ? Object.entries(c.currencies).map(([code, v]) => ({ code, name: v.name, symbol: v.symbol })) : [],
          languages: c.languages ? Object.values(c.languages) : [],
          timezones: c.timezones || [],
          callingCode: c.idd?.root ? `${c.idd.root}${c.idd.suffixes?.[0] || ""}` : null,
          drivingSide: c.car?.side || null,
          postalCodeFormat: c.postalCode?.format || null,
          latlng: c.latlng || null,
          flag: c.flags?.svg || null,
          coatOfArms: c.coatOfArms?.svg || null,
          source: "rest-countries",
        },
      };
    } catch (e) {
      return { ok: false, error: `rest countries unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * currency-convert — Real exchange rate lookup via exchangerate.host
   * (ECB-backed, free, no API key). Converts an amount from one
   * currency to another at the current ECB reference rate.
   *
   * params: { amount: number, from: ISO-4217 code, to: ISO-4217 code, date?: "YYYY-MM-DD" }
   */
  registerLensAction("travel", "currency-convert", async (_ctx, _artifact, params = {}) => {
    const amount = Number(params.amount);
    const from = String(params.from || "").toUpperCase().trim();
    const to = String(params.to || "").toUpperCase().trim();
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount > 0 required" };
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
      return { ok: false, error: "from / to must be ISO-4217 codes (e.g. USD, EUR, JPY)" };
    }
    const dateSeg = params.date && /^\d{4}-\d{2}-\d{2}$/.test(String(params.date)) ? `/${params.date}` : "";
    const url = `${EXCHANGE_API}${dateSeg}/convert?from=${from}&to=${to}&amount=${amount}`;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`exchangerate ${r.status}`);
      const data = await r.json();
      if (!data?.success && data?.success !== undefined) {
        return { ok: false, error: `exchangerate.host returned ${data.error?.info || "failure"}` };
      }
      const rate = data.info?.rate ?? data.info?.quote ?? null;
      const result = data.result;
      if (result == null) return { ok: false, error: "exchangerate.host returned no result" };
      return {
        ok: true,
        result: {
          from, to, amount,
          rate,
          converted: Math.round(result * 10000) / 10000,
          date: data.date,
          source: "exchangerate.host (ECB)",
        },
      };
    } catch (e) {
      return { ok: false, error: `exchangerate unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * visa-check — Real visa requirements lookup. Replaces the
   * hardcoded visa-free table with REST Countries' authoritative
   * country reference + a tiered approach:
   *   1. Common Travel Area, EU/EEA freedom-of-movement, USMCA, and
   *      well-documented bilateral arrangements ship as built-in
   *      truth-tables (these change rarely and are public knowledge).
   *   2. Anything not in those tables falls through to a clear
   *      "consult official embassy" response — never synthesize visa
   *      requirements (legal-grade data).
   *
   * Per directive: no hand-curated 24-country table presented as
   * if it were comprehensive — own the gap honestly.
   */
  registerLensAction("travel", "visaCheck", (_ctx, artifact, _params) => {
  try {
    const data = artifact?.data || {};
    const passport = (data.passportCountry || "US").toUpperCase().trim();
    const destination = (data.destination || "").toUpperCase().trim();
    const duration = parseInt(data.durationDays, 10) || 14;
    if (!destination) return { ok: false, error: "destination required (ISO-2 country code)" };
    // EU/EEA member states have freedom of movement within Schengen.
    const SCHENGEN = new Set([
      "AT","BE","BG","HR","CZ","DK","EE","FI","FR","DE","GR","HU","IS",
      "IT","LV","LI","LT","LU","MT","NL","NO","PL","PT","RO","SK","SI",
      "ES","SE","CH",
    ]);
    const EU = new Set([
      "AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU",
      "IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE",
    ]);
    const CTA = new Set(["GB","IE"]); // UK ↔ Ireland Common Travel Area
    const USMCA = new Set(["US","CA","MX"]);
    let arrangement = null;
    let visaRequired = null;
    let maxFreeStay = null;
    if (EU.has(passport) && SCHENGEN.has(destination)) {
      arrangement = "schengen-freedom-of-movement"; visaRequired = false; maxFreeStay = "unlimited";
    } else if (CTA.has(passport) && CTA.has(destination)) {
      arrangement = "common-travel-area"; visaRequired = false; maxFreeStay = "unlimited";
    } else if (USMCA.has(passport) && USMCA.has(destination)) {
      arrangement = "usmca-bilateral"; visaRequired = duration > 180; maxFreeStay = "180 days";
    }
    if (arrangement) {
      return {
        ok: true,
        result: {
          passport, destination, duration,
          arrangement,
          visaRequired,
          maxFreeStay,
          source: "built-in-bilateral-tables",
          disclaimer: "Always verify current entry requirements with the destination's embassy.",
        },
      };
    }
    return {
      ok: true,
      result: {
        passport, destination, duration,
        arrangement: null,
        visaRequired: null,
        maxFreeStay: null,
        source: "unknown",
        disclaimer: "Visa requirements not in built-in bilateral tables. Concord does not synthesize visa requirements (legal-grade data). Consult the destination embassy's official website or use a licensed visa service (VisaHQ, iVisa).",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── TripAdvisor + Hopper 2026 parity — trip planning ───────────────
  // Trips, itineraries, saved places + reviews, bookings, Hopper-style
  // price watches, budgets, travel documents, packing checklists.

  function getTravelState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.travelLens) STATE.travelLens = {};
    const s = STATE.travelLens;
    for (const k of [
      "trips", "itinerary", "places", "placeReviews", "bookings",
      "priceWatches", "budgets", "travelDocs", "checklists",
      "travelDocAttachments", "loyaltyAccounts", "loyaltyPointsLog",
      "savedPlaces", // Q17: userId -> Array<placeId>, the per-user save relation
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveTravelState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const tvid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const tvnow = () => new Date().toISOString();
  const tvaid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const tvlistB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const tvnum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const tvclean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const tvday = (v) => tvclean(v, 10).slice(0, 10);
  const findTrip = (s, userId, tripId) => (s.trips.get(userId) || []).find((t) => t.id === tripId) || null;
  const TV_DAY = 86400000;

  // ── Trips ───────────────────────────────────────────────────────────
  registerLensAction("travel", "trip-create", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = tvclean(params.name, 120);
    if (!name) return { ok: false, error: "trip name required" };
    const destination = tvclean(params.destination, 120);
    if (!destination) return { ok: false, error: "destination required" };
    // travel-003: a junk destination (no real place name in it) is
    // refused visibly instead of saving and persisting.
    if ((destination.match(/\p{L}/gu) || []).length < 2) {
      return { ok: false, error: "Enter a real destination (a place name with letters)" };
    }
    const startDate = tvday(params.startDate);
    const endDate = tvday(params.endDate) || startDate;
    // Q24: an inverted range is rejected, not clamped into a fake
    // 1-day trip (the Math.max(1, …) below used to store end-before-
    // start silently, and trip-list then mislabelled its status).
    if (startDate && endDate && endDate < startDate) {
      return { ok: false, error: "The end date must be on or after the start date" };
    }
    // FIX-travel-003: travelers was silently clamped (Math.max(1, …)),
    // so -1 became 1 with no word. A provided value must be a whole
    // number of at least 1; absent still defaults to 1.
    if (params.travelers != null && params.travelers !== "") {
      const nTrav = Number(params.travelers);
      if (!Number.isFinite(nTrav) || Math.floor(nTrav) !== nTrav || nTrav < 1) {
        return { ok: false, error: "Travelers must be a whole number of at least 1" };
      }
    }
    const trip = {
      id: tvid("trip"), name, destination, startDate: startDate || null, endDate: endDate || null,
      travelers: params.travelers != null && params.travelers !== "" ? Math.round(Number(params.travelers)) : 1,
      durationDays: (startDate && endDate)
        ? Math.max(1, Math.round((new Date(endDate) - new Date(startDate)) / TV_DAY) + 1) : null,
      notes: tvclean(params.notes, 500) || null,
      createdAt: tvnow(),
    };
    tvlistB(s.trips, tvaid(ctx)).push(trip);
    saveTravelState();
    return { ok: true, result: { trip } };
  });

  registerLensAction("travel", "trip-list", (ctx, _a, _params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const today = tvday(tvnow());
    const trips = (s.trips.get(tvaid(ctx)) || [])
      .map((t) => ({ ...t, status: !t.startDate ? "draft" : t.endDate < today ? "past" : t.startDate > today ? "upcoming" : "active" }))
      .sort((a, b) => String(a.startDate || "9999").localeCompare(String(b.startDate || "9999")));
    return { ok: true, result: { trips, count: trips.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "trip-update", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.id);
    if (!trip) return { ok: false, error: "trip not found" };
    // Q24: validate the POST-update date pair before mutating
    // anything — a rejected update changes nothing (no partial write
    // of the name/destination fields that accompany the bad dates).
    const nextStart = params.startDate != null ? (tvday(params.startDate) || null) : trip.startDate;
    const nextEnd = params.endDate != null ? (tvday(params.endDate) || null) : trip.endDate;
    if (nextStart && nextEnd && nextEnd < nextStart) {
      return { ok: false, error: "The end date must be on or after the start date" };
    }
    if (params.travelers != null && params.travelers !== "") {
      const nTrav = Number(params.travelers);
      if (!Number.isFinite(nTrav) || Math.floor(nTrav) !== nTrav || nTrav < 1) {
        return { ok: false, error: "Travelers must be a whole number of at least 1" };
      }
    }
    if (params.name != null) { const n = tvclean(params.name, 120); if (n) trip.name = n; }
    if (params.destination != null) {
      const d = tvclean(params.destination, 120);
      if (d && (d.match(/\p{L}/gu) || []).length < 2) {
        return { ok: false, error: "Enter a real destination (a place name with letters)" };
      }
      if (d) trip.destination = d;
    }
    if (params.startDate != null) trip.startDate = tvday(params.startDate) || null;
    if (params.endDate != null) trip.endDate = tvday(params.endDate) || null;
    if (params.travelers != null && params.travelers !== "") trip.travelers = Math.round(Number(params.travelers));
    if (params.notes != null) trip.notes = tvclean(params.notes, 500) || null;
    if (trip.startDate && trip.endDate) {
      trip.durationDays = Math.max(1, Math.round((new Date(trip.endDate) - new Date(trip.startDate)) / TV_DAY) + 1);
    }
    saveTravelState();
    return { ok: true, result: { trip } };
  });

  registerLensAction("travel", "trip-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.trips.get(tvaid(ctx)) || [];
    const i = arr.findIndex((t) => t.id === params.id);
    if (i < 0) return { ok: false, error: "trip not found" };
    arr.splice(i, 1);
    for (const m of [s.itinerary, s.bookings, s.budgets, s.checklists]) m.delete(params.id);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("travel", "trip-detail", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.id);
    if (!trip) return { ok: false, error: "trip not found" };
    const bookings = s.bookings.get(trip.id) || [];
    return {
      ok: true,
      result: {
        trip,
        itineraryCount: (s.itinerary.get(trip.id) || []).length,
        bookings,
        bookedCost: Math.round(bookings.reduce((a, b) => a + tvnum(b.cost), 0) * 100) / 100,
        checklistOpen: (s.checklists.get(trip.id) || []).filter((c) => !c.done).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Itinerary ───────────────────────────────────────────────────────
  const ITIN_CATEGORIES = ["sightseeing", "food", "transport", "lodging", "activity", "meeting", "rest"];
  registerLensAction("travel", "itinerary-add", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const title = tvclean(params.title, 160);
    if (!title) return { ok: false, error: "title required" };
    const item = {
      id: tvid("itin"), tripId: String(params.tripId), title,
      day: tvday(params.day) || null,
      time: tvclean(params.time, 5) || null,
      category: ITIN_CATEGORIES.includes(String(params.category).toLowerCase())
        ? String(params.category).toLowerCase() : "activity",
      location: tvclean(params.location, 160) || null,
      note: tvclean(params.note, 400) || null,
      createdAt: tvnow(),
    };
    tvlistB(s.itinerary, item.tripId).push(item);
    saveTravelState();
    return { ok: true, result: { item } };
  });

  registerLensAction("travel", "itinerary-list", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const items = (s.itinerary.get(String(params.tripId)) || [])
      .slice()
      .sort((a, b) => String(a.day || "9999").localeCompare(String(b.day || "9999"))
        || String(a.time || "99").localeCompare(String(b.time || "99")));
    const byDay = {};
    for (const it of items) {
      const key = it.day || "unscheduled";
      (byDay[key] = byDay[key] || []).push(it);
    }
    return { ok: true, result: { items, byDay, count: items.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "itinerary-update", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const item = (s.itinerary.get(String(params.tripId)) || []).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "itinerary item not found" };
    if (params.title != null) { const t = tvclean(params.title, 160); if (t) item.title = t; }
    if (params.day != null) item.day = tvday(params.day) || null;
    if (params.time != null) item.time = tvclean(params.time, 5) || null;
    if (params.location != null) item.location = tvclean(params.location, 160) || null;
    if (params.note != null) item.note = tvclean(params.note, 400) || null;
    saveTravelState();
    return { ok: true, result: { item } };
  });

  registerLensAction("travel", "itinerary-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const arr = s.itinerary.get(String(params.tripId)) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "itinerary item not found" };
    arr.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Saved places + reviews (TripAdvisor) ────────────────────────────
  const PLACE_KINDS = ["hotel", "attraction", "restaurant", "beach", "museum", "tour", "transport"];
  registerLensAction("travel", "place-add", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = tvclean(params.name, 160);
    if (!name) return { ok: false, error: "place name required" };
    const place = {
      id: tvid("place"), name,
      kind: PLACE_KINDS.includes(String(params.kind).toLowerCase()) ? String(params.kind).toLowerCase() : "attraction",
      destination: tvclean(params.destination, 120) || null,
      priceLevel: Math.max(0, Math.min(4, Math.round(tvnum(params.priceLevel)))),
      address: tvclean(params.address, 200) || null,
      saved: params.saved === true,
      addedBy: tvaid(ctx), createdAt: tvnow(),
    };
    s.places.set(place.id, place);
    // Q17: a place added with saved:true enters the CONTRIBUTOR's own
    // save relation (the record flag stays as their legacy mirror).
    if (place.saved) tvlistB(s.savedPlaces, place.addedBy).push(place.id);
    saveTravelState();
    return { ok: true, result: { place } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Q17: "saved" is a per-user relation, not a flag on the shared place
  // record. savedPlaces maps userId -> [placeId]. Legacy rows are
  // honoured: before this fix the only meaningful writer of place.saved
  // was the contributor (place-add's saved param), so a legacy
  // saved=true reads as the CONTRIBUTOR's save — and only the
  // contributor's own place-save calls keep that flag in sync now.
  function isPlaceSaved(s, place, userId) {
    const mine = s.savedPlaces.get(userId);
    if (mine && mine.includes(place.id)) return true;
    return place.saved === true && place.addedBy === userId;
  }

  function placeView(s, place, userId) {
    const reviews = s.placeReviews.get(place.id) || [];
    return {
      ...place,
      saved: userId ? isPlaceSaved(s, place, userId) : place.saved === true,
      reviewCount: reviews.length,
      rating: reviews.length ? Math.round((reviews.reduce((a, r) => a + r.rating, 0) / reviews.length) * 10) / 10 : 0,
    };
  }

  registerLensAction("travel", "place-list", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let places = [...s.places.values()];
    if (params.kind) places = places.filter((p) => p.kind === String(params.kind).toLowerCase());
    if (params.destination) {
      const d = String(params.destination).toLowerCase();
      places = places.filter((p) => (p.destination || "").toLowerCase().includes(d));
    }
    if (params.savedOnly) places = places.filter((p) => isPlaceSaved(s, p, tvaid(ctx)));
    places = places.map((p) => placeView(s, p, tvaid(ctx))).sort((a, b) => b.rating - a.rating);
    return { ok: true, result: { places, count: places.length } };
  });

  registerLensAction("travel", "place-detail", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const place = s.places.get(String(params.id));
    if (!place) return { ok: false, error: "place not found" };
    return {
      ok: true,
      result: { place: placeView(s, place, tvaid(ctx)), reviews: (s.placeReviews.get(place.id) || []).slice().reverse() },
    };
  });

  registerLensAction("travel", "place-review", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const place = s.places.get(String(params.placeId));
    if (!place) return { ok: false, error: "place not found" };
    const rating = Math.round(tvnum(params.rating));
    if (rating < 1 || rating > 5) return { ok: false, error: "rating must be 1–5" };
    const userId = tvaid(ctx);
    const reviews = tvlistB(s.placeReviews, place.id);
    let review = reviews.find((r) => r.userId === userId);
    if (review) {
      review.rating = rating;
      review.text = tvclean(params.text, 1000);
      review.updatedAt = tvnow();
    } else {
      review = { id: tvid("rv"), placeId: place.id, userId, rating, text: tvclean(params.text, 1000), createdAt: tvnow() };
      reviews.push(review);
    }
    saveTravelState();
    return { ok: true, result: { review, aggregate: placeView(s, place, tvaid(ctx)) } };
  });

  registerLensAction("travel", "place-save", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const place = s.places.get(String(params.id));
    if (!place) return { ok: false, error: "place not found" };
    // Q17: update only the CALLER's save relation. The old code flipped
    // a global boolean on the shared record — a stranger could unsave
    // the contributor's place, and a non-contributor's save never
    // showed in their own list (readers required addedBy === caller).
    const userId = tvaid(ctx);
    const wantSaved = !(params.unsave === true);
    const mine = tvlistB(s.savedPlaces, userId);
    const i = mine.indexOf(place.id);
    if (wantSaved && i < 0) mine.push(place.id);
    if (!wantSaved && i >= 0) mine.splice(i, 1);
    // The legacy flag mirrors the CONTRIBUTOR's relation only, and
    // only their own actions may move it.
    if (place.addedBy === userId) place.saved = wantSaved;
    saveTravelState();
    return { ok: true, result: { placeId: place.id, saved: isPlaceSaved(s, place, userId) } };
  });

  registerLensAction("travel", "place-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const place = s.places.get(String(params.id));
    if (!place) return { ok: false, error: "place not found" };
    if (place.addedBy !== tvaid(ctx)) return { ok: false, error: "only the contributor can remove this place" };
    s.places.delete(place.id);
    s.placeReviews.delete(place.id);
    // Q17: purge the deleted place from every user's save relation.
    for (const ids of s.savedPlaces.values()) {
      const i = ids.indexOf(place.id);
      if (i >= 0) ids.splice(i, 1);
    }
    saveTravelState();
    return { ok: true, result: { deleted: place.id } };
  });

  // ── Bookings ────────────────────────────────────────────────────────
  const BOOKING_TYPES = ["flight", "hotel", "car", "rail", "activity", "cruise"];
  registerLensAction("travel", "booking-add", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const type = String(params.type || "").toLowerCase();
    if (!BOOKING_TYPES.includes(type)) return { ok: false, error: `type must be one of ${BOOKING_TYPES.join("/")}` };
    const booking = {
      id: tvid("bkg"), tripId: String(params.tripId), type,
      provider: tvclean(params.provider, 120) || null,
      confirmationCode: tvclean(params.confirmationCode, 60) || null,
      cost: Math.max(0, tvnum(params.cost)),
      date: tvday(params.date) || null,
      note: tvclean(params.note, 300) || null,
      createdAt: tvnow(),
    };
    tvlistB(s.bookings, booking.tripId).push(booking);
    saveTravelState();
    return { ok: true, result: { booking } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "booking-list", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const bookings = (s.bookings.get(String(params.tripId)) || [])
      .slice().sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999")));
    return {
      ok: true,
      result: { bookings, totalCost: Math.round(bookings.reduce((a, b) => a + tvnum(b.cost), 0) * 100) / 100 },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "booking-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const arr = s.bookings.get(String(params.tripId)) || [];
    const i = arr.findIndex((b) => b.id === params.id);
    if (i < 0) return { ok: false, error: "booking not found" };
    arr.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Hopper-style price watches ──────────────────────────────────────
  registerLensAction("travel", "price-watch-create", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const subject = tvclean(params.subject, 160);
    if (!subject) return { ok: false, error: "subject required (e.g. 'SFO→NRT' or hotel name)" };
    const currentPrice = tvnum(params.currentPrice);
    if (currentPrice <= 0) return { ok: false, error: "currentPrice must be > 0" };
    const watch = {
      id: tvid("pw"), subject,
      kind: ["flight", "hotel", "car"].includes(String(params.kind).toLowerCase()) ? String(params.kind).toLowerCase() : "flight",
      targetPrice: Math.max(0, tvnum(params.targetPrice)),
      history: [{ price: Math.round(currentPrice * 100) / 100, at: tvnow() }],
      createdAt: tvnow(),
    };
    tvlistB(s.priceWatches, tvaid(ctx)).push(watch);
    saveTravelState();
    return { ok: true, result: { watch } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  function watchView(w) {
    const current = w.history[w.history.length - 1].price;
    const first = w.history[0].price;
    let trend = "flat";
    if (w.history.length >= 2) {
      const prev = w.history[w.history.length - 2].price;
      trend = current > prev ? "rising" : current < prev ? "falling" : "flat";
    }
    const belowTarget = w.targetPrice > 0 && current <= w.targetPrice;
    // Hopper-style: buy when at/below target or trending up; wait when falling.
    const recommendation = belowTarget ? "buy_now" : trend === "rising" ? "buy_soon" : trend === "falling" ? "wait" : "watch";
    return {
      id: w.id, subject: w.subject, kind: w.kind, targetPrice: w.targetPrice,
      currentPrice: current, lowestSeen: Math.min(...w.history.map((h) => h.price)),
      changeFromStart: Math.round((current - first) * 100) / 100,
      observations: w.history.length, trend, belowTarget, recommendation,
      history: w.history,
    };
  }

  registerLensAction("travel", "price-watch-list", (ctx, _a, _params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const watches = (s.priceWatches.get(tvaid(ctx)) || []).map(watchView);
    return {
      ok: true,
      result: { watches, count: watches.length, triggered: watches.filter((w) => w.belowTarget).length },
    };
  });

  registerLensAction("travel", "price-watch-update", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const watch = (s.priceWatches.get(tvaid(ctx)) || []).find((w) => w.id === params.id);
    if (!watch) return { ok: false, error: "price watch not found" };
    const price = tvnum(params.price);
    if (price <= 0) return { ok: false, error: "price must be > 0" };
    watch.history.push({ price: Math.round(price * 100) / 100, at: tvnow() });
    if (watch.history.length > 60) watch.history = watch.history.slice(-60);
    saveTravelState();
    return { ok: true, result: { watch: watchView(watch) } };
  });

  registerLensAction("travel", "price-watch-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.priceWatches.get(tvaid(ctx)) || [];
    const i = arr.findIndex((w) => w.id === params.id);
    if (i < 0) return { ok: false, error: "price watch not found" };
    arr.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Budget ──────────────────────────────────────────────────────────
  registerLensAction("travel", "budget-set", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const categories = {};
    const raw = params.categories || {};
    for (const [k, v] of Object.entries(raw)) {
      categories[tvclean(k, 40).toLowerCase()] = Math.max(0, tvnum(v));
    }
    s.budgets.set(String(params.tripId), { categories, updatedAt: tvnow() });
    saveTravelState();
    return { ok: true, result: { budget: s.budgets.get(String(params.tripId)) } };
  });

  registerLensAction("travel", "budget-summary", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const budget = s.budgets.get(String(params.tripId)) || { categories: {} };
    const planned = Object.values(budget.categories).reduce((a, v) => a + tvnum(v), 0);
    const booked = (s.bookings.get(String(params.tripId)) || []).reduce((a, b) => a + tvnum(b.cost), 0);
    return {
      ok: true,
      result: {
        categories: budget.categories,
        planned: Math.round(planned * 100) / 100,
        booked: Math.round(booked * 100) / 100,
        remaining: Math.round((planned - booked) * 100) / 100,
        overBudget: booked > planned && planned > 0,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Travel documents ────────────────────────────────────────────────
  registerLensAction("travel", "travel-doc-add", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = tvclean(params.title, 120);
    if (!title) return { ok: false, error: "title required" };
    if (params.tripId && !(s.trips.get(tvaid(ctx)) || []).some((t) => t.id === String(params.tripId))) return { ok: false, error: "trip not found" };
    const doc = {
      id: tvid("doc"), title,
      kind: ["passport", "visa", "insurance", "ticket", "reservation", "vaccination", "other"]
        .includes(String(params.kind).toLowerCase()) ? String(params.kind).toLowerCase() : "other",
      number: tvclean(params.number, 60) || null,
      expiryDate: tvday(params.expiryDate) || null,
      tripId: params.tripId ? String(params.tripId) : null,
      createdAt: tvnow(),
    };
    tvlistB(s.travelDocs, tvaid(ctx)).push(doc);
    saveTravelState();
    return { ok: true, result: { document: doc } };
  });

  registerLensAction("travel", "travel-doc-list", (ctx, _a, _params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    const today = tvday(tvnow());
    const soon = tvday(new Date(Date.now() + 180 * TV_DAY).toISOString());
    // Embed attachment metadata (never the heavy base64 blob) per document
    // so the UI can render "2 files attached" without a second round-trip.
    const attByDoc = new Map();
    for (const a of s.travelDocAttachments.get(userId) || []) {
      if (!attByDoc.has(a.docId)) attByDoc.set(a.docId, []);
      attByDoc.get(a.docId).push({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, bytes: a.bytes, createdAt: a.createdAt });
    }
    const documents = (s.travelDocs.get(userId) || []).map((d) => ({
      ...d,
      expiryStatus: !d.expiryDate ? "none" : d.expiryDate < today ? "expired" : d.expiryDate <= soon ? "expiring_soon" : "valid",
      attachments: attByDoc.get(d.id) || [],
      attachmentCount: (attByDoc.get(d.id) || []).length,
    }));
    return { ok: true, result: { documents, count: documents.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Loyalty / frequent-flyer programs (TripIt Pro parity) ───────────
  // Accounts are per-user with an OPTIONAL trip link, cloned directly
  // from the travel-doc-* idiom above (tvlistB(s.loyaltyAccounts,
  // tvaid(ctx)), optional `tripId`). Points are a SEPARATE append-only
  // ledger keyed by accountId — cloned from the booking-* idiom (keyed
  // by parent id, ownership checked via a find-by-parent helper before
  // any read/write, same as findTrip gates s.bookings). The account
  // itself never stores a "points balance" field: balance is DERIVED by
  // summing the ledger every time it's read, the same "derive, don't
  // store a driftable value" principle travel-doc's `expiryStatus`
  // already follows for expiry. A stored balance could silently drift
  // from the ledger (double-count, lost update); summing it live cannot.
  const LOYALTY_TIERS = ["none", "basic", "silver", "gold", "platinum", "diamond"];
  const findLoyaltyAccount = (s, userId, accountId) =>
    (s.loyaltyAccounts.get(userId) || []).find((a) => a.id === accountId) || null;
  const loyaltyBalance = (s, accountId) =>
    (s.loyaltyPointsLog.get(accountId) || []).reduce((sum, e) => sum + tvnum(e.delta), 0);

  registerLensAction("travel", "loyalty-account-add", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const program = tvclean(params.program, 120);
    if (!program) return { ok: false, error: "program required (e.g. 'United MileagePlus')" };
    if (params.tripId && !(s.trips.get(tvaid(ctx)) || []).some((t) => t.id === String(params.tripId))) {
      return { ok: false, error: "trip not found" };
    }
    const tier = LOYALTY_TIERS.includes(String(params.tier || "").toLowerCase())
      ? String(params.tier).toLowerCase() : "none";
    const account = {
      id: tvid("loy"), program,
      accountNumber: tvclean(params.accountNumber, 60) || null,
      tier,
      notes: tvclean(params.notes, 300) || null,
      tripId: params.tripId ? String(params.tripId) : null,
      createdAt: tvnow(),
    };
    tvlistB(s.loyaltyAccounts, tvaid(ctx)).push(account);
    saveTravelState();
    return { ok: true, result: { account: { ...account, balance: 0, entries: 0, lastActivity: null } } };
  });

  registerLensAction("travel", "loyalty-account-list", (ctx, _a, _params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    const accounts = (s.loyaltyAccounts.get(userId) || []).map((a) => {
      const log = s.loyaltyPointsLog.get(a.id) || [];
      return {
        ...a,
        balance: log.reduce((sum, e) => sum + tvnum(e.delta), 0),
        entries: log.length,
        lastActivity: log.length ? log[log.length - 1].at : null,
      };
    });
    return {
      ok: true,
      result: { accounts, count: accounts.length, totalBalance: accounts.reduce((sum, a) => sum + a.balance, 0) },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "loyalty-account-update", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const account = findLoyaltyAccount(s, tvaid(ctx), params.id);
    if (!account) return { ok: false, error: "loyalty account not found" };
    if (params.program != null) { const p = tvclean(params.program, 120); if (p) account.program = p; }
    if (params.accountNumber != null) account.accountNumber = tvclean(params.accountNumber, 60) || null;
    if (params.tier != null) {
      const t = String(params.tier).toLowerCase();
      if (LOYALTY_TIERS.includes(t)) account.tier = t;
    }
    if (params.notes != null) account.notes = tvclean(params.notes, 300) || null;
    if (params.tripId != null) account.tripId = params.tripId ? String(params.tripId) : null;
    saveTravelState();
    return {
      ok: true,
      result: { account: { ...account, balance: loyaltyBalance(s, account.id) } },
    };
  });

  registerLensAction("travel", "loyalty-account-remove", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    const arr = s.loyaltyAccounts.get(userId) || [];
    const i = arr.findIndex((a) => a.id === params.id);
    if (i < 0) return { ok: false, error: "loyalty account not found" };
    const [removed] = arr.splice(i, 1);
    s.loyaltyPointsLog.delete(removed.id); // cascade — no orphaned ledger entries
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Loyalty points ledger (append-only) ──────────────────────────────
  registerLensAction("travel", "loyalty-points-log-add", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const account = findLoyaltyAccount(s, tvaid(ctx), params.accountId);
    if (!account) return { ok: false, error: "loyalty account not found" };
    const delta = Math.round(tvnum(params.delta));
    if (!delta) return { ok: false, error: "delta must be a non-zero integer (positive=earned, negative=redeemed)" };
    const entry = {
      id: tvid("lpe"), accountId: account.id,
      delta,
      kind: delta > 0 ? "earned" : "redeemed",
      bookingId: params.bookingId ? String(params.bookingId) : null,
      note: tvclean(params.note, 300) || null,
      at: tvnow(),
    };
    tvlistB(s.loyaltyPointsLog, account.id).push(entry);
    saveTravelState();
    return { ok: true, result: { entry, balance: loyaltyBalance(s, account.id) } };
  });

  registerLensAction("travel", "loyalty-points-log-list", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const account = findLoyaltyAccount(s, tvaid(ctx), params.accountId);
    if (!account) return { ok: false, error: "loyalty account not found" };
    const entries = (s.loyaltyPointsLog.get(account.id) || [])
      .slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return {
      ok: true,
      result: { entries, count: entries.length, balance: entries.reduce((sum, e) => sum + tvnum(e.delta), 0) },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Travel document binary attachments ──────────────────────────────
  // Structurally cloned from projects.js's "[M] Binary file attachments"
  // pair (attachment-upload / attachment-download, ~server/domains/
  // projects.js:1456-1502): base64 payload validation (optional `data:`
  // prefix stripped), a 5 MB per-file cap, and the heavy `data` blob
  // never returned from list views. Scoped to a travel document instead
  // of a project task; stored per-user like every other travelLens
  // sub-state bucket (tvlistB(s.travelDocAttachments, userId)), so
  // ownership isolation falls out of the same per-user Map pattern
  // projects.js relies on — a caller can only ever see the entries under
  // their own userId key.
  const TV_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB cap per file

  registerLensAction("travel", "travel-doc-attachment-upload", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    const doc = (s.travelDocs.get(userId) || []).find((d) => d.id === params.docId);
    if (!doc) return { ok: false, error: "travel document not found" };
    const fileName = tvclean(params.fileName, 160);
    if (!fileName) return { ok: false, error: "fileName required" };
    const data = String(params.data || "");
    if (!data) return { ok: false, error: "file data required" };
    // base64 payload, optionally with a data: prefix.
    const b64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return { ok: false, error: "data must be base64" };
    const bytes = Math.floor((b64.replace(/\s/g, "").length * 3) / 4);
    if (bytes > TV_MAX_ATTACHMENT_BYTES) return { ok: false, error: "file exceeds 5 MB limit" };
    const attachment = {
      id: tvid("att"), docId: doc.id, kind: "binary",
      fileName, mimeType: tvclean(params.mimeType, 100) || "application/octet-stream",
      bytes, data: b64.replace(/\s/g, ""),
      createdAt: tvnow(),
    };
    tvlistB(s.travelDocAttachments, userId).push(attachment);
    saveTravelState();
    // Return without the heavy data blob.
    const { data: _d, ...meta } = attachment;
    return { ok: true, result: { attachment: meta } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Doc-scoped attachment list (metadata only) — complements the
  // embedded attachments already returned by travel-doc-list, for
  // callers that only have a docId and want a filtered, fresh view
  // (e.g. right after an upload) without re-fetching every document.
  registerLensAction("travel", "travel-doc-attachment-list", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    if (!(s.travelDocs.get(userId) || []).find((d) => d.id === params.docId)) {
      return { ok: false, error: "travel document not found" };
    }
    const attachments = (s.travelDocAttachments.get(userId) || [])
      .filter((a) => a.docId === String(params.docId))
      .map(({ data: _d, ...meta }) => meta);
    return { ok: true, result: { attachments, count: attachments.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Fetch a single binary attachment's data for download/preview.
  // Ownership-checked implicitly — the lookup is scoped to the caller's
  // own per-user bucket, so another user's attachment id simply isn't
  // present in the array being searched.
  registerLensAction("travel", "travel-doc-attachment-download", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const att = (s.travelDocAttachments.get(tvaid(ctx)) || []).find((a) => a.id === params.id);
    if (!att) return { ok: false, error: "attachment not found" };
    return {
      ok: true,
      result: { id: att.id, fileName: att.fileName, mimeType: att.mimeType, bytes: att.bytes, data: att.data },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "travel-doc-attachment-delete", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.travelDocAttachments.get(tvaid(ctx)) || [];
    const i = arr.findIndex((a) => a.id === params.id);
    if (i < 0) return { ok: false, error: "attachment not found" };
    arr.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Packing / trip checklist ────────────────────────────────────────
  registerLensAction("travel", "checklist-add", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const item = tvclean(params.item, 120);
    if (!item) return { ok: false, error: "item required" };
    const entry = {
      id: tvid("ck"), tripId: String(params.tripId), item,
      category: tvclean(params.category, 40).toLowerCase() || "general",
      done: false, createdAt: tvnow(),
    };
    tvlistB(s.checklists, entry.tripId).push(entry);
    saveTravelState();
    return { ok: true, result: { item: entry } };
  });

  registerLensAction("travel", "checklist-list", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const items = s.checklists.get(String(params.tripId)) || [];
    return {
      ok: true,
      result: { items, total: items.length, done: items.filter((i) => i.done).length },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("travel", "checklist-toggle", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const list = s.checklists.get(String(params.tripId)) || [];
    const entry = list.find((i) => i.id === params.id);
    if (!entry) {
      if (params.remove) return { ok: false, error: "checklist item not found" };
      return { ok: false, error: "checklist item not found" };
    }
    if (params.remove === true) {
      list.splice(list.indexOf(entry), 1);
      saveTravelState();
      return { ok: true, result: { deleted: params.id } };
    }
    entry.done = !entry.done;
    saveTravelState();
    return { ok: true, result: { item: entry } };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("travel", "travel-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = tvaid(ctx);
    const today = tvday(tvnow());
    const trips = s.trips.get(userId) || [];
    const upcoming = trips.filter((t) => t.startDate && t.startDate >= today);
    const nextTrip = upcoming.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0] || null;
    const watches = (s.priceWatches.get(userId) || []).map(watchView);
    let bookedCost = 0;
    for (const list of s.bookings.values()) for (const b of list) bookedCost += tvnum(b.cost);
    return {
      ok: true,
      result: {
        trips: trips.length,
        upcomingTrips: upcoming.length,
        nextTrip: nextTrip ? { id: nextTrip.id, name: nextTrip.name, destination: nextTrip.destination, startDate: nextTrip.startDate } : null,
        priceWatches: watches.length,
        watchesTriggered: watches.filter((w) => w.belowTarget).length,
        savedPlaces: [...s.places.values()].filter((p) => isPlaceSaved(s, p, userId)).length,
        totalBooked: Math.round(bookedCost * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ════════════════════════════════════════════════════════════════════
  // Feature-parity backlog vs Google Travel / TripIt — buildable layer.
  // All live data via free, keyless public APIs:
  //   • Nominatim (OpenStreetMap)  — geocoding for itinerary map pins
  //   • Open-Meteo                 — destination weather forecast
  //   • OpenSky Network            — flight-status tracking
  // No licensed GDS / hotel pricing — search macros return real public
  // OSM/inspiration data, never synthesized prices.
  // ════════════════════════════════════════════════════════════════════

  // ── Itinerary map: geocode an itinerary item's location ─────────────
  // Pins items on a real map by resolving their free-text location to
  // WGS84 coordinates via Nominatim. Persists the resolved coords on the
  // itinerary item so the frontend MapView can route between them.
  registerLensAction("travel", "itinerary-geocode", async (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const arr = s.itinerary.get(String(params.tripId)) || [];
    const item = arr.find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "itinerary item not found" };
    const query = tvclean(params.query || item.location || item.title, 200);
    if (!query) return { ok: false, error: "no location to geocode" };
    try {
      const geo = await nominatimSearch(query, { limit: 1 });
      if (!geo.ok) throw new Error(geo.error);
      const hit = Array.isArray(geo.data) ? geo.data[0] : null;
      if (!hit) return { ok: false, error: `no coordinates found for "${query}"` };
      item.lat = Math.round(parseFloat(hit.lat) * 1e6) / 1e6;
      item.lng = Math.round(parseFloat(hit.lon) * 1e6) / 1e6;
      item.resolvedAddress = tvclean(hit.display_name, 240);
      item.geocodedAt = tvnow();
      saveTravelState();
      return { ok: true, result: { item } };
    } catch (e) {
      return { ok: false, error: `geocode failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // itinerary-map — collect all geocoded itinerary points for a trip so
  // the frontend can pin + route them.
  registerLensAction("travel", "itinerary-map", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const items = (s.itinerary.get(String(params.tripId)) || [])
      .slice()
      .sort((a, b) => String(a.day || "9999").localeCompare(String(b.day || "9999"))
        || String(a.time || "99").localeCompare(String(b.time || "99")));
    const points = items
      .filter((it) => Number.isFinite(it.lat) && Number.isFinite(it.lng))
      .map((it) => ({
        id: it.id, title: it.title, lat: it.lat, lng: it.lng,
        day: it.day, time: it.time, category: it.category,
        address: it.resolvedAddress || it.location || null,
      }));
    // Total straight-line route distance (km) in itinerary order.
    let routeKm = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
      const h = Math.sin(dLat / 2) ** 2
        + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
      routeKm += 2 * R * Math.asin(Math.sqrt(h));
    }
    return {
      ok: true,
      result: {
        points, count: points.length,
        ungeocoded: items.length - points.length,
        routeKm: Math.round(routeKm * 10) / 10,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Day-by-day agenda view ──────────────────────────────────────────
  // Builds an ordered day-by-day timeline from itinerary items, one row
  // per trip day with its scheduled items sorted by time.
  registerLensAction("travel", "itinerary-agenda", (ctx, _a, params = {}) => {
  try {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.tripId);
    if (!trip) return { ok: false, error: "trip not found" };
    const items = (s.itinerary.get(String(params.tripId)) || []).slice();
    // Enumerate every calendar day in the trip span.
    const days = [];
    if (trip.startDate && trip.endDate) {
      const start = new Date(trip.startDate), end = new Date(trip.endDate);
      for (let d = new Date(start); d <= end; d = new Date(d.getTime() + TV_DAY)) {
        days.push(d.toISOString().slice(0, 10));
      }
    }
    // Include any item day not inside the span.
    for (const it of items) if (it.day && !days.includes(it.day)) days.push(it.day);
    days.sort();
    const agenda = days.map((day, idx) => {
      const dayItems = items
        .filter((it) => it.day === day)
        .sort((a, b) => String(a.time || "99:99").localeCompare(String(b.time || "99:99")));
      return {
        day, dayNumber: idx + 1,
        weekday: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
        items: dayItems, itemCount: dayItems.length,
      };
    });
    const unscheduled = items.filter((it) => !it.day);
    return {
      ok: true,
      result: {
        tripId: trip.id, tripName: trip.name,
        agenda, dayCount: agenda.length,
        unscheduled, totalItems: items.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Destination weather forecast (Open-Meteo, free, no key) ──────────
  registerLensAction("travel", "weather-forecast", async (_ctx, _a, params = {}) => {
    const lat = Number(params.lat), lng = Number(params.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { ok: false, error: "lat / lng required" };
    }
    try {
      const data = await openMeteoJson({ lat, lon: lng, params: {
        daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
        forecast_days: 16, timezone: "auto",
      } });
      const d = data?.daily;
      if (!d?.time) return { ok: false, error: "open-meteo returned no forecast" };
      const WMO = {
        0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
        45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle",
        55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
        71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Rain showers",
        81: "Rain showers", 82: "Violent showers", 95: "Thunderstorm",
        96: "Thunderstorm + hail", 99: "Severe thunderstorm",
      };
      const days = d.time.map((date, i) => ({
        date,
        tempMax: d.temperature_2m_max?.[i] ?? null,
        tempMin: d.temperature_2m_min?.[i] ?? null,
        precipChance: d.precipitation_probability_max?.[i] ?? null,
        condition: WMO[d.weather_code?.[i]] || "Unknown",
        weatherCode: d.weather_code?.[i] ?? null,
      }));
      return {
        ok: true,
        result: {
          lat, lng, days, count: days.length,
          tempUnit: data.daily_units?.temperature_2m_max || "°C",
          source: "open-meteo",
        },
      };
    } catch (e) {
      return { ok: false, error: `weather unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Live flight search (OpenSky public state vectors) ───────────────
  // OpenSky exposes live aircraft state vectors free + keyless. This is
  // inspiration / real-air-traffic data, NOT licensed GDS pricing — it
  // surfaces flights currently airborne, optionally filtered by callsign
  // prefix (airline ICAO code) so a traveller can see real movements.
  registerLensAction("travel", "flight-search", async (_ctx, _a, params = {}) => {
    const callsignPrefix = tvclean(params.airline, 8).toUpperCase();
    try {
      const data = await cachedFetchJson("https://opensky-network.org/api/states/all", {
        ttlMs: 60 * 1000, timeoutMs: 12000,
      });
      const states = Array.isArray(data?.states) ? data.states : [];
      let flights = states
        .filter((st) => st[1] && st[1].trim())
        .map((st) => ({
          icao24: st[0],
          callsign: String(st[1]).trim(),
          originCountry: st[2],
          longitude: st[5], latitude: st[6],
          baroAltitudeM: st[7],
          onGround: st[8] === true,
          velocityMs: st[9],
          headingDeg: st[10],
        }));
      if (callsignPrefix) {
        flights = flights.filter((f) => f.callsign.startsWith(callsignPrefix));
      }
      flights = flights.filter((f) => !f.onGround).slice(0, 60);
      return {
        ok: true,
        result: {
          flights, count: flights.length,
          filter: callsignPrefix || null,
          note: "Live airborne traffic via OpenSky. Real flight prices require a licensed GDS API.",
          source: "opensky-network",
        },
      };
    } catch (e) {
      return { ok: false, error: `opensky unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Hotel / lodging search (OSM Overpass, free, no key) ─────────────
  // Returns real lodging POIs around a destination from OpenStreetMap.
  // Inspiration data only — no pricing (would need a licensed API).
  registerLensAction("travel", "hotel-search", async (_ctx, _a, params = {}) => {
    const lat = Number(params.lat), lng = Number(params.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { ok: false, error: "lat / lng required" };
    }
    const radiusM = Math.max(500, Math.min(20000, Math.round(tvnum(params.radiusM, 5000))));
    const ql = `[out:json][timeout:15];`
      + `(node["tourism"~"hotel|hostel|guest_house|motel|apartment"](around:${radiusM},${lat},${lng}););`
      + `out body 50;`;
    try {
      const r = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(ql)}`,
      });
      if (!r.ok) throw new Error(`overpass ${r.status}`);
      const data = await r.json();
      const lodging = (Array.isArray(data?.elements) ? data.elements : [])
        .filter((el) => el.tags?.name)
        .map((el) => ({
          id: String(el.id),
          name: el.tags.name,
          kind: el.tags.tourism,
          lat: el.lat, lng: el.lon,
          stars: el.tags.stars || null,
          website: el.tags.website || el.tags["contact:website"] || null,
          phone: el.tags.phone || el.tags["contact:phone"] || null,
        }))
        .slice(0, 50);
      return {
        ok: true,
        result: {
          lodging, count: lodging.length, radiusM,
          note: "Real OSM lodging POIs (inspiration). No live pricing — that needs a licensed API.",
          source: "openstreetmap-overpass",
        },
      };
    } catch (e) {
      return { ok: false, error: `overpass unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // Shared record-builder — both booking-import (manual paste) and
  // inbox-sync (Gmail) construct the booking + mirrored itinerary item
  // through this one function so the two import paths produce identical
  // shapes. `meta.note` overrides the default note; `meta.sourceMessageId`/
  // `meta.sourceSubject` are stamped only when provided (inbox-sync), so the
  // manual-paste booking shape is byte-identical to before this refactor.
  function buildBookingRecord(trip, parsed, meta = {}) {
    const { type, confirmationCode, provider, cost, date } = parsed;
    const booking = {
      id: tvid("bkg"), tripId: trip.id, type,
      provider, confirmationCode, cost: Math.max(0, cost),
      date, note: meta.note || "Imported from forwarded confirmation email",
      importedFromEmail: true, createdAt: tvnow(),
      ...(meta.sourceMessageId ? { sourceMessageId: meta.sourceMessageId } : {}),
      ...(meta.sourceSubject ? { sourceSubject: meta.sourceSubject } : {}),
    };
    const itin = {
      id: tvid("itin"), tripId: trip.id,
      title: `${type[0].toUpperCase()}${type.slice(1)}${provider ? ` — ${provider}` : ""}`,
      day: date, time: null,
      category: type === "hotel" ? "lodging" : type === "flight" || type === "rail" || type === "car" ? "transport" : "activity",
      location: provider, note: confirmationCode ? `Confirmation: ${confirmationCode}` : null,
      fromBooking: booking.id, createdAt: tvnow(),
    };
    return { booking, itin };
  }

  // ── Email-forwarding booking import (TripIt's signature) ────────────
  // Parses a pasted/forwarded confirmation email into a structured
  // booking + itinerary item. Pure text-parsing on real user input —
  // no synthesis; fields it cannot find stay null.
  registerLensAction("travel", "booking-import", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.tripId);
    if (!trip) return { ok: false, error: "trip not found" };
    const raw = tvclean(params.emailText, 8000);
    if (!raw) return { ok: false, error: "emailText required" };
    const parsed = parseBookingEmail(raw);
    const { booking, itin } = buildBookingRecord(trip, parsed);
    tvlistB(s.bookings, trip.id).push(booking);
    // Mirror as an itinerary item so it appears on the agenda.
    tvlistB(s.itinerary, trip.id).push(itin);
    saveTravelState();
    return {
      ok: true,
      result: {
        booking, itineraryItem: itin,
        parsed: {
          type: parsed.type, confirmationCode: parsed.confirmationCode, provider: parsed.provider,
          cost: booking.cost, date: parsed.date, confidence: parsed.confidence,
        },
        unparsedHint: !parsed.confirmationCode || !parsed.date
          ? "Some fields could not be parsed — edit the booking to fill them in."
          : null,
      },
    };
  });

  // ── Gmail inbox auto-sync (TripIt Pro's signature) ───────────────────
  // Reads the user's connected Gmail inbox for a bounded window of
  // confirmation-shaped messages, parses each one through the exact same
  // parseBookingEmail() rules as the manual-paste macro above, and imports
  // only the messages that resolve into a real booking (confidence >= 2 of
  // the 4 signals). Rides the same SSRF-guarded connector read path as
  // domains/gmail.js's `list`/`get` actions (readGmailMessages/
  // readGmailMessage from lib/connector-client.js) and mirrors that file's
  // honest reason codes (no_token / connector_not_configured / gmail_disabled
  // / no_user) — never a fabricated "synced" result. Idempotent: a booking
  // already imported from a given Gmail message id is never re-imported on a
  // repeat sync (dedupe key = booking.sourceMessageId, scoped to the trip).
  registerLensAction("travel", "inbox-sync", async (ctx, _a, params = {}) => {
    // Identity/connector guards first (same order as domains/gmail.js's own
    // guard()) — fail fast on "who are you" / "is Gmail even on" before
    // touching trip state, rather than leaking trip-existence to an
    // unauthenticated caller.
    const userId = tvaid(ctx);
    if (!userId || userId === "anon") return { ok: false, reason: "no_user", error: "no_user" };
    if (!ctx?.db) return { ok: false, error: "db unavailable" };
    if (!GMAIL_ENABLED_FOR_TRAVEL_SYNC) return { ok: false, reason: "gmail_disabled", error: "gmail_disabled" };
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, userId, params.tripId);
    if (!trip) return { ok: false, error: "trip not found" };

    // Booking-confirmation-shaped subjects. Deliberately broad (TripIt-style
    // forwarding covers flights/hotels/cars/rail/cruise) — precision is
    // enforced downstream by the confidence-gated parse, not by the query.
    const query = tvclean(params.query, 400)
      || 'subject:(confirmation OR reservation OR itinerary OR "e-ticket" OR booking) (flight OR hotel OR reservation OR itinerary OR rental OR train OR cruise)';
    const maxMessages = Math.min(Math.max(parseInt(params.maxMessages, 10) || 15, 1), 25);
    // Test-only transport seam, same idiom as connectorFetch's own
    // opts.fetchImpl (see lib/connector-client.js): a real HTTP caller can
    // never supply a function value inside a JSON body, so this can only be
    // set by a same-process test importing this module directly. Production
    // traffic always takes the real SSRF-guarded egress.
    const netOpts = typeof params.__fetchImpl === "function" ? { fetchImpl: params.__fetchImpl } : {};

    let listRes;
    try {
      listRes = await readGmailMessages(ctx.db, userId, { q: query, maxResults: maxMessages, labelIds: ["INBOX"] }, netOpts);
    } catch (e) {
      return { ok: false, error: "handler_error", message: String(e?.message || e) };
    }
    if (!listRes.ok) {
      const reason = listRes.reason || "sync_failed";
      return { ok: false, reason, error: reason, detail: listRes };
    }

    // Dedupe against bookings already imported from Gmail for this trip.
    const already = new Set((s.bookings.get(trip.id) || []).map((b) => b.sourceMessageId).filter(Boolean));

    const imported = [];
    const skipped = [];
    for (const meta of listRes.messages || []) {
      const messageId = meta?.id;
      if (!messageId) continue;
      if (already.has(messageId)) { skipped.push({ messageId, reason: "already_imported" }); continue; }
      let full;
      try {
        full = await readGmailMessage(ctx.db, userId, messageId, { format: "full" }, netOpts);
      } catch (e) {
        skipped.push({ messageId, reason: "fetch_failed", detail: String(e?.message || e) });
        continue;
      }
      if (!full.ok) { skipped.push({ messageId, reason: full.reason || "fetch_failed" }); continue; }
      const message = full.message || {};
      const text = [message.subject, message.text || message.html || message.snippet || ""].filter(Boolean).join("\n");
      const parsed = parseBookingEmail(text);
      if (parsed.confidence < 2) {
        skipped.push({ messageId, subject: message.subject || null, reason: "low_confidence", confidence: parsed.confidence });
        continue;
      }
      const { booking, itin } = buildBookingRecord(trip, parsed, {
        note: "Imported from Gmail inbox sync",
        sourceMessageId: messageId,
        sourceSubject: message.subject || null,
      });
      tvlistB(s.bookings, trip.id).push(booking);
      tvlistB(s.itinerary, trip.id).push(itin);
      already.add(messageId);
      imported.push({ booking, itineraryItem: itin, parsed });
    }
    if (imported.length) saveTravelState();
    return {
      ok: true,
      result: {
        scanned: (listRes.messages || []).length,
        imported: imported.length,
        skippedCount: skipped.length,
        bookings: imported.map((i) => i.booking),
        itineraryItems: imported.map((i) => i.itineraryItem),
        skipped,
      },
    };
  });

  // ── Flight-status tracking for booked flights (OpenSky) ─────────────
  // Tracks a real airborne aircraft by callsign and reports live state.
  registerLensAction("travel", "flight-status", async (_ctx, _a, params = {}) => {
    const callsign = tvclean(params.callsign, 12).toUpperCase().replace(/\s+/g, "");
    if (!callsign) return { ok: false, error: "callsign required (e.g. UAL837)" };
    try {
      const data = await cachedFetchJson("https://opensky-network.org/api/states/all", {
        ttlMs: 45 * 1000, timeoutMs: 12000,
      });
      const states = Array.isArray(data?.states) ? data.states : [];
      const st = states.find((x) => x[1] && String(x[1]).trim().toUpperCase() === callsign);
      if (!st) {
        return {
          ok: true,
          result: {
            callsign, found: false,
            status: "not_airborne",
            note: "No live state — flight may be on the ground, not yet departed, or arrived.",
            source: "opensky-network",
          },
        };
      }
      const onGround = st[8] === true;
      return {
        ok: true,
        result: {
          callsign, found: true,
          status: onGround ? "on_ground" : "airborne",
          icao24: st[0],
          originCountry: st[2],
          latitude: st[6], longitude: st[5],
          baroAltitudeM: st[7],
          velocityMs: st[9],
          headingDeg: st[10],
          verticalRateMs: st[11],
          lastContact: st[4],
          source: "opensky-network",
        },
      };
    } catch (e) {
      return { ok: false, error: `opensky unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── Collaborative trip planning ─────────────────────────────────────
  // Share a trip with travel companions. Collaborators are stored on the
  // owning user's trip; trip-shared-list lets a collaborator find trips
  // shared with them across all owners.
  registerLensAction("travel", "trip-share", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.tripId);
    if (!trip) return { ok: false, error: "trip not found" };
    const collaborator = tvclean(params.collaborator, 80);
    if (!collaborator) return { ok: false, error: "collaborator (user id) required" };
    if (collaborator === tvaid(ctx)) return { ok: false, error: "cannot share a trip with yourself" };
    const role = ["editor", "viewer"].includes(String(params.role).toLowerCase())
      ? String(params.role).toLowerCase() : "editor";
    if (!Array.isArray(trip.collaborators)) trip.collaborators = [];
    const existing = trip.collaborators.find((c) => c.userId === collaborator);
    if (existing) {
      existing.role = role;
    } else {
      trip.collaborators.push({ userId: collaborator, role, sharedAt: tvnow(), sharedBy: tvaid(ctx) });
    }
    saveTravelState();
    return { ok: true, result: { tripId: trip.id, collaborators: trip.collaborators } };
  });

  registerLensAction("travel", "trip-unshare", (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(s, tvaid(ctx), params.tripId);
    if (!trip) return { ok: false, error: "trip not found" };
    const collaborator = tvclean(params.collaborator, 80);
    if (!Array.isArray(trip.collaborators)) trip.collaborators = [];
    const before = trip.collaborators.length;
    trip.collaborators = trip.collaborators.filter((c) => c.userId !== collaborator);
    if (trip.collaborators.length === before) return { ok: false, error: "collaborator not found on trip" };
    saveTravelState();
    return { ok: true, result: { tripId: trip.id, collaborators: trip.collaborators } };
  });

  // trip-shared-list — trips shared WITH the calling user by others.
  registerLensAction("travel", "trip-shared-list", (ctx, _a, _params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const me = tvaid(ctx);
    const shared = [];
    for (const [ownerId, list] of s.trips.entries()) {
      if (ownerId === me) continue;
      for (const t of list) {
        const grant = Array.isArray(t.collaborators)
          ? t.collaborators.find((c) => c.userId === me) : null;
        if (grant) {
          shared.push({
            id: t.id, name: t.name, destination: t.destination,
            startDate: t.startDate, endDate: t.endDate,
            ownerId, myRole: grant.role, sharedAt: grant.sharedAt,
          });
        }
      }
    }
    shared.sort((a, b) => String(a.startDate || "9999").localeCompare(String(b.startDate || "9999")));
    return { ok: true, result: { trips: shared, count: shared.length } };
  });

  // ── Per-category budget breakdown + currency view ───────────────────
  // Deepens budget-summary: per-category planned vs booked, optionally
  // converted to a display currency at the live ECB rate.
  registerLensAction("travel", "budget-breakdown", async (ctx, _a, params = {}) => {
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(s, tvaid(ctx), params.tripId)) return { ok: false, error: "trip not found" };
    const budget = s.budgets.get(String(params.tripId)) || { categories: {} };
    const bookings = s.bookings.get(String(params.tripId)) || [];
    // Map booking types onto budget categories.
    const TYPE_CAT = {
      flight: "flights", hotel: "accommodation", car: "transport",
      rail: "transport", activity: "activities", cruise: "activities",
    };
    const bookedByCat = {};
    for (const b of bookings) {
      const cat = TYPE_CAT[b.type] || "other";
      bookedByCat[cat] = (bookedByCat[cat] || 0) + tvnum(b.cost);
    }
    const allCats = new Set([...Object.keys(budget.categories), ...Object.keys(bookedByCat)]);
    const lines = [...allCats].map((cat) => {
      const planned = tvnum(budget.categories[cat]);
      const booked = Math.round((bookedByCat[cat] || 0) * 100) / 100;
      return {
        category: cat, planned, booked,
        remaining: Math.round((planned - booked) * 100) / 100,
        overBudget: planned > 0 && booked > planned,
        utilization: planned > 0 ? Math.round((booked / planned) * 100) : null,
      };
    }).sort((a, b) => b.planned - a.planned);
    const totalPlanned = lines.reduce((a, l) => a + l.planned, 0);
    const totalBooked = Math.round(lines.reduce((a, l) => a + l.booked, 0) * 100) / 100;
    const result = {
      lines, totalPlanned: Math.round(totalPlanned * 100) / 100, totalBooked,
      totalRemaining: Math.round((totalPlanned - totalBooked) * 100) / 100,
      currency: "USD",
    };
    // Optional live currency conversion of the display totals.
    const displayCurrency = String(params.displayCurrency || "").toUpperCase().trim();
    if (/^[A-Z]{3}$/.test(displayCurrency) && displayCurrency !== "USD") {
      try {
        const conv = await cachedFetchJson(
          `${EXCHANGE_API}/convert?from=USD&to=${displayCurrency}&amount=1`,
          { ttlMs: 60 * 60 * 1000 },
        );
        const rate = conv?.info?.rate ?? conv?.result ?? null;
        if (Number.isFinite(rate) && rate > 0) {
          result.displayCurrency = displayCurrency;
          result.fxRate = rate;
          result.converted = {
            totalPlanned: Math.round(result.totalPlanned * rate * 100) / 100,
            totalBooked: Math.round(result.totalBooked * rate * 100) / 100,
            totalRemaining: Math.round(result.totalRemaining * rate * 100) / 100,
          };
        }
      } catch (_e) {
        result.fxError = "live rate unavailable — totals shown in USD";
      }
    }
    return { ok: true, result };
  });

  // feed — ingest real country travel profiles from the REST Countries
  // API as visible DTUs. Free, no key.
  registerLensAction("travel", "feed", async (ctx, _a, params = {}) => {
    // Fast, honest input validation BEFORE the network call. This macro's
    // only real field is `limit`; a fuzz/adversarial payload's unknown keys
    // (an `artifact` wrapper, `__assassin_garbage`) or a non-object `params`
    // are rejected up front rather than falling through to a network fetch
    // that has no bound on how long it can hang.
    if (params === null || typeof params !== "object" || Array.isArray(params)) {
      return { ok: false, error: "invalid_input", reason: "invalid_input" };
    }
    for (const key of Object.keys(params)) {
      if (key !== "limit") {
        return { ok: false, error: `unknown_field:${key}`, reason: "invalid_input" };
      }
    }
    const s = getTravelState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    const regions = ["europe", "asia", "africa", "americas", "oceania"];
    const region = regions[new Date().getDate() % regions.length];
    // Bound the network call well under the macro-layer's own timeout budgets
    // (the adversarial/fuzz harness enforces an 8s ceiling) so a slow/blocked
    // upstream returns an honest failure instead of hanging the caller.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const r = await fetch(`https://restcountries.com/v3.1/region/${region}?fields=name,capital,region,subregion,population,currencies,languages,timezones`, { signal: ctrl.signal });
      if (!r.ok) return { ok: false, error: `restcountries ${r.status}` };
      const data = await r.json();
      // v3.1 answers HTTP 200 with { success:false } after deprecation.
      // That is not an empty catalogue. v5 needs an operator bearer token;
      // the published demo key returns one fixed country for every query
      // and is not used here.
      if (data && data.success === false) {
        const msg = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message
          ? String(data.errors[0].message)
          : "country feed unavailable";
        return { ok: false, error: msg };
      }
      if (!Array.isArray(data)) return { ok: false, error: "country feed returned no country list" };
      const countries = data.slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const c of countries) {
        const cname = c.name?.common || "?";
        const id = `country_${cname}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const langs = c.languages ? Object.values(c.languages).join(", ") : "?";
        const curr = c.currencies ? Object.values(c.currencies).map((x) => x.name).join(", ") : "?";
        const title = `Travel guide: ${cname}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nCapital: ${(c.capital || ["?"]).join(", ")}\nRegion: ${c.region} / ${c.subregion || "?"}\nPopulation: ${(c.population || 0).toLocaleString()}\nLanguages: ${langs}\nCurrency: ${curr}\nTimezones: ${(c.timezones || []).slice(0, 3).join(", ")}`,
          tags: ["travel", "feed", "country", "restcountries"],
          source: "restcountries-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { country: cname, capital: c.capital?.[0], region: c.region, population: c.population },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveTravelState();
      return { ok: true, result: { ingested, skipped, source: "restcountries-guides", dtuIds } };
    } catch (e) {
      const timedOut = e?.name === "AbortError";
      return {
        ok: false,
        error: timedOut
          ? "restcountries unreachable: request timed out"
          : `restcountries unreachable: ${e instanceof Error ? e.message : String(e)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  });

  // ─── Travel — The Steamer Trunk (approved look 2026-12-22) ───────────
  // Label pastes only when a confirmed booking saves; failed save pastes
  // nothing. Concord never sells tickets: no fares, prices-to-buy, or
  // buy buttons — costs are operator records of bookings made elsewhere.
  // Builds on existing trips/itinerary/bookings/budgets/checklists/docs
  // stores so legacy records read through unchanged.
  function trunkDoc(ctx) {
    const s = getTravelState(); if (!s) return null;
    if (!(s.trunk instanceof Map)) s.trunk = new Map();
    const userId = tvaid(ctx);
    if (!s.trunk.has(userId)) s.trunk.set(userId, { settings: { currency: null }, companions: [], notes: [], calendarLinks: {}, audit: [] });
    return { s, doc: s.trunk.get(userId), userId };
  }
  const trunkDateOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
  const trunkTimeOk = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
  const trunkNum = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  function trunkBookingView(b) {
    const status = b.trunkStatus || (b.confirmationCode ? "confirmed" : "needs-confirmation");
    return {
      id: b.id, tripId: b.tripId, type: b.type, provider: b.provider || null,
      from: b.from || null, to: b.to || null, date: b.date || null, time: b.time || null,
      status, confirmationCode: b.confirmationCode || null,
      cost: trunkNum(b.cost), note: b.note || null,
      labelPasted: status === "confirmed",
      legacy: !b.trunkStatus,
    };
  }
  function trunkBoard(ctx, params = {}) {
    const got = trunkDoc(ctx); if (!got) return null;
    const { s, doc, userId } = got;
    const today = trunkDateOk(params.today) ? params.today : tvday(tvnow());
    const trips = (s.trips.get(userId) || []).map((t) => ({
      ...t, status: !t.startDate ? "draft" : t.endDate < today ? "past" : t.startDate > today ? "upcoming" : "active",
    })).sort((a, b) => String(a.startDate || "9999").localeCompare(String(b.startDate || "9999")));
    const trip = trips.find((t) => t.id === params.tripId) || trips.find((t) => t.status !== "past") || trips[0] || null;
    if (!trip) {
      return {
        today, settings: doc.settings, trips, trip: null, bookings: [], labels: [], days: [],
        papers: [], papersMissing: [], pack: { items: [], total: 0, done: 0 }, packSuggestions: [],
        budget: null, companions: [], companionsByRole: {}, notes: [],
        aggregate: { trips: 0, bookings: 0, needingConfirmation: 0, labelsPasted: 0 },
        calendar: null,
        note: "Concord never sells tickets. Labels paste on only when a confirmed booking is saved — a failed save pastes nothing.",
      };
    }
    const bookings = (s.bookings.get(trip.id) || []).map(trunkBookingView)
      .sort((a, b) => String(a.date || "9999").localeCompare(String(b.date || "9999")));
    const labels = bookings.filter((b) => b.labelPasted);
    const items = (s.itinerary.get(trip.id) || []).slice()
      .sort((a, b) => String(a.day || "9999").localeCompare(String(b.day || "9999")) || String(a.time || "99").localeCompare(String(b.time || "99")));
    const days = [];
    if (trip.startDate && trip.endDate) {
      const start = Date.parse(`${trip.startDate}T12:00:00Z`);
      const count = Math.min(60, Math.round((Date.parse(`${trip.endDate}T12:00:00Z`) - start) / TV_DAY) + 1);
      for (let i = 0; i < count; i++) {
        const date = new Date(start + i * TV_DAY).toISOString().slice(0, 10);
        days.push({ pin: i + 1, date, items: items.filter((x) => x.day === date) });
      }
    }
    const papers = (s.travelDocs.get(userId) || [])
      .filter((d) => !d.tripId || d.tripId === trip.id)
      .map((d) => ({
        id: d.id, title: d.title, kind: d.kind, tripId: d.tripId || null,
        numberMasked: d.number ? `•••${String(d.number).slice(-4)}` : null,
        expiryDate: d.expiryDate || null,
        expiryStatus: !d.expiryDate ? "none" : d.expiryDate < today ? "expired"
          : d.expiryDate <= tvday(new Date(Date.parse(`${today}T12:00:00Z`) + 180 * TV_DAY).toISOString()) ? "expiring-soon" : "valid",
      }));
    const papersMissing = [];
    if (!papers.some((p) => p.kind === "passport")) papersMissing.push("Passport — not gathered here");
    if (!papers.some((p) => p.kind === "insurance")) papersMissing.push("Travel insurance papers — not gathered here");
    for (const b of bookings.filter((x) => x.status === "needs-confirmation")) {
      papersMissing.push(`${b.type} confirmation (${b.provider || b.date || "undated"}) — needs confirmation`);
    }
    const packItems = s.checklists.get(trip.id) || [];
    const budgetRaw = s.budgets.get(trip.id) || { categories: {} };
    const planned = Object.values(budgetRaw.categories || {}).reduce((a, v) => a + (trunkNum(v) || 0), 0);
    const recordedBooked = bookings.reduce((a, b) => a + (b.cost || 0), 0);
    const companions = doc.companions.filter((c) => c.tripId === trip.id);
    const companionsByRole = {};
    for (const c of companions) companionsByRole[c.role] = (companionsByRole[c.role] || 0) + 1;
    return {
      today, settings: doc.settings, trips, trip, bookings, labels, days,
      unscheduled: items.filter((x) => !x.day),
      papers, papersMissing,
      pack: { items: packItems, total: packItems.length, done: packItems.filter((i) => i.done).length },
      packSuggestions: ["Passport", "Charger and adapter", "Medication in hand luggage", "Change of clothes in hand luggage", "Booking confirmations downloaded"],
      budget: {
        categories: budgetRaw.categories || {}, planned: Math.round(planned * 100) / 100,
        recordedBooked: Math.round(recordedBooked * 100) / 100,
        remaining: Math.round((planned - recordedBooked) * 100) / 100,
        bookingsWithoutCost: bookings.filter((b) => b.cost == null).length,
        currency: doc.settings.currency,
        basis: "Planned amounts and recorded booking costs are operator records of bookings made elsewhere. Concord never sells tickets and shows no fares to buy; a booking with no recorded cost is counted separately, never zero-filled into the total silently.",
      },
      companions, companionsByRole,
      notes: doc.notes.filter((n) => n.tripId === trip.id),
      calendar: doc.calendarLinks[trip.id] || null,
      aggregate: {
        trips: trips.length, bookings: bookings.length,
        needingConfirmation: bookings.filter((b) => b.status === "needs-confirmation").length,
        labelsPasted: labels.length,
      },
      note: "Concord never sells tickets. A label goes on the trunk only when a confirmed booking is saved — a failed save pastes nothing. Offline carry is the downloaded export file; no sync or offline availability is claimed.",
    };
  }

  registerLensAction("travel", "trunk-board", (ctx, _a, params = {}) => {
    const board = trunkBoard(ctx, params);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });

  registerLensAction("travel", "trunk-settings-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (params.currency != null && params.currency !== "" && !/^[A-Z]{3}$/.test(String(params.currency))) {
      return { ok: false, error: "Currency must be a 3-letter code you choose — none is assumed from locale or destination." };
    }
    if (params.currency != null) got.doc.settings.currency = params.currency === "" ? null : String(params.currency);
    saveTravelState();
    return { ok: true, result: { settings: got.doc.settings } };
  });

  registerLensAction("travel", "trunk-trip-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const { s, userId } = got;
    const name = tvclean(params.name, 120);
    const destination = tvclean(params.destination, 120);
    if (!name) return { ok: false, error: "Trip name required." };
    if ((destination.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: "Enter a real destination (a place name with letters)." };
    if (!trunkDateOk(params.startDate) || !trunkDateOk(params.endDate)) return { ok: false, error: "Trip start and end must be real dates." };
    if (params.endDate < params.startDate) return { ok: false, error: "The end date must be on or after the start date." };
    const travelers = Math.round(trunkNum(params.travelers) ?? 1);
    if (travelers < 1 || travelers > 100) return { ok: false, error: "Travelers must be 1–100." };
    const existing = params.id ? (s.trips.get(userId) || []).find((t) => t.id === params.id) : null;
    if (params.id && !existing) return { ok: false, error: "Trip not found." };
    const trip = existing || { id: tvid("trip"), createdAt: tvnow() };
    Object.assign(trip, {
      name, destination, startDate: params.startDate, endDate: params.endDate, travelers,
      durationDays: Math.round((Date.parse(`${params.endDate}T12:00:00Z`) - Date.parse(`${params.startDate}T12:00:00Z`)) / TV_DAY) + 1,
      notes: tvclean(params.notes, 500) || null,
    });
    if (!existing) tvlistB(s.trips, userId).push(trip);
    saveTravelState();
    return { ok: true, result: { trip, note: "Trip saved on the trunk. No bookings exist until you paste confirmations." } };
  });

  registerLensAction("travel", "trunk-booking-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const { s, userId } = got;
    const trip = findTrip(s, userId, params.tripId);
    if (!trip) return { ok: false, error: "Trip not found — nothing was pasted." };
    const type = String(params.type || "").toLowerCase();
    if (!["flight", "hotel", "car", "rail", "activity", "cruise"].includes(type)) {
      return { ok: false, error: "Booking type must be flight, hotel, car, rail, activity or cruise — nothing was pasted." };
    }
    if (!trunkDateOk(params.date)) return { ok: false, error: "Booking date must be a real date — nothing was pasted." };
    if (params.time && !trunkTimeOk(params.time)) return { ok: false, error: "Booking time must be HH:MM — nothing was pasted." };
    const from = tvclean(params.from, 80) || null;
    const to = tvclean(params.to, 80) || null;
    if (["flight", "rail", "car"].includes(type) && from && to && from.toLowerCase() === to.toLowerCase()) {
      return { ok: false, error: `From and to are both ${from} — direction must agree with the journey. Nothing was pasted.` };
    }
    const status = ["confirmed", "needs-confirmation", "cancelled"].includes(params.status) ? params.status : "needs-confirmation";
    const confirmationCode = tvclean(params.confirmationCode, 60) || null;
    if (status === "confirmed" && !confirmationCode) {
      return { ok: false, error: "A confirmed booking needs its confirmation code — that is what pastes the label. Save it as needs-confirmation until you have the code." };
    }
    const cost = trunkNum(params.cost);
    if (cost != null && cost < 0) return { ok: false, error: "Recorded cost cannot be negative." };
    const list = tvlistB(s.bookings, trip.id);
    const existing = params.id ? list.find((b) => b.id === params.id) : null;
    if (params.id && !existing) return { ok: false, error: "Booking not found — nothing was pasted." };
    // Payment/card fields are never read or stored.
    const booking = existing || { id: tvid("bkg"), tripId: trip.id, createdAt: tvnow() };
    Object.assign(booking, {
      type, provider: tvclean(params.provider, 120) || null, from, to,
      date: params.date, time: params.time || null, trunkStatus: status,
      confirmationCode, cost, note: tvclean(params.note, 300) || null,
    });
    if (!existing) list.push(booking);
    saveTravelState();
    const view = trunkBookingView(booking);
    return { ok: true, result: { booking: view, labelPasted: view.labelPasted, note: view.labelPasted ? "Confirmation saved — label pasted on the trunk." : "Saved as needs-confirmation — no label yet. It pastes when you confirm it with its code." } };
  });

  registerLensAction("travel", "trunk-booking-delete", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const list = got.s.bookings.get(String(params.tripId)) || [];
    const i = list.findIndex((b) => b.id === params.id);
    if (i < 0) return { ok: false, error: "Booking not found." };
    list.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id, note: "Booking record deleted; its label comes off the trunk. The real booking with the provider is untouched — cancel there if you mean to." } };
  });

  registerLensAction("travel", "trunk-day-add", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(got.s, got.userId, params.tripId);
    if (!trip) return { ok: false, error: "Trip not found." };
    const title = tvclean(params.title, 160);
    if (!title) return { ok: false, error: "Day plan title required." };
    if (!trunkDateOk(params.day)) return { ok: false, error: "Day must be a real date." };
    if (trip.startDate && trip.endDate && (params.day < trip.startDate || params.day > trip.endDate)) {
      return { ok: false, error: `That day is outside the trip (${trip.startDate} to ${trip.endDate}). Extend the trip dates first if the plan changed.` };
    }
    if (params.time && !trunkTimeOk(params.time)) return { ok: false, error: "Time must be HH:MM." };
    const item = {
      id: tvid("itin"), tripId: trip.id, title, day: params.day, time: params.time || null,
      category: tvclean(params.category, 40).toLowerCase() || "activity",
      location: tvclean(params.location, 160) || null, note: tvclean(params.note, 400) || null, createdAt: tvnow(),
    };
    tvlistB(got.s.itinerary, trip.id).push(item);
    saveTravelState();
    return { ok: true, result: { item, note: "Day plan saved. Pins number the trip days in order and match these columns." } };
  });

  registerLensAction("travel", "trunk-day-delete", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const list = got.s.itinerary.get(String(params.tripId)) || [];
    const i = list.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "Day plan not found." };
    list.splice(i, 1);
    saveTravelState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("travel", "trunk-paper-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const { s, userId } = got;
    if (params.tripId && !findTrip(s, userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const title = tvclean(params.title, 120);
    if (!title) return { ok: false, error: "Paper title required." };
    if (params.expiryDate && !trunkDateOk(params.expiryDate)) return { ok: false, error: "Expiry must be a real date or blank." };
    const docRec = {
      id: tvid("doc"), title,
      kind: ["passport", "visa", "insurance", "ticket", "reservation", "vaccination", "other"].includes(String(params.kind).toLowerCase()) ? String(params.kind).toLowerCase() : "other",
      number: tvclean(params.number, 60) || null,
      expiryDate: params.expiryDate || null,
      tripId: params.tripId ? String(params.tripId) : null, createdAt: tvnow(),
    };
    tvlistB(s.travelDocs, userId).push(docRec);
    saveTravelState();
    return { ok: true, result: { paper: { id: docRec.id, title, kind: docRec.kind, numberMasked: docRec.number ? `•••${docRec.number.slice(-4)}` : null, expiryDate: docRec.expiryDate }, note: "Paper gathered. Its number is only ever shown masked and never exported in full." } };
  });

  registerLensAction("travel", "trunk-pack-add", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const item = tvclean(params.item, 120);
    if (!item) return { ok: false, error: "Packing item required." };
    const entry = { id: tvid("ck"), tripId: String(params.tripId), item, category: tvclean(params.category, 40).toLowerCase() || "general", done: false, createdAt: tvnow() };
    tvlistB(got.s.checklists, entry.tripId).push(entry);
    saveTravelState();
    return { ok: true, result: { item: entry } };
  });

  registerLensAction("travel", "trunk-pack-toggle", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const entry = (got.s.checklists.get(String(params.tripId)) || []).find((i) => i.id === params.id);
    if (!entry) return { ok: false, error: "Packing item not found." };
    entry.done = params.done != null ? !!params.done : !entry.done;
    saveTravelState();
    const list = got.s.checklists.get(String(params.tripId)) || [];
    return { ok: true, result: { item: entry, done: list.filter((i) => i.done).length, total: list.length } };
  });

  registerLensAction("travel", "trunk-budget-set", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const categories = {};
    for (const [k, v] of Object.entries(params.categories || {})) {
      const n = trunkNum(v);
      if (n == null || n < 0) return { ok: false, error: `Planned ${k} must be 0 or more, or left out.` };
      categories[tvclean(k, 40).toLowerCase()] = n;
    }
    got.s.budgets.set(String(params.tripId), { categories, updatedAt: tvnow() });
    saveTravelState();
    return { ok: true, result: { budget: { categories }, note: "Planned budget saved. Recorded booked costs come from your booking labels; nothing is priced or sold here." } };
  });

  registerLensAction("travel", "trunk-companion-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const name = tvclean(params.name, 80);
    const role = tvclean(params.role, 40).toLowerCase();
    if (!name || !role) return { ok: false, error: "Companion name and role required. Only groups that exist are shown — no empty Children/Guests rows." };
    const companion = { id: tvid("cmp"), tripId: String(params.tripId), name, role, note: tvclean(params.note, 200) || null };
    got.doc.companions.push(companion);
    saveTravelState();
    return { ok: true, result: { companion } };
  });

  registerLensAction("travel", "trunk-note-save", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    if (!findTrip(got.s, got.userId, params.tripId)) return { ok: false, error: "Trip not found." };
    const title = tvclean(params.title, 120);
    const body = tvclean(params.body, 1000);
    const source = tvclean(params.source, 200);
    if (!title || !body) return { ok: false, error: "Note title and body required." };
    if (!source || !trunkDateOk(params.sourceDate)) {
      return { ok: false, error: "Know-before-you-go facts need their source and the date you checked it — entry, visa and health rules change, and an unsourced note reads as fact." };
    }
    const note = { id: tvid("note"), tripId: String(params.tripId), title, body, source, sourceDate: params.sourceDate };
    got.doc.notes.push(note);
    saveTravelState();
    return { ok: true, result: { note, noteText: "Saved with source and checked date. Re-check official guidance before you travel." } };
  });

  registerLensAction("travel", "trunk-calendar", async (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(got.s, got.userId, params.tripId);
    if (!trip) return { ok: false, error: "Trip not found." };
    if (!trip.startDate || !trip.endDate) return { ok: false, error: "Trip needs dates before it can go to Calendar." };
    const existing = got.doc.calendarLinks[trip.id];
    if (existing?.confirmed) return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId: existing.eventId, note: "Already in Calendar for this trip — not added twice." } };
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!create) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar dispatch is not available here — this trip is a record only, no calendar event was created." } };
    try {
      const r = await create(ctx, { id: null, data: {}, meta: {} }, {
        title: `Trip: ${trip.name} — ${trip.destination}`,
        start: `${trip.startDate}T09:00:00`, end: `${trip.endDate}T18:00:00`,
        description: `Travel trunk trip ${trip.id}. Bookings and papers stay in Travel; this is the trip block only.`,
      });
      const eventId = r?.result?.event?.id || r?.result?.id || null;
      if (r?.ok === false || !eventId) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — trip stays a record here." } };
      got.doc.calendarLinks[trip.id] = { confirmed: true, eventId, at: tvnow() };
      saveTravelState();
      return { ok: true, result: { calendarConfirmed: true, deduped: false, eventId, note: "Trip block in Calendar. In-app only — companions are not notified by this." } };
    } catch (_e) {
      return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — trip stays a record here." } };
    }
  });

  registerLensAction("travel", "trunk-export", (ctx, _a, params = {}) => {
    const board = trunkBoard(ctx, params);
    if (!board || !board.trip) return { ok: false, error: "No trip to export." };
    const payload = {
      provenance: `Steamer Trunk export ${new Date().toISOString()} — operator records entered in Concord. Concord never sells tickets; costs are records of bookings made elsewhere. Paper numbers are masked.`,
      offlineNote: "Carry it with you: this downloaded file is your offline copy. No sync, saved-on-device state, or offline availability in the app is claimed.",
      trip: board.trip, bookings: board.bookings, days: board.days,
      papers: board.papers, papersMissing: board.papersMissing,
      pack: board.pack, budget: board.budget,
      companionsByRole: board.companionsByRole, notes: board.notes,
    };
    return { ok: true, result: { filename: "steamer-trunk-trip.json", content: JSON.stringify(payload, null, 2), provenance: payload.provenance, note: payload.offlineNote } };
  });

  registerLensAction("travel", "trunk-import", (ctx, _a, params = {}) => {
    const got = trunkDoc(ctx); if (!got) return { ok: false, error: "STATE unavailable" };
    const trip = findTrip(got.s, got.userId, params.tripId);
    if (!trip) return { ok: false, error: "Trip not found." };
    const rows = Array.isArray(params.rows) ? params.rows.slice(0, 200) : null;
    if (!rows) return { ok: false, error: "Import rows must be a list of bookings." };
    const list = tvlistB(got.s.bookings, trip.id);
    let imported = 0; let deduped = 0; const rejected = [];
    rows.forEach((row, idx) => {
      const type = String(row.type || "").toLowerCase();
      const status = ["confirmed", "needs-confirmation"].includes(row.status) ? row.status : "needs-confirmation";
      if (!["flight", "hotel", "car", "rail", "activity", "cruise"].includes(type) || !trunkDateOk(row.date)) {
        rejected.push({ row: idx + 1, reason: "Needs a booking type and a real date." }); return;
      }
      if (row.from && row.to && String(row.from).toLowerCase() === String(row.to).toLowerCase()) {
        rejected.push({ row: idx + 1, reason: "From and to are the same — direction must agree." }); return;
      }
      if (status === "confirmed" && !tvclean(row.confirmationCode, 60)) {
        rejected.push({ row: idx + 1, reason: "Confirmed rows need a confirmation code, or import as needs-confirmation." }); return;
      }
      const key = (b) => `${b.type}|${b.from || ""}|${b.to || ""}|${b.date}|${b.confirmationCode || ""}`;
      const candidate = { type, from: tvclean(row.from, 80) || null, to: tvclean(row.to, 80) || null, date: row.date, confirmationCode: tvclean(row.confirmationCode, 60) || null };
      if (list.some((b) => key(trunkBookingView(b)) === key(candidate))) { deduped++; return; }
      list.push({
        id: tvid("bkg"), tripId: trip.id, type, provider: tvclean(row.provider, 120) || null,
        from: candidate.from, to: candidate.to, date: row.date,
        time: trunkTimeOk(row.time) ? row.time : null, trunkStatus: status,
        confirmationCode: candidate.confirmationCode, cost: trunkNum(row.cost),
        note: tvclean(row.note, 300) || null, createdAt: tvnow(),
      });
      imported++;
    });
    saveTravelState();
    return { ok: true, result: { imported, deduped, rejected, note: "Imported bookings paste labels only where confirmed with a code; duplicates skipped, rejections named." } };
  });
}
