import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InsuranceClaimsPanel } from '../components/insurance/InsuranceClaimsPanel';
import { AmsWorkbench } from '../components/insurance/AmsWorkbench';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const LINKED_CLAIM = {
  id: 'clm-1', carrier: 'Geico', description: 'Tree fell on the garage roof',
  kind: 'property', status: 'submitted', claimAmount: 12000,
  submittedDate: '2026-12-01', daysSinceSubmit: 6,
  policyId: 'pol-1', policyNumber: 'ABC123', claimantName: 'Ada', fnolId: 'fnol-1',
};
const DIRECT_CLAIM = {
  id: 'clm-2', carrier: 'Geico', description: 'Rear-ended in parking lot',
  kind: 'collision', status: 'submitted', claimAmount: 2000,
  submittedDate: '2026-12-02', daysSinceSubmit: 5,
  policyId: 'pol-1', policyNumber: 'ABC123', claimantName: 'Ada',
};

const FNOL_WITH_CLAIM = {
  id: 'fnol-1', claimId: 'clm-1', description: 'Tree fell on the garage roof',
  lossType: 'property', lossDate: '2026-12-01', severity: 'standard',
  routedTo: 'general_claims', assignedAdjuster: null, estimatedLoss: 12000,
  reservesSet: 0, status: 'open', injuries: false, sla: { contactByHours: 24 },
};
const FNOL_PLAIN = {
  id: 'fnol-2', description: 'Hail damage to the roof',
  lossType: 'property', lossDate: '2026-12-02', severity: 'standard',
  routedTo: 'general_claims', assignedAdjuster: null, estimatedLoss: 800,
  reservesSet: 0, status: 'open', injuries: false, sla: { contactByHours: 24 },
};

describe('Insurance delete cascade is explicit (FIX-insurance-004)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('the claim delete confirm names the linked FNOL when one exists', async () => {
    mockedLensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (action === 'claim-list') return { data: { ok: true, result: { claims: [LINKED_CLAIM, DIRECT_CLAIM] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    expect(await screen.findByText('Tree fell on the garage roof')).toBeTruthy();
    const deletes = screen.getAllByLabelText('Delete');
    fireEvent.click(deletes[0]);
    expect(await screen.findByText('Delete claim + FNOL?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    fireEvent.click(deletes[1]);
    expect(await screen.findByText('Delete claim?')).toBeTruthy();
  });

  it('the FNOL delete confirm names the linked claim when one exists', async () => {
    mockedLensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (action === 'fnol-list') return { data: { ok: true, result: { fnol: [FNOL_WITH_CLAIM, FNOL_PLAIN] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<AmsWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /FNOL Intake/ }));
    expect(await screen.findByText('Tree fell on the garage roof')).toBeTruthy();
    const deletes = screen.getAllByLabelText('Delete FNOL');
    fireEvent.click(deletes[0]);
    // The confirm button's accessible name is its aria-label; the cascade
    // wording is its visible text.
    expect(await screen.findByText('Delete FNOL + linked claim?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel delete FNOL' }));
    fireEvent.click(deletes[1]);
    expect(await screen.findByText('Delete?')).toBeTruthy();
  });
});
