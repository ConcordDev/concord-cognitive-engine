// What a business owner can do from their own chat with waiting customers: answer one, close
// one, or save an answer so the agent knows it from then on. Everything else they can ask for
// is in ops-owner-assistant.js.
import { deliver } from "./ops-outbox.js";
import { isHere, isVisitor, saveMessage } from "./ops-client-records.js";
import { blankSensitive, withoutContact } from "./ops-safe-text.js";
import { ownerMessage } from "./ops-agent-wording.js";
import { nameOf, waitingQuestions } from "./ops-escalations.js";
import { ownerBooking } from "./ops-booking-talk.js";
import { ownerPapers } from "./ops-papers-talk.js";
import { ownerWork } from "./ops-owner-work.js";
import { bookingSetup } from "./ops-booking-setup.js";
import { asksSomething, ownerAnswered, ownerRequest, ownerTapped } from "./ops-owner-assistant.js";

const HELP = `Just text me. For example:

Customers
"who's waiting on me?"
"3: your answer" to answer number 3, or reply to the alert
"save 3" to teach me that answer, "close 3" to close it
"which leads haven't booked?"
"what did people ask this week?"

Your shop
"SUV is $210 now"
"closed Monday for the holiday", "closing at 3 today"
"tell customers we take Venmo"
"undo" to put the last change back

Bookings
"service: Full detail, 2 hours, $180", then "take bookings"
"bookings" to see them, "yes B12" or "no B12"
"move B12 to Friday at 3", "cancel B12", "on my way to B12"
"booking settings", "waiting list"

Work I can do for you
"write an Instagram post about our Friday special"
"what should I charge: 3 hours at $65, parts $140 plus 20%"
Then "shorter", "friendlier" or "in Spanish"

Getting paid
"quote Ana: full detail $180, clay bar $60"
"B12 done", and I show you the bill before it goes out
"bills", "quotes", "paid I4", "Ana paid"
"people pay by cash or Venmo @shine"
"our review link is https://..."
"start follow up, but ask me first"
"payment settings"

You
"what's on today?"
"remind me to order towels Friday at 9"
"write a reply to this review: ..."
"morning brief", "brief at 6:30"

Anything else, and I answer it the way I'd answer a customer.`;

const byRef = (db, businessId, ref) => db.prepare("SELECT * FROM ops_escalations WHERE business_id = ? AND ref = ? AND customer_id IS NOT NULL").get(businessId, Number(ref));
const byAlert = (db, businessId, messageId) => db.prepare("SELECT * FROM ops_escalations WHERE business_id = ? AND instr(alert_message_id, ?) > 0 ORDER BY rowid LIMIT 2").all(businessId, `,${messageId},`);
const nobody = (ref) => `There's no customer under number ${ref}. Send "waiting" to see who is.`;

async function sendToCustomer(db, row, business, { text, file }, deps) {
  const customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(row.customer_id);
  if (!customer) return nobody(row.ref);
  const other = [customer.phone, customer.email].filter(Boolean).join(" or ");
  const visitor = isVisitor(customer.identity);
  if (visitor && file) return `The website chat can't show files yet. Answer in words${other ? `, or reach them at ${other}` : ""}.`;
  const { text: words, removed } = blankSensitive(text);
  const send = (payload) => deliver(db, { business_id: row.business_id, customer_id: customer.customer_id, to: customer.identity, payload }, deps);
  const results = [];
  if (words) results.push(await send({ text: ownerMessage(customer.language, business.config?.branded_name || business.name, words).slice(0, 4000) }));
  if (file) results.push(await send({ copy: file }));
  const name = nameOf(customer);
  if (results.some((r) => r.state === "failed")) {
    return `I couldn't reach ${name}. They may have blocked this chat.${other ? ` You can try ${other}.` : ""}`;
  }
  saveMessage(db, customer, "owner", words || "(sent a file)", { kind: file ? "file" : "text" }, deps);
  db.prepare("UPDATE ops_escalations SET status = 'answered', answer = ?, closed_at = ? WHERE id = ?")
    .run(words.slice(0, 2000) || null, Math.floor((deps.now ? deps.now() : Date.now()) / 1000), row.id);
  const late = results.some((r) => r.state === "waiting");
  return [
    late ? `${name} can't be reached this minute. I'll keep trying for a day.`
      : !visitor || isHere(customer.customer_id, deps) ? `Sent to ${name}.${visitor ? " They have the chat open." : ""}`
        : `Saved for ${name}. They'll see it when they come back to your website. ${other ? `To reach them now, use ${other}.` : "They left no phone number or email."}`,
    removed.length ? "I blanked out a private number in it." : "",
    words ? `To teach me this answer, send "save ${row.ref}".` : "",
  ].filter(Boolean).join(" ");
}

function save(db, row, addKnowledge) {
  if (!row.answer) return `Answer number ${row.ref} first, then send "save ${row.ref}".`;
  const asked = row.kind === "media" ? "" : withoutContact(row.question).replace(/\s+/g, " ").slice(0, 500);
  const done = addKnowledge([asked && `Question: ${asked}`, `Answer: ${row.answer}`].filter(Boolean).join("\n"));
  return done.then((r) => (r?.ok ? "Saved. I'll use that answer from now on." : "I couldn't save that. Please try again later."));
}

