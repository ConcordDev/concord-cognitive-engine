'use client';

// One recipe store: every room reads and writes the lens-state recipes through these calls.
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import type { TinRecipe } from './lib';

export interface RecipeInput {
  title: string; servings?: number; prepMin?: number; cookMin?: number; slot?: string; notes?: string;
  tags?: string[]; ingredients?: { item: string; qty: number | null; unit: string; raw?: string }[]; steps?: string[]; sourceUrl?: string;
  calories?: number; protein?: number; carbs?: number; fat?: number;
}

export function useRecipes() {
  const [recipes, setRecipes] = useState<TinRecipe[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const { data } = await lensRun<{ recipes: TinRecipe[] }>('food', 'recipe-list', {});
    if (data.ok && data.result) { setRecipes(data.result.recipes || []); setError(null); }
    else setError(data.message || data.error || 'Could not load your recipes.');
    setLoaded(true);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const add = useCallback(async (input: RecipeInput) => {
    const { data } = await lensRun<{ recipe: TinRecipe }>('food', 'recipe-add', input as unknown as Record<string, unknown>);
    if (!data.ok) throw new Error(data.message || data.error || 'Could not save the recipe.');
    await reload();
    return data.result!.recipe;
  }, [reload]);

  const update = useCallback(async (id: string, input: Partial<RecipeInput>) => {
    const { data } = await lensRun<{ recipe: TinRecipe }>('food', 'recipe-update', { id, ...input } as Record<string, unknown>);
    if (!data.ok) throw new Error(data.message || data.error || 'Could not save the changes.');
    await reload();
    return data.result!.recipe;
  }, [reload]);

  const remove = useCallback(async (id: string) => {
    const { data } = await lensRun('food', 'recipe-delete', { id });
    if (!data.ok) throw new Error(data.message || data.error || 'Could not delete the recipe.');
    await reload();
  }, [reload]);

  const markCooked = useCallback(async (id: string, servings: number, note = '', usePantry = false) => {
    const { data } = await lensRun<{ pantryUsed?: { item: string; used: number; left: number; unit: string }[] }>('food', 'recipe-cooked', { recipeId: id, servings, note, usePantry });
    if (!data.ok) throw new Error(data.message || data.error || 'Could not record that you cooked it.');
    await reload();
    return data.result?.pantryUsed ?? [];
  }, [reload]);

  return { recipes, loaded, error, reload, add, update, remove, markCooked };
}
