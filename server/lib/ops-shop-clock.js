// The shop's own date and time, and whether it is open. Worked out here, never by the AI.
// Hours are typed by people, so anything this can't read for certain comes back as unknown.

import { addDays, localNow, readDays, sayDay, sayDays, sayTime } from "./ops-days.js";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY = "(sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?";
const dayIndex = (w) => DAYS.findIndex((d) => d.startsWith(w.toLowerCase().slice(0, 3)));
const TIME = "(?:(\\d{1,2})(?::(\\d{2}))?(?:\\s*([ap])(?:\\.?m)?\\b\\.?)?|(noon|midday|midnight))";
const RANGE = new RegExp(`${TIME}\\s*(?:-|–|—|to|until|till|through)\\s*${TIME}`, "i");

export function validTimezone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 60) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return /^(?:UTC|[A-Z][A-Za-z_]+\/[A-Za-z_+\-/0-9]+)$/.test(tz); } catch { return false; }
}

function minutes(h, m, half, word) {
  if (word) return /^mid(?:night)$/i.test(word) ? 0 : 720;
  let hour = Number(h);
  const min = Number(m || 0);
  if (hour > 24 || min > 59 || (half && (hour < 1 || hour > 12))) return null;
  if (half) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  return hour * 60 + min;
}

/** "9am-5pm" → [540, 1020]. The end may pass 1440 for a shop that closes after midnight. */
function readRange(text) {
  const m = RANGE.exec(text);
  if (!m) return null;
  const [, h1, m1, half1, w1, h2, m2, half2, w2] = m;
  let open = minutes(h1, m1, half1, w1), close = minutes(h2, m2, half2, w2);
  if (open === null || close === null) return null;
  // "1-5" is an afternoon. Nobody lists one to five in the morning without saying so.
  if (!half1 && !half2 && !w1 && !w2 && Number(h1) >= 1 && open < 360 && close > open && close <= 720) return [open + 720, close + 720];
  // "9-5" and "10-2pm": a missing am or pm is read the way a shop means it.
  if (!half2 && !w2 && Number(h2) <= 12 && close <= open) close += 720;
  if (!half1 && !w1 && half2 && Number(h1) <= 12 && open + 720 < close && Number(h1) < 6) open += 720;
  if (close <= open) close += 1440;
  return close - open > 1440 ? null : [open, close];
}

/** The open stretches in "9-12, 1-5", [] for closed, or null when it can't be read. */
export function readDay(text) {
  const s = String(text).trim();
  if (/\bclosed\b/i.test(s) && !RANGE.test(s)) return [];
  if (/\b(?:24 ?(?:hours|hrs|h|\/7)|open all day)\b/i.test(s)) return [[0, 1440]];
  const out = [];
  let rest = s;
  for (let m; (m = RANGE.exec(rest)); rest = rest.slice(m.index + m[0].length)) {
    const r = readRange(m[0]);
    if (!r) return null;
    out.push(...laterThan(out, [r]).slice(-1));
  }
  return out.length ? out : null;
}

/** "9-12, 1-5": a second stretch that seems to start before the first ended is in the afternoon. */
function laterThan(first, more) {
  const end = Math.max(0, ...first.map(([, c]) => c));
  return [...first, ...more.map(([o, c]) => (o < end && o + 720 >= end && o < 720 ? [o + 720, c <= o + 720 ? c + 720 : c] : [o, c]))];
}

