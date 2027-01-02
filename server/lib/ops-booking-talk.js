// Booking by chat, from both sides. A customer picks a service, a day and a time; the owner says
// yes or no; each hears what came of it. Every sentence about a booking is written here from the
// saved row, never by the AI, so "You're booked" can't be said about a booking that isn't there.
//
// Whatever changes a booking also writes down who has to be told, in one step. A restart in
// between leaves both done or neither.
import crypto from "node:crypto";
import { addDays, localNow, sayDay, sayNear, sayTime } from "./ops-days.js";
import { canWriteFirst, isVisitor, saveMessage } from "./ops-client-records.js";
import { ownerOf } from "./ops-escalations.js";
import { aboutMessage, enqueue } from "./ops-outbox.js";
import { bookingWish, namedServices, notNow, readWhenFor, waitWish, YES } from "./ops-booking-read.js";
import {
  acceptBooking, bookingByRef, cancelBooking, comingFor, declineBooking, expireHolds, freeTimes, moveBooking, nextFree, opensOn, requestBooking, rulesOf, servicesOf, takesBookings,
} from "./ops-booking.js";
import { joinWaitlist, leaveWaitlist, passOn, waitingAt, waitlistClock, waitsOf } from "./ops-waitlist.js";

const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());
const nowSec = (deps) => Math.floor(nowMs(deps) / 1000);
const DRAFT_FOR = 2 * 3600;
const MOST_AT_ONCE = 3; // bookings one customer can have coming up

export const todayAt = (business, deps) => localNow(business.config.timezone, nowMs(deps)).day;
export const shopName = (business) => business.config?.branded_name || business.name;
export const sayLength = (m) => (m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} hour${m < 120 ? "" : "s"}${m % 60 ? ` ${m % 60} minutes` : ""}`);
/** "Thursday, January 7 at 2 PM", always with the date, so a misread day is seen. */
export const sayWhen = (b, today) => `${b.day === today ? "today, " : b.day === addDays(today, 1) ? "tomorrow, " : ""}${sayDay(b.day, today)} at ${sayTime(b.minute)}`;
const sayJob = (b, today) => `${b.service}, ${sayWhen(b, today)}`;
const listed = (items, last = "or") => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}` : items[0] || "");

// ── What a customer has picked so far ───────────────────────────────────────

function readDraft(db, customer, deps) {
  const row = db.prepare("SELECT payload_json, updated_at FROM ops_booking_drafts WHERE customer_id = ?").get(customer.customer_id);
  return row && row.updated_at > nowSec(deps) - DRAFT_FOR ? JSON.parse(row.payload_json) : null;
}
const dropDraft = (db, customer) => db.prepare("DELETE FROM ops_booking_drafts WHERE customer_id = ?").run(customer.customer_id);
function keepDraft(db, business, customer, draft, deps) {
  db.prepare("INSERT INTO ops_booking_drafts (customer_id, business_id, payload_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (customer_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at")
    .run(customer.customer_id, business.business_id, JSON.stringify(draft), nowSec(deps));
}

// ── Telling people ──────────────────────────────────────────────────────────

export const tellOwner = (db, business, text, { ref = null, buttons = null, about = ref && `booking:${ref}` } = {}, deps = {}) => {
  const to = ownerOf(db, business.business_id);
  if (to) enqueue(db, { business_id: business.business_id, to, about, payload: { text: `${business.name}\n\n${text}`, ...(buttons ? { buttons } : {}) } }, deps);
  return !!to;
};
/** Write to the customer a booking belongs to. False when there is nobody to write to. */
export function tellCustomer(db, business, b, text, deps, role = "agent") {
  const customer = b.customer_id && db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(b.customer_id);
  if (!customer) return false;
  enqueue(db, { business_id: business.business_id, customer_id: customer.customer_id, to: customer.identity, payload: { text } }, deps);
  saveMessage(db, customer, role, text, {}, deps);
  return true;
}
export const whoIs = (b) => [b.name || "A customer", b.phone, b.email].filter(Boolean).join(", ");
const yesNo = (ref) => [["Yes", `ops:b:y:${ref}`], ["No", `ops:b:n:${ref}`]];

// ── The customer's side ─────────────────────────────────────────────────────

const HAPPENS_TO = { past: "That time has already passed.", too_soon: "That's too soon for us to get ready.", too_far: "That's further ahead than we take bookings.", closed: "We can't fit that in our opening hours.", taken: "That time is taken." };

const someTimes = (times, most = 5) => {
  // Spread over the day, so the list isn't only early mornings.
  const step = Math.max(1, Math.ceil(times.length / most));
  return times.filter((_, i) => i % step === 0).slice(0, most);
};
const inPart = (times, part) => (part ? times.filter((t) => t >= part[0] && t < part[1]) : times);

