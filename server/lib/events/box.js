// server/lib/events/box.js
//
// The Box Office: a host's events, the page their guests reply on, the guest list,
// the door, the floor, the running order and the back office.
//
// It reads and writes the same event records as the older event-*, tier-* and
// registration-* actions. No ticket money is taken or recorded here.
//
// Three kinds of caller:
//   the host     signed in, their own events only
//   a guest      no account. Reaches one published page by its address, and their own
//                reply by the secret on their ticket
//   the door     no account. Holds one long key for one event; sees names, never emails
import crypto from "node:crypto";
import { addDays, momentAt, zoneAt } from "../travel/geo.js";
import { COLOURS, FROM_OLD, KINDS, LAYOUTS, PAIRS, THEMES, TO_OLD } from "./kinds.js";

const bad = (error) => ({ ok: false, error });
const clean = (v, max = 200) => String(v ?? "").replace(/[^\P{Cc}\n\t]/gu, " ").trim().slice(0, max);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
const isMail = (v) => /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]{2,}$/.test(v);
const whole = (v, lo, hi) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined; };
const cash = (v) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1e9 ? Math.round(n * 100) / 100 : undefined; };
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const sayDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
export const sayTime = (t) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3, 5)} ${Number(t.slice(0, 2)) < 12 ? "AM" : "PM"}`;
const zoneOk = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return !!tz; } catch { return false; } };
const same = (a, b) => { const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || "")); return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
// No 0, 1, I, L or O: a code gets read aloud at a noisy door.
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const placeOf = (p) => { const lat = Number(p?.lat), lng = Number(p?.lng); return p && p.lat != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { label: clean(p.label, 200) || null, lat, lng, tz: zoneAt(lat, lng) } : null; };

const MAX_GUESTS = 5000, MAX_PHOTO = 420_000, MAX_PHOTOS = 20, MAIL_AT_ONCE = 300, MAIL_A_DAY = 3;
const REPLIES = ["yes", "maybe", "no", "waiting"];

/** Every list an event has, made if an older record lacks it. */
function complete(e) { for (const k of ["tasks", "vendors", "tiers", "registrations", "budgetLines", "agenda", "seatTables", "blasts"]) if (!Array.isArray(e[k])) e[k] = []; return e; }

/** A page nobody has designed yet, so an event always has something to look at. */
export function firstDesign(kind) {
  const k = KINDS[kind];
  return { theme: k.theme, layout: k.layout, type: "theme", colour: "theme", headline: "", line: k.line, blurb: "", showMap: true, showDay: true, showCount: false, plusOnes: k.plusOnes, meals: [], askAccess: !!k.askAccess, access: "", questions: [], maybe: false, photo: null };
}

export function boxOf(e) {
  complete(e);
  const b = (e.boxOffice ||= {});
  if (!KINDS[b.kind]) b.kind = FROM_OLD[e.type] || "custom";
  if (!b.draft) {
    b.draft = { ...firstDesign(b.kind), headline: clean(e.publicPage?.headline, 120), blurb: clean(e.publicPage?.blurb, 1200) };
    // A page published on the old screens stays published, looking like its first design.
    if (e.publicPage?.published && !b.live) b.live = { ...b.draft, at: e.publicPage.publishedAt || null };
  }
  return b;
}
const placesOf = (e) => { const b = boxOf(e); if (b.capacity !== undefined) return b.capacity; const n = e.tiers.reduce((x, t) => x + Math.max(0, Number(t.quantity) || 0), 0); return n || (e.guestCount > 0 ? e.guestCount : null); };
const replyOf = (r) => (r.reply ? r.reply : "yes");
const sizeOf = (r) => (replyOf(r) === "no" ? 0 : Math.max(1, Math.round(Number(r.quantity) || 1)));
const inOf = (r) => Math.min(sizeOf(r), r.arrived ?? (r.checkedIn ? sizeOf(r) : 0));
const comes = (r) => replyOf(r) === "yes" && !r.queued;
const peopleOf = (r) => Array.from({ length: sizeOf(r) }, (_, i) => ({ name: clean(r.people?.[i]?.name, 120) || (i ? `${r.name}'s guest${sizeOf(r) > 2 ? ` ${i}` : ""}` : r.name), meal: r.people?.[i]?.meal || (i ? null : r.meal) || null }));

/** The clock at the event: where it is pinned, or the host's own. */
const zoneOf = (e) => e.boxOffice?.place?.tz || e.boxOffice?.tz || "UTC";
const startsAt = (e) => momentAt(e.date?.slice(0, 10), e.boxOffice?.start || null, zoneOf(e));
function endsAt(e) { const b = boxOf(e), s = startsAt(e); if (s == null) return null; if (!b.end) return s + 3 * 3_600_000; return momentAt(b.end <= b.start ? addDays(e.date.slice(0, 10), 1) : e.date.slice(0, 10), b.end, zoneOf(e)); }

const linkOf = (e) => (e.publicPage?.published && e.publicPage.slug ? `/e/${e.publicPage.slug}` : null);
function dayRows(e) {
  const b = boxOf(e), first = b.start ? mins(b.start) : 0;
  return e.agenda.map((x) => ({ id: x.id, title: x.title, time: isTime(x.startTime) ? x.startTime : null, minutes: Math.max(0, Number(x.durationMin) || 0), where: x.track && x.track !== "Main" ? x.track : null, who: x.owner || null, note: x.notes || null, backstage: x.backstage === true, next: x.next === true }))
    // A night runs past midnight: 00:30 belongs after 23:00, and a sound check before doors stays first.
    .map((x) => { const at = x.time ? mins(x.time) + (x.next ? 1440 : 0) : null, end = at == null ? null : at + x.minutes; return { ...x, at, end: end == null ? null : `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`, before: at != null && at < first }; })
    .sort((p, q) => (p.at ?? 1e9) - (q.at ?? 1e9) || p.minutes - q.minutes);
}
export function countsOf(e) {
  const g = e.registrations, sum = (list, f = sizeOf) => list.reduce((n, r) => n + f(r), 0), yes = g.filter(comes), places = placesOf(e), coming = sum(yes);
  return { parties: g.length, coming, maybe: sum(g.filter((r) => replyOf(r) === "maybe")), no: g.filter((r) => replyOf(r) === "no").length, unanswered: g.filter((r) => replyOf(r) === "waiting").length, queue: sum(g.filter((r) => r.queued)), arrived: sum(yes, inOf), places, left: places == null ? null : Math.max(0, places - coming) };
}

/** What a guest sees. The preview and the real page are both made here, so they can't disagree. */
export function pageOf(e, d) {
  const b = boxOf(e), c = countsOf(e), day = e.date?.slice(0, 10) || null, over = endsAt(e) != null ? endsAt(e) < Date.now() : day ? addDays(day, 1) < new Date().toISOString().slice(0, 10) : false;
  const shut = e.status === "cancelled" ? "This event has been called off." : over ? "This event has been and gone." : b.replyBy && Date.now() > (momentAt(b.replyBy, "23:59", zoneOf(e)) ?? Infinity) ? "Replies have closed. Ask the host if you still want to come." : null;
  return {
    event: { name: e.name, kind: b.kind, day, start: b.start || null, end: b.end || null, venue: e.venue || null, address: b.address || null, place: d.showMap ? b.place || null : null, host: b.host || null, tz: zoneOf(e), startsAt: startsAt(e), cancelled: e.status === "cancelled" },
    design: { theme: d.theme, layout: d.layout, type: d.type, colour: d.colour, headline: d.headline || e.name, line: d.line, blurb: d.blurb, access: d.access || null, photo: d.photo || null },
    ask: { plusOnes: d.plusOnes, meals: d.meals, access: d.askAccess, questions: d.questions, maybe: d.maybe, replyBy: b.replyBy || null },
    day: d.showDay ? dayRows(e).filter((x) => !x.backstage && x.time).map(({ title, time, end, minutes, where }) => ({ title, time, end, minutes, where })) : [],
    coming: d.showCount ? c.coming : null, full: c.left === 0, queue: b.queueOn !== false, closed: shut,
  };
}
const ticketOf = (e, r) => {
  const at = e.seatTables.filter((t) => t.seats.some((x) => x.registrationId === r.id)).map((t) => t.label);
  const line = r.queued ? e.registrations.filter((x) => x.queued).sort((a, b) => a.queued - b.queued).findIndex((x) => x.id === r.id) + 1 : null;
  return { name: r.name, email: r.email || null, reply: replyOf(r), size: sizeOf(r), people: peopleOf(r), access: r.access || null, answers: r.answers || {}, note: r.notes || null, code: comes(r) ? r.ticketCode : null, inLine: line, arrived: inOf(r), tables: comes(r) && r.showTable !== false ? at : [], noMail: r.noMail === true };
};

