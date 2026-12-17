/** Legal dossier step 13 — dispute inside a matter: offers, mediator, settlement record. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
import { DisputePanel } from '@/components/legal/DisputePanel';

beforeEach(() => { lensRunMock.mockReset(); lensRunMock.mockResolvedValue({ data: { ok: true, result: {} } }); });
afterEach(cleanup);

describe('DisputePanel', () => {
  it('records an offer, shows the other side, and says no money moves on a settlement', async () => {
    const onChanged = vi.fn();
    const { rerender } = render(<DisputePanel matterId="m1" adverseParties={['Flour Co']} onChanged={onChanged}
      dispute={{ mediator: '', offers: [{ id: 'o1', from: 'them', amount: 2000, terms: '', status: 'open', at: '' }], settlement: null }} />);
    expect(screen.getByText(/Flour Co/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Offer amount'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'dispute-offer-add', input: expect.objectContaining({ matterId: 'm1', from: 'us', amount: '5000' }) })));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'dispute-offer-respond', input: { matterId: 'm1', offerId: 'o1', response: 'accepted' } })));
    rerender(<DisputePanel matterId="m1" adverseParties={[]} onChanged={onChanged}
      dispute={{ mediator: 'J', offers: [], settlement: { amount: 2000, terms: 'Pay in 30 days', date: '2026-12-01', moneyMoved: false } }} />);
    expect(screen.getByText(/no money moved through Chambers/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record' })).toBeNull();
  });

  it('shows the server reason when an action is refused', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: false, error: 'not_a_dispute', message: 'This matter is not a dispute.' } });
    render(<DisputePanel matterId="m1" adverseParties={[]} onChanged={() => {}} dispute={{ mediator: '', offers: [], settlement: null }} />);
    fireEvent.change(screen.getByLabelText('Offer terms'), { target: { value: 'walk away' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not a dispute/);
  });
});
