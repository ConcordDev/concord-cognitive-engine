'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';

/**
 * Develop entry — real develop/preset/mask controls wired to the
 * photography macros (photo-list, develop-set/reset, preset create/list/
 * apply/delete, mask create/list/update/delete). The panel owns its loads;
 * one call site per macro.
 */

const ADJ_DEFS: { key: string; label: string; min: number; max: number; step: number; neutral?: number; unit?: string }[] = [
  { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.1 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1 },
  { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1 },
  { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: 'Clarity', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: 'Temperature', min: 2000, max: 50000, step: 100, neutral: 6500, unit: ' K' },
  { key: 'tint', label: 'Tint', min: -150, max: 150, step: 1 },
  { key: 'dehaze', label: 'Dehaze', min: -100, max: 100, step: 1 },
];

const MASK_KINDS = ['brush', 'linear-gradient', 'radial-gradient', 'subject', 'sky', 'background'];
export const MASK_WORDS: Record<string, string> = { brush: 'Brush', 'linear-gradient': 'Straight fade', 'radial-gradient': 'Round fade', subject: 'Subject', sky: 'Sky', background: 'Background' };

interface Photo {
  id: string;
  title: string;
  filename: string;
  develop?: Record<string, number>;
  appliedPreset?: string | null;
}

interface Preset {
  id: string;
  name: string;
  adjustments?: Record<string, number>;
}

interface Mask {
  id: string;
  kind: string;
  name: string;
}