/** What is free near what they asked for, as words, or null when nothing is for weeks. */
function offer(db, business, draft, deps) {
  const today = todayAt(business, deps), at = { minutes: draft.minutes, except: draft.moving || "" };
  const named = (draft.days || []).filter((d) => d >= today).slice(0, 7);
  const onNamed = named.map((day) => ({ day, times: inPart(freeTimes(db, business, { ...at, day }, deps), draft.part) })).filter((d) => d.times.length);
  const days = onNamed.length ? onNamed.slice(0, 3) : nextFree(db, business, { ...at, day: named[0] || today }, deps);
  if (!days.length) return null;
  const line = ({ day, times }) => `${sayNear(day, today) === sayDay(day, today) ? sayDay(day, today) : `${sayNear(day, today)}, ${sayDay(day, today)}`}: ${listed(someTimes(times, days.length > 1 ? 4 : 6).map(sayTime))}`;
  return { text: days.map(line).map((s) => s[0].toUpperCase() + s.slice(1)).join("\n"), missed: named.length > 0 && !onNamed.length, one: days.length === 1 ? days[0].day : null };
}

/** The moment meant by "at 2": the reading that is free, or else the likeliest. */
function settleTime(db, business, draft, day, deps) {
  const free = freeTimes(db, business, { minutes: draft.minutes, day, except: draft.moving || "" }, deps);
  return draft.clock.find((t) => free.includes(t)) ?? draft.clock.find((t) => free.some((f) => Math.abs(f - t) < 30)) ?? draft.clock[0];
}

const canHear = (customer) => !isVisitor(customer.identity);
const waitLine = (customer) => (canHear(customer) ? "I'll write to you here as soon as they answer." : `The answer will show here on this page${customer.phone || customer.email ? `, and they have ${customer.phone || customer.email} to reach you` : ""}.`);

/** Put the booking in, and tell the owner, in one step. */
function place(db, business, customer, draft, day, minute, deps) {
  const today = todayAt(business, deps), ask = rulesOf(db, business.business_id).mode === "ask";
  return db.transaction(() => {
    const old = draft.moving ? db.prepare("SELECT * FROM ops_bookings WHERE booking_id = ?").get(draft.moving) : null;
    const moveNow = old && (!ask || old.state === "held");
    const service = old ? { name: old.service, minutes: old.minutes, price: old.price } : servicesOf(db, business.business_id).find((s) => s.service_id === draft.service);
    if (!service) return { error: "off" };
    // Another pick before the owner answered takes the place of the first one.
    if (old && !moveNow) for (const r of db.prepare("SELECT booking_id FROM ops_bookings WHERE replaces = ? AND state = 'held'").all(old.booking_id)) cancelBooking(db, r.booking_id, deps);
    const r = moveNow ? moveBooking(db, business, old.booking_id, { day, minute }, deps)
      : requestBooking(db, business, { service, day, minute, customer, replaces: old?.booking_id || null, key: `${draft.key}:${day}:${minute}` }, deps);
    if (!r.ok) return { error: r.error };
    const b = r.booking, until = `${sayTime(b.minute)} to ${sayTime(b.minute + b.minutes)}`;
    dropDraft(db, customer);
    const offList = !old && !r.again && leaveWaitlist(db, customer.customer_id, service.service_id, "done", deps) ? ` You're off the waiting list for ${service.name} now.` : "";
    if (r.again) return { say: statusLine(b, today, customer) };
    if (old && b.state === "held" && !moveNow) {
      tellOwner(db, business, `B${old.ref} ${whoIs(b)} wants to move ${old.service}.\nFrom ${sayWhen(old, today)}\nTo ${sayWhen(b, today)}\n\nIs that okay? The old time stays theirs until you say yes.`, { ref: b.ref, buttons: yesNo(b.ref) }, deps);
      return { say: `I've asked for your ${old.service} to move to ${sayWhen(b, today)}. It hasn't moved yet: you still have ${sayWhen(old, today)}. ${waitLine(customer)}` };
    }
    if (b.state === "held") {
      tellOwner(db, business, `${old ? `B${b.ref} ${whoIs(b)} picked another time.` : `B${b.ref} New booking request from ${whoIs(b)}`}\n${b.service} (${sayLength(b.minutes)}${b.price ? `, ${b.price}` : ""})\n${sayDay(b.day, today)}, ${until}\n\nBook it? I'm holding the time until ${sayHeld(b, business, today)}.`, { ref: b.ref, buttons: yesNo(b.ref) }, deps);
      return { say: `I've asked ${shopName(business)} for ${sayJob(b, today)}. It isn't booked yet, but I'm holding the time for you. ${waitLine(customer)}${offList}` };
    }
    tellOwner(db, business, old ? `B${b.ref} ${whoIs(b)} moved ${b.service}.\nFrom ${sayWhen(old, today)}\nTo ${sayWhen(b, today)}` : `B${b.ref} New booking: ${whoIs(b)}\n${b.service} (${sayLength(b.minutes)}${b.price ? `, ${b.price}` : ""})\n${sayDay(b.day, today)}, ${until}`, { ref: b.ref }, deps);
    return { say: old ? `Done. Your ${b.service} is now ${sayWhen(b, today)}.` : `You're booked: ${sayJob(b, today)}. ${CHANGE_IT}${offList}` };
  }).immediate();
}
const CHANGE_IT = "To change it, write \"move my booking\" or \"cancel my booking\" here.";
function sayHeld(b, business, today) { const l = localNow(business.config.timezone, b.held_until * 1000); return `${sayNear(l.day, today)} at ${sayTime(l.minute)}`; }
const statusLine = (b, today) => (b.state === "held" ? `I've asked for ${sayJob(b, today)}. It isn't booked yet.` : b.state === "booked" ? `You're booked: ${sayJob(b, today)}.` : `${sayJob(b, today)} isn't booked any more.`);

