// Studio gets the full-bleed layout: no universal toolbar and, since the
// data-tier label was dropped from real-data lenses (owner, 2026-12-22), no
// tier chip and no empty header row left where it used to sit.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ pathname: '/lenses/studio', diegetic: false }));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/useDiegetic', () => ({ useDiegetic: () => state.diegetic }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => undefined }));
vi.mock('@/components/common/LensErrorBoundary', () => ({
  LensErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/RepairBoundary', () => ({
  RepairBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/lens/LensStateProvider', () => ({
  LensStateProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/LensToolbar', () => ({ LensToolbar: () => <div data-testid="toolbar" /> }));
vi.mock('@/components/common/CoreLensNav', () => ({ CoreLensNav: () => null }));
vi.mock('@/components/common/DestinationNav', () => ({ DestinationNav: () => null }));
vi.mock('@/components/common/HostLensNav', () => ({ HostLensNav: () => null }));
vi.mock('@/components/conkay/ConKayOverlay', () => ({ ConKayOverlay: () => null }));
vi.mock('@/components/panels/GlobalPanelHost', () => ({ GlobalPanelHost: () => null }));
vi.mock('@/components/panels/CrossMountedPanels', () => ({ CrossMountedPanels: () => null }));
vi.mock('@/components/common/QuickCapture', () => ({ QuickCapture: () => null }));
vi.mock('@/components/common/ActivityTimeline', () => ({ ActivityTimeline: () => null }));
vi.mock('@/components/common/CrossDomainConnections', () => ({ CrossDomainConnections: () => null }));
vi.mock('@/components/common/DomainAssistant', () => ({ default: () => null }));

import { LensChrome } from '@/components/lens/LensChrome';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { getLensManifest } from '@/lib/lenses/manifest';

const tierBadges = () => screen.queryAllByLabelText(/^Data tier:/);

// A working page that, like many lens pages, mounts its own per-page badge.
function PageWithOwnBadge({ lens }: { lens: string }) {
  return (
    <main data-testid="page">
      <DepthBadge lensId={lens} />
    </main>
  );
}

describe('Studio full-bleed layout (rendered)', () => {
  beforeEach(() => {
    state.pathname = '/lenses/studio';
    state.diegetic = false;
  });

  it('manifest tier for studio is still recorded as REAL_LIVE', () => {
    expect(getLensManifest('studio')?.dataTier).toBe('REAL_LIVE');
  });

  for (const path of ['/lenses/studio', '/lenses/studio/some/deep/route']) {
    it(`${path} starts with the page itself: no chip, toolbar or empty row`, () => {
      state.pathname = path;
      render(<LensChrome><PageWithOwnBadge lens="studio" /></LensChrome>);
      expect(tierBadges()).toHaveLength(0);
      expect(screen.queryByTestId('toolbar')).toBeNull();
      const wrap = screen.getByTestId('page').parentElement!;
      expect(wrap.previousElementSibling).toBeNull();
    });
  }

  it('an ordinary lens keeps the toolbar', () => {
    state.pathname = '/lenses/finance';
    render(<LensChrome><PageWithOwnBadge lens="finance" /></LensChrome>);
    expect(tierBadges()).toHaveLength(0);
    expect(screen.getByTestId('toolbar')).toBeTruthy();
  });
});