/** Hours by day of the week (0 = Sunday), or null when they can't be read for certain. */
export function readHours(hours) {
  if (!hours || typeof hours !== "object") return null;
  const week = Array(7).fill(undefined);
  const named = Object.entries(hours).filter(([k]) => k !== "summary");
  if (named.length) {
    for (const [k, v] of named) {
      const groups = { weekdays: [1, 2, 3, 4, 5], weekday: [1, 2, 3, 4, 5], weekends: [0, 6], weekend: [0, 6], daily: [0, 1, 2, 3, 4, 5, 6], everyday: [0, 1, 2, 3, 4, 5, 6] };
      const days = groups[k.toLowerCase()] || (dayIndex(k) >= 0 ? [dayIndex(k)] : null);
      const read = readDay(v);
      if (!days || !read) return null;
      for (const d of days) week[d] = read;
    }
    return week;
  }
  const text = String(hours.summary || "").replace(/\bnoon to\b/gi, "12pm to");
  if (!text.trim()) return null;
  // One piece per set of days: "Mon-Fri 9-5, Sat 10-2, closed Sunday".
  const pieces = text.split(/[;\n,]|\s+(?:and|&)\s+(?=[^,;]*\d)|\.\s+/).map((p) => p.trim()).filter(Boolean);
  let last = null, any = false;
  for (const piece of pieces) {
    const days = new Set();
    const spans = new RegExp(`${DAY}\\s*(?:-|–|—|to|through|thru)\\s*${DAY}`, "gi");
    const bare = piece.replace(spans, (_m, a, b) => {
      for (let d = dayIndex(a), n = 0; n < 7; d = (d + 1) % 7, n++) { days.add(d); if (d === dayIndex(b)) break; }
      return " ";
    }).replace(new RegExp(`\\b${DAY}(?![a-z])`, "gi"), (_m, a) => { days.add(dayIndex(a)); return " "; })
      .replace(/\b(?:daily|every ?day|7 days(?: a week)?|all week)\b/gi, () => { for (let d = 0; d < 7; d++) days.add(d); return " "; })
      .replace(/\bweekdays?\b/gi, () => { for (let d = 1; d < 6; d++) days.add(d); return " "; })
      .replace(/\bweekends?\b/gi, () => { days.add(0); days.add(6); return " "; });
    const read = readDay(bare);
    // A second range for the same days: "Mon-Fri 9-12, 1-5". Or days whose hours come next: "Mon, Wed 9-5".
    if (!days.size) {
      if (!read) { if (/\d/.test(piece)) return null; continue; }
      if (!last) { if (pieces.length > 1) return null; for (let d = 0; d < 7; d++) days.add(d); } else { for (const d of last) week[d] = laterThan(week[d] || [], read); continue; }
    }
    if (!read) { if (/\d/.test(bare)) return null; last = null; for (const d of days) week[d] = "next"; continue; }
    if (/\b(?:except|by appointment|call|holiday|season|summer|winter|varies|usually)\b/i.test(piece)) return null;
    for (let d = 0; d < 7; d++) if (week[d] === "next") days.add(d);
    for (const d of days) week[d] = read;
    last = days; any = true;
  }
  return any && !week.includes("next") ? week : null;
}

const why = (reason) => (reason ? ` for ${reason}` : "");

/** The dated changes still to come, as sentences. Days in a row with the same hours are said together. */
function comingChanges(special, today) {
  const groups = new Map();
  for (const s of [...special.values()].filter((d) => d.day >= today).sort((a, b) => (a.day < b.day ? -1 : 1)).slice(0, 60)) {
    const key = `${s.open_min}|${s.close_min}|${s.reason || ""}`;
    groups.set(key, [...(groups.get(key) || []), s]);
  }
  return [...groups.values()].slice(0, 14).map((g) => {
    const on = sayDays(g.map((d) => d.day), today);
    return g[0].open_min === null ? `Closed ${on}${why(g[0].reason)}.` : `Open ${sayTime(g[0].open_min)} to ${sayTime(g[0].close_min)} on ${on}${why(g[0].reason)}.`;
  });
}

/**
 * The shop's date, time and open state right now, or null without a time zone.
 * `open` is true, false, or null when the hours can't be read for certain. `special` holds days
 * that differ from the usual hours: { day, open_min, close_min, reason }, with null times when closed.
 */
