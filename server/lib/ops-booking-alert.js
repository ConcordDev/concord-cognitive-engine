// Tells a shop's owner, on Telegram, that somebody booked on its public booking page.
// Both sides have to agree: the booking page names the shop, and the shop's own settings name
// the page. Anyone can copy a public link, so one side alone must not move a customer's details.
import { customerBusinessActive, ensureOpsSchema, publicBusiness } from "./ops-provisioning.js";
import { blankSensitive } from "./ops-safe-text.js";
import { ownerOf } from "./ops-escalations.js";
import { enqueue } from "./ops-outbox.js";
import { bookingsOn, rulesOf } from "./ops-booking.js";
import { changedHours } from "./ops-special-days.js";

const MARK = "booking"; // in ops_outbox.customer_id, to count them
const MOST_PER_HOUR = 20;

/** A shop's short name, from the name itself or a pasted link to its chat page. Null when it is neither. */
export const shopSlug = (raw) => /^(?:https:\/\/[^/\s]+\/ask\/)?([a-z0-9][a-z0-9-]{0,79})\/?$/.exec(String(raw ?? "").trim().toLowerCase())?.[1] || null;

function linked(db, shop, token) {
  if (!db || !shop || !token) return null;
  ensureOpsSchema(db);
  const row = db.prepare("SELECT * FROM ops_businesses WHERE slug = ?").get(shop);
  if (!customerBusinessActive(row)) return null;
  const business = publicBusiness(row);
  let named = null;
  try { named = new URL(business.config.booking_url).pathname; } catch { /* no booking page set */ }
  return named === `/book/${token}` ? business : null;
}

/** Will a booking on this page reach the owner? "on", "no_owner" (nobody connected yet) or "not_linked". */
export function bookingAlerts(db, shop, token) {
  const business = linked(db, shop, token);
  return !business ? "not_linked" : ownerOf(db, business.business_id) ? "on" : "no_owner";
}

/** What the owner told their agent about this day, for the booking page: null when nothing was changed. */
export function shopDay(db, { shop, token }, date) {
  const business = linked(db, shop, token);
  return business && changedHours(db, business.business_id, date);
}

/** Times already taken through the shop's chat on this day, as [from, to] in minutes, with how many jobs fit at once. */
export function shopBusy(db, { shop, token }, date) {
  const business = linked(db, shop, token);
  if (!business) return { busy: [], places: 1 };
  const { gap_min, places } = rulesOf(db, business.business_id);
  return { busy: bookingsOn(db, business.business_id, [date]).map((b) => [b.minute - gap_min, b.minute + b.minutes + gap_min]), places };
}

const clock = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const day = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * Write the alert down; the desk sends it within seconds and keeps trying for a day.
 * @param {{ shop: string, token: string, booking: object }} made
 * @returns {boolean} whether the owner is being told
 */
export function tellShopOfBooking(db, { shop, token, booking }, deps = {}) {
  const business = linked(db, shop, token);
  const owner = business && ownerOf(db, business.business_id);
  if (!owner) return false;
  const now = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM ops_outbox WHERE business_id = ? AND customer_id = ? AND created_at > ?").get(business.business_id, MARK, now - 3600);
  if (n >= MOST_PER_HOUR) return false;
  const safe = (v, max) => blankSensitive(String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max)).text;
  const text = [
    business.name,
    [`New booking: ${safe(booking.service, 80)}`, `${day(booking.date)} at ${clock(booking.time)}, ${booking.duration} minutes`, booking.staff && booking.staff !== "Unassigned" ? `With ${safe(booking.staff, 60)}` : ""].filter(Boolean).join("\n"),
    [safe(booking.client, 120), safe(booking.contact?.phone, 40), safe(booking.contact?.email, 160), booking.notes ? `Note: ${safe(booking.notes, 300)}` : ""].filter(Boolean).join("\n"),
    "They were not sent a confirmation. Call or text them if you want to confirm it.",
    n === MOST_PER_HOUR - 1 ? "That's a lot of bookings in an hour, so I'll stop sending them for now. The rest are in your booking list." : "",
  ].filter(Boolean).join("\n\n");
  enqueue(db, { business_id: business.business_id, customer_id: MARK, to: owner, payload: { text } }, deps);
  return true;
}
