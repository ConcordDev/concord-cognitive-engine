// Quotes, finished jobs, bills and reviews by chat, from both sides. The owner sees every quote
// and every bill before a customer does. The words a customer gets are built here from the saved
// lines, never by the AI, and nothing here takes a payment.
//
// As with bookings: a change and the message that tells someone about it are written in one step.
import { kindOf } from "./ops-safe-text.js";
import { addDays, ago, localNow, sayDay } from "./ops-days.js";
import { canWriteFirst, isVisitor } from "./ops-client-records.js";
import { ownerOf } from "./ops-escalations.js";
import { aboutMessage } from "./ops-outbox.js";
import { namedServices, NO, YES } from "./ops-booking-read.js";
import { bookingByRef, servicesOf, takesBookings } from "./ops-booking.js";
import { bookingTurn, reachNote, shopName, tellCustomer, tellOwner, todayAt as dayAt, whoIs } from "./ops-booking-talk.js";
import { dayIn, noAbroad, reviewText, sayPaper, saysPaid, yesAbroad } from "./ops-papers-wording.js";
import { answerChase, waitingChase } from "./ops-chase.js";
import {
  acceptPaper, countReminder, declinePaper, draftPaper, dropDrafts, dueReminders, exactCents, expirePaper, finishJob, invoiceForJob, isLastReminder, linesForJob,
  nameOfPaper, paidRules, paperByRef, papersFor, papersOf, payPaper, readLines, redraft, saidPaid, sayMoney, sendPaper, setCustomer, setPaidRules, stopReminding, tenOn, tzOf, voidPaper,
} from "./ops-papers.js";

const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const FRESH = 30 * 60; // how long a bare "yes" can mean the last thing shown
const todayAt = (business, deps) => dayAt({ config: { timezone: tzOf(business) } }, deps);
const customerOf = (db, p) => p.customer_id && db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(p.customer_id);
const first = (p) => p.name || "the customer";
const listLines = (p) => p.lines.map((l) => `${l.what}: ${sayMoney(l.cents)}`).join("\n");
const word = (p) => (p.kind === "quote" ? "quote" : "bill");

/** The paper as its customer reads it. */
export function paperText(db, business, p, lang) {
  const w = sayPaper(lang), day = dayIn(lang, p.last_day);
  return [`${w[p.kind === "quote" ? "quote" : "bill"]} ${nameOfPaper(p)}, ${shopName(business)}`,
    `${listLines(p)}${p.lines.length > 1 ? `\n${w.total}: ${sayMoney(p.total)}` : ""}`,
    p.kind === "quote" ? w.until(day) : w.due(day, paidRules(db, business.business_id).how_to_pay)].join("\n\n");
}

/** A draft as the owner sees it, with what they can press. */
function show(p, lead = "") {
  const n = nameOfPaper(p), bill = p.kind === "invoice";
  return {
    text: [lead, `${bill ? "Bill" : "Quote"} ${n} for ${whoIs(p)}\n${listLines(p)}${p.lines.length > 1 ? `\nTotal: ${sayMoney(p.total)}` : ""}`,
      `Send it? To change it, send "${n}:" and the new lines.${p.ref === 1 ? " I don't work out tax, so add it as a line if you charge it." : ""}`].filter(Boolean).join("\n\n"),
    buttons: [["Send it", `ops:p:s:${n}`], ...(bill ? [["Already paid", `ops:p:p:${n}`]] : []), ["No", `ops:p:v:${n}`]],
  };
}
const NO_WORDS = "First tell me how people pay you, like \"people pay by cash or Venmo @shine\". Then send that again.";

// ── Who it is for ───────────────────────────────────────────────────────────

/** People who wrote to this shop under that name, newest first. */
function called(db, businessId, name) {
  const want = name.toLowerCase().replace(/\s+/g, " ").trim();
  const rows = db.prepare("SELECT * FROM ops_customers WHERE business_id = ? AND name IS NOT NULL AND lower(name) LIKE ? ESCAPE '\\' ORDER BY last_seen DESC LIMIT 20").all(businessId, `${want.split(" ")[0].replace(/[\\%_]/g, "\\$&")}%`);
  const exact = rows.filter((c) => c.name.toLowerCase() === want);
  return exact.length ? exact : want.includes(" ") ? [] : rows.filter((c) => c.name.toLowerCase().split(/\s+/)[0] === want);
}

