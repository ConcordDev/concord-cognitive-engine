'use client';

import './tin.css';
import { useEffect } from 'react';
import { tinFontVars } from './tinFonts';
import { TinRecipes } from './TinRecipes';
import { WeekRoom } from './WeekRoom';
import { ShoppingRoom } from './ShoppingRoom';
import { PantryRoom } from './PantryRoom';
import { TrackRoom } from './TrackRoom';
import { AllergenBar } from './AllergenBar';
import { useRecipes } from './useRecipes';
import { useAllergens } from './useAllergens';

export type TinRoom = 'recipes' | 'week' | 'shopping' | 'pantry' | 'track';
export const TIN_ROOMS: { id: TinRoom; label: string; keys: string }[] = [
  { id: 'recipes', label: 'Recipes', keys: 'r' },
  { id: 'week', label: 'Week', keys: 'w' },
  { id: 'shopping', label: 'Shopping', keys: 's' },
  { id: 'pantry', label: 'Pantry', keys: 'p' },
  { id: 'track', label: 'Track', keys: 't' },
];

/** The five rooms of a home kitchen. One recipe box feeds all of them. */
export function TinApp({ room, startImport, onGo }: { room: TinRoom; startImport?: boolean; onGo?: (room: TinRoom) => void }) {
  const box = useRecipes();
  const al = useAllergens();
  // A change in the box can change what the allergen check says.
  useEffect(() => { void al.refresh(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.recipes]);
  return (
    <div className={`tin tin-fade ${tinFontVars}`} data-room={room} key={room}>
      {room === 'recipes' && <><AllergenBar a={al} /><div style={{ height: 12 }} /><TinRecipes box={box} flags={al.flags} startImport={startImport} onGo={onGo} /></>}
      {room === 'week' && <WeekRoom recipes={box.recipes} />}
      {room === 'shopping' && <ShoppingRoom />}
      {room === 'pantry' && <PantryRoom />}
      {room === 'track' && <TrackRoom />}
    </div>
  );
}
