'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardList, Loader2, Clock, User } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ConfirmDeleteButton, useDeleteSafety } from './DeleteSafety';
import { requestDelete } from './delete-safety-store';
import { notifyManufacturingMutated } from './mfg-events';

export interface WorkOrder {
  id: string;
  number: string;
  product: string;
  quantity: number;
  quantityProduced: number;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'queued' | 'in_progress' | 'on_hold' | 'complete';
  dueDate: string | null;
  assignedTo?: string | null;
  machine?: string | null;
  released?: boolean;
  bomVersion?: number | null;
}

const STATUSES: WorkOrder['status'][] = ['queued', 'in_progress', 'on_hold', 'complete'];
const PRIORITIES: WorkOrder['priority'][] = ['low', 'medium', 'high', 'urgent'];

function lensError(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err?.response?.data?.error || err?.message || fallback;
}

const fieldCls = 'mt-0.5 w-full min-w-[7rem] px-2 py-1 text-xs bg-[#0a0e17] border border-white/10 rounded text-white placeholder:text-gray-600';

export function WorkOrderBoard() {
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [notes, setNotes] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [product, setProduct] = useState('');
  const [quantity, setQuantity] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<WorkOrder['priority']>('medium');
  const [products, setProducts] = useState<string[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  const productRef = useRef<HTMLInputElement>(null);

  // Products the user already has a BOM for, offered when naming a work order.
  useEffect(() => {
    api.post('/api/lens/run', { domain: 'manufacturing', action: 'bom-list', input: {} })
      .then((r) => setProducts(((r.data?.result?.boms || []) as Array<{ product: string }>).map((b) => b.product)))
      .catch(() => { /* the picker is a convenience; typing still works */ });
  }, []);

  const load = useCallback(async () => {
    const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-orders', input: {} });
    const result = res.data?.result || {};
    return {
      orders: (result.orders || []) as WorkOrder[],
      notes: typeof result.notes === 'string' ? result.notes : null,
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    load().then((result) => {
      if (cancelled) return;
      setOrders(result.orders);
      setNotes(result.notes);
      setLoading(false);
    }).catch((e) => {
      if (cancelled) return;
      setError(lensError(e, 'Could not load work orders.'));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [load]);

  async function createOrder(ev: FormEvent) {
    ev.preventDefault();
    if (!product.trim()) { setError('Product is required.'); return; }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) { setError('Quantity must be a number greater than 0.'); return; }
    setSaving(true);
    setError(null);
    try {
      const input: Record<string, unknown> = {
        product: product.trim(),
        quantity: quantity.trim(),
        priority,
      };
      if (dueDate.trim() !== '') input.dueDate = dueDate.trim();
      const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-order-create', input });
      if (res.data?.ok === false) {
        setError(res.data.error || 'Could not create work order.');
        return;
      }
      setProduct('');
      setQuantity('');
      setDueDate('');
      setPriority('medium');
      setInfo(null);
      productRef.current?.focus();
      const result = await load();
      setOrders(result.orders);
      setNotes(result.notes);
      notifyManufacturingMutated();
    } catch (e) {
      setError(lensError(e, 'Could not create work order.'));
    } finally {
      setSaving(false);
    }
  }

  async function releaseOrder(o: WorkOrder) {
    setError(null);
    try {
      const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-order-release', input: { id: o.id } });
      if (res.data?.ok === false) { setError(res.data.error || 'Could not release.'); return; }
      setInfo(`${o.number} released; its components are set aside.`);
      const result = await load();
      setOrders(result.orders);
      notifyManufacturingMutated();
    } catch (e) {
      setError(lensError(e, 'Could not release.'));
    }
  }

  async function updateStatus(id: string, status: WorkOrder['status']) {
    setError(null);
    try {
      const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-order-update', input: { id, status } });
      if (res.data?.ok === false) {
        setError(res.data.error || 'Could not update work order.');
        return;
      }
      setInfo(res.data?.result?.warning || null);
      const result = await load();
      setOrders(result.orders);
      setNotes(result.notes);
      notifyManufacturingMutated();
    } catch (e) {
      setError(lensError(e, 'Could not update work order.'));
    }
  }

  // Production recording is its own call ({ id, quantityProduced }) —
  // deliberately separate from the status call above.
  const [producedDraft, setProducedDraft] = useState<Record<string, string>>({});
  async function recordProduction(o: WorkOrder) {
    const raw = (producedDraft[o.id] ?? '').trim();
    if (raw === '') return;
    const qty = Number(raw);
    if (!Number.isFinite(qty) || qty < 0) {
      setError('Produced quantity must be a number ≥ 0.');
      return;
    }
    setError(null);
    try {
      const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-order-update', input: { id: o.id, quantityProduced: qty } });
      if (res.data?.ok === false) {
        setError(res.data.error || 'Could not record production.');
        return;
      }
      setProducedDraft((prev) => { const next = { ...prev }; delete next[o.id]; return next; });
      const r = res.data?.result || {};
      const moved = r.stock?.consumed ? `Used ${Object.entries(r.stock.consumed).map(([k, v]) => `${v} ${k}`).join(', ')}; made ${r.stock.produced.quantity} ${r.stock.produced.sku}.` : null;
      setInfo([moved, r.note, r.warning].filter(Boolean).join(' ') || null);
      const result = await load();
      setOrders(result.orders);
      setNotes(result.notes);
      notifyManufacturingMutated();
    } catch (e) {
      setError(lensError(e, 'Could not record production.'));
    }
  }

  const { pendingKeys } = useDeleteSafety();
  // FIX-manufacturing-006: the board gains a text search and a per-order
  // detail expansion (it had neither — only the status columns).
  // The status/priority filter selects in the header complete the third leg.
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkOrder['status']>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | WorkOrder['priority']>('all');
  const [detailId, setDetailId] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const filtersActive = statusFilter !== 'all' || priorityFilter !== 'all';
  const visibleOrders = orders.filter((o) => !pendingKeys.includes(`work-order:${o.id}`))
    .filter((o) => statusFilter === 'all' || o.status === statusFilter)
    .filter((o) => priorityFilter === 'all' || o.priority === priorityFilter)
    .filter((o) => !q || [o.number, o.product, o.machine || '', o.assignedTo || '', o.status, o.priority].some((f) => f.toLowerCase().includes(q)));

  function deleteOrder(o: WorkOrder) {
    requestDelete({
      key: `work-order:${o.id}`,
      label: `${o.number} ${o.product}`,
      commit: async () => {
        const res = await api.post('/api/lens/run', { domain: 'manufacturing', action: 'work-order-delete', input: { id: o.id } });
        if (res.data?.ok === false) throw new Error(res.data.error || 'Could not delete work order.');
        const result = await load();
        setOrders(result.orders);
        setNotes(result.notes);
        notifyManufacturingMutated();
      },
    });
  }

  const byStatus = {
    queued: visibleOrders.filter(o => o.status === 'queued'),
    in_progress: visibleOrders.filter(o => o.status === 'in_progress'),
    on_hold: visibleOrders.filter(o => o.status === 'on_hold'),
    complete: visibleOrders.filter(o => o.status === 'complete'),
  };
  const activeCount = visibleOrders.filter(o => o.status !== 'complete').length;

  return (
    <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <ClipboardList className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Work orders</span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search number, product, machine, assignee…"
          aria-label="Search work orders"
          className="ml-2 min-w-0 flex-1 basis-full sm:basis-0 px-2 py-1 text-[11px] bg-[#0a0e17] border border-white/10 rounded text-white placeholder:text-gray-600"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | WorkOrder['status'])}
          aria-label="Filter work orders by status"
          className="px-2 py-1 text-[11px] bg-[#0a0e17] border border-white/10 rounded text-white"
        >
          <option value="all">All statuses</option>
          {STATUSES.map((st) => <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>)}
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'all' | WorkOrder['priority'])}
          aria-label="Filter work orders by priority"
          className="px-2 py-1 text-[11px] bg-[#0a0e17] border border-white/10 rounded text-white"
        >
          <option value="all">All priorities</option>
          {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <span className="ml-auto text-[10px] text-gray-400">{activeCount} active{(q || filtersActive) && ` · ${visibleOrders.length} match${visibleOrders.length === 1 ? '' : 'es'}`}</span>
      </header>
      <form noValidate onSubmit={createOrder} className="px-3 py-2 border-b border-white/5 flex flex-wrap items-end gap-2">
        <label className="text-[10px] uppercase tracking-wider text-gray-500">
          Product
          <input id="manufacturing-product-2" name="product-2" ref={productRef} list="manufacturing-products" value={product} onChange={(e) => setProduct(e.target.value)} className={fieldCls} />
          <datalist id="manufacturing-products">{products.map((p) => <option key={p} value={p} />)}</datalist>
        </label>
        <label className="text-[10px] uppercase tracking-wider text-gray-500">
          Quantity
          <input id="manufacturing-quantity-2" name="quantity-2" value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" className={fieldCls} />
        </label>
        <label className="text-[10px] uppercase tracking-wider text-gray-500">
          Due date
          <input id="manufacturing-duedate" name="duedate" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={fieldCls} />
        </label>
        <label className="text-[10px] uppercase tracking-wider text-gray-500">
          Priority
          <select id="manufacturing-priority-2" name="priority-2" value={priority} onChange={(e) => setPriority(e.target.value as WorkOrder['priority'])} className={fieldCls}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <button type="submit" disabled={saving} className="px-2 py-1 text-[10px] uppercase tracking-wider font-semibold rounded bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50">
          {saving ? 'Creating…' : 'Create work order'}
        </button>
      </form>
      {error && <p role="alert" className="px-3 py-1.5 text-[11px] text-red-300">{error}</p>}
      {info && !error && <p role="status" className="px-3 py-1.5 text-[11px] text-emerald-300">{info}</p>}
      {loading ? (
        <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…</div>
      ) : orders.length === 0 ? (
        <p className="px-4 py-6 text-xs text-gray-400">
          No work orders.
          {notes && <span className="block mt-1 text-[10px] text-gray-500">{notes}</span>}
        </p>
      ) : (
        <>
        {q && visibleOrders.length === 0 && (
          <p className="px-4 py-3 text-xs text-gray-400">No work orders match “{query.trim()}”.</p>
        )}
        {!q && filtersActive && visibleOrders.length === 0 && (
          <p className="px-4 py-3 text-xs text-gray-400">No work orders match the selected filters.</p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 p-3">
          {STATUSES.map(s => (
            <div key={s} className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 px-1">{s.replace(/_/g, ' ')} <span className="text-cyan-300">{byStatus[s].length}</span></div>
              {byStatus[s].map(o => {
                const pct = o.quantity > 0 ? (o.quantityProduced / o.quantity) * 100 : 0;
                const dueMs = o.dueDate ? new Date(o.dueDate).getTime() : NaN;
                const days = Number.isFinite(dueMs) ? Math.ceil((dueMs - Date.now()) / 86400000) : null;
                return (
                  <div key={o.id} className="p-2 bg-white/[0.02] border border-white/10 rounded text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-cyan-300">{o.number}</span>
                      <span className={cn('text-xs uppercase px-1 py-0.5 rounded font-bold',
                        o.priority === 'urgent' ? 'bg-red-500/30 text-red-200' :
                        o.priority === 'high' ? 'bg-orange-500/30 text-orange-200' :
                        o.priority === 'medium' ? 'bg-yellow-500/30 text-yellow-200' :
                        'bg-gray-500/30 text-gray-200'
                      )}>{o.priority}</span>
                    </div>
                    <button type="button" onClick={() => setDetailId(detailId === o.id ? null : o.id)} aria-expanded={detailId === o.id}
                      className="text-white mt-0.5 block max-w-full truncate text-left underline decoration-dotted decoration-gray-600 underline-offset-2" title="Order details">
                      {o.product}
                    </button>
                    {detailId === o.id && (
                      <dl className="mt-1 space-y-0.5 rounded bg-black/30 p-1.5 text-[10px] text-gray-300">
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Order</dt><dd className="font-mono">{o.number} · {o.id}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Quantity</dt><dd>{o.quantityProduced} of {o.quantity} produced ({o.quantity > 0 ? Math.round((o.quantityProduced / o.quantity) * 100) : 0}%)</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Priority</dt><dd>{o.priority}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Due</dt><dd>{o.dueDate || 'no due date'}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Machine</dt><dd>{o.machine || 'unassigned'}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-gray-500">Assigned to</dt><dd>{o.assignedTo || 'unassigned'}</dd></div>
                      </dl>
                    )}
                    <div className="text-[10px] text-gray-400 mt-1">
                      {o.quantityProduced}/{o.quantity} {o.machine ? `· ${o.machine}` : ''}
                    </div>
                    <div className="h-1 bg-white/10 rounded-full mt-1 overflow-hidden">
                      <div className="h-full bg-cyan-500" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex items-center gap-2 text-[9px] text-gray-400 mt-1">
                      <Clock className="w-3 h-3" /> {days == null ? 'no due date' : days < 0 ? <span className="text-red-300">overdue {-days}d</span> : `${days}d`}
                      {o.assignedTo && <span className="inline-flex items-center gap-0.5 ml-auto"><User className="w-3 h-3" /> {o.assignedTo}</span>}
                    </div>
                    <label className="mt-1 block text-[9px] uppercase tracking-wider text-gray-500">
                      Status
                      <select
                        aria-label={`Status ${o.number}`}
                        value={o.status}
                        onChange={(e) => { void updateStatus(o.id, e.target.value as WorkOrder['status']); }}
                        className="mt-0.5 w-full px-1 py-0.5 text-[10px] bg-[#0a0e17] border border-white/10 rounded text-white"
                      >
                        {STATUSES.map((st) => <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>)}
                      </select>
                    </label>
                    <div className="mt-1.5 flex items-end gap-1">
                      <label className="block flex-1 text-[9px] uppercase tracking-wider text-gray-500">
                        Produced qty
                        <input
                          aria-label={`Produced quantity ${o.number}`}
                          value={producedDraft[o.id] ?? ''}
                          onChange={(e) => setProducedDraft((prev) => ({ ...prev, [o.id]: e.target.value }))}
                          inputMode="numeric"
                          placeholder={String(o.quantityProduced)}
                          className="mt-0.5 w-full px-1 py-0.5 text-[10px] bg-[#0a0e17] border border-white/10 rounded text-white"
                        />
                      </label>
                      {o.status === 'queued' && !o.released && (
                        <button type="button" aria-label={`Release ${o.number}`} onClick={() => { void releaseOrder(o); }}
                          className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30">Release</button>
                      )}
                      <button
                        type="button"
                        aria-label={`Record production ${o.number}`}
                        onClick={() => { void recordProduction(o); }}
                        className="px-1.5 py-0.5 text-[10px] rounded bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30"
                      >
                        Record
                      </button>
                      <ConfirmDeleteButton
                        itemLabel={`${o.number} ${o.product}`}
                        deleteTitle={`Delete work order ${o.number}`}
                        onConfirm={() => deleteOrder(o)}
                        className="px-1 py-0.5 text-gray-500 hover:text-rose-300"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        </>
      )}
    </div>
  );
}
export default WorkOrderBoard;
