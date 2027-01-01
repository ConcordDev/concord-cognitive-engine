// What a shop's owner can ask about their own customers, counted from saved records. No AI
// writes any of this, and anything that can't be read is said to be missing.
import { addDays, ago, localNow, sayDay, sayDays, sayNear, sayTime, secondsAt } from "./ops-days.js";
import { isVisitor } from "./ops-client-records.js";
import { LABEL, nameOf, quoted, waitingCount, waitingQuestions } from "./ops-escalations.js";
import { kindOf } from "./ops-safe-text.js";
import { bookingsOn, servicesOf } from "./ops-booking.js";
import { bookedBy, shopBookings } from "./ops-shop-bookings.js";
import { paperLines } from "./ops-papers-talk.js";
import { businessClock } from "./ops-special-days.js";

const DAY = 86400;
const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// ── What people ask about ───────────────────────────────────────────────────

const TOPICS = [
  ["Prices", /\b(?:how much|prices?|pricing|cost|costs|charge|rates?|fee|fees|expensive|cu[aá]nto|precios?|combien|prix|quanto|preço)\b|\$\s?\d/i],
  ["Hours", /\b(?:open|opening|close|closes|closed|closing|hours|what time|abiertos?|horario|ouverts?|horaires)\b/i],
  ["Where you are", /\b(?:where (?:are|is)|located|location|address|directions|parking|d[oó]nde|direcci[oó]n|où êtes|adresse)\b/i],
  ["What you do", /\b(?:do (?:you|y['’]?all|u)|can (?:you|u)|could you|offer|provide|hacen|faites)\b/i],
];
const BY_KIND = { booking: "Booking", quote: "Quotes", complaint: "Complaints", callback: "Wanting a call or message", emergency: "Emergencies" };
const CHAT = /^\W*(?:\/\w+.*|hi|hey|hello|hola|bonjour|thanks?(?: you)?(?: so much)?|thx|ok(?:ay)?|cool|great|perfect|yes|yep|no|nope|bye|good (?:morning|afternoon|evening)|gracias|merci)\W*$/i;

/** One topic per message, or null for greetings and thanks. */
export function topicOf(text) {
  const s = String(text || "");
  if (CHAT.test(s) || !/[\p{L}]/u.test(s) || /^\(sent a /.test(s)) return null;
  const kind = kindOf(s);
  if (kind === "complaint" || kind === "emergency") return BY_KIND[kind];
  return TOPICS.find(([name, re]) => name === "Prices" && re.test(s))?.[0] || BY_KIND[kind] || TOPICS.find(([, re]) => re.test(s))?.[0] || "Something else";
}

const MOST = 5000;
const messagesSince = (db, businessId, since, until = 1e12) => db.prepare(
  "SELECT customer_id, body, created_at FROM ops_messages WHERE business_id = ? AND created_at >= ? AND created_at < ? AND role = 'customer' ORDER BY id DESC LIMIT ?").all(businessId, since, until, MOST);

/** From when until when a named period runs, by the shop's clock. */
function windowOf(period, business, deps) {
  const now = nowSec(deps);
  if (period === "week") return { from: now - 7 * DAY, name: "The last 7 days" };
  if (period === "month") return { from: now - 30 * DAY, name: "The last 30 days" };
  const tz = business.config?.timezone || "UTC";
  const today = localNow(tz, now * 1000).day;
  return period === "today" ? { from: secondsAt(tz, today, 0), name: "Today" }
    : { from: secondsAt(tz, addDays(today, -1), 0), to: secondsAt(tz, today, 0), name: "Yesterday" };
}

/** Questions the agent had no answer to, newest first. Bookings, complaints and the like always go to the owner, so they don't count. */
const noAnswer = (db, businessId, from, to = 1e12) => db.prepare(
  "SELECT ref, question, status, answer FROM ops_escalations WHERE business_id = ? AND customer_id IS NOT NULL AND kind = 'question' AND created_at >= ? AND created_at < ? ORDER BY rowid DESC LIMIT 200").all(businessId, from, to);

function listNoAnswer(rows, most = 8) {
  return [...rows.slice(0, most).map((r) => `#${r.ref} ${quoted(r.question, 160)}${r.status === "open" ? " (still waiting)" : r.answer ? " (you answered)" : ""}`),
    rows.length > most ? `and ${rows.length - most} more` : ""].filter(Boolean).join("\n");
}

export function askedReport(db, business, { period = "week", only = null }, deps) {
  const { from, to, name } = windowOf(period, business, deps);
  const missed = noAnswer(db, business.business_id, from, to);
  const teach = missed.some((r) => r.status !== "open" && r.answer) ? "To teach me an answer you gave, send \"save\" and its number." : "Answer one and I can learn it: send its number, a colon and the answer, then \"save\" and the number.";
  if (only === "unanswered") return missed.length ? [`${name}: ${many(missed.length, "question")} I had no answer to.`, listNoAnswer(missed, 15), teach].join("\n\n") : `${name}: there was nothing I couldn't answer.`;
  const rows = messagesSince(db, business.business_id, from, to);
  if (!rows.length) return `${name}: nobody has written in.`;
  const people = new Set(rows.map((r) => r.customer_id));
  const fresh = db.prepare("SELECT COUNT(*) AS n FROM ops_customers WHERE business_id = ? AND first_seen >= ? AND first_seen < ?").get(business.business_id, from, to ?? 1e12).n;
  const counts = new Map();
  for (const r of rows) { const t = topicOf(r.body); if (t) counts.set(t, (counts.get(t) || 0) + 1); }
  return [
    `${name}: ${many(people.size, "person", "people")} wrote, ${many(rows.length, "message")}${rows.length === MOST ? " or more" : ""}. ${fresh ? `${fresh} of them ${fresh === 1 ? "is" : "are"} new.` : "Nobody new."}`,
    counts.size ? `What they wrote about:\n${[...counts].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}: ${n}`).join("\n")}` : "",
    missed.length ? `I had no answer to ${missed.length}:\n${listNoAnswer(missed)}\n${teach}` : "I had an answer to every question.",
  ].filter(Boolean).join("\n\n");
}

// ── Leads ───────────────────────────────────────────────────────────────────

const WANTS = new Set(["Prices", "Booking", "Quotes"]);
const LEAD_DAYS = 30;
const FOLLOW_UP_GAP = 14 * DAY;
export const canReachHere = (customer) => !isVisitor(customer.identity);

/** People who asked about prices, a quote or a booking lately and have no booking on record, newest first. */
export function openLeads(db, business, deps, { since = nowSec(deps) - LEAD_DAYS * DAY } = {}) {
  const asked = new Map();
  for (const r of messagesSince(db, business.business_id, since)) if (!asked.has(r.customer_id) && WANTS.has(topicOf(r.body))) asked.set(r.customer_id, r);
  const { state, bookings } = shopBookings(business);
  const byId = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?");
  const rows = [...asked.values()].map((r) => ({ customer: byId.get(r.customer_id), asked: r.body, at: r.created_at }))
    .filter(({ customer, at }) => customer && !(customer.booked_at > at - LEAD_DAYS * DAY) && !bookedBy(bookings, customer, at - LEAD_DAYS * DAY)
      && !db.prepare("SELECT 1 FROM ops_bookings WHERE customer_id = ? AND state IN ('held', 'booked') AND created_at > ?").get(customer.customer_id, at - LEAD_DAYS * DAY));
  return { rows, calendar: state };
}

/** May this lead get a follow-up now? Not twice in two weeks, not after they said stop, not mid-conversation. */
export const mayFollowUp = (customer, now) => canReachHere(customer) && !customer.no_follow_up
  && !(customer.followed_up_at > now - FOLLOW_UP_GAP) && customer.last_seen < now - 3600;

export const reachOf = (customer) => [customer.phone, customer.email].filter(Boolean).join(", ");
const LETTERS = "ABCDEFGHIJKLMNOPQRST";

export function leadsReport(db, business, deps) {
  const now = nowSec(deps);
  const { rows, calendar } = openLeads(db, business, deps);
  const shown = rows.slice(0, 12);
  const seen = calendar === "ok" ? "I checked your booking page too."
    : calendar === "unreadable" ? "I couldn't read your booking page just now, so some of these may have booked." : "I can't see bookings you take yourself.";
  if (!rows.length) return { text: `No open leads from the last ${LEAD_DAYS} days. ${seen}`, shown, follow: [] };
  const line = ({ customer, asked, at }, i) => [
    `${LETTERS[i]}. ${nameOf(customer)}, ${ago(at, now)}: ${quoted(asked, 140)}`,
    reachOf(customer) || (canReachHere(customer) ? "" : "No number or email"),
    customer.no_follow_up ? "Asked not to be followed up" : customer.followed_up_at > now - FOLLOW_UP_GAP ? `You followed up ${ago(customer.followed_up_at, now)}` : "",
  ].filter(Boolean).join("\n");
  return {
    text: [
      `${many(rows.length, "lead")} from the last ${LEAD_DAYS} days ${rows.length === 1 ? "hasn't" : "haven't"} booked:`,
      ...shown.map(line), rows.length > shown.length ? `and ${rows.length - shown.length} more` : "",
      `${seen} If one already booked, send their letter, like "A booked".`,
    ].filter(Boolean).join("\n\n"),
    shown, follow: shown.filter(({ customer }) => mayFollowUp(customer, now)),
  };
}

// ── Jobs ────────────────────────────────────────────────────────────────────

const minuteOf = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };
const jobsOn = (bookings, days) => bookings.filter((b) => days.includes(b.date)).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
const job = (b, withDay, today) => [
  `${withDay ? `${sayNear(b.date, today)}, ` : ""}${sayTime(minuteOf(b.time))} ${b.service || "Job"}, ${b.client}`,
  b.staff && !/^(?:unassigned|any)$/i.test(b.staff) ? `with ${b.staff}` : "", b.contact?.phone || b.contact?.email || "",
].filter(Boolean).join(", ");

/** Lines for the jobs on these days: those booked by chat, and those on the shop's booking page. */
export function jobLines(db, business, days, today) {
  const page = shopBookings(business), id = business.business_id;
  const chat = bookingsOn(db, id, days)
    .map((b) => ({ date: b.day, time: `${String(Math.floor(b.minute / 60)).padStart(2, "0")}:${String(b.minute % 60).padStart(2, "0")}`, service: `${b.service} (B${b.ref}${b.state !== "held" ? "" : b.replaces ? ", asked to move here, waiting for your yes" : ", waiting for your yes"})`, client: b.name || "a customer", contact: b }));
  const state = page.state === "none" && (chat.length || servicesOf(db, id).length) ? "ok" : page.state;
  return { state, lines: jobsOn([...page.bookings, ...chat], days).map((b) => job(b, days.length > 1, today)) };
}

export const NO_CALENDAR = "I can't see your calendar. I only see jobs booked through me or on your linked Concord booking page.";
export function jobsReport(db, business, days, today) {
  const { state, lines } = jobLines(db, business, days, today);
  if (state === "none") return NO_CALENDAR;
  if (state === "unreadable" && !lines.length) return "I can't read your booking page right now. Try again in a few minutes.";
  const when = days.length === 1 ? sayNear(days[0], today) : sayDays(days, today);
  if (!lines.length) return `Nothing booked ${days.length === 1 && !/^to/.test(when) ? "on " : ""}${when}.`;
  return [`${many(lines.length, "job")} ${days.length === 1 && !/^to/.test(when) ? "on " : ""}${when}:`, ...lines.slice(0, 30), lines.length > 30 ? `and ${lines.length - 30} more` : ""].filter(Boolean).join("\n");
}

// ── The morning brief ───────────────────────────────────────────────────────

/**
 * Who is waiting, today's jobs, new leads and what had no answer.
 * @returns {{ text: string, empty: boolean }} `empty` when there is nothing to act on
 */
export function morningBrief(db, business, deps, { first = false } = {}) {
  const id = business.business_id, now = nowSec(deps);
  const tz = business.config?.timezone || "UTC";
  const today = localNow(tz, now * 1000).day;
  const since = Math.min(now - DAY, secondsAt(tz, addDays(today, -1), 420));
  const clock = businessClock(db, business, deps);

  const waiting = waitingQuestions(db, id, 5), total = waitingCount(db, id);
  const jobs = jobLines(db, business, [today], today);
  const leads = openLeads(db, business, deps, { since }).rows;
  const missed = noAnswer(db, id, since).filter((r) => r.status !== "open");
  const reminders = db.prepare("SELECT body, due_at FROM ops_reminders WHERE business_id = ? AND status = 'waiting' AND due_at >= ? AND due_at < ? ORDER BY due_at LIMIT 10").all(id, now, secondsAt(tz, addDays(today, 1), 0));
  const changes = (clock?.changes || []).slice(0, 2), papers = paperLines(db, business, deps);
  const who = (r) => { const c = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(r.customer_id); return `#${r.ref} ${LABEL[r.kind] || LABEL.question}, ${nameOf(c)}, ${ago(r.created_at, now)}: ${quoted(r.question, 100)}`; };

  const parts = [
    `${business.name}, ${sayDay(today)}`,
    total ? `Waiting on you: ${total}\n${waiting.map(who).join("\n")}${total > waiting.length ? `\nand ${total - waiting.length} more. Send "waiting" to see them.` : ""}` : "Nobody is waiting on you.",
    jobs.state === "ok" ? (jobs.lines.length ? `Today's jobs: ${jobs.lines.length}\n${jobs.lines.slice(0, 15).join("\n")}${jobs.lines.length > 15 ? `\nand ${jobs.lines.length - 15} more` : ""}` : "No jobs booked today.")
      : jobs.state === "unreadable" ? "I couldn't read your booking page, so today's jobs are missing here." : first ? NO_CALENDAR : "",
    leads.length ? `New leads since yesterday: ${leads.length}\n${leads.slice(0, 5).map((l) => `${nameOf(l.customer)}: ${quoted(l.asked, 100)}`).join("\n")}${leads.length > 5 ? `\nand ${leads.length - 5} more` : ""}` : "",
    papers,
    missed.length ? `I had no answer to:\n${listNoAnswer(missed, 3)}` : "",
    reminders.length ? `Your reminders today:\n${reminders.map((r) => `${sayTime(localNow(tz, r.due_at * 1000).minute)} ${r.body}`).join("\n")}` : "",
    changes.length ? `Changed hours: ${changes.join(" ")}` : "",
  ];
  return { text: parts.filter(Boolean).join("\n\n"), empty: !total && !jobs.lines.length && jobs.state !== "unreadable" && !leads.length && !missed.length && !reminders.length && !papers };
}
