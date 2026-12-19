'use client';

import './tin.css';
import { tinFontVars } from './tinFonts';
import { RecipeBox } from './RecipeBox';
import { useState } from 'react';
import { CookMode } from './CookMode';
import { useRecipes } from './useRecipes';
import type { TinRecipe } from './lib';

/** The Recipes room: one box, read by the plan, the list and Cook Mode. */
export function TinRecipes({ startImport, box: shared, flags, onGo }: { startImport?: boolean; box?: ReturnType<typeof useRecipes>; flags?: Record<string, string[]>; onGo?: (room: 'pantry') => void }) {
  const own = useRecipes();
  const box = shared ?? own;
  const [cooking, setCooking] = useState<{ recipe: TinRecipe; servings: number } | null>(null);
  return (
    <div className={`tin ${tinFontVars}`} data-testid="tin-recipes">
      <RecipeBox box={box} onCook={(recipe, servings) => setCooking({ recipe, servings })} startImport={startImport} flags={flags} onGo={onGo} />
      {cooking && (
        <CookMode recipe={cooking.recipe} servings={cooking.servings} onClose={() => setCooking(null)}
          onDone={() => box.markCooked(cooking.recipe.id, cooking.servings, '', true)} />
      )}
    </div>
  );
}
