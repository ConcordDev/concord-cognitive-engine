// server/lib/handoff/rules.js
//
// House rules: what a person never wants on their calendar, in their own
// words. "Nothing on Sundays." "Nothing before 9 AM on weekdays."
//
// Only days and hours can be checked for certain, so only those are kept. A
// rule about anything else is turned down with the reason, never saved and
// quietly ignored. An agent can't book over a rule (domains/calendar.js). The
// person is told which rule they are about to break, and it stays their call.

import crypto from "node:crypto";
import { eventDay, wallAt } from "./read.js";

const NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MAX = 20;
export const EXAMPLES = ["Nothing on Sundays", "Nothing before 9 AM", "Nothing after 6 PM on weekdays"];

const store = () => { const s = globalThis._concordSTATE; if (!s) return null; if (!(s.houseRules instanceof Map)) s.houseRules = new Map(); return s.houseRules; };
export const rulesOf = (userId) => store()?.get(userId) || [];

const hourOf = (n, minutes, half) => { const h = Number(n), m = Number(minutes || 0); if (h > 23 || m > 59 || (half && (h < 1 || h > 12))) return null; return ((half ? h % 12 : h) + (half === "pm" ? 12 : 0)) * 60 + m; };

/** A rule read out of plain words, or null when it isn't about days or hours or doesn't say no to something. */
export function readRule(text) {
  const t = String(text || "").toLowerCase().replace(/[’']/g, "'").replace(/\bnoon\b/g, "12 pm").replace(/\ba\.?m\b\.?/g, "am").replace(/\bp\.?m\b\.?/g, "pm");
  if (!/\b(no|not|never|nothing|none|don't|dont|avoid|without|keep .* (free|clear|open))\b/.test(t)) return null;
  const days = new Set(NAMES.flatMap((n, i) => (new RegExp(`\\b(${n}|${n.slice(0, 3)})s?\\b`).test(t) ? [i] : [])));
  if (/\bweekends?\b/.test(t)) [0, 6].forEach((d) => days.add(d));
  if (/\bweekdays?\b/.test(t)) [1, 2, 3, 4, 5].forEach((d) => days.add(d));
  const at = (word) => { const m = new RegExp(`\\b(?:${word})\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\b`).exec(t); return m ? { found: true, at: hourOf(m[1], m[2], m[3]) } : { found: false, at: null }; };
  const before = at("before|earlier than"), after = at("after|past|later than");
  if ((before.found && before.at === null) || (after.found && after.at === null) || (!days.size && !before.found && !after.found)) return null;
  // "Except" and "unless" change what a rule means, and this can't read how.
  if (/\b(except|unless|but|other than)\b/.test(t)) return null;
  return { days: [...days].sort(), before: before.at, after: after.at };
}

/** The first of a person's rules this booking would break, in their words, or null. */
export function brokenRule(userId, { start, end, allDay, tz }) {
  const rules = rulesOf(userId);
  if (!rules.length || Number.isNaN(Date.parse(start))) return null;
  const from = allDay ? `${eventDay({ start, allDay })}T00:00` : wallAt(start, tz), last = allDay || Number.isNaN(Date.parse(end)) ? from : wallAt(end, tz);
  const minutes = (wall) => Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16)), weekday = new Date(`${from.slice(0, 10)}T00:00:00Z`).getUTCDay();
  // Past midnight counts as late, not as early the next day.
  const ends = last.slice(0, 10) > from.slice(0, 10) ? 24 * 60 : minutes(last);
  return rules.find((r) => {
    if (r.days.length && !r.days.includes(weekday)) return false;
    if (r.before === null && r.after === null) return true;
    return !allDay && ((r.before !== null && minutes(from) < r.before) || (r.after !== null && ends > r.after));
  })?.text || null;
}

const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* saved with the next change */ } };

export function addRule(userId, text) {
  const all = store(), words = String(text || "").trim().replace(/\s+/g, " ").slice(0, 160), rule = readRule(words);
  if (!all) return { ok: false, error: "state_unavailable", message: "Your rules aren't loaded yet. Try again in a moment." };
  if (!rule) return { ok: false, error: "cannot_check", message: `Only rules about days and hours can be kept for you, such as "${EXAMPLES[0]}" or "${EXAMPLES[1]}".` };
  const mine = rulesOf(userId), same = mine.find((r) => r.text.toLowerCase() === words.toLowerCase());
  if (same) return { ok: true, result: { rules: mine } };
  if (mine.length >= MAX) return { ok: false, error: "too_many", message: `That's ${MAX} rules already. Take one off first.` };
  all.set(userId, [...mine, { id: `hr_${crypto.randomUUID()}`, text: words, ...rule }]);
  save();
  return { ok: true, result: { rules: rulesOf(userId) } };
}
export function removeRule(userId, id) {
  if (!rulesOf(userId).some((r) => r.id === id)) return { ok: false, error: "not_found", message: "That rule is already gone." };
  store().set(userId, rulesOf(userId).filter((r) => r.id !== id));
  save();
  return { ok: true, result: { rules: rulesOf(userId) } };
}
