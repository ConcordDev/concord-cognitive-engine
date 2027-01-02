// Work a shop's owner hands to their agent by text: writing something, or working out a number.
//
// What comes back is a draft or a sum, given only to the owner. Nothing here sends, posts or
// saves anything for customers. Numbers must come from the owner, the shop's own facts or one of
// Concord's calculators (ops-agent-gateway.js checks), and each job is paid from the client's
// monthly AI budget, with a limit per day on top so one busy afternoon can't use up the month.
import crypto from "node:crypto";
import { blankSensitive, findContact } from "./ops-safe-text.js";

const FRESH = 30 * 60, MOST_WORDS = 2000;
const perDay = () => { const n = Number(process.env.OPS_OWNER_JOBS_PER_DAY); return Number.isInteger(n) && n >= 0 ? n : 30; };
const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);

const ASKING = /^(?:(?:hey|hi|ok(?:ay)?|please|pls|can you|could you|would you|will you|help me(?: to)?|i need you to|i want you to|let['’]?s)[,!]?\s+)+/i;
const WRITE = /^(?:write|draft|make|create|come up with|think of|suggest|brainstorm|put together|(?:give me|get me|i need|can i get)(?! (?:the|my|all|every|today|this|last)\b))\b(?:\W+[\w'’-]+){0,8}?\W+(?:posts?|captions?|ads?|adverts?|flyers?|e-?mails?|messages?|texts?|letters?|descriptions?|announcements?|slogans?|taglines?|signs?|listings?|scripts?|thank[- ]yous?|checklists?|plans?|ideas?|names?|bios?|hashtags|hiring|job posting)\b/i;
const FIGURE = /^(?:work out|figure out|calculate|compute|add up|what (?:should|do|would|could) i (?:charge|make|need|earn|clear)|how much (?:should|do|would|will|can) i (?:charge|make|need|earn|clear|have to)|what(?:['’]?s| is) (?:my|the) (?:margin|markup|profit|break[- ]?even|cost|total)|how many)\b/i;
const AGAIN = /^(?:(?:now |ok(?:ay)?,? |and )?(?:make (?:it|that|this)|(?:a (?:bit|little) |much )?(?:shorter|longer|simpler|friendlier|funnier|warmer|more \w+|less \w+)|try again|do it again|another(?: one)?|one more|(?:say|write) (?:it|that) (?:in|differently|again)|in (?:spanish|french|portuguese|english|german|italian|polish|chinese|vietnamese|korean|tagalog)|take out|leave out|mention|without))\b/i;

/** "write", "figure", or null when this isn't work to hand over. Sums need at least one number from the owner. */
export function readWork(text) {
  const s = String(text || "").trim().replace(ASKING, "");
  if (FIGURE.test(s)) return /\d/.test(s) ? "figure" : null;
  return WRITE.test(s) ? "write" : null;
}

/**
 * Do one piece of work, or change the last one. Null when the message isn't about that.
 * @param {{ db: any, business: object, identity: string, help?: (job: object) => Promise<{ answer?: string, stopped?: "budget" | "off" }> }} from
 */
export async function ownerWork(from, text, deps) {
  const { db, business, identity, help } = from, id = business.business_id, now = nowSec(deps), said = blankSensitive(String(text).trim()).text.slice(0, MOST_WORDS);
  if (!help) return null;
  const last = AGAIN.test(said) ? db.prepare("SELECT payload_json FROM ops_owner_asks WHERE business_id = ? AND identity = ? AND kind = 'work' AND created_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(id, identity, now - FRESH) : null;
  const before = last && JSON.parse(last.payload_json), kind = before?.kind || readWork(said);
  if (!kind) return null;
  const row = crypto.randomBytes(8).toString("hex");
  // Counted before the AI is asked, so many at once can't slip past the limit together.
  const room = db.transaction(() => {
    if (db.prepare("SELECT COUNT(*) AS n FROM ops_owner_asks WHERE business_id = ? AND kind = 'work' AND created_at > ?").get(id, now - 86400).n >= perDay()) return false;
    db.prepare("INSERT INTO ops_owner_asks (id, business_id, identity, kind, payload_json, created_at, done_at) VALUES (?, ?, ?, 'work', ?, ?, ?)").run(row, id, identity, JSON.stringify({ kind, asked: said, made: "" }), now, now);
    return true;
  }).immediate();
  if (!room) return `That's ${perDay()} jobs in a day, which is the most I can do. Ask me again tomorrow. Everything else still works.`;
  const asked = before ? `${before.asked}\n\nChange it like this: ${said}` : said;
  const known = `${asked}\n${before?.made || ""}`;
  const { answer, stopped } = await help({ kind, asked, before: before?.made || "", check: (words, facts) => mayShow(words, `${known}\n${facts}`) });
  if (!answer) {
    db.prepare("DELETE FROM ops_owner_asks WHERE id = ?").run(row); // nothing was made, so it doesn't count
    return stopped === "budget" ? "I've used up this month's allowance for writing and sums. It starts again next month, or ask whoever set me up to raise it. Everything else still works."
      : stopped ? "I can't write or work things out right now. Everything else still works."
        : kind === "figure" ? "I couldn't work that out safely from what you gave me. Send all the numbers it needs, like \"what should I charge: 3 hours at $65, parts $140 plus 20%\"." : "I couldn't come up with one I'd trust. Tell me a bit more about what it should say.";
  }
  db.prepare("UPDATE ops_owner_asks SET payload_json = ? WHERE id = ?").run(JSON.stringify({ kind, asked: asked.slice(0, MOST_WORDS), made: answer.slice(0, 3000) }), row);
  return kind === "figure" ? answer : `Here's a draft. I haven't sent or posted it:\n\n${answer}\n\nTo change it, say how, like "shorter" or "mention Saturdays".`;
}

/** A draft can't carry a phone number, email or link that nobody gave. */
function mayShow(words, known) {
  const flat = known.toLowerCase(), { phone, email } = findContact(words);
  return !(phone && !known.replace(/\D/g, "").includes(String(phone).replace(/\D/g, "").slice(-10))) && !(email && !flat.includes(email.toLowerCase()))
    && (words.match(/\b(?:https?:\/\/|www\.)[^\s)]+/gi) || []).every((u) => flat.includes(u.toLowerCase().replace(/[.,!?]+$/, "")));
}
