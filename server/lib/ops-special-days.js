// A shop's dated changes to its usual hours, and its clock with those changes counted in.
import { addDays, localNow } from "./ops-days.js";
import { shopClock, validTimezone } from "./ops-shop-clock.js";

const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());

/** Changed days from `from` on, soonest first. */
export const specialDays = (db, businessId, from = "") => db.prepare(
  "SELECT day, open_min, close_min, reason FROM ops_special_days WHERE business_id = ? AND day >= ? ORDER BY day LIMIT 200").all(businessId, from);

/** The shop's date, time and open state, or null without a time zone. */
export function businessClock(db, business, deps = {}) {
  const timezone = business.config?.timezone;
  if (!validTimezone(timezone)) return null;
  const now = nowMs(deps);
  // From yesterday: a late night can run past midnight.
  return shopClock({ hours: business.hours, timezone, now, special: specialDays(db, business.business_id, addDays(localNow(timezone, now).day, -1)) });
}

/** What a changed day means for a booking page: null for an ordinary day, else { closed } or { open, close } in minutes. */
export function changedHours(db, businessId, day) {
  const s = db.prepare("SELECT open_min, close_min FROM ops_special_days WHERE business_id = ? AND day = ?").get(businessId, day);
  return !s ? null : s.open_min === null ? { closed: true } : { closed: false, open: s.open_min, close: Math.min(s.close_min, 1440) };
}