function cancelTheirs(db, business, customer, b, deps) {
  const today = todayAt(business, deps);
  return db.transaction(() => {
    const r = cancelBooking(db, b.booking_id, deps);
    dropDraft(db, customer);
    if (!r.ok) return "That one is already cancelled.";
    tellOwner(db, business, `B${b.ref} ${whoIs(b)} cancelled ${sayJob(b, today)}.${b.state === "held" ? " You hadn't answered it yet." : ""} The time is free again.`, { ref: b.ref }, deps);
    return `Cancelled: ${sayJob(b, today)}. I've let ${shopName(business)} know.`;
  }).immediate();
}

// ── The waiting list ────────────────────────────────────────────────────────

const sayPart = (w) => (w.near_min !== null ? ` around ${sayTime(w.near_min)}` : w.from_min > 0 || w.to_min < 1440 ? `, ${w.to_min <= 720 ? "morning" : w.from_min >= 1020 ? "evening" : "afternoon"}` : "");
const sayWait = (w, today) => `${w.service}, ${w.days_json ? listed(JSON.parse(w.days_json).filter((d) => d >= today).map((d) => sayDay(d, today))) : "any day"}${sayPart(w)}`;
const HOW_OFF = "To come off it, write \"off the waiting list\".";

/** One message about the waiting list. Null when they can't be written to, so a person answers. */
function waitTurn(db, business, customer, said, want, draft, deps) {
  const today = todayAt(business, deps), mine = waitsOf(db, customer.customer_id, deps);
  if (want === "leave") { const n = leaveWaitlist(db, customer.customer_id, null, "left", deps); return n ? "Done, you're off the waiting list." : "You're not on the waiting list."; }
  if (want === "where") return mine.length ? `You're on the waiting list for ${mine.map((w) => sayWait(w, today)).join("; ")}. I'll write to you here if it opens up. ${HOW_OFF}` : "You're not on the waiting list.";
  if (!canWriteFirst(customer, nowSec(deps))) return null;
  const services = servicesOf(db, business.business_id), named = namedServices(said, services), when = readWhenFor(said, today), book = draft?.kind === "book" ? draft : null;
  const service = named.length === 1 ? named[0] : services.length === 1 ? services[0] : services.find((s) => s.service_id === book?.service);
  if (!service) return `What is it for? Write it with the day, like "waiting list ${services[0].name} Friday".\n${services.map((s) => s.name).join("\n")}`;
  const wanted = when.days ? { days: when.days, part: when.clock?.part || null, near: when.clock?.minutes ? settleTime(db, business, { minutes: service.minutes, clock: when.clock.minutes }, when.days[0], deps) : null } : book?.want || { days: null, part: null, near: null };
  if (wanted.days) {
    wanted.days = wanted.days.filter((d) => d >= today && opensOn(db, business, d));
    if (!wanted.days.length) return "We're closed then. Which other day would you like?";
  }
  // Something they'd take is free already: no need to wait.
  const draftNow = { kind: "book", key: crypto.randomBytes(8).toString("hex"), service: service.service_id, minutes: service.minutes, ...(wanted.days ? { days: wanted.days } : {}), ...(wanted.part ? { part: wanted.part } : {}) };
  const room = (wanted.days || []).some((day) => freeTimes(db, business, { minutes: service.minutes, day }, deps).some((t) => (wanted.near === null ? inPart([t], wanted.part).length : Math.abs(t - wanted.near) <= 60))), free = room || !wanted.days ? offer(db, business, draftNow, deps) : null;
  if (free) {
    keepDraft(db, business, customer, { ...draftNow, part: undefined, ...(free.one ? { days: [free.one] } : {}), asked: "time" }, deps);
    return `There's no need to wait. These times are free for ${service.name}:\n${free.text}\nWhich one suits you?${wanted.days ? "" : ` If it has to be another day, write it like "waiting list ${service.name} Friday".`}`;
  }
  return db.transaction(() => {
    const r = joinWaitlist(db, business, customer, { service, ...wanted }, deps);
    if (!r.ok) return `You're already waiting for ${mine.length} things, which is the most I can keep. ${HOW_OFF}`;
    dropDraft(db, customer);
    const w = { ...r.wait, service: service.name };
    tellOwner(db, business, `${whoIs(customer)} is ${r.again ? "now waiting" : "on the waiting list"} for ${sayWait(w, today)}. If a time opens up, I'll offer it to them. Send "waiting list" to see everyone.`, {}, deps);
    return `You're on the waiting list for ${sayWait(w, today)}. Nothing is booked yet. I'll write to you here if it opens up${w.days_json ? "" : " in the next three weeks"}.${/^(?:fb|ig|wa):/.test(customer.identity) ? " This app only lets me write within a day of your last message, so check back with me too." : ""} ${HOW_OFF}`;
  }).immediate();
}

