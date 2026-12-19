'use client';

import { useEffect, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { MobileTabBar } from '@/components/mobile/MobileTabBar';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { FoodYelpSection } from '@/components/food/FoodYelpSection';
import { OpenFoodFactsSearch } from '@/components/food/OpenFoodFactsSearch';
import { BreweryPanel } from '@/components/food/BreweryPanel';
import { UsdaFoodSearch } from '@/components/cooking/UsdaFoodSearch';
import { FoodActionPanel } from '@/components/food/FoodActionPanel';
import { FoodKitchenWorkbench, type KitchenGroup } from '@/components/food/FoodKitchenWorkbench';
import { TinApp, type TinRoom } from '@/components/food/tin/TinApp';
import { PipingProvider } from '@/components/panel-polish';
import { useViewport } from '@/hooks/useViewport';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { AlertTriangle, CalendarDays, ChefHat as TabChef, Compass, Package, Salad, ClipboardList, ShoppingCart, UtensilsCrossed } from 'lucide-react';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import LiveFeed, { adaptToLiveFeedArticles } from '@/components/lens/LiveFeed';

/** Home kitchen rooms, plus restaurant tools behind a switch that starts off. */
export type FoodView = TinRoom | 'kitchen' | 'discover' | 'ops';

const HOME_VIEWS: { id: FoodView; label: string; keys: string; icon: typeof TabChef }[] = [
  { id: 'recipes', label: 'Recipes', keys: 'r', icon: TabChef },
  { id: 'week', label: 'Week', keys: 'w', icon: CalendarDays },
  { id: 'shopping', label: 'Shopping', keys: 's', icon: ShoppingCart },
  { id: 'pantry', label: 'Pantry', keys: 'p', icon: Package },
  { id: 'track', label: 'Track', keys: 't', icon: Salad },
];
const RESTAURANT_VIEWS: { id: FoodView; label: string; keys: string; icon: typeof TabChef }[] = [
  { id: 'kitchen', label: 'Kitchen', keys: 'k', icon: UtensilsCrossed },
  { id: 'discover', label: 'Discover', keys: 'd', icon: Compass },
  { id: 'ops', label: 'Ops', keys: 'o', icon: ClipboardList },
];
const RESTAURANT_KEY = 'food.restaurantTools';

export default function FoodLensPage() {
  useLensNav('food');
  useLensIdentity('food');
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('food');
  const [activeView, setActive] = useState<FoodView>('recipes');
  const { isMobile, isTouch } = useViewport();
  const phone = isMobile || isTouch;
  const [restaurant, setRestaurant] = useState(false);
  useEffect(() => {
    try { setRestaurant(localStorage.getItem(RESTAURANT_KEY) === '1'); } catch { /* storage blocked: stays off */ }
  }, []);
  const toggleRestaurant = (on: boolean) => {
    setRestaurant(on);
    try { localStorage.setItem(RESTAURANT_KEY, on ? '1' : '0'); } catch { /* not saved */ }
    if (!on && ['kitchen', 'discover', 'ops'].includes(activeView)) setActive('recipes');
  };
  const views = restaurant ? [...HOME_VIEWS, ...RESTAURANT_VIEWS] : HOME_VIEWS;

  useLensCommand(
    views.map((v) => ({ id: `tab-${v.id}`, keys: v.keys, description: v.label, category: 'navigation' as const, action: () => setActive(v.id) })),
    { lensId: 'food' },
  );

  const tabs = views.map((v) => ({ id: v.id, label: v.label, icon: v.icon, keys: v.keys }));

  return (
    <LensShell lensId="food" asMain={false}>

      <DepthBadge lensId="food" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="food"
        crumb="Food"
        subtitle="Your recipes, the week, the shopping, the pantry."
        actions={(
          <>
            <label className="flex items-center gap-2 text-xs text-gray-300">
              <input type="checkbox" checked={restaurant} onChange={(e) => toggleRestaurant(e.target.checked)} />
              Restaurant tools
            </label>
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
          </>
        )}
        tabs={phone ? undefined : tabs}
        activeTab={activeView}
        onTab={(id) => setActive(id as FoodView)}
        tabsLabel="Food views"
        cta={{ label: 'Plan the week', icon: CalendarDays, onClick: () => setActive('week'), title: 'Open the week (W)' }}
      >
        <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <p className="text-sm text-amber-200">
            Not nutritional or dietary advice. Numbers come from logged recipes and Open Food Facts — not a clinician.
          </p>
        </div>

        <div key={activeView} className="space-y-4">
          {(HOME_VIEWS.some((v) => v.id === activeView)) && <TinApp room={activeView as TinRoom} onGo={(r) => setActive(r)} />}
          {restaurant && activeView === 'kitchen' && <FoodKitchenWorkbench group={'kitchen' as KitchenGroup} />}
          {restaurant && activeView === 'discover' && (
            <div className="space-y-4">
              <FoodYelpSection />
              <UsdaFoodSearch domain="food" />
              <BreweryPanel domain="food" />
              <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
                <OpenFoodFactsSearch />
              </section>
            </div>
          )}
          {restaurant && activeView === 'ops' && (
            <PipingProvider>
              <FoodActionPanel />
            </PipingProvider>
          )}
        </div>

        <LiveFeed
          articles={adaptToLiveFeedArticles(realtimeData as Record<string, unknown> | null)}
          domain="food"
          isLive={isLive}
          lastUpdated={lastUpdated}
          limit={8}
        />
        <RealtimeDataPanel domain="food" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
        <section className="mt-4">
          <LensFeedButton domain="food" label="Live food-product feed" />
        </section>
        <MobileTabBar
          tabs={views.map((v) => ({ id: v.id, label: v.label, icon: v.icon }))}
          active={activeView}
          onSelect={(id) => setActive(id as FoodView)}
          className="pr-[4.75rem]"
        />
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
