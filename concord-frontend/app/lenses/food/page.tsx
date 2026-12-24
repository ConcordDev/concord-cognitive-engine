'use client';

/**
 * /lenses/food — the Counter.
 *
 * Food is one app (components/food/counter/CounterApp): a glazed-tile backsplash with six rooms
 * (Tonight, Recipes, Week, List, Pantry, Diary) on a terrazzo counter, under the platform's
 * shared left bar and top bar only. Every view reads and writes through registered food.*
 * actions (server/domains/food.js). Running a restaurant is its own app, /lenses/restaurant; the
 * older tools stay folded at the foot of the page for the records already made with them.
 */

import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { CounterApp } from '@/components/food/counter/CounterApp';
import { RestaurantTools } from '@/components/food/counter/RestaurantTools';

export default function FoodLensPage() {
  useLensNav('food');
  return (
    <LensShell lensId="food" asMain={false} className="h-full">
      <CounterApp footer={<RestaurantTools />} />
    </LensShell>
  );
}
