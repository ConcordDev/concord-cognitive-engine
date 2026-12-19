'use client';

// The restaurant back-of-house and discovery tools that used to share the Food page. The owner
// moved them to their own Restaurant app (Dec 17); until that app exists they stay reachable
// here, collapsed, and only load when opened.
import { useState } from 'react';
import dynamic from 'next/dynamic';
import { PipingProvider } from '@/components/panel-polish';

const Loading = () => <p className="ct-muted ct-small" aria-busy="true">Loading…</p>;
const FoodKitchenWorkbench = dynamic(() => import('@/components/food/FoodKitchenWorkbench').then((m) => m.FoodKitchenWorkbench), { loading: Loading });
const FoodYelpSection = dynamic(() => import('@/components/food/FoodYelpSection').then((m) => m.FoodYelpSection), { loading: Loading });
const FoodActionPanel = dynamic(() => import('@/components/food/FoodActionPanel').then((m) => m.FoodActionPanel), { loading: Loading });

type Tool = 'kitchen' | 'discover' | 'ops';

export function RestaurantTools() {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>('kitchen');
  return (
    <section className="ct-card ct-pad ct-stack ct-noprint" aria-label="Restaurant tools">
      <button type="button" className="ct-btn-quiet" style={{ justifySelf: 'start', paddingLeft: 0 }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Restaurant tools (moving to their own app)
      </button>
      {open && (
        <>
          <p className="ct-muted ct-small">Plate costing, prep lists, ordering and the restaurant directory. These are for running a restaurant, not a home kitchen, and are moving to a Restaurant app of their own.</p>
          <div className="ct-filters" role="group" aria-label="Restaurant tool">
            {(['kitchen', 'discover', 'ops'] as Tool[]).map((t) => (
              <button key={t} type="button" className="ct-chip" aria-pressed={tool === t} onClick={() => setTool(t)}>{t === 'kitchen' ? 'Kitchen' : t === 'discover' ? 'Restaurants' : 'Operations'}</button>
            ))}
          </div>
          {tool === 'kitchen' && <FoodKitchenWorkbench group="kitchen" />}
          {tool === 'discover' && <FoodYelpSection />}
          {tool === 'ops' && <PipingProvider><FoodActionPanel /></PipingProvider>}
        </>
      )}
    </section>
  );
}