export function shopClock({ hours, timezone, now = Date.now(), special = [] }) {
  if (!validTimezone(timezone)) return null;
  const { day: today, minute } = localNow(timezone, now);
  const changed = new Map(special.map((s) => [s.day, s]));
  const date = sayDay(today, "0");
  const out = { date, time: sayTime(minute), day: today, open: null, line: "", changes: comingChanges(changed, today), special: changed };
  const week = readHours(hours);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  /** Open stretches `n` days from today, or undefined when they aren't known. */
  const on = (n) => {
    const s = changed.get(addDays(today, n));
    return s ? (s.open_min === null ? [] : [[s.open_min, s.close_min]]) : week?.[(weekday + n + 7) % 7];
  };
  if (!week && !on(0)) return { ...out, line: "Whether it is open right now isn't known. Give the hours instead." };
  const late = (on(-1) || []).find(([, c]) => c - 1440 > minute);
  const open = (on(0) || []).find(([o, c]) => minute >= o && minute < c);
  if (open || late) {
    const close = open ? open[1] : late[1] - 1440;
    const allDay = open && open[0] === 0 && open[1] === 1440;
    return { ...out, open: true, line: allDay ? "It is open right now, all day." : `It is open right now, until ${sayTime(close)}.` };
  }
  if (!on(0) && Object.keys(hours).some((k) => k !== "summary")) return { ...out, line: `Hours for ${date.split(",")[0]} aren't listed, so don't say whether it is open.` };
  const off = changed.get(today);
  const shut = off && off.open_min === null ? `It is closed all day today${why(off.reason)}.` : "It is closed right now.";
  for (let n = 0; n < 90; n++) {
    // Past a day whose hours can't be read, the next opening isn't known either.
    if (!week && !on(n)) break;
    const next = [...(on(n) || [])].sort((a, b) => a[0] - b[0]).find(([o]) => n > 0 || o > minute);
    if (next) {
      const day = addDays(today, n);
      const when = n === 0 ? "today" : n === 1 ? "tomorrow" : n < 7 ? `on ${sayDay(day).split(",")[0]}` : `on ${sayDay(day, today)}`;
      return { ...out, open: false, line: `${shut} It next opens ${when} at ${sayTime(next[0])}.` };
    }
  }
  return { ...out, open: false, line: shut };
}

const OPEN_NOW = /\b(?:are|r) (?:you|u|y['’]?all|they)(?: guys)?(?: still)? (?:open|closed)(?: right now| now| today| currently)?\s*\??$|\b(?:open|closed) (?:right )?now\b|\bstill open\b|^(?:open|closed) today\s*\??$/i;
/** "Are you open right now?" answered from the clock, for when the AI is off. */
export function openNowAnswer(question, clock) {
  if (!clock || clock.open === null || !OPEN_NOW.test(String(question).trim())) return null;
  return clock.line.replace(/^It is/, "We're").replace("It next opens", "We next open");
}

const ABOUT_HOURS = /\b(?:open|opening|closed?|closing|hours?|come (?:in|by|over)|stop by|drop (?:by|in|off)|there)\b/i;
/** A question about a day whose hours were changed, such as "are you open Monday?". Null when it isn't about one. */
export function changedDayAnswer(question, clock) {
  if (!clock?.special.size || !ABOUT_HOURS.test(question)) return null;
  const named = readDays(question, clock.day);
  const hit = named?.days.length <= 7 ? named.days.filter((d) => clock.special.has(d)) : [];
  if (!hit.length || hit.length !== named.days.length) return null;
  return comingChanges(new Map(hit.map((d) => [d, clock.special.get(d)])), clock.day).map((s) => `We're ${s[0].toLowerCase()}${s.slice(1)}`).join(" ");
}

/** Changes in the next two weeks, to add to an answer that gives the usual hours. */
export function hoursNote(question, clock) {
  if (!clock?.special.size || !/\b(?:open|opening|closed?|closing|hours?)\b/i.test(question)) return "";
  const soon = new Map([...clock.special].filter(([d]) => d >= clock.day && d <= addDays(clock.day, 14)));
  return comingChanges(soon, clock.day).join(" ");
}
