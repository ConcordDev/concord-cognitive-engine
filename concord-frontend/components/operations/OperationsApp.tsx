'use client';

/**
 * OperationsApp: Manufacturing, Supply Chain and Logistics as one app, The
 * Departure Board. A rail of four places (Make, Stock, Buy, Ship) beside the
 * board, under the platform's left bar and top bar only. Each place opens on
 * its board (every row a real record, the status a flap that flips only when
 * the server confirms a change) and keeps the lens's working panels as
 * sections. One navigation state drives everything; sections stay mounted
 * once visited so a panel keeps its state. The three lens routes
 * (/lenses/manufacturing, /supplychain, /logistics) all open this app, each
 * on its own place.
 */

import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Factory, Boxes, ShoppingCart, Truck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLensCommand } from '@/hooks/useLensCommand';
import { lensRun } from '@/lib/api/client';
import { PipingProvider } from '@/components/panel-polish';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import LiveFeed from '@/components/lens/LiveFeed';
import { omitCommunityRedditViews } from '@/lib/community/reddit-flag';
import { CommunityRedditSlot } from '@/lib/community/CommunityRedditSlot';
import './app/departure.css';
import { departureFontVars } from './app/departureFonts';
import { BoardView, type BoardKind } from './BoardView';
import OEEDashboard from '@/components/manufacturing/OEEDashboard';
import WorkOrderBoard from '@/components/manufacturing/WorkOrderBoard';
import BomEditor from '@/components/manufacturing/BomEditor';
import MrpPanel from '@/components/manufacturing/MrpPanel';
import QualitySPC from '@/components/manufacturing/QualitySPC';
import ShopFloorSuite from '@/components/manufacturing/ShopFloorSuite';
import { ShopFloorToolsPanel } from '@/components/manufacturing/ShopFloorToolsPanel';
import { ManufacturingActionPanel } from '@/components/manufacturing/ManufacturingActionPanel';
import { ManufacturingFeed } from '@/components/manufacturing/ManufacturingFeed';
import WarehouseInventory from '@/components/logistics/WarehouseInventory';
import ShipmentsPanel from '@/components/logistics/ShipmentsPanel';
import ShipmentTracker from '@/components/logistics/ShipmentTracker';
import RouteOptimizer from '@/components/logistics/RouteOptimizer';
import FleetVehiclesPanel from '@/components/logistics/FleetVehiclesPanel';
import { ComplianceReportsPanel } from '@/components/logistics/ComplianceReportsPanel';
import { DashboardKpisPanel, useDashboardSummary } from '@/components/logistics/DashboardKpisPanel';
import { FleetMapPanel } from '@/components/logistics/FleetMapPanel';
import { ActivityFeedPanel } from '@/components/logistics/ActivityFeedPanel';
import { TmsWorkbenchPanel } from '@/components/logistics/TmsWorkbenchPanel';
import { VisibilityPanel } from '@/components/logistics/VisibilityPanel';
import { LogisticsChatter } from '@/components/logistics/LogisticsChatter';
import { SupplyChainOverview } from '@/components/supplychain/SupplyChainOverview';
import { SupplyChainPlanner } from '@/components/supplychain/SupplyChainPlanner';
import { SupplyChainActionPanel } from '@/components/supplychain/SupplyChainActionPanel';
import { SupplyChainFeed } from '@/components/supplychain/SupplyChainFeed';
import { OrgCollabPanel } from '@/components/supplychain/OrgCollabPanel';

export type PlaceId = BoardKind;
interface Ctx { createShipment: number; refresh: () => void; boardKey: number }
interface Sub { id: string; label: string; render: (c: Ctx) => ReactNode }
interface Place {
  id: PlaceId; label: string; key: string; icon: typeof Factory; title: string; blurb: string;
  action: { label: string; sub: string }; domain: string; subs: Sub[];
}

function Wire({ domain }: { domain: string }) {
  const { latestData, isLive, lastUpdated } = useRealtimeLens(domain);
  return (
    <LiveFeed
      articles={(latestData as { articles?: Array<Record<string, unknown>> } | null)?.articles as React.ComponentProps<typeof LiveFeed>['articles']}
      domain={domain} isLive={isLive} lastUpdated={lastUpdated} limit={10}
    />
  );
}

function ShipNumbers() {
  const { data, isLoading } = useDashboardSummary();
  return isLoading ? null : <DashboardKpisPanel summary={data} />;
}

