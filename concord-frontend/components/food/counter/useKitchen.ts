'use client';

// Shared kitchen state beside the recipe box: the pantry (with "what can I cook" from the
// server's pantry-match), recipe photos, and the week. Every number comes from a food.* action.
import { useCallback, useEffect, useState } from 'react';
import { addDays, food, isoDay, weekStart } from './kitchenApi';

export interface PantryItem { id: string; itemName: string; qty: number; unit: string; purchaseDate: string; expirationDate: string | null; location: string; state: 'ok' | 'soon' | 'expired' }
export interface Match { recipeId: string; title: string; total: number; have: string[]; missing: string[]; expired: string[]; useSoon: string[]; matchPct: number }

export function usePantry() {
  const [items, setItems] = useState<PantryItem[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([
        food<{ items: PantryItem[] }>('pantry-list'),
        food<{ matches: Match[] }>('pantry-match', { limit: 12 }),
      ]);
      setItems(p.items || []); setMatches(m.matches || []); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the pantry.'); }
    setLoaded(true);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const add = useCallback(async (input: Record<string, unknown>) => { await food('pantry-add', input); await refresh(); }, [refresh]);
  const remove = useCallback(async (id: string) => {
    const before = items;
    setItems((all) => all.filter((i) => i.id !== id));
    try { await food('pantry-delete', { id }); await refresh(); }
    catch (e) { setItems(before); throw e; }
  }, [items, refresh]);
  return { items, matches, loaded, error, refresh, add, remove };
}

export interface Photo { id: string; recipeId: string; dataUrl: string; caption: string; stepNumber: number | null; createdAt: string }

/** Shrink a picked photo in the browser before it is sent (long side 1280 px, JPEG). */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file is not a picture this browser can read.')); i.src = url; });
    const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext('2d');
    if (!g) throw new Error('This browser cannot resize pictures.');
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

export function usePhotos() {
  const [byRecipe, setByRecipe] = useState<Record<string, Photo[]>>({});
  const refresh = useCallback(async () => {
    try {
      const r = await food<{ photos: Photo[] }>('recipe-photo-list');
      const m: Record<string, Photo[]> = {};
      for (const p of r.photos || []) (m[p.recipeId] ||= []).push(p);
      setByRecipe(m);
    } catch { /* photos are extra: plates are drawn without them */ }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const add = useCallback(async (recipeId: string, file: File, caption = '') => {
    if (!/^image\//.test(file.type)) throw new Error('Choose a picture file.');
    const dataUrl = await shrink(file);
    await food('recipe-photo-add', { recipeId, dataUrl, caption });
    await refresh();
  }, [refresh]);
  const remove = useCallback(async (id: string) => { await food('recipe-photo-delete', { id }); await refresh(); }, [refresh]);
  const cover = useCallback((recipeId: string) => byRecipe[recipeId]?.find((p) => p.stepNumber == null)?.dataUrl ?? byRecipe[recipeId]?.[0]?.dataUrl ?? null, [byRecipe]);
  return { byRecipe, refresh, add, remove, cover };
}

export interface PlanCell { date: string; slot: string; recipeId: string; title: string; servings: number; calories: number; missing?: boolean; allergenHits: { allergen: string }[] }
export interface Week { startDate: string; dates: string[]; cells: PlanCell[]; totalsByDay: Record<string, { calories: number; protein: number; carbs: number; fat: number }> }

export function useWeek(start: Date) {
  const startIso = isoDay(start);
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try { setWeek(await food<Week>('meal-plan-week', { startDate: startIso, days: 7 })); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load the week.'); }
  }, [startIso]);
  useEffect(() => { void refresh(); }, [refresh]);
  return { week, error, refresh, startIso };
}

export const thisWeek = () => weekStart(new Date());
export { addDays, isoDay };
