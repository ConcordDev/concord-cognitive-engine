import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

/** Render a lens-kit app with a fresh query client (no retries, so a refusal shows at once). */
export const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

/** A lensCall stand-in that answers by "domain.action". Unknown actions refuse, so a test notices a call it didn't expect. */
export function byAction(table: Record<string, unknown | ((input: Record<string, unknown>) => unknown)>) {
  return async (domain: string, action: string, input: Record<string, unknown> = {}) => {
    const h = table[`${domain}.${action}`];
    if (h === undefined) return { ok: false, error: `unexpected call ${domain}.${action}` };
    return typeof h === 'function' ? (h as (i: Record<string, unknown>) => unknown)(input) : h;
  };
}
