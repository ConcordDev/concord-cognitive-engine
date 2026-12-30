import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Modal } from '@/components/common/Modal';
import { SkipLink } from '@/components/common/SkipLink';
import { shelfTabs } from '@/components/common/ShelfAppNav';
import { installOverlayKeyboard } from '@/lib/a11y/overlay-keyboard';
import { LENS_REGISTRY, getLensById } from '@/lib/lens-registry';
import { SHELF, getShelfApp, shelfHref } from '@/lib/shell/shelf';

// CouncilChamber's surrounding panels and data hooks have their own tests;
// stub them (as in council-004-escape) so the chamber itself can render.
vi.mock('framer-motion', () => ({ motion: { div: 'div' } }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'tester', username: 'Tester' } }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({
  CrossLensRecentsPanel: () => null,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/council/CouncilVoices', () => ({ CouncilVoices: () => null }));
vi.mock('@/components/council/CouncilActionPanel', () => ({
  CouncilActionPanel: () => null,
}));
vi.mock('@/components/council/MeetingsWorkspace', () => ({ MeetingsWorkspace: () => null }));
vi.mock('@/components/council/DecisionArchive', () => ({ DecisionArchive: () => null }));
vi.mock('@/components/council/CouncilTheaterPanel', () => ({ default: () => null }));
vi.mock('@/components/emergent/GovernanceVotingPanel', () => ({
  GovernanceVotingPanel: () => null,
}));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/entity/EntityCard', () => ({ EntityCard: () => null }));
vi.mock('@/components/mobile/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isError: false, error: null, refetch: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => vi.fn(),
}));
vi.mock('@/lib/council/council-audit', () => ({
  buildBudgetSimulationInput: () => ({}),
  computeProcessCompleteness: () => ({}),
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: async () => ({ data: {} }) },
  apiHelpers: { council: { reviewGlobal: async () => ({ data: {} }) } },
  lensRun: async () => ({ data: { ok: true, result: {} } }),
}));
vi.mock('@/lib/dtu/list-pages', () => ({ loadCouncilDtus: async () => [] }));
vi.mock('@/components/chat/claudeCleanGreeting', () => ({
  titleCaseDisplayName: (s: string) => s || '',
}));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({
    latestData: null,
    alerts: [],
    insights: [],
    isLive: false,
    lastUpdated: null,
  }),
}));

import CouncilChamber from '@/components/council/CouncilChamber';

describe('skip links', () => {
  it('moves focus to its target instead of only scrolling', () => {
    render(
      <>
        <SkipLink targetId="example-content">Skip to example content</SkipLink>
        <div id="example-content" tabIndex={-1}>Content</div>
      </>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Skip to example content' }));
    expect(document.activeElement).toBe(document.getElementById('example-content'));
  });

  // A skip link rendered after the content, or pointing at an id that does
  // not exist, is a dead keyboard control. These pages each carry one.
  const pages: [string, string][] = [
    ['app/lenses/analytics/page.tsx', 'analytics-skip'],
    ['app/lenses/anon/page.tsx', 'anon-skip'],
    ['app/lenses/inference/page.tsx', 'inference-skip'],
    ['app/lenses/markets/page.tsx', 'markets-skip'],
    ['app/lenses/questmarket/page.tsx', 'questmarket-skip'],
    ['app/lenses/urban-planning/page.tsx', 'urban-planning-skip'],
    ['components/council/CouncilChamber.tsx', 'council-skip'],
    ['components/sim/SimConsole.tsx', 'sim-skip'],
  ];
  it.each(pages)('%s skip link precedes an existing focusable target', (file, id) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    const linkAt = source.indexOf(`targetId="${id}"`);
    const targetAt = source.indexOf(`id="${id}"`);
    expect(linkAt, `${file} renders a skip link to #${id}`).toBeGreaterThan(-1);
    expect(targetAt, `${file} renders the #${id} target`).toBeGreaterThan(-1);
    expect(linkAt).toBeLessThan(targetAt);
    expect(source.slice(targetAt, targetAt + 200)).toContain('tabIndex={-1}');
  });
});

