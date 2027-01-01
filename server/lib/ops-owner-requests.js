// Turns an owner's text into one request the assistant can carry out, by plain rules. Anything
// these rules don't know comes back as null and is never guessed at here. Nothing in this file
// reads or writes records, and only a paired owner's messages are ever passed to it.
import { readDays, readMinute, saysEveryWeek } from "./ops-days.js";
import { readPriceChange } from "./ops-price-change.js";
import { readDay } from "./ops-shop-clock.js";

// In a repeated group, no choice may be made of others in it ("set my" next to "set" and "my"):
// each way to split the words is tried in turn, and a long odd text would hold up the server.
const LEAD_IN = /^(?:(?:hey|hi|ok|okay|yo|so|please|pls|also|btw|actually|alright|good morning|morning|can you|can u|could you|will you|i need you to|i want you to|go ahead and)[,!.\s]+)+/i;
const LAST = /(?:[,\s]+(?:please|pls|thanks|thank you|thx))+[.!\s]*$/i;
const PEOPLE = "(?:people|customers|clients|folks|everyone|everybody|them|they|callers|anyone|anybody)";

// ── Closed, open, hours ─────────────────────────────────────────────────────

const WE = /^(?:(?:heads up|fyi|note|so|that|we['’]?re|we are|we will be|we['’]?ll be|we gotta|we have to|we(?= (?:clos|open|shut))|i['’]?m|i am|i will be|i['’]?ll be|i gotta|the shop(?: is| will be|['’]s)?|shop(?: is|['’]s)?|store is|mark (?:us|me)(?: as| down as)?|set us(?: as| to)?|put us(?: as| down as)?|going to be|gonna be|be|staying|just)[,:\s]+)+/i;
const HOLIDAY = /\s*\bfor (?:the |this )?(?:holidays?(?: weekend)?)\b/i;
const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*([ap])?(?:\\.?m\\.?)?|noon|midday|midnight";

/** "3" is three in the afternoon for closing; for opening, only 1 to 5 are. */
function clockAt(words, closing) {
  const m = new RegExp(`^(?:${CLOCK})$`, "i").exec(words.trim());
  if (!m) return null;
  if (!m[1]) return /midnight/i.test(words) ? 1440 : 720;
  let h = Number(m[1]);
  const half = m[3]?.toLowerCase(), min = Number(m[2] || 0);
  if (h > 23 || min > 59 || (half && (h < 1 || h > 12))) return null;
  if (half) h = (h % 12) + (half === "p" ? 12 : 0); else if (h >= 1 && h < (closing ? 12 : 6)) h += 12;
  return h * 60 + min || (closing ? 1440 : 0);
}

