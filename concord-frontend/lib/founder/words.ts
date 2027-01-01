/** How the founder's screens say money, times and counts. */
export const usd = (cents: number, currency = 'usd') => {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
};
export const num = (n: number) => n.toLocaleString('en-US');
export const many = (n: number, one: string, more = `${one}s`) => `${num(n)} ${n === 1 ? one : more}`;

const ONES = ['Nothing', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
export const headline = (n: number) => (n === 0 ? 'Nothing needs you' : `${ONES[n] ?? num(n)} ${n === 1 ? 'thing needs' : 'things need'} you`);
export const greeting = (d: Date) => (d.getHours() < 5 || d.getHours() >= 17 ? 'Good evening' : d.getHours() < 12 ? 'Good morning' : 'Good afternoon');

/** "12 min", "1 h 20 min", "3 days". */
export function forHowLong(from: number, now: number) {
  const min = Math.max(0, Math.floor((now - from) / 60));
  if (min < 1) return 'moments';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return many(Math.floor(h / 24), 'day');
}
export const ago = (from: number, now: number) => (now - from < 60 ? 'just now' : `${forHowLong(from, now)} ago`);

const at = (s: number) => new Date(s * 1000);
export const clock = (s: number) => at(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s(AM|PM)$/, (_, m: string) => ` ${m.toLowerCase()}`);
export const shortDay = (s: number) => at(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** The time if it was today, the day if it wasn't. */
export const when = (s: number, now: number) => (at(s).toDateString() === at(now).toDateString() ? clock(s) : shortDay(s));
/** A plain YYYY-MM-DD as "Jan 12", with no time zone shifting it. */
export const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function bytes(n: number) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
