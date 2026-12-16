import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';
import { wrap, byAction } from './_lens-kit-harness';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { PropertyApp } from '@/components/realestate/property/PropertyApp';

const listing = { id: 'l1', title: 'Blue house', address: '1 Elm St', city: 'Springfield', price: 400000, beds: 3, baths: 2 };
// What realestate.calc-mortgage returns for $400,000, 20 % down, 6 %, 30 yr, 1.2 %/yr tax, $1,800/yr insurance.
const mortgage = { price: 400000, loanAmount: 320000, monthly: { principalAndInterest: 1918.56, tax: 400, insurance: 150, pmi: 0, hoa: 0, total: 2468.56 }, totalInterest: 370682.78, formula: 'M = P × r(1+r)^n / ((1+r)^n − 1) ; PITI + PMI + HOA', assumptions: [] };

describe('Property', () => {
  beforeEach(() => lensCall.mockReset());

  it('says why when there are no listings', async () => {
    lensCall.mockImplementation(byAction({ 'realestate.listings-list': { ok: true, result: { listings: [] } } }));
    wrap(<PropertyApp />);
    expect(await screen.findByTestId('lens-empty')).toBeTruthy();
    expect(lensCall).toHaveBeenCalledWith('realestate', 'listings-list');
  });

  it('lists each listing with its asking price, sourced', async () => {
    lensCall.mockImplementation(byAction({ 'realestate.listings-list': { ok: true, result: { listings: [listing] } } }));
    wrap(<PropertyApp />);
    expect(await screen.findByText('Blue house')).toBeTruthy();
    expect(screen.getByText('$400,000.00')).toBeTruthy();
    expect(screen.queryByText(/no source:/)).toBeNull();
  });

  it("shows the server's own reason when it refuses", async () => {
    lensCall.mockImplementation(byAction({ 'realestate.listings-list': { ok: false, error: 'STATE unavailable' } }));
    wrap(<PropertyApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/STATE unavailable/);
  });

  it('adds a listing with the typed fields', async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'realestate.listings-list': { ok: true, result: { listings: [] } },
      'realestate.listings-add': (i) => { seen.push(i); return { ok: true, result: { listing } }; },
    }));
    wrap(<PropertyApp />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Add listing' }))[0]);
    const d = screen.getByRole('dialog', { name: 'Add a listing' });
    fireEvent.change(within(d).getByLabelText(/Address/), { target: { value: '1 Elm St' } });
    fireEvent.change(within(d).getByLabelText(/Asking price/), { target: { value: '400000' } });
    fireEvent.change(within(d).getByLabelText(/Bedrooms/), { target: { value: '3' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen[0]).toEqual({ address: '1 Elm St', title: '', city: '', price: 400000, beds: 3 });
  });

  it('works out the monthly payment on the solver, and says what is missing rather than assume it', async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'realestate.listings-list': { ok: true, result: { listings: [listing] } },
      'realestate.calc-mortgage': (i) => {
        seen.push(i);
        return seen.length === 1
          ? { ok: true, result: { status: 'NOT_COMPUTED', missingInputs: ['rate'], message: 'Mortgage payment needs the interest rate — none are assumed.' } }
          : { ok: true, result: mortgage };
      },
    }));
    wrap(<PropertyApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Monthly payment for Blue house' }));
    const d = screen.getByRole('dialog', { name: /Monthly payment/ });
    fireEvent.click(within(d).getByRole('button', { name: 'Work it out' }));
    expect(await within(d).findByText(/none are assumed/)).toBeTruthy();
    expect(within(d).queryByTestId('property-payment')).toBeNull();
    fireEvent.change(within(d).getByLabelText(/Interest rate/), { target: { value: '6' } });
    fireEvent.change(within(d).getByLabelText(/Property tax/), { target: { value: '1.2' } });
    fireEvent.change(within(d).getByLabelText(/Insurance/), { target: { value: '1800' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Work it out' }));
    const card = await within(d).findByTestId('property-payment');
    expect(within(card).getByText('$2,468.56')).toBeTruthy();
    expect(seen[1]).toEqual({ price: 400000, rate: 6, taxRate: 1.2, insurance: 1800, downPercent: 20, termYears: 30 });
  });

  it('Your homes lists housing.mine (returned as { houses })', async () => {
    lensCall.mockImplementation(byAction({
      'realestate.listings-list': { ok: true, result: { listings: [] } },
      'housing.mine': { ok: true, result: { ok: true, houses: [{ id: 'h1', name: 'Cliff cottage', world_id: 'concordia-hub' }] } },
    }));
    wrap(<PropertyApp />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Your homes' }));
    expect(await screen.findByText('Cliff cottage')).toBeTruthy();
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/realestate/property/property.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
