// Reads the days and times people type ("Friday at 3", "Dec 24 to Jan 1", "in 2 hours") by the
// shop's own clock. Plain rules, no AI. Whoever calls this repeats the full date back, so a
// misread day is seen before it matters. A day is written "2027-01-18" everywhere here.

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const utc = (day) => new Date(`${day}T00:00:00Z`);
export const addDays = (day, n) => new Date(utc(day).getTime() + n * 86400_000).toISOString().slice(0, 10);
export const weekdayOf = (day) => utc(day).getUTCDay();
const make = (y, m, d) => {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};

const partsIn = (tz, ms) => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
  timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));

/** The date and the minute of the day where the shop is. */
export function localNow(tz, now = Date.now()) {
  const p = partsIn(tz, now);
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

/** Seconds since 1970 for a wall-clock time at the shop. A time the clocks skip lands just after the jump. */
export function secondsAt(tz, day, minute) {
  const wall = utc(day).getTime() + minute * 60_000;
  const offset = (ms) => { const p = partsIn(tz, ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000; };
  const first = wall - offset(wall);
  const t = wall - offset(first);
  // Two offsets disagree only inside the skipped hour; the later moment is the one that exists.
  return Math.floor((offset(t) === offset(first) ? t : Math.max(t, first)) / 1000);
}

export const sayTime = (minute) => {
  const m = ((minute % 1440) + 1440) % 1440, h = Math.floor(m / 60);
  return `${h % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

/** "3 hours ago", from two moments in seconds. */
export function ago(then, now) {
  const m = Math.max(0, Math.round((now - then) / 60));
  const many = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  return m < 2 ? "just now" : m < 60 ? many(m, "minute") : m < 36 * 60 ? many(Math.round(m / 60), "hour") : many(Math.round(m / 1440), "day");
}

/** "Monday, January 18", with the year when it isn't this one. */
export function sayDay(day, today = "") {
  const d = utc(day);
  const year = today && today.slice(0, 4) !== day.slice(0, 4) ? `, ${day.slice(0, 4)}` : "";
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${year}`;
}

/** "Jan 18" */
export const sayShort = (day) => `${MONTHS[utc(day).getUTCMonth()].slice(0, 3)} ${utc(day).getUTCDate()}`;

/** "today", "tomorrow", or the date. */
export const sayNear = (day, today) => (day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : sayDay(day, today));

/** Days in a row become "Thursday, December 24 to Friday, January 1". */
export function sayDays(days, today) {
  const runs = [];
  for (const day of [...days].sort()) {
    const last = runs.at(-1);
    if (last && addDays(last[1], 1) === day) last[1] = day; else runs.push([day, day]);
  }
  const said = runs.map(([a, b]) => (a === b ? sayDay(a, today) : `${sayDay(a, today)} ${addDays(a, 1) === b ? "and" : "to"} ${sayDay(b, today)}`));
  return said.length > 1 ? `${said.slice(0, -1).join("; ")} and ${said.at(-1)}` : said[0] || "";
}

// ── Days ────────────────────────────────────────────────────────────────────

const nth = (y, m, weekday, n) => { const first = make(y, m, 1); return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + (n - 1) * 7); };
const lastMonday = (y, m) => { const end = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10); return addDays(end, -((weekdayOf(end) + 6) % 7)); };
const easter = (y) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return make(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
};
const HOLIDAYS = [
  ["New Year's Eve", "new year['’]?s eve|nye", (y) => make(y, 11, 31)],
  ["New Year's Day", "new year['’]?s(?: day)?|new years?(?: day)?", (y) => make(y, 0, 1)],
  ["Martin Luther King Jr. Day", "mlk(?: day)?|martin luther king(?: jr\\.?)?(?: day)?", (y) => nth(y, 0, 1, 3)],
  ["Presidents' Day", "president['’]?s['’]? day", (y) => nth(y, 1, 1, 3)],
  ["Good Friday", "good friday", (y) => addDays(easter(y), -2)],
  ["Easter", "easter(?: sunday)?", easter],
  ["Memorial Day", "memorial day", (y) => lastMonday(y, 4)],
  ["Juneteenth", "juneteenth", (y) => make(y, 5, 19)],
  ["the Fourth of July", "(?:the )?(?:fourth|4th) of july|independence day", (y) => make(y, 6, 4)],
  ["Labor Day", "labor day", (y) => nth(y, 8, 1, 1)],
  ["Columbus Day", "columbus day|indigenous peoples['’]? day", (y) => nth(y, 9, 1, 2)],
  ["Halloween", "halloween", (y) => make(y, 9, 31)],
  ["Veterans Day", "veteran['’]?s['’]? day", (y) => make(y, 10, 11)],
  ["the day after Thanksgiving", "(?:the )?day after thanksgiving|black friday", (y) => addDays(nth(y, 10, 4, 4), 1)],
  ["Thanksgiving", "thanksgiving(?: day)?", (y) => nth(y, 10, 4, 4)],
  ["Christmas Eve", "christmas eve|xmas eve", (y) => make(y, 11, 24)],
  ["Christmas", "christmas(?: day)?|xmas", (y) => make(y, 11, 25)],
];

