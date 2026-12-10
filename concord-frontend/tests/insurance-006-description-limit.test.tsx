import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InsuranceClaimsPanel } from '../components/insurance/InsuranceClaimsPanel';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

describe('Claim Description is capped at 300 characters (FIX-insurance-006)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('the Description field carries a 300-character limit', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'claim-list') return { data: { ok: true, result: { claims: [] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /File claim/ }));
    const input = await screen.findByPlaceholderText('Description');
    // jsdom lets a change event set the value past maxLength, so the
    // discriminating assertion is the attribute the browser enforces.
    expect(input.getAttribute('maxLength')).toBe('300');
  });

  it('a 300-character description still files', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'claim-list') return { data: { ok: true, result: { claims: [] } } };
      if (a === 'claim-file') return { data: { ok: true, result: { claim: { id: 'clm-1' } } } };
      return { data: { ok: true, result: {} } };
    });
    render(<InsuranceClaimsPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /File claim/ }));
    fireEvent.change(screen.getByPlaceholderText('Carrier'), { target: { value: 'Geico' } });
    fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: 'x'.repeat(300) } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
    await screen.findByText('No claims filed.');
    expect(mockedLensRun).toHaveBeenCalledWith('insurance', 'claim-file', expect.objectContaining({ description: 'x'.repeat(300) }));
  });
});
