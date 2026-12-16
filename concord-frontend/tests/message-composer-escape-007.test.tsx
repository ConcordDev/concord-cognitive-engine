/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-message-007 (composer leg; the Labels hint leg was already
 * cured at walk time) — Escape did nothing in the Mail composer: it
 * stayed open with focus in the body, and Cancel was the only way
 * out. Escape now does exactly what Cancel does — closes the
 * composer and keeps the draft (recipient/body state untouched, so
 * reopening shows the text again), the ticket's "Esc closes, with
 * draft kept" branch. On the pristine panel Escape leaves the
 * composer open and this test fails.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  api: {
    get: vi.fn(async () => ({ data: { conversations: [] } })),
    post: vi.fn(async () => ({ data: {} })),
  },
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useArtifacts: () => ({ data: [], isLoading: false }),
  useCreateArtifact: () => ({ mutateAsync: vi.fn(async () => ({})) }),
}));
vi.mock('react-virtuoso', () => ({ Virtuoso: () => null }));
vi.mock('@/components/message/RecipientSearchInput', () => ({
  RecipientSearchInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="Recipient" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('@/components/message/ThreadLabelBar', () => ({ ThreadLabelBar: () => null }));
vi.mock('@/components/message/InboxShell', () => ({
  InboxShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { InboxPanel, requestMessageCompose } from '@/components/message/InboxPanel';

describe('FIX-message-007 — Escape closes the Mail composer, draft kept', () => {
  it('opens, takes a draft, closes on Escape, and reopens with the draft intact', async () => {
    requestMessageCompose();
    render(<InboxPanel />);
    const body = await screen.findByLabelText('Message body');
    fireEvent.change(body, { target: { value: 'draft text that must survive' } });
    expect(screen.getByText('New message')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('Message body')).toBeNull();
    expect(screen.queryByText('New message')).toBeNull();

    requestMessageCompose();
    const reopened = await screen.findByLabelText('Message body');
    expect((reopened as HTMLTextAreaElement).value).toBe('draft text that must survive');
  });

  it('Escape with no composer open changes nothing', async () => {
    render(<InboxPanel />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('Message body')).toBeNull();
  });
});
