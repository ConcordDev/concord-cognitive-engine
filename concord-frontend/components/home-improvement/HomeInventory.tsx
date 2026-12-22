'use client';

import { useState, useEffect, useCallback } from 'react';
import { localDateString } from '@/components/household/household-math';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { MAX_MONEY, moneyOutOfRange } from './hi-shared';
import {
  Boxes, Plus, Trash2, Loader2, ShieldCheck, ShieldAlert,
  ShieldX, FileText, Package, Pencil,
} from 'lucide-react';

interface Asset {
  id: string;
  name: string;
  category: string;
  room: string;
  brand: string;
  model: string;
  serial: string;
  purchaseDate: string;
  purchasePrice: number;
  warrantyExpires: string;
  manualUrl: string;
  notes: string;
  warrantyStatus: 'none' | 'active' | 'expiring' | 'expired';
  daysToExpiry: number | null;
  createdAt: string;
}
interface InventoryResult {
  assets: Asset[];
  count: number;
  totalValue: number;
  warrantiesActive: number;
  warrantiesExpiring: number;
  warrantiesExpired: number;
}

const DOMAIN = 'home-improvement';
const ROOMS = ['kitchen', 'bathroom', 'bedroom', 'living_room', 'basement', 'garage', 'exterior', 'whole_house', 'other'];
const CATEGORIES = ['appliance', 'hvac', 'electronics', 'furniture', 'fixture', 'tool', 'system', 'other'];

const WARRANTY_STYLE: Record<string, { cls: string; icon: typeof ShieldCheck; label: string }> = {
  active: { cls: 'text-neon-green', icon: ShieldCheck, label: 'Active' },
  expiring: { cls: 'text-yellow-400', icon: ShieldAlert, label: 'Expiring' },
  expired: { cls: 'text-red-400', icon: ShieldX, label: 'Expired' },
  none: { cls: 'text-gray-400', icon: Package, label: 'No warranty' },
};

