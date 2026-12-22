import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InsuranceClaimsPanel } from '../components/insurance/InsuranceClaimsPanel';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const APPROVED_CLAIM = {
  id: 'clm-1', carrier: 'Geico', description: 'Rear-ended in parking lot',
  kind: 'collision', status: 'approved', claimAmount: 2000,
  submittedDate: '2026-12-01', daysSinceSubmit: 6,
  policyId: 'pol-1', policyNumber: 'ABC123', claimantName: 'Ada',
};

describe('InsuranceClaimsPanel deductible (FIX-insurance-001)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('marking a claim paid does not pass a payout amount — the server deducts the deductible', async () => {
    mockedLensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (action === 'claim-list') return { data: { ok: true, result: { claims: [APPROVED_CLAIM] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    const payButton = await screen.findByRole('button', { name: '→ paid' });
    fireEvent.click(payButton);
    await vi.waitFor(() => {
      const update = mockedLensRun.mock.calls.find((c) => c[1] === 'claim-update');
      expect(update).toBeTruthy();
    });
    const update = mockedLensRun.mock.calls.find((c) => c[1] === 'claim-update')!;
    expect(update[2]).toEqual({ id: 'clm-1', status: 'paid' });
    expect(update[2]).not.toHaveProperty('payoutAmount');
  });

  it('a paid claim renders the server-computed payout, not the full claim amount', async () => {
    const paidClaim = { ...APPROVED_CLAIM, status: 'paid', payoutAmount: 1500 };
    mockedLensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (action === 'claim-list') return { data: { ok: true, result: { claims: [paidClaim] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    expect(await screen.findByText(/paid \$1500/)).toBeTruthy();
    expect(screen.queryByText(/paid \$2000/)).toBeNull();
  });
});
