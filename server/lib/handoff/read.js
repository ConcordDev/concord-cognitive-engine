// server/lib/handoff/read.js
//
// What every passport reads with: a person's stored records in each app, and
// days, times and money as people write them.

export const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const moneyText = (n, currency) => cents(n).toLocaleString("en-US", { style: "currency", currency: currency || "USD" });
export const usd = (n) => moneyText(n);
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (d) => DAY.test(d || "") && !Number.isNaN(Date.parse(d)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

const lens = (name) => globalThis._concordSTATE?.[name];
/** One store of one app, for one person, oldest first. */
export const rows = (app, store, userId) => { const v = lens(app)?.[store]?.get?.(userId); return v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : []; };
export const customers = (userId) => rows("tradesLens", "customers", userId);
export const projects = (userId) => rows("projectsLens", "projects", userId).filter((p) => !p.archived);
export const bookCurrency = (userId) => lens("accountingLens")?.daybookSettings?.get?.(userId)?.currency || null;

const said = (iso, more) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...more }); };
/** "2027-01-05T09:00" as people read it. The stored time is the job's own wall clock, so no zone is applied. */
export const wallText = (wall) => { const at = String(wall).slice(0, 16); return said(`${at}:00Z`, { hour: "numeric", ...(at.endsWith(":00") ? {} : { minute: "2-digit" }) }); };
/** "2027-01-05" as people read it. */
export const dayText = (day) => said(`${String(day).slice(0, 10)}T00:00:00Z`, String(day).slice(0, 4) === String(new Date().getUTCFullYear()) ? {} : { year: "numeric" });

/** The wall clock in `tz` at a moment, as "2027-01-05T09:00". */
export function wallAt(iso, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** The moment a clock on the wall in `tz` reads this, in milliseconds. Null when the time or the zone isn't known. */
export function momentAt(day, time, tz) { if (!day || !time || !tz) return null; try { return Date.parse(momentOf(`${day}T${time}`, tz)); } catch { return null; } }

/** The moment a wall clock in `tz` reads `wall`. */
export function momentOf(wall, tz) {
  const want = Date.parse(`${wall.slice(0, 16)}:00Z`);
  let at = want;
  // Twice, because the first guess can land on the other side of a clock change.
  for (let i = 0; i < 2; i++) at += want - Date.parse(`${wallAt(new Date(at).toISOString(), tz)}:00Z`);
  return new Date(at).toISOString();
}
/** A wall clock as Calendar keeps it: the exact moment when the zone is known, the bare clock time when it isn't. */
export function eventTime(wall, tz) { try { return tz ? momentOf(wall, tz) : wall; } catch { return wall; } }
/** The day an event is on. An all-day event is a date, not a moment, so no zone moves it. */
export const eventDay = (e) => (e.allDay ? String(e.start) : wallAt(e.start, e.tz)).slice(0, 10);

const link = (product, kind, id) => (id ? `${product}.${kind}:${id}` : null);
export const ref = link;
export const sourceRef = (r) => (r?.source?.product ? link(r.source.product, r.source.kind, r.source.id) : null);
/** Text with the marks and tags of a page taken off. */
export const plain = (t) => String(t || "").replace(/<[^>]+>/g, " ").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