function readHoursChange(text, today) {
  const full = /^(?:(?:our|my|the|new|regular|usual|normal)\s+)*hours\s*(?:(?:are|is|will be|changed to|to)\b\s*(?:now\b\s*)?|[:=]\s*)(.+)$/i.exec(text)
    || /^(?:change|set|update|make)\s+(?:(?:our|my|the|regular|usual|normal)\s+)*hours\s+(?:to|as|:)\s*(.+)$/i.exec(text);
  if (full && !/\b(?:today|tomorrow|tonight|this)\b/i.test(full[1])) return { kind: "hours", summary: full[1].trim() };

  let s = text.replace(WE, "");
  const we = s !== text;
  if (!/\b(?:clos\w+|open\w*|shut\w*|off|out|away|vacation|holiday|hours?|working|back|done)\b/i.test(s)) return null;
  if (saysEveryWeek(s)) return /^(?:clos|open|not open|off)/i.test(s) ? { kind: "weekly" } : null;
  const holidayWords = HOLIDAY.test(s);
  const named = readDays(s, today);
  let rest = named ? `${s.slice(0, named.start)} ${s.slice(named.end)}` : s;
  rest = rest.replace(HOLIDAY, " ").replace(/\s+/g, " ").trim().replace(WE, "")
    // Why they are closed is theirs to tell; only a holiday is passed on.
    .replace(/[,\s]*\b(?:because|cuz|due to|since|as|for|so|sorry|my|got)\b.*$/i, "").replace(/\b(?:on|from|for|the shop|up shop|us)\s*$/i, "").replace(/[\s,.!]+$/, "").trim();
  const reason = named?.holiday || (holidayWords ? "the holiday" : null);
  const change = (set) => ({ kind: "days", days: named?.days || [today], set, reason });

  if (/^(?:closed|closing|close|shut(?:ting)?(?: down)?|not open(?:ing)?|not working|off|out|out of (?:office|town)|away|on vacation|on holiday|vacation|taking(?: the)?(?: day| days)? ?(?:off)?)(?: all day| all| up| down)?$/i.test(rest)) {
    // "I'm off tomorrow" may leave the staff working, so that one is checked first.
    return named || (we && /^clos/i.test(rest)) ? { ...change("closed"), ...(/^(?:clos|shut|not open)/i.test(rest) ? {} : { unsure: true }) } : null;
  }
  const end = new RegExp(`^(?:(?:clos(?:ing|ed?)|shut(?:ting)?(?: down)?|done|off)(?: early| late)?\\s*,?\\s*(?:at|after|by|around|from)?|(?:open(?: late)?|staying open(?: late)?|working(?: late)?)\\s*,?\\s*(?:until|till|til|to))\\s+(${CLOCK})$`, "i").exec(rest);
  if (end && (named || we || /early|late|\d\s*[ap]/i.test(rest))) { const at = clockAt(end[1], true); return at === null ? null : change({ until: at }); }
  const start = new RegExp(`^(?:open(?:ing)?|starting|in)(?: late| early)?\\s*,?\\s*(?:at|from|around)\\s+(${CLOCK})$`, "i").exec(rest);
  if (start && (named || we)) { const at = clockAt(start[1], false); return at === null ? null : change({ from: at }); }
  if (!named) return null;
  const between = /^(?:open(?:ing)?|(?:our |my |the )?hours(?: are| will be)?|working)?\s*(?:from |only )?(\d.*|noon.*)$/i.exec(rest);
  const range = between && readDay(between[1]);
  if (range?.length === 1 && /^[\d:\s.apmoniduthl–—-]+$/i.test(between[1])) return change({ from: range[0][0], until: range[0][1] });
  if (/^(?:open|opening|working|back|back open|back at it|not closed|(?:usual|normal|regular) hours)(?: after all| again| as usual| as normal| now| (?:our |my )?(?:usual|normal|regular) hours)*$/i.test(rest)) return change("usual");
  return null;
}

// ── Everything else ─────────────────────────────────────────────────────────

