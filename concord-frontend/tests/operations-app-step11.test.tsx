/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * OperationsApp (The Departure Board): four places, one navigation state, a
 * board whose rows come from the server, a flap that flips only when a refresh
 * returns a different status, a drawer with the record and its history, and
 * place keys through useLensCommand.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

let woStatus = 'queued';
let failWo = false;
const lensRunMock = vi.fn(async (...args: unknown[]) => {
  const a = (typeof args[0] === 'string' ? { domain: args[0], action: args[1], input: args[2] } : args[0]) as { domain: string; action: string };
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  if (a.action === 'work-orders' && failWo) return { data: { ok: false, error: 'Could not load.' } };
  if (a.action === 'work-orders') return ok({ orders: [{ id: 'w1', number: 'WO-1001', product: 'Oak stool', quantity: 50, quantityProduced: 0, status: woStatus, priority: 'high', dueDate: '2027-03-01', released: false }] });
  if (a.action === 'workOrderList') return ok({ workOrders: [{ id: 'p1', poNumber: 'PO-1000', item: 'Oak leg', supplier: 'TEST Supplier', quantity: 200, receivedQty: 0, stage: 'ordered', overdue: false, history: [{ at: 1, stage: 'ordered', by: 'a' }] }] });
  if (a.action === 'shipments-list') return ok({ shipments: [{ id: 's1', reference: 'SH-1001', origin: 'Hull', destination: 'Leeds', status: 'in_transit', statusByHand: true, items: [{ description: 'Stool', quantity: 5 }], checkpoints: [{ at: 1, status: 'in_transit', location: 'Hull' }] }] });
  if (a.action === 'inventory-list') return ok({ items: [{ id: 'i1', sku: 'OAK-LEG', name: 'Oak leg', quantity: 3, allocated: 0, available: 3, reorderPoint: 10, bin: 'A1', unitCost: 3.5 }] });
  return ok({});
});
vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(async () => ({ data: { ok: true, result: {} } })), get: vi.fn(async () => ({ data: {} })), delete: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));
const registered: Array<{ id: string; keys: string; action: () => void }> = [];
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: (cmds: typeof registered) => { registered.length = 0; registered.push(...cmds); } }));
vi.mock('next/font/google', () => { const f = () => () => ({ variable: '--f', className: 'f' }); return { Archivo_Narrow: f(), Archivo: f(), Space_Mono: f() }; });
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null }) }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => null }));
vi.mock('@/lib/community/CommunityRedditSlot', () => ({ CommunityRedditSlot: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/logistics/DashboardKpisPanel', () => ({ DashboardKpisPanel: () => null, useDashboardSummary: () => ({ data: null, isLoading: true }) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/manufacturing/OEEDashboard', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/WorkOrderBoard', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/BomEditor', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/MrpPanel', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/QualitySPC', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/ShopFloorSuite', () => ({ default: () => null }));
vi.mock('@/components/logistics/WarehouseInventory', () => ({ default: () => null }));
vi.mock('@/components/logistics/ShipmentsPanel', () => ({ default: () => null }));
vi.mock('@/components/logistics/ShipmentTracker', () => ({ default: () => null }));
vi.mock('@/components/logistics/RouteOptimizer', () => ({ default: () => null }));
vi.mock('@/components/logistics/FleetVehiclesPanel', () => ({ default: () => null }));
vi.mock('@/components/manufacturing/ShopFloorToolsPanel', () => ({ ShopFloorToolsPanel: () => null }));
vi.mock('@/components/manufacturing/ManufacturingActionPanel', () => ({ ManufacturingActionPanel: () => null }));
vi.mock('@/components/manufacturing/ManufacturingFeed', () => ({ ManufacturingFeed: () => null }));
vi.mock('@/components/logistics/ComplianceReportsPanel', () => ({ ComplianceReportsPanel: () => null }));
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

import { OperationsApp } from '@/components/operations/OperationsApp';

beforeEach(() => { woStatus = 'queued'; failWo = false; lensRunMock.mockClear(); });

describe('OperationsApp', () => {
  it('opens on the home place with a board read from the server', async () => {
    render(<OperationsApp home="make" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Make');
    expect(await screen.findByText('WO-1001')).toBeInTheDocument();
    expect(screen.getByText('Oak stool')).toBeInTheDocument();
  });

  it('has four places with number keys and one new-thing key', () => {
    render(<OperationsApp home="make" />);
    expect(registered.filter((c) => c.id.startsWith('place-')).map((c) => c.keys)).toEqual(['1', '2', '3', '4']);
    expect(registered.some((c) => c.id === 'ops-new' && c.keys === 'n')).toBe(true);
    expect(screen.getAllByRole('button', { name: /^(Make|Stock|Buy|Ship)/ }).length).toBeGreaterThanOrEqual(4);
  });

  it('Stock board marks a part below its reorder point', async () => {
    render(<OperationsApp home="stock" />);
    expect(await screen.findByText('OAK-LEG')).toBeInTheDocument();
    expect(screen.getByLabelText('low').closest('.db-flap')).toHaveClass('db-flap-bad');
  });

  it('Ship board shows a by-hand tag and the drawer lists the checkpoint history', async () => {
    render(<OperationsApp home="ship" />);
    const row = await screen.findByRole('row', { name: /SH-1001/ });
    expect(row).toHaveTextContent('by hand');
    fireEvent.click(row);
    const drawer = await screen.findByRole('complementary', { name: /SH-1001 record/ });
    expect(drawer).toHaveTextContent('in transit');
    expect(drawer).toHaveTextContent('Hull');
  });

  it('Buy board reads purchase orders and the drawer shows who moved the stage', async () => {
    render(<OperationsApp home="buy" />);
    fireEvent.click(await screen.findByRole('row', { name: /PO-1000/ }));
    expect(await screen.findByRole('complementary')).toHaveTextContent('ordered');
  });

  it('the flap flips only when a refresh brings a different status', async () => {
    const { container } = render(<OperationsApp home="make" />);
    await screen.findByText('WO-1001');
    expect(container.querySelector('.db-flap-flip')).toBeNull();
    woStatus = 'in_progress';
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Stock/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Make/ })); });
    await waitFor(() => expect(container.querySelector('.db-flap-flip')).not.toBeNull());
  });

  it('a failed read says so instead of showing an empty board as fact', async () => {
    failWo = true;
    render(<OperationsApp home="make" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
  });
});
