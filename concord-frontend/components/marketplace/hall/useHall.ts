'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, type Code, type Dispatch, type Listing, type Order, type Review, type Shop, type Thread } from './data';

export interface Hall {
  shop: Shop | null; listings: Listing[]; selling: Order[]; getting: Order[]; codes: Code[]; reviews: Review[]; reviewAvg: number | null; reviewDist: Record<string, number>;
  threads: Thread[]; dispatch: Dispatch[]; saved: { listingId: string; title: string; onShelf: boolean }[]; views: Record<string, number>;
}
const EMPTY: Hall = { shop: null, listings: [], selling: [], getting: [], codes: [], reviews: [], reviewAvg: null, reviewDist: {}, threads: [], dispatch: [], saved: [], views: {} };
/** Does one thing, reloads, and says how it went. Resolves true only when the server said yes. */
export type Act = (fn: () => Promise<string>) => Promise<boolean>;
export type HallState = ReturnType<typeof useHall>;

export function useHall() {
  const [data, setData] = useState<Hall>(EMPTY);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [failure, setFailure] = useState('');
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useRef(false);

  const load = useCallback(async () => {
    try {
      const [shop, l, o, g, c, p, r, t, d, s, v] = await Promise.all([
        ask<{ shop: Shop }>('shop-get'), ask<{ listings: Listing[] }>('listings-list'), ask<{ orders: Order[] }>('orders-list'), ask<{ orders: Order[] }>('orders-for-buyer'),
        ask<{ coupons: Code[] }>('coupons-list'), ask<{ promotions: Code[] }>('promotions-list'), ask<{ reviews: Review[]; avgRating: number | null; distribution: Record<string, number> }>('reviews-list'),
        ask<{ threads: Thread[] }>('messages-threads'), ask<{ profiles: Dispatch[] }>('shipping-profiles-list'), ask<{ saved: Hall['saved'] }>('saved-listings-list'),
        ask<{ listings: { listingId: string; views: number }[] }>('analytics-by-listing', { days: 365 }),
      ]);
      setData({
        shop: shop.shop, listings: l.listings, selling: o.orders, getting: g.orders, codes: [...c.coupons, ...p.promotions.map((x) => ({ ...x, old: true }))],
        reviews: r.reviews, reviewAvg: r.avgRating, reviewDist: r.distribution, threads: t.threads, dispatch: d.profiles, saved: s.saved,
        views: Object.fromEntries(v.listings.map((x) => [x.listingId, x.views])),
      });
      setState('ready'); once.current = true;
    } catch (e) {
      if (once.current) throw e; // a refresh that fails leaves what is on screen alone
      setFailure((e as Error).message); setState('failed');
    }
  }, []);
  useEffect(() => { queueMicrotask(() => void load().catch(() => undefined)); }, [load]);
  // Another person can order or write at any moment: look again when this tab is looked at.
  useEffect(() => {
    const again = () => { if (once.current && document.visibilityState === 'visible') void load().catch(() => undefined); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [load]);

  const act: Act = useCallback(async (fn) => {
    setSaid(null); setBusy(true);
    try {
      let text: string;
      try { text = await fn(); } catch (e) { setSaid({ text: (e as Error).message, bad: true }); return false; }
      try { await load(); if (text) setSaid({ text }); } catch { setSaid({ text: `${text} The page could not refresh; reload to see it.` }); }
      return true;
    } finally { setBusy(false); }
  }, [load]);
  const retry = () => { setState('loading'); void load(); };
  return { ...data, state, failure, retry, said, setSaid, act, busy, load };
}
