import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InsuranceClaimsPanel } from '../components/insurance/InsuranceClaimsPanel';
import { InsurancePoliciesPanel } from '../components/insurance/InsurancePoliciesPanel';
import { InsuranceClientsPanel } from '../components/insurance/InsuranceClientsPanel';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const POLICY = {
  id: 'pol-1', carrier: 'Geico', policyNumber: 'ABC123', kind: 'auto',
  status: 'active', annualPremium: 1200, deductible: 500,
  effectiveDate: '2026-01-01', renewalDate: '2027-01-01', clientId: null,
  insuredName: 'Ada',
};
const CLAIM = {
  id: 'clm-1', carrier: 'Geico', description: 'Rear-ended in parking lot',
  kind: 'collision', status: 'submitted', claimAmount: 2000,
  submittedDate: '2026-12-02', daysSinceSubmit: 5,
  policyId: 'pol-1', policyNumber: 'ABC123', claimantName: 'Ada',
};
const CLIENT = { id: 'cli-1', name: 'Ada', phone: '', email: '' };

function pressEscape() {
  fireEvent.keyDown(document, { key: 'Escape' });
}

describe('Insurance dialogs close on Escape (FIX-insurance-005)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('the policy add form closes on Escape', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [POLICY] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsurancePoliciesPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Add policy/ }));
    expect(await screen.findByPlaceholderText('Policy number')).toBeTruthy();
    pressEscape();
    await waitFor(() => expect(screen.queryByPlaceholderText('Policy number')).toBeNull());
  });

  it('the claim add form closes on Escape', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'claim-list') return { data: { ok: true, result: { claims: [CLAIM] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /File claim/ }));
    expect(await screen.findByPlaceholderText('Description')).toBeTruthy();
    pressEscape();
    await waitFor(() => expect(screen.queryByPlaceholderText('Description')).toBeNull());
  });

  it('the claim delete confirm closes on Escape without deleting', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'claim-list') return { data: { ok: true, result: { claims: [CLAIM] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    expect(await screen.findByText('Rear-ended in parking lot')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Delete'));
    expect(await screen.findByText('Delete claim?')).toBeTruthy();
    pressEscape();
    await waitFor(() => expect(screen.queryByText('Delete claim?')).toBeNull());
    expect(mockedLensRun).not.toHaveBeenCalledWith('insurance', 'claim-delete', expect.anything());
  });

  it('the client add form closes on Escape', async () => {
    render(<InsuranceClientsPanel clients={[CLIENT]} loading={false} query="" onQueryChange={() => {}} onRefresh={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Add client/ }));
    expect(await screen.findByPlaceholderText('Full name')).toBeTruthy();
    pressEscape();
    await waitFor(() => expect(screen.queryByPlaceholderText('Full name')).toBeNull());
  });

  it('the client delete confirm closes on Escape without deleting', async () => {
    render(<InsuranceClientsPanel clients={[CLIENT]} loading={false} query="" onQueryChange={() => {}} onRefresh={() => {}} />);
    expect(await screen.findByText('Ada')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Delete Ada'));
    expect(await screen.findByText('Delete client?')).toBeTruthy();
    pressEscape();
    await waitFor(() => expect(screen.queryByText('Delete client?')).toBeNull());
    expect(mockedLensRun).not.toHaveBeenCalledWith('insurance', 'client-delete', expect.anything());
  });
});
