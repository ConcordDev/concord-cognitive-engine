'use client';

// Running a restaurant is its own app now (/lenses/restaurant). The tools that used to share this
// page stay reachable, folded, for the records people already made with them.
import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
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
      <p>Running a restaurant? Bookings, plate costs, ordering, prep and shifts are in <Link href="/lenses/restaurant">Restaurant</Link>.</p>
      <button type="button" className="ct-btn-quiet" style={{ justifySelf: 'start', paddingLeft: 0 }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Older restaurant tools
      </button>
      {open && (
        <>
          <p className="ct-muted ct-small">Anything you kept with these is still here. Restaurant can bring in your tables, bookings and reviews from Your Page.</p>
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
