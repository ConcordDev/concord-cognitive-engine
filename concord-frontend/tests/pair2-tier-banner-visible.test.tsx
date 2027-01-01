// No lens carries a data-tier label (owner, 2026-12-22 and 2026-12-31): no
// "Live" chip, no "Simulated" strip. Renders the real layout, badge and manifest.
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

import { LensChrome } from '@/components/lens/LensChrome';
import { DepthBadge } from '@/components/lens/DepthBadge';

// A working page that, like many lens pages, mounts its own per-page badge.
function PageWithOwnBadge({ lens }: { lens: string }) {
  return (
    <main data-testid="page">
      <DepthBadge lensId={lens} />
    </main>
  );
}

describe('data-tier label: no lens carries one', () => {
  beforeEach(() => {
    state.diegetic = false;
  });

  for (const lens of ['lfg', 'sub-worlds', 'suffering', 'finance', 'paper', 'studio', 'careers', 'sim', 'game-design', 'expedition-journal']) {
    it(`${lens}: shows no tier chip, bar or "Simulated" words`, () => {
      state.pathname = `/lenses/${lens}`;
      render(<LensChrome><PageWithOwnBadge lens={lens} /></LensChrome>);
      expect(screen.getByTestId('page')).toBeTruthy();
      expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
      expect(screen.queryByLabelText(/^Data tier/)).toBeNull();
      expect(document.body.textContent).not.toMatch(/Simulated|Not real data/);
    });
  }

  it('an unaudited lens (no tier info) renders no banner', () => {
    state.pathname = '/lenses/not-a-lens';
    render(<LensChrome><div data-testid="page" /></LensChrome>);
    expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
  });

  it('diegetic (in-world) layout stays chrome-less: no banner', () => {
    state.pathname = '/lenses/careers';
    state.diegetic = true;
    render(<LensChrome><div data-testid="page" /></LensChrome>);
    expect(screen.queryByTestId('depth-tier-banner')).toBeNull();
  });
});
