// Carries out what a shop's owner texts: closing days, prices, reminders, leads, reports, a
// reply to a review. Only messages from a paired owner come here; a customer's never do.
//
// Anything that changes what customers are told is either shown first and waits for a yes, or
// can be put back with "undo". Every yes is claimed once, so a second tap does nothing.
import crypto from "node:crypto";
import { addDays, localNow, readWhen, sayDays, sayShort, sayTime, weekdayOf } from "./ops-days.js";
import { followUpText, languageName } from "./ops-agent-wording.js";
import { saveMessage } from "./ops-client-records.js";
import { nameOf, quoted, waitingList } from "./ops-escalations.js";
import { deliver } from "./ops-outbox.js";
import { askedReport, canReachHere, jobLines, jobsReport, leadsReport, mayFollowUp, morningBrief, openLeads, reachOf } from "./ops-owner-records.js";
import { addReminder, cancelReminder, openReminders, reminderList, reminderTime, setBrief } from "./ops-owner-reminders.js";
import { readSorted, readZone, understand } from "./ops-owner-requests.js";
import { centsOf, factsAbout, findPrice, sayMoney } from "./ops-price-change.js";
import { blankSensitive, findContact } from "./ops-safe-text.js";
import { shopBookings } from "./ops-shop-bookings.js";
import { readHours, validTimezone } from "./ops-shop-clock.js";
import { specialDays } from "./ops-special-days.js";
import { TASK_PROMPTS } from "./prompt-registry.js";

