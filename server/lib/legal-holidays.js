/**
 * US federal legal holidays (FRCP 6(a)(6)(A)) for a range of years, including
 * the observed day when a fixed-date holiday falls on a weekend (Saturday →
 * Friday, Sunday → Monday). A deadline count can cross a year, so callers ask
 * for every year the count touches, not just the start date's year.
 */
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

function nthWeekday(year, month, dow, n) {
  const d = new Date(Date.UTC(year, month, 1));
  let count = 0;
  while (d.getUTCMonth() === month) {
    if (d.getUTCDay() === dow && ++count === n) return d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return null;
}
function lastWeekday(year, month, dow) {
  const d = new Date(Date.UTC(year, month + 1, 0));
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Fixed-date holiday plus its observed weekday. */
function fixed(year, month, day) {
  const out = [iso(year, month, day)];
  const dow = new Date(Date.UTC(year, month, day)).getUTCDay();
  if (dow === 6) out.push(iso(year, month, day - 1));
  if (dow === 0) out.push(iso(year, month, day + 1));
  return out;
}

export function federalHolidays(years) {
  const set = new Set();
  for (const y of years) {
    for (const [m, d] of [[0, 1], [5, 19], [6, 4], [10, 11], [11, 25]]) fixed(y, m, d).forEach((x) => set.add(x));
    [nthWeekday(y, 0, 1, 3), nthWeekday(y, 1, 1, 3), lastWeekday(y, 4, 1), nthWeekday(y, 8, 1, 1), nthWeekday(y, 9, 1, 2), nthWeekday(y, 10, 4, 4)]
      .forEach((x) => x && set.add(x));
  }
  return set;
}

/** Years from one before the start through two after the end of the count. */
export function yearsAround(startIso, endIso) {
  const a = Number(startIso.slice(0, 4)), b = Number(endIso.slice(0, 4));
  const out = [];
  for (let y = a - 1; y <= b + 1; y++) out.push(y);
  return out;
}

/**
 * Roll a date forward past weekends and legal holidays.
 * @param {string} isoDate YYYY-MM-DD
 * @returns {{date:string, skipped:{date:string, why:string}[]}}
 */
export function rollForward(isoDate) {
  const holidays = federalHolidays(yearsAround(isoDate, isoDate));
  const d = new Date(`${isoDate}T00:00:00Z`);
  const skipped = [];
  for (;;) {
    const day = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    const why = dow === 6 ? "Saturday" : dow === 0 ? "Sunday" : holidays.has(day) ? "legal holiday" : null;
    if (!why) return { date: day, skipped };
    skipped.push({ date: day, why });
    d.setUTCDate(d.getUTCDate() + 1);
  }
}
