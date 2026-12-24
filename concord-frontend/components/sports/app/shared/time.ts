/** Times are always the viewer's own. */
export const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export const dayName = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** "2026-12-21" as a calendar day, with no time-zone shift. */
export const boardDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

/** "1996-08-31" as "August 31, 1996", with no time-zone shift. */
export const calendarDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

/** ESPN dates a tournament by its days in the eastern US. */
const eastern = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString(undefined, { timeZone: 'America/New_York', ...o });
/** "Apr 9 – 12, 2026", or "Jun 29 – Jul 12, 2026". */
export function dateRange(start: string, end: string): string {
  const at = (o: Intl.DateTimeFormatOptions) => [eastern(start, o), eastern(end, o)];
  const [a, b] = at({ month: 'short', day: 'numeric' }), [m, n] = at({ month: 'short' });
  const year = eastern(end, { year: 'numeric' });
  if (a === b) return `${a}, ${year}`;
  return `${a} – ${m === n ? eastern(end, { day: 'numeric' }) : b}, ${year}`;
}
export const monthOf = (iso: string) => eastern(iso, { month: 'long', year: 'numeric' });

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
