// What a business owner can do from their own chat: answer a waiting customer, see who is
// waiting, close one, or save an answer so the agent knows it from then on.
import { deliver } from "./ops-outbox.js";
import { isHere, isVisitor, saveMessage } from "./ops-client-records.js";
import { blankSensitive, withoutContact } from "./ops-safe-text.js";
import { ownerMessage } from "./ops-agent-wording.js";
import { nameOf, waitingList, waitingQuestions } from "./ops-escalations.js";

const HELP = `You can send me:
"waiting" to see who is waiting on you
"3: your answer" to answer number 3, or reply to the alert
"save 3" to teach me the answer you gave to number 3
"close 3" to close number 3 without answering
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

/**
 * Handle one message from the owner. Returns what to say back, or null when it is an
 * ordinary message that the agent should answer the way it would answer a customer.
 * @param {{ business: object, text: string, replyTo?: any, file?: object, addKnowledge: (text: string) => Promise<object> }} message
 */
export async function ownerMessageReply(db, { business, text, replyTo = null, file = null, addKnowledge }, deps) {
  const id = business.business_id;
  const said = String(text || "").trim();
  if (replyTo && (said || file)) {
    const rows = byAlert(db, id, replyTo);
    if (rows.length > 1) return `That message is about more than one customer. Start with the number, like "${rows[0].ref}: your answer".`;
    if (rows.length) return sendToCustomer(db, rows[0], business, { text: said, file }, deps);
  }
  if (/^\/?(?:help|commands)\W*$/i.test(said)) return HELP;
  if (/^\/?(?:waiting|who(?:'s| is) waiting|inbox|list)\W*$/i.test(said)) return waitingList(db, id);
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
  if (file) return "Which customer is that for? Reply to their alert with the file, or put their number first in the caption.";
  // A statement while someone waits is probably an answer. Ask, rather than send it to the wrong person.
  const question = /\?\s*$/.test(said) || /^(?:who|what|when|where|why|how|do|does|did|can|could|is|are|will|would|should|have|has)\b/i.test(said);
  const [next] = question ? [] : waitingQuestions(db, id, 1);
  if (next) return `Is that for a customer? Start with their number, like "${next.ref}: ${said.slice(0, 80)}". Send "waiting" to see who is waiting.`;
  return null;
}
