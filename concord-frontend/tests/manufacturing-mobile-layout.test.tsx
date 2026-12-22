/**
 * Manufacturing at 390px (was FIX-manufacturing-004, which pinned the old page).
 *
 * The page is now one place in the Operations app. The same promises hold in
 * the new shape: (1) the selected view leads the page, with no always-on
 * Industry Wire or stat cards above it; the four places are ONE strip at the
 * top, not a second tab bar; (2) the page header carries the new-work-order
 * action, never a floating button; (3) the Actions bench header still wraps so
 * its badge cannot crowd the title.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => <div>industry wire</div> }));
vi.mock('@/components/operations/BoardView', () => ({ BoardView: () => <div>make board</div>, default: () => null }));
vi.mock('next/font/google', () => { const f = () => () => ({ variable: '--f', className: 'f' }); return { Archivo_Narrow: f(), Archivo: f(), Space_Mono: f() }; });
vi.mock('@/components/manufacturing/ManufacturingFeed', () => ({ ManufacturingFeed: () => null }));
vi.mock('@/components/manufacturing/ManufacturingActionPanel', () => ({ ManufacturingActionPanel: () => <div>action bench</div> }));
vi.mock('@/components/manufacturing/ShopFloorToolsPanel', () => ({ ShopFloorToolsPanel: () => null }));
vi.mock('@/components/manufacturing/OEEDashboard', () => ({ default: () => <div>oee dashboard</div> }));
vi.mock('@/components/manufacturing/WorkOrderBoard', () => ({ default: () => <div>work order board</div> }));
vi.mock('@/components/manufacturing/QualitySPC', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/ShopFloorSuite', () => ({ default: () => <div>shop floor suite</div> }));
vi.mock('@/components/manufacturing/BomEditor', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/MrpPanel', () => ({ default: () => null }));
vi.mock('@/components/logistics/ShipmentsPanel', () => ({ default: () => null }));
vi.mock('@/components/logistics/WarehouseInventory', () => ({ default: () => null }));
vi.mock('@/components/logistics/ShipmentTracker', () => ({ default: () => null }));
vi.mock('@/components/logistics/RouteOptimizer', () => ({ default: () => null }));
vi.mock('@/components/logistics/FleetVehiclesPanel', () => ({ default: () => null }));
vi.mock('@/components/logistics/ComplianceReportsPanel', () => ({ ComplianceReportsPanel: () => null }));
vi.mock('@/components/logistics/DashboardKpisPanel', () => ({ DashboardKpisPanel: () => null, useDashboardSummary: () => ({ data: null, isLoading: true }) }));
vi.mock('@/components/logistics/FleetMapPanel', () => ({ FleetMapPanel: () => null }));
vi.mock('@/components/logistics/ActivityFeedPanel', () => ({ ActivityFeedPanel: () => null }));
vi.mock('@/components/logistics/TmsWorkbenchPanel', () => ({ TmsWorkbenchPanel: () => null }));
vi.mock('@/components/logistics/VisibilityPanel', () => ({ VisibilityPanel: () => null }));
vi.mock('@/components/logistics/LogisticsChatter', () => ({ LogisticsChatter: () => null }));
vi.mock('@/components/supplychain/SupplyChainOverview', () => ({ SupplyChainOverview: () => null }));
vi.mock('@/components/supplychain/SupplyChainPlanner', () => ({ SupplyChainPlanner: () => null }));
vi.mock('@/components/supplychain/SupplyChainActionPanel', () => ({ SupplyChainActionPanel: () => null }));
vi.mock('@/components/supplychain/SupplyChainFeed', () => ({ SupplyChainFeed: () => null }));
vi.mock('@/components/supplychain/OrgCollabPanel', () => ({ OrgCollabPanel: () => null }));
vi.mock('@/lib/community/CommunityRedditSlot', () => ({
  CommunityRedditSlot: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ data: null, latestData: null, insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: { get: vi.fn(), post: vi.fn() },
  apiHelpers: {},
}));

import ManufacturingLensPage from '@/app/lenses/manufacturing/page';
import { PipingProvider } from '@/components/panel-polish';

describe('Manufacturing at 390px, as a place in the Operations app', () => {
  it('opens on Make with the board leading, the four places as one strip, and the action in the header', () => {
    const { container } = render(<ManufacturingLensPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Make');
    expect(screen.getByText('make board')).toBeTruthy();
    expect(screen.queryByText('industry wire')).toBeNull();
    const rails = container.querySelectorAll('nav.db-rail');
    expect(rails.length).toBe(1);
    const header = container.querySelector('.db-head');
    expect(header!.textContent).toContain('New work order');
    expect(container.querySelector('[class*="fixed"]')).toBeNull();
  });

  it('switching to Machines replaces the board in the lead slot', () => {
    render(<ManufacturingLensPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Machines' }));
    expect(screen.getByText('oee dashboard')).toBeTruthy();
    expect(screen.getByText('make board').closest('[hidden]')).not.toBeNull();
  });
});

describe('FIX-manufacturing-004 — Actions bench header', () => {
  it('wraps so the badge cannot crowd the title', async () => {
    const { ManufacturingActionPanel } = await vi.importActual<typeof import('@/components/manufacturing/ManufacturingActionPanel')>(
      '@/components/manufacturing/ManufacturingActionPanel',
    );
    render(
      <PipingProvider>
        <ManufacturingActionPanel />
      </PipingProvider>,
    );
    const title = screen.getByText('Shop-floor bench');
    const header = title.closest('header');
    expect(header).toBeTruthy();
    expect(header!.className).toContain('flex-wrap');
  });
});
