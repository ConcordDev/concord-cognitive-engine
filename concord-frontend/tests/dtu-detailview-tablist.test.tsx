// FIX-dtus-002 (return): arrow keys move between the DTUDetailView tabs.
// The modal cure (PR #3058) landed but is unmounted; the mounted detail
// surface — DTUDetailView, via WorkbenchPanel / BridgeDtuModal — carried
// the same three tabs as plain buttons with no tablist semantics.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { KeyboardProvider } from '@/lib/keyboard';
import { WorkspaceBusProvider } from '@/components/workspace-bus';

// Same stubs as the existing DTUDetailView tests: the badge/panel tree is
// irrelevant to the tablist under test.
vi.mock('@/components/dtu/DTUIntegrityBadge', () => ({ DTUIntegrityBadge: () => null }));
vi.mock('@/components/dtu/ProvenanceBadge', () => ({ ProvenanceBadge: () => null }));
vi.mock('@/components/dtu/ProvenanceTrail', () => ({ ProvenanceTrail: () => null }));
vi.mock('@/components/dtu/DownstreamBadge', () => ({ DownstreamBadge: () => null }));
vi.mock('@/components/artifact/ArtifactRenderer', () => ({ ArtifactRenderer: () => null }));
vi.mock('@/components/platform/ScopeControls', () => ({ ScopeBadge: () => null }));
vi.mock('@/components/scope/PromoteDialog', () => ({ PromoteDialog: () => null }));
vi.mock('@/hooks/useOfflineFirst', () => ({
  useOfflineFirstDTU: () => ({ data: null, loading: false, source: 'server', stale: false }),
}));

const { sampleDtu } = vi.hoisted(() => ({
  sampleDtu: {
    id: 'dtu-42',
    title: 'Q3 Revenue Forecast',
    summary: 'A forecast DTU.',
    tier: 'regular',
    domain: 'finance',
    source: 'user',
    timestamp: new Date().toISOString(),
    ownerId: 'u1',
    tags: ['finance'],
    meta: {},
  },
}));

vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    dtus: {
      get: vi.fn().mockResolvedValue({ data: { dtu: sampleDtu } }),
      lineage: vi.fn().mockResolvedValue({ data: { ok: true } }),
    },
    economy: {
      royaltyCascade: vi.fn().mockResolvedValue({ data: { ok: true, totalEarned: 0, totalTransactions: 0, ancestors: [], descendantCount: 0 } }),
    },
  },
  api: {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

import { DTUDetailView } from '@/components/dtu/DTUDetailView';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <KeyboardProvider>
        <WorkspaceBusProvider>{ui}</WorkspaceBusProvider>
      </KeyboardProvider>
    </QueryClientProvider>
  );
}

describe('DTUDetailView tablist (FIX-dtus-002 return)', () => {
  it('ArrowRight moves from Content to Lineage and selects it', async () => {
    renderWithProviders(<DTUDetailView dtuId="dtu-42" onClose={() => {}} />);
    await screen.findByRole('link', { name: /Open in ConKay/ });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Content', 'Lineage', 'Metadata']);
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Lineage' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Lineage' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Lineage' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true');
  });

  it('FIX-dtus-002 double-step: an ArrowRight the app-wide handler already claimed must not move the tab again', async () => {
    renderWithProviders(<DTUDetailView dtuId="dtu-42" onClose={() => {}} />);
    await screen.findByRole('link', { name: /Open in ConKay/ });
    const tabs = screen.getAllByRole('tab');
    const selected = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected).toBeTruthy();
    selected!.focus();
    // Live, AppShell's document-level overlay keyboard (lib/a11y/
    // overlay-keyboard) preventDefaults the keydown when it steps a
    // tablist (focus + click). The page handler must stand down on an
    // already-claimed key, or the same press steps twice (Content ->
    // Lineage -> Metadata). The full live ordering cannot be reproduced
    // under test — the act environment queues the overlay's click-driven
    // setActive until the dispatch returns, hiding the mid-press flush
    // that causes the second step — so this pins the guard directly with
    // a pre-claimed key: on pre-fix bytes the page handler ignores the
    // flag and moves; on cured bytes it stands down and the tab stays.
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    ev.preventDefault();
    selected!.dispatchEvent(ev);
    await act(async () => {});
    expect(selected!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(selected!);
  });
});
