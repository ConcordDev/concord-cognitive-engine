/**
 * ContractEsign — Chambers wiring for the new backend (B6 backend pass,
 * server/tests/depth/law-chambers-esign.test.js).
 *
 * Pins:
 *   - An outstanding signature request renders with a Cancel button that
 *     calls law.contract-signature-cancel { id } — the law path's
 *     equivalent of legal.esign-envelope-void (previously no such action
 *     existed; a requested link lived the full 30-day TTL).
 *   - A cancel refusal surfaces the server's words (counterparty already
 *     signed / contract already signed / no request outstanding).
 *   - The approval gate's refusal surfaces verbatim: requesting a
 *     signature or signing while approvals are pending/rejected returns
 *     "cannot request a signature: approval pending: Legal" /
 *     "cannot sign: approval pending: Legal" — the UI must show it, not
 *     swallow it.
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

import { ContractEsign } from '@/components/law/ContractEsign';

function ok<T>(result: T) {
  return Promise.resolve({ data: { ok: true, result, error: null } });
}

const REQUEST = { name: 'Landlord LLC', email: 'sign@landlord.example', requestedAt: '2026-12-10T10:00:00.000Z' };

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((domain: string, action: string) => {
    if (action === 'contract-verify') return ok({ currentDocumentHash: 'abc', certifiedSignatures: 0, allValid: true, tampered: false, checks: [] });
    if (action === 'contract-signature-cancel') return ok({ contractId: 'ctr_1', revoked: 1, status: 'draft', signatureRequest: null });
    return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
  });
});

describe('ContractEsign cancel wiring', () => {
  it('shows an outstanding request with a Cancel button that calls contract-signature-cancel', async () => {
    const onRequestChange = vi.fn();
    render(<ContractEsign contractId="ctr_1" signatureRequest={REQUEST} onRequestChange={onRequestChange} />);
    await waitFor(() => expect(screen.getByTestId('chambers-esign-outstanding')).toBeTruthy());
    expect(screen.getByText(/Outstanding request — Landlord LLC/)).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel request'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('law', 'contract-signature-cancel', { id: 'ctr_1' }));
    expect(onRequestChange).toHaveBeenCalled();
  });

  it('surfaces a cancel refusal in the server’s words', async () => {
    lensRunMock.mockImplementation((domain: string, action: string) => {
      if (action === 'contract-verify') return ok({ currentDocumentHash: 'abc', certifiedSignatures: 0, allValid: true, tampered: false, checks: [] });
      if (action === 'contract-signature-cancel') return Promise.resolve({ data: { ok: false, result: null, error: 'the counterparty has already signed' } });
      return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
    });
    render(<ContractEsign contractId="ctr_1" signatureRequest={REQUEST} />);
    await waitFor(() => expect(screen.getByTestId('chambers-esign-outstanding')).toBeTruthy());
    fireEvent.click(screen.getByText('Cancel request'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/the counterparty has already signed/));
  });

  it('shows no outstanding block and no Cancel button when nothing is requested', async () => {
    render(<ContractEsign contractId="ctr_1" signatureRequest={null} />);
    await waitFor(() => expect(screen.getByText('Cryptographic E-Signature')).toBeTruthy());
    expect(screen.queryByTestId('chambers-esign-outstanding')).toBeNull();
    expect(screen.queryByText('Cancel request')).toBeNull();
  });

  it('surfaces the approval-gate refusal verbatim when requesting a signature', async () => {
    lensRunMock.mockImplementation((domain: string, action: string) => {
      if (action === 'contract-verify') return ok({ currentDocumentHash: 'abc', certifiedSignatures: 0, allValid: true, tampered: false, checks: [] });
      if (action === 'contract-request-signature') {
        return Promise.resolve({ data: { ok: false, result: null, error: 'cannot request a signature: approval pending: Legal' } });
      }
      return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
    });
    render(<ContractEsign contractId="ctr_1" />);
    fireEvent.change(screen.getByLabelText('Counterparty signer name'), { target: { value: 'Landlord LLC' } });
    fireEvent.click(screen.getByText('Request signature'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/cannot request a signature: approval pending: Legal/));
  });

  it('surfaces the approval-gate refusal verbatim when signing', async () => {
    lensRunMock.mockImplementation((domain: string, action: string) => {
      if (action === 'contract-verify') return ok({ currentDocumentHash: 'abc', certifiedSignatures: 0, allValid: true, tampered: false, checks: [] });
      if (action === 'contract-esign') {
        return Promise.resolve({ data: { ok: false, result: null, error: 'cannot sign: approval pending: Legal' } });
      }
      return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
    });
    render(<ContractEsign contractId="ctr_1" />);
    fireEvent.change(screen.getByPlaceholderText(/Your name/), { target: { value: 'Dana' } });
    fireEvent.click(screen.getByText('Sign your side'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/cannot sign: approval pending: Legal/));
  });
});
