/**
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
  id: 'ctr_1',
  title: 'MSA — Acme',
  type: 'services',
  counterparty: 'Acme Corp',
  value: 12000,
  status: 'sent',
  clauseCount: 1,
  signatureCount: 0,
  expiryDate: null,
  effectiveDate: null,
  clauses: [{ id: 'cl_1', category: 'confidentiality', title: 'Confidentiality', text: 'Keep it secret.' }],
  signatures: [],
  versions: [{ version: 1, label: 'v1' }],
  approvals: [],
  signatureRequest: { name: 'Acme Corp', email: 'sign@acme.example', requestedAt: '2026-12-10T10:00:00.000Z' },
};

beforeEach(() => {
  lensRunMock.mockReset();
  // The pre-Chambers Sign button prompted for a name before calling
  // contract-sign; stub it so the pristine control actually exercises
  // that call. The cured build never calls prompt.
  vi.stubGlobal('prompt', vi.fn(() => 'Dana'));
  lensRunMock.mockImplementation((domain: string, action: string) => {
    switch (`${domain}.${action}`) {
      case 'law.contract-list':
        return ok({ contracts: [{ id: 'ctr_1', title: 'MSA — Acme', type: 'services', counterparty: 'Acme Corp', value: 12000, status: 'sent', clauseCount: 1, signatureCount: 0, expiryDate: null }] });
      case 'law.contract-dashboard':
        return ok({ total: 1, totalValue: 12000, expiringSoon: 0, unsigned: 1, byStatus: { sent: 1 } });
      case 'law.contract-trends':
        return ok({
          cycleTime: { hasData: false, count: 0, avgDays: null, medianDays: null, minDays: null, maxDays: null, samples: [] },
          spendTrend: { hasData: false, hasTrend: false, months: [], counterparties: [], series: [] },
          renewalTrend: { hasData: false, hasTrend: false, series: [] },
        });
      case 'law.clause-library':
        return ok({ library: {} });
      case 'law.contract-detail':
        return ok({ contract: DETAIL });
      case 'law.contract-verify':
        return ok({ currentDocumentHash: 'abc', certifiedSignatures: 0, allValid: true, tampered: false, checks: [] });
      default:
        return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
    }
  });
});

describe('LawContracts contract-sign retirement', () => {
  it('the detail Sign button opens the certified E-Sign tab and never calls contract-sign', async () => {
    render(<LawContracts />);
    await waitFor(() => expect(screen.getByText('MSA — Acme')).toBeTruthy());
    fireEvent.click(screen.getByText('MSA — Acme'));
    await waitFor(() => expect(screen.getByTestId('chambers-stage-strip')).toBeTruthy());

    // Strip derived from the real record: sent + live request → Sign current.
    expect(screen.getByTestId('chambers-stage-sign').getAttribute('data-state')).toBe('current');
    expect(screen.getByTestId('chambers-stage-redline').getAttribute('data-state')).toBe('done');

    fireEvent.click(screen.getByText(/^Sign \(0\)$/));
    await waitFor(() => expect(screen.getByText('Cryptographic E-Signature')).toBeTruthy());

    const contractSignCalls = lensRunMock.mock.calls.filter((c) => c[1] === 'contract-sign');
    expect(contractSignCalls).toEqual([]);
  });

  it('the E-Sign tab shows the outstanding request with its Cancel control', async () => {
    render(<LawContracts />);
    await waitFor(() => expect(screen.getByText('MSA — Acme')).toBeTruthy());
    fireEvent.click(screen.getByText('MSA — Acme'));
    await waitFor(() => expect(screen.getByTestId('chambers-stage-strip')).toBeTruthy());
    fireEvent.click(screen.getByText('E-Sign'));
    await waitFor(() => expect(screen.getByTestId('chambers-esign-outstanding')).toBeTruthy());
    expect(screen.getByText(/Outstanding request — Acme Corp/)).toBeTruthy();
  });
});
