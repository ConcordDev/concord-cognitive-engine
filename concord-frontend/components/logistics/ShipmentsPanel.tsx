'use client';

import { useEffect, useState } from 'react';
import { Package, Plus, Trash2, Loader2, ArrowRight } from 'lucide-react';
import dynamic from 'next/dynamic';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';
import { downloadPdf } from '@/components/operations/downloadPdf';

const ShipmentsMap = dynamic(() => import('./ShipmentsMap').then(m => m.ShipmentsMap), { ssr: false });

interface ShipmentItem { description: string; quantity: number; sku?: string }
interface StockRow { sku: string; name: string; onHand: number }
interface OpenPo { id: string; poNumber: string; item: string; supplier: string; quantity: number; receivedQty: number; sku?: string | null; stage: string }

interface Shipment {
  id: string; trackingNumber: string | null; reference?: string; origin: string; destination: string;
  carrierId: string; mode: string; weightLbs: number; serviceLevel: string; poNumber?: string; consignee?: string;
  status: string; estimatedDelivery: string | null; actualDelivery: string | null;
  items?: ShipmentItem[];
  direction?: 'inbound' | 'outbound'; stockMoved?: boolean; statusByHand?: boolean; source?: string;
}

const STATUS_COLOUR: Record<string, string> = {
  label_created: 'bg-gray-500/15 text-gray-300',
  picked_up: 'bg-cyan-500/15 text-cyan-300',
  in_transit: 'bg-cyan-500/20 text-cyan-300',
  out_for_delivery: 'bg-violet-500/20 text-violet-300',
  delivered: 'bg-emerald-500/15 text-emerald-300',
  exception: 'bg-rose-500/15 text-rose-300',
  returned: 'bg-amber-500/15 text-amber-300',
};

const STATUSES = ['booked', 'label_created', 'picked_up', 'in_transit', 'customs', 'out_for_delivery', 'delivered', 'exception', 'returned'];

