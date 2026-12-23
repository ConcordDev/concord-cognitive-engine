'use client';

/**
 * The Counter — Food as its own app under the platform's left bar and top bar only.
 * A glazed-tile backsplash carries the room tiles; the rooms sit on a terrazzo counter.
 * One recipe box, one pantry, one week and one set of photos feed every room, and every
 * number on screen is a food.* action result (server/domains/food.js).
 */
import './counter.css';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookOpen, CalendarDays, CookingPot, NotebookPen, Package, ShoppingBasket } from 'lucide-react';
import { counterFontVars } from './counterFonts';
import { useRecipes } from './useRecipes';
import { useAllergens } from './useAllergens';
import { usePantry, usePhotos, useWeek, thisWeek } from './useKitchen';
import { TonightRoom } from './TonightRoom';
import { CookingMove, RecipesRoom } from './RecipesRoom';
import { WeekRoom } from './WeekRoom';
import { ListRoom } from './ListRoom';
import { PantryRoom } from './PantryRoom';
import { DiaryRoom } from './DiaryRoom';
import { CookMode } from './CookMode';
import type { Recipe } from './lib';

export type CounterRoom = 'tonight' | 'recipes' | 'week' | 'list' | 'pantry' | 'diary';
export const COUNTER_ROOMS: { id: CounterRoom; label: string; key: string; icon: typeof BookOpen; line: string }[] = [
  { id: 'tonight', label: 'Tonight', key: '1', icon: CookingPot, line: 'What is for dinner, and what to use up.' },
  { id: 'recipes', label: 'Recipes', key: '2', icon: BookOpen, line: 'Every recipe you keep, drawn from what is in it.' },
  { id: 'week', label: 'Week', key: '3', icon: CalendarDays, line: 'Drag recipes onto the days. The list builds itself.' },
  { id: 'list', label: 'List', key: '4', icon: ShoppingBasket, line: 'One trip, by aisle, with your pantry left off.' },
  { id: 'pantry', label: 'Pantry', key: '5', icon: Package, line: 'What you have, what to use soon, what you can cook.' },
  { id: 'diary', label: 'Diary', key: '6', icon: NotebookPen, line: 'What you ate today, if you want to keep track.' },
];

export function CounterApp({ initialRoom = 'tonight', footer }: { initialRoom?: CounterRoom; footer?: ReactNode }) {
  const [room, setRoom] = useState<CounterRoom>(initialRoom);
  const [openId, setOpenId] = useState<string | null>(null);
  const [cooking, setCooking] = useState<{ recipe: Recipe; servings: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const box = useRecipes();
  const allergens = useAllergens();
  const pantry = usePantry();
  const photos = usePhotos();
  const week = useWeek(thisWeek());

  // A change in the box can change the allergen flags and what the pantry can cook.
  useEffect(() => { void allergens.refresh(); void pantry.refresh(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.recipes]);

  const go = useCallback((r: CounterRoom) => { setRoom(r); if (r !== 'recipes') setOpenId(null); }, []);
  const openRecipe = useCallback((id: string) => { setOpenId(id); setRoom('recipes'); }, []);
  const startImport = useCallback(() => { setOpenId(null); setImporting(true); setRoom('recipes'); }, []);
  const cook = useCallback((recipe: Recipe, servings: number) => setCooking({ recipe, servings }), []);

  // Keys 1–6 move between rooms (shown on each tile); typing in a field never does.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (cooking || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const r = COUNTER_ROOMS.find((x) => x.key === e.key);
      if (r) { e.preventDefault(); go(r.id); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [go, cooking]);

  const meta = COUNTER_ROOMS.find((r) => r.id === room)!;
  const today = useMemo(() => new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), []);
  const tiles = (where: 'top' | 'bar') => (
    <nav data-lens-tabbar={where === 'top' ? undefined : ''} className={where === 'top' ? 'ct-rooms' : 'ct-tabbar'} aria-label={where === 'top' ? 'Kitchen rooms' : 'Kitchen rooms (phone)'}>
      {COUNTER_ROOMS.map((r) => {
        const Icon = r.icon;
        return (
          <button key={r.id} type="button" className="ct-room" aria-current={room === r.id ? 'page' : undefined} onClick={() => go(r.id)} title={`${r.label} (${r.key})`}>
            <Icon aria-hidden="true" /> <span>{r.label}</span> <kbd aria-hidden="true">{r.key}</kbd>
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className={`ct ${counterFontVars}`} data-room={room}>
      <header className="ct-splash ct-noprint">
        <div className="ct-splash-row">
          <div className="ct-plaque">
            <p className="ct-eyebrow">{today}</p>
            <h1 className="ct-h">{meta.label}</h1>
            <p>{meta.line}</p>
          </div>
          {tiles('top')}
        </div>
      </header>

      <main className="ct-counter" id="ct-main">
        <CookingMove onMoved={async () => { await box.reload(); await pantry.refresh(); }} />
        {room === 'tonight' && (
          <TonightRoom box={box} pantry={pantry} week={week} photos={photos} flags={allergens.flags}
            onOpen={openRecipe} onCook={cook} onGo={go} onImport={startImport} />
        )}
        {room === 'recipes' && (
          <RecipesRoom box={box} photos={photos} pantry={pantry} flags={allergens.flags} allergens={allergens}
            openId={openId} onOpen={setOpenId} onCook={cook} onGo={go} importing={importing} setImporting={setImporting}
            onPlanned={() => void week.refresh()} />
        )}
        {room === 'week' && <WeekRoom recipes={box.recipes} photos={photos} onOpen={openRecipe} onChanged={() => void week.refresh()} />}
        {room === 'list' && <ListRoom onGo={go} />}
        {room === 'pantry' && <PantryRoom pantry={pantry} recipes={box.recipes} photos={photos} onOpen={openRecipe} />}
        {room === 'diary' && <DiaryRoom />}
        {footer}
      </main>

      {tiles('bar')}

      {cooking && (
        <CookMode recipe={cooking.recipe} servings={cooking.servings} onClose={() => setCooking(null)}
          onDone={async () => { const used = await box.markCooked(cooking.recipe.id, cooking.servings, '', true); void pantry.refresh(); return used; }} />
      )}
    </div>
  );
}
