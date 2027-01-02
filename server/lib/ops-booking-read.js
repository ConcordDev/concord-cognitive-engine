// Reads what someone says about a booking: which service, what day, what time, yes or no.
// Plain rules, no AI. Whatever is read is said back in full before it counts.
import { readDays } from "./ops-days.js";
import { kindOf } from "./ops-safe-text.js";

export const YES = /^\W*(?:y|yes|yep|yeah|yup|ya|ok|okay|sure|correct|right|confirm(?:ed)?|perfect|great|sounds good|looks good|that works|works for me|do it|book it|go ahead|please do|yes please|yes,? (?:book|cancel|move|do) (?:it|that)|yes,? that(?:['’]s)? (?:works|right|fine|good))\W*$|^\s*(?:👍|✅|👌)/iu;
export const NO = /^\W*(?:n|no|nope|nah|never ?mind|forget it|stop|not now|no thanks?|no thank you|don['’]?t|leave it|changed my mind|neither|none(?: of (?:them|those))?)\W*$/i;
const LATER = /\b(?:let me (?:think|check)|i['’]?ll (?:think|check|get back)|maybe later|not sure yet)\b/i;

const ASK_FIRST = /\b(?:do i (?:need|have) to (?:book|make|schedule)|do i need an? (?:appointment|booking)|(?:is|are) (?:an? )?(?:appointments?|bookings?) (?:needed|required|necessary)|(?:cancell?ation|no[- ]show|booking) (?:policy|policies|fee|fees))\b/i;
const MOVE = /\b(?:reschedul\w*|(?:move|change|switch|push|shift|bump)\b.{0,40}\b(?:appointment|booking|time|day|date|slot|it|mine|to)|(?:different|another|other|new) (?:time|day|date)|can(?:['’]?t|not) make (?:it|my|the|that))\b/i;
const CANCEL = /\b(?:cancel|call off|don['’]?t need (?:my|the|that) (?:appointment|booking))\b/i;
const WHEN = /\bwhen(?:['’]?s| is| do i have| am i)? (?:(?:my|our) (?:appointment|booking|slot|next one)|booked|coming in)\b|\bwhat time (?:is|was) (?:my|our) (?:appointment|booking)\b|\b(?:do i have|am i) (?:an? )?(?:appointment|booking|booked)\b/i;
const BOOK = /\b(?:book|booking|reserve|reservation|appointment|schedule|slot|pencil me|sign me up|fit (?:me|us|it|her|him) in|squeeze (?:me|us) in|get (?:me|us|it|her|him) in|(?:next|any|earliest|first) (?:available|opening|openings|availability|time|times|free)|(?:do you have|got|have you got) (?:anything|any time|time|room|space|availability|an opening)|(?:are you|you) (?:free|available)|availab\w+|come (?:in|by|over)|drop (?:it |her |him |them )?off|bring (?:it|her|him|them|my \w+) (?:in|by|over))\b|\bi['’]?ll take (?:it|one|the)\b|\blet['’]?s do (?:it|the|\w+day)\b/i;

/**
 * What they want done: "book", "move", "cancel", "when", or null when it isn't about a booking.
 * Complaints, emergencies and "call me" are for a person, whatever else they mention.
 */
export function bookingWish(text) {
  const s = String(text ?? "");
  if (["emergency", "complaint", "callback"].includes(kindOf(s)) && !MOVE.test(s) && !/\bcancel (?:my|the|our|it)\b/i.test(s)) return null;
  if (/\b(?:emergency|refund|complain\w*|lawyer|damaged?)\b/i.test(s) || ASK_FIRST.test(s)) return null;
  if (WHEN.test(s)) return "when";
  if (CANCEL.test(s)) return "cancel";
  if (MOVE.test(s)) return "move";
  return BOOK.test(s) ? "book" : null;
}
/** What they want with the waiting list: "join", "leave", "where", or null when it isn't about that. */
export function waitWish(text) {
  const s = String(text ?? ""), list = /\bwait(?:ing)?[ -]?list(?:ed)?\b/i.test(s);
  if (list && /\b(?:off|leave|remove|cancel|stop|delete)\b/i.test(s)) return "leave";
  if (list && /\b(?:am i|are we|where am i|what (?:number|place)|how long)\b/i.test(s)) return "where";
  if (list && !/\b(?:don['’]?t|do not|no) (?:want|need|put|add)\b/i.test(s)) return "join";
  return !list && /\b(?:let|tell|text|message|notify|ping) me (?:know )?(?:if|when) (?:a(?:ny|n)? ?(?:thing|spot|slot|time|place|opening)?|something|someone|somebody|one|it|that|there['’]?s) ?.{0,30}\b(?:opens?|frees?|cancels?|cancell?ation|available)\b/i.test(s) ? "join" : null;
}
export const notNow = (text) => NO.test(text) || LATER.test(text);

const wordsOf = (s) => String(s).toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
const same = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.replace(/(?:ing|s)$/, "") === b.replace(/(?:ing|s)$/, "")));

/** The services a message names. More than one when it fits several equally well. */
export function namedServices(text, services) {
  const said = wordsOf(text);
  const scored = services.map((s) => { const own = wordsOf(s.name), hit = own.filter((w) => said.some((x) => same(w, x))).length; return { s, hit, whole: own.length > 0 && hit === own.length }; }).filter((x) => x.hit);
  const whole = scored.filter((x) => x.whole), pool = whole.length ? whole : scored, best = Math.max(0, ...pool.map((x) => x.hit));
  return pool.filter((x) => x.hit === best).map((x) => x.s);
}

const PARTS = [[/\b(?:first thing|early|morning)\b/i, [0, 720]], [/\b(?:late )?afternoon\b|\bafter lunch\b/i, [720, 1020]], [/\b(?:evening|tonight|night|after work)\b/i, [1020, 1440]]];
const CLOCK = /(?:\b(at|by|around|about|for|@)\s*|^\s*|[\s,(])(\d{1,2})(?::([0-5]\d))?\s*(?:([ap])\.?\s?m\b\.?|(o['’]?clock)\b)?(?![\d/:%$]|\s*(?:hours?|hrs?|minutes?|mins?|people|cars?|dogs?|of|st|nd|rd|th)\b)/gi;

/**
 * The time of day in a message, as the minutes it could mean, likeliest first, or a part of the day.
 * @returns {{ minutes: number[] } | { part: [number, number] } | null}
 */
export function readClock(text) {
  const s = String(text);
  if (/\bnoon\b|\bmidday\b/i.test(s)) return { minutes: [720] };
  const bare = /^\W*\d{1,2}(?::\d{2})?\W*(?:works|is good|is fine|please)?\W*$/i.test(s);
  for (const m of s.matchAll(CLOCK)) {
    const [, lead, h, min, half, oclock] = m, hour = Number(h), rest = Number(min || 0);
    if (hour > 23 || (half && (hour < 1 || hour > 12)) || !(lead || min || half || oclock || bare)) continue;
    if (/^for$/i.test(lead || "") && !min && !half && !oclock) continue;
    if (half) return { minutes: [(hour % 12 + (half.toLowerCase() === "p" ? 12 : 0)) * 60 + rest] };
    if (hour === 0 || hour > 12) return { minutes: [hour * 60 + rest] };
    const am = (hour % 12) * 60 + rest, pm = am + 720;
    return { minutes: hour >= 7 && hour < 12 ? [am, pm] : [pm, am] };
  }
  const part = PARTS.find(([re]) => re.test(s));
  return part ? { part: part[1] } : null;
}

/** Everything a message says about when: the days it names, and the time with the day's own numbers left out. */
export function readWhenFor(text, today) {
  const s = String(text), named = readDays(s, today);
  const rest = named ? `${s.slice(0, named.start)} , ${s.slice(named.end)}` : s;
  const soon = /\b(?:asap|as soon as possible|soonest|earliest|first available|next available|any ?time|whenever)\b/i.test(s);
  return { days: named?.days || null, clock: readClock(rest) || (named?.evening ? { part: [1020, 1440] } : null), soon };
}