const WAITING = /^(?:who(?:['’]?s| is| are| all is)? (?:still |all )?waiting(?: (?:on|for) (?:me|us|a reply|an answer|a call)(?: back)?)?|(?:is |do i have )?(?:anyone|anybody|someone) (?:still )?waiting(?: (?:on|for) (?:me|us|a reply|an answer))?|who (?:do i|should i|haven['’]?t i|have i not) (?:still )?(?:need to |have to |gotta )?(?:get back to|got back to|gotten back to|call(?: back)?|called back|answer(?:ed)?|reply to|replied to|respond(?:ed)? to|talk to)|who (?:still )?needs (?:me|an answer|a call|a reply|to hear from me|to hear back)|what(?:['’]?s| is) (?:waiting|open|in my inbox)|(?:do i have )?any (?:new |open )?(?:messages|questions)(?: for me| waiting)?|open questions|\/?(?:waiting|inbox|list))$/i;
const PERIODS = [[/\byesterday\b/i, "yesterday"], [/\btoday\b/i, "today"], [/\bmonth\b|\b30 days\b/i, "month"]];
const period = (s) => PERIODS.find(([re]) => re.test(s))?.[1] || "week";
const ASKED = new RegExp(`^(?:what (?:did|do|are|have|were|has|is) ${PEOPLE} (?:all |mostly |been |usually )*(?:ask|asking|asked|want|wanting|wanted|say|saying)\\b.*|(?:what|which|any) questions (?:did|have|were|are|came)\\b.*|how many (?:people|customers|messages|questions|new customers|new people)\\b.*|(?:(?:this|last) week(?:['’]?s)?|weekly|today['’]?s|monthly|my|the) (?:report|recap|summary|numbers|stats)|how (?:did we do|was|were things|is business|busy were we)\\b.*)$`, "i");
const UNANSWERED = /^(?:what (?:could(?:n['’]?t| not)|can['’]?t|did(?:n['’]?t| not)|don['’]?t) you (?:answer|know|help with|have an answer for)\b.*|(?:what|which) questions (?:could(?:n['’]?t)|did(?:n['’]?t)|can['’]?t) you (?:answer|know)\b.*|unanswered(?: questions)?)$/i;
const LEADS = new RegExp(`^(?:(?:which|what|any|show me(?: the| my)?|list(?: the| my)?|who are (?:the|my)) (?:of (?:the|my) )?(?:new |open |warm )?leads?\\b.*|(?:my |new |open )*leads|who (?:still )?(?:has(?:n['’]?t| not)|have(?:n['’]?t| not)|did(?:n['’]?t| not)|never) (?:yet )?book\\w*(?: yet)?|who (?:asked|wanted).{0,40}(?:but )?(?:did(?:n['’]?t| not)|never|has(?:n['’]?t)) book\\w*|follow up with (?:my |the |our )?leads?\\b.*|(?:message|text|follow up with) ${PEOPLE} (?:who|that) (?:has|have|did)(?:n['’]?t| not) book\\w*)$`, "i");
const JOBS = /^(?:what(?:['’]?s| is)?(?: my| the)? (?:on|booked|lined up|scheduled?|calendar|(?:my |the )?day look(?:ing)? like|on (?:the|my) (?:books|schedule|calendar))(?: for me)?|(?:what |which |any |how many |do i have |show me |list |my |the )*(?:jobs?|appointments?|bookings?|schedule|calendar)(?: do i have| do we have| are there| are booked| look like| booked)*|who(?:['’]?s| is) (?:booked|coming(?: in| by)?|on the (?:schedule|books)|scheduled)(?: in)?|who do i have(?: booked| coming)?)$/i;
const REVIEW = /^(?:(?:write|draft|make|create|give me|i need|need|help me(?: write| with)?|come up with)\b.{0,40}?\b(?:reply|response|answer|comeback)\b.{0,40}?\breview\b|(?:how (?:do|should) i )?(?:reply|respond|answer)(?: to)?\b.{0,30}?\breview\b)/i;
const KNOW = new RegExp(`^(?:remember(?: this| that)?|save this|add this|learn(?: this| that)?|know that|note(?: that)?|(?:let|make sure) ${PEOPLE} know(?: that)?|tell (?:people|customers|clients|folks|everyone|everybody|anyone|callers)(?: who asks?| that asks?)?(?: that)?)\\s*[:,]?\\s+([\\s\\S]{6,})$`, "i");
const FORGET = new RegExp(`^(?:forget(?: that| about)?|stop (?:saying|telling ${PEOPLE})(?: that| about)?|don['’]?t (?:say|tell ${PEOPLE})(?: that| about)?|we (?:don['’]?t|no longer) (?:do|offer|sell|have|take))\\s*[:,]?\\s+([\\s\\S]{3,}?)(?: (?:anymore|any more|now|any longer))?$`, "i");

/**
 * What the owner wants done.
 * @param {string} text
 * @param {{ today: string }} at today's date at the shop
 * @returns {{ kind: string } & Record<string, any> | null}
 */
export function understand(text, { today }) {
  const typed = String(text || "").trim();
  const lead = typed.replace(LEAD_IN, "");
  const asked = /\?\s*$/.test(typed) && !/^(?:can|could|will) (?:you|u)\b/i.test(typed);
  const s = lead.replace(LAST, "").replace(/[\s?.!]+$/, "").trim();
  if (!s) return null;

  // A fact, review or reminder can hold any words, so these are read before the rest.
  const review = REVIEW.exec(s);
  if (review) {
    const words = s.slice(review[0].length).replace(/^[\s:,.–—-]*(?:(?:i|we) (?:just )?got[\s:,.]*)?/i, "").replace(/^["“”']+|["“”']+$/g, "").trim();
    return { kind: "review", review: words.split(/\s+/).length >= 3 ? words : "", bad: /\b(?:bad|negative|terrible|mean|nasty|unfair|[12][ -]?stars?)\b/i.test(review[0]) };
  }
  const remind = /^(?:set (?:me )?(?:a |an )?reminder(?: for me)?|remind me|don['’]?t let me forget|remember)\b[:,]?\s*((?:to |about |that )?[\s\S]*)$/i.exec(s);
  if (remind && (!/^remember/i.test(s) || /^remember to\b/i.test(s))) return { kind: "remind", words: remind[1].trim() };
  if (/^(?:undo|undo (?:that|it|the last (?:one|change))|take that back|put (?:it|that) back|revert(?: that)?|change (?:it|that) back)$/i.test(s)) return { kind: "undo" };

  if (WAITING.test(s)) return { kind: "waiting" };
  if (UNANSWERED.test(s)) return { kind: "asked", period: period(s), only: "unanswered" };
  if (LEADS.test(s)) return { kind: "leads" };
  if (ASKED.test(s)) return { kind: "asked", period: period(s) };

  const brief = /\bbrief(?:ing)?s?\b/i.test(s) || /^(?:what did i miss|catch me up|(?:give me |send me )?(?:my |the |an? )?(?:morning )?(?:update|rundown))$/i.test(s);
  if (brief && s.length < 80) {
    if (/\b(?:stop|off|no more|cancel|pause|quit|don['’]?t)\b/i.test(s)) return { kind: "brief-set", on: false };
    const at = /\b(?:at|to|for)\s+(\d[\d:]*\s*(?:[ap]\.?m\.?)?|noon)\b/i.exec(s);
    const minute = at ? readMinute(at[1]) : null;
    if (minute !== null) return { kind: "brief-set", on: true, minute };
    if (/\b(?:start|on|resume|again)\b/i.test(s)) return { kind: "brief-set", on: true };
    return { kind: "brief" };
  }

  if (/^(?:(?:what(?:['’]?s| are| is)|show(?: me)?|list|see|check|any|do i have any)\s+)?(?:my |the |all )*reminders?(?: do i have)?$/i.test(s)) return { kind: "reminders" };
  const drop = /^(?:cancel|delete|remove|stop|clear|forget) (?:my |the )?reminders?\s*#?(\d{1,6}|[\s\S]*)$/i.exec(s);
  if (drop) return { kind: "reminder-cancel", which: drop[1].replace(/^(?:to|about|for)\s+/i, "").trim() };
  const zone = /^(?:(?:my|our|the|set|change) )*time ?zone(?: is| to|:)?\s+(.{2,40})$/i.exec(s);
  if (zone) return { kind: "timezone", zone: zone[1] };

  const near = readDays(s, today);
  const around = (near ? `${s.slice(0, near.start)} ${s.slice(near.end)}` : s).replace(/\s+/g, " ").trim().replace(/^['’]s\s+/i, "").replace(/\s*(?:\b(?:for|this)|['’]s)$/i, "");
  const noDay = /^what(?:['’]?s| is) on$/i.test(around) ? around : around.replace(/\s+on$/i, "");
  if (JOBS.test(noDay) && (near ? /\S/.test(noDay) : /\b(?:jobs?|appointments?|bookings?|schedule|calendar)\b/i.test(noDay))) return { kind: "jobs", days: near?.days || [today] };

  const said = KNOW.exec(s);
  const order = said ? said[1].trim() : s;
  if (!asked) {
    const hours = readHoursChange(order.replace(/^(?:close|shut) (?:the shop|us|down|up)\b/i, "closed"), today);
    if (hours) return hours;
    const price = readPriceChange(order);
    if (price) return { kind: "price", ...price };
  }
  // "Tell customers" is plain. "Remember" may be a private note, so that one is checked first.
  if (said && !asked) return { kind: "know", fact: order, sure: /^(?:let|make sure|tell)\b/i.test(s) };
  const forget = !asked && FORGET.exec(s);
  if (forget) return { kind: "forget", about: forget[1].trim(), gone: /^we/i.test(s) ? s : null };
  const booked = /^(?:mark )?(.{1,40}?)(?: (?:is|has|as|already|just|got|finally))* booked(?: (?:in|already|with (?:me|us)|today|it|now))?$/i.exec(s);
  if (booked && !asked && !/^(?:fully|all|over|we|i|who|you|double)\b/i.test(booked[1])) return { kind: "booked", who: booked[1].trim() };
  return null;
}

const ZONES = [
  [/^(?:e[sd]?t|eastern|new york|florida|georgia|atlanta|miami|boston)\b/i, "America/New_York"],
  [/^(?:c[sd]?t|central|texas|dallas|houston|austin)\b/i, "America/Chicago"],
  [/^(?:arizona|phoenix)\b/i, "America/Phoenix"],
  [/^(?:m[sd]?t|mountain|colorado|utah)\b/i, "America/Denver"],
  [/^(?:p[sd]?t|pacific|california|seattle|portland|las vegas|vegas|san francisco|san diego)\b/i, "America/Los_Angeles"],
  [/^(?:ak[sd]?t|alaska)\b/i, "America/Anchorage"],
  [/^(?:h[sd]?t|hawaii|honolulu)\b/i, "Pacific/Honolulu"],
  [/^(?:ast|atlantic|puerto rico)\b/i, "America/Puerto_Rico"],
  [/^(?:uk|england|gmt|bst)\b/i, "Europe/London"],
];
/** "Eastern", "CST" or a city, as a time zone name. Null when it isn't one. */
export function readZone(text) {
  const s = String(text).trim().replace(LEAD_IN, "").replace(/^(?:i['’]?m |we['’]?re |it['’]?s |in |on |the )+/i, "").replace(/[\s.!]+$/, "");
  const known = ZONES.find(([re]) => re.test(s));
  if (known) return s.length <= 40 ? known[1] : null;
  const place = s.replace(/\s+(?:time(?: ?zone)?|time)$/i, "").replace(/,.*$/, "").trim().replace(/\s+/g, "_").toLowerCase();
  return place.length < 3 ? null : Intl.supportedValuesOf("timeZone").find((z) => z.toLowerCase() === place || z.toLowerCase().endsWith(`/${place}`)) || null;
}

// ── When the rules don't know the wording ───────────────────────────────────

const plain = (text) => String(text).toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/**
 * Read the AI's one-line sorting of a message (prompt-registry.js opsOwnerRequest) back into words
 * understand() knows. Names, amounts, days and facts have to be the owner's own: a line with
 * anything they didn't type is thrown away.
 * @returns {{ text: string, changes: boolean } | null} `changes` when carrying it out would change something
 */
export function readSorted(line, original) {
  const m = /^\W*(WAITING|ASKED|UNANSWERED|LEADS|JOBS|PRICE|CLOSED|EARLY|LATE|OPEN|HOURS|REMIND|REVIEW|KNOW|FORGET|BRIEF)\b[:\s]*([^\n]*)$/i.exec(String(line || "").trim());
  if (!m) return null;
  const rest = m[2].trim().replace(/^<|>$/g, "");
  const typed = new Set(plain(original));
  if (!["WAITING", "ASKED", "UNANSWERED", "LEADS", "BRIEF", "REVIEW"].includes(m[1].toUpperCase()) && (!rest || !plain(rest).every((w) => typed.has(w)))) return null;
  // "Locking up at 2 today" isn't a closed day. A number left out means it was misread.
  if (/^(?:CLOSED|OPEN|EARLY|LATE|HOURS)$/i.test(m[1]) && !(String(original).match(/\d+/g) || []).every((d) => rest.includes(d))) return null;
  // A list is only for someone asking for one. "She said Thursday is fine" is an answer to somebody.
  if (/^(?:WAITING|ASKED|UNANSWERED|LEADS|JOBS|BRIEF)$/i.test(m[1]) && !/\?|^(?:\W*\w+){0,2}?\W*\b(?:who|whos|what|whats|how|hows|any|anyone|anybody|anything|which|where|did|do|does|is|are|show|give|gimme|list|tell me|catch|run|pull|send|check|lemme|let me|see|need)\b/i.test(String(original).replace(/['’]/g, ""))) return null;
  if (/^LEADS$/i.test(m[1]) && !/\b(?:leads?|book\w*|ghost\w*|follow\w*|interest\w*|prospects?|never|didn['’]?t|haven['’]?t|hasn['’]?t|bought|signed)\b/i.test(original)) return null;
  const when = /\b(today|yesterday|month)\b/i.exec(rest)?.[1].toLowerCase() || "week";
  const span = when === "week" || when === "month" ? `this ${when}` : when;
  const [a, b] = rest.split(/\s*[|=]\s*/);
  const say = {
    WAITING: () => "waiting", LEADS: () => "leads", BRIEF: () => "brief", REVIEW: () => "write a reply to this review",
    ASKED: () => `what did people ask ${span}`, UNANSWERED: () => `what couldn't you answer ${span}`,
    JOBS: () => `jobs ${rest}`, PRICE: () => (a && b ? `new price for ${a}: ${b}` : null),
    CLOSED: () => `closed ${rest}`, EARLY: () => (a && b ? `closing at ${b} ${a}` : null), LATE: () => (a && b ? `opening at ${b} ${a}` : null), OPEN: () => `open ${rest}`, HOURS: () => `new hours: ${rest}`,
    REMIND: () => (a && b ? `remind me ${a} to ${b.replace(/^to\s+/i, "")}` : `remind me to ${rest}`),
    KNOW: () => `remember: ${rest}`, FORGET: () => `forget: ${rest}`,
  }[m[1].toUpperCase()]();
  return say && { text: say, changes: /^(?:CLOSED|OPEN|EARLY|LATE)$/i.test(m[1]) };
}
