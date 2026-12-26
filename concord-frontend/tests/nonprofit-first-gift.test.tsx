/// <reference types="@testing-library/jest-dom/vitest" />
/** An empty Nonprofit Overview asks who gave first, instead of seven zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { NonprofitOverviewPanel } from '@/components/nonprofit/NonprofitOverviewPanel';

function backend(dash: Record<string, number>, donors: { totalGiven: number }[], hours: number) {
  lensRun.mockImplementation((_d: string, name: string) => {
    if (name === 'nonprofit-dashboard') return Promise.resolve({ data: { ok: true, result: dash } });
    if (name === 'donor-list') return Promise.resolve({ data: { ok: true, result: { donors } } });
    return Promise.resolve({ data: { ok: true, result: { totalHours: hours } } });
  });
}
const EMPTY = { campaigns: 0, active: 0, totalRaised: 0, donations: 0, recurringDonors: 0 };

beforeEach(() => lensRun.mockReset());

describe('Nonprofit first screen', () => {
  it('an empty charity sees one question and its next steps, not zero counters', async () => {
    backend(EMPTY, [], 0);
    const onOpen = vi.fn();
    render(<NonprofitOverviewPanel onOpen={onOpen} />);
    expect(await screen.findByTestId('nonprofit-first-gift')).toHaveTextContent('Who gave first?');
    expect(screen.queryByText('Recurring donors')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Record the first gift/ }));
    fireEvent.click(screen.getByRole('button', { name: /990 filings/ }));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['Workbench', 'Explorer']);
  });

  it('one donor brings the counters back', async () => {
    backend(EMPTY, [{ totalGiven: 50 }], 0);
    render(<NonprofitOverviewPanel />);
    expect(await screen.findByText('Recurring donors')).toBeInTheDocument();
    expect(screen.queryByTestId('nonprofit-first-gift')).toBeNull();
  });
});
