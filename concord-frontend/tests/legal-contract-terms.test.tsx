/**
 * LawContracts — contract terms row and clause library (Legal dossier step 9).
 * Original header kept below for the shared mocks.
 * LawContracts — Chambers contract-sign retirement (audit §4 step zero).
 *
 * Pins that the contract detail view NO LONGER calls uncertified
 * law.contract-sign: the old main Sign button wrote a plain ledger entry
 * with no certificate, invisible to contract-verify, while the
 * ContractEsign panel on the same contract called certified
 * contract-esign. In Chambers the only Sign path is the certified
 * E-Sign tab — the detail header's Sign button opens that tab and signs
 * nothing itself — and the lifecycle strip renders from the real record
 * (status + signatureRequest + versions).
 *
 * Pristine control: reverting LawContracts to the pre-Chambers version
 * (the Sign button calling contract-sign) fails the "never calls
 * contract-sign" assertion.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@testing-library/react';
import React from 'react';

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, { get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]) });
});

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

vi.mock('@/components/viz/ChartKit', () => ({
  ChartKit: () => React.createElement('div', { 'data-testid': 'chart-stub' }),
}));
vi.mock('@/components/law/ContractRedline', () => ({
  ContractRedline: () => React.createElement('div', { 'data-testid': 'redline-stub' }),
}));

import { LawContracts } from '@/components/law/LawContracts';

function ok<T>(result: T) {
  return Promise.resolve({ data: { ok: true, result, error: null } });
}

const DETAIL = {
  id: 'ctr_1', title: 'POS services', type: 'services', counterparty: 'Tillwise', value: 12000, status: 'draft',
  clauseCount: 1, signatureCount: 0, expiryDate: null, effectiveDate: null, renewalDate: null, jurisdiction: null,
  clauses: [{ id: 'cl_1', category: 'general', title: 'Confidentiality', text: 'x' }], signatures: [], versions: [], approvals: [], signatureRequest: null,
};
const LIB = { general: [{ title: 'Confidentiality', text: 'a' }, { title: 'Entire Agreement', text: 'b' }] };

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((domain: string, action: string) => {
    switch (`${domain}.${action}`) {
      case 'law.contract-list': return ok({ contracts: [{ id: 'ctr_1', title: 'POS services', type: 'services', counterparty: 'Tillwise', value: 12000, status: 'draft', clauseCount: 1, signatureCount: 0, expiryDate: null }] });
      case 'law.contract-dashboard': return ok({ total: 1, totalValue: 12000, expiringSoon: 0, unsigned: 1, byStatus: { draft: 1 } });
      case 'law.contract-trends': return ok({ cycleTime: { hasData: false, count: 0, avgDays: null, medianDays: null, minDays: null, maxDays: null, samples: [] }, spendTrend: { hasData: false, hasTrend: false, months: [], counterparties: [], series: [] }, renewalTrend: { hasData: false, hasTrend: false, series: [] } });
      case 'law.clause-library': return ok({ library: LIB });
      case 'law.contract-detail': return ok({ contract: DETAIL });
      case 'law.contract-update': return ok({ contract: { ...DETAIL, jurisdiction: 'New York' } });
      default: return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
    }
  });
});

describe('contract terms and clause library', () => {
  it('shows value, dates and jurisdiction; saving jurisdiction calls contract-update', async () => {
    render(<LawContracts />);
    await waitFor(() => expect(screen.getByText('POS services')).toBeTruthy());
    fireEvent.click(screen.getByText('POS services'));
    const terms = await screen.findByLabelText('Contract terms');
    expect(terms.textContent).toMatch(/Value.*Start.*End.*Renews.*Jurisdiction/);
    const jur = screen.getByLabelText('Jurisdiction') as HTMLInputElement;
    fireEvent.change(jur, { target: { value: 'New York' } });
    fireEvent.blur(jur);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('law', 'contract-update', { id: 'ctr_1', jurisdiction: 'New York' }));
  });
  it('the clause library hides clauses the contract already has', async () => {
    render(<LawContracts />);
    await waitFor(() => expect(screen.getByText('POS services')).toBeTruthy());
    fireEvent.click(screen.getByText('POS services'));
    await screen.findByLabelText('Contract terms');
    expect(screen.getByRole('button', { name: /Entire Agreement/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Confidentiality\s/ })).toBeNull();
  });
});
