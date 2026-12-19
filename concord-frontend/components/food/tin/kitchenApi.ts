import { lensRun } from '@/lib/api/client';

/** One call into the food domain. Throws the server's own words when it refuses. */
export async function food<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun<T>('food', action, input);
  if (!data.ok) throw new Error(data.message || data.error || 'That did not work.');
  return (data.result ?? {}) as T;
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
