import { lensRun } from '@/lib/api/client';

/** Run one Trades action, or throw with the plain reason it was refused. */
export async function tradesAct<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun({ domain: 'trades', action, input });
  if (!data?.ok || !data.result) throw new Error((data as { message?: string })?.message || 'That did not work. Try again.');
  return data.result as T;
}

export const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