interface MakeNumbersData { machines: number; running: number; orders: number; activeOrders: number; andon: number; ncr: number }
function MakeNumbers({ refreshKey }: { refreshKey: number }) {
  const [n, setN] = useState<MakeNumbersData | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([
      lensRun('manufacturing', 'oee-status', {}), lensRun('manufacturing', 'work-orders', {}),
      lensRun('manufacturing', 'andon-board', {}), lensRun('manufacturing', 'ncr-list', {}),
    ]).then(([oee, wo, andon, ncr]) => {
      if (!live) return;
      const machines = (oee.data?.result?.machines || []) as Array<{ status?: string }>;
      setN({ machines: machines.length, running: machines.filter((m) => m.status === 'running').length, orders: ((wo.data?.result?.orders || []) as unknown[]).length, activeOrders: ((wo.data?.result?.orders || []) as Array<{ status?: string }>).filter((o) => o.status === 'in_progress').length, andon: Number(andon.data?.result?.openCount) || 0, ncr: Number(ncr.data?.result?.openCount) || 0 });
    }).catch(() => { if (live) setN(null); });
    return () => { live = false; };
  }, [refreshKey]);
  if (!n) return null;
  const cell = (label: string, value: string | number) => (<div className="db-board" style={{ padding: '8px 14px' }}><div className="db-sub">{label}</div><div className="db-code" style={{ fontSize: 22 }}>{value}</div></div>);
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4 mb-4">{cell('Machines', `${n.running} of ${n.machines} running`)}{cell('Work orders', `${n.orders} total, ${n.activeOrders} active`)}{cell('Open andon calls', n.andon)}{cell('Open NCRs', n.ncr)}</div>;
}

const PLACES: Place[] = [
  { id: 'make', label: 'Make', key: '1', icon: Factory, title: 'Make', domain: 'manufacturing',
    blurb: 'Work orders, BOMs, what to buy, the shop floor and quality.', action: { label: 'New work order', sub: 'orders' },
    subs: [
      { id: 'board', label: 'Board', render: (c) => (<><MakeNumbers refreshKey={c.boardKey} /><BoardView kind="make" refreshKey={c.boardKey} /></>) },
      { id: 'orders', label: 'Work orders', render: () => <WorkOrderBoard /> },
      { id: 'bom', label: 'BOMs', render: () => <BomEditor /> },
      { id: 'plan', label: 'Plan', render: () => <MrpPanel /> },
      { id: 'floor', label: 'Shop floor', render: () => <ShopFloorSuite /> },
      { id: 'machines', label: 'Machines', render: () => <OEEDashboard /> },
      { id: 'quality', label: 'Quality', render: () => <QualitySPC /> },
      { id: 'tools', label: 'Tools', render: () => <ShopFloorToolsPanel /> },
      { id: 'calc', label: 'Calculators', render: () => (<PipingProvider><ManufacturingActionPanel /></PipingProvider>) },
      { id: 'wire', label: 'Industry wire', render: () => <Wire domain="manufacturing" /> },
      { id: 'community', label: 'Community', render: () => (<CommunityRedditSlot><ManufacturingFeed /></CommunityRedditSlot>) },
    ] },
  { id: 'stock', label: 'Stock', key: '2', icon: Boxes, title: 'Stock', domain: 'logistics',
    blurb: 'What is on the shelf, what is held for orders, and what is running low.', action: { label: 'Add stock', sub: 'items' },
    subs: [
      { id: 'board', label: 'Board', render: (c) => <BoardView kind="stock" refreshKey={c.boardKey} /> },
      { id: 'items', label: 'Stock items', render: () => <WarehouseInventory /> },
    ] },
  { id: 'buy', label: 'Buy', key: '3', icon: ShoppingCart, title: 'Buy', domain: 'supplychain',
    blurb: 'Purchase orders, receiving, suppliers and planning.', action: { label: 'New purchase order', sub: 'orders' },
    subs: [
      { id: 'board', label: 'Board', render: (c) => <BoardView kind="buy" refreshKey={c.boardKey} /> },
      { id: 'orders', label: 'Purchase orders', render: () => <SupplyChainPlanner initialTab="workorders" /> },
      { id: 'overview', label: 'Overview', render: () => <SupplyChainOverview onJump={() => undefined} /> },
      { id: 'scorecards', label: 'Scorecards', render: () => (<PipingProvider><SupplyChainActionPanel /></PipingProvider>) },
      { id: 'team', label: 'Team', render: () => <OrgCollabPanel /> },
      { id: 'pulse', label: 'Industry pulse', render: () => (<CommunityRedditSlot><SupplyChainFeed /></CommunityRedditSlot>) },
    ] },
  { id: 'ship', label: 'Ship', key: '4', icon: Truck, title: 'Ship', domain: 'logistics',
    blurb: 'Shipments in and out, tracking, routes, fleet and compliance.', action: { label: 'New shipment', sub: 'shipments' },
    subs: [
      { id: 'board', label: 'Board', render: (c) => (<><ShipNumbers /><div className="mt-3"><BoardView kind="ship" refreshKey={c.boardKey} /></div></>) },
      { id: 'shipments', label: 'Shipments', render: (c) => <ShipmentsPanel createSignal={c.createShipment} onDataChanged={c.refresh} /> },
      { id: 'tracker', label: 'Tracker', render: () => <ShipmentTracker /> },
      { id: 'visibility', label: 'Visibility', render: () => <VisibilityPanel /> },
      { id: 'desk', label: 'TMS desk', render: (c) => <TmsWorkbenchPanel onDataChanged={c.refresh} /> },
      { id: 'routes', label: 'Routes', render: () => <RouteOptimizer /> },
      { id: 'fleet', label: 'Fleet', render: (c) => <FleetVehiclesPanel onDataChanged={c.refresh} /> },
      { id: 'compliance', label: 'Compliance', render: () => <ComplianceReportsPanel /> },
      { id: 'map', label: 'Map', render: () => <FleetMapPanel /> },
      { id: 'activity', label: 'Activity', render: () => (<><ActivityFeedPanel /><CommunityRedditSlot><div className="mt-6"><LogisticsChatter /></div></CommunityRedditSlot></>) },
    ] },
];

