import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';
import { wrap, byAction } from './_lens-kit-harness';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { InsuranceApp } from '@/components/insurance/insurance/InsuranceApp';

describe('Insurance', () => {
  beforeEach(() => lensCall.mockReset());

  it('says why when there are no policies', async () => {
    lensCall.mockImplementation(byAction({ 'insurance.policy-list': { ok: true, result: { policies: [] } } }));
    wrap(<InsuranceApp />);
    expect((await screen.findByTestId('lens-empty')).textContent).toMatch(/Nothing is pulled from a carrier/);
  });

  it('lists policies with premium, deductible and renewal, and sums the premiums', async () => {
    lensCall.mockImplementation(byAction({ 'insurance.policy-list': { ok: true, result: { policies: [
      { id: 'p1', carrier: 'Acme Mutual', policyNumber: 'AM-1', kind: 'auto', annualPremium: 1200, deductible: 500, renewalDate: '2027-03-01' },
      { id: 'p2', carrier: 'Home Co', policyNumber: 'HC-9', kind: 'home', annualPremium: 800.25, deductible: 1000 },
    ] } } }));
    wrap(<InsuranceApp />);
    expect(await screen.findByText('Acme Mutual · auto')).toBeTruthy();
    expect(screen.getByText(/renews 2027-03-01/)).toBeTruthy();
    expect(within(screen.getByTestId('insurance-total')).getByText('$2,000.25')).toBeTruthy();
    expect(screen.queryByText(/no source:/)).toBeNull();
  });

  it("shows the server's own reason when it refuses", async () => {
    lensCall.mockImplementation(byAction({ 'insurance.policy-list': { ok: false, error: 'STATE unavailable' } }));
    wrap(<InsuranceApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/STATE unavailable/);
  });

  it("adds a policy, sending only what was filled in, and shows the server's refusal", async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'insurance.policy-list': { ok: true, result: { policies: [] } },
      'insurance.policy-add': (i) => { seen.push(i); return seen.length === 1 ? { ok: false, error: 'renewalDate must be a real date (YYYY-MM-DD)' } : { ok: true, result: { policy: { id: 'p9' } } }; },
    }));
    wrap(<InsuranceApp />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Add policy' }))[0]);
    const d = screen.getByRole('dialog', { name: 'Add a policy' });
    fireEvent.change(within(d).getByLabelText(/Carrier/), { target: { value: 'Acme Mutual' } });
    fireEvent.change(within(d).getByLabelText(/Policy number/), { target: { value: 'AM-1' } });
    fireEvent.change(within(d).getByLabelText(/Annual premium/), { target: { value: '1200' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    expect(await within(d).findByText(/must be a real date/)).toBeTruthy();
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen[0]).toEqual({ carrier: 'Acme Mutual', policyNumber: 'AM-1', kind: 'auto', annualPremium: 1200 });
  });

  it('removes a policy by id', async () => {
    lensCall.mockImplementation(byAction({ 'insurance.policy-list': { ok: true, result: { policies: [{ id: 'p1', carrier: 'Acme', policyNumber: 'AM-1', kind: 'auto', annualPremium: 1, deductible: 0 }] } }, 'insurance.policy-delete': { ok: true, result: {} } }));
    wrap(<InsuranceApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Acme AM-1' }));
    await vi.waitFor(() => expect(lensCall).toHaveBeenCalledWith('insurance', 'policy-delete', { id: 'p1' }));
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/insurance/insurance/insurance.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
