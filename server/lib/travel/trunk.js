// server/lib/travel/trunk.js
//
// Travel, the Steamer Trunk. One trip is one trunk: a label goes on it only when a
// booking with a confirmation code is saved. Records only. Nothing is booked, sold,
// priced or paid here, and nobody on a trip is ever contacted.
//
// Clock times are kept as the ticket prints them, in the zone of the place they
// happen. What compares two of them (a tight change, a flight's length) goes
// through the zones, so it holds across a date line or a clock change.
import { addDays, airport, country, hoursAhead, kmBetween, landingDay, momentAt, zoneAt } from "./geo.js";
import { readConfirmation } from "./read-confirmation.js";
import { eventTime } from "../handoff/read.js";

export const TYPES = ["flight", "hotel", "car", "rail", "activity", "cruise"];
const MOVES = new Set(["flight", "rail", "cruise"]);
const PAPERS = ["passport", "visa", "insurance", "ticket", "reservation", "vaccination", "licence", "other"];
const SPENDS = ["travel", "lodging", "food", "activities", "shopping", "other"];
const CATEGORY = { flight: "travel", rail: "travel", car: "travel", cruise: "travel", hotel: "lodging", activity: "activities" };
const CODES = new Set(Intl.supportedValuesOf("currency"));
const NAMES = { flight: "Flight", hotel: "Hotel", car: "Car", rail: "Train", activity: "Activity", cruise: "Boat" };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
const clean = (v, max = 200) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const hidden = (n) => (n ? `•••${String(n).slice(-4)}` : null);
const cents = (n) => Math.round(n * 100) / 100;
const bad = (error) => ({ ok: false, error });
const say = (day, more) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...more });
const clock = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const lasts = (min) => [Math.floor(min / 60) && `${Math.floor(min / 60)} h`, min % 60 && `${min % 60} min`].filter(Boolean).join(" ") || "0 min";

/** A place somebody picked on the map. Anything short of a real point is no place. */
function placeOf(v) {
  const lat = num(v?.lat), lng = num(v?.lng);
  if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const cc = /^[a-z]{2}$/i.test(v.country || "") ? v.country.toUpperCase() : null;
  return { label: clean(v.label, 160) || null, lat, lng, country: cc, tz: zoneAt(lat, lng) };
}

/* ── One booking, worked out ── */
function look(b, trip) {
  const status = b.trunkStatus || (b.confirmationCode ? "confirmed" : "needs-confirmation");
  const a = MOVES.has(b.type) ? airport(b.from) : null, z = MOVES.has(b.type) ? airport(b.to) : null, spot = placeOf(b.place);
  const home = trip.place?.tz || null;
  const startTz = a?.tz || spot?.tz || home, endTz = z?.tz || spot?.tz || home;
  const out = {
    id: b.id, tripId: b.tripId, type: b.type, provider: b.provider || null, number: b.number || null, from: b.from || null, to: b.to || null,
    date: b.date || null, time: b.time || null, endDate: b.endDate || null, endTime: b.endTime || null, startTz, endTz,
    status, confirmationCode: b.confirmationCode || null, seat: b.seat || null, address: b.address || null, place: spot, fromPlace: a, toPlace: z,
    cost: num(b.cost) || (b.trunkStatus ? num(b.cost) : null), currency: b.currency || null, note: b.note || null, labelPasted: status === "confirmed", createdAt: b.createdAt,
  };
  out.title = titleOf(out);
  const left = momentAt(out.date, out.time, startTz), lands = momentAt(out.endDate, out.endTime, endTz);
  if (MOVES.has(b.type) && left != null && lands != null && lands > left) out.minutes = Math.round((lands - left) / 60_000);
  if (a && z) out.km = kmBetween(a, z);
  return out;
}
const spot = (text, air) => air?.city || clean(text, 80);
function titleOf(b) {
  if (b.from && b.to && b.type !== "hotel" && b.type !== "activity") return `${spot(b.from, b.fromPlace)} to ${spot(b.to, b.toPlace)}`;
  return b.provider || [NAMES[b.type], b.to || b.from].filter(Boolean).join(" to ");
}
/** What a booking puts on the days it touches. */
function moments(b) {
  const at = (day, time, text, tz, end) => day && ({ id: `${b.id}${end ? "-end" : ""}`, kind: "booking", bookingId: b.id, type: b.type, day, time, text, tz, status: b.status, end: !!end });
  const [first, last] = {
    hotel: [`Check in, ${b.title}`, `Check out, ${b.title}`], car: [`Pick up the car${b.from ? `, ${b.from}` : ""}`, `Return the car${b.to ? `, ${b.to}` : ""}`], activity: [b.title, null],
  }[b.type] || [`${b.type === "flight" ? "Fly" : "Leave"} ${b.title}`, `Arrive ${spot(b.to, b.toPlace) || b.title}`];
  return [at(b.date, b.time, first, b.startTz), last && b.endDate && (b.type !== "hotel" || b.endDate !== b.date) && (b.endTime || b.endDate !== b.date) && at(b.endDate, b.endTime, last, b.endTz, true)].filter(Boolean);
}
const byClock = (a, b) => a.day.localeCompare(b.day) || (a.time || "99").localeCompare(b.time || "99");
/** The bed for a night: a room, a cabin, or a seat on something that leaves tonight and gets in tomorrow. */
const bedOn = (night, bookings) => bookings.find((b) => b.date && b.endDate && b.date <= night && b.endDate > night && b.type !== "car" && b.type !== "activity") || null;

/* ── What doesn't add up ── */
function checksFor({ trip, bookings, papers, pack, today }) {
  const out = [], add = (id, text, room, open) => out.push({ id, text, room, open: open || null });
  const live = bookings.filter((b) => b.status !== "cancelled"), over = trip.endDate && trip.endDate < today;
  if (over) return out;
  for (const b of live) {
    if (trip.startDate && b.date && (b.date < addDays(trip.startDate, -1) || (b.endDate || b.date) > addDays(trip.endDate, 1))) add(`outside:${b.id}`, `${b.title} is on ${say(b.date)}, outside this trip's dates.`, "bookings", b.id);
    if (MOVES.has(b.type) && b.endDate && b.endTime && b.time && b.minutes == null && b.fromPlace && b.toPlace) add(`back:${b.id}`, `${b.title} lands before it leaves. Check its times.`, "bookings", b.id);
  }
  // Two things that move you, one after the other
  const moves = live.filter((b) => MOVES.has(b.type) && b.date && b.time).sort((a, b) => byClock({ day: a.date, time: a.time }, { day: b.date, time: b.time }));
  moves.forEach((b, i) => {
    const c = moves[i + 1]; if (!c) return;
    const there = momentAt(b.endDate, b.endTime, b.endTz), next = momentAt(c.date, c.time, c.startTz);
    if (there != null && next != null && momentAt(b.date, b.time, b.startTz) != null) {
      const gap = Math.round((next - there) / 60_000);
      if (gap < 0) add(`clash:${b.id}`, `${c.title} leaves ${lasts(-gap)} before ${b.title} gets in.`, "bookings", c.id);
      else if (gap < 60 && b.type === "flight" && c.type === "flight") add(`tight:${b.id}`, `Only ${lasts(gap)} to change planes in ${spot(c.from, c.fromPlace)}.`, "bookings", c.id);
    }
    if (b.toPlace && c.fromPlace && b.toPlace.code !== c.fromPlace.code && kmBetween(b.toPlace, c.fromPlace) > 15 && !live.some((x) => (x.type === "car" || x.type === "rail") && x.date >= (b.endDate || b.date) && x.date <= c.date)) add(`gap:${b.id}`, `You land in ${b.toPlace.city} but fly out of ${c.fromPlace.city}, with nothing booked between them.`, "bookings", c.id);
  });
  // Nights with nowhere to sleep, once something is booked
  if (trip.startDate && live.length) {
    const nights = []; for (let d = trip.startDate; d < trip.endDate && nights.length < 120; d = addDays(d, 1)) if (d >= today && !bedOn(d, live)) nights.push(d);
    const runs = nights.reduce((r, d) => { const at = r.at(-1); if (at && addDays(at[1], 1) === d) at[1] = d; else r.push([d, d]); return r; }, []);
    for (const [a, z] of runs) add(`bed:${a}`, a === z ? `No bed booked for the night of ${say(a, { weekday: "short" })}.` : `No bed booked from ${say(a)} to ${say(addDays(z, 1))}.`, "bookings", `bed:${a}:${addDays(z, 1)}`);
  }
  for (const b of live.filter((x) => x.status === "needs-confirmation")) add(`code:${b.id}`, `${b.title} has no confirmation code yet.`, "bookings", b.id);
  // Papers
  const passports = papers.filter((p) => p.kind === "passport"), abroad = live.some((b) => b.fromPlace && b.toPlace && b.fromPlace.country !== b.toPlace.country);
  if (abroad && !passports.length) add("passport", "You cross a border and no passport is noted.", "papers");
  for (const p of papers) {
    if (!p.expiryDate) continue;
    if (trip.endDate && p.expiryDate <= trip.endDate) add(`expired:${p.id}`, `${p.title} runs out on ${say(p.expiryDate, { year: "numeric" })}, before you are home.`, "papers", p.id);
    else if (p.kind === "passport" && trip.endDate && p.expiryDate < addDays(trip.endDate, 183)) add(`six:${p.id}`, `${p.title} runs out within six months of this trip. Some countries won't accept that.`, "papers", p.id);
  }
  const away = trip.startDate ? Math.round((Date.parse(trip.startDate) - Date.parse(today)) / 86_400_000) : null;
  if (away != null && away >= 0 && away <= 3 && pack.total > pack.done) add("pack", `${pack.total - pack.done} ${pack.total - pack.done === 1 ? "thing" : "things"} left to pack.`, "pack");
  return out;
}

