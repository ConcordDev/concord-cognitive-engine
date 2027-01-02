// A shop's waiting list: who wants a time that is taken, and who has been told that one opened.
//
// Nobody is ever booked from here. When a time opens, one person is told and has an hour to
// say yes before the next one is; their yes goes through requestBooking like any other. The time
// isn't held for them meanwhile, and the message says so.
import crypto from "node:crypto";
import { addDays, localNow, secondsAt } from "./ops-days.js";
import { freeTimes, servicesOf } from "./ops-booking.js";

export const WAITLIST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_waitlist (
    wait_id        TEXT PRIMARY KEY,
    business_id    TEXT NOT NULL,
    customer_id    TEXT NOT NULL,
    service_id     TEXT NOT NULL,
    days_json      TEXT,
    from_min       INTEGER NOT NULL DEFAULT 0,
    to_min         INTEGER NOT NULL DEFAULT 1440,
    near_min       INTEGER,
    passed_json    TEXT NOT NULL DEFAULT '[]',
    state          TEXT NOT NULL CHECK (state IN ('waiting', 'offered', 'done', 'left')),
    offered_day    TEXT,
    offered_minute INTEGER,
    offered_until  INTEGER,
    ends_at        INTEGER NOT NULL,
    checked_at     INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    changed_at     INTEGER NOT NULL
  );
  -- One place in the line per person and service.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_waitlist_one ON ops_waitlist(customer_id, service_id) WHERE state IN ('waiting', 'offered');
  CREATE INDEX IF NOT EXISTS idx_ops_waitlist_line ON ops_waitlist(business_id, created_at) WHERE state IN ('waiting', 'offered');
  CREATE INDEX IF NOT EXISTS idx_ops_waitlist_ends ON ops_waitlist(ends_at);
