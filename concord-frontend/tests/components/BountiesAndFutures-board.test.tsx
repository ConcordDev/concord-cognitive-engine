/**
 * The Home bounty card reads the commission board in Bounties, not the
 * retired /api/bounties routes, and sends people to Bounties to post or open one.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRun = vi.fn(async () => ({ data: { ok: true, result: { total: 1, commissions: [{ id: 'com_1', title: 'Translate a flyer to Spanish', kind: 'Translation', level: 'Beginner', due: null, poster: 'Ada', mine: false }] } } }));
const apiGet = vi.fn(async () => ({ data: { futures: [] } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...(a as [])), api: { get: (...a: unknown[]) => apiGet(...(a as [])), post: vi.fn() } }));
vi.mock('next/link', () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

import { BountiesAndFutures } from '@/components/economy/BountiesAndFutures';

describe('Home bounty card', () => {
  it('lists open commissions from the board and links into Bounties', async () => {
    render(<QueryClientProvider client={new QueryClient()}><BountiesAndFutures /></QueryClientProvider>);
    const row = await screen.findByText('Translate a flyer to Spanish');
    expect(row.closest('a')?.getAttribute('href')).toBe('/lenses/bounties?commission=com_1');
    expect(screen.getByText('From Ada · Beginner')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Post a commission/ }).getAttribute('href')).toBe('/lenses/bounties');
    expect(lensRun).toHaveBeenCalledWith('bounties', 'board-find', {});
    expect(apiGet.mock.calls.some((c) => String((c as unknown[])[0]).includes('/api/bounties'))).toBe(false);
  });
});
