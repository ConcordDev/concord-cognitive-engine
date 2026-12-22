import { lensRun } from '@/lib/api/client';
import { unwrapLensResponse } from '@/lib/lens-kit/api';

// Some refusals reach the browser as a code only; these say the same thing the server says.
const CODE_TEXT: Record<string, string> = {
  calorie_goal_too_low: 'A goal under 1000 calories a day is not something this app will save. If you are under medical advice to eat less, a doctor or dietitian should set that number, not an app.',
  portions_out_of_range: 'Portions must be between 0.25 and 20.',
  recipe_not_found: 'That recipe is not in your box.',
  cell_not_found: 'Nothing is planned there.',
  entry_not_found: 'That entry is not in your diary.',
};
const humanize = (c: unknown) => (typeof c === 'string' && c ? c.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()) + '.' : '');

/** One call into the food domain. Throws the server's own words when it refuses. */
export async function food<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun<T>('food', action, input);
  // The lens kit's one envelope: a refusal at the top or nested inside result never reads as a success.
  const env = unwrapLensResponse<T>(data as Parameters<typeof unwrapLensResponse>[0]);
  if (!env.ok) {
    const code = String(data?.error ?? env.code ?? env.error ?? '');
    const said = typeof data?.message === 'string' && data.message ? data.message : env.error && env.error !== code ? env.error : '';
    throw new Error(said || CODE_TEXT[code] || humanize(code) || 'That did not work.');
  }
  return (env.result ?? {}) as T;
}

export const isoDay = (d: Date) => {
  const y = d.getFullYear(); const m = String(d.getMonth() + 1).padStart(2, '0'); const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
/** Monday of the week that holds `d`. */
export function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const back = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - back);
  return x;
}
export const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/**
 * The part of a Monday-to-Sunday week still ahead. For the current week this
 * starts today, so the plan and the shopping list never cover meals already
 * past; for any other week it is the whole week.
 */
export function daysAhead(start: Date, now: Date = new Date()): { startIso: string; days: number; fromToday: boolean } {
  const s = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = Math.round((t.getTime() - s.getTime()) / 86400000);
  if (offset > 0 && offset < 7) return { startIso: isoDay(t), days: 7 - offset, fromToday: true };
  return { startIso: isoDay(s), days: 7, fromToday: false };
}
