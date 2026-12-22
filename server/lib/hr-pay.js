/**
 * hr-pay — pure helpers for the HR lens: business days, local dates in the business time zone,
 * shift hours (breaks taken off), hourly pay with weekly overtime, salary proration.
 * No state, no I/O. Pay here is a calculation only; it never moves money.
 */

const MS_HOUR = 3600000;

/** YYYY-MM-DD of an instant in a time zone (falls back to UTC for an unknown zone). */
export function localDate(iso, timeZone = "UTC") {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function isValidTimeZone(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

export function isValidDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export { addDays };

/** The date n business days after `day` (Mon-Fri; holidays are not modelled). */
export function addBusinessDays(day, n) {
  let cur = day;
  let left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    const dow = new Date(`${cur}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return cur;
}

/** Monday of the week that holds `day`. */
export function weekStart(day) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 Sun
  return addDays(day, -((dow + 6) % 7));
}

/** Net worked hours of one shift: elapsed minus breaks, 2 decimals, never negative. Open shift = 0. */
export function shiftHours(entry) {
  if (!entry || !entry.clockIn || !entry.clockOut) return 0;
  const elapsed = (new Date(entry.clockOut) - new Date(entry.clockIn)) / MS_HOUR;
  const brk = Number(entry.breakMinutes) > 0 ? Number(entry.breakMinutes) / 60 : 0;
  const net = Math.max(0, elapsed - brk);
  return Math.round(net * 100) / 100;
}

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Hourly pay from APPROVED shifts whose local start date falls in [start, end].
 * Overtime = hours over 40 in a Monday-Sunday week at 1.5x. Unapproved shifts are
 * counted separately and never paid.
 */
export function hourlyPay({ entries, rate, start, end, timeZone = "UTC" }) {
  const inPeriod = (entries || []).filter((e) => {
    if (!e.clockOut) return false;
    const d = localDate(e.clockIn, timeZone);
    return d >= start && d <= end;
  });
  const approved = inPeriod.filter((e) => e.approved === true);
  const pending = inPeriod.filter((e) => e.approved !== true);
  const byWeek = new Map();
  for (const e of approved) {
    const wk = weekStart(localDate(e.clockIn, timeZone));
    byWeek.set(wk, (byWeek.get(wk) || 0) + shiftHours(e));
  }
  let regular = 0;
  let overtime = 0;
  for (const h of byWeek.values()) {
    regular += Math.min(40, h);
    overtime += Math.max(0, h - 40);
  }
  regular = r2(regular);
  overtime = r2(overtime);
  const gross = r2(regular * rate + overtime * rate * 1.5);
  return {
    regularHours: regular,
    overtimeHours: overtime,
    approvedHours: r2(regular + overtime),
    pendingShifts: pending.length,
    pendingHours: r2(pending.reduce((a, e) => a + shiftHours(e), 0)),
    noHours: regular + overtime === 0,
    gross,
  };
}

/** Share of a pay period an employee was employed (hire date inside the period, or end date). */
export function salaryFraction({ hireDate, endDate, start, end }) {
  const days = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1;
  const total = days(start, end);
  if (total <= 0) return 0;
  const from = hireDate && hireDate > start ? hireDate : start;
  const to = endDate && endDate < end ? endDate : end;
  if (from > end || to < start || from > to) return 0;
  return Math.min(1, days(from, to) / total);
}

/** Default period for a pay date: the `frequency` days ending the day before the pay date. */
export function defaultPeriod(payDate, frequency) {
  const span = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 30 }[frequency] || 14;
  const end = addDays(payDate, -1);
  return { start: addDays(end, -(span - 1)), end };
}

/** Prorated front-loaded time off for someone hired this year (half-day steps). */
export function proratedAccrual(annualDays, hireDate, year) {
  if (!hireDate || Number(hireDate.slice(0, 4)) !== year) return annualDays;
  const start = new Date(`${hireDate}T00:00:00Z`);
  const yearEnd = new Date(`${year}-12-31T00:00:00Z`);
  const daysLeft = Math.max(0, Math.round((yearEnd - start) / 86400000) + 1);
  return Math.round(((annualDays * daysLeft) / 365) * 2) / 2;
}

/** Last four characters of a document number; the rest is never kept. */
export function last4(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, "");
  return s.length > 4 ? s.slice(-4) : s;
}