`;

export const ANY_DAY = 21; // days ahead, for someone who will take any day
const ANSWER_IN = 3600, CHECK_EVERY = 60;
const MOST = 3; // lines one customer can stand in at one shop
const AWAKE = [8 * 60, 21 * 60]; // nobody is written to at night
const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());
const nowSec = (deps) => Math.floor(nowMs(deps) / 1000);
const daysOf = (w) => (w.days_json ? JSON.parse(w.days_json) : null);

/** The days somebody would still take, from today on, without the ones they let go by. */
function daysLeft(w, today) {
  const passed = new Set(JSON.parse(w.passed_json));
  const all = daysOf(w) || Array.from({ length: ANY_DAY + 1 }, (_, i) => addDays(today, i)).filter((d) => d <= w.last);
  return all.filter((d) => d >= today && !passed.has(d));
}

/**
 * Stand in line. Asking again for the same service changes what they wait for and keeps their place.
 * @param {{ service: object, days?: string[] | null, part?: [number, number] | null, near?: number | null }} want `days` null is any day
 */
export function joinWaitlist(db, business, customer, { service, days = null, part = null, near = null }, deps = {}) {
  const tz = business.config.timezone, now = nowSec(deps), today = localNow(tz, nowMs(deps)).day, last = days?.length ? [...days].sort().at(-1) : addDays(today, ANY_DAY);
  const [from, to] = near === null ? part || [0, 1440] : [Math.max(0, near - 60), Math.min(1440, near + 61)];
  return db.transaction(() => {
    const had = db.prepare(`SELECT * FROM ops_waitlist WHERE customer_id = ? AND service_id = ? AND state IN ('waiting', 'offered')`).get(customer.customer_id, service.service_id);
    if (!had && db.prepare(`SELECT COUNT(*) AS n FROM ops_waitlist WHERE customer_id = ? AND state IN ('waiting', 'offered')`).get(customer.customer_id).n >= MOST) return { ok: false, error: "too_many" };
    const row = { id: had?.wait_id || `wait_${crypto.randomBytes(12).toString("hex")}`, business: business.business_id, customer: customer.customer_id, service: service.service_id, days: days?.length ? JSON.stringify([...days].sort()) : null, from, to, near, ends: secondsAt(tz, addDays(last, 1), 0), now };
    if (had) db.prepare("UPDATE ops_waitlist SET days_json = @days, from_min = @from, to_min = @to, near_min = @near, passed_json = '[]', state = 'waiting', offered_until = NULL, ends_at = @ends, checked_at = 0, changed_at = @now WHERE wait_id = @id").run({ days: row.days, from, to, near, ends: row.ends, now, id: row.id });
    else db.prepare("INSERT INTO ops_waitlist (wait_id, business_id, customer_id, service_id, days_json, from_min, to_min, near_min, state, ends_at, created_at, changed_at) VALUES (@id, @business, @customer, @service, @days, @from, @to, @near, 'waiting', @ends, @now, @now)").run(row);
    return { ok: true, again: !!had, wait: db.prepare("SELECT * FROM ops_waitlist WHERE wait_id = ?").get(row.id) };
  }).immediate();
}

/** Everyone in line at a shop, first come first, with the service's name. */
export const waitingAt = (db, businessId, deps = {}) => db.prepare(`SELECT w.*, s.name AS service, c.name, c.phone, c.email FROM ops_waitlist w JOIN ops_services s ON s.service_id = w.service_id JOIN ops_customers c ON c.customer_id = w.customer_id WHERE w.business_id = ? AND w.state IN ('waiting', 'offered') AND w.ends_at > ? ORDER BY w.created_at, w.rowid`).all(businessId, nowSec(deps));
export const waitsOf = (db, customerId, deps = {}) => db.prepare(`SELECT w.*, s.name AS service FROM ops_waitlist w JOIN ops_services s ON s.service_id = w.service_id WHERE w.customer_id = ? AND w.state IN ('waiting', 'offered') AND w.ends_at > ? ORDER BY w.created_at, w.rowid`).all(customerId, nowSec(deps));
/** Out of the line, for one service or for all. Returns how many lines they were in. */
export const leaveWaitlist = (db, customerId, serviceId = null, state = "left", deps = {}) => db.prepare(`UPDATE ops_waitlist SET state = ?, offered_until = NULL, changed_at = ? WHERE customer_id = ? AND state IN ('waiting', 'offered') AND (? IS NULL OR service_id = ?)`).run(state, nowSec(deps), customerId, serviceId, serviceId).changes;

/** They let an offered day go by. True while there is another day to wait for. */
export function passOn(db, business, waitId, deps = {}) {
  const w = db.prepare("SELECT * FROM ops_waitlist WHERE wait_id = ? AND state = 'offered'").get(waitId);
  if (!w) return false;
  const today = localNow(business.config.timezone, nowMs(deps)).day, last = localNow(business.config.timezone, (w.ends_at - 1) * 1000).day;
  const passed = JSON.stringify([...new Set([...JSON.parse(w.passed_json), w.offered_day])]), more = daysLeft({ ...w, passed_json: passed, last }, today).length > 0;
  db.prepare("UPDATE ops_waitlist SET state = ?, passed_json = ?, offered_until = NULL, changed_at = ? WHERE wait_id = ?").run(more ? "waiting" : "done", passed, nowSec(deps), waitId);
  return more;
}

/**
 * Look for times that opened, and give each to the first in line who can take it. `tell` writes
 * the message; when it says it couldn't, the next person gets the chance.
 * Every shop is looked at once a minute, so it doesn't matter why a time opened.
 */
export function waitlistClock(db, { shopOf, tell }, deps = {}) {
  const now = nowSec(deps); let told = 0;
  db.prepare("UPDATE ops_waitlist SET state = 'done', offered_until = NULL, changed_at = ? WHERE state IN ('waiting', 'offered') AND ends_at <= ?").run(now, now);
  const shops = db.prepare("SELECT DISTINCT business_id FROM ops_waitlist WHERE state IN ('waiting', 'offered') AND checked_at <= ? LIMIT 20").all(now - CHECK_EVERY);
  for (const { business_id: id } of shops) {
    db.transaction(() => {
      db.prepare("UPDATE ops_waitlist SET checked_at = ? WHERE business_id = ? AND state IN ('waiting', 'offered')").run(now, id);
      const business = shopOf(id); if (!business) return;
      const tz = business.config.timezone, { day: today, minute } = localNow(tz, nowMs(deps));
      for (const w of db.prepare("SELECT wait_id FROM ops_waitlist WHERE business_id = ? AND state = 'offered' AND offered_until <= ?").all(id, now)) passOn(db, business, w.wait_id, deps);
      if (minute < AWAKE[0] || minute >= AWAKE[1]) return;
      const services = new Map(servicesOf(db, id).map((s) => [s.service_id, s])), seen = new Map();
      const free = (minutes, day) => { const k = `${minutes} ${day}`; if (!seen.has(k)) seen.set(k, freeTimes(db, business, { minutes, day }, deps)); return seen.get(k); };
      // Times somebody else is thinking about right now.
      const busy = db.prepare("SELECT offered_day AS day, offered_minute AS minute, service_id FROM ops_waitlist WHERE business_id = ? AND state = 'offered'").all(id).map((o) => ({ ...o, minutes: services.get(o.service_id)?.minutes || 0 }));
      for (const w of db.prepare("SELECT * FROM ops_waitlist WHERE business_id = ? AND state = 'waiting' ORDER BY created_at, rowid LIMIT 200").all(id)) {
        const service = services.get(w.service_id); if (!service) continue;
        w.last = localNow(tz, (w.ends_at - 1) * 1000).day;
        for (const day of daysLeft(w, today)) {
          const fits = free(service.minutes, day).filter((t) => t >= w.from_min && t < w.to_min && !busy.some((b) => b.day === day && b.minute < t + service.minutes && b.minute + b.minutes > t));
          if (!fits.length) continue;
          const at = w.near_min === null ? fits[0] : fits.reduce((a, b) => (Math.abs(b - w.near_min) < Math.abs(a - w.near_min) ? b : a));
          const until = Math.min(now + ANSWER_IN, secondsAt(tz, day, at));
          if (!tell(business, w, { service, day, minute: at }, deps)) break;
          db.prepare("UPDATE ops_waitlist SET state = 'offered', offered_day = ?, offered_minute = ?, offered_until = ?, changed_at = ? WHERE wait_id = ?").run(day, at, until, now, w.wait_id);
          busy.push({ day, minute: at, minutes: service.minutes }); told += 1; break;
        }
      }
    }).immediate();
  }
  return told;
}