/** "Ana: full detail $180" or "Ana full detail $180": who, and the rest. */
function whoAndWhat(db, businessId, text) {
  const ref = /^(?:number |#)?(\d{1,6})\s*[:,–—-]\s*([\s\S]+)$|^#(\d{1,6})\s+([\s\S]+)$/.exec(text);
  if (ref) {
    const row = db.prepare("SELECT customer_id FROM ops_escalations WHERE business_id = ? AND ref = ? AND customer_id IS NOT NULL").get(businessId, Number(ref[1] || ref[3]));
    const c = row && db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(row.customer_id);
    return { name: `number ${ref[1] || ref[3]}`, people: c ? [c] : [], rest: ref[2] || ref[4] };
  }
  const split = /^(\p{L}[\p{L}\s.'’-]{0,60}?)\s*(?::|,|\s[–—-]\s)\s*([\s\S]+)$/u.exec(text);
  const named = split ? called(db, businessId, split[1]) : [];
  if (named.length) return { name: split[1].trim(), people: named, rest: split[2] };
  const words = text.split(/\s+/);
  for (const n of [2, 1]) {
    const name = words.slice(0, n).join(" "), people = words.length > n ? called(db, businessId, name) : [];
    if (people.length) return { name, people, rest: words.slice(n).join(" ") };
  }
  return split && /^[^,]*:/.test(text) ? { name: split[1].trim(), people: [], rest: split[2] } : { name: words[0], people: [], rest: words.slice(1).join(" ") };
}

/** A new quote or bill from the owner's words. */
function write(db, business, kind, text, deps) {
  const id = business.business_id, { name, people, rest } = whoAndWhat(db, id, text);
  const read = readLines(rest, servicesOf(db, id));
  if (!people.length) return read?.lines ? `I don't know a customer called ${name.slice(0, 60)}. They need to have written to me first. If they're waiting, use their number, like "${kind === "quote" ? "quote" : "bill"} 12: full detail $180".` : null;
  if (!read || read.missing) return `How much is ${read?.missing ? `"${read.missing}"` : "it"}? Send it like "${kind === "quote" ? "quote" : "bill"} ${name}: full detail $180, clay bar $60".`;
  if (kind === "invoice" && !paidRules(db, id).how_to_pay) return NO_WORDS;
  return db.transaction(() => {
    if (people.length > 1) {
      const some = people.slice(0, 4), p = draftPaper(db, business, { kind, customer: { customer_id: null, name, phone: null, email: null }, lines: read.lines }, deps);
      return { text: `I know ${people.length} people called ${name}. Which one?\n${some.map((c, i) => `${i + 1}. ${[c.name, c.phone, c.email].filter(Boolean).join(", ")}, wrote ${ago(c.last_seen, nowSec(deps))}`).join("\n")}`, buttons: some.map((c, i) => [String(i + 1), `ops:p:w:${nameOfPaper(p)}:${c.customer_id}`]) };
    }
    dropDrafts(db, people[0].customer_id, kind);
    return show(draftPaper(db, business, { kind, customer: people[0], lines: read.lines }, deps));
  }).immediate();
}

// ── The owner's yes, no and paid ────────────────────────────────────────────

const WAS = { draft: "hasn't been sent", sent: "was already sent", accepted: "was already accepted", declined: "was turned down", expired: "ran out", paid: "is already paid", void: "was dropped" };
const noSuch = (n) => `There's no ${n[0] === "Q" ? "quote" : "bill"} ${n}. Send "${n[0] === "Q" ? "quotes" : "bills"}" to see them.`;

function act(db, business, n, what, deps) {
  return db.transaction(() => {
    const p = paperByRef(db, business.business_id, n[0] === "Q" ? "quote" : "invoice", Number(n.slice(1)));
    if (!p) return noSuch(n);
    const settled = `${n} ${WAS[p.state]}. I changed nothing.`, customer = customerOf(db, p), w = sayPaper(customer?.language);
    if (what === "send") {
      if (p.state !== "draft") return settled;
      if (!customer) return p.customer_id || p.name === null ? "They asked to be forgotten, so I can't send it." : `First pick which ${p.name} it's for.`;
      if (p.kind === "invoice" && !paidRules(db, business.business_id).how_to_pay) return NO_WORDS;
      const sent = sendPaper(db, business, p, deps);
      if (!sent) return settled;
      tellCustomer(db, business, sent, paperText(db, business, sent, customer.language), deps);
      return `Sent ${n}, ${sayMoney(p.total)}. ${reachNote(db, p, first(p), deps)} ${p.kind === "quote" ? `It's good until ${sayDay(sent.last_day, todayAt(business, deps))}.` : `When the money comes in, send "paid ${n}".`}`;
    }
    if (what === "paid") {
      if (p.kind === "quote") return `${n} is a quote. Send "bill ${first(p)}: ..." to ask for the money.`;
      if (!payPaper(db, p, deps)) return settled;
      const told = p.state === "sent" && tellCustomer(db, business, p, w.thanks(shopName(business), n, sayMoney(p.total)), deps);
      return `Marked ${n} as paid: ${sayMoney(p.total)}${p.name ? ` from ${p.name}` : ""}.${told ? " I thanked them." : ""}`;
    }
    if (what === "quiet") return p.state === "sent" && stopReminding(db, p) ? `Okay, no more reminders about ${n}. It's still open.` : settled;
    if (what === "accept") {
      if (p.kind !== "quote" || p.state !== "sent") return p.kind === "quote" ? settled : `${n} is a bill. If they paid, send "paid ${n}".`;
      acceptPaper(db, p, deps);
      return `Marked ${n} as accepted, ${sayMoney(p.total)}.`;
    }
    if (what === "later") return p.state === "sent" ? `Okay, ${n} stays open. Send "paid ${n}" when it comes in.` : settled;
    if (!voidPaper(db, p, deps)) return settled;
    if (p.state === "draft") return `Okay, I dropped ${n}. Nothing was sent.`;
    const told = p.kind === "invoice" && tellCustomer(db, business, p, w.gone(n), deps);
    return `Cancelled ${n}.${told ? ` I told ${first(p)} to ignore it.` : ""}`;
  }).immediate();
}

// ── Finished jobs ───────────────────────────────────────────────────────────

function jobDone(db, business, ref, rest, deps) {
  const id = business.business_id, rules = paidRules(db, id);
  return db.transaction(() => {
    const b = bookingByRef(db, id, ref);
    if (!b) return `There's no booking B${ref}. Send "bookings" to see what's coming up.`;
    if (b.state !== "booked") return `B${ref} isn't booked, so there's nothing to finish.`;
    if (b.outcome === "noshow") return `B${ref} is marked as a no-show.`;
    if (b.start_at > nowSec(deps)) return `B${ref} hasn't started yet. It's on ${sayDay(b.day, todayAt(business, deps))}.`;
    const paid = /\b(?:and |already )?paid\b/i.test(rest), words = rest.replace(/^[\s:,–—-]+/, "").replace(/\b(?:and |already )?paid\b/i, "").replace(/^(?:for|at|it(?:['’]s| is| was)|total(?: is)?)\s+/i, "").trim();
    const customer = customerOf(db, b), fresh = finishJob(db, b, "done");
    if (fresh && customer && rules.review_url && !isVisitor(customer.identity) && !customer.no_follow_up && !(customer.review_asked_at > nowSec(deps) - 90 * 86400)) {
      db.prepare("UPDATE ops_customers SET review_at = ? WHERE customer_id = ?").run(tenOn(business, addDays(todayAt(business, deps), 1)), customer.customer_id);
    }
    const head = `B${ref} is done.`, had = invoiceForJob(db, b.booking_id);
    if (had) return `${head} Its bill is ${nameOfPaper(had)}, ${sayMoney(had.total)}, which ${WAS[had.state]}.`;
    if (!customer) return `${head} They asked to be forgotten, so I can't send a bill.`;
    const cents = exactCents(words), from = words ? null : linesForJob(db, b);
    const read = cents ? { lines: [{ what: b.service, cents }] } : words ? readLines(words, servicesOf(db, id)) : from;
    if (!rules.how_to_pay && !paid) return words ? `${head} ${NO_WORDS}` : `${head}${rules.review_url ? "" : " I can send the bill too: tell me how people pay you, like \"people pay by cash or Venmo @shine\"."}`;
    if (!read?.lines) return `${head} What did it come to? Send it like "B${ref} done $180".`;
    const p = draftPaper(db, business, { kind: "invoice", customer: b, lines: read.lines, booking: b, quote: from?.quote || null }, deps);
    if (!p) return head;
    if (paid) { payPaper(db, p, deps); return `${head} I wrote down ${sayMoney(p.total)} as paid (${nameOfPaper(p)}).`; }
    return show(p, from?.quote ? `${head} This is what they said yes to in ${nameOfPaper(from.quote)}.` : head);
  }).immediate();
}

function noShow(db, business, ref, deps) {
  const b = bookingByRef(db, business.business_id, ref);
  if (!b) return `There's no booking B${ref}. Send "bookings" to see what's coming up.`;
  if (b.start_at > nowSec(deps)) return `B${ref} hasn't started yet.`;
  return finishJob(db, b, "noshow") ? `Marked B${ref} as a no-show. I told ${first(b)} nothing.` : `B${ref} ${b.outcome ? "was already marked" : "isn't booked"}. I changed nothing.`;
}

// ── Lists and settings ──────────────────────────────────────────────────────

const overdue = (p, today) => (p.last_day < today ? `, was due ${sayDay(p.last_day, today)}` : `, due ${sayDay(p.last_day, today)}`);
function billList(db, business, deps) {
  const id = business.business_id, today = todayAt(business, deps), sent = papersOf(db, id, "invoice", "sent", 30), drafts = papersOf(db, id, "invoice", "draft", 10);
  if (!sent.length && !drafts.length) return "Nobody owes you anything I know of.";
  const { n, sum } = db.prepare("SELECT COUNT(*) AS n, SUM(total) AS sum FROM ops_papers WHERE business_id = ? AND kind = 'invoice' AND state = 'sent'").get(id);
  return [
    n ? `Not paid yet: ${n}, ${sayMoney(sum)} in all\n${sent.map((p) => `${nameOfPaper(p)} ${whoIs(p)}: ${sayMoney(p.total)}${overdue(p, today)}${p.said_paid_at ? " (they say they paid)" : ""}`).join("\n")}${n > sent.length ? `\nand ${n - sent.length} more` : ""}\nSend "paid ${nameOfPaper(sent[0])}" when the money comes in.` : "",
    drafts.length ? `Not sent:\n${drafts.map((p) => `${nameOfPaper(p)} ${first(p)}: ${sayMoney(p.total)}`).join("\n")}\nSend "yes ${nameOfPaper(drafts[0])}" to send it.` : "",
  ].filter(Boolean).join("\n\n");
}
function quoteList(db, business, deps) {
  const id = business.business_id, today = todayAt(business, deps);
  const part = (state, title, tail) => { const rows = papersOf(db, id, "quote", state, 20); return rows.length ? `${title}\n${rows.map((p) => `${nameOfPaper(p)} ${whoIs(p)}: ${sayMoney(p.total)}${tail(p)}`).join("\n")}` : ""; };
  return [part("draft", "Not sent:", () => ""), part("sent", "Waiting for their answer:", (p) => `, until ${sayDay(p.last_day, today)}`)].filter(Boolean).join("\n\n") || "No quotes are open. To write one, send \"quote Ana: full detail $180\".";
}

const FOLLOW = { off: "I don't follow up with quiet leads on my own.", ask: "I follow up with quiet leads after 1, 3 and 7 days, and ask you first.", auto: "I follow up with quiet leads after 1, 3 and 7 days on my own." };
export function paidSettings(db, business) {
  const r = paidRules(db, business.business_id);
  return [
    r.how_to_pay ? `How people pay you: ${r.how_to_pay}\nBills are due after ${r.due_days} day${r.due_days === 1 ? "" : "s"}.` : "I don't know how people pay you, so I can't send bills. Tell me like \"people pay by cash or Venmo @shine\".",
    r.review_url ? `The day after a job I ask for a review at ${r.review_url}` : "I don't ask for reviews. To start, send \"our review link is\" and the link.",
    FOLLOW[r.follow],
    "To change it: \"bills are due in 14 days\", \"stop asking for reviews\", \"follow up automatically\", \"follow up but ask me first\", \"stop following up\".",
  ].join("\n\n");
}

function settings(db, business, s, deps) {
  const id = business.business_id, set = (change) => setPaidRules(db, id, change, deps);
  if (/^(?:(?:show|my|our|the) )*(?:payment|paid|billing|bill|follow[- ]?up|review) settings$/i.test(s)) return paidSettings(db, business);
  const pay = /^(?:(?:people|customers|they|clients) (?:can |should )?pay(?: (?:me|us))?|(?:i|we) (?:get|take) paid|how (?:to|people) pay(?: (?:me|us))?)\s*(?::|(?:is )?(?:by|with|in|through|using|via)\b)\s*([\s\S]+)$/i.exec(s);
  if (pay) {
    if (/removed\]/.test(pay[1])) return "Please don't send card or bank numbers here. Tell me another way people can pay, like cash, a check or Venmo.";
    const r = set({ how_to_pay: pay[1] });
    return r ? `Okay. On bills I'll write: "How to pay: ${r.how_to_pay}". Bills are due after ${r.due_days} days. When a job is over I'll ask you how it went, and show you each bill before it goes out.` : "That's too long. Keep it under 300 letters.";
  }
  const due = /^(?:(?:bills?|invoices?|payments?) (?:are |is )?due|(?:people|customers) have) (?:in |after |within )?(\d{1,2}) days?(?: to pay)?$/i.exec(s) || (/^(?:bills?|invoices?|payments?) (?:are |is )?due (?:right away|on the day|the same day|immediately)$/i.test(s) ? [0, 0] : null);
  if (due) return set({ due_days: Number(due[1]) }) ? `Okay, new bills are due ${Number(due[1]) ? `after ${Number(due[1])} day${Number(due[1]) === 1 ? "" : "s"}` : "the same day"}.` : "That can be up to 90 days.";
  const review = /^(?:(?:our|my|the) )?(?:google |yelp )?reviews? (?:link|page|url)\s*(?:is|:|=)?\s*(\S+)$/i.exec(s);
  if (review) return set({ review_url: review[1] }) ? "Okay. The day after a job is done I'll ask that customer for a review, once every 90 days at most. I ask everyone, happy or not, because review sites don't allow picking only the happy ones." : "That doesn't look like a web link. It should start with https://.";
  if (/^(?:stop|don['’]?t|quit) ask(?:ing)?(?: (?:people|customers))? for reviews$/i.test(s)) { db.prepare("UPDATE ops_customers SET review_at = NULL WHERE business_id = ? AND review_at IS NOT NULL").run(id); set({ review_url: null }); return "Okay, I won't ask for reviews any more."; }
  if (/^(?:stop|don['’]?t|quit|no more) (?:automatic )?follow(?:ing)?[- ]?ups?(?: with (?:leads|people|anyone))?(?: automatically)?$/i.test(s)) { set({ follow: "off" }); return "Okay, I won't follow up with anyone on my own. Send \"leads\" any time to see who went quiet."; }
  if (/^(?:start )?follow(?:ing)?[- ]?up(?: with (?:leads|people|quiet leads|everyone))?,? (?:automatically|on your own|yourself|without asking(?: me)?)$/i.test(s)) { set({ follow: "auto" }); return `Okay. ${FOLLOW.auto} I stop when they answer, book or say stop, and I only write in the daytime.`; }
  if (/^(?:start )?follow(?:ing)?[- ]?up(?: with (?:leads|people|quiet leads|everyone))?(?:,? (?:but|and) (?:ask|check with) me first)?$/i.test(s) && /start|ask|check/i.test(s)) { set({ follow: "ask" }); return `Okay. ${FOLLOW.ask} When you're happy with it, send "follow up automatically".`; }
  return null;
}

// ── What the owner says ─────────────────────────────────────────────────────

const REF = "(?<ref>[qi]\\s?\\d{1,6})";
const DO = [
  ["send", "yes|y|yep|ok|okay|sure|send(?: it)?|approve|confirm"], ["paid", "paid|got paid(?: for)?|is paid|was paid|settled"], ["quiet", "stop reminding(?: (?:them|him|her))?(?: about)?|no more reminders(?: (?:for|about))?|stop reminders(?: (?:for|about))?"],
  ["accept", "accepted|was accepted|they said yes to"], ["void", "no|n|nope|drop|cancel|void|delete|dont send|don['’]t send"],
].map(([what, w]) => [what, new RegExp(`^(?:${w})\\s+(?:(?:quote|bill|invoice)\\s+)?#?${REF}\\W*$|^#?${REF.replace("ref", "ref2")}\\s*[:,–—-]?\\s*(?:${w})\\W*$`, "i")]);
const tidy = (ref) => ref.toUpperCase().replace(/\s/g, "");
const DONE = "(?:is |was |all |are )?(?:done|finished|complete(?:d)?)";
const JOB_DONE = new RegExp(`^(?:(?:i |we )?(?:${DONE}|finish) (?:with |job )?#?b\\s?(?<a>\\d{1,6})|#?b\\s?(?<b>\\d{1,6})\\s*[:,–—-]?\\s*${DONE})\\b(?<rest>[\\s\\S]*)$`, "i");
const NO_SHOW = /^(?:#?b\s?(\d{1,6})\s*[:,–—-]?\s*(?:was a )?(?:no[- ]?show(?:ed)?|didn['’]?t (?:show|come)(?: up)?|never (?:showed|came)(?: up)?)|no[- ]?show\s+#?b\s?(\d{1,6}))\W*$/i;

/** Everything a bare "yes" could be about right now. */
function waitingNow(db, business, deps) {
  const id = business.business_id, now = nowSec(deps), out = [];
  for (const p of db.prepare("SELECT kind, ref FROM ops_papers WHERE business_id = ? AND state = 'draft' AND customer_id IS NOT NULL AND changed_at > ? ORDER BY changed_at DESC LIMIT 5").all(id, now - FRESH)) out.push({ say: nameOfPaper(p), paper: nameOfPaper(p) });
  for (const b of db.prepare("SELECT ref FROM ops_bookings WHERE business_id = ? AND state = 'held' AND held_until > ? ORDER BY ref LIMIT 5").all(id, now)) out.push({ say: `B${b.ref}`, held: b.ref });
  for (const b of db.prepare("SELECT ref FROM ops_bookings WHERE business_id = ? AND state = 'booked' AND outcome IS NULL AND asked_done > ? ORDER BY ref LIMIT 5").all(id, now - FRESH)) out.push({ say: `B${b.ref} done`, done: b.ref });
  const batch = waitingChase(db, id, now - FRESH);
  if (batch) out.push({ say: "follow up", batch });
  return out;
}

/**
 * What the owner said about a quote, a bill, a finished job or follow-ups, or null when it's
 * about something else.
 * @param {{ text: string, tap?: string, replyTo?: any, asking?: boolean, toCustomer?: boolean }} said `asking` while another question of ours is open, `toCustomer` when it answers a customer's alert
 */
export function ownerPapers(db, business, { text = "", tap = null, replyTo = null, asking = false, toCustomer = false }, deps = {}) {
  const id = business.business_id;
  if (tap) {
    const t = /^ops:p:([a-z]):([QI]\d{1,6}|\d{1,12})(?::(cust_[0-9a-f]{24}))?$/.exec(tap);
    if (!t) return null;
    const [, what, n, who] = t;
    if (what === "f" || what === "g") return answerChase(db, business, Number(n), what === "f", deps);
    if (what === "d") return jobDone(db, business, Number(n), "", deps);
    if (what === "n") return noShow(db, business, Number(n), deps);
    if (what === "w") {
      const p = paperByRef(db, id, n[0] === "Q" ? "quote" : "invoice", Number(n.slice(1))), c = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ? AND business_id = ?").get(who, id);
      const mine = p && c && setCustomer(db, p, c);
      return mine ? show(mine) : "That was already settled. Send it again if you still need it.";
    }
    return act(db, business, n, { s: "send", v: "void", p: "paid", l: "later" }[what], deps);
  }
  const s = String(text).trim().replace(/^(?:(?:hey|hi|ok|okay|please|can you|could you)[,\s]+)+(?=\S+\s)/i, "").replace(/[\s.!?]+$/, "");
  if (!s) return null;
  for (const [what, re] of DO) { const m = re.exec(s)?.groups; if (m) return act(db, business, tidy(m.ref || m.ref2), what, deps); }
  const done = JOB_DONE.exec(s)?.groups;
  if (done) return jobDone(db, business, Number(done.a || done.b), done.rest, deps);
  const missed = NO_SHOW.exec(s);
  if (missed) return noShow(db, business, Number(missed[1] || missed[2]), deps);

  const fix = /^(?:change |make )?([qi]\s?\d{1,6})\s*(?::|,|\bto\b|[–—-])\s*([\s\S]+)$/i.exec(s);
  if (fix) return change(db, business, tidy(fix[1]), fix[2], deps);
  if (toCustomer) return null;
  const about = replyTo ? aboutMessage(db, id, replyTo) : null, job = /^booking:(\d+)$/.exec(about || "")?.[1], paper = /^paper:([QI]\d+)$/.exec(about || "")?.[1];
  if (job) {
    const d = new RegExp(`^(?:it['’]?s )?${DONE}\\b([\\s\\S]*)$`, "i").exec(s);
    if (d) return jobDone(db, business, Number(job), d[1], deps);
    if (/^no[- ]?show(?:ed)?$/i.test(s)) return noShow(db, business, Number(job), deps);
  }
  if (paper) {
    if (/^(?:paid|got it|(?:yes,? )?it (?:came|arrived)|received)$/i.test(s)) return act(db, business, paper, "paid", deps);
    const p = paperByRef(db, id, paper[0] === "Q" ? "quote" : "invoice", Number(paper.slice(1)));
    if (p?.state === "draft") return YES.test(s) || /^send(?: it)?$/i.test(s) ? act(db, business, paper, "send", deps) : NO.test(s) ? act(db, business, paper, "void", deps) : change(db, business, paper, s, deps);
    if (p?.said_paid_at && p.state === "sent" && YES.test(s)) return act(db, business, paper, "paid", deps);
    if (p?.customer_id) return tellCustomer(db, business, p, `${shopName(business)}:\n\n${s.slice(0, 1500)}`, deps, "owner") ? reachNote(db, p, first(p), deps) : null;
  }

  const bill = /^(?:send |make |write )?(?:an? )?(?:bill|invoice)(?: for)? #?([bq])\s?(\d{1,6})(?:\s*[:,–—-]?\s*(?:for )?([\s\S]+))?$/i.exec(s);
  if (bill) return bill[1].toLowerCase() === "b" ? jobDone(db, business, Number(bill[2]), bill[3] || "", deps) : billQuote(db, business, Number(bill[2]), deps);
  const fresh = /^(?:(?:send|make|write|give|create) )?(?:an? |new )?(quote|estimate|bill|invoice)(?: for| to)?\s*:?\s+([\s\S]+)$/i.exec(s);
  if (fresh && !/\?\s*$/.test(text)) { const r = write(db, business, /quote|estimate/i.test(fresh[1]) ? "quote" : "invoice", fresh[2], deps); if (r) return newest(db, id, r); }
  if (/^(?:(?:show|list|my|all|open|unpaid|the) )*(?:bills|invoices|unpaid)$|^who (?:still )?owes (?:me|us)(?: money)?$|^who has(?:n['’]?t| not) paid(?: (?:me|us))?(?: yet)?$/i.test(s)) return billList(db, business, deps);
  if (/^(?:(?:show|list|my|all|open|the) )*(?:quotes|estimates)$/i.test(s)) return quoteList(db, business, deps);
  const from = /^(?:(\p{L}[\p{L}\s'’-]{0,50}?) (?:has |just )?paid(?: me| us)?|paid by (\p{L}[\p{L}\s'’-]{0,50}?))$/iu.exec(s);
  if (from) {
    const want = (from[1] || from[2]).toLowerCase(), open = db.prepare("SELECT kind, ref, name FROM ops_papers WHERE business_id = ? AND kind = 'invoice' AND state = 'sent' AND name IS NOT NULL ORDER BY ref LIMIT 500").all(id).filter((p) => p.name.toLowerCase() === want || p.name.toLowerCase().split(/\s+/)[0] === want);
    if (open.length === 1) return act(db, business, nameOfPaper(open[0]), "paid", deps);
    if (open.length > 1) return `There's more than one open bill under that name: ${open.map(nameOfPaper).join(", ")}. Say which, like "paid ${nameOfPaper(open[0])}".`;
  }
  const change1 = settings(db, business, s, deps);
  if (change1) return change1;

  // A bare yes or no counts only when it can mean one thing.
  if (!asking && !replyTo && (YES.test(s) || /^no$/i.test(s))) {
    const open = waitingNow(db, business, deps), yes = YES.test(s);
    if (open.every((o) => o.held)) return null; // only bookings: those answer for themselves
    if (open.length > 1) return `More than one thing is waiting: ${open.map((o) => o.say).join(", ")}. Say which, like "${open[0].paper || open[0].held ? `yes ${open[0].say}` : open[0].say}", or use the buttons.`;
    const [one] = open;
    if (one?.paper) return act(db, business, one.paper, yes ? "send" : "void", deps);
    if (one?.done && yes) return jobDone(db, business, one.done, "", deps);
    if (one?.batch) return answerChase(db, business, one.batch, yes, deps);
  }
  return null;
}
/** Something new was shown, so an older question of ours no longer waits for a yes. */
function newest(db, businessId, reply) {
  if (reply.buttons) db.prepare("DELETE FROM ops_owner_asks WHERE business_id = ? AND done_at IS NULL").run(businessId);
  return reply;
}

function change(db, business, n, words, deps) {
  const p = paperByRef(db, business.business_id, n[0] === "Q" ? "quote" : "invoice", Number(n.slice(1)));
  if (!p) return noSuch(n);
  if (p.state !== "draft") return `${n} ${WAS[p.state]}, so I can't change it. ${p.state === "sent" ? `Send "cancel ${n}" and write a new one.` : ""}`.trim();
  const cents = exactCents(words), read = cents && p.lines.length === 1 ? { lines: [{ ...p.lines[0], cents }] } : readLines(words, servicesOf(db, business.business_id));
  if (!read?.lines) return `How much is ${read?.missing ? `"${read.missing}"` : "it"}? Send all the lines again, like "${n}: full detail $180, clay bar $60".`;
  const next = redraft(db, p, read.lines, deps);
  return next ? show(next) : noSuch(n);
}

function billQuote(db, business, ref, deps) {
  return db.transaction(() => {
    const q = paperByRef(db, business.business_id, "quote", ref), customer = q && customerOf(db, q);
    if (!q) return noSuch(`Q${ref}`);
    if (!customer) return "They asked to be forgotten, so I can't send a bill.";
    if (!["sent", "accepted"].includes(q.state)) return `Q${ref} ${WAS[q.state]}, so there's nothing to bill.`;
    if (!paidRules(db, business.business_id).how_to_pay) return NO_WORDS;
    const p = draftPaper(db, business, { kind: "invoice", customer: q, lines: q.lines, quote: q }, deps);
    return p ? show(p) : `Q${ref} was already billed.`;
  }).immediate();
}

// ── What the customer says ──────────────────────────────────────────────────

const lastToThem = (db, customer) => db.prepare("SELECT body FROM ops_messages WHERE customer_id = ? AND role != 'customer' ORDER BY id DESC LIMIT 1").get(customer.customer_id)?.body || "";
const OWES = /\b(?:how (?:do|can|should) (?:i|we) pay|(?:what|how much) do (?:i|we) owe|(?:resend|send (?:me )?)(?:my|the) (?:bill|invoice)|what['’]?s (?:my|the) (?:bill|balance))\b/i;
const WANTS_QUOTE = /\b(?:quote|estimate|presupuesto|cotizaci[oó]n|devis|orçamento)\b|报价|báo giá/i;

/** One message from a customer about a quote or a bill of theirs, or null for the agent to answer. */
export function paperTurn(db, { business, customer, text, language = "en" }, deps = {}) {
  if (!customer?.customer_id) return null;
  const said = String(text).trim(), w = sayPaper(language), id = business.business_id;
  const quotes = papersFor(db, customer.customer_id, "quote", "sent"), bills = papersFor(db, customer.customer_id, "invoice", "sent").reverse();
  if (quotes.length) {
    const named = /\bq\s?(\d{1,6})\b/i.exec(said)?.[1], last = lastToThem(db, customer);
    // "Yes" is about the quote only when the quote was the last thing we said.
    const q = named ? quotes.find((x) => x.ref === Number(named)) : quotes.find((x) => last === paperText(db, business, x, language));
    const bare = said.replace(/\b(?:to )?(?:the )?(?:quote )?q\s?\d{1,6}\b/i, "").trim();
    if (q && (YES.test(bare) || yesAbroad(bare) || (named && /^(?:i )?accept(?:ed)?$/i.test(bare)))) return accepted(db, business, customer, q, language, deps);
    if (q && (NO.test(bare) || noAbroad(bare))) {
      return db.transaction(() => {
        if (!declinePaper(db, q, deps)) return null;
        tellOwner(db, business, `${whoIs(q)} said no to quote Q${q.ref}, ${sayMoney(q.total)}.`, { about: `paper:Q${q.ref}` }, deps);
        return w.no(`Q${q.ref}`);
      }).immediate();
    }
  }
  if (bills.length) {
    if (saysPaid(said)) {
      const which = /\bi\s?(\d{1,6})\b/i.exec(said)?.[1], p = bills.find((x) => x.ref === Number(which)) || bills[0], n = nameOfPaper(p);
      db.transaction(() => { if (saidPaid(db, p, deps)) tellOwner(db, business, `${whoIs(p)} says they paid bill ${n}, ${sayMoney(p.total)}. Did it come in?`, { about: `paper:${n}`, buttons: [["Yes, it's here", `ops:p:p:${n}`], ["Not yet", `ops:p:l:${n}`]] }, deps); }).immediate();
      return w.paid(n);
    }
    if (OWES.test(said)) return bills.map((p) => paperText(db, business, p, language)).join("\n\n");
  }
  // A quote for things with set prices can be drafted for the owner. Anything else is theirs to price.
  if (paidRules(db, id).how_to_pay && WANTS_QUOTE.test(said) && !["emergency", "complaint", "callback"].includes(kindOf(said)) && !/\d{2,}/.test(said) && ownerOf(db, id) && !quotes.length) {
    const priced = namedServices(said, servicesOf(db, id)).filter((s) => exactCents(s.price));
    if (priced.length !== 1) return null;
    return db.transaction(() => {
      if (!papersFor(db, customer.customer_id, "quote", "draft").length) {
        const p = draftPaper(db, business, { kind: "quote", customer, lines: [{ what: priced[0].name, cents: exactCents(priced[0].price) }] }, deps), v = show(p, `${whoIs(customer)} asked for a quote:\n“${said.slice(0, 300)}”\n\nI filled in your price.`);
        tellOwner(db, business, v.text, { buttons: v.buttons, about: `paper:${nameOfPaper(p)}` }, deps);
      }
      return w.asked;
    }).immediate();
  }
  return null;
}

function accepted(db, business, customer, q, language, deps) {
  const ok = db.transaction(() => {
    if (!acceptPaper(db, q, deps)) return false;
    tellOwner(db, business, `${whoIs(q)} said yes to quote Q${q.ref}, ${sayMoney(q.total)}:\n${listLines(q)}\n\n${language === "en" && takesBookings(db, business) ? "I'm offering them your open times now." : "Agree on a time with them."}`, { about: `paper:Q${q.ref}` }, deps);
    return true;
  }).immediate();
  if (!ok) return null;
  const w = sayPaper(language), service = servicesOf(db, business.business_id).find((s) => q.lines.some((l) => l.what.toLowerCase() === s.name.toLowerCase()));
  const times = bookingTurn(db, { business, customer, text: `book ${service?.name || ""}`, language }, deps);
  return [w.yes(`Q${q.ref}`, sayMoney(q.total)), times || w.agree].join("\n\n");
}

// ── On the clock ────────────────────────────────────────────────────────────

/** Ask how finished jobs went, remind about unpaid bills, let old quotes go, ask for reviews. */
export function papersClock(db, { toBusiness, active }, deps = {}) {
  const now = nowSec(deps), out = { asked: 0, reminders: 0, expired: 0, reviews: 0 }, shops = new Map();
  const shopOf = (id) => {
    if (!shops.has(id)) { const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(id); shops.set(id, row && active(row) ? toBusiness(row) : null); }
    return shops.get(id);
  };
  const daytime = (business) => { const m = localNow(tzOf(business), now * 1000).minute; return m >= 480 && m < 1260; };

  const over = db.prepare(`SELECT b.* FROM ops_bookings b JOIN ops_paid_rules r ON r.business_id = b.business_id WHERE b.state = 'booked' AND b.outcome IS NULL AND b.asked_done = 0
    AND b.end_at <= ? AND b.end_at > ? AND (r.how_to_pay IS NOT NULL OR r.review_url IS NOT NULL) ORDER BY b.end_at LIMIT 200`).all(now - 1800, now - 36 * 3600);
  for (const b of over) {
    const business = shopOf(b.business_id);
    if (!business || !daytime(business) || !ownerOf(db, b.business_id)) continue;
    db.transaction(() => {
      if (!db.prepare("UPDATE ops_bookings SET asked_done = ? WHERE booking_id = ? AND asked_done = 0 AND outcome IS NULL").run(now, b.booking_id).changes) return;
      tellOwner(db, business, `B${b.ref} ${b.service} for ${b.name || "a customer"} should be finished. Is it?`, { ref: b.ref, buttons: [["Done", `ops:p:d:${b.ref}`], ["No-show", `ops:p:n:${b.ref}`]] }, deps);
      out.asked += 1;
    }).immediate();
  }

  for (const p of dueReminders(db, deps)) {
    const business = shopOf(p.business_id);
    // A shop that isn't running waits a day, so its bills don't hold up everyone else's.
    if (!business) { db.prepare("UPDATE ops_papers SET remind_at = ? WHERE paper_id = ?").run(now + 86400, p.paper_id); continue; }
    if (!daytime(business)) continue;
    const n = nameOfPaper(p), customer = customerOf(db, p), about = `paper:${n}`;
    db.transaction(() => {
      if (p.kind === "quote") {
        if (!expirePaper(db, p, deps)) return;
        tellOwner(db, business, `Quote ${n} for ${whoIs(p)}, ${sayMoney(p.total)}, ran out without an answer.`, { about }, deps);
        out.expired += 1;
        return;
      }
      const last = isLastReminder(p);
      if (!countReminder(db, business, p, deps)) return;
      const reach = canWriteFirst(customer, now);
      if (reach) tellCustomer(db, business, p, sayPaper(customer.language).late(n, sayMoney(p.total), dayIn(customer.language, p.last_day), paidRules(db, p.business_id).how_to_pay || shopName(business)), deps);
      if (!reach || last) tellOwner(db, business, `Bill ${n} for ${whoIs(p)}, ${sayMoney(p.total)}, still isn't paid.${reach ? " I've reminded them three times and will stop now." : " I can't write to them first where they wrote from, so please remind them yourself."} If it came in, send "paid ${n}".`, { about }, deps);
      out.reminders += 1;
    }).immediate();
  }

  for (const c of db.prepare("SELECT * FROM ops_customers WHERE review_at IS NOT NULL AND review_at <= ? ORDER BY review_at LIMIT 200").all(now)) {
    const business = shopOf(c.business_id), url = paidRules(db, c.business_id).review_url;
    if (business && !daytime(business)) continue;
    db.transaction(() => {
      if (!db.prepare("UPDATE ops_customers SET review_at = NULL, review_asked_at = ? WHERE customer_id = ? AND review_at = ?").run(now, c.customer_id, c.review_at).changes) return;
      // Turned off, stopped, or too long ago to still make sense.
      if (!business || !url || c.no_follow_up || !canWriteFirst(c, now) || c.review_at < now - 3 * 86400) return;
      tellCustomer(db, business, c, reviewText(c.language, shopName(business), url), deps);
      out.reviews += 1;
    }).immediate();
  }
  return out;
}

/** For the morning brief: bills past their day, and quotes nobody has sent yet. */
export function paperLines(db, business, deps = {}) {
  const today = todayAt(business, deps), id = business.business_id;
  const late = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS sum FROM ops_papers WHERE business_id = ? AND kind = 'invoice' AND state = 'sent' AND last_day < ?").get(id, today);
  const drafts = papersOf(db, id, "quote", "draft", 20).length;
  return [late.n ? `Late bills: ${late.n}, ${sayMoney(late.sum)}. Send "bills" to see them.` : "", drafts ? `Quotes waiting for you: ${drafts}. Send "quotes" to see them.` : ""].filter(Boolean).join("\n");
}