/** Worth packing for this trip in particular, and why. Nothing is added until the person says so. */
function packIdeas({ trip, bookings, items, weather, people }) {
  const live = bookings.filter((b) => b.status !== "cancelled"), have = new Set(items.map((i) => i.item.toLowerCase())), out = [];
  const add = (item, why) => { if (!have.has(item.toLowerCase())) out.push({ item, why }); };
  const lands = new Set(live.flatMap((b) => [b.fromPlace?.country, b.toPlace?.country]).filter(Boolean)), nights = trip.startDate ? Math.round((Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86_400_000) : 0;
  if (lands.size > 1) { add("Passport", "You cross a border"); add("Plug adapter", "Sockets may differ"); }
  if (live.some((b) => b.type === "car")) add("Driving licence", "You pick up a car");
  if (live.some((b) => (b.minutes || 0) >= 360)) { add("Neck pillow", "A long journey"); add("Refillable bottle", "A long journey"); }
  if (nights) add(`Clothes for ${Math.min(nights + 1, 7)} days`, nights > 7 ? "Then a wash" : `${nights} ${nights === 1 ? "night" : "nights"} away`);
  add("Phone charger", "Every trip"); add("Medicines", "In your hand luggage");
  if (weather?.length) {
    const low = Math.min(...weather.map((w) => w.low).filter((x) => x != null)), high = Math.max(...weather.map((w) => w.high).filter((x) => x != null));
    if (weather.some((w) => w.rain >= 50)) add("Rain jacket", "Rain is likely"); if (low < 8) add("Warm coat", `Down to ${Math.round(low)}°C`); if (high > 26) { add("Sun cream", `Up to ${Math.round(high)}°C`); add("Sun hat", `Up to ${Math.round(high)}°C`); }
  }
  if (people > 1) add("Copies of the bookings", "For the others");
  return out;
}

/** Who paid, who owes, and the fewest payments that square it. One currency at a time; nothing is converted. */
export function settle(spends, people) {
  const by = {};
  for (const x of spends) {
    const among = (x.split?.length ? x.split : people).filter((p) => people.includes(p)); if (!among.length || !people.includes(x.paidBy)) continue;
    const cur = x.currency || "", net = (by[cur] ||= Object.fromEntries(people.map((p) => [p, 0]))), whole = Math.round(x.amount * 100), each = Math.floor(whole / among.length);
    net[x.paidBy] += whole; among.forEach((p, i) => { net[p] -= each + (i < whole - each * among.length ? 1 : 0); });
  }
  return Object.entries(by).map(([currency, net]) => {
    const owed = Object.entries(net).filter(([, n]) => n > 0).map(([p, n]) => ({ p, n })), owes = Object.entries(net).filter(([, n]) => n < 0).map(([p, n]) => ({ p, n: -n })), pays = [];
    for (;;) {
      owed.sort((a, b) => b.n - a.n); owes.sort((a, b) => b.n - a.n);
      if (!owed[0]?.n || !owes[0]?.n) break;
      const n = Math.min(owed[0].n, owes[0].n); pays.push({ from: owes[0].p, to: owed[0].p, amount: n / 100 }); owed[0].n -= n; owes[0].n -= n;
    }
    return { currency: currency || null, pays };
  });
}

export function registerTravelTrunk(registerLensAction, { getTravelState, saveTravelState, uid, find, forecast, call, mail = async () => ({ ok: false, reason: "gmail_disabled" }) }) {
  const who = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const into = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const stamp = () => new Date().toISOString();
  function trunkOf(s, userId) {
    if (!(s.trunk instanceof Map)) s.trunk = new Map();
    if (!s.trunk.has(userId)) s.trunk.set(userId, { settings: { currency: null }, companions: [], notes: [], calendarLinks: {}, spends: [] });
    const doc = s.trunk.get(userId); doc.spends ||= []; doc.calendarLinks ||= {}; return doc;
  }
  function open(ctx) {
    const s = getTravelState(); if (!s) return null;
    const userId = who(ctx), doc = trunkOf(s, userId);
    return { s, doc, userId, trips: into(s.trips, userId), owner: userId, role: "owner", me: "You" };
  }
  const EDITS = /-(save|add|delete|toggle|set|import)$/;
  /** Points at the trunk of whoever owns the trip, when it is one this person has joined. */
  function reach(d, id) {
    d.trip = d.trips.find((t) => t.id === id) || null; if (d.trip || !id) return;
    for (const [owner, trips] of d.s.trips) {
      const t = trips.find((x) => x.id === id), seat = t?.collaborators?.find((c) => c.userId === d.userId); if (!seat) continue;
      Object.assign(d, { trip: t, owner, role: seat.role || "editor", mine: d.doc, me: seat.name || "Guest", doc: trunkOf(d.s, owner) }); return;
    }
  }
  /** Names as this person reads them. The record keeps "You" for whoever owns the trip. */
  const namesFor = (d) => { const own = clean(d.trip?.ownerName, 60) || "Trip owner"; return d.role === "owner" ? { read: (n) => n, write: (n) => n } : { read: (n) => (n === "You" ? own : n === d.me ? "You" : n), write: (n) => (n === own ? "You" : n === "You" ? d.me : n) }; };
  /** Everyone's calendar, not only the caller's: a joined trip can be on several. */
  async function offCalendars(s, ids, ctx) {
    let n = 0;
    for (const [userId, doc] of s.trunk) {for (const id of ids) {
      const link = doc.calendarLinks?.[id]; if (!link) continue;
      await call("calendar", "events-delete", userId === who(ctx) ? ctx : { ...ctx, userId, actor: { userId } }, { id: link.eventId }); delete doc.calendarLinks[id]; n++;
    }}
    return n;
  }
  /** Runs with this person's trunk, and with the trip when one is named. */
  const on = (name, f, opts) => registerLensAction("travel", name, async (ctx, _a, params = {}) => {
    const d = open(ctx); if (!d) return bad("Travel is not available right now.");
    d.ctx = ctx; reach(d, params.tripId);
    if (opts?.trip && !d.trip) return bad("That trip was not found.");
    if (d.role !== "owner" && opts?.owner) return bad("Only the person whose trip it is can do that.");
    if (d.role === "viewer" && EDITS.test(name)) return bad("You can look at this trip but not change it.");
    return f(d, params);
  }, opts?.guestRead ? { guestRead: true } : undefined);
  const done = (result) => { saveTravelState(); return { ok: true, result }; };
  const theTrip = { trip: true }, ownTrip = { trip: true, owner: true };

  function board(d, params) {
    const { s, userId } = d, today = isDay(params.today) ? params.today : stamp().slice(0, 10);
    const state = (t) => (!t.startDate ? "draft" : t.endDate < today ? "past" : t.startDate > today ? "upcoming" : "active");
    const rank = { active: 0, upcoming: 1, draft: 2, past: 3 };
    const joined = [...s.trips].flatMap(([owner, all]) => (owner === userId ? [] : all.filter((t) => t.collaborators?.some((c) => c.userId === userId)).map((t) => ({ ...t, from: clean(t.ownerName, 60) || "Someone else" }))));
    const trips = [...d.trips, ...joined].map((t) => ({ id: t.id, name: t.name, destination: t.destination, startDate: t.startDate, endDate: t.endDate, status: state(t), bookings: (s.bookings.get(t.id) || []).length, from: t.from || null }))
      .sort((a, b) => rank[a.status] - rank[b.status] || (a.status === "past" ? -1 : 1) * String(a.startDate || "").localeCompare(String(b.startDate || "")));
    if (!d.trip) reach(d, params.tripId); if (!d.trip) reach(d, trips[0]?.id);
    const { trip, doc } = d, mine = d.mine || doc, names = namesFor(d), memberships = (s.loyaltyAccounts?.get(userId) || []).map((a) => ({ id: a.id, program: a.program, tier: a.tier === "none" ? null : a.tier, number: hidden(a.accountNumber) }));
    if (!trip) return { today, settings: mine.settings, trips, trip: null, memberships };
    trip.place = placeOf(trip.place);
    const bookings = (s.bookings.get(trip.id) || []).map((b) => ({ ...look(b, trip), calendar: mine.calendarLinks[b.id] || null })).sort((a, b) => byClock({ day: a.date || "9999", time: a.time }, { day: b.date || "9999", time: b.time }));
    const live = bookings.filter((b) => b.status !== "cancelled");
    // Older plans were copied from a booking; the booking itself is on the day now.
    const plans = (s.itinerary.get(trip.id) || []).filter((x) => !x.fromBooking || !bookings.some((b) => b.id === x.fromBooking)).map((x) => ({ id: x.id, kind: "plan", day: x.day || null, time: x.time || null, text: x.title, where: x.location || null, note: x.note || null, place: placeOf({ ...x, label: x.resolvedAddress || x.location }) }));
    const events = [...live.flatMap(moments), ...plans.filter((x) => x.day)].sort(byClock);
    const first = trip.startDate, count = first ? Math.min(90, Math.round((Date.parse(trip.endDate) - Date.parse(first)) / 86_400_000) + 1) : 0;
    const weather = doc.weather?.[trip.id] || null;
    const days = Array.from({ length: count }, (_, i) => { const day = addDays(first, i), bed = day < trip.endDate ? bedOn(day, live) : null; return { n: i + 1, day, events: events.filter((e) => e.day === day), bed: bed ? { id: bed.id, title: bed.title, type: bed.type } : null, last: day === trip.endDate, weather: weather?.days.find((w) => w.day === day) || null }; });
    const papers = (s.travelDocs.get(userId) || []).filter((p) => !p.tripId || p.tripId === trip.id).map((p) => ({ id: p.id, title: p.title, kind: p.kind, everyTrip: !p.tripId, number: hidden(p.number), expiryDate: p.expiryDate || null, files: (s.travelDocAttachments?.get(userId) || []).filter((a) => a.docId === p.id).map((a) => ({ id: a.id, name: a.fileName, bytes: a.bytes })) }));
    const items = (s.checklists.get(trip.id) || []).map((i) => ({ id: i.id, item: i.item, category: i.category || "general", who: i.who ? names.read(i.who) : null, done: !!i.done }));
    const pack = { items, total: items.length, done: items.filter((i) => i.done).length };
    const companions = doc.companions.filter((c) => c.tripId === trip.id).map((c) => ({ id: c.id, name: names.read(c.name), role: c.role || null, joined: !!c.userId }));
    const people = [names.read("You"), ...companions.map((c) => c.name)].sort((a, b) => (b === "You") - (a === "You"));
    const spends = doc.spends.filter((x) => x.tripId === trip.id).map(({ tripId: _t, ...x }) => ({ ...x, paidBy: names.read(x.paidBy), split: x.split.map(names.read) }));
    const cur = trip.currency || doc.settings.currency || null, sums = {}; let unpriced = 0;
    const count1 = (currency, category, n) => { const k = currency || cur || ""; (sums[k] ||= {})[category] = cents((sums[k][category] || 0) + n); };
    for (const b of live) { if (b.cost == null) unpriced++; else count1(b.currency, CATEGORY[b.type], b.cost); }
    for (const x of spends) count1(x.currency, x.category, x.amount);
    const planned = Object.fromEntries(Object.entries(s.budgets.get(trip.id)?.categories || {}).map(([k, v]) => [k, num(v)]).filter(([, v]) => v != null));
    const total = (o) => cents(Object.values(o || {}).reduce((a, b) => a + b, 0)), spent = sums[cur || ""] || {};
    const checks = checksFor({ trip, bookings, papers, pack, today });
    const lands = [...new Set([trip.place?.country, ...live.flatMap((b) => [b.toPlace?.country, b.fromPlace?.country])].filter(Boolean))].map(country).filter(Boolean);
    const homeTz = params.tz || null;
    return {
      today, settings: mine.settings, trips, memberships, role: d.role, from: d.role === "owner" ? null : names.read("You"), invite: d.role === "owner" && trip.inviteId ? trip.inviteId : null,
      trip: { id: trip.id, name: trip.name, destination: trip.destination, startDate: trip.startDate, endDate: trip.endDate, travelers: trip.travelers || 1, place: trip.place, currency: cur, status: state(trip), notes: trip.notes || null, shared: trip.pageId && trip.shared ? trip.pageId : null, calendar: mine.calendarLinks[trip.id] || null, nights: Math.max(0, count - 1) },
      bookings, days, loose: plans.filter((x) => !x.day), outside: events.filter((e) => first && (e.day < first || e.day > trip.endDate)),
      papers, pack, ideas: packIdeas({ trip, bookings, items, weather: weather?.days, people: people.length }), companions, people,
      notes: doc.notes.filter((n) => n.tripId === trip.id).map(({ id, title, body, source, sourceDate }) => ({ id, title, body, source, sourceDate })),
      money: { currency: cur, planned, spent, plannedTotal: total(planned), spentTotal: total(spent), others: Object.entries(sums).filter(([k]) => k !== (cur || "")).map(([currency, by]) => ({ currency, total: total(by) })), unpriced, spends: [...spends].sort((a, b) => b.day.localeCompare(a.day)), settle: settle(spends.map((x) => ({ ...x, currency: x.currency || cur })), people), categories: SPENDS },
      checks, next: nextFor({ trip, live, events, checks, today, bookings }), weather: weather && { at: weather.at, source: weather.source },
      facts: { countries: lands, ahead: trip.place?.tz && homeTz && first ? hoursAhead(trip.place.tz, homeTz, first) : null, tz: trip.place?.tz || null },
    };
  }
  /** The one thing to do or be at. During the trip that is what happens next; before it, the first thing that doesn't add up. */
  function nextFor({ trip, live, events, checks, today, bookings }) {
    if (!bookings.length) return { text: "Paste your first confirmation", why: "The email from the airline or hotel is enough", room: "bookings", open: "paste" };
    if (trip.startDate <= today && trip.endDate >= today) {
      const now = Date.now(), ahead = events.find((e) => { const at = momentAt(e.day, e.time, e.tz || trip.place?.tz); return at != null ? at > now : e.day >= today; });
      if (ahead) return { text: ahead.text, why: `${ahead.day === today ? "Today" : say(ahead.day, { weekday: "short" })}${ahead.time ? ` at ${clock(ahead.time)}` : ""}`, room: ahead.kind === "plan" ? "days" : "bookings", open: ahead.bookingId || ahead.id };
    }
    if (checks[0]) return { text: checks[0].text, why: checks.length > 1 ? `and ${checks.length - 1} more to look at` : "", room: checks[0].room, open: checks[0].open };
    const first = live[0], away = Math.round((Date.parse(trip.startDate) - Date.parse(today)) / 86_400_000);
    return trip.endDate < today ? { text: "You're home. Settle up what was shared", why: "", room: "money", open: null } : { text: "Everything adds up", why: first && away > 0 ? `${away} ${away === 1 ? "day" : "days"} to go` : "", room: null, open: null };
  }

  on("trunk-board", (d, params) => ({ ok: true, result: board(d, params) }));
  on("trunk-settings-save", (d, p) => {
    const c = String(p.currency || "").toUpperCase(); if (c && !CODES.has(c)) return bad("Use a three-letter currency code, such as USD.");
    d.doc.settings.currency = c || null; return done({ settings: d.doc.settings, note: c ? `Money is counted in ${c}.` : "No currency set." });
  });

  on("trunk-trip-save", (d, p) => {
    if (p.id) reach(d, p.id); const was = p.id ? d.trip : null; if (p.id && (!was || d.role === "viewer")) return bad("That trip was not found.");
    const destination = clean(p.destination ?? was?.destination, 120), name = clean(p.name ?? was?.name, 120) || destination;
    if ((destination.match(/\p{L}/gu) || []).length < 2) return bad("Where are you going? Enter a place name.");
    const startDate = p.startDate ?? was?.startDate, endDate = p.endDate ?? was?.endDate;
    if (!isDay(startDate) || !isDay(endDate)) return bad("Choose the day you leave and the day you are back.");
    if (endDate < startDate) return bad("You can't be back before you leave.");
    if (Date.parse(endDate) - Date.parse(startDate) > 366 * 86_400_000) return bad("A trip can be up to a year long.");
    const travelers = Math.round(num(p.travelers) ?? was?.travelers ?? 1); if (travelers < 1 || travelers > 100) return bad("How many are going? 1 to 100.");
    const currency = p.currency === undefined ? was?.currency || null : String(p.currency || "").toUpperCase() || null; if (currency && !CODES.has(currency)) return bad("Use a three-letter currency code, such as USD.");
    const moved = was && destination !== was.destination, trip = was || { id: uid("trip"), createdAt: stamp() };
    Object.assign(trip, { name, destination, startDate, endDate, travelers, currency, durationDays: Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1, notes: clean(p.notes ?? was?.notes, 500) || null, place: p.place === undefined ? (moved ? null : was?.place || null) : placeOf(p.place) });
    if (moved || !trip.place) delete d.doc.weather?.[trip.id];
    if (!was) d.trips.push(trip);
    return done({ trip, note: was ? "Trip saved." : `${name} is on the trunk. Now paste a confirmation.` });
  });
  on("trunk-trip-delete", async ({ s, doc, userId, trips, trip, ctx }) => {
    await offCalendars(s, [trip.id, ...(s.bookings.get(trip.id) || []).map((b) => b.id)], ctx);
    trips.splice(trips.indexOf(trip), 1);
    for (const m of [s.bookings, s.itinerary, s.checklists, s.budgets]) m.delete(trip.id);
    // Papers kept for this trip alone go with it, files and all. A passport kept for every trip stays.
    const gone = new Set((s.travelDocs.get(userId) || []).filter((p) => p.tripId === trip.id).map((p) => p.id));
    if (gone.size) { s.travelDocs.set(userId, s.travelDocs.get(userId).filter((p) => !gone.has(p.id))); if (s.travelDocAttachments?.has(userId)) s.travelDocAttachments.set(userId, s.travelDocAttachments.get(userId).filter((a) => !gone.has(a.docId))); }
    for (const k of ["companions", "notes", "spends"]) doc[k] = doc[k].filter((x) => x.tripId !== trip.id);
    delete doc.weather?.[trip.id];
    return done({ deleted: trip.id, note: `${trip.name} is gone. Your real bookings are untouched; cancel those with whoever you booked them.` });
  }, ownTrip);

  on("trunk-find-place", async (_d, p) => {
    const q = clean(p.q, 160); if (q.length < 2) return bad("Type a place to look for.");
    const r = await find(q); if (!r?.ok) return bad("The map search isn't answering. You can save without a pin and add it later.");
    return { ok: true, result: { places: (r.data || []).slice(0, 5).map((x) => ({ label: clean(x.display_name, 160), lat: Math.round(+x.lat * 1e5) / 1e5, lng: Math.round(+x.lon * 1e5) / 1e5, country: x.address?.country_code?.toUpperCase() || null })) } };
  });
  on("trunk-weather", async (d) => {
    const { trip, doc } = d, place = placeOf(trip.place); if (!place) return bad("Put the destination on the map first.");
    let data; try { data = await forecast({ lat: place.lat, lon: place.lng, params: { daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code", forecast_days: 16, timezone: "auto" } }); } catch { return bad("The forecast isn't answering right now."); }
    const t = data?.daily, all = (t?.time || []).map((day, i) => ({ day, high: t.temperature_2m_max?.[i] ?? null, low: t.temperature_2m_min?.[i] ?? null, rain: t.precipitation_probability_max?.[i] ?? null, code: t.weather_code?.[i] ?? null }));
    const days = all.filter((w) => w.day >= trip.startDate && w.day <= trip.endDate);
    (doc.weather ||= {})[trip.id] = { at: stamp(), source: "Open-Meteo", days };
    return done({ days: days.length, note: days.length ? "" : "Forecasts reach 16 days ahead, so this trip isn't covered yet." });
  }, theTrip);

  /* ── Bookings ── */
  on("trunk-read", ({ trip }, p) => {
    if (clean(p.text, 10).length < 5) return bad("Paste the words of the confirmation first.");
    const today = isDay(p.today) ? p.today : stamp().slice(0, 10), r = readConfirmation(p.text, { today: trip?.startDate && trip.startDate < today ? trip.startDate : today });
    if (!r.bookings.length) return bad("No booking could be read in that. You can fill it in by hand.");
    return { ok: true, result: r };
  });
  function bookingFrom(p, was, trip) {
    const v = (k, max) => (p[k] === undefined ? was?.[k] ?? null : clean(p[k], max) || null), type = String(p.type ?? was?.type ?? "").toLowerCase();
    if (!TYPES.includes(type)) return bad("Say what it is: a flight, hotel, car, train, activity or boat.");
    const b = { type, provider: v("provider", 120), number: v("number", 24), from: v("from", 80), to: v("to", 80), date: v("date", 10), time: v("time", 5), endDate: v("endDate", 10), endTime: v("endTime", 5), confirmationCode: v("confirmationCode", 60), seat: v("seat", 40), address: v("address", 200), note: v("note", 300) };
    if (!isDay(b.date)) return bad("Add the day it starts.");
    if (b.time && !isTime(b.time)) return bad("Write times like 14:30.");
    if (b.endTime && !isTime(b.endTime)) return bad("Write times like 14:30.");
    if (b.endDate && !isDay(b.endDate)) return bad("The end day isn't a real date.");
    if (MOVES.has(type)) {
      if (b.from && b.to && (b.from.toLowerCase() === b.to.toLowerCase() || (airport(b.from) && airport(b.from)?.code === airport(b.to)?.code))) return bad("It can't leave from and arrive at the same place.");
      if (b.endTime && !b.endDate) b.endDate = landingDay({ ...b, a: airport(b.from), b: airport(b.to) }) || (b.time && b.endTime < b.time ? addDays(b.date, 1) : b.date);
    } else if (b.endTime && !b.endDate) b.endDate = b.date;
    // Flying east over the date line can land the calendar day before.
    if (b.endDate && b.endDate < (type === "flight" ? addDays(b.date, -1) : b.date)) return bad("It can't end before it starts.");
    const cost = p.cost === undefined ? was?.cost ?? null : num(p.cost); if (cost != null && (cost < 0 || cost > 1e9)) return bad("What it cost can't be less than nothing.");
    const currency = p.currency === undefined ? was?.currency || null : String(p.currency || "").toUpperCase() || null; if (currency && !CODES.has(currency)) return bad("Use a three-letter currency code, such as USD.");
    const status = p.status === "cancelled" ? "cancelled" : b.confirmationCode && p.status !== "needs-confirmation" ? "confirmed" : "needs-confirmation";
    if (p.status === "confirmed" && !b.confirmationCode) return bad("Add the confirmation code. That is what puts the label on.");
    return { ok: true, booking: { ...b, cost, currency, trunkStatus: status, tripId: trip.id, place: p.place === undefined ? was?.place || null : placeOf(p.place) } };
  }
  const same = (a, b) => a.type === b.type && a.date === b.date && (a.confirmationCode || "") === (b.confirmationCode || "") && (a.number || a.from || a.provider || "").toLowerCase() === (b.number || b.from || b.provider || "").toLowerCase();
  on("trunk-booking-save", async ({ s, trip, ctx }, p) => {
    const all = into(s.bookings, trip.id), was = p.id ? all.find((b) => b.id === p.id) : null; if (p.id && !was) return bad("That booking was not found.");
    const r = bookingFrom(p, was, trip); if (!r.ok) return r;
    const twin = !was && all.find((b) => same(b, r.booking) && b.trunkStatus !== "cancelled"); if (twin) return bad("That booking is already on this trunk.");
    if (all.length >= 200 && !was) return bad("A trunk holds 200 bookings.");
    const before = was && { date: was.date, time: was.time, status: was.trunkStatus }, b = Object.assign(was || { id: uid("bkg"), createdAt: stamp() }, r.booking); if (!was) all.push(b);
    let moved = "";
    if (before && (b.trunkStatus === "cancelled" || before.date !== b.date || before.time !== b.time) && await offCalendars(s, [b.id], ctx)) moved = " It came off your calendar, because it changed.";
    // The trip stretches to hold a booking the person has just put on it, when it is only a day or two over.
    const over = [b.endDate || b.date, b.date].sort(); let stretched = "";
    if (b.trunkStatus !== "cancelled" && trip.startDate && MOVES.has(b.type)) for (const [k, day, past] of [["startDate", over[0], over[0] < trip.startDate], ["endDate", over[1], over[1] > trip.endDate]]) if (past && Math.abs(Date.parse(day) - Date.parse(trip[k])) <= 2 * 86_400_000) { trip[k] = day; stretched = ` The trip now runs ${say(trip.startDate)} to ${say(trip.endDate)}.`; }
    const booking = look(b, trip);
    return done({ booking, labelPasted: booking.labelPasted, note: (b.trunkStatus === "cancelled" ? "Marked cancelled here. Cancel it with whoever you booked it, too." : booking.labelPasted ? `${booking.title} is on the trunk.` : `${booking.title} is saved. Its label goes on when you add the code.`) + stretched + moved });
  }, theTrip);
  on("trunk-booking-delete", async ({ s, trip, ctx }, p) => {
    const all = s.bookings.get(trip.id) || [], i = all.findIndex((b) => b.id === p.id); if (i < 0) return bad("That booking was not found.");
    all.splice(i, 1); await offCalendars(s, [p.id], ctx);
    return done({ deleted: p.id, note: "Taken off the trunk. The real booking is untouched; cancel that with whoever you booked it." });
  }, theTrip);
  on("trunk-booking-calendar", async ({ s, trip, ctx, doc, mine = doc }, p) => {
    const b = (s.bookings.get(trip.id) || []).find((x) => x.id === p.id); if (!b) return bad("That booking was not found.");
    const link = mine.calendarLinks[b.id];
    if (p.remove === true) {
      if (link) { const r = await call("calendar", "events-delete", ctx, { id: link.eventId }); if (!r?.ok && !/not found/.test(r?.error || "")) return bad("Calendar did not take it off. Try again."); }
      delete mine.calendarLinks[b.id]; return done({ calendarConfirmed: false, note: "Off your calendar. The booking is still here." });
    }
    const v = look(b, trip); if (v.status === "cancelled") return bad("That booking is cancelled.");
    if (link) return { ok: true, result: { calendarConfirmed: true, already: true, eventId: link.eventId, note: "It's already on your calendar." } };
    const tz = v.startTz || p.tz || null, whole = !v.time || v.type === "hotel" || v.type === "car", later = (wall, min) => new Date(Date.parse(`${wall}Z`) + min * 60_000).toISOString().slice(0, 19);
    const start = whole ? v.date : `${v.date}T${v.time}:00`, end = whole ? addDays(v.endDate || v.date, v.type === "hotel" && v.endDate ? 0 : 1) : v.endDate && v.endTime ? `${v.endDate}T${v.endTime}:00` : later(start, 60);
    const r = await call("calendar", "events-create", ctx, { title: v.type === "flight" && v.number ? `${v.number}, ${v.title}` : v.title, allDay: whole, start: whole ? start : eventTime(start, tz), end: whole ? end : eventTime(end, v.endTz && v.endDate ? v.endTz : tz), tz: tz || undefined, location: v.address || v.place?.label || v.fromPlace?.name || "", description: [v.confirmationCode && `Confirmation ${v.confirmationCode}`, v.seat && `Seat ${v.seat}`, v.note].filter(Boolean).join("\n") });
    const eventId = r?.result?.event?.id; if (!r?.ok || !eventId) return bad(r?.error || "Calendar did not take it. Nothing was added.");
    mine.calendarLinks[b.id] = { eventId, at: stamp() };
    return done({ calendarConfirmed: true, eventId, note: `${v.title} is on your calendar for ${say(v.date)}.` });
  }, theTrip);
  on("trunk-calendar", async ({ doc: tripDoc, mine: doc = tripDoc, trip, ctx }, p) => {
    const was = doc.calendarLinks[trip.id];
    if (p.remove === true) { if (was) await call("calendar", "events-delete", ctx, { id: was.eventId }); delete doc.calendarLinks[trip.id]; return done({ calendarConfirmed: false, note: "The trip is off your calendar." }); }
    if (was?.confirmed) return { ok: true, result: { calendarConfirmed: true, already: true, eventId: was.eventId, note: "The trip is already on your calendar." } };
    if (!trip.startDate) return bad("Give the trip its dates first.");
    const r = await call("calendar", "events-create", ctx, { title: trip.name, allDay: true, start: trip.startDate, end: addDays(trip.endDate, 1), location: trip.destination }), eventId = r?.result?.event?.id;
    if (!r?.ok || !eventId) return bad(r?.error || "Calendar did not take it. Nothing was added.");
    doc.calendarLinks[trip.id] = { confirmed: true, eventId, at: stamp() };
    return done({ calendarConfirmed: true, eventId, note: "The trip is on your calendar. Nobody else is told." });
  }, theTrip);

  /* ── Days, papers, packing, people, notes ── */
  on("trunk-day-add", ({ s, trip }, p) => {
    const all = into(s.itinerary, trip.id), was = p.id ? all.find((x) => x.id === p.id) : null; if (p.id && !was) return bad("That plan was not found.");
    const title = clean(p.title ?? was?.title, 160); if (!title) return bad("What's the plan?");
    const day = p.day === undefined ? was?.day || null : p.day || null, time = p.time === undefined ? was?.time || null : p.time || null;
    if (day && !isDay(day)) return bad("Choose a real day."); if (time && !isTime(time)) return bad("Write times like 14:30."); if (time && !day) return bad("A time needs a day.");
    if (day && trip.startDate && (day < trip.startDate || day > trip.endDate)) return bad(`That day is outside the trip, which runs ${say(trip.startDate)} to ${say(trip.endDate)}.`);
    if (!was && all.length >= 500) return bad("A trip holds 500 plans.");
    const at = p.place === undefined ? undefined : placeOf(p.place), item = Object.assign(was || { id: uid("itin"), tripId: trip.id, category: "activity", createdAt: stamp() }, { title, day, time, location: clean(p.location ?? was?.location, 160) || null, note: clean(p.note ?? was?.note, 400) || null });
    if (at !== undefined) Object.assign(item, { lat: at?.lat ?? null, lng: at?.lng ?? null, resolvedAddress: at?.label || null });
    if (!was) all.push(item);
    return done({ item, note: day ? `${title} is on ${say(day, { weekday: "short" })}.` : `${title} is saved without a day.` });
  }, theTrip);
  const remove = (name, from, note, after) => on(name, (d, p) => { const all = from(d) || [], i = all.findIndex((x) => x.id === p.id && (x.tripId === d.trip.id || !x.tripId)); if (i < 0) return bad("That was not found."); all.splice(i, 1); after?.(d, p.id); return done({ deleted: p.id, note }); }, theTrip);
  remove("trunk-day-delete", (d) => d.s.itinerary.get(d.trip.id), "Plan removed.");
  on("trunk-paper-save", ({ s, userId, trip }, p) => {
    const all = into(s.travelDocs, userId), was = p.id ? all.find((x) => x.id === p.id) : null; if (p.id && !was) return bad("That paper was not found.");
    const title = clean(p.title ?? was?.title, 120); if (!title) return bad("Name the paper."); if (p.expiryDate && !isDay(p.expiryDate)) return bad("The day it runs out isn't a real date.");
    const kind = String(p.kind ?? was?.kind ?? "other").toLowerCase();
    const paper = Object.assign(was || { id: uid("doc"), createdAt: stamp() }, { title, kind: PAPERS.includes(kind) ? kind : "other", number: p.number === undefined ? was?.number || null : clean(p.number, 60) || null, expiryDate: p.expiryDate === undefined ? was?.expiryDate || null : p.expiryDate || null, tripId: p.everyTrip === undefined ? was?.tripId ?? trip.id : p.everyTrip ? null : trip.id });
    if (!was) all.push(paper);
    return done({ paper: { id: paper.id, title, kind: paper.kind }, note: `${title} is noted. Only the last four characters of its number are shown.` });
  }, theTrip);
  remove("trunk-paper-delete", (d) => d.s.travelDocs.get(d.userId), "Paper removed, with its files.", ({ s, userId }, id) => { if (s.travelDocAttachments?.has(userId)) s.travelDocAttachments.set(userId, s.travelDocAttachments.get(userId).filter((a) => a.docId !== id)); });
  on("trunk-pack-add", (d, p) => {
    const { s, trip } = d, names = namesFor(d), all = into(s.checklists, trip.id), have = new Set(all.map((i) => i.item.toLowerCase())), items = [p.items ?? p.item].flat().map((x) => clean(x, 120)).filter((x) => x && !have.has(x.toLowerCase())).slice(0, 60);
    if (!items.length) return bad([p.items ?? p.item].flat().some((x) => clean(x)) ? "That's already on the list." : "What are you packing?"); if (all.length + items.length > 400) return bad("A list holds 400 things.");
    const made = items.map((item) => ({ id: uid("ck"), tripId: trip.id, item, category: clean(p.category, 40).toLowerCase() || "general", who: names.write(clean(p.who, 80)) || null, done: false, createdAt: stamp() })); all.push(...made);
    return done({ item: made[0], items: made, note: "" });
  }, theTrip);
  on("trunk-pack-toggle", ({ s, trip }, p) => {
    const all = s.checklists.get(trip.id) || [], x = all.find((i) => i.id === p.id); if (!x) return bad("That was not found."); x.done = p.done != null ? !!p.done : !x.done;
    const left = all.filter((i) => !i.done).length; return done({ item: x, done: all.length - left, total: all.length, note: left ? "" : "Everything is packed." });
  }, theTrip);
  remove("trunk-pack-delete", (d) => d.s.checklists.get(d.trip.id), "Off the list.");
  on("trunk-companion-save", ({ doc, trip }, p) => {
    const name = clean(p.name, 80); if (!name) return bad("Who's coming?"); if (["you", clean(trip.ownerName, 60).toLowerCase()].includes(name.toLowerCase()) || doc.companions.some((c) => c.tripId === trip.id && c.name.toLowerCase() === name.toLowerCase())) return bad(`${name} is already going.`);
    const c = { id: uid("cmp"), tripId: trip.id, name, role: clean(p.role, 40) || null }; doc.companions.push(c);
    const going = doc.companions.filter((x) => x.tripId === trip.id).length + 1; if (going > (trip.travelers || 1)) trip.travelers = going;
    return done({ companion: c, note: `${name} is on the trip. They aren't told; share the trip when you want them to see it.` });
  }, theTrip);
  on("trunk-companion-delete", ({ doc, trip }, p) => {
    const c = doc.companions.find((x) => x.id === p.id && x.tripId === trip.id); if (!c) return bad("That was not found.");
    if (doc.spends.some((x) => x.tripId === trip.id && (x.paidBy === c.name || x.split?.includes(c.name)))) return bad(`${c.name} is part of the shared costs. Take those out first.`);
    doc.companions = doc.companions.filter((x) => x !== c); if (c.userId) trip.collaborators = (trip.collaborators || []).filter((x) => x.userId !== c.userId); return done({ deleted: c.id, note: `${c.name} is off the trip.` });
  }, theTrip);
  on("trunk-note-save", ({ doc, trip }, p) => {
    const was = p.id ? doc.notes.find((n) => n.id === p.id && n.tripId === trip.id) : null; if (p.id && !was) return bad("That note was not found.");
    const title = clean(p.title, 120), body = String(p.body || "").trim().slice(0, 2000), source = clean(p.source, 300); if (!title || !body) return bad("Give the note a title and some words.");
    if (p.sourceDate && !isDay(p.sourceDate)) return bad("The day you checked isn't a real date.");
    const n = Object.assign(was || { id: uid("note"), tripId: trip.id }, { title, body, source: source || null, sourceDate: p.sourceDate || null }); if (!was) doc.notes.push(n);
    return done({ note: "Note saved.", saved: n });
  }, theTrip);
  remove("trunk-note-delete", (d) => d.doc.notes, "Note removed.");

  /* ── Money: what it cost, and who owes whom. Nothing is paid here. ── */
  on("trunk-budget-set", ({ s, trip }, p) => {
    const categories = {}; for (const [k, v] of Object.entries(p.categories || {}).slice(0, 20)) { if (v === "" || v == null) continue; const n = num(v); if (n == null || n < 0 || n > 1e9) return bad(`The plan for ${clean(k, 30)} must be a number, zero or more.`); categories[clean(k, 40).toLowerCase()] = n; }
    s.budgets.set(trip.id, { categories, updatedAt: stamp() }); return done({ budget: { categories }, note: "Plan saved." });
  }, theTrip);
  on("trunk-spend-add", (d, p) => {
    const { doc, trip } = d, names = namesFor(d);
    const what = clean(p.what, 120), amount = num(p.amount); if (!what) return bad("What was it?"); if (amount == null || amount <= 0 || amount > 1e9) return bad("How much was it?");
    const currency = String(p.currency || trip.currency || doc.settings.currency || "").toUpperCase() || null; if (currency && !CODES.has(currency)) return bad("Use a three-letter currency code, such as USD.");
    const people = ["You", ...doc.companions.filter((c) => c.tripId === trip.id).map((c) => c.name)], paidBy = names.write(clean(p.paidBy, 80) || "You"); if (!people.includes(paidBy)) return bad(`${paidBy} isn't on this trip.`);
    const split = Array.isArray(p.split) ? p.split.map((x) => names.write(clean(x, 80))).filter((x) => people.includes(x)) : people; if (!split.length) return bad("Who is it shared between?");
    const x = { id: uid("sp"), tripId: trip.id, what, amount: cents(amount), currency, category: SPENDS.includes(p.category) ? p.category : "other", day: isDay(p.day) ? p.day : isDay(p.today) ? p.today : stamp().slice(0, 10), paidBy, split };
    doc.spends.push(x); return done({ spend: x, note: `${what} is noted. Nothing is paid here.` });
  }, theTrip);
  remove("trunk-spend-delete", (d) => d.doc.spends, "Taken out.");

  /* ── Sharing: a page for the people waiting at home. No codes, costs, seats, papers or notes. ── */
  on("trunk-share", ({ trip }, p) => {
    trip.shared = p.on !== false; if (trip.shared && !trip.pageId) trip.pageId = `${trip.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "trip"}-${uid("p").split("_").at(-1)}${Math.random().toString(36).slice(2, 10)}`;
    return done({ pageId: trip.shared ? trip.pageId : null, note: trip.shared ? "Anyone with the link can see where you'll be and when. Codes, costs and papers stay with you." : "The link no longer opens." });
  }, ownTrip);

  /* ── Planning it together: a link the owner hands over. Whoever opens it signs in and says their name. ── */
  const token = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, "0")).join("");
  const invited = (s, id) => (id ? [...s.trips].flatMap(([owner, trips]) => trips.map((t) => ({ owner, t }))).find(({ t }) => t.inviteId === id) : null);
  on("trunk-invite", ({ doc, trip }, p) => {
    if (p.on === false) { trip.inviteId = null; return done({ inviteId: null, note: "That link no longer lets anyone in. People already on the trip stay." }); }
    const name = clean(p.name, 60) || trip.ownerName; if (!name || name.toLowerCase() === "you") return bad("What should the others see as your name?");
    if (doc.companions.some((c) => c.tripId === trip.id && c.name.toLowerCase() === name.toLowerCase())) return bad(`There is already a ${name} on this trip.`);
    trip.ownerName = name; trip.inviteId ||= token(); return done({ inviteId: trip.inviteId, note: "Whoever opens the link can see and change this trip, codes and costs included. Your papers stay yours." });
  }, ownTrip);
  registerLensAction("travel", "trunk-peek", (_ctx, _a, p = {}) => {
    const s = getTravelState(), hit = s && invited(s, clean(p.inviteId, 60)); if (!hit) return bad("This invitation has been closed. Ask for a new link.");
    return { ok: true, result: { from: hit.t.ownerName, name: hit.t.name, destination: hit.t.destination, startDate: hit.t.startDate, endDate: hit.t.endDate } };
  }, { guestRead: true });
  on("trunk-join", ({ s, userId, trips }, p) => {
    if (userId === "anon") return bad("Sign in to join a trip.");
    const hit = invited(s, clean(p.inviteId, 60)); if (!hit) return bad("This invitation has been closed. Ask for a new link.");
    const { owner, t } = hit; if (trips.includes(t) || t.collaborators?.some((c) => c.userId === userId)) return { ok: true, result: { tripId: t.id, note: "You're already on this trip." } };
    const name = clean(p.name, 80), doc = trunkOf(s, owner), here = doc.companions.filter((c) => c.tripId === t.id), seat = here.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!name || name.toLowerCase() === "you") return bad("What should the others call you?");
    if (name.toLowerCase() === t.ownerName?.toLowerCase() || seat?.userId) return bad(`There is already a ${name} on this trip. Use another name.`);
    if ((t.collaborators || []).length >= 30) return bad("This trip is full.");
    (t.collaborators ||= []).push({ userId, role: "editor", name: seat?.name || name, sharedAt: stamp(), sharedBy: owner });
    if (seat) seat.userId = userId; else doc.companions.push({ id: uid("cmp"), tripId: t.id, name, role: null, userId });
    if (here.length + 2 > (t.travelers || 1)) t.travelers = here.length + (seat ? 1 : 2);
    return done({ tripId: t.id, note: `You're on ${t.name}.` });
  });
  on("trunk-leave", async ({ s, doc, trip, userId, role, ctx }) => {
    if (role === "owner") return bad("It's your trip. Delete it if you don't want it.");
    const mine = trunkOf(s, userId); for (const id of [trip.id, ...(s.bookings.get(trip.id) || []).map((b) => b.id)]) { const link = mine.calendarLinks[id]; if (link) { await call("calendar", "events-delete", ctx, { id: link.eventId }); delete mine.calendarLinks[id]; } }
    trip.collaborators = trip.collaborators.filter((c) => c.userId !== userId); for (const c of doc.companions) if (c.tripId === trip.id && c.userId === userId) delete c.userId;
    return done({ note: `You've left ${trip.name}. What you shared the cost of stays in its list.` });
  }, theTrip);

  /* ── Numbers people need at a desk: hidden on screen until asked for, and only ever the owner's own ── */
  on("trunk-membership-save", ({ s, userId }, p) => {
    const program = clean(p.program, 120); if (!program) return bad("Which airline, hotel or railway is it with?"); const all = into(s.loyaltyAccounts, userId);
    if (all.length >= 60) return bad("That's as many memberships as this holds."); const tier = clean(p.tier, 20).toLowerCase();
    all.push({ id: uid("loy"), program, accountNumber: clean(p.number, 60) || null, tier: ["basic", "silver", "gold", "platinum", "diamond"].includes(tier) ? tier : "none", notes: null, tripId: null, createdAt: stamp() });
    return done({ note: `${program} is noted.` });
  });
  on("trunk-membership-delete", ({ s, userId }, p) => { const all = s.loyaltyAccounts?.get(userId) || [], i = all.findIndex((a) => a.id === p.id); if (i < 0) return bad("That was not found."); s.loyaltyPointsLog?.delete(all[i].id); all.splice(i, 1); return done({ note: "Membership removed." }); });
  on("trunk-number", ({ s, userId }, p) => { const x = [...(s.travelDocs.get(userId) || []), ...(s.loyaltyAccounts?.get(userId) || [])].find((k) => k.id === p.id), number = x?.number || x?.accountNumber; return number ? { ok: true, result: { number } } : bad("No number is kept for that."); });

  /* ── Confirmations already sitting in Gmail: read and shown, saved only when the person says so ── */
  on("trunk-inbox", async ({ s, trip, ctx, userId }, p) => {
    const have = s.bookings.get(trip.id) || [], r = await mail(ctx, userId, `newer_than:1y subject:(confirmation OR reservation OR itinerary OR "e-ticket" OR booking) (flight OR hotel OR rental OR train OR cruise)`);
    if (!r.ok) return { ok: true, result: { connected: !["no_token", "connector_not_configured", "gmail_disabled"].includes(r.reason), available: r.reason !== "connector_not_configured" && r.reason !== "gmail_disabled", found: [], note: r.reason === "no_token" ? "Connect Gmail to look for confirmations there." : "Gmail isn't available right now. Paste the words of the email instead." } };
    const found = []; for (const m of r.messages) { const got = readConfirmation(m.text, { today: isDay(p.today) ? p.today : stamp().slice(0, 10) }).bookings; for (const b of got) if (!have.some((x) => same(x, b)) && !found.some((x) => same(x.booking, b))) if (!b.date || !trip.startDate || (b.date >= addDays(trip.startDate, -7) && b.date <= addDays(trip.endDate, 7))) found.push({ subject: clean(m.subject, 160), booking: b }); }
    return { ok: true, result: { connected: true, available: true, looked: r.messages.length, found, note: found.length ? "" : `Looked through ${r.messages.length} emails. None has a booking near these dates.` } };
  }, theTrip);
  registerLensAction("travel", "trunk-page", (_ctx, _a, p = {}) => {
    const s = getTravelState(), id = clean(p.pageId, 100); if (!s || !id) return bad("That trip isn't shared.");
    const hit = [...s.trips].flatMap(([owner, trips]) => trips.map((t) => ({ owner, t }))).find(({ t }) => t.shared === true && t.pageId === id);
    if (hit) {
      const { owner, t } = hit;
      const b = board(open({ actor: { userId: owner } }), { tripId: t.id, today: p.today });
      const mask = (e) => ({ id: e.id, kind: e.kind, type: e.type || null, time: e.time, text: e.text, where: e.where || null });
      return { ok: true, result: { name: b.trip.name, destination: b.trip.destination, startDate: b.trip.startDate, endDate: b.trip.endDate, status: b.trip.status, place: b.trip.place && { lat: b.trip.place.lat, lng: b.trip.place.lng, tz: b.trip.place.tz }, today: b.today,
        days: b.days.map((d) => ({ n: d.n, day: d.day, bed: d.bed && { title: d.bed.title }, events: d.events.map(mask), weather: d.weather })),
        flights: b.bookings.filter((x) => x.type === "flight" && x.status === "confirmed").map((x) => ({ id: x.id, number: x.number, title: x.title, date: x.date, time: x.time, endDate: x.endDate, endTime: x.endTime, minutes: x.minutes ?? null, km: x.km ?? null, from: x.fromPlace && { code: x.fromPlace.code, city: x.fromPlace.city, lat: x.fromPlace.lat, lng: x.fromPlace.lng }, to: x.toPlace && { code: x.toPlace.code, city: x.toPlace.city, lat: x.toPlace.lat, lng: x.toPlace.lng } })) } };
    }
    return bad("That trip isn't shared.");
  }, { guestRead: true });

  /* ── Carry it with you ── */
  on("trunk-export", (d, p) => {
    const b = board(d, p); if (!b.trip) return bad("There's no trip to carry yet.");
    const slug = b.trip.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "trip";
    if (p.format === "ics") return { ok: true, result: { filename: `${slug}.ics`, mime: "text/calendar", content: icsOf(b) } };
    if (p.format === "page") return { ok: true, result: { filename: `${slug}.html`, mime: "text/html", content: pageOf(b) } };
    const { trip, bookings, days, loose, papers, pack, money, companions, notes } = b;
    return { ok: true, result: { filename: `${slug}.json`, mime: "application/json", content: JSON.stringify({ made: stamp(), trip, bookings, days, loose, papers, pack, money, companions, notes }, null, 2) } };
  });
  on("trunk-import", ({ s, trip }, p) => {
    if (!Array.isArray(p.rows)) return bad("Send the bookings as a list."); const all = into(s.bookings, trip.id), rejected = []; let imported = 0, deduped = 0;
    p.rows.slice(0, 200).forEach((row, i) => { const r = bookingFrom({ ...(row && typeof row === "object" ? row : {}), status: undefined }, null, trip); if (!r.ok) rejected.push({ row: i + 1, reason: r.error }); else if (all.some((b) => same(b, r.booking))) deduped++; else { all.push({ id: uid("bkg"), createdAt: stamp(), ...r.booking }); imported++; } });
    return done({ imported, deduped, rejected, note: [`${imported} added`, deduped && `${deduped} already here`, rejected.length && `${rejected.length} not added: ${rejected.slice(0, 3).map((x) => `row ${x.row}, ${x.reason}`).join(" ")}`].filter(Boolean).join(", ") + (rejected.length ? "" : ".") });
  }, theTrip);
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function icsOf(b) {
  const text = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n"), at = (ms) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`, flat = (d) => d.replace(/-/g, "");
  const fold = (l) => { const out = []; let line = ""; for (const c of l) { if (Buffer.byteLength(line + c) > 73) { out.push(line); line = ` ${c}`; } else line += c; } return [...out, line].join("\r\n"); };
  const one = (id, title, day, time, tz, endDay, endTime, endTz, more) => {
    const s = momentAt(day, time, tz), e = momentAt(endDay, endTime, endTz) ?? (s != null ? s + 3_600_000 : null);
    return ["BEGIN:VEVENT", `UID:${id}@concord-travel`, `DTSTAMP:${at(Date.now())}`, ...(s != null ? [`DTSTART:${at(s)}`, `DTEND:${at(e)}`] : [`DTSTART;VALUE=DATE:${flat(day)}`, `DTEND;VALUE=DATE:${flat(endDay && endDay > day ? endDay : addDays(day, 1))}`]), `SUMMARY:${text(title)}`, more && `DESCRIPTION:${text(more)}`, "END:VEVENT"].filter(Boolean);
  };
  const rows = [...b.bookings.filter((x) => x.status !== "cancelled" && x.date).map((x) => (x.type === "hotel" ? one(x.id, x.title, x.date, null, null, x.endDate) : one(x.id, [x.number, x.title].filter(Boolean).join(", "), x.date, x.time, x.startTz, x.type === "car" ? null : x.endDate, x.endTime, x.endTz, x.confirmationCode && `Confirmation ${x.confirmationCode}`))), ...b.days.flatMap((d) => d.events.filter((e) => e.kind === "plan").map((e) => one(e.id, e.text, d.day, e.time, e.place?.tz || b.trip.place?.tz, null, null, null, e.where)))];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Travel//EN", ...rows.flat(), "END:VCALENDAR", ""].map(fold).join("\r\n");
}
/** The whole trip as one page that opens with no signal and prints on paper. */
function pageOf(b) {
  const row = (e) => { const x = e.bookingId && !e.end ? b.bookings.find((k) => k.id === e.bookingId) : null; return `<li><time>${e.time ? clock(e.time) : ""}</time><div><b>${esc(e.text)}</b>${[x?.number, x?.confirmationCode && `Confirmation ${x.confirmationCode}`, x?.seat && `Seat ${x.seat}`, x?.address, e.where, e.note, x?.note].filter(Boolean).map((t) => `<br>${esc(t)}`).join("")}</div></li>`; };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(b.trip.name)}</title><style>body{font:16px/1.5 Georgia,serif;color:#2a1c10;background:#fbf5e6;max-width:680px;margin:0 auto;padding:24px 18px}h1{margin:0;font-size:30px}h2{font-size:18px;border-bottom:2px solid #7a4522;padding-bottom:4px;margin:28px 0 8px;break-after:avoid}ul{list-style:none;margin:0;padding:0}li{display:flex;gap:14px;padding:7px 0;border-bottom:1px solid #e2d5b8;break-inside:avoid}time{flex:0 0 74px;color:#6b4a2c}p{margin:4px 0}</style><h1>${esc(b.trip.name)}</h1><p>${say(b.trip.startDate, { year: "numeric" })} to ${say(b.trip.endDate, { year: "numeric" })}. ${esc(b.trip.destination)}</p>`
    + b.days.map((d) => `<h2>Day ${d.n}, ${say(d.day, { weekday: "long" })}</h2><ul>${d.events.map(row).join("") || "<li><time></time><div>Nothing planned</div></li>"}</ul>${d.bed ? `<p>Tonight: ${esc(d.bed.title)}</p>` : ""}`).join("")
    + (b.papers.length ? `<h2>Papers</h2><ul>${b.papers.map((p) => `<li><div>${esc(p.title)}${p.number ? `, ends ${esc(p.number.slice(3))}` : ""}${p.expiryDate ? `, good until ${say(p.expiryDate, { year: "numeric" })}` : ""}</div></li>`).join("")}</ul>` : "")
    + (b.notes.length ? `<h2>Know before you go</h2>${b.notes.map((n) => `<p><b>${esc(n.title)}</b><br>${esc(n.body)}</p>`).join("")}` : "")
    + `<p style="margin-top:28px;color:#6b4a2c">Saved ${say(b.today, { year: "numeric" })}. Changes made after that are not on this page.</p></html>`;
}
