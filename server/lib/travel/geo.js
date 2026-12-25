// server/lib/travel/geo.js
//
// Where things are and what the clock says there. Airports come from OurAirports
// (public domain) and countries from mledoze/countries (ODbL, credited on screen
// and in docs/LICENSING.md).
import { readFileSync } from "node:fs";
import tzlookup from "tz-lookup";
import { momentOf } from "../handoff/read.js";

const load = (f) => JSON.parse(readFileSync(new URL(`./${f}`, import.meta.url), "utf8"));
const AIRPORTS = load("airports.json");
const COUNTRIES = load("countries.json");

export const zoneAt = (lat, lng) => { try { return tzlookup(lat, lng); } catch { return null; } };

/** The airport a piece of text names by its code: "LIS", "Lisbon (LIS)" or "LIS Lisbon". A place without a code is not guessed at. */
export function airport(text) {
  const t = String(text || "").trim();
  const code = /^[a-z]{3}$/i.test(t) ? t.toUpperCase() : t.match(/\(([A-Z]{3})\)/)?.[1] || t.match(/^([A-Z]{3})\b/)?.[1];
  const a = code && AIRPORTS[code];
  return a ? { code, name: a[0], city: a[1], country: a[2], lat: a[3], lng: a[4], tz: zoneAt(a[3], a[4]) } : null;
}
export function country(cc) {
  const c = COUNTRIES[String(cc || "").toUpperCase()];
  return c ? { code: String(cc).toUpperCase(), name: c[0], money: c[1].map(([code, name, symbol]) => ({ code, name, symbol })), languages: c[2], calling: c[3] || null, drives: c[4], capital: c[5] || null } : null;
}
const rad = (d) => (d * Math.PI) / 180;
export function kmBetween(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)));
}
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The moment a clock on the wall in `tz` reads this, in milliseconds. Null when the time or the zone isn't known. */
export function momentAt(day, time, tz) { if (!day || !time || !tz) return null; try { return Date.parse(momentOf(`${day}T${time}`, tz)); } catch { return null; } }
/** How many hours ahead of `home` a place's clock is on a day. */
export function hoursAhead(tz, home, day) {
  const a = momentAt(day, "12:00", home), b = momentAt(day, "12:00", tz);
  return a == null || b == null ? null : (a - b) / 3_600_000;
}
/**
 * A flight's landing day when the ticket gives only the two clock times: the first
 * day on which it could have flown that far. Null when either place or time is unknown.
 */
export function landingDay({ date, time, endTime, a, b }) {
  if (!a || !b) return null;
  const left = momentAt(date, time, a.tz); if (left == null) return null;
  const least = (kmBetween(a, b) / 1150) * 3_600_000;
  for (const n of [-1, 0, 1, 2]) { const at = momentAt(addDays(date, n), endTime, b.tz); if (at != null && at - left >= Math.max(least, 600_000)) return addDays(date, n); }
  return null;
}
/** By two-letter code or by name, "JP" or "japan". */
export function countryNamed(text) {
  const t = String(text || "").trim(), q = t.toLowerCase(), cc = t.length === 2 && COUNTRIES[t.toUpperCase()] ? t.toUpperCase() : Object.keys(COUNTRIES).find((k) => COUNTRIES[k][0].toLowerCase() === q);
  return cc ? country(cc) : null;
}
