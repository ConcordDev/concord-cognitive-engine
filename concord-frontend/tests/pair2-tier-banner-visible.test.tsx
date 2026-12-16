// Pair 2 banner-bar build — the tier sentence must render as VISIBLE
// text in a banner bar, not only in the DepthBadge pill's hover tooltip
// and aria-label. Evidence: Review 2's batch checks of 2026-12-03
// (sub-worlds · lfg · suffering) each found the pill standing and the
// tier sentence present only in the accessibility layer, with no
// visible banner bar anywhere on the page.
//
// These tests render the real lenses layout (real DepthBadge +
// DepthTierBanner + manifest) and assert the sentence is visible text
// in the banner element. On the pre-fix build there is no banner
// element at all — the caption exists only as a title attribute and an
// aria-label — so every banner assertion here fails.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ pathname: '/lenses/lfg', diegetic: false }));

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

import LensLayout from '@/app/lenses/layout';
import { DepthBadge } from '@/components/lens/DepthBadge';

// A working page that, like many lens pages, mounts its own per-page badge.
function PageWithOwnBadge({ lens }: { lens: string }) {
  return (
    <main data-testid="page">
      <DepthBadge lensId={lens} />
    </main>
  );
}

describe('Pair 2 banner-bar — tier sentence renders as visible banner text', () => {
  beforeEach(() => {
    state.diegetic = false;
  });

  it('lfg: banner bar carries the Live tier sentence as visible text', () => {
    state.pathname = '/lenses/lfg';
    render(<LensLayout><PageWithOwnBadge lens="lfg" /></LensLayout>);
    const banner = screen.getByTestId('depth-tier-banner');
    expect(banner.textContent).toContain('Live.');
    expect(banner.textContent).toContain('Live group requests posted by players');
    expect(banner.textContent).toContain('an empty board means nobody is looking right now');
    // Header position: the banner is not inside the page content, and
    // the per-page badge does not produce a second banner.
    expect(screen.getByTestId('page').contains(banner)).toBe(false);
    expect(screen.queryAllByTestId('depth-tier-banner')).toHaveLength(1);
  });

  it('sub-worlds: banner bar carries the platform-store sentence', () => {
    state.pathname = '/lenses/sub-worlds';
    render(<LensLayout><PageWithOwnBadge lens="sub-worlds" /></LensLayout>);
    const banner = screen.getByTestId('depth-tier-banner');
    expect(banner.textContent).toContain('Live.');
    expect(banner.textContent).toContain('Worlds here are real records in the platform store');
    expect(screen.queryAllByTestId('depth-tier-banner')).toHaveLength(1);
  });

  it('suffering: generic real-data boilerplate gets no bar; the toolbar chip still discloses it', () => {
    state.pathname = '/lenses/suffering';
    render(<LensLayout><PageWithOwnBadge lens="suffering" /></LensLayout>);
    expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
    const chip = screen.getByLabelText(/^Data tier: Real\. Real but static \/ open-access dataset\.$/);
    expect(chip.textContent).toContain('Real');
  });

  it('careers: a simulated lens always shows the bar, so nobody mistakes it for real data', () => {
    state.pathname = '/lenses/careers';
    render(<LensLayout><PageWithOwnBadge lens="careers" /></LensLayout>);
    const banner = screen.getByTestId('depth-tier-banner');
    expect(banner.textContent).toContain('Simulated.');
    expect(banner.textContent).toContain('Not real data.');
  });

  it('an unaudited lens (no tier info) renders no banner', () => {
    state.pathname = '/lenses/not-a-lens';
    render(<LensLayout><div data-testid="page" /></LensLayout>);
    expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
  });

  it('diegetic (in-world) layout stays chrome-less: no banner', () => {
    state.pathname = '/lenses/lfg';
    state.diegetic = true;
    render(<LensLayout><div data-testid="page" /></LensLayout>);
    expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
  });
});
