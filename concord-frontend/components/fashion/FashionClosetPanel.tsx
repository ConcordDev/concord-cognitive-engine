'use client';

/**
 * FashionClosetPanel — wardrobe item grid with add, wear logging,
 * category filter, laundry/availability status (clean/dirty/at
 * cleaner/lent out) with a status filter for "what can I wear right
 * now," and cost-per-wear value ratings.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Repeat, Scissors, Eye, Shirt, Pencil, Camera } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { BOUNDS } from '@/lib/bounds';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { onRovingTabsKeyDown, rovingTabIndex } from '@/lib/a11y/roving-tabs';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { closetItemEditInput, CLOSET_COST_MAX } from './closet-item-edit';
import { closetEmptyCopy } from './closet-empty-copy';
import { keepFile } from '@/lib/keep-file';

/** A phone photo shrunk to at most `max` px on its long side, as JPEG base64 (no data: prefix). */
async function photoB64(file: File, max = 1024): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1] || null;
  } catch { return null; }
}

interface Item {
  id: string; name: string; category: string; brand: string | null; color: string | null;
  season: string; cost: number; timesWorn: number; costPerWear: number | null; valueRating: string;
  photo: string | null; bgRemoved?: boolean; bgRemovalMode?: string; laundryStatus: LaundryStatus;
}

type LaundryStatus = 'clean' | 'dirty' | 'at_cleaner' | 'lent_out';

const CATEGORIES = ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory', 'bag', 'activewear'];
const VALUE_COLOR: Record<string, string> = {
  excellent: 'text-emerald-400', good: 'text-sky-400', moderate: 'text-amber-400',
  poor: 'text-rose-400', unworn: 'text-zinc-400',
};
const LAUNDRY_STATUSES: LaundryStatus[] = ['clean', 'dirty', 'at_cleaner', 'lent_out'];
const LAUNDRY_LABEL: Record<LaundryStatus, string> = {
  clean: 'Clean', dirty: 'Dirty', at_cleaner: 'At cleaner', lent_out: 'Lent out',
};
const LAUNDRY_COLOR: Record<LaundryStatus, string> = {
  clean: 'border-emerald-700/50 bg-emerald-950/40 text-emerald-300',
  dirty: 'border-amber-700/50 bg-amber-950/40 text-amber-300',
  at_cleaner: 'border-sky-700/50 bg-sky-950/40 text-sky-300',
  lent_out: 'border-zinc-600 bg-zinc-800/60 text-zinc-300',
};