const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAY = "mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?)?(?:day)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DAY_SOURCE = [
  `(?<holiday>${HOLIDAYS.map(([, re]) => re).join("|")})`,
  `(?<near>today|tonight|tomorrow|tmrw|tmr)`,
  `(?<day1>\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?<month1>${MONTH})\\.?(?:,?\\s+(?<year1>20\\d\\d))?`,
  `(?<month2>${MONTH})\\.?\\s+(?:the\\s+)?(?<day2>\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to|thru|through)\\s*(?<last2>\\d{1,2})(?:st|nd|rd|th)?(?!\\s*(?::|am\\b|pm\\b|/|\\d)))?(?:,?\\s+(?<year2>20\\d\\d))?`,
  `(?<month3>\\d{1,2})/(?<day3>\\d{1,2})(?:/(?<year3>(?:20)?\\d\\d))?`,
  `the\\s+(?<day4>\\d{1,2})(?:st|nd|rd|th)`,
  `(?:(?<which>this|next|coming|this coming)\\s+)?(?<weekday>${WEEKDAY})\\.?`,
].join("|");
const DAY = new RegExp(`(?<![\\p{L}\\d$/.])(?:${DAY_SOURCE})(?![\\p{L}\\d]|['’]s\\b)`, "giu");

/** The first time this month and day comes round, on or after `from`. */
function onward(m, d, from, year) {
  if (year) return make(Number(year) < 100 ? 2000 + Number(year) : Number(year), m, d);
  const y = Number(from.slice(0, 4));
  return [y, y + 1, y + 2, y + 3, y + 4].map((n) => make(n, m, d)).find((day) => day && day >= from) || null;
}

/** One match as a day and, for "Dec 24-26", its last day. `after` is the day before it in a list or range. */
function dayOf(g, today, after) {
  const from = after || today;
  const monthAt = (s) => MONTHS.findIndex((n) => n.toLowerCase().startsWith(s.toLowerCase().slice(0, 3)));
  if (g.holiday) {
    const [name, , when] = HOLIDAYS.find(([, re]) => new RegExp(`^(?:${re})$`, "i").test(g.holiday));
    const y = Number(from.slice(0, 4));
    return { day: [when(y), when(y + 1)].find((d) => d >= from), holiday: name };
  }
  if (g.near) return { day: /^to(?:day|night)/i.test(g.near) ? today : addDays(today, 1), evening: /tonight/i.test(g.near) };
  if (g.month1) return { day: onward(monthAt(g.month1), Number(g.day1), from, g.year1) };
  if (g.month2) {
    const day = onward(monthAt(g.month2), Number(g.day2), from, g.year2);
    return { day, last: day && g.last2 ? make(Number(day.slice(0, 4)), monthAt(g.month2), Number(g.last2)) : null };
  }
  if (g.month3) return { day: onward(Number(g.month3) - 1, Number(g.day3), from, g.year3) };
  if (g.day4) {
    const [y, m] = from.split("-").map(Number);
    return { day: [0, 1, 2].map((n) => make(y, m - 1 + n, Number(g.day4)) || make(y + 1, (m - 1 + n) % 12, Number(g.day4))).find((d) => d && d >= from) || null };
  }
  const want = WEEKDAYS.findIndex((n) => n.toLowerCase().startsWith(g.weekday.toLowerCase().slice(0, 3)));
  const ahead = (want - weekdayOf(from) + 7) % 7;
  // A bare weekday is the next one to come. "Next Friday" is the one in next week, which starts on Monday.
  if (/next/i.test(g.which || "") && !after) return { day: addDays(today, 7 - ((weekdayOf(today) + 6) % 7) + ((want + 6) % 7)) };
  return { day: addDays(from, ahead || (/this/i.test(g.which || "") ? 0 : 7)) };
}