/** Lets the longest-waiting party that fits in, until nobody else does. */
function moveLine(e) {
  const let_ = [];
  for (const r of e.registrations.filter((x) => x.queued).sort((a, b) => a.queued - b.queued)) { const left = countsOf(e).left; if (left == null || sizeOf(r) <= left) { delete r.queued; let_.push(r.name); } }
  return let_;
}
/** Gives up seats a party no longer needs. */
function trimSeats(e, r) {
  let keep = comes(r) ? sizeOf(r) : 0; const people = peopleOf(r);
  for (const t of e.seatTables) t.seats = t.seats.filter((x) => x.registrationId !== r.id || keep-- > 0);
  let i = 0; for (const t of e.seatTables) for (const x of t.seats) if (x.registrationId === r.id) x.guestName = people[i++]?.name || r.name;
}

/** Reads a reply against what this page asks. The host may leave gaps; a guest may not. */
function readReply(e, d, p, was, byHost) {
  const name = clean(p.name ?? was?.name, 120); if (!name) return bad("Whose name is it under?");
  const email = clean(p.email ?? was?.email, 200).toLowerCase(); if (email ? !isMail(email) : !byHost) return bad(email ? "That email address doesn't look right." : "Add an email address, so the host can reach you.");
  const reply = p.reply ?? was?.reply ?? (byHost ? "waiting" : null); if (!REPLIES.includes(reply) || (!byHost && (reply === "waiting" || (reply === "maybe" && !d.maybe)))) return bad("Are you coming? Choose an answer.");
  const top = byHost ? 50 : 1 + d.plusOnes, size = whole(p.size ?? was?.quantity ?? 1, 1, top); if (!size) return bad(!byHost && top === 1 ? "This invitation is for one person." : `A party here can be 1 to ${top}.`);
  const given = Array.isArray(p.people) ? p.people : was?.people || [], people = [];
  for (let i = 0; i < size; i++) {
    const who = clean(given[i]?.name, 120), meal = clean(given[i]?.meal, 80) || null;
    if (meal && !d.meals.includes(meal) && !(byHost && !d.meals.length)) return bad(`"${meal}" isn't one of the choices.`);
    if (!byHost && reply === "yes" && d.meals.length && !meal) return bad(`Choose a meal for ${i ? who || `guest ${i + 1}` : "yourself"}.`);
    people.push({ name: i ? who : name, meal });
  }
  const access = clean(p.access ?? was?.access, 400) || null, answers = {};
  if (access && !d.askAccess && !byHost) return bad("This page doesn't ask for that.");
  const said = p.answers && typeof p.answers === "object" ? p.answers : was?.answers || {}; for (const q of d.questions) { const a = clean(said[q.id], 300); if (a) answers[q.id] = a; }
  return { ok: true, reg: { name, email, reply, quantity: size, people, meal: people[0]?.meal || null, access, answers, notes: clean(p.note ?? was?.notes, 400) } };
}

/** What doesn't add up, soonest trouble first. Each one names the room that fixes it. */
function checksFor(e, today) {
  const b = boxOf(e), c = countsOf(e), out = [], day = e.date?.slice(0, 10), away = day ? Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000) : null; if (e.status === "cancelled" || (away != null && away < 0)) return out;
  const say = (id, text, room, open = null) => out.push({ id, text, room, open });
  if (!day) say("day", "There's no date yet.", "lobby", "edit"); else if (!b.start) say("start", "There's no start time, so guests won't know when to come.", "lobby", "edit");
  if (!e.venue) say("venue", "Nobody has been told where it is.", "lobby", "edit");
  if (c.places != null && c.coming > c.places) say("over", `${c.coming} are coming and there are ${c.places} places.`, "guests");
  if (linkOf(e) && JSON.stringify(b.draft) !== JSON.stringify({ ...b.live, at: undefined })) say("draft", "You changed the page. Guests still see the old one.", "page");
  if (e.seatTables.length) {
    const sat = new Map(); for (const t of e.seatTables) for (const x of t.seats) sat.set(x.registrationId, (sat.get(x.registrationId) || 0) + 1);
    const seats = e.seatTables.reduce((n, t) => n + t.capacity, 0), standing = e.registrations.filter(comes).reduce((n, r) => n + Math.max(0, sizeOf(r) - (sat.get(r.id) || 0)), 0);
    if (seats < c.coming) say("seats", `${many(c.coming - seats, "guest")} more than there are seats.`, "floor"); else if (standing) say("standing", `${many(standing, "guest")} without a seat.`, "floor");
  }
  const rows = dayRows(e).filter((x) => x.at != null && x.minutes && x.who);
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) if (rows[i].who.toLowerCase() === rows[j].who.toLowerCase() && rows[j].at < rows[i].at + rows[i].minutes) say(`clash:${rows[j].id}`, `${rows[i].who} is down for "${rows[i].title}" and "${rows[j].title}" at the same time.`, "show", rows[j].id);
  for (const v of e.vendors) if (!v.booked && away != null && away <= 30) say(`vendor:${v.id}`, `${v.name} isn't booked yet.`, "office", v.id);
  for (const t of e.tasks) if (!t.done && isDay(t.dueDate) && t.dueDate < today) say(`task:${t.id}`, `"${t.title}" was due ${sayDay(t.dueDate)}.`, "office", t.id);
  if (b.draft.meals.length) { const n = e.registrations.filter(comes).reduce((x, r) => x + peopleOf(r).filter((q) => !q.meal).length, 0); if (n) say("meals", `${many(n, "guest")} with no meal chosen.`, "guests"); }
  if (c.unanswered && away != null && away <= 21) say("quiet", `${many(c.unanswered, "invitation")} still not answered.`, "guests");
  return out;
}