/** Tell the next in line that a time opened. Their "yes" then books it like any other pick. */
function tellWaiting(db, business, w, { service, day, minute }, deps) {
  const customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(w.customer_id);
  if (!customer || !takesBookings(db, business) || !canWriteFirst(customer, nowSec(deps)) || readDraft(db, customer, deps)) return false; // in the middle of something else: later
  const today = todayAt(business, deps);
  keepDraft(db, business, customer, { kind: "book", key: crypto.randomBytes(8).toString("hex"), service: service.service_id, minutes: service.minutes, days: [day], clock: [minute], asked: "sure", wait: w.wait_id }, deps);
  return tellCustomer(db, business, { customer_id: w.customer_id }, `A time opened up at ${shopName(business)}: ${service.name}, ${sayWhen({ day, minute }, today)}${service.price ? ` (${service.price})` : ""}. Would you like it? Write yes, or no to pass. You're the first I'm telling, but I can't hold it, so it goes to whoever takes it first.`, deps);
}

/** Who is waiting, for the owner. */
export function waitingList(db, business, deps = {}) {
  const today = business.config?.timezone ? todayAt(business, deps) : "", rows = waitingAt(db, business.business_id, deps);
  return rows.length ? `Waiting list, first come first:\n${rows.slice(0, 30).map((w, i) => `${i + 1}. ${whoIs(w)}: ${sayWait(w, today)}${w.state === "offered" ? ` (I offered them ${sayWhen({ day: w.offered_day, minute: w.offered_minute }, today)})` : ""}`).join("\n")}${rows.length > 30 ? `\nand ${rows.length - 30} more` : ""}\nWhen a time opens up, I offer it to the first one it fits.` : "Nobody is on the waiting list.";
}