const nowMs = (deps) => (deps?.now ? deps.now() : Date.now());
const nowSec = (deps) => Math.floor(nowMs(deps) / 1000);
const TYPED_YES_FOR = 30 * 60, TAP_FOR = 24 * 3600, UNDO_FOR = 24 * 3600;
const YES = /^\W*(?:y|yes|yep|yeah|yup|ya|ok|okay|sure|do it|go ahead|go for it|send it|send them|correct|right|confirm|sounds good|looks good|perfect|yes please|yes,? (?:send|change|do|add|delete|remove) (?:it|them|that))\W*$|^\s*(?:👍|✅|👌)/iu;
const NO = /^\W*(?:n|no|nope|nah|cancel|stop|don['’]?t|never ?mind|leave it|forget it|wrong|no thanks?)\W*$/i;
const TYPE_BACK = { timezone: true, review: true, "remind-when": true };

// ── Questions waiting for the owner's yes ───────────────────────────────────

function ask(db, ctx, kind, payload) {
  const id = crypto.randomBytes(8).toString("hex");
  db.transaction(() => {
    // One open question at a time, so a "yes" can only mean one thing.
    db.prepare("DELETE FROM ops_owner_asks WHERE business_id = ? AND identity = ? AND done_at IS NULL").run(ctx.business.business_id, ctx.identity);
    db.prepare("INSERT INTO ops_owner_asks (id, business_id, identity, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, ctx.business.business_id, ctx.identity, kind, JSON.stringify(payload), nowSec(ctx.deps));
  })();
  return id;
}
const yesNo = (db, ctx, kind, payload, text, yes = "Yes") => {
  const id = ask(db, ctx, kind, payload);
  return { text, buttons: [[yes, `ops:y:${id}`], ["No", `ops:n:${id}`]] };
};
const openAsk = (db, ctx, within) => {
  const row = db.prepare("SELECT * FROM ops_owner_asks WHERE business_id = ? AND identity = ? AND done_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 1")
    .get(ctx.business.business_id, ctx.identity, nowSec(ctx.deps) - within);
  return row && { ...row, payload: JSON.parse(row.payload_json) };
};
const claim = (db, ctx, id) => db.prepare("UPDATE ops_owner_asks SET done_at = ? WHERE id = ? AND done_at IS NULL").run(nowSec(ctx.deps), id).changes === 1;
/** Note a change and how to put it back. */
function keepUndo(db, ctx, kind, undo) {
  db.prepare("INSERT INTO ops_owner_asks (id, business_id, identity, kind, payload_json, undo_json, created_at, done_at) VALUES (?, ?, ?, ?, '{}', ?, ?, ?)")
    .run(crypto.randomBytes(8).toString("hex"), ctx.business.business_id, ctx.identity, kind, JSON.stringify(undo), nowSec(ctx.deps), nowSec(ctx.deps));
}
const UNDO_HINT = "Send \"undo\" to put it back.";

// ── What the agent was taught ───────────────────────────────────────────────

const factsOf = (db, businessId) => db.prepare("SELECT id, content FROM ops_knowledge WHERE business_id = ? ORDER BY created_at LIMIT 100").all(businessId);
const sentence = (text) => { const s = text.replace(/\s+/g, " ").trim(); return `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}`; };

/** Write new contents for facts, all or none. Returns false when any of them changed meanwhile. */
function writeFacts(db, ctx, kind, changes) {
  return db.transaction(() => {
    const read = db.prepare("SELECT * FROM ops_knowledge WHERE id = ? AND business_id = ?");
    if (changes.some((c) => (read.get(c.id, ctx.business.business_id)?.content ?? null) !== c.before)) return false;
    const undo = [];
    for (const { id, before, after } of changes) {
      const row = read.get(id, ctx.business.business_id);
      if (after === null) db.prepare("DELETE FROM ops_knowledge WHERE id = ?").run(id);
      else db.prepare("UPDATE ops_knowledge SET content = ? WHERE id = ?").run(after, id);
      undo.push({ id, before, after, ...(after === null ? { row } : {}) });
    }
    keepUndo(db, ctx, kind, { facts: undo });
    return true;
  })();
}

async function teach(db, ctx, fact) {
  const text = sentence(blankSensitive(fact).text).slice(0, 1000);
  const done = await ctx.addKnowledge(text);
  if (!done?.ok) return /limit/.test(done?.error || "") ? "I'm full up on facts, so I couldn't save that. Ask whoever set me up to clear some old ones." : "I couldn't save that. Please try again later.";
  keepUndo(db, ctx, "fact", { facts: [{ id: done.knowledge_id, before: null, after: text }] });
  return `Saved. From now on I tell customers:\n${quoted(text, 500)}\n${UNDO_HINT}`;
}

// ── Prices ──────────────────────────────────────────────────────────────────

const shownPrice = (group) => {
  const one = group[0];
  return `${one.under ? `${one.under}: ` : ""}${quoted(one.sentence, 200)}`;
};

function confirmPrice(db, ctx, { item, cents }, targets) {
  const old = [...new Set(targets.map((t) => t.old))], next = [...new Set(targets.map((t) => quoted(t.next, 300)))];
  const was = Math.max(...targets.map((t) => centsOf(t.old))), times = Math.max(was, cents) / Math.max(1, Math.min(was, cents));
  const text = [
    `${item}: ${old.join(" and ")} → ${sayMoney(cents)}`,
    `I'll say: ${next.slice(0, 5).join("\n")}${next.length > 5 ? `\nand ${next.length - 5} more like it` : ""}`,
    times >= 3 ? `That's a big change. Is ${sayMoney(cents)} right?` : "Change it?",
  ].join("\n\n");
  return yesNo(db, ctx, "price", { item, cents, targets }, text, "Yes, change it");
}

function changePrice(db, ctx, cmd) {
  if (cmd.later) return `I can only change a price right away. Send me "${cmd.item} is ${sayMoney(cmd.cents)} now" on the day it starts. I can remind you: "remind me Monday to change the ${cmd.item} price".`;
  const groups = findPrice(factsOf(db, ctx.business.business_id), cmd);
  if (!groups.length) {
    // "Be there at 3" or an answer meant for a customer isn't a price.
    if (!cmd.money || !cmd.sure) return null;
    const fact = `Price for ${cmd.item}: ${sayMoney(cmd.cents)}.`;
    return yesNo(db, ctx, "teach", { fact }, `I don't have a price for ${cmd.item} yet. Add this?\n\n${quoted(fact, 200)}`, "Yes, add it");
  }
  if (groups.every((g) => g.every((t) => centsOf(t.old) === cmd.cents && !/[-–—]|to/.test(t.old.slice(1))))) return `${cmd.item} is already ${sayMoney(cmd.cents)}.`;
  if (groups.length === 1) return confirmPrice(db, ctx, cmd, groups[0]);
  const choices = groups.slice(0, 8);
  const id = ask(db, ctx, "pick-price", { item: cmd.item, cents: cmd.cents, choices });
  return {
    text: [`I have more than one price for ${cmd.item}. Which one is ${sayMoney(cmd.cents)} now?`, choices.map((g, i) => `${i + 1}. ${shownPrice(g)}`).join("\n"), "Send the number, or \"all\"."].join("\n\n"),
    buttons: [...choices.slice(0, 4).map((_, i) => [String(i + 1), `ops:${i + 1}:${id}`]), ["All", `ops:a:${id}`]],
  };
}

function applyPrice(db, ctx, { item, cents, targets }) {
  const byFact = Map.groupBy(targets, (t) => t.id);
  const read = new Map(factsOf(db, ctx.business.business_id).map((f) => [f.id, f.content]));
  const changes = [];
  for (const [id, spots] of byFact) {
    const before = read.get(id);
    let after = before;
    // Last one first, so the earlier places don't move.
    for (const s of [...spots].sort((a, b) => b.start - a.start)) {
      if (after?.slice(s.start, s.start + s.old.length) !== s.old) return "That price was changed by someone since I asked. Send it again and I'll look afresh.";
      after = after.slice(0, s.start) + sayMoney(cents) + after.slice(s.start + s.old.length);
    }
    changes.push({ id, before, after });
  }
  if (!writeFacts(db, ctx, "price", changes)) return "That price was changed by someone since I asked. Send it again and I'll look afresh.";
  return [`Done. ${item} is ${sayMoney(cents)} now, and that's what I tell customers.`,
    ctx.business.config.websites?.length || ctx.business.config.greeting?.includes(targets[0].old) ? `Anything written elsewhere, like your website, still shows the old price until someone changes it there.` : "", UNDO_HINT].filter(Boolean).join(" ");
}

// ── Closed days and hours ───────────────────────────────────────────────────

const rangeText = ([open, close]) => `${sayTime(open)} to ${sayTime(close)}`;

function changeDays(db, ctx, { days, set, reason, unsure = false }) {
  const { business, today, deps } = ctx;
  if (unsure) return yesNo(db, ctx, "days", { days, set, reason }, `Should I tell customers you're closed ${sayDays(days, today)}?`, "Yes, closed");
  const week = readHours(business.hours);
  const usual = (day) => week?.[weekdayOf(day)];
  const wanted = days.filter((d) => d >= today && d <= addDays(today, 400)).slice(0, 120);
  if (!wanted.length) return "That day has passed.";
  const had = new Map(specialDays(db, business.business_id, today).map((s) => [s.day, s]));
  const said = sayDays(wanted, today);

  // How to say this day back to me: "today", "Sunday", or "Jan 10" when it's further off.
  const [first] = wanted;
  const example = first === today ? "open today 10-2" : `open ${first < addDays(today, 7) ? sayDays([first], today).split(",")[0] : sayShort(first)} 10-2`;
  const rows = [];
  for (const day of wanted) {
    const base = usual(day);
    if (set === "closed") { rows.push([day, null, null]); continue; }
    if (set === "usual") {
      if (!base?.length) return `${week ? `You're usually closed on ${sayDays([day], today)}.` : "I can't tell your usual hours."} What hours will you be open? Send it like "${example}".`;
      continue;
    }
    const from = set.from ?? base?.[0]?.[0], until = set.until ?? base?.at(-1)?.[1];
    if (from === undefined || until === undefined) return `I don't know your usual hours for ${sayDays([day], today)}, so give me both times, like "${example}".`;
    if (until <= from) return `That would be ${sayTime(from)} to ${sayTime(until)}, which can't be right. Give me both times, like "${example}".`;
    rows.push([day, from, until]);
  }
  if (set === "usual" && !wanted.some((d) => had.has(d))) return `Nothing was changed for ${said}. Your usual hours stand: ${usual(wanted[0]).map(rangeText).join(", ")}.`;

  db.transaction(() => {
    keepUndo(db, ctx, "days", { days: wanted.map((day) => ({ day, before: had.get(day) || null })) });
    const clear = db.prepare("DELETE FROM ops_special_days WHERE business_id = ? AND day = ?");
    const put = db.prepare("INSERT INTO ops_special_days (business_id, day, open_min, close_min, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)");
    for (const day of wanted) clear.run(business.business_id, day);
    for (const [day, open, close] of rows) put.run(business.business_id, day, open, close, set === "closed" ? reason : null, nowSec(deps));
  })();

  const hours = rows[0] && rows[0][1] !== null ? [rows[0][1], rows[0][2]] : null;
  const jobs = set === "usual" ? { state: "none", lines: [] } : jobLines(db, business, wanted, today);
  const page = business.config.booking_url;
  return [
    set === "usual" ? `Done. You're open your usual hours on ${said}.`
      : set === "closed" ? `Done. Closed ${said}${reason ? ` for ${reason}` : ""}. I'll tell anyone who asks.`
        : `Done. Open ${rangeText(hours)} on ${said}${rows.some((r) => r[1] !== hours[0] || r[2] !== hours[1]) ? ", with your usual hours for the rest of each day" : ""}. I'll tell anyone who asks.`,
    jobs.lines.length ? `${jobs.lines.length === 1 ? "One job is" : `${jobs.lines.length} jobs are`} booked ${wanted.length === 1 ? "that day" : "then"}, and nobody has told them:\n${jobs.lines.slice(0, 10).join("\n")}` : "",
    page ? (shopBookings(business).state === "ok" ? "Your booking page goes by this too." : "Your booking page is separate, so change it there too.") : "",
    UNDO_HINT,
  ].filter(Boolean).join("\n\n");
}

function changeHours(db, ctx, { summary }) {
  const text = summary.replace(/\s+/g, " ").slice(0, 200);
  if (!readHours({ summary: text })) return "I couldn't read those hours for certain. Send them like \"new hours: Mon-Fri 9-5, Sat 10-2, closed Sun\".";
  const old = Object.entries(ctx.business.hours || {}).map(([k, v]) => (k === "summary" ? v : `${k} ${v}`)).join(", ");
  return yesNo(db, ctx, "hours", { summary: text, before: ctx.business.hours || {} }, `Your usual hours: ${old || "none saved"} → ${text}\n\nChange them?`, "Yes, change them");
}

const writeHours = (db, ctx, hours) => db.prepare("UPDATE ops_businesses SET hours_json = ?, updated_at = ? WHERE business_id = ?").run(JSON.stringify(hours), nowSec(ctx.deps), ctx.business.business_id);

// ── Undo ────────────────────────────────────────────────────────────────────

function undo(db, ctx) {
  const row = db.prepare("SELECT * FROM ops_owner_asks WHERE business_id = ? AND identity = ? AND undo_json IS NOT NULL AND done_at > ? ORDER BY rowid DESC LIMIT 1")
    .get(ctx.business.business_id, ctx.identity, nowSec(ctx.deps) - UNDO_FOR);
  if (!row) return "There's nothing from the last day to undo.";
  const was = JSON.parse(row.undo_json);
  const id = ctx.business.business_id;
  return db.transaction(() => {
    db.prepare("UPDATE ops_owner_asks SET undo_json = NULL WHERE id = ?").run(row.id);
    if (was.facts) {
      const read = db.prepare("SELECT content FROM ops_knowledge WHERE id = ? AND business_id = ?");
      if (was.facts.some((f) => (read.get(f.id, id)?.content ?? null) !== f.after)) return "That was changed again since, so I left it alone.";
      for (const f of was.facts) {
        if (f.before === null) db.prepare("DELETE FROM ops_knowledge WHERE id = ?").run(f.id);
        else if (f.row) db.prepare("INSERT INTO ops_knowledge (id, business_id, operator_id, kind, source_url, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(f.row.id, id, f.row.operator_id, f.row.kind, f.row.source_url, f.row.content, f.row.created_at);
        else db.prepare("UPDATE ops_knowledge SET content = ? WHERE id = ?").run(f.before, f.id);
      }
      return was.facts[0].before === null ? "Undone. I won't say that any more." : `Undone. Back to: ${quoted(was.facts[0].before, 300)}`;
    }
    if (was.hours) { writeHours(db, ctx, was.hours); return "Undone. Your old hours are back."; }
    for (const { day, before } of was.days) {
      db.prepare("DELETE FROM ops_special_days WHERE business_id = ? AND day = ?").run(id, day);
      if (before) db.prepare("INSERT INTO ops_special_days (business_id, day, open_min, close_min, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, day, before.open_min, before.close_min, before.reason, nowSec(ctx.deps));
    }
    return `Undone. ${sayDays(was.days.map((d) => d.day), ctx.today)} ${was.days.length === 1 ? "is" : "are"} back to how ${was.days.length === 1 ? "it was" : "they were"}.`;
  })();
}

// ── Reminders ───────────────────────────────────────────────────────────────

function remind(db, ctx, { words }) {
  const when = readWhen(words, { tz: ctx.tz, now: nowMs(ctx.deps) });
  const body = blankSensitive((when?.what ?? words).replace(/^(?:to|that|about)\s+/i, "")).text.slice(0, 400);
  if (!body) return "What should I remind you about? Send it like \"remind me to order towels Friday at 9\".";
  if (when?.past) return "That time has passed today. When should I remind you?";
  if (!when) { ask(db, ctx, "remind-when", { body }); return `When should I remind you to ${body}? Send a day or time, like "Friday at 9".`; }
  if (when.at > nowSec(ctx.deps) + 400 * 86400) return "I can only keep a reminder for about a year.";
  const r = addReminder(db, ctx.business, ctx.identity, { ...when, body }, ctx.deps);
  if (!r) return "You already have 50 reminders, which is my limit. Drop one first: send \"reminders\" to see them.";
  return `I'll remind you ${reminderTime(ctx.tz, r.due_at, nowMs(ctx.deps))}${r.repeat ? `, then every ${r.repeat === "daily" ? "day" : "week"}` : ""}: ${body}`;
}

function dropReminder(db, ctx, { which }) {
  const rows = openReminders(db, ctx.business.business_id);
  const hit = /^\d+$/.test(which) ? rows[Number(which) - 1] : rows.filter((r) => which && r.body.toLowerCase().includes(which.toLowerCase()));
  const one = Array.isArray(hit) ? (hit.length === 1 ? hit[0] : null) : hit;
  if (!one) return rows.length ? `Which one?\n${reminderList(db, ctx.business, ctx.deps)}` : "You have no reminders.";
  cancelReminder(db, one.id, ctx.deps);
  return `Dropped: ${one.body}`;
}

// ── Leads ───────────────────────────────────────────────────────────────────

const pageFor = (business) => business.config.booking_url || "";
const shopName = (business) => business.config.branded_name || business.name;
function offerFollowUp(db, ctx, people, words, before = "") {
  const languages = [...new Set(people.map((c) => c.language || "en"))];
  const names = people.map(nameOf);
  const to = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  const other = words ? [] : languages.filter((l) => l !== "en").map(languageName).filter(Boolean);
  const text = [
    before, `Want me to send this to ${to}?`,
    quoted(followUpText("en", shopName(ctx.business), { words, url: pageFor(ctx.business) }), 1500),
    other.length ? `Anyone who wrote in ${other.join(" or ")} gets it in that language.` : "",
    "To use your own words, send \"change it to:\" and the message.",
  ].filter(Boolean).join("\n\n");
  return yesNo(db, ctx, "follow-up", { to: people.map((c) => c.customer_id), words }, text, "Yes, send it");
}

function leads(db, ctx) {
  const { text, shown, follow } = leadsReport(db, ctx.business, ctx.deps);
  if (shown.length) ctx.letters(shown.map((l) => l.customer.customer_id));
  return follow.length ? offerFollowUp(db, ctx, follow.map((l) => l.customer), null, text) : text;
}

async function sendFollowUps(db, ctx, { to, words }) {
  const { business, deps } = ctx;
  const now = nowSec(deps);
  const open = new Set(openLeads(db, business, deps).rows.map((l) => l.customer.customer_id));
  const sent = [], missed = [];
  for (const id of to) {
    const customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ? AND business_id = ?").get(id, business.business_id);
    // Gone, booked, answered or asked to stop since the list was shown.
    if (!customer || !open.has(id) || !canReachHere(customer, now) || !mayFollowUp(customer, now)) continue;
    // Marked first: a crash here means one message too few, never the same one twice.
    db.prepare("UPDATE ops_customers SET followed_up_at = ? WHERE customer_id = ?").run(now, id);
    const text = followUpText(customer.language, shopName(business), { words, url: pageFor(business) });
    const { state } = await deliver(db, { business_id: business.business_id, customer_id: id, to: customer.identity, payload: { text } }, deps);
    if (state === "failed") { missed.push(customer); continue; }
    saveMessage(db, customer, "owner", text, {}, deps);
    sent.push(customer);
  }
  return [
    sent.length ? `Sent to ${sent.map(nameOf).join(", ")}. I'll pass on what they say.` : missed.length ? "" : "Nobody left to send it to: they've booked, written back or asked for no follow-ups.",
    missed.length ? `I couldn't reach ${missed.map((c) => `${nameOf(c)}${reachOf(c) ? ` (${reachOf(c)})` : ""}`).join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

function markBooked(db, ctx, { who }) {
  const open = openLeads(db, ctx.business, ctx.deps).rows.map((l) => l.customer);
  const letter = /^[a-t]$/i.test(who) ? ctx.letters()?.["ABCDEFGHIJKLMNOPQRST".indexOf(who.toUpperCase())] : null;
  const hits = letter ? open.filter((c) => c.customer_id === letter) : open.filter((c) => c.name && c.name.toLowerCase().split(/\s+/)[0] === who.toLowerCase().split(/\s+/)[0]);
  if (!hits.length) return /^[a-t]$/i.test(who) ? "I don't have that letter any more. Send \"leads\" for a fresh list." : null;
  if (hits.length > 1) return `I have ${hits.length} leads called ${who}. Send "leads" and use the letter.`;
  db.prepare("UPDATE ops_customers SET booked_at = ? WHERE customer_id = ?").run(nowSec(ctx.deps), hits[0].customer_id);
  return `Nice. I marked ${nameOf(hits[0])} as booked and won't follow up with them.`;
}

// ── A reply to a review ─────────────────────────────────────────────────────

async function reviewReply(ctx, { review, bad }) {
  const text = blankSensitive(review).text.slice(0, 2000);
  const shop = shopName(ctx.business);
  const written = await ctx.write({
    system: TASK_PROMPTS.opsReviewReply({ shop, type: ctx.business.type, tone: ctx.business.config.tone || "" }), text,
    // A public promise, a made-up number or someone's phone number must not slip in.
    check: (reply) => reply.length >= 40 && reply.length <= 900 && !findContact(reply).phone && !findContact(reply).email && !/\b(?:refund(?:ed)?|free|discount|compensat\w*|lawyer|lawsuit|liab\w*|our fault|negligen\w*)\b|https?:/i.test(reply),
  });
  const unhappy = bad || /\b(?:bad|worst|terrible|horrible|awful|rude|late|never|scratch\w*|damag\w*|disappoint\w*|poor|waste|avoid|overcharg\w*|[12] stars?)\b/i.test(text);
  const draft = written || (unhappy
    ? `Thank you for telling us about this. I'm sorry your visit wasn't what it should have been. I'd like to hear exactly what happened and talk about how to put it right. Please contact us directly and ask for the owner.\n\n${shop}`
    : `Thank you for taking the time to write this. We're glad you were happy, and we'll pass it on to everyone who worked on it. We hope to see you again.\n\n${shop}`);
  return `Here's a draft. I haven't posted it. Change anything you like, then post it yourself:\n\n${draft}`;
}

// ── Carrying it out ─────────────────────────────────────────────────────────

const ACTS_AT_ONCE = new Set(["days", "remind", "know", "brief-set", "booked", "reminder-cancel", "undo", "timezone"]);
const NEEDS_CLOCK = new Set(["days", "remind", "jobs", "brief-set", "reminders"]);

async function run(db, ctx, cmd, original) {
  const { business, deps } = ctx;
  if (NEEDS_CLOCK.has(cmd.kind) && !ctx.tz) {
    ask(db, ctx, "timezone", { text: original });
    return "I need your time zone first, so I get the day right. Which is it: Eastern, Central, Mountain, Pacific, or your city?";
  }
  switch (cmd.kind) {
    case "waiting": return waitingList(db, business.business_id, deps);
    case "asked": return askedReport(db, business, cmd, deps);
    case "leads": return leads(db, ctx);
    case "jobs": return jobsReport(db, business, cmd.days, ctx.today);
    case "brief": return morningBrief(db, business, deps, { first: true }).text;
    case "brief-set": {
      const s = setBrief(db, business.business_id, cmd);
      return s.brief_on ? `You'll get the morning brief at ${sayTime(s.brief_minute)} on days when there's something to tell.` : "Okay, no more morning briefs. Send \"brief\" any time to see it, or \"start the brief\" to get it again.";
    }
    case "remind": return remind(db, ctx, cmd);
    case "reminders": return reminderList(db, business, deps);
    case "reminder-cancel": return dropReminder(db, ctx, cmd);
    case "days": return changeDays(db, ctx, cmd);
    case "weekly": return "To change your usual week, send all of it, like \"new hours: Tue-Fri 9-5, Sat 10-2, closed Sun and Mon\". For one day, name the date, like \"closed Jan 18\".";
    case "hours": return changeHours(db, ctx, cmd);
    case "price": return changePrice(db, ctx, cmd);
    case "undo": return undo(db, ctx);
    case "booked": return markBooked(db, ctx, cmd);
    case "timezone": return setZone(db, ctx, cmd.zone) || "I don't know that one. Try Eastern, Central, Mountain, Pacific, or a big city near you.";
    case "know": {
      if (cmd.sure) return teach(db, ctx, cmd.fact);
      const fact = sentence(blankSensitive(cmd.fact).text).slice(0, 1000);
      return yesNo(db, ctx, "teach", { fact }, `I tell customers what I'm taught. Should I start telling them this?\n\n${quoted(fact, 500)}`, "Yes, tell them");
    }
    case "forget": {
      const facts = factsAbout(factsOf(db, business.business_id), cmd.about);
      if (!facts.length) return cmd.gone ? yesNo(db, ctx, "teach", { fact: cmd.gone }, `I had nothing saved about that. Should I tell customers this from now on?\n\n${quoted(sentence(cmd.gone), 300)}`, "Yes, tell them") : `I have nothing saved about "${cmd.about.slice(0, 80)}".`;
      if (facts.length > 5) return `I have ${facts.length} facts that mention that. Use more of the words, so I don't drop the wrong one.`;
      return yesNo(db, ctx, "drop", { facts: facts.map(({ id, before, after }) => ({ id, before, after })), gone: cmd.gone }, `I'd stop saying ${facts.length === 1 ? "this" : "these"}:\n\n${facts.map((f) => quoted(f.said, 400)).join("\n")}\n\nDrop ${facts.length === 1 ? "it" : "them"}?`, "Yes, drop it");
    }
    case "review": {
      if (!cmd.review) { ask(db, ctx, "review", { bad: cmd.bad }); return "Paste the review here as text, and I'll draft a reply. I can't read a picture of it."; }
      return reviewReply(ctx, cmd);
    }
    default: return null;
  }
}

function setZone(db, ctx, words) {
  const zone = readZone(words);
  if (!zone || !validTimezone(zone)) return null;
  const row = db.prepare("SELECT config_json FROM ops_businesses WHERE business_id = ?").get(ctx.business.business_id);
  let config = {};
  try { config = JSON.parse(row.config_json || "{}") || {}; } catch { /* unreadable settings start over */ }
  db.prepare("UPDATE ops_businesses SET config_json = ?, updated_at = ? WHERE business_id = ?").run(JSON.stringify({ ...config, timezone: zone }), nowSec(ctx.deps), ctx.business.business_id);
  ctx.business.config.timezone = zone;
  ctx.tz = zone;
  const local = localNow(zone, nowMs(ctx.deps));
  ctx.today = local.day;
  return `Got it. It's ${sayTime(local.minute)} where you are.`;
}

/** The owner said yes. */
async function doIt(db, ctx, { id, kind, payload }, choice = null) {
  if (kind === "pick-price") {
    const targets = choice === "all" ? payload.choices.flat() : payload.choices[choice - 1];
    if (!targets) return `Send a number from 1 to ${payload.choices.length}, or "all".`;
    return confirmPrice(db, ctx, payload, targets);
  }
  if (TYPE_BACK[kind]) return null;
  if (!claim(db, ctx, id)) return "That's already done.";
  switch (kind) {
    case "price": return applyPrice(db, ctx, payload);
    case "teach": return teach(db, ctx, payload.fact);
    case "drop": {
      if (!writeFacts(db, ctx, "drop", payload.facts)) return "That was changed by someone since I asked. Send it again and I'll look afresh.";
      if (payload.gone) { const fact = sentence(payload.gone); const added = await ctx.addKnowledge(fact); return `Dropped. ${added?.ok ? `I'll say ${quoted(fact, 300)} if anyone asks.` : ""}`.trim(); }
      return `Dropped. I won't say that any more. ${UNDO_HINT}`;
    }
    case "hours": keepUndo(db, ctx, "hours", { hours: payload.before }); writeHours(db, ctx, { summary: payload.summary }); return `Done. Your hours are ${payload.summary}. ${UNDO_HINT}`;
    case "days": return changeDays(db, ctx, payload);
    case "follow-up": return sendFollowUps(db, ctx, payload);
    case "run": { const cmd = understand(payload.text, { today: ctx.today }); return cmd && run(db, ctx, cmd, payload.text); }
    default: return null;
  }
}

const context = ({ db, business, identity, addKnowledge, write }, deps) => {
  const tz = validTimezone(business.config?.timezone) ? business.config.timezone : null;
  return {
    business, identity, deps, tz, addKnowledge, write: write || (async () => null), today: localNow(tz || "UTC", nowMs(deps)).day,
    /** The letters in the last list of leads: saved with one argument, read back with none. */
    letters(ids) {
      const find = "SELECT payload_json FROM ops_owner_asks WHERE business_id = ? AND identity = ? AND kind = 'letters' ORDER BY rowid DESC LIMIT 1";
      if (!ids) return JSON.parse(db.prepare(find).get(business.business_id, identity)?.payload_json || "null");
      db.prepare("INSERT INTO ops_owner_asks (id, business_id, identity, kind, payload_json, created_at, done_at) VALUES (?, ?, ?, 'letters', ?, ?, ?)").run(crypto.randomBytes(8).toString("hex"), business.business_id, identity, JSON.stringify(ids), nowSec(deps), nowSec(deps));
      return ids;
    },
  };
};

/**
 * The owner tapped a button under one of our questions.
 * @param {{ db: any, business: object, identity: string, addKnowledge: Function, write?: Function }} from
 * @param {string} data such as "ops:y:<id>"
 */
export async function ownerTapped(from, data, deps) {
  const { db } = from, ctx = context(from, deps);
  const [, what, id] = /^ops:([yna1-8]):([0-9a-f]{16})$/.exec(String(data)) || [];
  const row = id && db.prepare("SELECT * FROM ops_owner_asks WHERE id = ? AND business_id = ? AND identity = ?").get(id, ctx.business.business_id, ctx.identity);
  if (!row) return "That question is gone. Send it again if you still want it.";
  if (row.done_at) return "That's already settled.";
  if (row.created_at < nowSec(deps) - TAP_FOR) return "That was a while ago, so I didn't do it. Send it again if you still want it.";
  if (what === "n") { claim(db, ctx, id); return "Okay, I left everything as it was."; }
  return doIt(db, ctx, { ...row, payload: JSON.parse(row.payload_json) }, what === "a" ? "all" : Number(what) || null);
}

/** Is one of our questions to this owner still open, so that a bare "yes" belongs to it? */
export const asksSomething = (from, deps) => !!openAsk(from.db, context(from, deps), TYPED_YES_FOR);

/**
 * Words we were waiting for: a yes or no, a number from a list, a time zone, the review itself.
 * Returns null when this message isn't an answer to our last question.
 */
export async function ownerAnswered(from, text, deps) {
  const { db } = from, ctx = context(from, deps);
  const open = openAsk(db, ctx, TYPED_YES_FOR);
  if (!open) return null;
  const said = String(text).trim();
  if (NO.test(said)) { claim(db, ctx, open.id); return "Okay, I left everything as it was."; }
  if (open.kind === "review" && said.length >= 12 && !/^\/?help\W*$/i.test(said) && !understand(said, { today: ctx.today })) { claim(db, ctx, open.id); return reviewReply(ctx, { review: said, bad: open.payload.bad }); }
  if (open.kind === "remind-when") {
    const when = readWhen(said, { tz: ctx.tz, now: nowMs(deps) });
    if (!when || when.past || when.what.split(/\s+/).filter(Boolean).length > 2) return null;
    claim(db, ctx, open.id);
    return remind(db, ctx, { words: `to ${open.payload.body} ${said}` });
  }
  if (open.kind === "timezone") {
    const done = said.length <= 60 && setZone(db, ctx, said);
    if (!done) return null;
    claim(db, ctx, open.id);
    const cmd = understand(open.payload.text, { today: ctx.today });
    const next = cmd && await run(db, ctx, cmd, open.payload.text);
    return !next ? done : typeof next === "string" ? `${done}\n\n${next}` : { ...next, text: `${done}\n\n${next.text}` };
  }
  if (open.kind === "pick-price") {
    const n = /^\s*#?(\d)\s*[.)]?\s*$/.exec(said)?.[1];
    if (n || /^(?:all|both|all of them|every one)\W*$/i.test(said)) return doIt(db, ctx, open, n ? Number(n) : "all");
    return null;
  }
  const words = open.kind === "follow-up" && /^(?:change it to|make it say|say|send this)\s*[:,]?\s+([\s\S]{5,})$/i.exec(said);
  if (words) {
    const people = open.payload.to.map((id) => db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(id)).filter(Boolean);
    return people.length ? offerFollowUp(db, ctx, people, blankSensitive(words[1].trim().replace(/^["“]|["”]$/g, "")).text.slice(0, 1000)) : null;
  }
  return YES.test(said) ? doIt(db, ctx, open) : null;
}

/**
 * Carry out one request. Returns what to say, or null when it isn't one.
 * When the wording is new to our rules the AI may sort it, but it only picks from a fixed list and
 * only with the owner's own words, and anything it would change waits for a yes.
 */
export async function ownerRequest(from, text, deps, { edited = false, work = null } = {}) {
  const { db } = from, ctx = context(from, deps);
  const cmd = understand(text, { today: ctx.today });
  // The first version was already carried out, so acting on the second would leave both in place.
  if (edited && cmd && ACTS_AT_ONCE.has(cmd.kind)) return "I don't act on a message you changed afterwards, because I already did what it said before. Send \"undo\" if that was wrong, then send it again as a new message.";
  if (cmd) { const done = await run(db, ctx, cmd, text); if (done) return done; }
  const made = work && await work(from, text, deps);
  if (made) return made;
  if (String(text).trim().split(/\s+/).length < 2) return null;
  const line = await ctx.write({ system: TASK_PROMPTS.opsOwnerRequest(), text: blankSensitive(text).text, check: (out) => out.length < 400 });
  const sorted = line && readSorted(line, text);
  const meant = sorted && understand(sorted.text, { today: ctx.today });
  if (!meant) return null;
  return sorted.changes ? yesNo(db, ctx, "run", { text: sorted.text }, `Do you mean: ${sorted.text}?`) : run(db, ctx, meant, sorted.text);
}
