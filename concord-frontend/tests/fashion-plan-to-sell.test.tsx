/**
 * Fashion Resale: planned sales are the member's own notes (nothing is
 * posted to a resale site), and pieces under 30 days old aren't judged.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn(async (_d: string, name: string) => {
  if (name === 'declutter-suggestions') return { data: { ok: true, result: { flagged: [], count: 0, tooNew: 2, graceDays: 30, potentialResale: 0 } } };
  if (name === 'resale-listings') return { data: { ok: true, result: { listings: [{ id: 'it1', name: 'Wool coat', category: 'outerwear', askingPrice: 60, channel: 'vinted', condition: 'good', note: null }], count: 1, totalAsking: 60 } } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...(a as [string, string])) }));

import { FashionResalePanel } from '@/components/fashion/FashionResalePanel';

describe('Fashion plan to sell', () => {
  it('calls planned sales a plan, says nothing is posted, and notes pieces too new to judge', async () => {
    render(<FashionResalePanel onChange={() => {}} />);
    expect(await screen.findByTestId('resale-not-posted')).toBeTruthy();
    expect(screen.getByTestId('resale-not-posted').textContent).toMatch(/Nothing is posted to Depop, Vinted, Poshmark or eBay/);
    expect(screen.getByText('Plan to sell')).toBeTruthy();
    expect(screen.queryByText(/Active resale listings/)).toBeNull();
    expect(screen.getByTestId('declutter-too-new').textContent).toMatch(/2 pieces are under 30 days old/);
    expect(screen.getByText(/to list on/)).toBeTruthy();
  });
});
