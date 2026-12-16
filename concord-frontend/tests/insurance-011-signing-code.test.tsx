import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AmsWorkbench } from '../components/insurance/AmsWorkbench';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const TOKEN_ONE = 'sgn_test_token_one';

describe('E-sign requires the signer\'s own code (FIX-insurance-011)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  it('shows each signer\'s code once after creation, for sharing', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'esign-list') return { data: { ok: true, result: { envelopes: [] } } };
      if (a === 'esign-create') return { data: { ok: true, result: { envelope: {
        id: 'env-1', title: 'Auto application',
        signers: [{ name: 'Insured One', signToken: TOKEN_ONE }],
      } } } };
      return { data: { ok: true, result: {} } };
    });
    render(<AmsWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /E-Sign \/ Binder|E-Sign/ }));
    fireEvent.change(await screen.findByPlaceholderText('Document title'), { target: { value: 'Auto application' } });
    fireEvent.change(screen.getByPlaceholderText('Signer name'), { target: { value: 'Insured One' } });
    fireEvent.click(screen.getByRole('button', { name: /Create envelope/ }));
    expect(await screen.findByText(/share each signing code/)).toBeTruthy();
    expect(screen.getByText(TOKEN_ONE)).toBeTruthy();
  });

  it('the sign form asks for the signing code, not the displayed name', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'esign-list') return { data: { ok: true, result: { envelopes: [{
        id: 'env-1', title: 'Auto application', docType: 'application',
        status: 'awaiting_signatures', binderIssued: false,
        signers: [{ name: 'Insured One', role: 'applicant', signed: false }],
      }] } } };
      if (a === 'esign-sign') return { data: { ok: true, result: { envelopeId: 'env-1', status: 'awaiting_signatures', signedCount: 1, totalSigners: 1 } } };
      return { data: { ok: true, result: {} } };
    });
    render(<AmsWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /E-Sign \/ Binder|E-Sign/ }));
    expect(await screen.findByText('Auto application')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign now' }));
    const code = await screen.findByLabelText('Signing code for Insured One');
    expect(code.getAttribute('placeholder')).toBe('Paste your signing code');
    // Confirm stays disabled until a code is entered.
    expect((screen.getByRole('button', { name: 'Confirm sign' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(code, { target: { value: TOKEN_ONE } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm sign' }));
    expect(mockedLensRun).toHaveBeenCalledWith('insurance', 'esign-sign', { id: 'env-1', signerName: 'Insured One', token: TOKEN_ONE });
  });

  it('a refused sign shows the server reason inline', async () => {
    mockedLensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'policy-list') return { data: { ok: true, result: { policies: [] } } };
      if (a === 'esign-list') return { data: { ok: true, result: { envelopes: [{
        id: 'env-1', title: 'Auto application', docType: 'application',
        status: 'awaiting_signatures', binderIssued: false,
        signers: [{ name: 'Insured One', role: 'applicant', signed: false }],
      }] } } };
      if (a === 'esign-sign') return { data: { ok: false, error: 'invalid_signing_token' } };
      return { data: { ok: true, result: {} } };
    });
    render(<AmsWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /E-Sign \/ Binder|E-Sign/ }));
    expect(await screen.findByText('Auto application')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign now' }));
    fireEvent.change(await screen.findByLabelText('Signing code for Insured One'), { target: { value: 'sgn_wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm sign' }));
    expect(await screen.findByText(/not valid for this signer/)).toBeTruthy();
  });
});
