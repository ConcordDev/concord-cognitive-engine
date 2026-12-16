/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-goals-007 — "Escape does not close Export menu or inline New
 * goal form (Cancel/outside-click work)". B6's live walk
 * (2026-11-29, builder06; evidence-goals.json) split it: the Export
 * menu DOES close on Escape (shell-side handling), but the inline
 * New goal form stayed open (5 inputs before and after Escape) —
 * the panel registered no keydown handling at all. The fix adds a
 * panel-level Escape handler that does what each surface's own
 * Cancel does, one surface per press, topmost first (delete
 * confirmation → edit form → create form → focus picker). Pinned
 * here for the ticket's own repro (the create form) plus the
 * focus picker, which rides the same handler; the edit and
 * delete-confirmation legs share the code path. On the pristine
 * panel both Escape cases fail — the forms stay open.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    items: [],
    create: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  }),
}));
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: (props: Record<string, unknown>) => <textarea aria-label="draft" {...props} />,
}));
vi.mock('@/components/lens/KeepRecordActions', () => ({ KeepRecordActions: () => null }));
vi.mock('@/components/lens/recordKeep', () => ({ goalKeepRecord: () => null }));

import { GoalsListPanel, GOALS_NEW_EVENT } from '@/components/goals/GoalsListPanel';

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <GoalsListPanel />
    </QueryClientProvider>,
  );
}

describe('FIX-goals-007 — Escape closes the panel inline forms', () => {
  it("Escape closes the New goal create form (the ticket's repro)", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'New goal' }));
    expect(screen.getByLabelText('Goal title')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    // the form leaves through AnimatePresence's exit animation
    await waitFor(() => expect(screen.queryByLabelText('Goal title')).toBeNull());
  });

  it('Escape closes the weekly focus picker', () => {
    renderPanel();
    act(() => {
      window.dispatchEvent(new CustomEvent(GOALS_NEW_EVENT, { detail: { weekly: true } }));
    });
    expect(screen.getByText('Set a weekly focus')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Set a weekly focus')).toBeNull();
  });

  it('Escape with nothing open is a no-op (the form can still be opened after)', () => {
    renderPanel();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'New goal' }));
    expect(screen.getByLabelText('Goal title')).toBeTruthy();
  });
});