/** Waiting customers with this first name, for "tell Ana Saturday works". */
function waitingNamed(db, businessId, name) {
  const first = (s) => String(s || "").trim().toLowerCase().split(/\s+/)[0];
  return waitingQuestions(db, businessId, 50).filter((r) => first(db.prepare("SELECT name FROM ops_customers WHERE customer_id = ?").get(r.customer_id)?.name) === first(name));
}

/**
 * Handle one message from the owner. Returns what to say back, as text or as { text, buttons },
 * or null when it is an ordinary message that the agent should answer the way it would answer a
 * customer.
 * @param {{ business: object, identity: string, text: string, replyTo?: any, file?: object, tap?: string, edited?: boolean,
 *   addKnowledge: (text: string) => Promise<object>, write?: (job: object) => Promise<string | null>, help?: (job: object) => Promise<object> }} message
 */
export async function ownerMessageReply(db, { business, identity, text, replyTo = null, file = null, tap = null, edited = false, addKnowledge, write, help }, deps) {
  const id = business.business_id;
  const said = String(text || "").trim();
  const from = { db, business, identity, addKnowledge, write, help };
  if (!file) {
    const heard = { text: said, tap, replyTo, asking: asksSomething(from, deps), toCustomer: !!replyTo && byAlert(db, id, replyTo).length > 0 };
    const settled = ownerPapers(db, business, heard, deps) || ownerBooking(db, business, heard, deps);
    if (settled) return settled;
  }
  if (tap) return ownerTapped(from, tap, deps);
  if (replyTo && (said || file)) {
    const rows = byAlert(db, id, replyTo);
    if (rows.length > 1) return `That message is about more than one customer. Start with the number, like "${rows[0].ref}: your answer".`;
    if (rows.length) return sendToCustomer(db, rows[0], business, { text: said, file }, deps);
  }
  if (/^\/?(?:help|commands|what can (?:you|u) do)\W*$/i.test(said)) return HELP;
  const settled = file ? null : await ownerAnswered(from, said, deps);
  if (settled) return settled;
  const setup = said && !file ? bookingSetup(db, business, said, deps) : null;
  if (setup) return setup;
  const order = /^\/?(close|done|save)\s+(?:number\s+)?#?(\d{1,6})\W*$/i.exec(said);
  if (order) {
    const row = byRef(db, id, order[2]);
    if (!row) return nobody(order[2]);
    if (order[1].toLowerCase() === "save") return save(db, row, addKnowledge);
    if (row.status !== "open") return `Number ${row.ref} is already closed.`;
    db.prepare("UPDATE ops_escalations SET status = 'closed', closed_at = ? WHERE id = ?").run(Math.floor((deps.now ? deps.now() : Date.now()) / 1000), row.id);
    return `Closed number ${row.ref}. Nothing was sent to them.`;
  }
  const answer = /^(?:(?:answer|reply|tell)\s+)?#?(\d{1,6})\s*(?::|[-–—]\s|[.)]\s)\s*([\s\S]+)$/i.exec(said) || /^#(\d{1,6})\s+([\s\S]+)$/.exec(said);
  if (answer) {
    const row = byRef(db, id, answer[1]);
    return row ? sendToCustomer(db, row, business, { text: answer[2].trim(), file }, deps) : nobody(answer[1]);
  }
  const named = /^(?:tell|answer|reply to|let)\s+(\p{L}[\p{L}'’-]*)(?:\s+know)?\s*[,:]?\s+(?:that\s+)?([\s\S]{2,})$/iu.exec(said);
  // Customers pick their own names, so "everyone" and the like never mean one of them.
  const people = named && !/^(?:people|customers|clients|folks|every(?:one|body)|any(?:one|body)|callers|them|they|him|her|me|us|that|this|to)$/i.test(named[1]) ? waitingNamed(db, id, named[1]) : [];
  if (people.length === 1) return sendToCustomer(db, people[0], business, { text: named[2].trim(), file }, deps);
  if (people.length > 1) return `More than one question is waiting under that name. Use the number, like "${people[0].ref}: ${named[2].trim().slice(0, 60)}". Send "waiting" to see them.`;
  if (file) return "Which customer is that for? Reply to their alert with the file, or put their number first in the caption.";
  const asked = said ? await ownerRequest(from, said, deps, { edited, work: ownerWork }) : null;
  if (asked) return asked;
  // A statement while someone waits is probably an answer. Ask, rather than send it to the wrong person.
  const question = /\?\s*$/.test(said) || /^(?:who|what|when|where|why|how|do|does|did|can|could|is|are|will|would|should|have|has)\b/i.test(said);
  const [next] = question ? [] : waitingQuestions(db, id, 1);
  if (next) return `Is that for a customer? Start with their number, like "${next.ref}: ${said.slice(0, 80)}". Send "waiting" to see who is waiting.`;
  return null;
}
