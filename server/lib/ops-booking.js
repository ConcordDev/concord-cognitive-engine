// Bookings for a client's shop: what it offers, which times are free, and who has them.
//
// Two people can never hold the same time. Every booking takes a row per five minutes in
// ops_booking_cells, whose primary key is the shop, the place (a bay, a chair, a crew) and the
// moment. The database refuses the second one, however many ask at once.
//
// A booking is "held" while the owner decides, then "booked" or "declined". Asking to move a
// booked job holds the new time beside the old one, which stays theirs until the owner says yes.
// Each change of state names the state it starts from, so a second yes, or a yes after a no, does nothing.
import crypto from "node:crypto";
import { addDays, localNow, secondsAt, weekdayOf } from "./ops-days.js";
import { shopBookings } from "./ops-shop-bookings.js";
import { readHours, validTimezone } from "./ops-shop-clock.js";
import { specialDays } from "./ops-special-days.js";

export const BOOKING_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_services (
    service_id  TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    name        TEXT NOT NULL,
    minutes     INTEGER NOT NULL,
    price       TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_services_name ON ops_services(business_id, lower(name));
  CREATE TABLE IF NOT EXISTS ops_booking_rules (
    business_id TEXT PRIMARY KEY,
    mode        TEXT NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'ask', 'auto')),
    places      INTEGER NOT NULL DEFAULT 1,
    gap_min     INTEGER NOT NULL DEFAULT 0,
    notice_min  INTEGER NOT NULL DEFAULT 120,
    ahead_days  INTEGER NOT NULL DEFAULT 60,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_bookings (
    booking_id  TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    customer_id TEXT,
    ref         INTEGER NOT NULL,
    service     TEXT NOT NULL,
    minutes     INTEGER NOT NULL,
    price       TEXT,
    day         TEXT NOT NULL,
    minute      INTEGER NOT NULL,
    start_at    INTEGER NOT NULL,
    end_at      INTEGER NOT NULL,
    place       INTEGER NOT NULL,
    state       TEXT NOT NULL CHECK (state IN ('held', 'booked', 'declined', 'cancelled', 'expired', 'moved')),
    held_until  INTEGER,
    name        TEXT,
    phone       TEXT,
    email       TEXT,
    note        TEXT,
    request_key TEXT NOT NULL,
    replaces    TEXT,
    reminded    INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    changed_at  INTEGER NOT NULL,
    UNIQUE (business_id, ref),
    UNIQUE (business_id, request_key)
  );
  CREATE INDEX IF NOT EXISTS idx_ops_bookings_when ON ops_bookings(business_id, start_at);
  CREATE INDEX IF NOT EXISTS idx_ops_bookings_customer ON ops_bookings(customer_id) WHERE customer_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_bookings_replaces ON ops_bookings(replaces) WHERE replaces IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_ops_bookings_remind ON ops_bookings(start_at) WHERE state = 'booked' AND reminded < 3;
  CREATE INDEX IF NOT EXISTS idx_ops_bookings_held ON ops_bookings(held_until) WHERE state = 'held';
  -- The five-minute stretches that are taken. The key is what makes a double booking impossible.
  CREATE TABLE IF NOT EXISTS ops_booking_cells (
    business_id TEXT NOT NULL,
    place       INTEGER NOT NULL,
    cell        INTEGER NOT NULL,
    booking_id  TEXT NOT NULL,
    PRIMARY KEY (business_id, place, cell)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS idx_ops_booking_cells_booking ON ops_booking_cells(booking_id);
  -- What a customer has picked so far, while they are still choosing.
  CREATE TABLE IF NOT EXISTS ops_booking_drafts (
    customer_id  TEXT PRIMARY KEY,
    business_id  TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at   INTEGER NOT NULL
  );
`;

const CELL = 300; // seconds
const STEP = 30; // minutes between the start times offered
const HOLD_FOR = 24 * 3600;
const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());
const nowSec = (deps) => Math.floor(nowMs(deps) / 1000);
const no = (error, extra = {}) => ({ ok: false, error, ...extra });
const DEFAULTS = { mode: "off", places: 1, gap_min: 0, notice_min: 120, ahead_days: 60 };
const LIMITS = { places: [1, 20], gap_min: [0, 240], notice_min: [0, 20160], ahead_days: [1, 365] };
const MAX_SERVICES = 40;

// ── What the shop offers ────────────────────────────────────────────────────

export const servicesOf = (db, businessId) => db.prepare("SELECT service_id, name, minutes, price FROM ops_services WHERE business_id = ? ORDER BY created_at, rowid").all(businessId);
export const rulesOf = (db, businessId) => db.prepare("SELECT mode, places, gap_min, notice_min, ahead_days FROM ops_booking_rules WHERE business_id = ?").get(businessId) || { ...DEFAULTS };

/** Add a service, or change one with the same name. Null when it can't be used. */
export function saveService(db, businessId, { name, minutes, price = null }, deps = {}) {
  const called = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80), long = Math.round(Number(minutes));
  if (!/\p{L}/u.test(called) || !(long >= 5 && long <= 1440)) return null;
  const cost = price ? String(price).replace(/\s+/g, " ").trim().slice(0, 60) || null : null;
  return db.transaction(() => {
    const had = db.prepare("SELECT service_id FROM ops_services WHERE business_id = ? AND lower(name) = lower(?)").get(businessId, called);
    if (had) db.prepare("UPDATE ops_services SET name = ?, minutes = ?, price = COALESCE(?, price) WHERE service_id = ?").run(called, long, cost, had.service_id);
    else if (servicesOf(db, businessId).length >= MAX_SERVICES) return null;
    else db.prepare("INSERT INTO ops_services (service_id, business_id, name, minutes, price, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(`svc_${crypto.randomBytes(8).toString("hex")}`, businessId, called, long, cost, nowSec(deps));
    return db.prepare("SELECT service_id, name, minutes, price FROM ops_services WHERE business_id = ? AND lower(name) = lower(?)").get(businessId, called);
  }).immediate();
}
export const dropService = (db, businessId, serviceId) => db.prepare("DELETE FROM ops_services WHERE business_id = ? AND service_id = ?").run(businessId, serviceId).changes === 1;

/** Change some of the rules; the rest stay. Null when a value is out of range. */
export function setRules(db, businessId, change, deps = {}) {
  const next = { ...rulesOf(db, businessId) };
  for (const [k, v] of Object.entries(change)) {
    if (v === undefined) continue;
    if (k === "mode" ? !["off", "ask", "auto"].includes(v) : !LIMITS[k] || !Number.isInteger(v) || v < LIMITS[k][0] || v > LIMITS[k][1]) return null;
    next[k] = v;
  }
  db.prepare(`INSERT INTO ops_booking_rules (business_id, mode, places, gap_min, notice_min, ahead_days, updated_at) VALUES (@id, @mode, @places, @gap_min, @notice_min, @ahead_days, @now)
    ON CONFLICT (business_id) DO UPDATE SET mode = @mode, places = @places, gap_min = @gap_min, notice_min = @notice_min, ahead_days = @ahead_days, updated_at = @now`).run({ ...next, id: businessId, now: nowSec(deps) });
  return next;
}

/** What still stops this shop from taking bookings: [] when nothing does. */
export function missingForBooking(db, business) {
  return [
    !validTimezone(business.config?.timezone) && "timezone",
    !readHours(business.hours) && "hours",
    !servicesOf(db, business.business_id).length && "services",
  ].filter(Boolean);
}
/** Is this shop's agent taking bookings? */
export const takesBookings = (db, business) => rulesOf(db, business.business_id).mode !== "off" && !missingForBooking(db, business).length;

// ── Free times ──────────────────────────────────────────────────────────────

/** When the shop is open on a day, in minutes. */
function openStretches(db, business, day) {
  const changed = specialDays(db, business.business_id, day).find((s) => s.day === day);
  if (changed) return changed.open_min === null ? [] : [[changed.open_min, changed.close_min]];
  return readHours(business.hours)?.[weekdayOf(day)] || [];
}

/** Is the shop open at all on a day? */
export const opensOn = (db, business, day) => openStretches(db, business, day).length > 0;

/** Jobs on the shop's public booking page, which are kept elsewhere, as [from, to] in seconds. */
function pageJobs(business) {
  const { bookings } = shopBookings(business);
  return bookings.map((b) => {
    const [h, m] = String(b.time || "").split(":").map(Number), from = secondsAt(business.config.timezone, b.date, h * 60 + m);
    return [from, from + (Number(b.duration) || 0) * 60];
  }).filter(([a, b]) => b > a);
}

const cellsIn = (from, to) => { const out = []; for (let c = Math.floor(from / CELL); c * CELL < to; c += 1) out.push(c); return out; };

/** The first place free from `from` to `to`, or null. `except` is a booking being moved. */
function freePlace(db, business, rules, jobs, from, to, except = "") {
  const elsewhere = jobs.filter(([a, b]) => a < to && b > from).length;
  const taken = new Set(db.prepare("SELECT DISTINCT place FROM ops_booking_cells WHERE business_id = ? AND cell >= ? AND cell < ? AND booking_id != ?")
    .all(business.business_id, Math.floor(from / CELL), Math.ceil(to / CELL), except).map((r) => r.place));
  const free = [];
  for (let p = 1; p <= rules.places; p += 1) if (!taken.has(p)) free.push(p);
  // A job on the page isn't tied to a place, so it uses up one of the free ones.
  return free.length > elsewhere ? free[0] : null;
}

/** Why a time can't be booked, whoever has it: null when it may be. */
function wrongTime(db, business, rules, { day, minute, minutes }, deps) {
  const tz = business.config.timezone, now = nowSec(deps), at = secondsAt(tz, day, minute);
  if (at <= now) return "past";
  if (at < now + rules.notice_min * 60) return "too_soon";
  if (day > addDays(localNow(tz, nowMs(deps)).day, rules.ahead_days)) return "too_far";
  return openStretches(db, business, day).some(([open, close]) => minute >= open && minute + minutes <= close) ? null : "closed";
}

/**
 * Start times free on one day.
 * @returns {number[]} minutes after midnight at the shop
 */
export function freeTimes(db, business, { minutes, day, except = "" }, deps = {}) {
  const rules = rulesOf(db, business.business_id), tz = business.config.timezone, jobs = pageJobs(business), out = [];
  for (const [open, close] of openStretches(db, business, day)) {
    for (let t = open; t + minutes <= close; t += STEP) {
      if (wrongTime(db, business, rules, { day, minute: t, minutes }, deps)) continue;
      const from = secondsAt(tz, day, t);
      if (freePlace(db, business, rules, jobs, from, from + (minutes + rules.gap_min) * 60, except)) out.push(t);
    }
  }
  return [...new Set(out)];
}

/** The next days that have room, from `day` on: [{ day, times }]. */
export function nextFree(db, business, { minutes, day, days = 3, look = 21, except = "" }, deps = {}) {
  const out = [], last = addDays(localNow(business.config.timezone, nowMs(deps)).day, rulesOf(db, business.business_id).ahead_days);
  for (let n = 0, d = day; n < look && d <= last && out.length < days; n += 1, d = addDays(d, 1)) {
    const times = freeTimes(db, business, { minutes, day: d, except }, deps);
    if (times.length) out.push({ day: d, times });
  }
  return out;
}

// ── Taking, deciding, moving, cancelling ────────────────────────────────────

const read = (db, id) => db.prepare("SELECT * FROM ops_bookings WHERE booking_id = ?").get(id) || null;
const letGo = (db, id) => db.prepare("DELETE FROM ops_booking_cells WHERE booking_id = ?").run(id);
/** Take the stretch. Where it runs over the booking it would replace, that one goes on holding it. */
function take(db, business, id, place, from, to, replaces = null) {
  const put = db.prepare("INSERT INTO ops_booking_cells (business_id, place, cell, booking_id) VALUES (?, ?, ?, ?)");
  const theirs = new Set(replaces ? db.prepare("SELECT cell FROM ops_booking_cells WHERE booking_id = ? AND place = ?").all(replaces, place).map((r) => r.cell) : []);
  for (const cell of cellsIn(from, to)) if (!theirs.has(cell)) put.run(business.business_id, place, cell, id);
}
/** Run a booking change as one step. A time taken by another process in between reads as taken. */
function asOne(db, fn) {
  try { return db.transaction(fn).immediate(); } catch (err) {
    if (/UNIQUE constraint failed: ops_booking_cells/.test(err?.message)) return no("taken");
    throw err;
  }
}

/**
 * Ask for a time. With the shop on "ask" it is held for the owner; on "auto" it is booked.
 * The same `key` twice is the same request, and gets the same booking back.
 * @returns {{ ok: true, booking: object, again?: true } | { ok: false, error: "off" | "past" | "too_soon" | "too_far" | "closed" | "taken" }}
 */
export function requestBooking(db, business, { service, day, minute, key, customer = null, name = null, phone = null, email = null, note = null, replaces = null }, deps = {}) {
  return asOne(db, () => {
    const id = business.business_id, had = db.prepare("SELECT * FROM ops_bookings WHERE business_id = ? AND request_key = ?").get(id, String(key));
    if (had) return { ok: true, booking: had, again: true };
    if (!takesBookings(db, business)) return no("off");
    const rules = rulesOf(db, id), now = nowSec(deps), wrong = wrongTime(db, business, rules, { day, minute, minutes: service.minutes }, deps);
    if (wrong) return no(wrong);
    const from = secondsAt(business.config.timezone, day, minute), to = from + service.minutes * 60, busyTo = to + rules.gap_min * 60;
    const place = freePlace(db, business, rules, pageJobs(business), from, busyTo, replaces || "");
    if (!place) return no("taken");
    const booking = {
      booking_id: `bkg_${crypto.randomBytes(12).toString("hex")}`, business_id: id, customer_id: customer?.customer_id || null,
      ref: db.prepare("SELECT COALESCE(MAX(ref), 0) + 1 AS n FROM ops_bookings WHERE business_id = ?").get(id).n,
      service: service.name, minutes: service.minutes, price: service.price || null, day, minute, start_at: from, end_at: to, place,
      state: rules.mode === "auto" ? "booked" : "held", held_until: rules.mode === "auto" ? null : Math.min(now + HOLD_FOR, from),
      name: name || customer?.name || null, phone: phone || customer?.phone || null, email: email || customer?.email || null,
      note: note ? String(note).slice(0, 300) : null, request_key: String(key), replaces, created_at: now, changed_at: now,
    };
    db.prepare(`INSERT INTO ops_bookings (booking_id, business_id, customer_id, ref, service, minutes, price, day, minute, start_at, end_at, place, state, held_until, name, phone, email, note, request_key, replaces, created_at, changed_at)
      VALUES (@booking_id, @business_id, @customer_id, @ref, @service, @minutes, @price, @day, @minute, @start_at, @end_at, @place, @state, @held_until, @name, @phone, @email, @note, @request_key, @replaces, @created_at, @changed_at)`).run(booking);
    take(db, business, booking.booking_id, place, from, busyTo, replaces);
    return { ok: true, booking };
  });
}

/** Move a booking to another state, if it is still in one of `from`. */
function change(db, id, from, state, deps) {
  return asOne(db, () => {
    const was = read(db, id);
    if (!was) return no("not_found");
    if (!from.includes(was.state)) return no("already", { booking: was });
    db.prepare("UPDATE ops_bookings SET state = ?, held_until = NULL, changed_at = ? WHERE booking_id = ?").run(state, nowSec(deps), id);
    if (state !== "booked") {
      letGo(db, id);
      // A new time asked for in place of this one goes with it.
      for (const r of db.prepare(`SELECT booking_id FROM ops_bookings WHERE replaces = ? AND state = 'held'`).all(id)) change(db, r.booking_id, ["held"], "cancelled", deps);
    }
    return { ok: true, booking: read(db, id) };
  });
}

/**
 * The owner's yes. Too late once the hold ran out or the time has come. A yes to a new time for
 * a job that was already booked moves that job, and it keeps its number.
 */
export function acceptBooking(db, business, id, deps = {}) {
  return asOne(db, () => {
    const b = read(db, id);
    if (!b || b.business_id !== business.business_id) return no("not_found");
    if (b.state !== "held") return no("already", { booking: b });
    if (b.held_until <= nowSec(deps)) return no("too_late", { booking: b });
    if (!b.replaces) return change(db, id, ["held"], "booked", deps);
    letGo(db, id);
    db.prepare("UPDATE ops_bookings SET state = 'moved', held_until = NULL, changed_at = ? WHERE booking_id = ?").run(nowSec(deps), id);
    return put(db, business, read(db, b.replaces), b, deps);
  });
}
/** Put a booking at a place and time known to be free. */
function put(db, business, was, { day, minute, place }, deps) {
  const from = secondsAt(business.config.timezone, day, minute), to = from + was.minutes * 60;
  letGo(db, was.booking_id);
  take(db, business, was.booking_id, place, from, to + rulesOf(db, was.business_id).gap_min * 60);
  db.prepare("UPDATE ops_bookings SET day = ?, minute = ?, start_at = ?, end_at = ?, place = ?, reminded = 0, held_until = CASE WHEN state = 'held' THEN MIN(held_until, ?) END, changed_at = ? WHERE booking_id = ?")
    .run(day, minute, from, to, place, from, nowSec(deps), was.booking_id);
  return { ok: true, booking: read(db, was.booking_id), was };
}
export const declineBooking = (db, id, deps = {}) => change(db, id, ["held"], "declined", deps);
export const cancelBooking = (db, id, deps = {}) => change(db, id, ["held", "booked"], "cancelled", deps);

/** Put a booking at another time, all or nothing: if the new time is taken, the old one stays. */
export function moveBooking(db, business, id, { day, minute }, deps = {}) {
  return asOne(db, () => {
    const was = read(db, id);
    if (!was || was.business_id !== business.business_id) return no("not_found");
    if (!["held", "booked"].includes(was.state)) return no("already", { booking: was });
    const rules = rulesOf(db, was.business_id), wrong = wrongTime(db, business, rules, { day, minute, minutes: was.minutes }, deps);
    if (wrong) return no(wrong);
    const from = secondsAt(business.config.timezone, day, minute), place = freePlace(db, business, rules, pageJobs(business), from, from + (was.minutes + rules.gap_min) * 60, id);
    if (!place) return no("taken");
    return put(db, business, was, { day, minute, place }, deps);
  });
}

/** Free the times of requests nobody decided on. Returns them, so their people can be told. */
export function expireHolds(db, deps = {}) {
  return db.transaction(() => {
    const due = db.prepare("SELECT * FROM ops_bookings WHERE state = 'held' AND held_until <= ? LIMIT 200").all(nowSec(deps));
    for (const b of due) {
      db.prepare("UPDATE ops_bookings SET state = 'expired', held_until = NULL, changed_at = ? WHERE booking_id = ?").run(nowSec(deps), b.booking_id);
      letGo(db, b.booking_id);
    }
    return due;
  })();
}

// ── Reading them back ───────────────────────────────────────────────────────

/** A shop's held and booked jobs on some days, in order. */
export const bookingsOn = (db, businessId, days) => days.flatMap((d) => db.prepare("SELECT * FROM ops_bookings WHERE business_id = ? AND day = ? AND state IN ('held', 'booked') ORDER BY start_at, place").all(businessId, d));
/** What one customer has coming up, soonest first. */
export const comingFor = (db, customerId, deps = {}) => db.prepare("SELECT * FROM ops_bookings WHERE customer_id = ? AND end_at > ? AND state IN ('held', 'booked') ORDER BY start_at").all(customerId, nowSec(deps));
export const bookingByRef = (db, businessId, ref) => db.prepare("SELECT * FROM ops_bookings WHERE business_id = ? AND ref = ?").get(businessId, ref) || null;