export function ShipmentsPanel({ onSelect, createSignal, onDataChanged }: { onSelect?: (s: Shipment) => void; createSignal?: number; onDataChanged?: () => void }) {
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [rowError, setRowError] = useState('');
  const [stock, setStock] = useState<StockRow[]>([]);
  const [pos, setPos] = useState<OpenPo[]>([]);
  const [direction, setDirection] = useState<'outbound' | 'inbound'>('outbound');
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState({ origin: '', destination: '', poNumber: '', consignee: '' });
  const [form, setForm] = useState({ origin: '', destination: '', mode: 'parcel', weightLbs: '', poNumber: '', consignee: '', trackingNumber: '', estimatedDelivery: '' });
  // FIX-logistics-008: the create form had no items field and the
  // record stored none — what was IN the shipment could not be
  // recorded. Line items are description + quantity rows.
  const [items, setItems] = useState<{ description: string; quantity: string; sku: string }[]>([]);
  // FIX-logistics-008: the page's 'New shipment' CTA bumps this signal —
  // the form opens instead of the click only switching tabs.
  useEffect(() => { if (createSignal && createSignal > 0) setCreating(true); }, [createSignal]);
  // FIX-logistics-009: the principal lists carried no find controls at all.
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'eta' | 'status'>('default');
  const visibleShipments = shipments
    .filter(s => !statusFilter || s.status === statusFilter)
    .filter(s => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [s.origin, s.destination, s.consignee || '', s.poNumber || '', s.trackingNumber || '', s.reference || '', s.status]
        .some(v => v.toLowerCase().includes(q));
    })
    .sort((a, b) => sortBy === 'eta'
      ? String(a.estimatedDelivery || '9999').localeCompare(String(b.estimatedDelivery || '9999'))
      : sortBy === 'status' ? a.status.localeCompare(b.status) : 0);

  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    // Stock items and open purchase orders feed the pickers; failures leave them empty.
    lensRun({ domain: 'logistics', action: 'inventory-list', input: {} })
      .then(r => setStock((r.data?.result?.items || []) as StockRow[])).catch(() => setStock([]));
    lensRun({ domain: 'supplychain', action: 'workOrderList', input: {} })
      .then(r => setPos(((r.data?.result?.workOrders || []) as OpenPo[]).filter(o => o.stage !== 'closed' && o.receivedQty < o.quantity))).catch(() => setPos([]));
  }, [creating]);
  function pickPo(poNumber: string) {
    const po = pos.find(o => o.poNumber === poNumber);
    if (!po) { setForm(f => ({ ...f, poNumber: '' })); return; }
    setForm(f => ({ ...f, poNumber: po.poNumber, origin: po.supplier || f.origin }));
    setItems([{ description: po.item, quantity: String(po.quantity - po.receivedQty), sku: po.sku || '' }]);
  }

  async function refresh() {
    setLoading(true);
    try {
      const res = await lensRun({ domain: 'logistics', action: 'shipments-list', input: {} });
      const items = (res.data?.result?.shipments || res.data?.result?.items || []);
      setShipments(items as Shipment[]);
    } catch (e) { console.error('[Shipments] failed', e); }
    finally { setLoading(false); }
  }

  async function create() {
    if ((!form.origin.trim() && !(direction === 'inbound' && form.poNumber)) || !form.destination.trim()) { setFormError('Origin and destination are required.'); return; }
    // FIX-logistics-006 (load legs): the form silently substituted 0 for a
    // blank weight and passed any delivery date through, so blank-weight
    // shipments saved with no message, a negative weight drew only a
    // generic toast from the run layer, and a year-275760 date saved.
    // Validate here, by name, the way the fleet-vehicles form does. (The
    // shipments-create API keeps weight optional — records created
    // programmatically may be weighed later; the form is where the
    // user's entry is judged.)
    const weight = Number(form.weightLbs);
    if (!Number.isFinite(weight) || weight <= 0) { setFormError('Weight must be a number greater than 0.'); return; }
    if (form.estimatedDelivery) {
      const d = new Date(form.estimatedDelivery);
      if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2100) { setFormError('Estimated delivery must be a valid date with a year from 2000 to 2100.'); return; }
    }
    setFormError('');
    try {
      const res = await lensRun({
        domain: 'logistics', action: 'shipments-create',
        input: {
          direction, origin: form.origin, destination: form.destination, mode: form.mode, weightLbs: Number(form.weightLbs) || 0, poNumber: form.poNumber, consignee: form.consignee, trackingNumber: form.trackingNumber, estimatedDelivery: form.estimatedDelivery || null,
          items: items
            .map(it => ({ description: it.description.trim() || it.sku, quantity: Number(it.quantity) || 0, ...(it.sku ? { sku: it.sku } : {}) }))
            .filter(it => it.description && it.quantity > 0),
        },
      });
      if (res.data?.ok === false) { setFormError(res.data?.message || res.data?.error || 'Could not create that shipment.'); return; }
      setForm({ origin: '', destination: '', mode: 'parcel', weightLbs: '', poNumber: '', consignee: '', trackingNumber: '', estimatedDelivery: '' });
      setItems([]);
      setDirection('outbound');
      setCreating(false);
      await refresh();
      onDataChanged?.();
    } catch (e) { console.error('[Shipments] create', e); setFormError(e instanceof Error ? e.message : 'Could not create that shipment.'); }
  }

  async function setStatus(id: string, status: string) {
    setRowError('');
    try {
      const res = await lensRun({ domain: 'logistics', action: 'shipments-set-status', input: { id, status } });
      if (res.data?.ok === false) setRowError(res.data?.message || res.data?.error || 'Could not change that status.');
      await refresh();
      onDataChanged?.();
    } catch (e) { setRowError(e instanceof Error ? e.message : 'Could not change that status.'); }
  }

  async function slip(id: string) {
    setRowError('');
    const err = await downloadPdf('logistics', 'packing-slip-pdf', { shipmentId: id });
    if (err) setRowError(err);
  }

  async function ship(id: string) {
    setRowError('');
    try {
      const res = await lensRun({ domain: 'logistics', action: 'shipments-dispatch', input: { id } });
      if (res.data?.ok === false) setRowError(res.data?.message || res.data?.error || 'Could not ship that.');
      await refresh();
      onDataChanged?.();
    } catch (e) { setRowError(e instanceof Error ? e.message : 'Could not ship that.'); }
  }

  async function saveEdit(id: string) {
    const res = await lensRun({ domain: 'logistics', action: 'shipments-update', input: { id, ...edit } });
    if (res.data?.ok === false) return;
    setEditing(null);
    await refresh();
    onDataChanged?.();
  }

  async function remove(id: string) {
    try {
      await lensRun({ domain: 'logistics', action: 'shipments-delete', input: { id } });
      setShipments(prev => prev.filter(s => s.id !== id));
      onDataChanged?.();
    } catch (e) { console.error('[Shipments] delete', e); }
  }

  return (
    <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Package className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Shipments</span>
        <span className="ml-auto text-[10px] text-gray-400">{visibleShipments.length}</span>
        <button aria-label="Add" onClick={() => setCreating(v => !v)} className="p-1 text-gray-400 hover:text-white"><Plus className="w-4 h-4" /></button>
      </header>

      <div className="border-b border-white/10">
        <ShipmentsMap shipments={shipments} className="h-64 w-full" />
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-white/10">
        <input aria-label="Search shipments" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search origin, destination, consignee, PO, tracking…"
          className="flex-1 min-w-[160px] px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
        <select aria-label="Filter shipments by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="Sort shipments" value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)}
          className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
          <option value="default">Delivered order</option>
          <option value="eta">Delivery date</option>
          <option value="status">Status</option>
        </select>
      </div>

      {creating && (
        <div className="p-3 border-b border-white/10 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {formError && <p className="text-xs text-rose-400 col-span-full" role="alert">{formError}</p>}
          <select aria-label="Direction" value={direction} onChange={e => { setDirection(e.target.value as 'inbound' | 'outbound'); setForm(f => ({ ...f, poNumber: '' })); }} className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
            <option value="outbound">Going out</option><option value="inbound">Coming in</option>
          </select>
          {direction === 'inbound' && (
            <select aria-label="Purchase order" value={form.poNumber} onChange={e => pickPo(e.target.value)} className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
              <option value="">{pos.length ? 'Pick a purchase order' : 'No open purchase orders'}</option>
              {pos.map(o => <option key={o.id} value={o.poNumber}>{o.poNumber} · {o.item} · {o.supplier || 'no supplier'}</option>)}
            </select>
          )}
          <input aria-label="Origin" value={form.origin} onChange={e => setForm({ ...form, origin: e.target.value })} placeholder="Origin" className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input aria-label="Destination" value={form.destination} onChange={e => setForm({ ...form, destination: e.target.value })} placeholder="Destination" className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <select aria-label="Mode" value={form.mode} onChange={e => setForm({ ...form, mode: e.target.value })} className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
            <option value="parcel">Parcel</option><option value="ltl">LTL</option><option value="ftl">FTL</option><option value="ocean">Ocean</option><option value="air">Air</option><option value="intermodal">Intermodal</option><option value="drayage">Drayage</option>
          </select>
          <input aria-label="Weight (lb)" type="number" value={form.weightLbs} onChange={e => setForm({ ...form, weightLbs: e.target.value })} placeholder="Weight lbs" className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          {direction === 'outbound' && <input value={form.poNumber} onChange={e => setForm({ ...form, poNumber: e.target.value })} placeholder="PO # (optional)" className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />}
          <input value={form.consignee} onChange={e => setForm({ ...form, consignee: e.target.value })} placeholder="Consignee" className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input value={form.trackingNumber} onChange={e => setForm({ ...form, trackingNumber: e.target.value })} placeholder="Carrier tracking # (optional)" title="Concord does not buy labels; enter the tracking number your carrier issued" className="col-span-2 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <input type="date" aria-label="Estimated delivery date" value={form.estimatedDelivery} onChange={e => setForm({ ...form, estimatedDelivery: e.target.value })} className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          <button onClick={create} className="px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">Create</button>
          <div className="col-span-2 sm:col-span-3 lg:col-span-5 space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider text-gray-400">Items in this shipment</span>
              <button type="button" onClick={() => setItems(prev => [...prev, { description: '', quantity: '1', sku: '' }])} className="text-[10px] text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-0.5"><Plus className="w-3 h-3" />Add item</button>
            </div>
            {items.map((it, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <select aria-label="Stock item" value={it.sku} onChange={e => setItems(prev => prev.map((r, i) => i === idx ? { ...r, sku: e.target.value, description: r.description || stock.find(x => x.sku === e.target.value)?.name || '' } : r))} className="w-36 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
                  <option value="">Not from stock</option>
                  {stock.map(x => <option key={x.sku} value={x.sku}>{x.sku} ({x.onHand} on hand)</option>)}
                </select>
                <input aria-label="Item description" value={it.description} onChange={e => setItems(prev => prev.map((r, i) => i === idx ? { ...r, description: e.target.value } : r))} placeholder="Item description" className="flex-1 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
                <input aria-label="Item quantity" type="number" min="1" value={it.quantity} onChange={e => setItems(prev => prev.map((r, i) => i === idx ? { ...r, quantity: e.target.value } : r))} className="w-20 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
                <button type="button" aria-label="Remove item" onClick={() => setItems(prev => prev.filter((_, i) => i !== idx))} className="p-1 text-gray-400 hover:text-rose-400"><Trash2 className="w-3 h-3" /></button>
              </div>
            ))}
          </div>
        </div>
      )}

      {rowError && <p className="px-3 py-2 text-xs text-rose-300 border-b border-white/10" role="alert">{rowError}</p>}
      <div className="max-h-96 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…</div>
        ) : shipments.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400"><Package className="w-6 h-6 mx-auto mb-2 opacity-30" />No shipments yet.</div>
        ) : visibleShipments.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400">No shipments match the current search or filter.</div>
        ) : (
          <ul className="divide-y divide-white/5">
            {visibleShipments.map(s => (
              <li key={s.id} className="px-3 py-2 hover:bg-white/[0.03] group cursor-pointer" onClick={() => onSelect?.(s)}>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-mono text-cyan-300" title="Use this reference in exceptions and GPS">{s.reference || s.id}</span>
                  {s.poNumber ? <span className="text-[10px] text-gray-300">PO {s.poNumber}</span> : null}
                  <span className="text-[9px] uppercase text-gray-400">{s.mode}</span>
                  <span className="text-[9px] uppercase text-gray-400">{s.direction === 'inbound' ? 'in' : 'out'}</span>
                  <select value={s.status} onChange={e => { e.stopPropagation(); setStatus(s.id, e.target.value); }} onClick={e => e.stopPropagation()} className={cn('text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border-0 cursor-pointer', STATUS_COLOUR[s.status])}>
                    {STATUSES.map(st => <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>)}
                  </select>
                  <span className="text-[9px] text-gray-400" title={s.statusByHand === false ? 'This status came from the carrier' : 'Someone typed this status; the carrier has not confirmed it'}>{s.statusByHand === false ? 'from carrier' : 'by hand'}</span>
                  <span className="flex-1" />
                  {s.direction !== 'inbound' && !s.stockMoved && (s.items || []).some(it => it.sku) && (
                    <button type="button" aria-label={`Ship ${s.reference || s.id}`} onClick={(e) => { e.stopPropagation(); void ship(s.id); }} className="px-2 py-0.5 text-[10px] rounded bg-cyan-500 text-black font-bold">Ship, take stock off</button>
                  )}
                  <button type="button" aria-label={`Packing slip for ${s.reference || s.id}`} onClick={(e) => { e.stopPropagation(); void slip(s.id); }} className="text-[10px] text-gray-400 hover:text-white">Packing slip</button>
                  <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(s.id); setEdit({ origin: s.origin, destination: s.destination, poNumber: s.poNumber || '', consignee: s.consignee || '' }); }} className="text-[10px] text-gray-400 hover:text-white">Edit</button>
                  <span onClick={e => e.stopPropagation()}><StickyDeleteConfirm onConfirm={() => remove(s.id)} armLabel={<Trash2 className="w-3 h-3" />} armAriaLabel="Delete shipment" confirmLabel="Delete shipment?" className="p-1 text-gray-400 hover:text-rose-400" /></span>
                </div>
                <div className="flex items-center gap-2 text-xs text-gray-200">
                  <span className="truncate flex-1">{s.origin}</span>
                  <ArrowRight className="w-3 h-3 text-gray-400" />
                  <span className="truncate flex-1">{s.destination}</span>
                </div>
                {s.weightLbs > 0 && <div className="text-[10px] text-gray-400 mt-0.5">{s.weightLbs}lbs · {s.serviceLevel}</div>}
                {s.items && s.items.length > 0 && <div className="text-[10px] text-gray-400 mt-0.5">{s.items.map(it => `${it.quantity} × ${it.sku ? `${it.sku} ` : ''}${it.description}`).join(' · ')}{s.stockMoved ? ' · stock taken off' : ''}</div>}
                {editing === s.id && (
                  <div className="mt-1 grid grid-cols-2 gap-1" onClick={e => e.stopPropagation()}>
                    <input value={edit.origin} onChange={e => setEdit({ ...edit, origin: e.target.value })} placeholder="Origin" className="px-2 py-1 text-[11px] bg-lattice-deep border border-lattice-border rounded text-white" />
                    <input value={edit.destination} onChange={e => setEdit({ ...edit, destination: e.target.value })} placeholder="Destination" className="px-2 py-1 text-[11px] bg-lattice-deep border border-lattice-border rounded text-white" />
                    <input value={edit.poNumber} onChange={e => setEdit({ ...edit, poNumber: e.target.value })} placeholder="PO number" className="px-2 py-1 text-[11px] bg-lattice-deep border border-lattice-border rounded text-white" />
                    <input value={edit.consignee} onChange={e => setEdit({ ...edit, consignee: e.target.value })} placeholder="Consignee" className="px-2 py-1 text-[11px] bg-lattice-deep border border-lattice-border rounded text-white" />
                    <button type="button" onClick={() => saveEdit(s.id)} className="px-2 py-1 text-[11px] rounded bg-cyan-500 text-black font-bold">Save</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default ShipmentsPanel;