export function HomeInventory() {
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: '', category: 'appliance', room: 'kitchen', brand: '', model: '', serial: '',
    purchaseDate: '', purchasePrice: '', warrantyExpires: '', manualUrl: '', notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await lensRun<InventoryResult>(DOMAIN, 'inventory-list', { today: localDateString() });
    if (data.ok && data.result) setResult(data.result);
    else setError(data.error || 'Failed to load inventory');
    setLoading(false);
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!form.name.trim()) return;
    setBusy(true); setError(null);
    const { data } = await lensRun(DOMAIN, 'inventory-add', {
      ...form, purchasePrice: Number(form.purchasePrice) || 0,
    });
    if (data.ok) {
      setForm({ name: '', category: 'appliance', room: 'kitchen', brand: '', model: '', serial: '', purchaseDate: '', purchasePrice: '', warrantyExpires: '', manualUrl: '', notes: '' });
      setShowForm(false);
      await load();
    } else setError(data.error || 'Failed to add asset');
    setBusy(false);
  };

  const remove = async (id: string) => {
    setBusy(true);
    const { data } = await lensRun(DOMAIN, 'inventory-delete', { id });
    if (data.ok) await load();
    setBusy(false);
  };

  // FIX-home-improvement-011: assets gain an edit path (inventory-update).
  const [editingAsset, setEditingAsset] = useState<string | null>(null);
  const [assetEdit, setAssetEdit] = useState({
    name: '', category: 'appliance', room: 'kitchen', brand: '', model: '', serial: '',
    purchaseDate: '', purchasePrice: '', warrantyExpires: '', manualUrl: '', notes: '',
  });
  const saveAsset = async (id: string) => {
    if (!assetEdit.name.trim()) return;
    setBusy(true); setError(null);
    const { data } = await lensRun(DOMAIN, 'inventory-update', {
      id, ...assetEdit, purchasePrice: Number(assetEdit.purchasePrice) || 0,
    });
    if (data.ok) { setEditingAsset(null); await load(); }
    else setError(data.error || 'Failed to update asset');
    setBusy(false);
  };

  const assets = result?.assets || [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold flex items-center gap-2 text-sm">
          <Boxes className="w-4 h-4 text-neon-purple" /> Home Inventory
          <span className="text-xs text-gray-400">({result?.count || 0})</span>
        </h3>
        <button onClick={() => setShowForm((v) => !v)} className="text-xs flex items-center gap-1 text-neon-purple hover:text-purple-300">
          <Plus className="w-3.5 h-3.5" /> Add asset
        </button>
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      {result && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-neon-purple">${result.totalValue.toLocaleString()}</p>
            <p className="text-xs text-gray-400">Total value</p>
          </div>
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-neon-green">{result.warrantiesActive}</p>
            <p className="text-xs text-gray-400">Warranties active</p>
          </div>
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-yellow-400">{result.warrantiesExpiring}</p>
            <p className="text-xs text-gray-400">Expiring soon</p>
          </div>
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-red-400">{result.warrantiesExpired}</p>
            <p className="text-xs text-gray-400">Expired</p>
          </div>
        </div>
      )}

      {showForm && (
        <div className="panel p-3 space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Asset name" className="input-lattice" />
            <select value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} className="input-lattice">
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={form.room} onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))} className="input-lattice">
              {ROOMS.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}
            </select>
            <input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} placeholder="Brand" className="input-lattice" />
            <input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} placeholder="Model" className="input-lattice" />
            <input value={form.serial} onChange={(e) => setForm((f) => ({ ...f, serial: e.target.value }))} placeholder="Serial #" className="input-lattice" />
            <label className="text-xs text-gray-400">Purchase date
              <input value={form.purchaseDate} onChange={(e) => setForm((f) => ({ ...f, purchaseDate: e.target.value }))} type="date" className="input-lattice w-full" />
            </label>
            <input value={form.purchasePrice} onChange={(e) => setForm((f) => ({ ...f, purchasePrice: e.target.value }))} type="number" min={0} placeholder="Purchase price $" className="input-lattice" />
            {Number(form.purchasePrice) < 0 ? <span role="note" className="col-span-full text-xs text-rose-300">Price can&apos;t be negative.</span> : Number(form.purchasePrice) > MAX_MONEY && <span role="note" className="col-span-full text-xs text-rose-300">Price must be ${MAX_MONEY.toLocaleString()} or less.</span>}
            <label className="text-xs text-gray-400">Warranty expires
              <input value={form.warrantyExpires} onChange={(e) => setForm((f) => ({ ...f, warrantyExpires: e.target.value }))} type="date" className="input-lattice w-full" />
            </label>
          </div>
          <input value={form.manualUrl} onChange={(e) => setForm((f) => ({ ...f, manualUrl: e.target.value }))} placeholder="Manual URL (optional)" className="input-lattice w-full" />
          <input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Notes" className="input-lattice w-full" />
          <button onClick={add} disabled={busy || !form.name.trim() || moneyOutOfRange(form.purchasePrice)} className="btn-neon green w-full text-sm disabled:opacity-50">
            {busy ? 'Saving...' : 'Add Asset'}
          </button>
          {!form.name.trim() && <span role="note" className="text-xs text-gray-400">Asset name is required.</span>}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-gray-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading inventory...</div>
      ) : assets.length === 0 ? (
        <p className="text-xs text-gray-400">No assets registered. Track appliances, warranties and manuals.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {assets.map((a) => {
            const w = WARRANTY_STYLE[a.warrantyStatus];
            const WIcon = w.icon;
            return (
              <div key={a.id} className="panel p-3 space-y-1">
                <div className="flex items-start justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{a.name}</p>
                    <p className="text-xs text-gray-400">{a.category} · {a.room.replace(/_/g, ' ')}{a.brand ? ` · ${a.brand}` : ''}{a.model ? ` ${a.model}` : ''}</p>
                  </div>
                  <span className="flex items-center gap-1">
                    <button type="button" aria-label={`Edit asset ${a.name}`} disabled={busy}
                      onClick={() => {
                        setEditingAsset(editingAsset === a.id ? null : a.id);
                        setAssetEdit({
                          name: a.name, category: a.category, room: a.room, brand: a.brand || '', model: a.model || '',
                          serial: a.serial || '', purchaseDate: a.purchaseDate || '', purchasePrice: String(a.purchasePrice || ''),
                          warrantyExpires: a.warrantyExpires || '', manualUrl: a.manualUrl || '', notes: a.notes || '',
                        });
                      }}
                      className="text-gray-400 hover:text-gray-100 p-1">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <StickyDeleteConfirm onConfirm={() => remove(a.id)} armAriaLabel="Delete" confirmAriaLabel="Confirm delete" className="text-gray-400 hover:text-red-400 p-1" armLabel={<Trash2 className="w-3.5 h-3.5" />} disabled={busy} />
                  </span>
                </div>
                {editingAsset === a.id && (
                  <div className="space-y-2 border-t border-lattice-border pt-2">
                    <input value={assetEdit.name} onChange={(e) => setAssetEdit((f) => ({ ...f, name: e.target.value }))}
                      aria-label="Edit asset name" placeholder="Asset name" className="input-lattice w-full" />
                    <div className="grid grid-cols-2 gap-2">
                      <input value={assetEdit.brand} onChange={(e) => setAssetEdit((f) => ({ ...f, brand: e.target.value }))}
                        aria-label="Edit asset brand" placeholder="Brand" className="input-lattice" />
                      <input value={assetEdit.model} onChange={(e) => setAssetEdit((f) => ({ ...f, model: e.target.value }))}
                        aria-label="Edit asset model" placeholder="Model" className="input-lattice" />
                      <input value={assetEdit.serial} onChange={(e) => setAssetEdit((f) => ({ ...f, serial: e.target.value }))}
                        aria-label="Edit asset serial" placeholder="Serial" className="input-lattice" />
                      <input value={assetEdit.purchasePrice} onChange={(e) => setAssetEdit((f) => ({ ...f, purchasePrice: e.target.value }))}
                        aria-label="Edit asset purchase price" type="number" min={0} placeholder="Purchase price" className="input-lattice" />
                      {moneyOutOfRange(assetEdit.purchasePrice) && <span role="note" className="col-span-full text-xs text-rose-300">Price must be between $0 and ${MAX_MONEY.toLocaleString()}.</span>}
                      <input value={assetEdit.purchaseDate} onChange={(e) => setAssetEdit((f) => ({ ...f, purchaseDate: e.target.value }))}
                        aria-label="Edit asset purchase date" type="date" className="input-lattice" />
                      <input value={assetEdit.warrantyExpires} onChange={(e) => setAssetEdit((f) => ({ ...f, warrantyExpires: e.target.value }))}
                        aria-label="Edit asset warranty expiry" type="date" className="input-lattice" />
                    </div>
                    <input value={assetEdit.notes} onChange={(e) => setAssetEdit((f) => ({ ...f, notes: e.target.value }))}
                      aria-label="Edit asset notes" placeholder="Notes" className="input-lattice w-full" />
                    <div className="flex gap-2">
                      <button type="button" onClick={() => saveAsset(a.id)} disabled={busy || !assetEdit.name.trim() || moneyOutOfRange(assetEdit.purchasePrice)}
                        className="btn-primary px-3 py-1.5 text-xs disabled:opacity-40">Save changes</button>
                      <button type="button" onClick={() => setEditingAsset(null)}
                        className="btn-secondary px-3 py-1.5 text-xs">Cancel</button>
                      {!assetEdit.name.trim() && <span role="note" className="text-xs text-gray-400 self-center">Name is required.</span>}
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3 text-xs">
                  <span className={`flex items-center gap-1 ${w.cls}`}><WIcon className="w-3.5 h-3.5" />{w.label}</span>
                  {a.daysToExpiry != null && a.warrantyStatus !== 'expired' && (
                    <span className="text-gray-400">{a.daysToExpiry} days left</span>
                  )}
                  {a.purchasePrice > 0 && <span className="text-neon-purple">${a.purchasePrice.toLocaleString()}</span>}
                </div>
                {(a.serial || a.manualUrl) && (
                  <div className="flex items-center gap-3 text-xs text-gray-400">
                    {a.serial && <span>SN: {a.serial}</span>}
                    {a.manualUrl && <a href={a.manualUrl} target="_blank" rel="noopener noreferrer" className="text-neon-cyan flex items-center gap-0.5"><FileText className="w-3 h-3" /> manual</a>}
                  </div>
                )}
                {a.notes && <p className="text-xs text-gray-400">{a.notes}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