export function registerBoxOffice(registerLensAction, { getEventsState, saveEvents, uid, find, call, mail, open: openTo = registerLensAction, random = crypto.randomBytes }) {
  const letters = (n) => Array.from(random(n), (b) => LETTERS[b % LETTERS.length]).join(""), secret = () => Buffer.from(random(18)).toString("base64url");
  const who = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon", stamp = () => new Date().toISOString();
  const done = (result) => { saveEvents(); return { ok: true, result }; };
  /** Runs for the signed-in host, with the event when one is named. */
  const on = (name, f, { any } = {}) => registerLensAction("events", name, async (ctx, _a, p = {}) => {
    const s = getEventsState(); if (!s) return bad("Events is not available right now.");
    const userId = who(ctx); if (!s.events.has(userId)) s.events.set(userId, []); const events = s.events.get(userId);
    const e = p.eventId ? events.find((x) => x.id === p.eventId) : null; if (!any && !e) return bad("That event was not found."); if (e) boxOf(e);
    return f({ s, events, e, b: e?.boxOffice, ctx, userId }, p);
  });
  function newGuest(e, source) {
    let ticketCode; do ticketCode = `${letters(3)}-${letters(4)}`; while (e.registrations.some((r) => r.ticketCode === ticketCode));
    return { id: uid("reg"), ticketCode, secret: secret(), source, registeredAt: new Date().toISOString(), checkedIn: false, checkedInAt: null, tierId: null, tierName: null, amountPaid: 0 };
  }
  const guest = (e, id) => e.registrations.find((r) => r.id === id);
  /** Finds a published event by the address of its page. */
  const bySlug = (slug) => { const s = getEventsState(); if (s && slug) for (const list of s.events.values()) { const e = (list || []).find((x) => x.publicPage?.published && x.publicPage.slug === String(slug)); if (e && boxOf(e).live) return e; } return null; };
  const guestView = (e, r) => {
    const seats = e.seatTables.filter((t) => t.seats.some((x) => x.registrationId === r.id)).map((t) => ({ id: t.id, label: t.label, n: t.seats.filter((x) => x.registrationId === r.id).length }));
    return { id: r.id, name: r.name, email: r.email || null, reply: replyOf(r), size: sizeOf(r), people: peopleOf(r), access: r.access || null, answers: r.answers || {}, note: r.notes || null, code: r.ticketCode, queued: !!r.queued, arrived: inOf(r), arrivedAt: r.checkedInAt || null, source: r.source || "older record", at: r.registeredAt || null, seats, seated: seats.reduce((n, x) => n + x.n, 0), link: linkOf(e) && r.secret ? `${linkOf(e)}#r=${r.secret}` : null, noMail: r.noMail === true };
  };

  function board({ events, e, userId }, p) {
    const today = isDay(p.today) ? p.today : stamp().slice(0, 10), rank = (x) => (!x.date ? 1 : x.date.slice(0, 10) < today ? 2 : 0);
    const sorted = [...events].sort((a, z) => rank(a) - rank(z) || (rank(a) === 2 ? -1 : 1) * String(a.date || "").localeCompare(String(z.date || "")));
    const list = sorted.map((x) => { const b = boxOf(x), c = countsOf(x); return { id: x.id, name: x.name, kind: b.kind, day: x.date?.slice(0, 10) || null, start: b.start || null, venue: x.venue || null, coming: c.coming, places: c.places, page: linkOf(x), state: x.status === "cancelled" ? "off" : rank(x) === 2 ? "past" : x.date?.slice(0, 10) === today ? "today" : "ahead" }; });
    e ||= sorted[0]; if (!e) return { today, events: list, event: null, kinds: KINDS };
    const b = boxOf(e), c = countsOf(e), checks = checksFor(e, today), meals = {};
    for (const r of e.registrations.filter(comes)) for (const q of peopleOf(r)) if (q.meal) meals[q.meal] = (meals[q.meal] || 0) + 1;
    const lines = e.budgetLines.filter((l) => l.kind !== "revenue").map((l) => ({ id: l.id, what: l.label, planned: Number(l.budgeted) || 0, spent: Number(l.actual) || 0, paid: !!l.paid }));
    const vendors = e.vendors.map((v) => ({ id: v.id, name: v.name, role: v.role, cost: Number(v.cost) || 0, spent: Number(v.spent) || 0, booked: !!v.booked, contact: v.contact || null, arrives: v.arrives || null }));
    const add = (list_, k) => Math.round(list_.reduce((n, x) => n + x[k], 0) * 100) / 100;
    const live = b.live && linkOf(e) ? b.live : null, day = e.date?.slice(0, 10) || null;
    return {
      today, events: list, kinds: KINDS,
      event: { ...list.find((x) => x.id === e.id), end: b.end || null, address: b.address || null, place: b.place || null, host: b.host || null, replyBy: b.replyBy || null, queueOn: b.queueOn !== false, tz: zoneOf(e), startsAt: startsAt(e), endsAt: endsAt(e), calendar: b.calendar || null, doorKey: b.doorKey || null },
      design: b.draft, published: !!live, publishedAt: live?.at || null, changed: !!live && JSON.stringify(b.draft) !== JSON.stringify({ ...live, at: undefined }),
      preview: pageOf(e, b.draft), counts: c, guests: e.registrations.map((r) => guestView(e, r)).sort((a, z) => a.name.localeCompare(z.name)), meals,
      tables: e.seatTables.map((t) => ({ id: t.id, label: t.label, seats: t.capacity, shape: t.shape, x: t.x || 0, y: t.y || 0, people: t.seats.map((x) => ({ name: x.guestName, guestId: x.registrationId || null })) })),
      show: dayRows(e), tasks: e.tasks.map((t) => ({ id: t.id, title: t.title, due: t.dueDate || null, done: !!t.done })), vendors,
      money: { currency: b.currency || null, lines, planned: add(lines, "planned") + add(vendors, "cost"), spent: add(lines, "spent") + add(vendors, "spent"), limit: e.budget || null },
      messages: [...e.blasts].reverse().map((m) => ({ id: m.id, subject: m.subject, body: m.body, to: m.segment, sent: m.delivered, of: m.recipientCount, at: m.sentAt, why: m.notSentReason || null, copy: m.delivered < m.recipientCount ? m.recipients.filter((x) => !x.sent && x.email).map((x) => x.email) : [] })),
      checks, next: nextFor(e, c, checks, live, day, today),
    };
  }
  function nextFor(e, c, checks, live, day, today) {
    if (day === today && e.status !== "cancelled") return { text: c.arrived ? `${c.arrived} of ${c.coming} are in` : "It's today. Open the door", why: "", room: "door", open: null };
    if (day && day < today) return { text: `${c.arrived} of ${c.coming} came`, why: "Use this event again for the next one", room: "lobby", open: "copy" };
    if (!live && !c.parties) return { text: "Put the page up, and send people the link", why: "They can reply without an account", room: "page", open: null };
    if (checks[0]) return { text: checks[0].text, why: checks.length > 1 ? `and ${checks.length - 1} more to look at` : "", room: checks[0].room, open: checks[0].open };
    return { text: "Everything adds up", why: c.left != null ? `${many(c.left, "place")} left` : "", room: null, open: null };
  }

  on("box-board", (d, p) => ({ ok: true, result: board(d, p) }), { any: true });
  on("box-find-place", async (_d, p) => { const q = clean(p.q, 160); if (q.length < 2) return bad("Type the place to look for."); const r = await find(q); if (!r?.ok) return bad("The map search isn't answering. Try again in a minute."); const seen = new Set(); return { ok: true, result: { places: (r.results || []).map((x) => placeOf({ label: x.display_name || x.displayName || x.name, lat: x.lat, lng: x.lng ?? x.lon })).filter((x) => x && !seen.has(x.label) && seen.add(x.label)) } }; }, { any: true });

  /** The event as Calendar keeps it. */
  function onCalendar(e) { const s = startsAt(e), day = e.date.slice(0, 10); return { title: e.name, location: [e.venue, boxOf(e).address].filter(Boolean).join(", "), ...(s == null ? { allDay: true, start: day, end: addDays(day, 1) } : { allDay: false, start: new Date(s).toISOString(), end: new Date(endsAt(e)).toISOString() }) }; }
  // ── Lobby ────────────────────────────────────────────────────────────
  on("box-event-save", async ({ events, e: was, ctx }, p) => {
    if (p.eventId && !was) return bad("That event was not found.");
    const b0 = was ? boxOf(was) : {}, name = clean(p.name ?? was?.name, 120), kind = p.kind ?? b0.kind ?? "custom"; if (!name) return bad("What are you putting on? Give it a name."); if (!KINDS[kind]) return bad("Choose what kind of event it is.");
    const day = p.day === undefined ? was?.date?.slice(0, 10) || null : p.day || null, start = p.start === undefined ? b0.start || null : p.start || null, end = p.end === undefined ? b0.end || null : p.end || null;
    if (day && !isDay(day)) return bad("That isn't a real date."); if ((start && !isTime(start)) || (end && !isTime(end))) return bad("Write times like 19:30."); if (end && !start) return bad("Add when it starts, too.");
    const places = p.places === undefined ? (was ? placesOf(was) : null) : whole(p.places, 1, 100_000); if (places === undefined) return bad("Places is a whole number, or empty for no limit.");
    const replyBy = p.replyBy === undefined ? b0.replyBy || null : p.replyBy || null; if (replyBy && (!isDay(replyBy) || (day && replyBy > day))) return bad("Reply by a day that isn't after the event.");
    const e = was || { id: uid("evt"), budget: 0, guestCount: 0, status: "planning", visibility: "private", publicPage: null, createdAt: stamp() };
    Object.assign(e, { name, type: TO_OLD[kind] || "social", date: day, venue: clean(p.venue ?? was?.venue, 200) || null, guestCount: places || 0, updatedAt: stamp() });
    const before = b0.start; boxOf(e); const b = e.boxOffice;
    if (!was || (p.kind && p.kind !== b0.kind && !b.designed)) b.draft = { ...firstDesign(kind), headline: b.draft.headline, blurb: b.draft.blurb };
    Object.assign(b, { kind, start, end, capacity: places, replyBy, address: clean(p.address ?? b.address, 300) || null, host: clean(p.host ?? b.host, 120) || null, queueOn: p.queueOn === undefined ? b.queueOn !== false : p.queueOn === true, tz: !b.tz && zoneOk(p.tz) ? p.tz : b.tz || null });
    if (p.place !== undefined) b.place = placeOf(p.place);
    if (!was) {
      const first = start ? mins(start) : null;
      if (p.starter !== false && first != null) e.agenda = KINDS[kind].show.map(([off, long, title, back]) => { const at = first + off; return { id: uid("ag"), title, day, startTime: `${String(Math.floor((((at % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String((((at % 1440) + 1440) % 1440) % 60).padStart(2, "0")}`, durationMin: long, track: "Main", owner: "", notes: "", backstage: !!back, next: at >= 1440, createdAt: stamp() }; });
      if (p.starter !== false) e.tasks = KINDS[kind].tasks.map((title) => ({ id: uid("tk"), title, dueDate: null, done: false, createdAt: stamp() }));
      events.push(e);
    } else if (p.shift === true && before && start && before !== start) {
      const by = mins(start) - mins(before); for (const x of e.agenda) if (isTime(x.startTime)) { const at = mins(x.startTime) + (x.next ? 1440 : 0) + by; x.next = at >= 1440; const t = ((at % 1440) + 1440) % 1440; x.startTime = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; }
    }
    const let_ = moveLine(e); let cal = "";
    if (b.calendar && e.date) { const r = await call("calendar", "events-update", ctx, { id: b.calendar.eventId, ...onCalendar(e) }); if (r?.ok) cal = " Your calendar has the change too."; else { b.calendar = null; cal = " It wasn't on your calendar any more. Put it back from the back office."; } }
    return done({ event: { id: e.id, name }, note: was ? `${name} is saved.${cal}${let_.length ? ` ${let_.join(", ")} came off the waiting list.` : ""}` : `${name} is in the lobby. Nothing is public yet.` });
  }, { any: true });
  on("box-event-copy", ({ events, e }, p) => {
    if (!isDay(p.day)) return bad("Choose the day of the next one."); const copy = structuredClone(e);
    const fresh = (list, pre) => list.map((x) => ({ ...x, id: uid(pre) }));
    Object.assign(copy, { id: uid("evt"), name: clean(p.name, 120) || e.name, date: p.day, status: "planning", visibility: "private", publicPage: null, registrations: [], blasts: [], createdAt: stamp(), agenda: fresh(copy.agenda, "ag").map((x) => ({ ...x, day: p.day })), tasks: fresh(copy.tasks, "tk").map((x) => ({ ...x, done: false, dueDate: null })), vendors: fresh(copy.vendors, "vn").map((x) => ({ ...x, booked: false, spent: 0 })), budgetLines: fresh(copy.budgetLines, "bl").map((x) => ({ ...x, actual: 0, paid: false })), seatTables: fresh(copy.seatTables, "tbl").map((x) => ({ ...x, seats: [] })) });
    for (const k of ["live", "calendar", "doorKey", "replyBy"]) delete copy.boxOffice[k]; tidyPhotos(copy.boxOffice); events.push(copy);
    return done({ event: { id: copy.id, name: copy.name }, note: `${copy.name} on ${sayDay(p.day)}: same page, running order, floor and suppliers. The guest list starts empty.` });
  });
  on("box-event-off", ({ e }, p) => { e.status = p.off === false ? "planning" : "cancelled"; return done({ note: p.off === false ? `${e.name} is back on.` : `${e.name} is called off. Its page says so. Nobody has been emailed.` }); });
  on("box-event-delete", async ({ events, e, b, ctx }) => { if (b.calendar) await call("calendar", "events-delete", ctx, { id: b.calendar.eventId }); events.splice(events.indexOf(e), 1); return done({ note: `${e.name} is gone, with its page and guest list.` }); });
  on("box-calendar", async ({ e, b, ctx }, p) => {
    if (p.remove === true) { if (b.calendar) await call("calendar", "events-delete", ctx, { id: b.calendar.eventId }); b.calendar = null; return done({ note: "Off your calendar. The event is still here." }); }
    if (b.calendar) return { ok: true, result: { eventId: b.calendar.eventId, already: true, note: "It's already on your calendar." } }; if (!e.date) return bad("Give the event its date first.");
    const r = await call("calendar", "events-create", ctx, onCalendar(e)), eventId = r?.result?.event?.id;
    if (!r?.ok || !eventId) return bad(r?.error || "Calendar did not take it. Nothing was added."); b.calendar = { eventId, at: stamp() }; return done({ eventId, note: "It's on your calendar. Your guests aren't told." });
  });

  /** Only the picture on the draft and the one guests see are kept. */
  const tidyPhotos = (b) => { for (const id of Object.keys(b.photos || {})) if (id !== b.draft.photo?.id && id !== b.live?.photo?.id) delete b.photos[id]; };
  // ── The page ─────────────────────────────────────────────────────────
  on("box-design-save", ({ e, b }, p) => {
    const d = { ...b.draft }, pick = (k, from, say) => { if (p[k] === undefined) return true; if (!from.includes(p[k])) return say; d[k] = p[k]; return true; };
    for (const r of [pick("theme", THEMES, "That look isn't one of the choices."), pick("layout", LAYOUTS, "That layout isn't one of the choices."), pick("type", PAIRS, "That lettering isn't one of the choices."), pick("colour", COLOURS, "That colour isn't one of the choices.")]) if (r !== true) return bad(r);
    for (const [k, n] of [["headline", 120], ["line", 120], ["blurb", 1200], ["access", 600]]) if (p[k] !== undefined) d[k] = clean(p[k], n);
    for (const k of ["showMap", "showDay", "showCount", "askAccess", "maybe"]) if (p[k] !== undefined) d[k] = p[k] === true;
    if (p.plusOnes !== undefined) { const n = whole(p.plusOnes, 0, 10); if (n == null) return bad("Guests can bring 0 to 10 people."); d.plusOnes = n; }
    if (p.meals !== undefined) d.meals = [...new Set((Array.isArray(p.meals) ? p.meals : []).map((x) => clean(x, 80)).filter(Boolean))].slice(0, 12);
    if (p.questions !== undefined) d.questions = (Array.isArray(p.questions) ? p.questions : []).map((q) => ({ id: b.draft.questions.some((x) => x.id === q?.id) ? q.id : uid("q"), text: clean(q?.text, 160) })).filter((q) => q.text).slice(0, 5);
    b.draft = d; b.designed = true; return done({ preview: pageOf(e, d), note: "" });
  });
  on("box-photo-save", ({ events, b }, p) => {
    if (p.remove === true) { b.draft = { ...b.draft, photo: null }; tidyPhotos(b); return done({ note: "The picture is off the page." }); }
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(p.data || "")); if (!m) return bad("Use a JPEG, PNG or WebP picture."); if (p.data.length > MAX_PHOTO) return bad("That picture is too big. Try a smaller one.");
    const head = Buffer.from(m[2].slice(0, 24), "base64"), real = head.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? "jpeg" : head.subarray(1, 4).toString("latin1") === "PNG" ? "png" : head.subarray(8, 12).toString("latin1") === "WEBP" ? "webp" : null; if (real !== m[1]) return bad("That file isn't the picture it says it is.");
    if (events.reduce((n, x) => n + Object.keys(x.boxOffice?.photos || {}).length, 0) >= MAX_PHOTOS) return bad(`You can keep ${MAX_PHOTOS} pictures. Take one off an old event first.`);
    const id = uid("ph"); (b.photos ||= {})[id] = p.data; b.draft = { ...b.draft, photo: { id, by: clean(p.by, 80) || null, alt: clean(p.alt, 160) || null } }; b.designed = true; tidyPhotos(b); return done({ photo: b.draft.photo, note: "" });
  });
  on("box-photo", ({ b }, p) => ({ ok: true, result: { data: b.photos?.[p.id] || null } }));
  on("box-publish", ({ e, b }, p) => {
    if (p.off === true) { if (e.publicPage) e.publicPage.published = false; b.live = null; tidyPhotos(b); e.visibility = "private"; return done({ note: "The page is down. Replies you already have are safe." }); }
    if (!e.date) return bad("Give the event its date before you publish."); if (e.status === "cancelled") return bad("This event is called off. Put it back on first.");
    const again = !!linkOf(e); e.visibility = "public"; e.publicPage ||= { slug: null, published: false, headline: "", blurb: "", views: 0 };
    e.publicPage.slug ||= `${e.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "event"}-${letters(5).toLowerCase()}`;
    b.live = { ...structuredClone(b.draft), at: stamp() }; tidyPhotos(b); for (const r of e.registrations) r.secret ||= secret();
    Object.assign(e.publicPage, { published: true, publishedAt: b.live.at, headline: b.live.headline, blurb: b.live.blurb });
    return done({ url: linkOf(e), first: !again, note: again ? "Guests see the new page now." : "Your page is up. Anyone with the link can reply." });
  });

  // ── Guests ───────────────────────────────────────────────────────────
  /** Puts a read reply on the list. Coming and no room left means the waiting list, unless the host is the one adding. */
  function take(e, was, read, source, { host }) {
    const b = boxOf(e), others = e.registrations.filter((r) => r !== was && comes(r)).reduce((n, r) => n + sizeOf(r), 0), places = placesOf(e), had = was && comes(was) ? sizeOf(was) : 0;
    const full = read.reg.reply === "yes" && places != null && others + read.reg.quantity > places && !host;
    if (full && was && had) return bad(`There isn't room for ${read.reg.quantity}. Your place for ${had} is still kept.`);
    if (full && b.queueOn === false) return bad(places - others > 0 ? `There ${places - others === 1 ? "is 1 place" : `are ${places - others} places`} left.` : "It's full. There's no waiting list.");
    if (!was && e.registrations.length >= MAX_GUESTS) return bad("This list is as long as it can be.");
    const r = was || newGuest(e, source); Object.assign(r, read.reg); r.secret ||= secret(); if (!was) e.registrations.push(r);
    if (full) r.queued ||= Date.now(); else delete r.queued;
    if (!comes(r)) Object.assign(r, { checkedIn: false, checkedInAt: null, arrived: 0 }); else if (r.arrived > sizeOf(r)) r.arrived = sizeOf(r);
    trimSeats(e, r); r.updatedAt = stamp(); return { ok: true, r, let_: moveLine(e) };
  }
  const letIn = (list) => (list.length ? ` ${list.join(", ")} came off the waiting list.` : "");
  on("box-guest-save", ({ e, b }, p) => {
    const was = p.id ? guest(e, p.id) : null; if (p.id && !was) return bad("That guest was not found.");
    const read = readReply(e, b.draft, p, was, true); if (!read.ok) return read;
    if (read.reg.email && e.registrations.some((r) => r !== was && r.email === read.reg.email)) return bad(`${read.reg.email} is already on the list.`);
    const t = take(e, was, read, was?.source || "you", { host: true }); if (!t.ok) return t; const c = countsOf(e);
    return done({ guest: guestView(e, t.r), note: `${t.r.name} is ${was ? "saved" : "on the list"}.${c.places != null && c.coming > c.places ? ` That's ${c.coming} for ${c.places} places.` : ""}${letIn(t.let_)}` });
  });
  on("box-guest-delete", ({ e }, p) => { const r = guest(e, p.id); if (!r) return bad("That guest was not found."); e.registrations.splice(e.registrations.indexOf(r), 1); for (const t of e.seatTables) t.seats = t.seats.filter((x) => x.registrationId !== r.id); const tier = e.tiers.find((t) => t.id === r.tierId); if (tier) tier.sold = Math.max(0, tier.sold - (Number(r.quantity) || 0)); return done({ note: `${r.name} is off the list. They aren't told.${letIn(moveLine(e))}` }); });
  on("box-guest-letin", ({ e }, p) => { const r = guest(e, p.id); if (!r?.queued) return bad("They aren't on the waiting list."); delete r.queued; return done({ note: `${r.name} has a place now. Their ticket page says so.` }); });
  on("box-guests-import", ({ e, b }, p) => {
    if (!Array.isArray(p.rows)) return bad("Send the guests as a list."); const out = []; let added = 0, updated = 0;
    p.rows.slice(0, 2000).forEach((row, i) => {
      const given = row && typeof row === "object" ? row : {}, email = clean(given.email, 200).toLowerCase(), was = e.registrations.find((r) => (email ? r.email === email : clean(given.name, 120) && r.name.toLowerCase() === clean(given.name, 120).toLowerCase()));
      const word = clean(given.reply, 20).toLowerCase(), reply = /^(y|yes|coming|attending|accepted|going|confirmed)/.test(word) ? "yes" : /^(n|no|declin|not )/.test(word) ? "no" : /^(maybe|tentative)/.test(word) ? "maybe" : was ? replyOf(was) : "waiting";
      const meal = clean(given.meal, 80), know = b.draft.meals.find((m) => m.toLowerCase() === meal.toLowerCase());
      const read = readReply(e, b.draft, { name: given.name, email, reply, size: given.size || was?.quantity || 1, people: [{ meal: know || (b.draft.meals.length ? null : meal) }, ...(was?.people || []).slice(1)], note: [clean(given.note, 300), meal && !know && b.draft.meals.length ? `Asked for: ${meal}` : ""].filter(Boolean).join(" ") }, was, true);
      if (!read.ok) return out.push({ row: i + 1, reason: read.error }); const t = take(e, was, read, was?.source || "import", { host: true }); if (!t.ok) return out.push({ row: i + 1, reason: t.error }); if (was) updated++; else added++;
    });
    return done({ added, updated, rejected: out, note: [`${added} added`, updated && `${updated} updated`, out.length && `${out.length} not added: ${out.slice(0, 3).map((x) => `row ${x.row}, ${x.reason}`).join(" ")}`].filter(Boolean).join(", ") + (out.length ? "" : ".") });
  });
  on("box-message-send", async ({ e, userId, ctx }, p) => {
    const subject = clean(p.subject, 200), body = String(p.body ?? "").trim().slice(0, 4000), to = p.to || "coming"; if (!subject || !body) return bad("Write a subject and a message.");
    const want = { coming: comes, waiting: (r) => replyOf(r) === "waiting", queue: (r) => r.queued, everyone: () => true }[to]; if (!want) return bad("Choose who it's for.");
    if (e.blasts.filter((m) => m.delivered > 0 && Date.now() - Date.parse(m.sentAt) < 86_400_000).length >= MAIL_A_DAY) return bad(`That's ${MAIL_A_DAY} messages today. Give people a rest until tomorrow.`);
    const all = e.registrations.filter(want), skipped = all.filter((r) => r.noMail).length, list = all.filter((r) => r.email && !r.noMail); if (!list.length) return bad("Nobody there has an email address."); if (list.length > MAIL_AT_ONCE) return bad(`Gmail won't take ${list.length} at once. The most is ${MAIL_AT_ONCE}.`);
    const site = /^https?:\/\/[^/\s]+$/.test(p.site || "") ? p.site : "", page = linkOf(e), results = []; let why = null;
    for (const r of list) {
      if (why === "not linked") { results.push({ name: r.name, email: r.email, sent: false }); continue; }
      r.secret ||= secret(); const foot = page && site ? `\n\nYour ticket, or to change your reply or stop these emails:\n${site}${page}#r=${r.secret}` : "\n\nReply to this email if you'd rather not get these.";
      let got; try { got = await mail(ctx, userId, { to: `${r.name.replace(/[<>",\r\n]/g, " ")} <${r.email}>`, subject, body: body + foot }); } catch (x) { got = { ok: false, reason: String(x?.message || x) }; }
      if (!got?.ok) why = /no_token|not_linked|no_gmail|not_connected|disabled|no_connection/.test(got?.reason || "") ? "not linked" : got?.reason || "refused"; results.push({ name: r.name, email: r.email, sent: !!got?.ok });
    }
    const sent = results.filter((x) => x.sent).length; e.blasts.push({ id: uid("bl"), subject, body, segment: to, recipientCount: list.length, delivered: sent, status: sent === list.length ? "sent" : sent ? "partial" : "not_sent", notSentReason: sent < list.length ? why : null, recipients: results, sentAt: stamp() });
    return done({ sent, of: list.length, note: sent === list.length ? `Sent to ${many(sent, "guest")} from your Gmail.${skipped ? ` ${skipped} asked not to be emailed.` : ""}` : why === "not linked" ? "Not sent: your Gmail isn't linked. The message and the addresses are kept below, ready to copy." : `Sent to ${sent} of ${list.length}. The rest are listed below.` });
  });

  // ── The door ─────────────────────────────────────────────────────────
  /** Checks a party in, some or all of it. A scan sent twice, because the first answer never got back, counts once. The scan's own time counts, so a phone that was offline keeps the true order. */
  function admit(e, p) {
    const code = clean(p.code, 300).toUpperCase().replace(/^.*[/=]/, "").replace(/\s/g, ""), r = p.id ? guest(e, p.id) : e.registrations.find((x) => String(x.ticketCode).toUpperCase() === code || String(x.ticketCode).toUpperCase().replace("-", "") === code);
    if (!r) return bad("No ticket has that code."); const op = clean(p.at, 40); if (op && r.lastScan?.at === op) return { ok: true, r, n: r.lastScan.n, more: sizeOf(r) - inOf(r) }; const size = sizeOf(r), was = inOf(r), at = Date.parse(p.at), now = Date.now(), when = Number.isFinite(at) && at <= now + 60_000 && now - at < 86_400_000 ? new Date(at).toISOString() : stamp();
    if (replyOf(r) === "no") return bad(`${r.name} said they weren't coming.`); if (r.queued) return bad(`${r.name} is on the waiting list.`);
    if (was >= size) return { ok: false, error: `${r.name} is already in${r.checkedInAt ? `, since ${new Date(r.checkedInAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zoneOf(e) })}` : ""}.`, already: true };
    const n = p.people == null ? size - was : whole(p.people, 1, size - was); if (!n) return bad(`${r.name} has ${many(size - was, "place")} left on this ticket.`);
    if (replyOf(r) !== "yes") r.reply = "yes"; Object.assign(r, { arrived: was + n, checkedIn: true, checkedInAt: r.checkedInAt || when, ...(op ? { lastScan: { at: op, n } } : {}) });
    return { ok: true, r, n, more: size - was - n };
  }
  const admitted = (e, a) => ({ id: a.r.id, name: a.r.name, code: a.r.ticketCode, n: a.n, more: a.more, arrived: countsOf(e).arrived, coming: countsOf(e).coming, tables: ticketOf(e, a.r).tables, note: `${a.r.name} ${a.n > 1 ? `and ${a.n - 1} more are` : "is"} in.${a.more ? ` ${a.more} still to come.` : ""}` });
  const letOut = (e, p) => { const r = guest(e, p.id); if (!r || !inOf(r)) return bad("They haven't been checked in."); Object.assign(r, { arrived: 0, checkedIn: false, checkedInAt: null }); return { ok: true, r }; };
  on("box-check-in", ({ e }, p) => { const a = admit(e, p); return a.ok ? done(admitted(e, a)) : a; });
  on("box-check-out", ({ e }, p) => { const a = letOut(e, p); return a.ok ? done({ note: `${a.r.name} is back on the list. The stub is whole again.` }) : a; });
  function walkIn(e, p) {
    const size = whole(p.size || 1, 1, 50), name = clean(p.name, 120) || "Walk-in", c = countsOf(e); if (!size) return bad("How many people?"); const op = clean(p.at, 40), sent = op && e.registrations.find((r) => r.source === "door" && r.lastScan?.at === op && r.name === name); if (sent) return admit(e, { id: sent.id, at: op }); if (e.registrations.length >= MAX_GUESTS) return bad("This list is as long as it can be.");
    if (c.left != null && size > c.left && p.anyway !== true) return { ok: false, error: c.left ? `Only ${many(c.left, "place")} left.` : "It's full.", full: true };
    const r = Object.assign(newGuest(e, "door"), { name, email: "", reply: "yes", quantity: size, people: [{ name, meal: null }] }); e.registrations.push(r); return admit(e, { id: r.id, at: p.at });
  }
  on("box-walk-in", ({ e }, p) => { const a = walkIn(e, p); return a.ok ? done(admitted(e, a)) : a; });
  on("box-door-link", ({ e, b }, p) => { b.doorKey = p.off === true ? null : secret() + secret().slice(0, 8); e.publicPage ||= { slug: null, published: false, headline: "", blurb: "", views: 0 }; return done({ key: b.doorKey, note: p.off === true ? "The door link is off. Phones using it can't check anyone in." : "Send this link to whoever is on the door. It shows names, never emails." }); });

  // ── The floor ────────────────────────────────────────────────────────
  /** Where a new table goes: spread evenly on an empty floor, else the roomiest gap. */
  function spotFor(tables, i, n) {
    if (tables.length === i) { const cols = Math.min(n, Math.ceil(Math.sqrt(n * 1.5))), rows = Math.ceil(n / cols), row = Math.floor(i / cols), here = row === rows - 1 ? n - row * cols : cols; return [Math.round((((i % cols) + 0.5) / here) * 88 + 6), Math.round(((row + 0.5) / rows) * 84 + 8)]; }
    let best = [50, 50], far = -1; for (let y = 16; y <= 84; y += 17) for (let x = 12; x <= 88; x += 19) { const d = Math.min(...tables.map((t) => Math.hypot(t.x - x, (t.y - y) * 0.62))); if (d > far + 0.01) { far = d; best = [x, y]; } } return best;
  }
  on("box-table-save", ({ e }, p) => {
    const was = p.id ? e.seatTables.find((t) => t.id === p.id) : null; if (p.id && !was) return bad("That table was not found."); const seats = whole(p.seats ?? was?.capacity ?? 8, 1, 60); if (!seats) return bad("A table has 1 to 60 seats.");
    if (was && was.seats.length > seats) return bad(`${was.seats.length} people are sitting there. Move some first.`); const n = was ? 1 : whole(p.count ?? 1, 1, 60); if (!n) return bad("Add 1 to 60 tables at once.");
    const at = (v, old) => (v == null ? old : Math.min(100, Math.max(0, Number(v) || 0))), shape = ["round", "rectangle", "square"].includes(p.shape) ? p.shape : was?.shape || "round";
    for (let i = 0; i < n; i++) { let k = e.seatTables.length + 1; while (e.seatTables.some((t) => t.label === `Table ${k}`)) k++; const spot = spotFor(e.seatTables, i, n), label = clean(p.label, 40) || was?.label || `Table ${k}`; if (was) Object.assign(was, { label, capacity: seats, shape, x: at(p.x, was.x), y: at(p.y, was.y) }); else e.seatTables.push({ id: uid("tbl"), label: n > 1 ? `Table ${k}` : label, capacity: seats, shape, x: at(p.x, spot[0]), y: at(p.y, spot[1]), seats: [] }); }
    return done({ note: was ? "" : n > 1 ? `${n} tables are on the floor.` : `${e.seatTables.at(-1).label} is on the floor.` });
  });
  on("box-table-delete", ({ e }, p) => { const i = e.seatTables.findIndex((t) => t.id === p.id); if (i < 0) return bad("That table was not found."); const [t] = e.seatTables.splice(i, 1); return done({ note: `${t.label} is gone.${t.seats.length ? ` ${many(t.seats.length, "guest")} need a new seat.` : ""}` }); });
  const sit = (e, r, t) => { const people = peopleOf(r), taken = e.seatTables.reduce((n, x) => n + x.seats.filter((q) => q.registrationId === r.id).length, 0); for (let i = taken; i < people.length && t.seats.length < t.capacity; i++) t.seats.push({ guestName: people[i].name, registrationId: r.id }); };
  on("box-seat", ({ e }, p) => {
    const r = guest(e, p.guestId); if (!r) return bad("That guest was not found."); if (!p.tableId) { for (const t of e.seatTables) t.seats = t.seats.filter((x) => x.registrationId !== r.id); return done({ note: `${r.name} is up from the table.` }); }
    const t = e.seatTables.find((x) => x.id === p.tableId); if (!t) return bad("That table was not found."); if (!comes(r)) return bad(`${r.name} isn't down as coming.`);
    const room = t.capacity - t.seats.filter((x) => x.registrationId !== r.id).length, size = sizeOf(r); if (size > room) return bad(room > 0 ? `${t.label} has ${many(room, "seat")} free and ${r.name} is a party of ${size}.` : `${t.label} is full.`);
    for (const x of e.seatTables) x.seats = x.seats.filter((q) => q.registrationId !== r.id); sit(e, r, t); return done({ note: size > 1 ? `${r.name}'s ${size} are at ${t.label}.` : `${r.name} is at ${t.label}.` });
  });
  on("box-seat-all", ({ e }) => {
    if (!e.seatTables.length) return bad("Add some tables first."); const free = (t) => t.capacity - t.seats.length, sat = (r) => e.seatTables.some((t) => t.seats.some((x) => x.registrationId === r.id)), left = []; let n = 0;
    // Biggest parties first, each to the table it fills best, so nobody is split up.
    for (const r of e.registrations.filter((x) => comes(x) && !sat(x)).sort((a, b) => sizeOf(b) - sizeOf(a) || a.name.localeCompare(b.name))) { const t = e.seatTables.filter((x) => free(x) >= sizeOf(r)).sort((a, b) => free(a) - free(b))[0]; if (t) { sit(e, r, t); n += sizeOf(r); } else left.push(r.name); }
    if (!n && !left.length) return bad("Everyone coming already has a seat."); return done({ seated: n, left, note: `${many(n, "guest")} seated, every party together.${left.length ? ` No table has room for ${left.slice(0, 4).join(", ")}${left.length > 4 ? ` and ${left.length - 4} more` : ""}.` : ""}` });
  });

  // ── The running order ────────────────────────────────────────────────
  on("box-show-save", ({ e, b }, p) => {
    const was = p.id ? e.agenda.find((x) => x.id === p.id) : null; if (p.id && !was) return bad("That row was not found."); const title = clean(p.title ?? was?.title, 160); if (!title) return bad("What happens?"); const last = dayRows(e).filter((x) => x.at != null).at(-1);
    const time = p.time === undefined ? was?.startTime || last?.end || b.start || null : p.time; if (!isTime(time)) return bad("Write the time like 19:30."); const minutes = whole(p.minutes ?? was?.durationMin ?? 30, 0, 1440); if (minutes == null) return bad("How long, in minutes?");
    // Small hours belong to the night before when the event starts in the afternoon or later.
    const row = { title, startTime: time, durationMin: minutes, track: clean(p.where ?? (was?.track === "Main" ? "" : was?.track), 80) || "Main", owner: clean(p.who ?? was?.owner, 80), notes: clean(p.note ?? was?.notes, 400), backstage: p.backstage === undefined ? was?.backstage === true : p.backstage === true, next: !!b.start && mins(b.start) >= 720 && mins(time) < 360 };
    if (was) Object.assign(was, row); else e.agenda.push({ id: uid("ag"), day: e.date, createdAt: stamp(), ...row }); return done({ note: was ? "" : `${title} is in the running order.` });
  });
  on("box-show-delete", ({ e }, p) => { const i = e.agenda.findIndex((x) => x.id === p.id); if (i < 0) return bad("That row was not found."); const [x] = e.agenda.splice(i, 1); return done({ note: `${x.title} is out of the running order.` }); });
  on("box-show-late", ({ e }, p) => { const by = whole(p.by, -240, 240), rows = dayRows(e), i = rows.findIndex((x) => x.id === p.id); if (!by || i < 0 || rows[i].at == null) return bad("Choose a row and how many minutes."); for (const x of rows.slice(i)) { if (x.at == null) continue; const raw = e.agenda.find((q) => q.id === x.id), at = Math.max(0, x.at + by), t = at % 1440; raw.startTime = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; raw.next = at >= 1440; } return done({ note: `Everything from "${rows[i].title}" on is ${Math.abs(by)} minutes ${by > 0 ? "later" : "earlier"}.` }); });

  // ── The back office ──────────────────────────────────────────────────
  on("box-task-save", ({ e }, p) => { const was = p.id ? e.tasks.find((t) => t.id === p.id) : null; if (p.id && !was) return bad("That job was not found."); const title = clean(p.title ?? was?.title, 200); if (!title) return bad("What needs doing?"); const dueDate = p.due === undefined ? was?.dueDate || null : p.due || null; if (dueDate && !isDay(dueDate)) return bad("That isn't a real date."); const row = { title, dueDate, done: p.done === undefined ? was?.done === true : p.done === true }; if (was) Object.assign(was, row); else e.tasks.push({ id: uid("tk"), createdAt: stamp(), ...row }); return done({ note: "" }); });
  on("box-vendor-save", ({ e }, p) => { const was = p.id ? e.vendors.find((v) => v.id === p.id) : null; if (p.id && !was) return bad("That supplier was not found."); const name = clean(p.name ?? was?.name, 160), cost = cash(p.cost ?? was?.cost ?? 0), spent = cash(p.spent ?? was?.spent ?? 0), arrives = p.arrives === undefined ? was?.arrives || null : p.arrives || null; if (!name) return bad("Who is it?"); if (cost === undefined || spent === undefined) return bad("Write the amount as a number."); if (arrives && !isTime(arrives)) return bad("Write the time like 16:00."); const row = { name, role: clean(p.role ?? was?.role, 80) || "Supplier", cost: cost || 0, spent: spent || 0, contact: clean(p.contact ?? was?.contact, 160) || null, arrives, booked: p.booked === undefined ? was?.booked === true : p.booked === true }; if (was) Object.assign(was, row); else e.vendors.push({ id: uid("vn"), ...row }); return done({ note: was ? "" : `${name} is on the list. Concord doesn't contact them.` }); });
  on("box-line-save", ({ e }, p) => { const was = p.id ? e.budgetLines.find((l) => l.id === p.id) : null; if (p.id && !was) return bad("That cost was not found."); const label = clean(p.what ?? was?.label, 160), budgeted = cash(p.planned ?? was?.budgeted ?? 0), actual = cash(p.spent ?? was?.actual ?? 0); if (!label) return bad("What is it for?"); if (budgeted === undefined || actual === undefined) return bad("Write the amount as a number."); const row = { label, budgeted: budgeted || 0, actual: actual || 0, paid: p.paid === undefined ? was?.paid === true : p.paid === true }; if (was) Object.assign(was, row); else e.budgetLines.push({ id: uid("bl"), kind: "expense", category: "general", createdAt: stamp(), ...row }); return done({ note: "" }); });
  on("box-money-set", ({ e, b }, p) => { if (p.currency !== undefined) { const c = String(p.currency || "").toUpperCase(); if (c && !Intl.supportedValuesOf("currency").includes(c)) return bad("Use a three-letter currency code, such as USD."); b.currency = c || null; } if (p.limit !== undefined) { const n = cash(p.limit); if (n === undefined) return bad("Write the amount as a number."); e.budget = n || 0; } return done({ note: "" }); });
  for (const [name, key, what] of [["task", "tasks", "job"], ["vendor", "vendors", "supplier"], ["line", "budgetLines", "cost"], ["message", "blasts", "message"]]) on(`box-${name}-delete`, ({ e }, p) => { const i = e[key].findIndex((x) => x.id === p.id); if (i < 0) return bad(`That ${what} was not found.`); e[key].splice(i, 1); return done({ note: "" }); });

  on("box-export", (d, p) => {
    const b = board(d, p), slug = d.e.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "event";
    if (p.format === "csv") { const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; return { ok: true, result: { filename: `${slug}-guests.csv`, mime: "text/csv", content: `${[["Name", "Email", "Reply", "Party", "Meal", "With", "Access", ...b.design.questions.map((q) => q.text), "Table", "Arrived", "Code", "Note"], ...b.guests.map((g) => [g.name, g.email, g.queued ? "waiting list" : g.reply === "waiting" ? "" : g.reply, g.size, g.people[0]?.meal, g.people.slice(1).map((q) => (q.meal ? `${q.name} (${q.meal})` : q.name)).join("; "), g.access, ...b.design.questions.map((q) => g.answers[q.id]), g.seats.map((x) => x.label).join("; "), g.arrived, g.code, g.note])].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n` } }; }
    if (p.format === "ics") { const c = icsOf(d.e); return c ? { ok: true, result: { filename: `${slug}.ics`, mime: "text/calendar", content: c } } : bad("Give the event its date first."); }
    return { ok: true, result: { filename: `${slug}-running-sheet.html`, mime: "text/html", content: sheetOf(b) } };
  });

  // ── People without an account ────────────────────────────────────────
  // These never see the host, another guest, or an unpublished design. They run through
  // /api/public-share, which limits how often one address can ask.
  openTo("events", "box-page", (_ctx, _a, p = {}) => { const e = bySlug(p.slug); if (!e) return bad("not_found"); const b = e.boxOffice, r = p.r ? e.registrations.find((x) => same(x.secret, p.r)) : null; if (!r && !p.quiet) e.publicPage.views = (e.publicPage.views || 0) + 1; return { ok: true, result: { ...pageOf(e, b.live), ticket: r ? ticketOf(e, r) : null, stale: !!p.r && !r } }; });
  openTo("events", "box-reply", (_ctx, _a, p = {}) => {
    const e = bySlug(p.slug); if (!e) return bad("This page isn't up any more."); const b = e.boxOffice, was = p.r ? e.registrations.find((x) => same(x.secret, p.r)) : null; if (p.r && !was) return bad("That ticket link doesn't work any more. Ask the host for a new one.");
    if (p.stop !== undefined && was) { was.noMail = p.stop === true; return done({ ticket: ticketOf(e, was), note: was.noMail ? "You won't get emails about this event." : "You'll get the host's emails again." }); }
    const shut = pageOf(e, b.live).closed; if (shut && !(was && p.reply === "no")) return bad(shut); if (was && inOf(was)) return bad("You're already in. Ask at the door if something needs changing.");
    // Someone who can't make it shouldn't have to fill the rest in.
    const read = readReply(e, b.live, p.reply === "no" ? { ...p, size: 1, people: [], access: undefined } : p, was, false); if (!read.ok) return read;
    if (!was && e.registrations.some((r) => r.email === read.reg.email)) return bad("That email has already replied. Open the link on your ticket to change it, or ask the host.");
    if (was && read.reg.email !== was.email && e.registrations.some((r) => r !== was && r.email === read.reg.email)) return bad("That email is already on the list.");
    const t = take(e, was, read, was?.source || "page", { host: false }); if (!t.ok) return t; const said = t.r.queued ? "You're on the waiting list. Keep this page: it changes to a ticket if a place comes up." : { yes: "You're coming. This is your ticket.", maybe: "Thanks. Come back here when you know.", no: "Thanks for letting us know." }[t.r.reply];
    return done({ r: t.r.secret, ticket: ticketOf(e, t.r), note: said });
  });
  openTo("events", "box-page-photo", (_ctx, _a, p = {}) => { const e = bySlug(p.slug), data = e?.boxOffice.photos?.[e.boxOffice.live.photo?.id]; return data ? { ok: true, result: { data } } : bad("not_found"); });
  const byKey = (p) => { const s = getEventsState(); if (s && String(p.key || "").length >= 24) for (const list of s.events.values()) for (const e of list || []) if (e.boxOffice?.doorKey && same(e.boxOffice.doorKey, p.key)) return e; return null; };
  openTo("events", "box-door", (_ctx, _a, p = {}) => {
    const e = byKey(p); if (!e) return bad("This door link has been switched off. Ask the host for a new one."); let last = null;
    if (p.do === "in" || p.do === "walk") { const a = p.do === "in" ? admit(e, p) : walkIn(e, { ...p, anyway: false }); if (!a.ok) return a; last = admitted(e, a); saveEvents(); } else if (p.do === "out") { const a = letOut(e, p); if (!a.ok) return a; last = { note: `${a.r.name} is back on the list.` }; saveEvents(); }
    const c = countsOf(e), b = boxOf(e); return { ok: true, result: { event: { name: e.name, venue: e.venue || null, day: e.date?.slice(0, 10) || null, start: b.start || null, tz: zoneOf(e) }, coming: c.coming, arrived: c.arrived, last, guests: e.registrations.filter((r) => replyOf(r) !== "no" && !r.queued).map((r) => ({ id: r.id, name: r.name, code: r.ticketCode, size: sizeOf(r), arrived: inOf(r), at: r.checkedInAt || null, sure: replyOf(r) === "yes", tables: ticketOf(e, r).tables })).sort((a, z) => a.name.localeCompare(z.name)) } };
  });
}

