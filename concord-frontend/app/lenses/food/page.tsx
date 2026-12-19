'use client';

/**
 * /lenses/food — the Counter.
 *
 * Food is one app (components/food/counter/CounterApp): a glazed-tile backsplash with six rooms
 * (Tonight, Recipes, Week, List, Pantry, Diary) on a terrazzo counter, under the platform's
 * shared left bar and top bar only. Every view reads and writes through registered food.*
 * actions (server/domains/food.js). The restaurant back-of-house tools are moving to their own
 * Restaurant app (docs/lens-specs/restaurant-product-sheet.md); until it exists they stay
 * reachable, collapsed and labelled, at the foot of the page.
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
