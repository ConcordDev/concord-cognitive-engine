'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { FlapStatus } from './FlapStatus';

/**
 * The board: one row per work order, purchase order, shipment or stock line.
 * Every cell is read from the server's own records; "Next step" is the plain
 * word for what the status allows, and the flap changes only when a refresh
 * returns a different status.
 */

export type BoardKind = 'make' | 'stock' | 'buy' | 'ship';

interface Row {
  key: string; code: string; item: string; qty: string; status: string; bad: boolean; byHand?: boolean; next: string;
  facts: [string, string][]; history: string[];
}

const NEXT_WO: Record<string, string> = { queued: 'Release it, then record production', in_progress: 'Record production', complete: 'Done', on_hold: 'Take off hold' };
const NEXT_PO: Record<string, string> = { requisition: 'Approve it', approved: 'Place the order', ordered: 'Receive when it arrives', shipped: 'Receive it', received: 'Close the order', closed: 'Done' };
const NEXT_SH: Record<string, string> = { booked: 'Pick up', label_created: 'Ship it', picked_up: 'Track it', in_transit: 'Track it', customs: 'Wait for customs', out_for_delivery: 'Confirm delivery', delivered: 'Done', exception: 'Look into it', returned: 'Done' };

type Rec = Record<string, unknown>;
const str = (v: unknown) => (v == null ? '' : String(v));
const when = (v: unknown) => { const t = typeof v === 'number' ? v : Date.parse(str(v)); return Number.isFinite(t) ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
/** Money to the cent. No currency is assumed, so none is printed. */
const money = (v: unknown) => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? '' : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
/** How a record is deleted, or null when this board has no delete. */
const REMOVE: Partial<Record<BoardKind, (r: Row) => { domain: string; action: string; input: Record<string, unknown> }>> = {
  buy: (r) => ({ domain: 'supplychain', action: 'workOrderDelete', input: { workOrderId: r.key } }),
  stock: (r) => ({ domain: 'manufacturing', action: 'inventory-delete', input: { sku: r.code } }),
};

async function read(domain: string, action: string): Promise<Rec> {
  const r = await lensRun({ domain, action, input: {} });
  if (r.data?.ok === false) throw new Error(r.data?.message || r.data?.error || 'Could not load.');
  return (r.data?.result || {}) as Rec;
}

async function load(kind: BoardKind): Promise<Row[]> {
  if (kind === 'make') {
    const d = await read('manufacturing', 'work-orders');
    return ((d.orders || []) as Rec[]).map((o) => ({
      key: str(o.id), code: str(o.number || o.id), item: str(o.product), qty: `${str(o.quantityProduced)}/${str(o.quantity)}`,
      status: str(o.status), bad: false, next: o.status === 'queued' && o.released ? 'Record production' : (NEXT_WO[str(o.status)] || ''),
      facts: [['Product', str(o.product)], ['Made', `${str(o.quantityProduced)} of ${str(o.quantity)}`], ['Due', str(o.dueDate) || 'no date'], ['Priority', str(o.priority)], ['BOM version', str(o.bomVersion) || 'none saved'], ['Released', o.released ? 'yes, parts reserved' : 'no']],
      history: [],
    }));
  }
  if (kind === 'stock') {
    const d = await read('logistics', 'inventory-list');
    return ((d.items || []) as Rec[]).map((x) => {
      const low = Number(x.reorderPoint) > 0 && Number(x.available) <= Number(x.reorderPoint);
      return {
        key: str(x.id), code: str(x.sku), item: str(x.name), qty: str(x.quantity), status: low ? 'low' : 'ok', bad: low,
        next: low ? 'Order more (Buy, Plan)' : 'Nothing to do',
        facts: [['On hand', str(x.quantity)], ['Held for orders', str(x.allocated)], ['Available', str(x.available)], ['Reorder at', str(x.reorderPoint) || 'not set'], ['Bin', str(x.bin)], ['Unit cost', money(x.unitCost)]], history: [],
      };
    });
  }
  if (kind === 'buy') {
    const d = await read('supplychain', 'workOrderList');
    return ((d.workOrders || []) as Rec[]).map((p) => ({
      key: str(p.id), code: str(p.poNumber), item: str(p.item), qty: `${str(p.receivedQty)}/${str(p.quantity)}`, status: str(p.stage), bad: Boolean(p.overdue),
      next: p.overdue ? 'Late: chase the supplier' : (NEXT_PO[str(p.stage)] || ''),
      facts: [['Supplier', str(p.supplier)], ['Stock SKU', str(p.sku) || 'none'], ['Ordered', str(p.quantity)], ['Received', str(p.receivedQty)], ['Cost', money(p.totalCost)], ['Due', when(p.dueAt)]],
      history: ((p.history || []) as Rec[]).map((h) => `${str(h.stage)} ${when(h.at)}${h.byName ? ` by ${str(h.byName)}` : ''}`),
    }));
  }
  const d = await read('logistics', 'shipments-list');
  return ((d.shipments || []) as Rec[]).map((s) => {
    const items = (s.items || []) as Rec[];
    const qty = items.reduce((a, it) => a + (Number(it.quantity) || 0), 0);
    return {
      key: str(s.id), code: str(s.reference || s.id), item: items[0] ? str(items[0].description || items[0].sku) : `${str(s.origin)} to ${str(s.destination)}`,
      qty: qty ? String(qty) : '', status: str(s.status), bad: s.status === 'exception', byHand: s.statusByHand !== false,
      next: NEXT_SH[str(s.status)] || '',
      facts: [['From', str(s.origin)], ['To', str(s.destination)], ['Direction', str(s.direction) || 'outbound'], ['PO', str(s.poNumber) || 'none'], ['Tracking', str(s.trackingNumber) || 'none'], ['Stock taken off', s.stockMoved ? 'yes' : 'no']],
      history: ((s.checkpoints || []) as Rec[]).map((c) => `${str(c.status).replace(/_/g, ' ')} ${when(c.at)}${c.location ? `, ${str(c.location)}` : ''}${c.byHand === false ? ' (carrier)' : ''}`),
    };
  });
}

const COLS: Record<BoardKind, { code: string; item: string; qty: string }> = {
  make: { code: 'Order', item: 'Product', qty: 'Made' },
  stock: { code: 'SKU', item: 'Item', qty: 'On hand' },
  buy: { code: 'PO', item: 'Item', qty: 'Received' },
  ship: { code: 'Shipment', item: 'What', qty: 'Qty' },
};
const EMPTY: Record<BoardKind, string> = {
  make: 'No work orders yet. Use New work order in the header; save a BOM first if you want parts used.',
  stock: 'Nothing in stock yet. Use Add stock in the header, or receive a purchase order.',
  buy: 'No purchase orders yet. Use New purchase order, or draft one from the Plan tab.',
  ship: 'No shipments yet. Use New shipment, or make one from a purchase order.',
};

export function BoardView({ kind, refreshKey }: { kind: BoardKind; refreshKey?: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { setRows(await load(kind)); setError(null); } catch (e) { setError((e as Error).message); setRows((r) => r ?? []); }
  }, [kind]);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);
  // Re-read when the tab comes back, so a status changed elsewhere flips here when it arrives.
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [refresh]);

  const sel = rows?.find((r) => r.key === open) || null;
  const c = COLS[kind];
  return (
    <section aria-label={`${kind} board`}>
      {error && <p role="alert" className="mb-3 px-3 py-2 text-sm">{error}</p>}
      <div className="db-board" role="table" aria-label={`${kind} board`}>
        <div className="db-cols" role="row">
          <span role="columnheader">{c.code}</span><span role="columnheader">{c.item}</span><span role="columnheader" className="num">{c.qty}</span><span role="columnheader">Status</span><span role="columnheader">Next step</span>
        </div>
        {rows === null && <div className="db-empty" role="status">Loading the board…</div>}
        {rows !== null && rows.length === 0 && <div className="db-empty">{EMPTY[kind]}</div>}
        {(rows || []).map((r) => (
          <button key={r.key} type="button" role="row" className="db-row" aria-pressed={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}>
            <span className="db-code" role="cell">{r.code}</span>
            <span className="db-item" role="cell">{r.item}</span>
            <span className="db-qty num" role="cell">{r.qty}</span>
            <span role="cell"><FlapStatus value={r.status} bad={r.bad} byHand={kind === 'ship' ? r.byHand : undefined} /></span>
            <span className="db-next" role="cell">{r.next}</span>
          </button>
        ))}
      </div>
      {sel && (
        <aside className="db-drawer" aria-label={`${sel.code} record`}>
          <button type="button" className="db-btn db-btn-quiet" style={{ float: 'right' }} onClick={() => setOpen(null)}>Close</button>
          <h2>{sel.code}</h2>
          <FlapStatus value={sel.status} bad={sel.bad} byHand={kind === 'ship' ? sel.byHand : undefined} />
          <dl>{sel.facts.map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v || 'none'}</dd></Fragment>))}</dl>
          <p className="db-sub">Next: {sel.next || 'nothing'}</p>
          {sel.history.length > 0 && (<><h3 className="db-sub" style={{ marginTop: 14 }}>History</h3><ol>{sel.history.map((h, i) => <li key={i}>{h}</li>)}</ol></>)}
          {REMOVE[kind] && (confirmDel !== sel.key
            ? <button type="button" className="db-btn db-btn-quiet" style={{ marginTop: 14 }} onClick={() => setConfirmDel(sel.key)}>Delete {sel.code}</button>
            : <p role="group" aria-label={`Delete ${sel.code}?`} style={{ marginTop: 14 }}>Delete {sel.code} for good?{' '}
                <button type="button" className="db-btn" onClick={async () => {
                  const spec = REMOVE[kind]!(sel);
                  const r = await lensRun({ domain: spec.domain, action: spec.action, input: spec.input });
                  setConfirmDel(null);
                  if (r.data?.ok === false || r.data?.result?.ok === false) { setError(r.data?.result?.error || r.data?.message || r.data?.error || 'That was not deleted.'); return; }
                  setError(null); setOpen(null); void refresh();
                }}>Delete</button>{' '}
                <button type="button" className="db-btn db-btn-quiet" onClick={() => setConfirmDel(null)}>Keep</button>
              </p>)}
        </aside>
      )}
    </section>
  );
}

export default BoardView;