const numbered = (rows, line) => rows.map((r, i) => `${i + 1}. ${line(r)}`).join("\n");
const WANTS_IT = /\b(?:let['’]?s (?:do|get)|i['’]?d like|i(?:['’]?ll)? (?:want|need|take)|can (?:i|we) (?:get|have|do)|looking (?:for|to get)|interested in)\b/i;

/**
 * One message from a customer. Returns what to say, or null when it isn't about a booking and
 * the agent should answer it. Only in English for now; other languages go to the owner as before.
 */
export function bookingTurn(db, { business, customer, text, language = "en" }, deps = {}) {
  if (language !== "en" || !customer?.customer_id || !takesBookings(db, business)) return null;
  const rules = rulesOf(db, business.business_id);
  if (rules.mode === "ask" && !ownerOf(db, business.business_id)) return null; // nobody there to say yes
  const said = String(text).trim(), today = todayAt(business, deps), services = servicesOf(db, business.business_id);
  let draft = readDraft(db, customer, deps);
  const list = waitWish(said) || (draft?.asked === "list" && YES.test(said) ? "join" : null);
  if (list) return waitTurn(db, business, customer, said, list, draft, deps);
  let wish = bookingWish(said);
  const named = namedServices(said, services);
  if (!wish && named.length && WANTS_IT.test(said)) wish = "book";
  const coming = comingFor(db, customer.customer_id, deps).filter((b) => !b.replaces);

  if (wish === "when") return coming.length ? coming.map((b) => statusLine(b, today)).join("\n") : null;
  if (!draft && !wish) return null;
  if (draft && !wish && notNow(said)) {
    dropDraft(db, customer);
    if (draft.wait) { passOn(db, business, draft.wait, deps); return `Okay, I'll offer it to someone else. ${waitsOf(db, customer.customer_id, deps).some((w) => w.wait_id === draft.wait) ? `You're still on the waiting list. ${HOW_OFF}` : "You're off the waiting list now."}`; }
    return draft.kind === "cancel" ? "Okay, I left your booking as it was." : draft.kind === "move" ? "Okay, your booking stays as it was." : "Okay, nothing is booked. Write any time if you change your mind.";
  }

  // Cancelling or moving needs to know which one.
  if (wish === "cancel" || wish === "move") {
    if (!coming.length) { if (wish === "move" && draft?.kind === "book") wish = null; else { dropDraft(db, customer); return null; } } else if (draft?.kind !== wish) draft = { kind: wish, key: crypto.randomBytes(8).toString("hex") };
  } else if (wish === "book" && draft?.kind !== "book" && !(draft?.kind === "move" && readWhenFor(said, today).days)) draft = { kind: "book", key: crypto.randomBytes(8).toString("hex") };
  if (draft.kind !== "book" && !draft.which) {
    const n = draft.asked === "which" ? Number(/^\W*(\d)\W*$/.exec(said)?.[1]) : 0, when = readWhenFor(said, today).days;
    const fits = coming.filter((b) => named.some((s) => s.name === b.service) || (draft.kind === "cancel" && when?.includes(b.day)));
    const one = coming.length === 1 ? coming[0] : coming[n - 1] || (fits.length === 1 ? fits[0] : null);
    if (!one) { keepDraft(db, business, customer, { ...draft, asked: "which" }, deps); return `Which one?\n${numbered(coming, (b) => sayJob(b, today))}`; }
    draft = { ...draft, which: one.booking_id, ...(n ? { fresh: true } : {}) };
  }
  if (draft.kind === "cancel") {
    const b = coming.find((x) => x.booking_id === draft.which);
    if (!b) { dropDraft(db, customer); return "That one is already cancelled."; }
    if (draft.asked === "sure" && YES.test(said)) return cancelTheirs(db, business, customer, b, deps);
    if (draft.asked === "sure" && !wish) return null;
    keepDraft(db, business, customer, { ...draft, asked: "sure" }, deps);
    return `Cancel ${sayJob(b, today)}? Write yes to cancel it.`;
  }
  if (draft.kind === "move") {
    const b = coming.find((x) => x.booking_id === draft.which);
    if (!b) { dropDraft(db, customer); return "That booking isn't there any more."; }
    draft = { ...draft, moving: b.booking_id, minutes: b.minutes };
  } else if (!draft.moving && coming.length >= MOST_AT_ONCE) { dropDraft(db, customer); return null; }

  // Take in what this message adds.
  const before = JSON.stringify(draft);
  if (draft.kind === "book") {
    const n = draft.asked === "service" ? Number(/^\W*(?:number\s*)?(\d{1,2})\W*$/i.exec(said)?.[1]) : 0;
    const pick = services.length === 1 ? services[0] : services[n - 1] || (named.length === 1 ? named[0] : null);
    if (pick) draft = { ...draft, service: pick.service_id, minutes: pick.minutes, ...(n ? { fresh: true } : {}) };
    if (draft.service && !services.some((s) => s.service_id === draft.service)) { dropDraft(db, customer); return null; }
  }
  const when = draft.fresh ? { days: null, clock: null, soon: false } : readWhenFor(said, today);
  delete draft.fresh;
  const agreed = draft.asked === "sure" && YES.test(said);
  if (when.days) { draft = { ...draft, days: when.days, ...(when.clock ? {} : draft.asked === "time" ? { clock: undefined } : {}) }; }
  if (when.clock?.minutes) draft = { ...draft, clock: when.clock.minutes, part: undefined };
  if (when.clock?.part) draft = { ...draft, part: when.clock.part, clock: undefined };
  // Nothing new in it: a question of some other kind. The agent answers, and the choice is kept.
  if (!wish && !agreed && JSON.stringify(draft) === before && !(draft.asked === "contact" && (customer.phone || customer.email))) return null;

  const wait = (asked, answer) => { keepDraft(db, business, customer, { ...draft, asked }, deps); return answer; };
  if (draft.kind === "book" && !draft.service) {
    const some = named.length > 1 ? named : services;
    return wait("service", `Happy to. What would you like to book?\n${numbered(services, (s) => `${s.name} (${sayLength(s.minutes)}${s.price ? `, ${s.price}` : ""})`)}${some.length < services.length ? `\nDid you mean ${listed(some.map((s) => s.name))}?` : ""}`);
  }
  const what = draft.kind === "move" ? "your booking" : services.find((s) => s.service_id === draft.service).name;
  const choices = (lead, near = null) => {
    const free = offer(db, business, draft, deps), line = draft.kind === "book" && canWriteFirst(customer, nowSec(deps));
    if (!free) { // full for weeks: the owner should hear about that
      dropDraft(db, customer);
      if (!line || !tellOwner(db, business, `${whoIs(customer)} asked for ${what}, and you have no free time to offer. I told them about the waiting list.`, {}, deps)) return null;
      keepDraft(db, business, customer, { kind: "book", key: draft.key, service: draft.service, minutes: draft.minutes, asked: "list" }, deps);
      return `${shopName(business)} has nothing free for ${what} right now. Write "waiting list" and I'll tell you if something opens up.`;
    }
    // What they really wanted, in case they'd rather wait for it.
    const open = line && (near !== null || free.missed) ? draft.days.filter((d) => d >= today && opensOn(db, business, d)) : [];
    const want = open.length ? { days: open, part: draft.part || null, near } : null;
    if (free.one) draft = { ...draft, days: [free.one] };
    draft = { ...draft, clock: undefined, part: undefined, want: want || undefined };
    return wait("time", `${[lead || (free.missed ? "Nothing is free then." : ""), `These times are free for ${what}:`].filter(Boolean).join(" ")}\n${free.text}\nWhich one suits you?${want ? " If only what you asked for works, write \"waiting list\" and I'll tell you if it opens up." : ""}`);
  };
  if (!draft.clock || draft.days?.length !== 1) return choices("");

  const [day] = draft.days, minute = settleTime(db, business, draft, day, deps);
  const check = freeTimes(db, business, { minutes: draft.minutes, day, except: draft.moving || "" }, deps);
  if (!canHear(customer) && !customer.phone && !customer.email) {
    if (!check.includes(minute)) return choices(HAPPENS_TO.taken);
    return wait("contact", `${what[0].toUpperCase()}${what.slice(1)}, ${sayWhen({ day, minute }, today)}. What name and phone number should I put it under?`);
  }
  // With nobody on the other side to catch a misread day, they confirm it themselves.
  if (rules.mode === "auto" && !agreed && check.includes(minute)) return wait("sure", `${what[0].toUpperCase()}${what.slice(1)}, ${sayWhen({ day, minute }, today)}. Shall I ${draft.moving ? "move" : "book"} it?`);
  const done = place(db, business, customer, draft, day, minute, deps);
  if (done.say) return done.say;
  return HAPPENS_TO[done.error] ? choices(HAPPENS_TO[done.error], done.error === "taken" ? minute : null) : (dropDraft(db, customer), null);
}

// ── The owner's side ────────────────────────────────────────────────────────

const NOT_OPEN = { booked: "is already booked", declined: "was already turned down", cancelled: "was cancelled", expired: "ran out of time before you answered", moved: "was already moved" };
const noSuch = (ref) => `There's no booking B${ref}. Send "bookings" to see what's coming up.`;

/** The owner's yes or no to a request. Returns what to tell them. */
function decide(db, business, ref, yes, deps) {
  const today = todayAt(business, deps);
  return db.transaction(() => {
    const b = bookingByRef(db, business.business_id, ref);
    if (!b) return noSuch(ref);
    const old = b.replaces && db.prepare("SELECT * FROM ops_bookings WHERE booking_id = ?").get(b.replaces);
    const r = yes ? acceptBooking(db, business, b.booking_id, deps) : declineBooking(db, b.booking_id, deps);
    if (r.error === "too_late") return `B${ref} ran out of time, so I let it go. Write to them to agree on a new time.`;
    if (!r.ok) return `B${ref} ${NOT_OPEN[b.state] || "is already settled"}. I changed nothing.`;
    const told = yes
      ? tellCustomer(db, business, r.booking, old ? `${shopName(business)} said yes. Your ${b.service} is now ${sayWhen(r.booking, today)}.` : `You're booked with ${shopName(business)}: ${sayJob(r.booking, today)}. ${CHANGE_IT}`, deps)
      : tellCustomer(db, business, b, old ? `${shopName(business)} can't do ${sayWhen(b, today)}. Your booking stays as it was: ${sayWhen(old, today)}.` : `Sorry, ${shopName(business)} can't do ${sayJob(b, today)}. Nothing is booked. Would another time work? Just tell me a day.`, deps);
    const who = b.name || "them";
    const reached = told ? reachNote(db, b, who, deps) : `They asked to be forgotten, so I couldn't tell them.`;
    return yes ? `Booked B${old ? old.ref : ref}: ${b.name || "a customer"}, ${sayJob(r.booking, today)}. ${reached}` : `Okay, I turned B${ref} down. ${reached}`;
  }).immediate();
}
export function reachNote(db, b, who, deps = {}) {
  const c = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(b.customer_id);
  if (c && !isVisitor(c.identity) && !canWriteFirst(c, nowSec(deps))) return `But I can't write to ${who}${c.unreachable ? ": they texted STOP" : " first: it's been over a day since they wrote, and the app they use doesn't allow it"}. ${[c.phone, c.email].filter(Boolean).length ? `Use ${[c.phone, c.email].filter(Boolean).join(" or ")}.` : "They left no other way to reach them."}`;
  return isVisitor(c?.identity) ? `They're on your website's chat, so they'll see it when they look there. To be sure, use ${[c.phone, c.email].filter(Boolean).join(" or ") || "the number they gave"}.` : `I'm telling ${who} now.`;
}

const YES_WORD = "yes|y|yep|yeah|ok|okay|sure|accept|approve|confirm|book", NO_WORD = "no|n|nope|decline|reject|refuse|deny|can['’]?t";
const ORDER = new RegExp(`^\\s*(?:(?<a>${YES_WORD}|${NO_WORD}|cancel|drop)\\s+(?:booking\\s+)?#?b\\s?(?<r1>\\d{1,6})|#?b\\s?(?<r2>\\d{1,6})\\s*[:,.–—-]?\\s*(?<b>${YES_WORD}|${NO_WORD}|cancel|drop))\\W*$`, "i");
const isYes = (w) => new RegExp(`^(?:${YES_WORD})$`, "i").test(w);

/**
 * What the owner said about a booking, or null when it's about something else.
 * @param {{ text: string, tap?: string, replyTo?: any, asking?: boolean }} said `asking` while another question of ours is open
 */
export function ownerBooking(db, business, { text = "", tap = null, replyTo = null, asking = false }, deps = {}) {
  const id = business.business_id;
  const press = /^ops:b:([yn]):(\d{1,6})$/.exec(tap || "");
  if (press) return business.config?.timezone ? decide(db, business, Number(press[2]), press[1] === "y", deps) : null;
  if (tap || !business.config?.timezone) return null;
  const said = String(text).trim(), today = todayAt(business, deps);
  const order = ORDER.exec(said)?.groups;
  const about = replyTo ? /^booking:(\d+)$/.exec(aboutMessage(db, id, replyTo) || "")?.[1] : null;
  const word = order ? (order.a || order.b).toLowerCase() : null, ref = Number(order?.r1 || order?.r2 || about || 0);
  if (ref && /^(?:cancel|drop)$/.test(word || said.toLowerCase().replace(/\W+$/, ""))) return cancelByOwner(db, business, ref, deps);
  if (word) return decide(db, business, ref, isYes(word), deps);

  const on = /^(?:omw|on (?:my|our) way)(?:\s+to)?\s*#?b\s?(\d{1,6})\W*$/i.exec(said) || (about && /^(?:omw|on (?:my|our) way)\W*$/i.test(said) ? [0, about] : null);
  if (on) return onMyWay(db, business, Number(on[1]), deps);
  const move = /^(?:move|change|reschedule)\s+(?:booking\s+)?#?b\s?(\d{1,6})\s+(?:to|for)\s+([\s\S]+)$/i.exec(said);
  if (move) return moveByOwner(db, business, Number(move[1]), move[2], today, deps);
  const words = about ? [0, about, said] : /^\s*#?b\s?(\d{1,6})\s*[:,–—-]\s*([\s\S]{2,})$/i.exec(said);
  if (words) {
    if (about && YES.test(said)) return decide(db, business, ref, true, deps);
    if (about && notNow(said)) return decide(db, business, ref, false, deps);
    return writeTo(db, business, Number(words[1]), words[2], deps);
  }
  // A bare yes counts only when a single request is waiting and nothing else was asked.
  if (!asking && !replyTo && (YES.test(said) || /^\W*no\W*$/i.test(said))) {
    const held = db.prepare("SELECT ref FROM ops_bookings WHERE business_id = ? AND state = 'held' AND held_until > ? ORDER BY ref LIMIT 2").all(id, nowSec(deps));
    if (held.length === 1) return decide(db, business, held[0].ref, YES.test(said), deps);
    if (held.length > 1) return `More than one booking is waiting. Say which, like "yes B${held[0].ref}". Send "bookings" to see them.`;
  }
  return null;
}

function cancelByOwner(db, business, ref, deps) {
  const today = todayAt(business, deps);
  return db.transaction(() => {
    const b = bookingByRef(db, business.business_id, ref);
    if (!b) return noSuch(ref);
    if (b.state === "held") return decide(db, business, ref, false, deps);
    if (b.state !== "booked" || b.end_at <= nowSec(deps)) return `B${ref} ${b.state === "booked" ? "has already happened" : NOT_OPEN[b.state]}. I changed nothing.`;
    cancelBooking(db, b.booking_id, deps);
    const told = tellCustomer(db, business, b, `Sorry, ${shopName(business)} had to cancel ${sayJob(b, today)}. Would another time work? Just tell me a day.`, deps);
    return `Cancelled B${ref}: ${b.name || "a customer"}, ${sayJob(b, today)}. ${told ? reachNote(db, b, b.name || "them", deps) : "I have no way to tell them."}`;
  }).immediate();
}

function moveByOwner(db, business, ref, words, today, deps) {
  return db.transaction(() => {
    const b = bookingByRef(db, business.business_id, ref);
    if (!b) return noSuch(ref);
    const { days, clock } = readWhenFor(words, today);
    const day = days?.length === 1 ? days[0] : days ? null : b.day;
    if (!day || !clock?.minutes) return `When to? Send a day and a time, like "move B${ref} to Friday at 3pm".`;
    const minute = settleTime(db, business, { minutes: b.minutes, clock: clock.minutes, moving: b.booking_id }, day, deps);
    const r = moveBooking(db, business, b.booking_id, { day, minute }, deps);
    if (r.error === "already") return `B${ref} ${NOT_OPEN[b.state]}. I changed nothing.`;
    if (!r.ok) return `I can't put B${ref} there: ${{ taken: "something else is booked then", closed: "it's outside your hours", past: "that time has passed", too_soon: "that's sooner than your notice time", too_far: "that's further ahead than you take bookings" }[r.error] || r.error}. It stays at ${sayWhen(b, today)}.`;
    const told = tellCustomer(db, business, r.booking, `${shopName(business)} moved your ${b.service} to ${sayWhen(r.booking, today)}. It was ${sayWhen(b, today)}. If that doesn't work, write "move my booking" here.`, deps);
    return `Moved B${ref} to ${sayWhen(r.booking, today)}. ${told ? reachNote(db, b, b.name || "them", deps) : "I have no way to tell them."}`;
  }).immediate();
}

function onMyWay(db, business, ref, deps) {
  const b = bookingByRef(db, business.business_id, ref);
  if (!b) return noSuch(ref);
  if (b.state !== "booked" || b.day !== todayAt(business, deps)) return `B${ref} isn't booked for today, so I didn't tell them.`;
  return tellCustomer(db, business, b, `${shopName(business)} is on the way to you now for your ${b.service}.`, deps) ? reachNote(db, b, b.name || "them", deps) : "I have no way to tell them.";
}

function writeTo(db, business, ref, words, deps) {
  const b = bookingByRef(db, business.business_id, ref);
  if (!b) return noSuch(ref);
  const told = tellCustomer(db, business, b, `From ${shopName(business)}:\n\n${words.trim().slice(0, 1500)}`, deps);
  return told ? `${reachNote(db, b, b.name || "them", deps)}${b.state === "held" ? ` B${ref} still needs your yes or no.` : ""}` : "I have no way to reach them any more.";
}

/** What is coming up, waiting ones first. */
export function bookingList(db, business, deps = {}) {
  const today = todayAt(business, deps);
  const rows = db.prepare("SELECT * FROM ops_bookings WHERE business_id = ? AND state IN ('held', 'booked') AND end_at > ? ORDER BY start_at LIMIT 60").all(business.business_id, nowSec(deps));
  const line = (b) => `B${b.ref} ${sayWhen(b, today)}: ${b.service}, ${whoIs(b)}`;
  const held = rows.filter((b) => b.state === "held"), booked = rows.filter((b) => b.state === "booked");
  if (!rows.length) return "No bookings coming up.";
  return [
    held.length ? `Waiting for your yes:\n${held.slice(0, 15).map(line).join("\n")}\nSend "yes B${held[0].ref}" or "no B${held[0].ref}".` : "",
    booked.length ? `Booked:\n${booked.slice(0, 20).map(line).join("\n")}${booked.length > 20 ? `\nand ${booked.length - 20} more` : ""}` : "",
  ].filter(Boolean).join("\n\n");
}

// ── On the clock ────────────────────────────────────────────────────────────

/**
 * Let go of requests nobody answered, and write down the reminders that are due. Each is marked
 * in the same step that writes the message, so a restart sends it once.
 */
export function bookingClock(db, { toBusiness, active }, deps = {}) {
  const now = nowSec(deps), out = { expired: 0, reminders: 0, offered: 0 };
  const shops = new Map();
  const shopOf = (id) => {
    if (!shops.has(id)) { const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(id); shops.set(id, row && active(row) ? toBusiness(row) : null); }
    const b = shops.get(id); return b?.config?.timezone ? b : null;
  };
  db.transaction(() => {
    for (const b of expireHolds(db, deps)) {
      const business = shopOf(b.business_id);
      if (!business) continue;
      const today = todayAt(business, deps);
      tellCustomer(db, business, b, b.replaces ? `${shopName(business)} didn't answer about moving your ${b.service}, so it stays at the old time.` : `${shopName(business)} didn't answer in time about ${sayJob(b, today)}, so I'm not holding it any more. Nothing is booked. To try another time, just tell me a day.`, deps);
      tellOwner(db, business, `B${b.ref} ran out: ${whoIs(b)}, ${sayJob(b, today)}. You didn't answer, so I told them nothing is booked.`, { ref: b.ref }, deps);
      out.expired += 1;
    }
  }).immediate();
  out.offered = waitlistClock(db, { shopOf, tell: (...a) => tellWaiting(db, ...a) }, deps);
  const due = db.prepare("SELECT * FROM ops_bookings WHERE state = 'booked' AND reminded < 3 AND start_at > ? AND (start_at <= ? OR (reminded = 0 AND start_at <= ?)) ORDER BY start_at LIMIT 200").all(now, now + 7200, now + 86400);
  for (const b of due) {
    const business = shopOf(b.business_id), soon = b.start_at - now <= 7200;
    if (!business) continue;
    db.transaction(() => {
      // The later one also settles the earlier, so they never come together.
      const claimed = db.prepare("UPDATE ops_bookings SET reminded = ? WHERE booking_id = ? AND state = 'booked' AND reminded = ?").run(soon ? 3 : 1, b.booking_id, b.reminded).changes;
      // Booked only just now: they don't need telling.
      if (!claimed || b.changed_at > b.start_at - (soon ? 4 * 3600 : 26 * 3600)) return;
      const customer = b.customer_id && db.prepare("SELECT identity, last_seen, unreachable FROM ops_customers WHERE customer_id = ?").get(b.customer_id);
      if (!canWriteFirst(customer, now)) return; // a closed web page can't be reminded
      tellCustomer(db, business, b, `Reminder from ${shopName(business)}: ${sayJob(b, todayAt(business, deps))}. ${CHANGE_IT}`, deps);
      out.reminders += 1;
    }).immediate();
  }
  return out;
}
