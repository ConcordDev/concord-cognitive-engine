// FIX-mail-017, field leg (CB-1451) — the send-time refusal in
// mail-amount-fields.test.tsx is not reachable while Send is disabled
// (no recipient/subject yet), and the CB-1451 hand-walk found '-1',
// 'abc' and 999999999 sitting in the SEND CC (GIFT) field with no
// message at all — while the draft autosave silently mapped the
// invalid text to 0. Now: the field flags invalid text as it is typed,
// and an invalid amount is never autosaved as a coerced value.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const playerMail = vi.fn((action: string) => {
  if (action === 'send') return Promise.resolve({ ok: true, id: 'mail_test1' });
  // A draft carrying a subject gives the autosave test a deterministic
  // hydration signal (the field fills only once draft-get resolves).
  if (action === 'draft-get') return Promise.resolve({ ok: true, draft: { subject: 'Draft subject' } });
  return Promise.resolve({ ok: true });
});
vi.mock('@/components/mail/playerMail', () => ({
  playerMail: (action: string, input?: unknown) => playerMail(action, input),
  sendFailureText: () => 'Send failed.',
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(), delete: vi.fn() },
}));
vi.mock('@/components/message/RecipientSearchInput', () => ({
  RecipientSearchInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
    React.createElement('input', {
      'aria-label': 'Recipient',
      value,
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
    }),
}));
vi.mock('@/components/dtu/DTUPickerModal', () => ({ DTUPickerModal: () => null }));
vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  motion: new Proxy({}, { get: () => ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children) }),
}));

import { ComposeMailPanel } from '@/components/mail/ComposeMailPanel';

function draftSaveCalls() {
  return playerMail.mock.calls.filter((c) => c[0] === 'draft-save');
}

describe('player-mail amount fields — live validation (FIX-mail-017 field leg)', () => {
  beforeEach(() => { playerMail.mockClear(); });

  it('flags -1, abc and 999999999 in the gift field as typed — no Send press needed', async () => {
    const view = render(<ComposeMailPanel onSent={() => {}} />);
    const gift = view.getByLabelText(/Send CC \(gift\)/) as HTMLInputElement;

    for (const bad of ['-1', 'abc', '999999999']) {
      fireEvent.change(gift, { target: { value: bad } });
      await waitFor(() => expect(view.getByRole('alert').textContent)
        .toContain('Gift amount must be a number from 0 to 1,000,000 CC.'));
      expect(gift.getAttribute('aria-invalid')).toBe('true');
      expect(gift.value).toBe(bad); // text is flagged, never rewritten
    }

    fireEvent.change(gift, { target: { value: '25' } });
    await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
    expect(gift.getAttribute('aria-invalid')).toBe('false');
  });

  it('flags an invalid COD amount with the COD message', async () => {
    const view = render(<ComposeMailPanel onSent={() => {}} />);
    const cod = view.getByLabelText(/COD \(recipient pays\)/) as HTMLInputElement;
    fireEvent.change(cod, { target: { value: '-5' } });
    await waitFor(() => expect(view.getByRole('alert').textContent)
      .toContain('COD amount must be a number from 0 to 1,000,000 CC.'));
  });

  it('never autosaves a draft while an amount is invalid; resumes when fixed', async () => {
    const view = render(<ComposeMailPanel onSent={() => {}} />);
    const gift = view.getByLabelText(/Send CC \(gift\)/) as HTMLInputElement;
    // Wait for draft hydration (the mocked draft fills the subject),
    // then prove autosave is live: a benign subject change must
    // produce a draft-save. (Without this, a not-yet-hydrated panel
    // would make the invalid-amount assertion pass vacuously.)
    const subject = view.getByLabelText(/Subject/) as HTMLInputElement;
    await waitFor(() => expect(subject.value).toBe('Draft subject'));
    fireEvent.change(subject, { target: { value: 'Hi' } });
    await waitFor(() => expect(draftSaveCalls().length).toBeGreaterThan(0));
    playerMail.mockClear();

    fireEvent.change(gift, { target: { value: 'abc' } });
    await new Promise((r) => setTimeout(r, 1200));
    expect(draftSaveCalls()).toHaveLength(0);

    fireEvent.change(gift, { target: { value: '10' } });
    await waitFor(() => expect(draftSaveCalls().length).toBeGreaterThan(0));
    const saved = draftSaveCalls()[0][1] as { attachmentCc: number };
    expect(saved.attachmentCc).toBe(10);
  });
});
