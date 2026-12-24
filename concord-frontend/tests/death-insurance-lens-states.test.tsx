/**
 * /lenses/death-insurance — Sealed Envelope states.
 * Empty / populated / error-retry against the envelope-* macro surface
 * (lensRun('insurance', 'envelope-get')). Honesty pins: no sales/premium/
 * payout buttons, aggregate beneficiaries, named missing documents,
 * sealed state, not-a-will line, encryption-not-configured banner.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));

import DeathInsurancePage from '@/app/lenses/death-insurance/page';

function envelope(over: Record<string, unknown> = {}) {
  return {
    id: 'env_test', title: '',
    beneficiaries: { total: 0, groups: [], people: [] },
    documents: { gathered: 0, total: 0, missing: [], items: [] },
    wishes: { sealed: false, version: 0, versions: [], updatedAt: null, encryptionConfigured: true },
    confirmer: null,
    trigger: { status: 'not-confirmed', recordedAt: null, released: false, delivered: false, note: 'nothing is released or delivered automatically' },
    review: { date: null, reminder: null },
    checklist: { beneficiariesNamed: false, wishesSealed: false, documentsGathered: 0, documentsTotal: 0, reviewDateSet: false, confirmerNamed: false },
    nextStep: "Next, when you're ready: name the people this record is for.",
    audit: [], inheritanceHandoff: null,
    honesty: {
      sealed: 'Your wishes stay sealed. They open only when the recorded trigger is confirmed.',
      notAdvice: 'This is your own record. It is not legal or financial advice.',
      notLegal: 'This is not a will and does not change any insurer beneficiary designation or legal document.',
      noAutoDetect: 'Concord cannot detect or verify a death automatically.',
      moneyOff: 'No sales, pricing, premiums, quotes, or amounts here — this is a planning record.',
    },
    unsurfaced: ['Legacy sparks inheritance pacts — money off'],
    ...over,
  };
}
const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });

beforeEach(() => { lensRun.mockReset(); });

describe('death-insurance Sealed Envelope', () => {
  it('empty plan: honest checklist, honesty lines, no money buttons', async () => {
    lensRun.mockResolvedValue(ok(envelope()));
    const { getByText, getAllByText, queryByRole, findByText } = render(<DeathInsurancePage />);
    expect(await findByText('Your plan at a glance')).toBeInTheDocument();
    expect(getAllByText(/not a will/i).length).toBeGreaterThan(0);
    expect(getByText(/cannot detect or verify a death automatically/i)).toBeInTheDocument();
    expect(getByText('0 beneficiaries in total')).toBeInTheDocument();
    expect(queryByRole('button', { name: /buy|premium|payout|quote|pay/i })).toBeNull();
    expect(lensRun).toHaveBeenCalledWith('insurance', 'envelope-get', {});
  });

  it('populated: aggregate groups, named missing, sealed version, review date agree', async () => {
    lensRun.mockResolvedValue(ok(envelope({
      beneficiaries: {
        total: 4,
        groups: [
          { group: 'Family', count: 3, confirmed: 3, needsCheck: 0 },
          { group: 'Charity', count: 1, confirmed: 0, needsCheck: 1 },
        ],
        people: [],
      },
      documents: { gathered: 1, total: 2, missing: ['Policy document'], items: [] },
      wishes: { sealed: true, version: 2, versions: [{ version: 2, sealedAt: '2026-12-23T00:00:00Z', charCount: 42 }], updatedAt: '2026-12-23T00:00:00Z', encryptionConfigured: true },
      review: { date: '2027-01-15', reminder: null },
      checklist: { beneficiariesNamed: true, wishesSealed: true, documentsGathered: 1, documentsTotal: 2, reviewDateSet: true, confirmerNamed: false },
      nextStep: "Next, when you're ready: add the missing document — Policy document.",
    })));
    const { getByText, findByText, getAllByText } = render(<DeathInsurancePage />);
    expect(await findByText('4 beneficiaries in total')).toBeInTheDocument();
    expect(getByText(/Missing: Policy document/)).toBeInTheDocument();
    expect(getByText(/sealed · version 2/)).toBeInTheDocument();
    expect(getAllByText(/January 15, 2027/).length).toBeGreaterThan(0);
    expect(getByText(/Needs a check/)).toBeInTheDocument();
  });

  it('error state surfaces backend reason with working Retry', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, result: null, error: 'no_actor', message: 'Sign in to see your sealed envelope.' } });
    const { findByText, getByRole } = render(<DeathInsurancePage />);
    expect(await findByText(/Sign in to see your sealed envelope/)).toBeInTheDocument();
    lensRun.mockResolvedValue(ok(envelope()));
    fireEvent.click(getByRole('button', { name: 'Retry' }));
    expect(await findByText('Your plan at a glance')).toBeInTheDocument();
  });

  it('wishes room: encryption-not-configured banner names the env var, seal needs confirm', async () => {
    lensRun.mockResolvedValue(ok(envelope({
      wishes: { sealed: false, version: 0, versions: [], updatedAt: null, encryptionConfigured: false },
    })));
    const { findByText, getByRole, getByLabelText } = render(<DeathInsurancePage />);
    await findByText('Your plan at a glance');
    fireEvent.click(getByRole('button', { name: 'Wishes' }));
    expect(await findByText(/CONCORD_ENVELOPE_ENCRYPTION_KEY/)).toBeInTheDocument();
    fireEvent.change(getByLabelText('Your wishes'), { target: { value: 'TEST fake wishes' } });
    expect(getByRole('button', { name: 'Seal my wishes' })).toBeDisabled();
  });

  it('seal flow sends confirm:true and shows sealed notice', async () => {
    const sealed = envelope({
      wishes: { sealed: true, version: 1, versions: [{ version: 1, sealedAt: '2026-12-23T00:00:00Z', charCount: 16 }], updatedAt: '2026-12-23T00:00:00Z', encryptionConfigured: true },
      checklist: { beneficiariesNamed: false, wishesSealed: true, documentsGathered: 0, documentsTotal: 0, reviewDateSet: false, confirmerNamed: false },
    });
    lensRun.mockImplementation(async (_d: string, action: string) =>
      action === 'envelope-wishes-seal' ? ok(sealed) : ok(envelope()));
    const { findByText, getByRole, getByLabelText } = render(<DeathInsurancePage />);
    await findByText('Your plan at a glance');
    fireEvent.click(getByRole('button', { name: 'Wishes' }));
    fireEvent.change(getByLabelText('Your wishes'), { target: { value: 'TEST fake wishes' } });
    fireEvent.click(getByLabelText(/encrypted before storage, and sealing a new version/));
    fireEvent.click(getByRole('button', { name: 'Seal my wishes' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('insurance', 'envelope-wishes-seal', { text: 'TEST fake wishes', confirm: true }));
    expect(await findByText(/encrypted before storage\./)).toBeInTheDocument();
  });
});