const DATE_NEXT = `(?=(?:the\\s+)?(?:(?:${MONTH})\\.?\\s+\\d|\\d{1,2}/\\d|\\d{1,2}(?:st|nd|rd|th)\\b))`;

const COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
const count = (w) => COUNT[String(w).toLowerCase()] || Number(w) || 0;
const span = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };

/**
 * The days a message names.
 * @returns {{ days: string[], holiday: string | null, start: number, end: number, evening: boolean } | null}
 *   `start` and `end` are where the words were, so the caller can read the rest.
 */
export function readDays(text, today) {
  const typed = String(text);
  // "Friday Jan 8": the date says it all. Same length, so places in the text still match.
  const s = typed.replace(new RegExp(`\\b(?:${WEEKDAY})\\.?\\s+${DATE_NEXT}`, "gi"), (m) => " ".repeat(m.length));
  const whole = [
    [/\b(?:this |the )?weekend\b/i, () => { const sat = weekdayOf(today) === 0 ? addDays(today, -1) : addDays(today, (6 - weekdayOf(today) + 7) % 7); return span(sat, addDays(sat, 1)).filter((d) => d >= today); }],
    [/\bnext week\b/i, () => { const mon = addDays(today, 7 - ((weekdayOf(today) + 6) % 7)); return span(mon, addDays(mon, 6)); }],
    [/\b(?:(?:the )?rest of (?:the|this) week|all week|this week)\b/i, () => span(today, addDays(today, (7 - weekdayOf(today)) % 7))],
  ];
  const named = [...s.matchAll(DAY)];
  if (!named.length) {
    for (const [re, days] of whole) { const m = re.exec(s); if (m) return { days: days(), holiday: null, start: m.index, end: m.index + m[0].length, evening: false }; }
    const long = /\b(?:for )?(?:the next )?(\d{1,2}|a|an|one|two|three|four|five|six|seven|ten) (day|week)s?\b/i.exec(s);
    if (long) return { days: span(today, addDays(today, count(long[1]) * (/week/i.test(long[2]) ? 7 : 1) - 1)), holiday: null, start: long.index, end: long.index + long[0].length, evening: false };
    return null;
  }
  let days = [], holiday = null, evening = false, end = 0, last = null;
  for (const m of named) {
    const between = last === null ? "" : s.slice(end, m.index);
    // "Monday, Jan 18" is one day, said twice.
    const g = m.groups;
    if (named[0].groups.weekday && days.length === 1 && m === named[1] && !g.weekday && !g.near && /^\s*,\s*(?:the\s+)?$/i.test(between)) {
      const exact = dayOf(g, today, null);
      if (exact.day && weekdayOf(exact.day) === weekdayOf(days[0])) {
        days = exact.last ? span(exact.day, exact.last) : [exact.day];
        holiday = exact.holiday || null; last = days.at(-1); end = m.index + m[0].length;
        continue;
      }
    }
    const joins = /^\s*(?:to|thru|through|until|till|-|–|—)\s*$/i.test(between);
    if (last !== null && !joins && !/^\s*(?:,|and|&|, ?and|or)\s*$/i.test(between)) break;
    const got = dayOf(m.groups, today, last === null ? null : m.groups.near ? null : last);
    if (!got.day) return null;
    // "Dec 24 to Jan 1", said on Dec 28: they are in the middle of it.
    const sooner = joins && days.length === 1 && last > addDays(today, 300) ? dayOf(m.groups, today, today).day : null;
    if (sooner && sooner < days[0]) days = span(today, sooner);
    else if (joins) days.push(...span(addDays(last, 1), got.last || got.day)); else days.push(...(got.last ? span(got.day, got.last) : [got.day]));
    holiday ||= got.holiday || null;
    evening ||= !!got.evening;
    last = days.at(-1) || got.day;
    end = m.index + m[0].length;
  }
  let start = named[0].index;
  start = new RegExp(`\\b(?:${WEEKDAY})\\.?\\s+(?:the\\s+)?$`, "i").exec(typed.slice(0, start))?.index ?? start;
  // "Until Friday" is up to the day before; "through Friday" includes it.
  const lead = /\b(until|till|through|thru)\s+$/i.exec(s.slice(0, start));
  if (lead && days.length === 1) {
    days = span(today, /^un|^till/i.test(lead[1]) ? addDays(days[0], -1) : days[0]);
    start = lead.index;
  }
  days = [...new Set(days)].sort();
  return days.length ? { days, holiday, start, end, evening } : null;
}