const subsOf = (p: Place) => omitCommunityRedditViews(p.subs, ['community', 'pulse']);

export function OperationsApp({ home = 'make' }: { home?: PlaceId }) {
  const [place, setPlace] = useState<PlaceId>(home);
  const [subs, setSubs] = useState<Record<PlaceId, string>>({ make: 'board', stock: 'board', buy: 'board', ship: 'board' });
  const [seen, setSeen] = useState<Set<string>>(() => new Set([`${home}:board`]));
  const [createShipment, setCreateShipment] = useState(0);
  const [boardKey, setBoardKey] = useState(0);

  const visit = (p: PlaceId, s: string) => setSeen((cur) => (cur.has(`${p}:${s}`) ? cur : new Set(cur).add(`${p}:${s}`)));
  const goPlace = (p: PlaceId) => { setPlace(p); visit(p, subs[p]); };
  const goSub = (p: PlaceId, s: string) => { setPlace(p); setSubs((cur) => ({ ...cur, [p]: s })); visit(p, s); };
  const refresh = useCallback(() => setBoardKey((k) => k + 1), []);
  // The board re-reads whenever it is shown again, so a change made in a section flips its flap on return.
  useEffect(() => { refresh(); }, [place, subs, refresh]);

  // Deep link: ?place=ship&sub=tracker
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = PLACES.find((x) => x.id === q.get('place'));
    if (!p) return;
    const sub = subsOf(p).find((x) => x.id === q.get('sub')) || subsOf(p)[0];
    goSub(p.id, sub.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startNew = (p: Place) => {
    goSub(p.id, p.action.sub);
    if (p.id === 'ship') setCreateShipment((n) => n + 1);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('[data-lens-theme="operations"] .db-main input:not([type="file"]):not([type="checkbox"])');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    });
  };

  useLensCommand(
    [
      ...PLACES.map((p) => ({ id: `place-${p.id}`, keys: p.key, description: `Operations: ${p.label}`, category: 'navigation' as const, action: () => goPlace(p.id) })),
      { id: 'ops-new', keys: 'n', description: 'New (work order, stock, PO or shipment, by place)', category: 'actions' as const, action: () => startNew(PLACES.find((p) => p.id === place)!) },
    ],
    { lensId: 'operations' },
  );

  const def = PLACES.find((p) => p.id === place)!;
  const defSubs = subsOf(def);
  const ctx: Ctx = { createShipment, refresh, boardKey };

  return (
    <div className={cn('db db-app', departureFontVars)} data-lens-theme="operations">
      <nav aria-label="Operations places" className="db-rail">
        <div className="db-rail-title">Operations<small>The Departure Board</small></div>
        {PLACES.map((p) => {
          const Icon = p.icon;
          return (
            <button key={p.id} type="button" className="db-place" aria-current={place === p.id ? 'page' : undefined} onClick={() => goPlace(p.id)} title={`${p.label} (${p.key})`}>
              <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              <span>{p.label}</span>
              <kbd aria-hidden="true">{p.key}</kbd>
            </button>
          );
        })}
      </nav>

      <main className="db-main">
        <header className="db-head">
          <div>
            <h1 className="db-title">{def.title}</h1>
            <p className="db-sub">{def.blurb}</p>
          </div>
          <div className="db-actions">
            <DTUExportButton domain={def.domain} data={{}} compact />
            <button type="button" className="db-btn" onClick={() => startNew(def)}>{def.action.label} <kbd style={{ opacity: 0.7, marginLeft: 6 }}>n</kbd></button>
          </div>
        </header>

        {defSubs.length > 1 && (
          <div className="db-tabs" role="group" aria-label={`${def.label} sections`}>
            {defSubs.map((s) => (
              <button key={s.id} type="button" className="db-tab" aria-current={subs[place] === s.id ? 'page' : undefined} onClick={() => goSub(place, s.id)}>{s.label}</button>
            ))}
          </div>
        )}

        {PLACES.map((p) => subsOf(p).map((s) => {
          const key = `${p.id}:${s.id}`;
          if (!seen.has(key)) return null;
          const active = p.id === place && subs[p.id] === s.id;
          return <Fragment key={key}><div hidden={!active}>{s.render(ctx)}</div></Fragment>;
        }))}
      </main>
    </div>
  );
}

export default OperationsApp;
