import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QuoteCompare } from '../components/insurance/QuoteCompare';
import { AmsWorkbench } from '../components/insurance/AmsWorkbench';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

describe('Quote Shopping and ACORD selects are named (FIX-insurance-010)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('both Quote Shopping selects have accessible names', async () => {
    mockedLensRun.mockImplementation(async () => ({ data: { ok: true, result: {} } }));
    render(<QuoteCompare />);
    const kind = await screen.findByLabelText('Coverage type');
    const coverage = await screen.findByLabelText('Coverage level');
    expect(kind.tagName).toBe('SELECT');
    expect(coverage.tagName).toBe('SELECT');
  });

  it('both ACORD certificate selects have accessible names', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [{ id: 'pol-1', carrier: 'Geico', policyNumber: 'ABC123' }] } } };
      if (a === 'certificate-list') return { data: { ok: true, result: { certificates: [] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<AmsWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /ACORD \/ COI/ }));
    const policy = await screen.findByLabelText('Policy');
    const form = await screen.findByLabelText('ACORD form');
    expect(policy.tagName).toBe('SELECT');
    expect(form.tagName).toBe('SELECT');
  });
});
