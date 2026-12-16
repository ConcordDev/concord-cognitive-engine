/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-goals-004 — B6's live walk at 390×844 (2026-11-29, builder06;
 * evidence-goals.json / evidence-goals2.json) filed two legs. At build
 * time they separate:
 *
 * (1) THE BUILDABLE LEG — the panel's "New goal" action is
 *     position:fixed with DESKTOP placement (bottom-8 right-8) at
 *     every width. At 390px the MobileNav (fixed bottom-0, z-50,
 *     top measured at y 787) covers the button's lower strip and
 *     intercepts its pointer events, and the Help launcher crowds
 *     its right edge. The fix gives the button the NorthStarFrame
 *     CTA's mobile geometry — bottom calc(4rem + safe-area),
 *     right 4.75rem (left of Help), icon-collapsed below sm with
 *     the label kept as the accessible name, desktop placement
 *     returning from md/lg. Pinned here as the class wiring on the
 *     rendered button: on the pristine panel the button carries
 *     the bare bottom-8/right-8 tokens and no calc placement.
 *
 * (2) THE CORRECTED LEG (no build; B6's dossier NOTE carries it) —
 *     the form's Cancel read as unreachable because the walk
 *     scrolled the WINDOW (window.scrollTo), which never scrolls
 *     in this shell: AppShell's <main> is the scroll container
 *     (overflow-auto, .mobile-nav-pad = 4rem + safe-area of bottom
 *     clearance below md) and the panel adds pb-24, with Cancel
 *     mid-flow above the goal list — container scrolling places
 *     it clear of the nav. The re-walk scrolls <main>, not the
 *     window.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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

import { GoalsListPanel } from '@/components/goals/GoalsListPanel';

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <GoalsListPanel />
    </QueryClientProvider>,
  );
}

describe('FIX-goals-004 — the New goal fixed button clears the mobile chrome', () => {
  it('carries the frame CTA mobile geometry instead of the desktop placement at base width', () => {
    renderPanel();
    const btn = screen.getByRole('button', { name: 'New goal' });
    const tokens = btn.className.split(/\s+/);
    expect(btn.className).toContain('bottom-[calc(4rem+env(safe-area-inset-bottom,0px))]');
    expect(btn.className).toContain('right-[4.75rem]');
    expect(btn.className).toContain('md:bottom-8');
    expect(btn.className).toContain('lg:right-8');
    // the bare desktop tokens no longer govern the base (phone) width
    expect(tokens).not.toContain('bottom-8');
    expect(tokens).not.toContain('right-8');
  });

  it('collapses to its icon below sm while keeping "New goal" as the accessible name', () => {
    renderPanel();
    const btn = screen.getByRole('button', { name: 'New goal' });
    expect(btn.getAttribute('aria-label')).toBe('New goal');
    const label = btn.querySelector('span');
    expect(label).toBeTruthy();
    expect(label!.className).toContain('hidden');
    expect(label!.className).toContain('sm:inline');
    expect(label!.textContent).toBe('New goal');
  });
});
