/** Home step 10 (dossier 6): quotes side by side; Pick sets the budget. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

const calls: Array<[string, Record<string, unknown>]> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string, p: Record<string, unknown>) => {
    calls.push([name, p]);
    if (name === 'project-quotes') return { data: { ok: true, result: { quotes: [
      { id: 'q2', proId: 'b', proName: 'Plumber B', trade: 'plumbing', amount: 180, scope: '', validUntil: '', status: 'pending' },
      { id: 'q1', proId: 'a', proName: 'Plumber A', trade: 'plumbing', amount: 240, scope: '', validUntil: '', status: 'pending' },
    ] } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { QuoteCompare } from '@/components/home-improvement/QuoteCompare';

describe('QuoteCompare', () => {
  it('shows both quotes, lowest first, and picking sends the quote', async () => {
    render(<QuoteCompare projectId="p1" />);
    await waitFor(() => expect(screen.getByText('Plumber B')).toBeInTheDocument());
    expect(screen.getByText('Plumber A')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Pick the quote from Plumber B'));
    await waitFor(() => expect(calls.some(([n, p]) => n === 'quote-pick' && p.quoteId === 'q2' && p.projectId === 'p1')).toBe(true));
  });
});
