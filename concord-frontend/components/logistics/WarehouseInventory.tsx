'use client';

import { useEffect, useState } from 'react';
import { Warehouse, Loader2, AlertTriangle, Search, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  reorderPoint: number;
  bin: string;
  category: string;
  /** Null: no sales history is recorded, so nothing is shown. */
  weeklyVelocity: number | null;
  daysOfStock: number | null;
}

export function WarehouseInventory() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ sku: '', name: '', quantity: '', bin: '', reorderPoint: '' });
  const [editing, setEditing] = useState<{ sku: string; kind: 'count' | 'move'; value: string } | null>(null);

  useEffect(() => { refresh(); }, []);
  async function refresh() {
    setLoading(true);
    try {
      const res = await lensRun({ domain: 'logistics', action: 'inventory-list', input: {} });
      setItems((res.data?.result?.items || []) as InventoryItem[]);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  }

  async function write(action: string, input: Record<string, unknown>): Promise<boolean> {
    setError(null);
    try {
      const res = await lensRun({ domain: 'logistics', action, input });
      if (res.data?.ok === false) { setError(res.data?.error || res.data?.message || 'That did not save.'); return false; }
      await refresh();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'That did not save.'); return false; }
  }
  async function addSku() {
    const ok = await write('inventory-add', { ...form });
    if (ok) { setForm({ sku: '', name: '', quantity: '', bin: '', reorderPoint: '' }); setAdding(false); }
  }
  async function commitEdit() {
    if (!editing) return;
    const ok = editing.kind === 'count'
      ? await write('inventory-count', { sku: editing.sku, counted: editing.value })
      : await write('inventory-move', { sku: editing.sku, bin: editing.value });
    if (ok) setEditing(null);
  }

  const filtered = items.filter(i => {
    if (filter === 'low' && i.quantity > i.reorderPoint) return false;
    if (filter === 'out' && i.quantity > 0) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      if (!i.name.toLowerCase().includes(q) && !i.sku.toLowerCase().includes(q) && !i.bin.toLowerCase().includes(q)) return false;
    }
    return true;
  });
  const lowCount = items.filter(i => i.quantity <= i.reorderPoint).length;
  const outCount = items.filter(i => i.quantity === 0).length;

  return (
    <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Warehouse className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Warehouse inventory</span>
        <span className="ml-auto text-[10px] text-gray-400">{items.length} SKUs · {lowCount} low · {outCount} OOS</span>
        <button type="button" aria-label="Add SKU" onClick={() => setAdding(v => !v)} className="p-1 text-gray-400 hover:text-white"><Plus className="w-4 h-4" /></button>
      </header>
      {adding && (
        <div className="p-3 border-b border-white/10 grid grid-cols-2 sm:grid-cols-5 gap-2">
          {(['sku', 'name', 'quantity', 'bin', 'reorderPoint'] as const).map((k) => (
            <input key={k} aria-label={{ sku: 'SKU', name: 'Name', quantity: 'On hand', bin: 'Bin', reorderPoint: 'Reorder at' }[k]}
              placeholder={{ sku: 'SKU', name: 'Name', quantity: 'On hand', bin: 'Bin', reorderPoint: 'Reorder at' }[k]}
              type={k === 'quantity' || k === 'reorderPoint' ? 'number' : 'text'} min={k === 'quantity' || k === 'reorderPoint' ? 0 : undefined}
              value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })}
              className="px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          ))}
          <button type="button" onClick={() => void addSku()} className="col-span-2 sm:col-span-5 px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">Add to stock</button>
        </div>
      )}
      {error && <p role="alert" className="px-3 py-1.5 text-xs text-rose-300">{error}</p>}
      <div className="p-2 border-b border-white/10 flex items-center gap-2 text-xs">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search SKU / name / bin" className="w-full pl-7 pr-2 py-1.5 bg-lattice-deep border border-lattice-border rounded text-white" />
        </div>
        {(['all', 'low', 'out'] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)} className={cn('px-2 py-0.5 text-[10px] uppercase tracking-wider rounded',
            filter === f ? 'bg-cyan-500/20 text-cyan-300' : 'text-gray-400 hover:text-white'
          )}>{f}</button>
        ))}
      </div>
      <div className="max-h-[500px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-[#0d1117]">
              <tr className="border-b border-white/10">
                <th className="px-3 py-2 text-left text-[10px] uppercase text-gray-400">SKU / Name</th>
                <th className="px-3 py-2 text-left text-[10px] uppercase text-gray-400">Bin</th>
                <th className="px-3 py-2 text-right text-[10px] uppercase text-gray-400">Qty</th>
                <th className="px-3 py-2 text-right text-[10px] uppercase text-gray-400">Reorder</th>
                <th className="px-3 py-2 text-right text-[10px] uppercase text-gray-400">Days</th>
                <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-8 text-center text-xs text-gray-400">No stock yet. Use + to add your first SKU, or add one on the shop floor; both lists are the same.</td></tr>
              )}
              {filtered.map(i => (
                <tr key={i.id} className="border-b border-white/5 hover:bg-white/[0.03]">
                  <td className="px-3 py-1.5">
                    <div className="text-white">{i.name}</div>
                    <div className="text-[9px] text-gray-400 font-mono">{i.sku} · {i.category}</div>
                  </td>
                  <td className="px-3 py-1.5 text-gray-400 font-mono">
                    {editing?.sku === i.sku && editing.kind === 'move'
                      ? <input aria-label={`New bin for ${i.sku}`} autoFocus value={editing.value} onChange={e => setEditing({ ...editing, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void commitEdit(); if (e.key === 'Escape') setEditing(null); }} className="w-24 px-1 py-0.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
                      : i.bin}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {editing?.sku === i.sku && editing.kind === 'count'
                      ? <input aria-label={`Counted quantity for ${i.sku}`} type="number" min={0} autoFocus value={editing.value} onChange={e => setEditing({ ...editing, value: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void commitEdit(); if (e.key === 'Escape') setEditing(null); }} className="w-20 px-1 py-0.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white text-right" />
                      : <span className={cn('font-mono tabular-nums', i.quantity === 0 ? 'text-red-300 font-bold' : i.quantity <= i.reorderPoint ? 'text-yellow-300' : 'text-white')}>{i.quantity}</span>}
                    {i.quantity <= i.reorderPoint && i.quantity > 0 && <AlertTriangle className="w-3 h-3 text-yellow-400 inline ml-1" />}
                  </td>
                  <td className="px-3 py-1.5 text-right text-gray-400 font-mono tabular-nums">{i.reorderPoint}</td>
                  <td className="px-3 py-1.5 text-right text-[10px] text-gray-400 tabular-nums">{i.daysOfStock == null ? '—' : `${Math.round(i.daysOfStock)}d`}</td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap">
                    {editing?.sku === i.sku ? (
                      <>
                        <button type="button" onClick={() => void commitEdit()} className="text-[10px] text-cyan-300 underline mr-2">Save</button>
                        <button type="button" onClick={() => setEditing(null)} className="text-[10px] text-gray-400 underline">Cancel</button>
                      </>
                    ) : (
                      <>
                        <button type="button" aria-label={`Count ${i.sku}`} onClick={() => setEditing({ sku: i.sku, kind: 'count', value: String(i.quantity) })} className="text-[10px] text-gray-400 hover:text-cyan-300 underline mr-2">Count</button>
                        <button type="button" aria-label={`Move ${i.sku}`} onClick={() => setEditing({ sku: i.sku, kind: 'move', value: i.bin })} className="text-[10px] text-gray-400 hover:text-cyan-300 underline">Move</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
export default WarehouseInventory;
