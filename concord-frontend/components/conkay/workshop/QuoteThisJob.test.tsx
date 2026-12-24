/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { render } from '@/tests/render-with-queries';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { QuoteThisJob } from './QuoteThisJob';

const ok = (result: unknown) => ({ data: { ok: true, result } });
beforeEach(() => { lensRun.mockReset(); });

describe('QuoteThisJob', () => {
  it('adds a new customer once, even when the first try fails, then says what still needs a price', async () => {
    let tries = 0;
    lensRun.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'customer-list') return ok({ customers: [] });
      if (action === 'customer-upsert') return ok({ customer: { id: 'c1', name: 'Sam' } });
      return ++tries === 1 ? { data: { ok: false, message: 'Try later.' } } : ok({ quote: { total: 9, title: 'Arm' }, existing: false, designChanged: false, toPrice: ['Labour'] });
    });
    render(<QuoteThisJob buildId="bld_1" ready={false} />);
    fireEvent.click(screen.getByTestId('quote-this-job'));
    fireEvent.change(await screen.findByLabelText("New customer's name"), { target: { value: 'Sam' } });
    expect(screen.getByText(/has not passed its checks/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try later.');
    fireEvent.click(screen.getByRole('button', { name: 'Make draft' }));
    expect(await screen.findByTestId('quote-drafted')).toHaveTextContent('Still needs a price: Labour.');
    expect(lensRun.mock.calls.filter(([c]) => c.action === 'customer-upsert')).toHaveLength(1);
    expect(lensRun).toHaveBeenLastCalledWith({ domain: 'trades', action: 'quote-from-design', input: { buildId: 'bld_1', customerId: 'c1' }, inlineError: true });
  });
});
