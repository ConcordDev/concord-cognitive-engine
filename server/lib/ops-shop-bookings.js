// The jobs on a shop's own booking page, for its owner. The page and the shop must each name the
// other (see ops-booking-alert.js), so nobody reads a calendar by copying its public link.
import { cleanPhone } from "./ops-safe-text.js";

/**
 * @returns {{ state: "none" | "unreadable" | "ok", bookings: object[] }}
 *   "none": this shop has no booking page here, so its jobs can't be seen.
 */
export function shopBookings(business, state = globalThis._concordSTATE) {
  let token = null;
  try { token = /^\/book\/([A-Za-z0-9_-]{20,80})\/?$/.exec(new URL(business.config.booking_url).pathname)?.[1]; } catch { /* no page set */ }
  if (!token) return { state: "none", bookings: [] };
  const lens = state?.servicesLens;
  if (!(lens?.bookingLinks instanceof Map) || !(lens?.bookings instanceof Map)) return { state: "unreadable", bookings: [] };
  for (const [ownerId, links] of lens.bookingLinks) {
    const link = links.find((l) => l.token === token);
    if (link) return link.shop === business.slug ? { state: "ok", bookings: (lens.bookings.get(ownerId) || []).filter((b) => b.status !== "cancelled") } : { state: "none", bookings: [] };
  }
  return { state: "none", bookings: [] };
}

const digits = (phone) => { const d = String(cleanPhone(phone) || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };
/** A booking made by this customer since a moment (in seconds), matched on phone number or email. */
export function bookedBy(bookings, customer, since) {
  const phone = digits(customer.phone), email = customer.email?.toLowerCase();
  return (phone || email) ? bookings.find((b) => Date.parse(b.createdAt) / 1000 >= since
    && ((phone && digits(b.contact?.phone) === phone) || (email && String(b.contact?.email || "").toLowerCase() === email))) || null : null;
}
