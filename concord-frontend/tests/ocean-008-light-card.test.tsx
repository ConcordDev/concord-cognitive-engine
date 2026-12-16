// FIX-ocean-008 pin — the Tide Predictions card follows the
// theme. Its section sat on a fixed bg-[#111] panel while the
// heading's text-white flipped dark in Light theme, leaving
// the heading at 1.07:1. Ocean page panels now use lattice
// theme tokens so Light theme gets a light palette.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/api/client', () => ({
  lensRun: async () => ({ data: { ok: true, result: { spots: [] }, error: null } }),
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ tabs, onTab, children }: { tabs: Array<{ id: string; label: string }>; onTab: (id: string) => void; children: React.ReactNode }) => (
    <div>
      {tabs.map((t) => <button key={t.id} onClick={() => onTab(t.id)}>{t.label}</button>)}
      {children}
    </div>
  ),
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: () => null }));
vi.mock('@/components/feeds/LensFeedPanel', () => ({ LensFeedPanel: () => null }));
vi.mock('@/components/wiki/WikipediaSearchPanel', () => ({ WikipediaSearchPanel: () => null }));
vi.mock('@/components/ocean/TidePredictions', () => ({ TidePredictions: () => <div>tide-predictions-marker</div> }));
vi.mock('@/components/ocean/TideActionStack', () => ({ TideActionStack: () => null }));
vi.mock('@/components/ocean/NoaaStationExplorer', () => ({ NoaaStationExplorer: () => null }));
vi.mock('@/components/ocean/WaveEcosystemPanel', () => ({ WaveEcosystemPanel: () => null }));
vi.mock('@/components/ocean/TidalSalinityPanel', () => ({ TidalSalinityPanel: () => null }));
vi.mock('@/components/ocean/SpotLog', () => ({ SpotLog: () => null }));
vi.mock('@/components/ocean/LiveMarinePanel', () => ({ LiveMarinePanel: () => null }));
vi.mock('@/components/ocean/NoaaTidesPanel', () => ({ NoaaTidesPanel: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null, insights: null }) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/common/MapView', () => ({ default: () => null }));

import OceanLensPage from '@/app/lenses/ocean/page';

describe('FIX-ocean-008 — Tide Predictions card follows the theme', () => {
  it('the card section uses lattice theme tokens, not a fixed dark panel', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <OceanLensPage />
      </QueryClientProvider>,
    );
    const marker = await screen.findByText('tide-predictions-marker');
    const section = marker.closest('section');
    expect(section).toBeTruthy();
    expect(section?.className).toContain('bg-lattice-surface');
    expect(section?.className).toContain('border-lattice-border');
    expect(container.innerHTML).not.toContain('bg-[#111]');
  });
});