const icsAt = (ms) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
function icsOf(e) {
  if (!e.date) return null; const b = boxOf(e), s = startsAt(e), day = e.date.slice(0, 10), flat = (d) => d.replace(/-/g, ""), text = (v) => String(v).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Events//EN", "BEGIN:VEVENT", `UID:${e.id}@concord-events`, `DTSTAMP:${icsAt(Date.now())}`, ...(s == null ? [`DTSTART;VALUE=DATE:${flat(day)}`, `DTEND;VALUE=DATE:${flat(addDays(day, 1))}`] : [`DTSTART:${icsAt(s)}`, `DTEND:${icsAt(endsAt(e))}`]), `SUMMARY:${text(e.name)}`, [e.venue, b.address].some(Boolean) && `LOCATION:${text([e.venue, b.address].filter(Boolean).join(", "))}`, "END:VEVENT", "END:VCALENDAR", ""].filter((x) => x !== false);
  return lines.map((l) => { const out = []; let line = ""; for (const c of l) { if (Buffer.byteLength(line + c) > 73) { out.push(line); line = ` ${c}`; } else line += c; } return [...out, line].join("\r\n"); }).join("\r\n");
}
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The day on paper, for whoever is running it: opens with no signal, prints on one or two sheets. */
function sheetOf(b) {
  const e = b.event, table = (head, rows) => (rows.length ? `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>` : ""), part = (title, html) => (html ? `<h2>${title}</h2>${html}` : "");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(e.name)}: running sheet</title><style>body{font:15px/1.45 system-ui,sans-serif;margin:24px auto;max-width:820px;padding:0 16px;color:#17191b}h1{margin:0}h2{margin:26px 0 6px;font-size:18px}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:5px 10px 5px 0;border-bottom:1px solid #d9d4c8;vertical-align:top}@media print{body{margin:0}tr{break-inside:avoid}}</style><h1>${esc(e.name)}</h1><p>${esc([e.day && sayDay(e.day), e.start && sayTime(e.start), e.venue, e.address].filter(Boolean).join(", "))}<br>${b.counts.coming} coming${b.counts.places ? ` of ${b.counts.places} places` : ""}</p>${part("Running order", table(["Time", "What", "Where", "Who", "Note"], b.show.map((x) => [x.time ? `${sayTime(x.time)}${x.minutes ? ` to ${sayTime(x.end)}` : ""}` : "", x.title + (x.backstage ? " (backstage)" : ""), x.where, x.who, x.note])))}${part("Suppliers", table(["Who", "For", "Arrives", "Contact", "Booked"], b.vendors.map((v) => [v.name, v.role, v.arrives ? sayTime(v.arrives) : "", v.contact, v.booked ? "Yes" : "Not yet"])))}${part("Meals", table(["Meal", "How many"], Object.entries(b.meals)))}${part("Access needs", table(["Guest", "What they told you"], b.guests.filter((g) => g.access && g.reply === "yes" && !g.queued).map((g) => [g.name, g.access])))}${part("Tables", table(["Table", "Who"], b.tables.map((t) => [t.label, t.people.map((x) => x.name).join(", ")])))}${part("Guests", table(["Name", "Party", "Table"], b.guests.filter((g) => g.reply === "yes" && !g.queued).map((g) => [g.name, g.size, g.seats.map((x) => x.label).join(", ")])))}</html>`;
}
