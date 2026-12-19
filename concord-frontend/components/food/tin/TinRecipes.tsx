'use client';

import './tin.css';
import { tinFontVars } from './tinFonts';
import { RecipeBox } from './RecipeBox';
import { useRecipes } from './useRecipes';
import type { TinRecipe } from './lib';

/** The Recipes room: one box, read by the plan, the list and Cook Mode. */
export function TinRecipes({ onCook, startImport }: { onCook?: (r: TinRecipe, servings: number) => void; startImport?: boolean }) {
  const box = useRecipes();
  return (
    <div className={`tin ${tinFontVars}`} data-testid="tin-recipes">
      <RecipeBox box={box} onCook={onCook} startImport={startImport} />
    </div>
  );
}