/** Every weekday named in the plural, such as "Mondays": a lasting change, not a date. */
export const saysEveryWeek = (text) => /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b|\bevery (?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\bfrom now on\b/i.test(text);

// ── Times ───────────────────────────────────────────────────────────────────

const TIME_SOURCE = "(?:(?<at>at|by|around|@)\\s*)?(?<hour>\\d{1,2})(?::(?<min>\\d{2}))?\\s*(?<half>a\\.?m\\b\\.?|p\\.?m\\b\\.?|o['’]?clock)?|(?:(?:at|by|around)\\s+)?(?<word>noon|midday|midnight)|(?:in the |this |first thing (?:in the )?|early )?(?<part>morning|afternoon|evening)";
const TIME = new RegExp(`(?<![\\p{L}\\d$/.,:#-])(?:${TIME_SOURCE})(?![\\p{L}\\d/%]|[.,:]\\d)`, "giu");
const PART = { morning: 540, afternoon: 780, evening: 1080 };

/** One match as a minute of the day, or null when it is only a number. `part` is a morning, afternoon or evening said nearby. */
function minuteOf(g, part = null) {
  if (g.word) return /midnight/i.test(g.word) ? 1439 : 720;
  if (g.part) return PART[g.part.toLowerCase()];
  const half = /^[ap]/i.exec(g.half || "")?.[0].toLowerCase();
  if (!half && !g.at && !g.min && !g.half) return null;
  let h = Number(g.hour);
  const m = Number(g.min || 0);
  if (h > 23 || m > 59 || (half && (h < 1 || h > 12))) return null;
  if (half) h = (h % 12) + (half === "p" ? 12 : 0);
  // "At 3" is the afternoon and "at 9" the morning, unless they said which.
  else if (h >= 1 && h <= 11 && (part === "evening" || part === "afternoon" || (!part && h < 7))) h += 12;
  return h * 60 + m;
}

const EVERY = new RegExp(`\\b(?:every|each)\\s+(?:(?<daily>day|morning|afternoon|evening|night)|(?<weekly>week)|(?<on>${WEEKDAY}))\\b|\\b(?<plain>daily|weekly)\\b`, "giu");
const SOON = /\bin (?:about )?(?<n>\d{1,3}|an?|half an|two|three|four|five|six|ten) (?<unit>min(?:ute)?s?|hours?|hrs?|days?|weeks?)\b/giu;

/** The best match for a "when": words at the very start or end of the message, else the last ones in it. */
function pick(matches, s) {
  if (!matches.length) return null;
  const first = matches[0], last = matches.at(-1);
  const atEnd = !/[\p{L}\d]/u.test(s.slice(last.index + last[0].length).replace(TIME, " ").replace(DAY, " ").replace(/\b(?:at|by|on)\b/gi, " "));
  if (atEnd) return last;
  return !/[\p{L}\d]/u.test(s.slice(0, first.index).replace(TIME, " ").replace(/\b(?:at|by|on|this)\b/gi, " ")) ? first : last;
}

/**
 * When to do something, and the words left once that is taken out.
 * @param {string} text what came after "remind me"
 * @returns {{ at: number, repeat: "daily" | "weekly" | null, what: string } | { past: true } | null} null without a time in it
 */
export function readWhen(text, { tz, now = Date.now() }) {
  // "Monday, Jan 18 at 9": the date says it all.
  let s = ` ${String(text).trim()} `.replace(new RegExp(`\\b(?:${WEEKDAY})\\.?,?\\s+${DATE_NEXT}`, "gi"), " ");
  const { day: today, minute: minuteNow } = localNow(tz, now);
  const cut = (m) => { s = `${s.slice(0, m.index).replace(/\s+(?:on|at|by|this|,)\s*$/i, " ")} ${s.slice(m.index + m[0].length)}`; };
  const what = () => s.replace(/\s+/g, " ").trim().replace(/^(?:to|that|about|,|:)\s+/i, "").replace(/\s+(?:on|at|by|to)$/i, "").replace(/[\s,.;:]+$/, "").trim();

  const soon = pick([...s.matchAll(SOON)], s);
  if (soon) {
    cut(soon);
    const n = /half/i.test(soon.groups.n) ? 0.5 : count(soon.groups.n);
    const unit = soon.groups.unit[0].toLowerCase();
    if (unit === "m" || unit === "h") return { at: Math.floor(now / 1000) + Math.round(n * (unit === "m" ? 60 : 3600)), repeat: null, what: what() };
    const time = pick([...s.matchAll(TIME)].filter((m) => minuteOf(m.groups) !== null), s);
    if (time) cut(time);
    return { at: secondsAt(tz, addDays(today, n * (unit === "w" ? 7 : 1)), time ? minuteOf(time.groups) : 540), repeat: null, what: what() };
  }

  const every = pick([...s.matchAll(EVERY)], s);
  let repeat = null, day = null, part = null;
  if (every) {
    const g = every.groups;
    repeat = g.daily || /daily/i.test(g.plain || "") ? "daily" : "weekly";
    part = /morning|afternoon|evening/i.exec(g.daily || "")?.[0].toLowerCase() || (/night/i.test(g.daily || "") ? "evening" : null);
    if (g.on) day = dayOf({ weekday: g.on, which: "this" }, today, null).day;
    cut(every);
  }
  if (!day) {
    const named = pick([...s.matchAll(DAY)], s);
    const got = named && dayOf(named.groups, today, null);
    if (named && !got.day) return null;
    if (named) { day = got.day; if (got.evening) part = "evening"; cut(named); }
  }
  const times = [...s.matchAll(TIME)].filter((m) => m.groups.part || minuteOf(m.groups) !== null);
  const clock = pick(times.filter((m) => !m.groups.part), s);
  const loose = pick(times.filter((m) => m.groups.part), s);
  // "Monday morning at 8" has both; "call about the morning crew" alone isn't a time unless a day is named.
  if (loose && (day || clock || /^(?:in|this|first|early)/i.test(loose[0]))) { part = loose.groups.part.toLowerCase(); s = s.replace(loose[0], " "); }
  let minute = clock ? minuteOf(clock.groups, part) : part ? PART[part] : null;
  if (clock) { const again = [...s.matchAll(TIME)].find((m) => m[0] === clock[0]); if (again) cut(again); }
  if (!day && minute === null && !repeat) return null;

  if (!day) day = today;
  const given = minute !== null;
  // A day without a time: 9 in the morning, or two hours from now when that has gone.
  if (!given) minute = day === today && minuteNow >= 540 && !repeat ? Math.min(1439, minuteNow + 120) : 540;
  if (day === today && minute <= minuteNow) {
    // "At 7" said at 8 in the morning means this evening.
    if (given && !repeat && clock && !/^[ap]/i.test(clock.groups.half || "") && !clock.groups.word && !part && minute + 720 > minuteNow && minute <= 480) minute += 720;
    else if (repeat) day = addDays(today, repeat === "daily" ? 1 : 7);
    else if (/\btoday\b|\btonight\b/i.test(text)) return { past: true };
    else day = addDays(today, 1);
  }
  return { at: secondsAt(tz, day, minute), repeat, what: what() };
}

/** Just a time of day, such as "6:30" or "7am", for a setting. */
export function readMinute(text) {
  for (const m of ` at ${String(text).trim().replace(/^(?:at|to|@)\s*/i, "")}`.matchAll(TIME)) {
    const half = /^[ap]/i.test(m.groups.half || "");
    const minute = minuteOf(m.groups, half ? null : "morning");
    if (minute !== null) return minute;
  }
  return null;
}