function rows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function EditingPanel({ reloadKey = '', focusPhotoId = null }: { reloadKey?: string; focusPhotoId?: string | null } = {}) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photoId, setPhotoId] = useState('');
  const photoIdRef = useRef('');
  photoIdRef.current = photoId;
  const [adjustments, setAdjustments] = useState<Record<string, number>>({});
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [masks, setMasks] = useState<Mask[]>([]);
  const [maskKind, setMaskKind] = useState(MASK_KINDS[0]);
  const [maskName, setMaskName] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    lensRun<{ photos?: Photo[] }>('photography', 'photo-list', {})
      .then((res) => {
        if (cancelled) return;
        const list = rows<Photo>(res.data?.result?.photos);
        setPhotos(list);
        // Keep the photo being edited if it's still there; else the one the
        // roll asked for; else the newest.
        const cur = photoIdRef.current;
        const pick = list.find((p) => p.id === focusPhotoId) || list.find((p) => p.id === cur) || list[0];
        if (pick && pick.id !== cur) {
          setPhotoId(pick.id);
          setAdjustments(pick.develop || {});
        }
      })
      .catch(() => { if (!cancelled) setStatus('Could not load photos.'); });
    lensRun<{ presets?: Preset[] }>('photography', 'preset-list', {})
      .then((res) => {
        if (cancelled) return;
        setPresets(rows<Preset>(res.data?.result?.presets));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [reloadKey, focusPhotoId]);

  useEffect(() => {
    if (!photoId) return;
    let cancelled = false;
    lensRun<{ masks?: Mask[] }>('photography', 'mask-list', { photoId })
      .then((res) => {
        if (cancelled) return;
        setMasks(rows<Mask>(res.data?.result?.masks));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [photoId]);

  const selected = photos.find((p) => p.id === photoId) || null;

  const pickPhoto = (id: string) => {
    setPhotoId(id);
    const row = photos.find((p) => p.id === id);
    setAdjustments(row?.develop || {});
    setStatus('');
  };

  const applyDevelop = useCallback(async () => {
    if (!photoId || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun<{ photo?: Photo }>('photography', 'develop-set', { id: photoId, adjustments });
      if (!res.data?.ok) throw new Error(res.data?.error || 'Could not apply develop settings.');
      if (res.data.result?.photo?.develop) setAdjustments(res.data.result.photo.develop);
      setStatus('Develop settings applied.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not apply develop settings.');
    } finally {
      setBusy(false);
    }
  }, [photoId, adjustments, busy]);

  const resetDevelop = useCallback(async () => {
    if (!photoId || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun('photography', 'develop-reset', { id: photoId });
      if (!res.data?.ok) throw new Error(res.data?.error || 'Could not reset develop settings.');
      setAdjustments({});
      setStatus('Develop settings reset.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not reset develop settings.');
    } finally {
      setBusy(false);
    }
  }, [photoId, busy]);

  const savePreset = useCallback(async () => {
    const name = presetName.trim();
    if (!name || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun<{ preset?: Preset }>('photography', 'preset-create', { name, adjustments });
      if (!res.data?.ok || !res.data.result?.preset) throw new Error(res.data?.error || 'Could not save preset.');
      setPresets((prev) => [...prev, res.data.result!.preset!]);
      setPresetName('');
      setStatus(`Preset “${name}” saved.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save preset.');
    } finally {
      setBusy(false);
    }
  }, [presetName, adjustments, busy]);

  const applyPreset = useCallback(async (preset: Preset) => {
    if (!photoId || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun<{ photo?: Photo }>('photography', 'preset-apply', { photoId, presetId: preset.id });
      if (!res.data?.ok) throw new Error(res.data?.error || 'Could not apply preset.');
      if (preset.adjustments) setAdjustments(preset.adjustments);
      setStatus(`Preset “${preset.name}” applied.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not apply preset.');
    } finally {
      setBusy(false);
    }
  }, [photoId, busy]);

  const deletePreset = useCallback(async (id: string) => {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun('photography', 'preset-delete', { id });
      if (!res.data?.ok) throw new Error(res.data?.error || 'Could not delete preset.');
      setPresets((prev) => prev.filter((p) => p.id !== id));
      setStatus('Preset deleted.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not delete preset.');
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const addMask = useCallback(async () => {
    if (!photoId || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun<{ mask?: Mask }>('photography', 'mask-create', {
        photoId,
        kind: maskKind,
        name: maskName.trim() || maskKind,
      });
      if (!res.data?.ok || !res.data.result?.mask) throw new Error(res.data?.error || 'Could not add mask.');
      setMasks((prev) => [...prev, res.data.result!.mask!]);
      setMaskName('');
      setStatus('Mask added.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not add mask.');
    } finally {
      setBusy(false);
    }
  }, [photoId, maskKind, maskName, busy]);

  const deleteMask = useCallback(async (maskId: string) => {
    if (!photoId || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await lensRun('photography', 'mask-delete', { photoId, maskId });
      if (!res.data?.ok) throw new Error(res.data?.error || 'Could not delete mask.');
      setMasks((prev) => prev.filter((m) => m.id !== maskId));
      setStatus('Mask deleted.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not delete mask.');
    } finally {
      setBusy(false);
    }
  }, [photoId, busy]);

  return (
    <section data-testid="ph-develop" aria-label="Develop" className="mt-6 rounded-2xl border border-white/10 bg-zinc-950 px-6 py-5">
      <h2 className="font-vault text-[1.5rem] leading-8 text-zinc-100">Develop</h2>
      {photos.length === 0 ? (
        <p className="mt-3 text-[14px] text-lattice-muted">No photos to develop yet.</p>
      ) : (
        <div className="mt-4 space-y-5">
          <label className="block text-[14px] text-zinc-400">
            Photo
            <select
              aria-label="Photo to edit"
              value={photoId}
              disabled={busy}
              onChange={(event) => pickPhoto(event.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            >
              {photos.map((photo) => (
                <option key={photo.id} value={photo.id}>{photo.title || photo.filename}</option>
              ))}
            </select>
          </label>
          {selected?.appliedPreset ? (
            <p className="text-[13px] text-lattice-muted">Preset applied: {selected.appliedPreset}</p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {ADJ_DEFS.map((def) => (
              <label key={def.key} className="block text-[13px] text-zinc-400">
                {def.label}: {adjustments[def.key] ?? def.neutral ?? 0}{def.unit ?? ''}
                <input
                  type="range"
                  aria-label={def.label}
                  min={def.min}
                  max={def.max}
                  step={def.step}
                  value={adjustments[def.key] ?? def.neutral ?? 0}
                  disabled={busy || !photoId}
                  onChange={(event) => setAdjustments((prev) => ({ ...prev, [def.key]: Number(event.target.value) }))}
                  className="mt-1 w-full"
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { void applyDevelop(); }}
              disabled={busy || !photoId}
              className="rounded-full bg-teal-400 px-4 py-2 text-[14px] font-medium text-black disabled:opacity-60"
            >
              Apply develop
            </button>
            <button
              type="button"
              onClick={() => { void resetDevelop(); }}
              disabled={busy || !photoId}
              className="rounded-full border border-white/15 px-4 py-2 text-[14px] text-zinc-200 disabled:opacity-60"
            >
              Reset
            </button>
          </div>
          <div>
            <h3 className="text-[14px] font-medium text-zinc-200">Presets</h3>
            <div className="mt-2 flex gap-2">
              <input
                data-testid="ph-preset-name"
                aria-label="Preset name"
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                placeholder="Preset name"
                className="w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-lattice-muted"
              />
              <button
                type="button"
                onClick={() => { void savePreset(); }}
                disabled={busy || !presetName.trim() || !photoId}
                className="shrink-0 rounded-full border border-white/15 px-4 py-2 text-[14px] text-zinc-200 disabled:opacity-60"
              >
                Save preset
              </button>
            </div>
            {presets.length > 0 && (
              <ul className="mt-3 space-y-2">
                {presets.map((preset) => (
                  <li key={preset.id} className="flex items-center justify-between gap-2 text-[14px] text-zinc-200">
                    <span>{preset.name}</span>
                    <span className="flex gap-2">
                      <button type="button" onClick={() => { void applyPreset(preset); }} disabled={busy || !photoId} className="text-teal-300 underline disabled:opacity-60">
                        Apply
                      </button>
                      <button type="button" onClick={() => { void deletePreset(preset.id); }} disabled={busy} className="text-zinc-400 underline disabled:opacity-60">
                        Delete
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="text-[14px] font-medium text-zinc-200">Masks</h3>
            <div className="mt-2 flex gap-2">
              <select
                aria-label="Mask kind"
                value={maskKind}
                disabled={busy || !photoId}
                onChange={(event) => setMaskKind(event.target.value)}
                className="rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
              >
                {MASK_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{MASK_WORDS[kind] || kind}</option>
                ))}
              </select>
              <input
                data-testid="ph-mask-name"
                aria-label="Mask name"
                value={maskName}
                onChange={(event) => setMaskName(event.target.value)}
                placeholder="Mask name (optional)"
                className="w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-lattice-muted"
              />
              <button
                type="button"
                onClick={() => { void addMask(); }}
                disabled={busy || !photoId}
                className="shrink-0 rounded-full border border-white/15 px-4 py-2 text-[14px] text-zinc-200 disabled:opacity-60"
              >
                Add mask
              </button>
            </div>
            {masks.length > 0 && (
              <ul className="mt-3 space-y-2">
                {masks.map((mask) => (
                  <li key={mask.id} className="flex items-center justify-between gap-2 text-[14px] text-zinc-200">
                    <span>{mask.name} ({mask.kind})</span>
                    <button type="button" onClick={() => { void deleteMask(mask.id); }} disabled={busy} className="text-zinc-400 underline disabled:opacity-60">
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {status ? (
        <p role="status" className="mt-4 text-[14px] text-zinc-300">{status}</p>
      ) : null}
    </section>
  );
}