export function FashionClosetPanel({ onChange }: { onChange: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [laundryFilter, setLaundryFilter] = useState<LaundryStatus | ''>('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', category: 'top', brand: '', color: '', cost: '', photo: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: '', category: 'top', brand: '', color: '', cost: '' });
  const [bgBusy, setBgBusy] = useState<string | null>(null);
  const [visionBusy, setVisionBusy] = useState(false);
  const [visionNote, setVisionNote] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  // The preview is built from the id the upload returned, never from text in
  // the photo-link box, so nothing typed there reaches an image address.
  const [photoMediaId, setPhotoMediaId] = useState<string | null>(null);
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null); setVisionNote(null); setUploading(true);
    try {
      await keepFile(file, form.name.trim() || 'Closet photo', async (mediaId) => {
        setPhotoMediaId(mediaId);
        setForm((f) => ({ ...f, photo: `/api/media/${encodeURIComponent(mediaId)}/stream` }));
      }, 'fashion-closet');
      setPhotoFile(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The upload failed. Try again.');
    } finally { setUploading(false); }
  };

  const refresh = useCallback(async () => {
    setLoading(true);
    const params: Record<string, string> = {};
    if (filter) params.category = filter;
    if (laundryFilter) params.laundryStatus = laundryFilter;
    const r = await lensRun('fashion', 'item-list', params);
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load closet items.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setItems(r.data?.result?.items || []);
    setLoading(false);
  }, [filter, laundryFilter]);

  useEffect(() => { void refresh(); }, [refresh]);

  const add = async () => {
    if (!form.name.trim()) { setError('Item name is required.'); return; }
    // FIX-fashion-006 completion (CB-1451): the name's TITLE bound is a
    // spoken refusal here, like the cost below — the field's old
    // maxLength cap truncated silently and the item saved cut at 200.
    if (form.name.trim().length > BOUNDS.TITLE) { setError('Name must be 200 characters or less.'); return; }
    const costText = form.cost.trim();
    if (costText !== '') {
      const c = Number(costText);
      if (!Number.isFinite(c) || c < 0 || c > CLOSET_COST_MAX) { setError('Cost must be between $0 and $1,000,000.'); return; }
    }
    const r = await lensRun('fashion', 'item-add', {
      name: form.name.trim(), category: form.category, brand: form.brand.trim(),
      color: form.color.trim(), cost: Number(form.cost) || 0, photo: form.photo.trim(),
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ name: '', category: 'top', brand: '', color: '', cost: '', photo: '' });
    setPhotoFile(null); setPhotoMediaId(null);
    setShowAdd(false); setError(null); setVisionNote(null);
    await refresh(); onChange();
  };
  const beginEdit = (item: Item) => {
    setEditingId(item.id);
    setEditForm({
      name: item.name,
      category: item.category,
      brand: item.brand || '',
      color: item.color || '',
      cost: Number.isFinite(item.cost) ? String(item.cost) : '',
    });
    setError(null);
  };
  const saveEdit = async (id: string) => {
    const built = closetItemEditInput(id, editForm);
    if (!built.ok) { setError(built.error); return; }
    const r = await lensRun('fashion', 'item-update', built.input);
    if (r.data?.ok === false) { setError(r.data?.error || 'Item was not updated.'); return; }
    setEditingId(null);
    setError(null);
    await refresh();
    onChange();
  };
  const wear = async (id: string) => { await lensRun('fashion', 'item-wear', { id }); await refresh(); onChange(); };
  const del = async (id: string) => { await lensRun('fashion', 'item-delete', { id }); await refresh(); onChange(); };
  const setLaundry = async (id: string, laundryStatus: LaundryStatus) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, laundryStatus } : i)));
    const r = await lensRun('fashion', 'item-update', { id, laundryStatus });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed to update laundry status'); }
    await refresh(); onChange();
  };
  const removeBg = async (id: string) => {
    setBgBusy(id); setError(null);
    const r = await lensRun('fashion', 'item-remove-bg', { id });
    setBgBusy(null);
    if (r.data?.ok === false) { setError(r.data?.error || 'Background removal failed'); return; }
    await refresh();
  };
  const analyzePhoto = async () => {
    if (!form.photo.trim()) { setError('Add a photo first.'); return; }
    setVisionBusy(true); setVisionNote(null); setError(null);
    // An uploaded photo is private to you, so it's sent as the picture itself.
    const b64 = photoFile ? await photoB64(photoFile) : null;
    const r = await lensRun('fashion', 'vision', b64 ? { imageB64: b64 } : { imageUrl: form.photo.trim() });
    setVisionBusy(false);
    if (r.data?.ok === false) { setError(r.data?.error || 'Vision analysis unavailable'); return; }
    const content = (r.data?.result as { content?: string } | undefined)?.content;
    setVisionNote(content || 'No description returned.');
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        {/* FIX-fashion-011 (remainder): the category strip the ticket names
            is THIS one — PR #2502 wired the section nav above it instead, so
            live these nine controls were plain buttons: nine Tab stops, no
            arrows, no tab semantics. The strip now carries the shared
            roving-tabs contract (lib/a11y/roving-tabs): a tablist with one
            Tab stop, Left/Right/Home/End move focus and open the category. */}
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Closet categories" onKeyDown={onRovingTabsKeyDown}>
          <button type="button" role="tab" aria-selected={filter === ''} tabIndex={rovingTabIndex(filter === '', 0, true)} onClick={() => setFilter('')}
            className={cn('text-[11px] px-2 py-0.5 rounded-full border', filter === '' ? 'border-fuchsia-700/50 bg-fuchsia-950/40 text-fuchsia-300' : 'border-zinc-700 text-zinc-400')}>
            All
          </button>
          {CATEGORIES.map((c, i) => (
            <button key={c} type="button" role="tab" aria-selected={filter === c} tabIndex={rovingTabIndex(filter === c, i + 1, true)} onClick={() => setFilter(c)}
              className={cn('text-[11px] px-2 py-0.5 rounded-full border capitalize', filter === c ? 'border-fuchsia-700/50 bg-fuchsia-950/40 text-fuchsia-300' : 'border-zinc-700 text-zinc-400')}>
              {c}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-fuchsia-600 hover:bg-fuchsia-500 text-white rounded-lg shrink-0">
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <Shirt className="w-3 h-3 text-zinc-400 shrink-0" />
        <span className="text-[10px] text-zinc-400 shrink-0">What can I wear:</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={() => setLaundryFilter('')}
            aria-pressed={laundryFilter === ''}
            className={cn('text-[11px] px-2 py-0.5 rounded-full border', laundryFilter === '' ? 'border-fuchsia-700/50 bg-fuchsia-950/40 text-fuchsia-300' : 'border-zinc-700 text-zinc-400')}>
            Any status
          </button>
          {LAUNDRY_STATUSES.map((ls) => (
            <button key={ls} type="button" onClick={() => setLaundryFilter(ls)}
              aria-pressed={laundryFilter === ls}
              className={cn('text-[11px] px-2 py-0.5 rounded-full border', laundryFilter === ls ? LAUNDRY_COLOR[ls] : 'border-zinc-700 text-zinc-400')}>
              {LAUNDRY_LABEL[ls]}
            </button>
          ))}
        </div>
      </div>

      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {showAdd && (
        <div className="grid grid-cols-3 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
          <input placeholder="Item name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="col-span-2 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          {form.name.trim().length > BOUNDS.TITLE && <span role="note" className="col-span-full text-xs text-rose-300">Name must be 200 characters or less.</span>}
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100">
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input placeholder="Brand" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <input placeholder="Color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <input placeholder="Cost ($)" inputMode="decimal" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          {form.cost.trim() !== '' && Number(form.cost) < 0 && <span role="note" className="col-span-full text-xs text-rose-300">Cost can&apos;t be negative.</span>}
          {form.cost.trim() !== '' && Number(form.cost) > CLOSET_COST_MAX && <span role="note" className="col-span-full text-xs text-rose-300">Cost must be $1,000,000 or less.</span>}
          <div className="col-span-2 flex items-center gap-2">
            <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-zinc-800 px-2 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700">
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              {photoMediaId ? 'Change photo' : 'Add photo'}
              <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Add a photo"
                data-testid="closet-photo-input" disabled={uploading}
                onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {photoMediaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/media/${encodeURIComponent(photoMediaId)}/stream`} alt="Photo to add" className="h-8 w-8 rounded object-cover" data-testid="closet-photo-preview" />
            ) : (
              <input placeholder="or paste a photo link" value={form.photo} onChange={(e) => { setForm({ ...form, photo: e.target.value }); setPhotoFile(null); setPhotoMediaId(null); setVisionNote(null); }}
                className="min-w-0 flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            )}
          </div>
          <button type="button" onClick={analyzePhoto} disabled={visionBusy || !form.photo.trim()}
            className="flex items-center justify-center gap-1 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 text-xs font-medium rounded-lg px-2 py-1.5">
            {visionBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
            Analyze photo
          </button>
          {visionNote && (
            <p className="col-span-3 text-[11px] text-zinc-400 bg-zinc-950/60 border border-zinc-800 rounded-lg px-2.5 py-2">
              <span className="text-fuchsia-300 font-semibold">AI read of this photo</span> (not auto-filled — use it to fill the fields yourself): {visionNote}
            </p>
          )}
          <button type="button" onClick={add}
            className="col-span-3 bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-medium rounded-lg px-2 py-1.5">Add to closet</button>
        </div>
      )}

      {items.length === 0 ? (
        <div className="text-center text-zinc-400 text-sm italic py-10 border border-zinc-800 rounded-xl">
          {closetEmptyCopy({
            category: filter,
            laundryLabel: laundryFilter ? LAUNDRY_LABEL[laundryFilter] : null,
          })}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2">
          {items.map((i) => (
            <li key={i.id} className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
              {i.photo && (
                <div className={cn('mb-2 rounded-lg overflow-hidden flex items-center justify-center h-28',
                  i.bgRemoved
                    ? 'bg-[conic-gradient(at_50%_50%,#27272a_25%,#18181b_0_50%,#27272a_0_75%,#18181b_0)] bg-[length:16px_16px]'
                    : i.bgRemovalMode === 'css-mask'
                      ? 'bg-zinc-100 [mask-image:radial-gradient(ellipse_70%_85%_at_center,#000_60%,transparent_100%)]'
                      : 'bg-zinc-950')}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- external arbitrary image host */}
                  <img src={i.photo} alt={i.name} className="max-h-28 object-contain" />
                </div>
              )}
              <div className="flex items-start justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-zinc-100 truncate">{i.name}</p>
                  <p className="text-[10px] text-zinc-400 capitalize">
                    {i.category}{i.brand ? ` · ${i.brand}` : ''}{i.color ? ` · ${i.color}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button aria-label={`Edit ${i.name}`} type="button" onClick={() => beginEdit(i)} className="text-zinc-400 hover:text-fuchsia-300">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <StickyDeleteConfirm
                    onConfirm={() => del(i.id)}
                    armAriaLabel={`Delete ${i.name}`}
                    confirmAriaLabel={`Confirm delete ${i.name}`}
                    className="text-zinc-600 hover:text-rose-400"
                    armLabel={<Trash2 className="w-3.5 h-3.5" />}
                  />
                </div>
              </div>
              {editingId === i.id && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <input aria-label={`Name for ${i.name}`} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="col-span-2 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-zinc-100" />
                  {editForm.name.trim().length > BOUNDS.TITLE && <span role="note" className="col-span-2 text-xs text-rose-300">Name must be 200 characters or less.</span>}
                  <select aria-label={`Category for ${i.name}`} value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                    className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-zinc-100">
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <input aria-label={`Cost for ${i.name}`} inputMode="decimal" value={editForm.cost} onChange={(e) => setEditForm({ ...editForm, cost: e.target.value })}
                    className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-zinc-100" placeholder="Cost" />
                  <input aria-label={`Brand for ${i.name}`} value={editForm.brand} onChange={(e) => setEditForm({ ...editForm, brand: e.target.value })}
                    className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-zinc-100" placeholder="Brand" />
                  <input aria-label={`Color for ${i.name}`} value={editForm.color} onChange={(e) => setEditForm({ ...editForm, color: e.target.value })}
                    className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs text-zinc-100" placeholder="Color" />
                  <button type="button" onClick={() => saveEdit(i.id)}
                    className="col-span-2 bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-medium rounded-lg px-2 py-1">
                    Save
                  </button>
                </div>
              )}
              {i.photo && !i.bgRemoved && (
                <button type="button" onClick={() => removeBg(i.id)} disabled={bgBusy === i.id}
                  className="flex items-center gap-1 mt-2 px-2 py-0.5 text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg disabled:opacity-50">
                  {bgBusy === i.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Scissors className="w-3 h-3" />}
                  {i.bgRemovalMode === 'css-mask' ? 'Re-cut background' : 'Remove background'}
                </button>
              )}
              {i.bgRemoved && (
                <span className="inline-block mt-2 text-[10px] text-emerald-400">Flat-lay cutout applied</span>
              )}
              <label className="block mt-2">
                <span className="sr-only">Laundry status for {i.name}</span>
                <select
                  value={i.laundryStatus}
                  onChange={(e) => setLaundry(i.id, e.target.value as LaundryStatus)}
                  className={cn('w-full text-[11px] rounded-lg border px-2 py-1 bg-zinc-950', LAUNDRY_COLOR[i.laundryStatus] || LAUNDRY_COLOR.clean)}
                >
                  {LAUNDRY_STATUSES.map((ls) => (
                    <option key={ls} value={ls}>{LAUNDRY_LABEL[ls]}</option>
                  ))}
                </select>
              </label>
              <div className="flex items-center justify-between mt-2">
                <span className="text-[10px] text-zinc-400">
                  worn {i.timesWorn}× ·{' '}
                  <span className={VALUE_COLOR[i.valueRating]}>
                    {i.costPerWear != null ? `$${i.costPerWear}/wear` : 'unworn'}
                  </span>
                </span>
                <button type="button" onClick={() => wear(i.id)}
                  className="flex items-center gap-1 px-2 py-0.5 text-[11px] bg-fuchsia-600 hover:bg-fuchsia-500 text-white rounded-lg">
                  <Repeat className="w-3 h-3" /> Wear
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
