/**
 * Death Insurance page — Sealed Envelope shell contract.
 * Page mounts LensShell + SealedEnvelope, which reads
 * insurance.envelope-get. Legacy pact panels are unmounted (money off);
 * this pins rooms render once and the plan hero appears from real data.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: React.PropsWithChildren) =>
    React.createElement('div', { 'data-testid': 'lens-shell' }, children),
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));

import DeathInsurancePage from '@/app/lenses/death-insurance/page';

const emptyEnvelope = {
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
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: emptyEnvelope, error: null } });
});

describe('DeathInsuranceLensPage (Sealed Envelope)', () => {
  it('renders plan hero and each room once', async () => {
    render(<DeathInsurancePage />);
    expect(await screen.findByText('Your plan at a glance')).toBeInTheDocument();
    for (const room of ['Plan', 'Beneficiaries', 'Documents', 'Wishes', 'Review']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(lensRun).toHaveBeenCalledWith('insurance', 'envelope-get', {});
  });

  it('room navigation reaches wishes seal surface with no payout UI', async () => {
    render(<DeathInsurancePage />);
    await screen.findByText('Your plan at a glance');
    fireEvent.click(screen.getByRole('button', { name: 'Wishes' }));
    expect(await screen.findByLabelText('Your wishes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /payout|premium|buy|quote/i })).toBeNull();
    expect(screen.getByText(/cannot detect or verify a death automatically/i)).toBeInTheDocument();
  });
});