describe('Modal keyboard behaviour', () => {
  it('keeps the backdrop out of the tab order', () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Example">
        <button type="button">Inside</button>
      </Modal>,
    );
    const backdrop = document.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    expect(backdrop).not.toHaveAttribute('tabindex');
    expect(backdrop).not.toHaveAttribute('role', 'button');
  });

  it('does not steal focus back when the close handler identity changes', () => {
    // The opener must hold focus before the dialog opens: that is the
    // element a cleanup keyed on onClose would restore focus to. Opening
    // already-open captures <body> instead and cannot catch the steal.
    const { rerender } = render(
      <>
        <button type="button">Opener</button>
        <Modal isOpen={false} onClose={() => {}} title="Example">
          <input aria-label="Name" />
        </Modal>
      </>,
    );
    const opener = screen.getByRole('button', { name: 'Opener' });
    opener.focus();
    expect(document.activeElement).toBe(opener);
    rerender(
      <>
        <button type="button">Opener</button>
        <Modal isOpen onClose={() => {}} title="Example">
          <input aria-label="Name" />
        </Modal>
      </>,
    );
    const input = screen.getByLabelText('Name');
    input.focus();
    expect(document.activeElement).toBe(input);
    // Callers pass inline handlers, so identity changes on re-render.
    rerender(
      <>
        <button type="button">Opener</button>
        <Modal isOpen onClose={() => {}} title="Example">
          <input aria-label="Name" />
        </Modal>
      </>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(document.body.style.overflow).toBe('hidden');
  });
});

describe('lens registry reachability', () => {
  it('registers every shelf app and folded page', () => {
    const known = new Set(LENS_REGISTRY.map((lens) => lens.id));
    const missing = SHELF.flatMap((app) => [app.id, ...app.folds]).filter((id) => !known.has(id));
    expect(missing).toEqual([]);
  });

  it('keeps the council entry reachable from the shelf and its workspace tabs', () => {
    const council = getShelfApp('council');
    expect(council).toBeDefined();
    expect(shelfHref(council!)).toBe('/lenses/council');
    expect(getLensById('council')?.path).toBe('/lenses/council');
    const nav = shelfTabs('council');
    expect(nav?.tabs.map((tab) => tab.path)).toEqual([
      '/lenses/council',
      '/lenses/alliance',
      '/lenses/vote',
    ]);
  });
});

describe('council dialogs', () => {
  it('exposes each council form as a modal dialog, not a clickable panel', () => {
    const source = readFileSync(
      join(process.cwd(), 'components/council/CouncilChamber.tsx'),
      'utf8',
    );
    expect(source.match(/modalPanel[^\n]*role="dialog" aria-modal="true"/g)).toHaveLength(4);
    expect(source).not.toMatch(/modal(?:Backdrop|Panel)[^\n]*role="button"/);
  });

  it('moves focus into the Create Committee form and Escape closes it', () => {
    // AppShell installs this handler in the real shell; do the same here
    // so Escape reaches the dialog's Close control.
    const uninstall = installOverlayKeyboard();
    try {
      render(<CouncilChamber />);
      const nav = screen.getByRole('navigation', { name: 'Council views' });
      fireEvent.click(within(nav).getByRole('button', { name: 'Stakeholders' }));
      const trigger = screen.getByRole('button', { name: /New Committee/ });
      trigger.focus();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      const nameInput = screen.getByLabelText('Committee Name');
      expect(document.activeElement).toBe(nameInput);
      const dialog = screen.getByRole('dialog', { name: 'Create Committee' });
      expect(dialog.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
      expect(screen.queryByRole('dialog', { name: 'Create Committee' })).toBeNull();
    } finally {
      uninstall();
    }
  });

  it('disables Call Vote instead of silently doing nothing', () => {
    const source = readFileSync(
      join(process.cwd(), 'components/council/CouncilChamber.tsx'),
      'utf8',
    );
    expect(source).toContain(
      "disabled={!proposals.some((p) => p.status === 'discussion')}",
    );
  });
});
