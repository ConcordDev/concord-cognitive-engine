// Saved facts available to a customer-facing business agent. This is deliberately a
// database-only projection: the agent receives no catalog build files, page copy,
// provider responses or other unsaved data.
import { servicesOf } from "./ops-booking.js";
import { paidRules } from "./ops-papers.js";

const length = (minutes) => {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n % 60 === 0) return `${n / 60} hour${n === 60 ? "" : "s"}`;
  return `${n} minutes`;
};

const bookingPolicy = (db, businessId) => {
  const rule = db.prepare(
    "SELECT mode, places, gap_min, notice_min, ahead_days FROM ops_booking_rules WHERE business_id = ?",
  ).get(businessId);
  if (!rule) return "";
  return [
    `Saved booking mode: ${rule.mode}.`,
    `Saved booking capacity: ${rule.places} job${rule.places === 1 ? "" : "s"} at a time.`,
    `Saved booking gap: ${rule.gap_min} minutes between jobs.`,
    `Saved booking notice: ${rule.notice_min} minutes.`,
    `Saved booking horizon: ${rule.ahead_days} days ahead.`,
  ].join(" ");
};

const paymentPolicy = (db, businessId) => {
  const rule = paidRules(db, businessId);
  return [
    rule.how_to_pay ? `Saved payment policy: ${rule.how_to_pay}.` : "",
    rule.review_url ? `Saved review page: ${rule.review_url}.` : "",
  ].filter(Boolean).join(" ");
};

/** Facts the agent may use, all read from this business's saved database rows. */
export function savedBusinessAgentFacts(db, businessId, { customerId = null } = {}) {
  const id = String(businessId || "");
  const services = servicesOf(db, id).map((service) => [
    `Saved service: ${service.name}.`,
    `Duration: ${length(service.minutes)}.`,
    service.price ? `Price: ${service.price}.` : "Price: not supplied.",
  ].join(" "));
  const saved = db.prepare(
    "SELECT kind, content FROM ops_knowledge WHERE business_id = ? ORDER BY created_at LIMIT 100",
  ).all(id).map((row) => `Saved ${row.kind === "text" ? "business fact or policy" : row.kind}:\n${row.content}`);
  const bookings = customerId ? db.prepare(
    `SELECT service, minutes, price, day, minute, state
       FROM ops_bookings
      WHERE business_id = ? AND customer_id = ? AND state IN ('held', 'booked')
      ORDER BY start_at LIMIT 20`,
  ).all(id, customerId).map((row) => {
    const hour = String(Math.floor(row.minute / 60)).padStart(2, "0");
    const minute = String(row.minute % 60).padStart(2, "0");
    return `Saved ${row.state} booking: ${row.service}, ${row.day} at ${hour}:${minute}${row.price ? `, ${row.price}` : ""}.`;
  }) : [];
  return [
    ...services,
    bookingPolicy(db, id),
    paymentPolicy(db, id),
    ...saved,
    ...bookings,
  ].filter(Boolean);
}
