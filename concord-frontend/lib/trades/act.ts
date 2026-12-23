import { lensRun } from '@/lib/api/client';

/** Run one Trades action, or throw with the plain reason it was refused. */
export async function tradesAct<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun({ domain: 'trades', action, input, inlineError: true });
  if (!data?.ok || !data.result) throw new Error((data as { message?: string })?.message || 'That did not work. Try again.');
  return data.result as T;
}

export const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** The design's result as a customer-facing sentence: "All 28 checks pass." Anything left unchecked is still said. */
export function designSays(headline: string): string {
  const said = headline.split(';').map((p) => p.trim()).filter((p) => p && p !== '0 not checked' && p !== 'independent recompute agrees').join('; ');
  return said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}` : '';
}
