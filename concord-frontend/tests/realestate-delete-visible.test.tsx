// FIX-realestate-009 (completion) pin: the listing Delete control is always
// visible - its class list carries no hover-only opacity gate.
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { ListingsBrowser } from '@/components/realestate/ListingsBrowser';

const LISTING = { id: 'l1', title: 'T2 Throwaway', address: '1 Test Way', city: 'Testville', state: 'NY', zip: '10001', price: 123456, beds: 2, baths: 1, sqft: 900, status: 'active', daysOnMarket: 3, kind: 'single_family' };

describe('listing delete visibility (FIX-realestate-009)', () => {
  it('renders Delete without a hover-only opacity gate', async () => {
    lensRun.mockImplementation(async (req: { action: string }) => {
      if (req.action === 'listings-list') return { data: { ok: true, result: { listings: [LISTING] } } };
      if (req.action === 'favourites-list') return { data: { ok: true, result: { ids: [] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<ListingsBrowser />);
    const del = await screen.findByRole('button', { name: 'Delete' });
    expect(del.className).not.toContain('opacity-0');
    expect(del.className).not.toContain('group-hover');
  });
});
