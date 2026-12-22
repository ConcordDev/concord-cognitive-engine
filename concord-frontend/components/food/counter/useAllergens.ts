'use client';

import { useCallback, useEffect, useState } from 'react';
import { food } from './kitchenApi';

export interface AllergenFlag { recipeId: string; title: string; hits: { allergen: string; ingredient: string }[] }

/** The household's allergen list and which recipes trip it. Matched on ingredient words. */
export function useAllergens() {
  const [allergens, setAllergens] = useState<string[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  const [flags, setFlags] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const g = await food<{ allergens: string[]; known: string[] }>('household-allergens-get');
      setAllergens(g.allergens); setKnown(g.known);
      const c = await food<{ flagged: AllergenFlag[] }>('allergen-check');
      const m: Record<string, string[]> = {};
      for (const f of c.flagged) m[f.recipeId] = [...new Set(f.hits.map((h) => h.allergen))];
      setFlags(m); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load your allergens.'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const save = useCallback(async (next: string[]) => {
    const prev = allergens;
    setAllergens(next);
    try { await food('household-allergens-set', { allergens: next }); await refresh(); }
    catch (e) { setAllergens(prev); setError(e instanceof Error ? e.message : 'Could not save.'); }
  }, [allergens, refresh]);

  return { allergens, known, flags, error, save, refresh };
}
