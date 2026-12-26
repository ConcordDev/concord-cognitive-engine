/// <reference types="@testing-library/jest-dom/vitest" />
// Frontend pins for the Pair 3 government repairs (Review 5):
//  GV-F1 — the Spending view crashed on open (TypeError: toFixed)
//    because budget-breakdown's real categories carry no
//    yoyChangePct and no color. The panel now renders the real
//    shape: a null delta reads "—", colors come from its palette.
//  GV-F2 — the finder discarded the macro's state-level framing
//    and presented a whole delegation as "my reps" for one ZIP.
//    It now carries the delegation header (state, count, the
//    macro's own notes) and lists senators first.
//
// Run: ./node_modules/.bin/vitest run tests/government-gv-f1-f2.test.tsx

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { BudgetVisualizer } from '@/components/government/BudgetVisualizer';
import { RepresentativeFinder } from '@/components/government/RepresentativeFinder';

beforeEach(() => { lensRunMock.mockReset(); });
afterEach(() => { cleanup(); });

describe('GV-F1 — the Spending view renders the macro\u2019s real shape', () => {
  it('a category with yoyChangePct null and no color renders, delta as —', async () => {
    lensRunMock.mockResolvedValue({
      data: {
        ok: true,
        result: {
          totalBillions: 3211,
          categories: [
            { name: 'Social Security', amountBillions: 1420, pctOfTotal: 44.2, yoyChangePct: null },
            { name: 'National Defense', amountBillions: 920, pctOfTotal: 28.7, yoyChangePct: 3.04 },
          ],
        },
      },
    });
    render(<BudgetVisualizer />);
    expect(await screen.findByText('$3211B')).toBeInTheDocument();
    expect(screen.getByText('Social Security')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('+3.0%')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('GV-F2 — the finder frames the state delegation honestly', () => {
  it('shows the delegation header and lists the senator first, labelled U.S. Senate', async () => {
    lensRunMock.mockResolvedValue({
      data: {
        ok: true,
        result: {
          state: 'NY',
          total: 2,
          notes: 'Returns all current US House + Senate members for the given state.',
          representatives: [
            { name: 'Career Rep', party: 'R', office: 'U.S. House', level: 'federal', district: '18' },
            { name: 'Senior Senator', party: 'D', office: 'U.S. Senate', level: 'federal' },
          ],
        },
      },
    });
    render(<RepresentativeFinder />);
    fireEvent.change(screen.getByPlaceholderText(/Address or ZIP/i), { target: { value: '12601' } });
    fireEvent.click(screen.getByRole('button', { name: /Find/i }));
    expect(await screen.findByText(/NY federal delegation — 2 members/)).toBeInTheDocument();
    expect(screen.getByText(/A ZIP can cross more than one House district.*Enter your street address/)).toBeInTheDocument();
    const names = screen.getAllByText(/Senior Senator|Career Rep/).map((el) => el.textContent);
    expect(names[0]).toBe('Senior Senator');
    expect(screen.getByText(/U\.S\. Senate/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/District 18/)).toBeInTheDocument());
  });

  it('a street address marks your own members, lists them first and names the district', async () => {
    lensRunMock.mockResolvedValue({
      data: {
        ok: true,
        result: {
          state: 'NY', total: 3, notes: '', district: '18', matchedAddress: '62 CIVIC CTR PLZ, POUGHKEEPSIE, NY, 12601', addressMatched: true,
          representatives: [
            { name: 'Other Rep', party: 'R', office: 'U.S. House', level: 'federal', district: '17' },
            { name: 'My Rep', party: 'D', office: 'U.S. House', level: 'federal', district: '18', yours: true },
            { name: 'Senior Senator', party: 'D', office: 'U.S. Senate', level: 'federal', yours: true },
          ],
        },
      },
    });
    render(<RepresentativeFinder />);
    fireEvent.change(screen.getByPlaceholderText(/Address or ZIP/i), { target: { value: '62 Civic Center Plaza, Poughkeepsie, NY' } });
    fireEvent.click(screen.getByRole('button', { name: /Find/i }));
    expect((await screen.findByTestId('rep-district-note')).textContent).toBe('Your House district is NY-18 (for 62 CIVIC CTR PLZ, POUGHKEEPSIE, NY, 12601). Your members are marked and listed first.');
    expect(screen.getAllByTestId('rep-yours')).toHaveLength(2);
    const names = screen.getAllByText(/Senior Senator|My Rep|Other Rep/).map((el) => el.textContent);
    expect(names).toEqual(['Senior Senator', 'My Rep', 'Other Rep']);
  });
});
