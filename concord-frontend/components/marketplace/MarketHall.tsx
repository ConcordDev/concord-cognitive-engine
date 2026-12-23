'use client';

/**
 * Marketplace — The Market Hall (approved look, Ramaj 2026-12-22).
 *
 * Money is OFF. Purchases are not open: there is no cart, checkout,
 * fee, commission, payout, earnings or coin amount anywhere in this
 * surface. Listings and orders are records. Price-0 listings are
 * Free and stay free; a priced listing shows words, not a number,
 * while purchases are closed. A listing goes on the shelf only when
 * publishing is confirmed by the server — a draft stays in the back
 * room and has no public views. Counts state their basis: low stock
 * is a subset of published, never a third bucket. Review averages
 * are computed from real reviews. Analytics visits are tracked
 * visits only. Message threads are kept here as a record; Concord
 * does not deliver them to buyers yet.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Store, LayoutGrid, Package, TrendingUp, Tag, Star, MessageSquare,
  Search, Plus, Download, CalendarDays, FolderOpen, Check,
  AlertTriangle, Loader2, Eye, Pencil, Trash2, Send, Truck,
  RotateCcw, Sparkles,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';

type Room = 'shop' | 'listings' | 'orders' | 'analytics' | 'promotions' | 'reviews' | 'messages';
const ROOMS: { id: Room; label: string; icon: typeof Store }[] = [
  { id: 'shop', label: 'Shop', icon: Store },
  { id: 'listings', label: 'Listings', icon: LayoutGrid },
  { id: 'orders', label: 'Orders', icon: Package },
  { id: 'analytics', label: 'Analytics', icon: TrendingUp },
  { id: 'promotions', label: 'Promotions', icon: Tag },
  { id: 'reviews', label: 'Reviews', icon: Star },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
];

const TERRA = '#c1502e';
const INK = '#3d2c1e';
const SAGE = '#6f7f5e';
const WOOD = '#4a3423';
const BRASS = '#a87f35';
const LOW_STOCK_MAX = 5;
const PAGE = 24;

interface Shop {
  id: string; ownerId: string; name: string; slug: string; tagline?: string;
  bio?: string; active?: boolean; policies?: { shipping?: string; returns?: string; custom?: string };
  createdAt?: string;
}
interface Listing {
  id: string; number?: string; ownerId?: string; title: string; kind: string;
  priceUsd: number; description?: string; tags?: string[]; images?: string[];
  stockQty: number | null; status: string; createdAt?: string; publishedAt?: string | null;
}
interface BrowseListing {
  listingId: string; sellerId: string; shopName: string; number?: string;
  title: string; kind: string; priceUsd: number; description?: string;
  tags?: string[]; images?: string[]; stockQty: number | null;
  avgRating: number | null; reviewCount: number; salesCount: number; publishedAt?: string;
}
interface Order {
  id: string; number?: string; listingId: string; listingTitle: string;
  qty: number; buyerName?: string; status: string; paymentStatus?: string;
  placedAt?: string; shippedAt?: string | null; deliveredAt?: string | null;
  trackingNumber?: string; carrier?: string; notes?: string; refundReason?: string;
}
interface Promotion {
  id: string; number?: string; code: string; kind: string; amount: number;
  validFrom?: string; validUntil?: string; active: boolean; usageCount?: number;
}
interface Coupon {
  id: string; number?: string; code: string; kind: string; amount: number;
  active: boolean; live?: boolean; redemptions?: number; startsAt?: string; endsAt?: string;
  buyQty?: number; getQty?: number;
}
interface Review {
  id: string; number?: string; targetType: string; targetId: string;
  reviewerName?: string; rating: number; title?: string; body?: string;
  sellerReply?: string; createdAt?: string;
}
interface ThreadSummary {
  id: string; number?: string; orderId?: string; subject: string;
  buyerName?: string; messageCount: number; unread: boolean; lastMessageAt?: string;
}
interface ThreadMessage { id: string; from: string; text: string; at: string; read?: boolean }
interface Thread extends ThreadSummary { messages: ThreadMessage[] }
interface Variation { id?: string; sku?: string; optionName: string; optionValue: string; stockQty: number | null }

const KIND_LABEL: Record<string, string> = {
  digital_download: 'Digital download', physical_good: 'Physical good',
  service: 'Service', subscription: 'Subscription', music_track: 'Music track',
  music_album: 'Music album', merch_apparel: 'Merch · apparel',
  merch_print: 'Merch · print', merch_vinyl: 'Merch · vinyl', merch_other: 'Merch',
};
const KINDS = Object.keys(KIND_LABEL);

async function run<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('marketplace', action, input);
  if (!r.data?.ok) throw new Error(r.data?.error || `${action} failed`);
  return r.data.result as T;
}
async function safe<T>(action: string, input: Record<string, unknown>, fallback: T): Promise<T> {
  try { return await run<T>(action, input); } catch { return fallback; }
}
function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const isLow = (l: { status?: string; stockQty: number | null }) =>
  l.status === 'published' && l.stockQty !== null && l.stockQty > 0 && l.stockQty <= LOW_STOCK_MAX;
const isOut = (l: { status?: string; stockQty: number | null }) =>
  l.status === 'published' && l.stockQty !== null && l.stockQty <= 0;
function stockWords(l: { status?: string; stockQty: number | null }): string {
  if (l.stockQty === null) return 'Stock not counted';
  if (l.stockQty <= 0) return 'Out of stock';
  if (isLow(l)) return `Low stock — ${l.stockQty} left`;
  return `${l.stockQty} in stock`;
}
function statusWords(l: Listing): string {
  if (l.status === 'draft') return 'Draft — back room';
  if (l.status === 'archived') return 'Archived';
  if (isOut(l)) return 'Published · Out of stock';
  if (isLow(l)) return 'Published · Low stock';
  return 'Published — on the shelf';
}
const priceWords = (priceUsd: number) => (priceUsd === 0 ? 'Free' : 'Priced — purchases not open');
const orderWords = (o: Order): string => {
  switch (o.status) {
    case 'pending': return 'Awaiting payment record';
    case 'paid': return o.paymentStatus === 'recorded_offline' ? 'Recorded offline — to ship' : 'Payment recorded — to ship';
    case 'shipped': return 'Shipped';
    case 'delivered': return 'Delivered';
    case 'refunded': return 'Returned';
    default: return o.status;
  }
};

const card = 'rounded-2xl border border-[#e3d3b8] bg-[#fffaf0] shadow-[0_1px_0_#e9dcC4,0_10px_24px_-18px_rgba(74,52,35,0.55)]';
const input = 'min-h-[40px] w-full rounded-lg border border-[#d8c49c] bg-white/80 px-3 py-2 text-[15px] text-[#3d2c1e] outline-none focus:border-[#c1502e] focus:ring-2 focus:ring-[#c1502e]/25';
const label = 'block text-[13px] font-semibold uppercase tracking-wide text-[#7a5c3e]';
const btnGhost = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-[#cbb287] bg-[#fff6e6] px-3 py-2 text-[15px] font-medium text-[#4a3423] hover:bg-[#f7ead2] disabled:opacity-50';
const btnTerra = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#c1502e] px-4 py-2 text-[15px] font-semibold text-[#fff7ea] shadow-[0_8px_18px_-10px_rgba(193,80,46,0.9)] hover:bg-[#a8431f] disabled:opacity-50';
const chip = (active: boolean) =>
  `inline-flex min-h-[40px] items-center rounded-full border px-3 py-1.5 text-[14px] font-medium ${active ? 'border-[#4a3423] bg-[#4a3423] text-[#fff7ea]' : 'border-[#d8c49c] bg-[#fffaf0] text-[#4a3423] hover:bg-[#f7ead2]'}`;

function Awning() {
  return (
    <div aria-hidden className="h-3.5 w-full rounded-t-2xl" style={{
      background: 'repeating-linear-gradient(90deg,#c1502e 0 26px,#f3e5cb 26px 52px,#7d8c6f 52px 78px,#f3e5cb 78px 104px)',
    }} />
  );
}
function ShelfTag({ children, tone = 'sage' }: { children: React.ReactNode; tone?: 'sage' | 'terra' | 'wood' | 'brass' }) {
  const bg = tone === 'terra' ? '#f6ddd2' : tone === 'wood' ? '#e8dcc8' : tone === 'brass' ? '#f1e3c2' : '#e2e7d5';
  const fg = tone === 'terra' ? '#8f3418' : tone === 'wood' ? WOOD : tone === 'brass' ? '#6d5316' : '#44543a';
  return <span className="inline-flex items-center rounded-full px-2.5 py-1 text-[13px] font-semibold" style={{ background: bg, color: fg }}>{children}</span>;
}
function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-[#cbb287] bg-[#fffaf0]/70 px-5 py-8 text-center">
      <p className="text-[17px] font-semibold" style={{ color: INK }}>{title}</p>
      <p className="mx-auto mt-1 max-w-md text-[15px] text-[#7a5c3e]">{body}</p>
    </div>
  );
}

export default function MarketHall() {
  const { user } = useAuth();
  const [room, setRoom] = useState<Room>('shop');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [shop, setShop] = useState<Shop | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [browse, setBrowse] = useState<BrowseListing[]>([]);
  const [browseTotal, setBrowseTotal] = useState(0);
  const [orders, setOrders] = useState<Order[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewAvg, setReviewAvg] = useState<number | null>(null);
  const [reviewDist, setReviewDist] = useState<Record<string, number>>({});
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [alerts, setAlerts] = useState<{ listingId: string; title: string; level: string; stockQty: number }[]>([]);
  const [byListing, setByListing] = useState<{ listingId: string; views: number; orders: number }[]>([]);

  const load = useCallback(async () => {
    const [shopR, listR, browseR, ordersR, promosR, couponsR, reviewsR, threadsR, alertsR, byR] = await Promise.all([
      safe<{ shop: Shop } | null>('shop-get', {}, null),
      safe<{ listings: Listing[] }>('listings-list', { status: 'all' }, { listings: [] }),
      safe<{ listings: BrowseListing[]; total: number }>('storefront-browse', { sort: 'newest' }, { listings: [], total: 0 }),
      safe<{ orders: Order[] }>('orders-list', { status: 'all' }, { orders: [] }),
      safe<{ promotions: Promotion[] }>('promotions-list', {}, { promotions: [] }),
      safe<{ coupons: Coupon[] }>('coupons-list', {}, { coupons: [] }),
      safe<{ reviews: Review[]; avgRating: number | null; distribution: Record<string, number> }>('reviews-list', {}, { reviews: [], avgRating: null, distribution: {} }),
      safe<{ threads: ThreadSummary[] }>('messages-threads', {}, { threads: [] }),
      safe<{ alerts: typeof alerts }>('inventory-alerts', { lowStockThreshold: LOW_STOCK_MAX }, { alerts: [] }),
      safe<{ listings: typeof byListing }>('analytics-by-listing', { days: 365 }, { listings: [] }),
    ]);
    if (!shopR) setLoadError('Your shop record could not be loaded. Listings and orders below may be incomplete — refresh to try again.');
    else setLoadError(null);
    setShop(shopR?.shop ?? null);
    setListings(listR.listings || []);
    setBrowse(browseR.listings || []);
    setBrowseTotal(browseR.total || 0);
    setOrders(ordersR.orders || []);
    setPromotions(promosR.promotions || []);
    setCoupons(couponsR.coupons || []);
    setReviews(reviewsR.reviews || []);
    setReviewAvg(reviewsR.avgRating);
    setReviewDist(reviewsR.distribution || {});
    setThreads(threadsR.threads || []);
    setAlerts(alertsR.alerts || []);
    setByListing(byR.listings || []);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (key: string, fn: () => Promise<string>) => {
    setBusy(key); setNotice(null);
    try {
      const msg = await fn();
      await load();
      setNotice(msg);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'That did not go through. Nothing was changed.');
    } finally { setBusy(null); }
  }, [load]);

  const counts = useMemo(() => {
    const published = listings.filter((l) => l.status === 'published');
    return {
      total: listings.length,
      published: published.length,
      drafts: listings.filter((l) => l.status === 'draft').length,
      archived: listings.filter((l) => l.status === 'archived').length,
      low: published.filter(isLow).length,
      out: published.filter(isOut).length,
      free: published.filter((l) => l.priceUsd === 0).length,
    };
  }, [listings]);
  const orderCounts = useMemo(() => ({
    total: orders.length,
    pending: orders.filter((o) => o.status === 'pending').length,
    toShip: orders.filter((o) => o.status === 'paid').length,
    shipped: orders.filter((o) => o.status === 'shipped').length,
    delivered: orders.filter((o) => o.status === 'delivered').length,
    returned: orders.filter((o) => o.status === 'refunded').length,
  }), [orders]);
  const viewsOf = useCallback((id: string) => byListing.find((r) => r.listingId === id)?.views ?? 0, [byListing]);
  const ordersOf = useCallback((id: string) => byListing.find((r) => r.listingId === id)?.orders ?? 0, [byListing]);
  const unreadThreads = threads.filter((t) => t.unread).length;
  const firstDraft = listings.filter((l) => l.status === 'draft').sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))[0];

  const publish = (l: Listing) => act(`publish-${l.id}`, async () => {
    await run('listings-publish', { id: l.id });
    return `“${l.title}” is on the shelf — publishing confirmed by the server.${l.priceUsd === 0 ? ' It stays free.' : ' Purchases are still not open.'}`;
  });

  return (
    <div className="min-h-full w-full" style={{ background: 'linear-gradient(180deg,#f7ecd7 0,#faf3e7 220px,#f6ecd9 100%)', color: INK }}>
      <div className="mx-auto w-full max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        {/* Rooms — once, in one place */}
        <nav aria-label="Marketplace rooms" className="flex gap-1.5 overflow-x-auto pb-2">
          {ROOMS.map(({ id, label: text, icon: Icon }) => (
            <button key={id} type="button" onClick={() => setRoom(id)} aria-current={room === id ? 'page' : undefined}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-[15px] font-semibold ${room === id ? 'border-[#4a3423] bg-[#4a3423] text-[#fff7ea]' : 'border-[#d8c49c] bg-[#fffaf0] text-[#4a3423] hover:bg-[#f7ead2]'}`}>
              <Icon className="h-5 w-5" aria-hidden /> {text}
              {id === 'messages' && unreadThreads > 0 && <span className="text-[13px] font-medium opacity-80">{unreadThreads} unread</span>}
              {id === 'listings' && counts.drafts > 0 && <span className="text-[13px] font-medium opacity-80">{counts.drafts} draft{counts.drafts === 1 ? '' : 's'}</span>}
            </button>
          ))}
        </nav>

        <div role="note" className="mb-4 flex items-start gap-2.5 rounded-2xl border border-[#d8c49c] bg-[#fff6e6] px-4 py-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: BRASS }} aria-hidden />
          <p className="text-[15px] leading-snug">
            <strong>Purchases are not open yet</strong> — listings and orders are a record here. Free listings stay free.
            Nothing in this hall charges anyone, and no amounts are shown while purchases are closed.
          </p>
        </div>

        {loadError && <p role="alert" className="mb-4 rounded-xl border border-[#e0b4a4] bg-[#fbeae4] px-4 py-3 text-[15px]">{loadError}</p>}
        {notice && (
          <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-[#c9d2b4] bg-[#eef2e2] px-4 py-3 text-[15px]">
            <Check className="mt-0.5 h-5 w-5 shrink-0" style={{ color: SAGE }} aria-hidden /> {notice}
          </p>
        )}
        {loading ? (
          <p className="flex items-center gap-2 py-16 text-[16px] text-[#7a5c3e]"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Opening the hall…</p>
        ) : (
          <>
            {room === 'shop' && (
              <ShopRoom shop={shop} browse={browse} browseTotal={browseTotal} counts={counts} orderCounts={orderCounts}
                reviewAvg={reviewAvg} reviewCount={reviews.length} userId={user?.id} act={act} busy={busy}
                goListings={() => setRoom('listings')} goOrders={() => setRoom('orders')} />
            )}
            {room === 'listings' && (
              <ListingsRoom listings={listings} counts={counts} alerts={alerts} viewsOf={viewsOf} ordersOf={ordersOf}
                act={act} busy={busy} publish={publish} />
            )}
            {room === 'orders' && (
              <OrdersRoom orders={orders} orderCounts={orderCounts} listings={listings} act={act} busy={busy}
                goMessages={() => setRoom('messages')} />
            )}
            {room === 'analytics' && <AnalyticsRoom byListing={byListing} listings={listings} />}
            {room === 'promotions' && (
              <PromotionsRoom promotions={promotions} coupons={coupons} act={act} busy={busy} />
            )}
            {room === 'reviews' && (
              <ReviewsRoom reviews={reviews} avg={reviewAvg} dist={reviewDist} listings={listings} act={act} busy={busy} />
            )}
            {room === 'messages' && (
              <MessagesRoom threads={threads} orders={orders} act={act} busy={busy} reload={load} setNotice={setNotice} />
            )}

            {/* Next step + ecosystem */}
            <div className={`${card} mt-6 flex flex-wrap items-center gap-3 px-4 py-3`}>
              <Sparkles className="h-5 w-5" style={{ color: BRASS }} aria-hidden />
              <p className="min-w-[220px] flex-1 text-[15px]">
                {counts.drafts > 0
                  ? <><strong>{counts.drafts} draft{counts.drafts === 1 ? '' : 's'} in the back room.</strong> Check details before {counts.drafts === 1 ? 'it goes' : 'they go'} on the shelf.</>
                  : counts.published > 0
                    ? <><strong>{counts.published} listing{counts.published === 1 ? '' : 's'} on the shelf.</strong> Purchases stay closed until money opens — free listings stay free.</>
                    : <><strong>Your shelf is empty.</strong> Make a draft listing, then publish it onto the shelf.</>}
              </p>
              {firstDraft ? (
                <button type="button" className={btnTerra} disabled={busy !== null} onClick={() => void publish(firstDraft)}>
                  {busy === `publish-${firstDraft.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Publish listing
                </button>
              ) : (
                <button type="button" className={btnTerra} onClick={() => setRoom('listings')}>
                  <Plus className="h-4 w-4" aria-hidden /> New draft listing
                </button>
              )}
            </div>
            <footer className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 px-1 text-[15px] text-[#7a5c3e]">
              <span className="font-semibold uppercase tracking-wide text-[13px]">Ecosystem</span>
              <Link href="/lenses/creator" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline"><Sparkles className="h-4 w-4" aria-hidden /> Creator Studio</Link>
              <button type="button" onClick={() => setRoom('messages')} className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline"><MessageSquare className="h-4 w-4" aria-hidden /> Order threads{unreadThreads ? ` · ${unreadThreads} unread` : ''}</button>
              <Link href="/lenses/docs" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline"><FolderOpen className="h-4 w-4" aria-hidden /> Files in Docs</Link>
              <Link href="/lenses/calendar" className="inline-flex min-h-[40px] items-center gap-2 font-medium hover:underline"><CalendarDays className="h-4 w-4" aria-hidden /> Calendar</Link>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

type Act = (key: string, fn: () => Promise<string>) => Promise<void>;

/* ── Shop: your stall card + the hall arcade ─────────────────── */

function ShopRoom({ shop, browse, browseTotal, counts, orderCounts, reviewAvg, reviewCount, userId, act, busy, goListings, goOrders }: {
  shop: Shop | null; browse: BrowseListing[]; browseTotal: number;
  counts: { total: number; published: number; drafts: number; low: number; free: number };
  orderCounts: { total: number; toShip: number; delivered: number; returned: number };
  reviewAvg: number | null; reviewCount: number; userId?: string;
  act: Act; busy: string | null; goListings: () => void; goOrders: () => void;
}) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('all');
  const [sort, setSort] = useState<'newest' | 'popular'>('newest');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingShop, setEditingShop] = useState(false);
  const [shopForm, setShopForm] = useState({ name: '', tagline: '', bio: '', shipping: '', returns: '' });
  const kinds = useMemo(() => Array.from(new Set(browse.map((b) => b.kind))).sort(), [browse]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = browse.filter((b) =>
      (kind === 'all' || b.kind === kind) &&
      (!needle || `${b.title} ${b.description || ''} ${(b.tags || []).join(' ')} ${b.shopName}`.toLowerCase().includes(needle)));
    return rows.sort((a, b) => sort === 'popular'
      ? b.salesCount - a.salesCount
      : (b.publishedAt || '').localeCompare(a.publishedAt || ''));
  }, [browse, q, kind, sort]);

  const openListing = async (b: BrowseListing) => {
    const next = openId === b.listingId ? null : b.listingId;
    setOpenId(next);
    if (next) {
      // A real view of a published listing, credited to its seller.
      await safe('analytics-track-view', { listingId: b.listingId, sellerId: b.sellerId, uniqueVisit: true }, null);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)_290px]">
      <div className="min-w-0 space-y-4">
        <section className={card} aria-label="Your shop">
          <Awning />
          <div className="p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="min-w-0 break-words text-[20px] font-bold leading-tight">{shop?.name || 'Your shop'}</h2>
              <button type="button" className={`${btnGhost} shrink-0`} onClick={() => {
                setShopForm({ name: shop?.name || '', tagline: shop?.tagline || '', bio: shop?.bio || '', shipping: shop?.policies?.shipping || '', returns: shop?.policies?.returns || '' });
                setEditingShop((v) => !v);
              }}><Pencil className="h-4 w-4" aria-hidden /> Edit</button>
            </div>
            <p className="mt-1 text-[15px] text-[#7a5c3e]">
              {shop?.active === false
                ? 'Storefront hidden — purchases are closed either way.'
                : 'Storefront visible in the hall — purchases are closed.'}
            </p>
            {shop?.tagline && <p className="mt-2 text-[15px]">{shop.tagline}</p>}
            {shop?.bio && <p className="mt-1 text-[15px] text-[#5d4630]">{shop.bio}</p>}
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#f7ead2] px-2 py-2"><dt className="text-[12px] font-semibold uppercase tracking-wide text-[#7a5c3e]">On shelf</dt><dd className="text-[20px] font-bold">{counts.published}</dd></div>
              <div className="rounded-xl bg-[#f7ead2] px-2 py-2"><dt className="text-[12px] font-semibold uppercase tracking-wide text-[#7a5c3e]">Drafts</dt><dd className="text-[20px] font-bold">{counts.drafts}</dd></div>
              <div className="rounded-xl bg-[#f7ead2] px-2 py-2"><dt className="text-[12px] font-semibold uppercase tracking-wide text-[#7a5c3e]">Free</dt><dd className="text-[20px] font-bold">{counts.free}</dd></div>
            </dl>
            <p className="mt-2 text-[13px] text-[#7a5c3e]">Free and low stock are counted inside published. Low stock now: {counts.low}.</p>
            {editingShop && (
              <form className="mt-3 space-y-3" onSubmit={(e) => {
                e.preventDefault();
                void act('shop-update', async () => {
                  await run('shop-update', { name: shopForm.name, tagline: shopForm.tagline, bio: shopForm.bio, policies: { shipping: shopForm.shipping, returns: shopForm.returns } });
                  setEditingShop(false);
                  return 'Shop details saved — confirmed by the server.';
                });
              }}>
                <div><label className={label} htmlFor="shop-name">Shop name</label><input id="shop-name" className={input} value={shopForm.name} onChange={(e) => setShopForm({ ...shopForm, name: e.target.value })} required /></div>
                <div><label className={label} htmlFor="shop-tagline">Tagline</label><input id="shop-tagline" className={input} value={shopForm.tagline} onChange={(e) => setShopForm({ ...shopForm, tagline: e.target.value })} /></div>
                <div><label className={label} htmlFor="shop-bio">About</label><textarea id="shop-bio" className={input} rows={3} value={shopForm.bio} onChange={(e) => setShopForm({ ...shopForm, bio: e.target.value })} /></div>
                <div><label className={label} htmlFor="shop-shipping">Shipping policy (words)</label><input id="shop-shipping" className={input} value={shopForm.shipping} onChange={(e) => setShopForm({ ...shopForm, shipping: e.target.value })} /></div>
                <div><label className={label} htmlFor="shop-returns">Returns policy (words)</label><input id="shop-returns" className={input} value={shopForm.returns} onChange={(e) => setShopForm({ ...shopForm, returns: e.target.value })} /></div>
                <button type="submit" className={btnGhost} disabled={busy !== null}>Save shop details</button>
              </form>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btnGhost} onClick={goListings}>Your stall shelves</button>
              <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => void act('shop-active', async () => {
                await run('shop-update', { active: shop?.active === false });
                return shop?.active === false ? 'Storefront visible again — purchases are still closed.' : 'Storefront hidden. Your listings and orders stay as records.';
              })}>{shop?.active === false ? 'Show storefront' : 'Hide storefront'}</button>
            </div>
          </div>
        </section>

        <section className={`${card} p-4`} aria-label="Orders summary">
          <div className="flex items-center justify-between">
            <h3 className="text-[17px] font-bold">Orders</h3>
            <button type="button" className="min-h-[40px] text-[15px] font-medium hover:underline" style={{ color: TERRA }} onClick={goOrders}>View all</button>
          </div>
          <p className="mt-1 text-[15px] text-[#5d4630]">
            {orderCounts.total} order record{orderCounts.total === 1 ? '' : 's'} — {orderCounts.toShip} to ship · {orderCounts.delivered} delivered · {orderCounts.returned} returned
          </p>
          <p className="mt-1 text-[13px] text-[#7a5c3e]">Order records only. No payment is taken in this hall.</p>
        </section>
      </div>

      <section aria-label="Hall arcade" className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[24px] font-bold leading-tight">The hall arcade</h2>
            <p className="text-[15px] text-[#7a5c3e]">{browseTotal} published listing{browseTotal === 1 ? '' : 's'} on shelves across the hall. Drafts stay in back rooms and never appear here.</p>
          </div>
          <label className="relative block w-full max-w-xs">
            <span className="sr-only">Search listings to narrow</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a5c3e]" aria-hidden />
            <input className={`${input} pl-9`} placeholder="Search listings to narrow" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className={chip(kind === 'all')} onClick={() => setKind('all')}>All</button>
          {kinds.map((k) => (
            <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>{KIND_LABEL[k] || k}</button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-[14px] text-[#7a5c3e]">Sort
            <select aria-label="Sort listings" className="min-h-[40px] rounded-lg border border-[#d8c49c] bg-[#fffaf0] px-2 text-[15px] text-[#3d2c1e]" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'popular')}>
              <option value="newest">Newest on shelf</option>
              <option value="popular">Most order records</option>
            </select>
          </label>
        </div>

        {shown.length === 0 ? (
          <div className="mt-4"><Empty title={browseTotal === 0 ? 'No listings on the shelves yet' : 'Nothing matches that search'}
            body={browseTotal === 0 ? 'Published listings from every shop appear here. Make a draft in Listings and publish it onto your shelf.' : 'Try a shorter search, or clear the kind filter.'} /></div>
        ) : (
          <>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.slice(0, PAGE).map((b) => (
                <article key={b.listingId} className={`${card} overflow-hidden`}>
                  <Awning />
                  {b.images?.[0]
                    ? <img src={b.images[0]} alt="" className="h-36 w-full object-cover" loading="lazy" />
                    : <div aria-hidden className="flex h-36 items-center justify-center bg-[#f1e3c2] text-[34px]" style={{ color: BRASS }}>✦</div>}
                  <div className="p-4">
                    <div className="flex flex-wrap gap-1.5">
                      <ShelfTag>{b.priceUsd === 0 ? 'Free' : 'Published'}</ShelfTag>
                      {b.sellerId === userId && <ShelfTag tone="brass">Your listing</ShelfTag>}
                      {b.stockQty !== null && b.stockQty <= 0 && <ShelfTag tone="terra">Out of stock</ShelfTag>}
                      {b.stockQty !== null && b.stockQty > 0 && b.stockQty <= LOW_STOCK_MAX && <ShelfTag tone="terra">Low stock</ShelfTag>}
                    </div>
                    <h3 className="mt-2 text-[18px] font-bold leading-snug">{b.title}</h3>
                    <p className="text-[14px] text-[#7a5c3e]">{KIND_LABEL[b.kind] || b.kind} · {b.shopName}</p>
                    <p className="mt-1 text-[15px] font-medium">{priceWords(b.priceUsd)}</p>
                    <p className="mt-1 text-[14px] text-[#5d4630]">
                      {stockWords({ status: 'published', stockQty: b.stockQty })}
                      {b.reviewCount > 0 && <> · ★ {b.avgRating} from {b.reviewCount} review{b.reviewCount === 1 ? '' : 's'}</>}
                      {b.salesCount > 0 && <> · {b.salesCount} order record{b.salesCount === 1 ? '' : 's'}</>}
                    </p>
                    <button type="button" className={`${btnGhost} mt-3 w-full`} aria-expanded={openId === b.listingId} onClick={() => void openListing(b)}>
                      <Eye className="h-4 w-4" aria-hidden /> {openId === b.listingId ? 'Close details' : 'View details'}
                    </button>
                    {openId === b.listingId && (
                      <BrowseDetail b={b} own={b.sellerId === userId} act={act} busy={busy} />
                    )}
                  </div>
                </article>
              ))}
            </div>
            <p className="mt-3 text-center text-[14px] text-[#7a5c3e]">
              Showing {Math.min(PAGE, shown.length)} of {shown.length} matching published listings
              {shown.length > PAGE ? ` — +${shown.length - PAGE} more, search to narrow` : ''}.
            </p>
          </>
        )}
        <p className="mt-3 rounded-xl bg-[#f7ead2] px-4 py-2.5 text-center text-[14px] text-[#5d4630]">
          A listing goes on the shelf only when publishing is confirmed — a draft stays in the back room.
        </p>
      </section>

      <div className="space-y-4">
        <section className={`${card} p-4`} aria-label="Reviews summary">
          <h3 className="text-[17px] font-bold">Reviews of your shop</h3>
          {reviewCount === 0
            ? <p className="mt-1 text-[15px] text-[#7a5c3e]">No reviews yet. Reviews appear here when other people leave them — you cannot review your own shop.</p>
            : <p className="mt-1 text-[15px]"><strong className="text-[22px]">{reviewAvg}</strong> average from {reviewCount} real review{reviewCount === 1 ? '' : 's'}</p>}
        </section>
        <section className={`${card} p-4`} aria-label="Saved searches">
          <SavedSearches act={act} busy={busy} />
        </section>
      </div>
    </div>
  );
}

function BrowseDetail({ b, own, act, busy }: {
  b: BrowseListing; own: boolean; act: Act; busy: string | null;
}) {
  const [rating, setRating] = useState('5');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  return (
    <div className="mt-3 border-t border-[#e3d3b8] pt-3">
      {b.description ? <p className="text-[15px] leading-relaxed">{b.description}</p> : <p className="text-[15px] text-[#7a5c3e]">No description recorded.</p>}
      {!!b.tags?.length && <p className="mt-2 flex flex-wrap gap-1.5">{b.tags.map((t) => <ShelfTag key={t} tone="wood">{t}</ShelfTag>)}</p>}
      <p className="mt-2 text-[13px] text-[#7a5c3e]">On the shelf since {fmtDate(b.publishedAt)}. Viewing this counted as one tracked visit for {b.shopName}.</p>
      {own ? (
        <p className="mt-3 text-[15px] text-[#5d4630]">This is your listing — manage it in Listings. You cannot review your own shop.</p>
      ) : (
        <form className="mt-3 space-y-2" onSubmit={(e) => {
          e.preventDefault();
          void act(`review-${b.listingId}`, async () => {
            await run('reviews-create', { targetType: 'listing', targetId: b.listingId, sellerId: b.sellerId, rating: Number(rating), title, body });
            setTitle(''); setBody('');
            return 'Review recorded. The average is computed from real reviews, yours included.';
          });
        }}>
          <p className="text-[15px] font-semibold">Leave a review</p>
          <label className={label} htmlFor={`rating-${b.listingId}`}>Rating</label>
          <select id={`rating-${b.listingId}`} className={input} value={rating} onChange={(e) => setRating(e.target.value)}>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n === 1 ? '' : 's'}</option>)}
          </select>
          <label className={label} htmlFor={`rtitle-${b.listingId}`}>Review title</label>
          <input id={`rtitle-${b.listingId}`} className={input} value={title} onChange={(e) => setTitle(e.target.value)} />
          <label className={label} htmlFor={`rbody-${b.listingId}`}>Review</label>
          <textarea id={`rbody-${b.listingId}`} className={input} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          <button type="submit" className={btnGhost} disabled={busy !== null}>Record review</button>
          <p className="text-[13px] text-[#7a5c3e]">Reviews are opinions recorded here — purchases are not open, so a review does not prove a purchase.</p>
        </form>
      )}
    </div>
  );
}

function SavedSearches({ act, busy }: { act: Act; busy: string | null }) {
  const [rows, setRows] = useState<{ id: string; keyword: string }[]>([]);
  const [kw, setKw] = useState('');
  const [insight, setInsight] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const r = await safe<{ savedSearches: { id: string; keyword: string }[] }>('saved-searches-list', {}, { savedSearches: [] });
    setRows(r.savedSearches || []);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return (
    <div>
      <h3 className="text-[17px] font-bold">Saved searches</h3>
      <p className="mt-1 text-[14px] text-[#7a5c3e]">Keywords you watch in your own listings and recorded search impressions.</p>
      <form className="mt-2 flex gap-2" onSubmit={(e) => {
        e.preventDefault();
        void act('saved-search', async () => {
          await run('saved-searches-save', { keyword: kw.trim() });
          setKw(''); await refresh();
          return 'Search saved.';
        });
      }}>
        <label className="sr-only" htmlFor="saved-kw">Keyword to save</label>
        <input id="saved-kw" className={input} placeholder="Keyword" value={kw} onChange={(e) => setKw(e.target.value)} required />
        <button type="submit" className={btnGhost} disabled={busy !== null}>Save</button>
      </form>
      {rows.length === 0
        ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No saved searches yet.</p>
        : <ul className="mt-2 space-y-1.5">{rows.map((r) => (
          <li key={r.id} className="flex items-center gap-2 rounded-lg bg-[#f7ead2] px-3 py-1.5">
            <button type="button" className="min-h-[40px] flex-1 text-left text-[15px] font-medium hover:underline" onClick={async () => {
              const res = await safe<{ ownListingCount: number; impressions: number; clicks: number } | null>('insights-keyword-search', { keyword: r.keyword }, null);
              setInsight(res ? `“${r.keyword}”: ${res.ownListingCount} of your listings match · ${res.impressions} recorded impressions · ${res.clicks} clicks.` : 'Keyword insight could not be loaded.');
            }}>{r.keyword}</button>
            <button type="button" aria-label={`Delete saved search ${r.keyword}`} className="min-h-[40px] px-2 text-[#8f3418]" disabled={busy !== null}
              onClick={() => void act(`saved-del-${r.id}`, async () => { await run('saved-searches-delete', { id: r.id }); await refresh(); return 'Saved search deleted.'; })}>
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          </li>))}</ul>}
      {insight && <p role="status" className="mt-2 text-[14px] text-[#5d4630]">{insight}</p>}
    </div>
  );
}

/* ── Listings: your stall shelves + back room ────────────────── */

function ListingsRoom({ listings, counts, alerts, viewsOf, ordersOf, act, busy, publish }: {
  listings: Listing[];
  counts: { total: number; published: number; drafts: number; archived: number; low: number; out: number; free: number };
  alerts: { listingId: string; title: string; level: string; stockQty: number }[];
  viewsOf: (id: string) => number; ordersOf: (id: string) => number;
  act: Act; busy: string | null; publish: (l: Listing) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'all' | 'published' | 'draft' | 'free' | 'low'>('all');
  const [q, setQ] = useState('');
  const [showForm, setShowForm] = useState(listings.length === 0);
  const [form, setForm] = useState({ title: '', kind: 'physical_good', description: '', tags: '', stock: '', price: '0', image: '' });
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return listings.filter((l) => {
      if (filter === 'published' && l.status !== 'published') return false;
      if (filter === 'draft' && l.status !== 'draft') return false;
      if (filter === 'free' && !(l.status === 'published' && l.priceUsd === 0)) return false;
      if (filter === 'low' && !isLow(l) && !isOut(l)) return false;
      return !needle || `${l.title} ${l.description || ''} ${(l.tags || []).join(' ')}`.toLowerCase().includes(needle);
    });
  }, [listings, filter, q]);
  const filters: { id: typeof filter; text: string }[] = [
    { id: 'all', text: `All ${counts.total}` },
    { id: 'published', text: `Published ${counts.published}` },
    { id: 'draft', text: `Drafts ${counts.drafts}` },
    { id: 'free', text: `Free ${counts.free}` },
    { id: 'low', text: `Low / out ${counts.low + counts.out}` },
  ];

  const exportRows = (kind: 'csv' | 'json') => {
    const rows = listings.map((l) => ({
      number: l.number || '', title: l.title, kind: l.kind, status: l.status,
      free: l.priceUsd === 0, stockQty: l.stockQty, tags: (l.tags || []).join(' '),
      createdAt: l.createdAt || '', publishedAt: l.publishedAt || '',
      viewsRecorded: l.status === 'published' ? viewsOf(l.id) : 0,
      orderRecords: ordersOf(l.id),
    }));
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'json') {
      download(`market-hall-listings-${stamp}.json`, JSON.stringify({
        provenance: 'Market Hall listings export. Purchases are not open; price amounts are excluded while purchases are closed. Free means price 0.',
        exportedAt: new Date().toISOString(), listings: rows,
      }, null, 2), 'application/json');
    } else {
      const head = Object.keys(rows[0] || { number: '', title: '' });
      const lines = [
        '# Market Hall listings export — purchases are not open; price amounts excluded; free means price 0',
        head.join(','),
        ...rows.map((r) => head.map((h) => csvCell((r as Record<string, unknown>)[h])).join(',')),
      ];
      download(`market-hall-listings-${stamp}.csv`, lines.join('\n'), 'text/csv');
    }
  };

  return (
    <section aria-label="Your listings">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[24px] font-bold leading-tight">
            {counts.total} listing{counts.total === 1 ? '' : 's'} — {counts.published} published · {counts.drafts} draft{counts.drafts === 1 ? '' : 's'}
            {counts.archived ? ` · ${counts.archived} archived` : ''}
          </h2>
          <p className="text-[15px] text-[#7a5c3e]">
            One counting basis: low stock ({counts.low}) and out of stock ({counts.out}) are counted inside published, not beside it.
            Free ({counts.free}) is also inside published.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} disabled={listings.length === 0} onClick={() => exportRows('csv')}><Download className="h-4 w-4" aria-hidden /> CSV</button>
          <button type="button" className={btnGhost} disabled={listings.length === 0} onClick={() => exportRows('json')}><Download className="h-4 w-4" aria-hidden /> JSON</button>
          <button type="button" className={btnGhost} onClick={() => setShowForm((v) => !v)}><Plus className="h-4 w-4" aria-hidden /> New draft</button>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="mt-3 rounded-2xl border border-[#e0b4a4] bg-[#fbeae4] px-4 py-3" role="note">
          <p className="text-[15px] font-semibold">Stock alerts (threshold {LOW_STOCK_MAX})</p>
          <ul className="mt-1 list-inside list-disc text-[15px]">
            {alerts.map((a, i) => <li key={`${a.listingId}-${i}`}>{a.title} — {a.level === 'out_of_stock' ? 'out of stock' : `low stock, ${a.stockQty} left`}</li>)}
          </ul>
        </div>
      )}

      {showForm && (
        <form className={`${card} mt-4 p-4`} onSubmit={(e) => {
          e.preventDefault();
          void act('listing-create', async () => {
            const r = await run<{ listing: Listing }>('listings-create', {
              title: form.title.trim(), kind: form.kind, description: form.description,
              tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
              stockQty: form.stock === '' ? null : Number(form.stock),
              priceUsd: Number(form.price) || 0,
              images: form.image.trim() ? [form.image.trim()] : [],
            });
            setForm({ title: '', kind: 'physical_good', description: '', tags: '', stock: '', price: '0', image: '' });
            setFilter('draft'); setShowForm(false);
            return `Draft “${r.listing.title}” saved in the back room — not on the shelf yet, and it has no public views. Publish it when ready.`;
          });
        }}>
          <h3 className="text-[18px] font-bold">New draft listing</h3>
          <p className="mt-1 text-[14px] text-[#7a5c3e]">A draft stays in the back room until publishing is confirmed. Recorded price is never charged here — purchases are not open. Leave it at 0 for a free listing; free stays free.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><label className={label} htmlFor="nl-title">Title</label><input id="nl-title" className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required maxLength={140} /></div>
            <div><label className={label} htmlFor="nl-kind">Kind</label>
              <select id="nl-kind" className={input} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select></div>
            <div className="sm:col-span-2"><label className={label} htmlFor="nl-desc">Description</label><textarea id="nl-desc" className={input} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <div><label className={label} htmlFor="nl-tags">Tags (comma separated)</label><input id="nl-tags" className={input} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></div>
            <div><label className={label} htmlFor="nl-image">Image URL (optional)</label><input id="nl-image" className={input} value={form.image} onChange={(e) => setForm({ ...form, image: e.target.value })} placeholder="https://…" /></div>
            <div><label className={label} htmlFor="nl-stock">Stock quantity (blank = not counted)</label><input id="nl-stock" className={input} type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></div>
            <div><label className={label} htmlFor="nl-price">Recorded price (0 = free; not charged)</label><input id="nl-price" className={input} type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required /></div>
          </div>
          <button type="submit" className={`${btnGhost} mt-3`} disabled={busy !== null}>Save as draft</button>
        </form>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} className={chip(filter === f.id)} onClick={() => setFilter(f.id)}>{f.text}</button>
        ))}
        <label className="relative ml-auto block w-full max-w-xs">
          <span className="sr-only">Search your listings to narrow</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a5c3e]" aria-hidden />
          <input className={`${input} pl-9`} placeholder="Search your listings" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      {shown.length === 0 ? (
        <div className="mt-4"><Empty title={listings.length === 0 ? 'No listings yet — shelf and back room are empty' : 'Nothing matches that filter'}
          body={listings.length === 0 ? 'Save a draft above. It stays in the back room with no public views until you publish it onto the shelf.' : 'Try All, or clear the search.'} /></div>
      ) : (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.slice(0, PAGE).map((l) => (
              <ListingCard key={l.id} l={l} views={viewsOf(l.id)} orderRecords={ordersOf(l.id)} act={act} busy={busy} publish={async (x) => { await publish(x); setFilter('published'); }} />
            ))}
          </div>
          <p className="mt-3 text-center text-[14px] text-[#7a5c3e]">
            Showing {Math.min(PAGE, shown.length)} of {shown.length} matching listings{shown.length > PAGE ? ` — +${shown.length - PAGE} more, search to narrow` : ''}.
          </p>
        </>
      )}
    </section>
  );
}

function ListingCard({ l, views, orderRecords, act, busy, publish }: {
  l: Listing; views: number; orderRecords: number; act: Act; busy: string | null;
  publish: (l: Listing) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: l.title, description: l.description || '', tags: (l.tags || []).join(', '), stock: l.stockQty === null ? '' : String(l.stockQty), price: String(l.priceUsd) });
  const [variations, setVariations] = useState<Variation[] | null>(null);
  const [varForm, setVarForm] = useState({ optionName: 'Size', optionValue: '', stock: '' });
  const draft = l.status === 'draft';
  const readiness = [
    { ok: l.title.trim().length >= 12, text: 'Title says what it is (12+ characters)' },
    { ok: (l.description || '').trim().length >= 60, text: 'Description 60+ characters' },
    { ok: (l.tags || []).length >= 3, text: 'At least 3 tags' },
    { ok: (l.images || []).length >= 1, text: 'At least one image' },
    { ok: l.stockQty !== null, text: 'Stock counted (or leave uncounted on purpose)' },
  ];
  const loadVariations = async () => {
    const r = await safe<{ variations: Variation[] }>('variations-list', { listingId: l.id }, { variations: [] });
    setVariations(r.variations || []);
  };
  return (
    <article className={`${card} overflow-hidden ${draft ? 'border-dashed' : ''}`}>
      <Awning />
      {l.images?.[0]
        ? <img src={l.images[0]} alt="" className="h-32 w-full object-cover" loading="lazy" />
        : <div aria-hidden className="flex h-32 items-center justify-center bg-[#f1e3c2] text-[30px]" style={{ color: BRASS }}>✦</div>}
      <div className="p-4">
        <div className="flex flex-wrap gap-1.5">
          <ShelfTag tone={draft ? 'wood' : isLow(l) || isOut(l) ? 'terra' : 'sage'}>{statusWords(l)}</ShelfTag>
          <ShelfTag tone={l.priceUsd === 0 ? 'sage' : 'brass'}>{priceWords(l.priceUsd)}</ShelfTag>
          {l.number && <ShelfTag tone="wood">{l.number}</ShelfTag>}
        </div>
        <h3 className="mt-2 text-[18px] font-bold leading-snug">{l.title}</h3>
        <p className="text-[14px] text-[#7a5c3e]">{KIND_LABEL[l.kind] || l.kind} · {stockWords(l)}</p>
        {draft
          ? <p className="mt-1 text-[14px] text-[#5d4630]">Back room — not on the shelf, no public views. Created {fmtDate(l.createdAt)}.</p>
          : <p className="mt-1 flex items-center gap-1.5 text-[14px] text-[#5d4630]"><Eye className="h-4 w-4" aria-hidden /> {views} recorded view{views === 1 ? '' : 's'} · {orderRecords} order record{orderRecords === 1 ? '' : 's'} · on shelf since {fmtDate(l.publishedAt)}</p>}
        {!!l.tags?.length && <p className="mt-2 flex flex-wrap gap-1.5">{l.tags.map((t) => <ShelfTag key={t} tone="wood">{t}</ShelfTag>)}</p>}

        <details className="mt-3">
          <summary className="min-h-[40px] cursor-pointer py-2 text-[15px] font-medium">Shelf readiness — computed here from listing fields</summary>
          <ul className="space-y-1 text-[14px]">
            {readiness.map((r) => <li key={r.text}>{r.ok ? '✓' : '○'} {r.text}</li>)}
          </ul>
        </details>

        <div className="mt-2 flex flex-wrap gap-2">
          {draft
            ? <button type="button" className={btnTerra} disabled={busy !== null} onClick={() => void publish(l)}>Publish listing</button>
            : <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => void act(`unpub-${l.id}`, async () => {
                await run('listings-unpublish', { id: l.id });
                return `“${l.title}” moved back to the back room as a draft. It no longer appears in the hall.`;
              })}>Move to back room</button>}
          <button type="button" className={btnGhost} onClick={() => setEditing((v) => !v)}><Pencil className="h-4 w-4" aria-hidden /> Edit</button>
          <button type="button" className={btnGhost} onClick={() => { if (variations === null) void loadVariations(); else setVariations(null); }}>
            Variations{variations ? ` (${variations.length})` : ''}
          </button>
          <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => {
            if (!window.confirm(`Delete listing “${l.title}”? Its order records stay.`)) return;
            void act(`del-${l.id}`, async () => { await run('listings-delete', { id: l.id }); return `Listing “${l.title}” deleted. Order records were kept.`; });
          }}><Trash2 className="h-4 w-4" aria-hidden /> Delete</button>
        </div>

        {editing && (
          <form className="mt-3 space-y-2 border-t border-[#e3d3b8] pt-3" onSubmit={(e) => {
            e.preventDefault();
            void act(`edit-${l.id}`, async () => {
              await run('listings-update', {
                id: l.id, title: form.title, description: form.description,
                tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
                stockQty: form.stock === '' ? null : Number(form.stock),
                priceUsd: Number(form.price) || 0,
              });
              setEditing(false);
              return `“${form.title}” updated — confirmed by the server.${Number(form.price) === 0 ? ' It is free and stays free.' : ''}`;
            });
          }}>
            <div><label className={label} htmlFor={`e-title-${l.id}`}>Title</label><input id={`e-title-${l.id}`} className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></div>
            <div><label className={label} htmlFor={`e-desc-${l.id}`}>Description</label><textarea id={`e-desc-${l.id}`} className={input} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <div><label className={label} htmlFor={`e-tags-${l.id}`}>Tags (comma separated)</label><input id={`e-tags-${l.id}`} className={input} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={label} htmlFor={`e-stock-${l.id}`}>Stock (blank = uncounted)</label><input id={`e-stock-${l.id}`} className={input} type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></div>
              <div><label className={label} htmlFor={`e-price-${l.id}`}>Recorded price (0 = free)</label><input id={`e-price-${l.id}`} className={input} type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
            </div>
            <button type="submit" className={btnGhost} disabled={busy !== null}>Save changes</button>
          </form>
        )}

        {variations !== null && (
          <div className="mt-3 border-t border-[#e3d3b8] pt-3">
            <p className="text-[15px] font-semibold">Variations</p>
            {variations.length === 0
              ? <p className="mt-1 text-[14px] text-[#7a5c3e]">No variations recorded. Add sizes, colours or materials with their own stock counts.</p>
              : <ul className="mt-1 space-y-1 text-[15px]">{variations.map((v, i) => (
                  <li key={v.id || i} className="flex items-center gap-2">
                    <span className="flex-1">{v.optionName}: {v.optionValue} — {v.stockQty === null ? 'stock not counted' : `${v.stockQty} in stock`}{v.sku ? ` · ${v.sku}` : ''}</span>
                    <button type="button" aria-label={`Remove variation ${v.optionValue}`} className="min-h-[40px] px-2 text-[#8f3418]" disabled={busy !== null}
                      onClick={() => void act(`var-del-${l.id}-${i}`, async () => {
                        const next = variations.filter((_, j) => j !== i);
                        const r = await run<{ variations: Variation[] }>('variations-set', { listingId: l.id, variations: next.map((x) => ({ ...x, priceUsd: 0 })) });
                        setVariations(r.variations);
                        return 'Variation removed.';
                      })}><Trash2 className="h-4 w-4" aria-hidden /></button>
                  </li>))}</ul>}
            <form className="mt-2 grid grid-cols-[1fr_1fr_90px] gap-2" onSubmit={(e) => {
              e.preventDefault();
              void act(`var-add-${l.id}`, async () => {
                const next = [...variations, { optionName: varForm.optionName, optionValue: varForm.optionValue, stockQty: varForm.stock === '' ? null : Number(varForm.stock) }];
                const r = await run<{ variations: Variation[] }>('variations-set', { listingId: l.id, variations: next.map((x) => ({ ...x, priceUsd: 0 })) });
                setVariations(r.variations);
                setVarForm({ optionName: 'Size', optionValue: '', stock: '' });
                return 'Variation recorded.';
              });
            }}>
              <div><label className={label} htmlFor={`v-name-${l.id}`}>Option</label><input id={`v-name-${l.id}`} className={input} value={varForm.optionName} onChange={(e) => setVarForm({ ...varForm, optionName: e.target.value })} required /></div>
              <div><label className={label} htmlFor={`v-val-${l.id}`}>Value</label><input id={`v-val-${l.id}`} className={input} value={varForm.optionValue} onChange={(e) => setVarForm({ ...varForm, optionValue: e.target.value })} required /></div>
              <div><label className={label} htmlFor={`v-stock-${l.id}`}>Stock</label><input id={`v-stock-${l.id}`} className={input} type="number" min="0" step="1" value={varForm.stock} onChange={(e) => setVarForm({ ...varForm, stock: e.target.value })} /></div>
              <button type="submit" className={`${btnGhost} col-span-3`} disabled={busy !== null}>Add variation</button>
            </form>
          </div>
        )}
      </div>
    </article>
  );
}

/* ── Orders: records only, no payment taken here ─────────────── */

function OrdersRoom({ orders, orderCounts, listings, act, busy, goMessages }: {
  orders: Order[];
  orderCounts: { total: number; pending: number; toShip: number; shipped: number; delivered: number; returned: number };
  listings: Listing[]; act: Act; busy: string | null; goMessages: () => void;
}) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const published = listings.filter((l) => l.status === 'published');
  const [form, setForm] = useState({ listingId: '', qty: '1', buyerName: '', notes: '' });
  const [ship, setShip] = useState<Record<string, { tracking: string; carrier: string }>>({});
  const shown = orders.filter((o) => {
    if (filter !== 'all' && o.status !== filter) return false;
    const needle = q.trim().toLowerCase();
    return !needle || `${o.number || ''} ${o.listingTitle} ${o.buyerName || ''}`.toLowerCase().includes(needle);
  });
  const filters = [
    { id: 'all', text: `All ${orderCounts.total}` },
    { id: 'pending', text: `Awaiting payment record ${orderCounts.pending}` },
    { id: 'paid', text: `To ship ${orderCounts.toShip}` },
    { id: 'shipped', text: `Shipped ${orderCounts.shipped}` },
    { id: 'delivered', text: `Delivered ${orderCounts.delivered}` },
    { id: 'refunded', text: `Returned ${orderCounts.returned}` },
  ];
  const exportOrders = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const rows = orders.map((o) => ({
      number: o.number || '', listing: o.listingTitle, qty: o.qty, buyer: o.buyerName || '',
      status: orderWords(o), paymentRecord: o.paymentStatus || '', placedAt: o.placedAt || '',
      shippedAt: o.shippedAt || '', deliveredAt: o.deliveredAt || '', tracking: o.trackingNumber || '',
    }));
    download(`market-hall-orders-${stamp}.json`, JSON.stringify({
      provenance: 'Market Hall order records export. Purchases are not open and no payment was taken in Concord; amounts are excluded.',
      exportedAt: new Date().toISOString(), orders: rows,
    }, null, 2), 'application/json');
  };

  return (
    <section aria-label="Order records">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[24px] font-bold leading-tight">
            {orderCounts.total} order record{orderCounts.total === 1 ? '' : 's'} — {orderCounts.toShip} to ship · {orderCounts.shipped} shipped · {orderCounts.delivered} delivered · {orderCounts.returned} returned
          </h2>
          <p className="text-[15px] text-[#7a5c3e]">Records of orders handled outside Concord checkout. No payment is taken here, and amounts are not shown while purchases are closed.</p>
        </div>
        <button type="button" className={btnGhost} disabled={orders.length === 0} onClick={exportOrders}><Download className="h-4 w-4" aria-hidden /> Export JSON</button>
      </div>

      <form className={`${card} mt-4 p-4`} onSubmit={(e) => {
        e.preventDefault();
        void act('order-record', async () => {
          const r = await run<{ order: Order }>('orders-create', {
            listingId: form.listingId || published[0]?.id, qty: Number(form.qty) || 1,
            buyerName: form.buyerName.trim() || 'Buyer', notes: form.notes,
          });
          setForm({ listingId: '', qty: '1', buyerName: '', notes: '' });
          return `Order ${r.order.number || ''} recorded offline for “${r.order.listingTitle}”. No payment was taken in Concord; stock was updated from the record.`;
        });
      }}>
        <h3 className="text-[18px] font-bold">Record an offline order</h3>
        <p className="mt-1 text-[14px] text-[#7a5c3e]">For a sale you handled yourself. This writes a record and updates stock — it does not charge the buyer.</p>
        {published.length === 0
          ? <p className="mt-2 text-[15px] text-[#5d4630]">Publish a listing first — orders can only be recorded against a listing on the shelf.</p>
          : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div><label className={label} htmlFor="ord-listing">Published listing</label>
                <select id="ord-listing" className={input} value={form.listingId || published[0].id} onChange={(e) => setForm({ ...form, listingId: e.target.value })}>
                  {published.map((l) => <option key={l.id} value={l.id}>{l.title}{l.priceUsd === 0 ? ' (Free)' : ''}</option>)}
                </select></div>
              <div><label className={label} htmlFor="ord-qty">Quantity</label><input id="ord-qty" className={input} type="number" min="1" step="1" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} required /></div>
              <div><label className={label} htmlFor="ord-buyer">Buyer name (record)</label><input id="ord-buyer" className={input} value={form.buyerName} onChange={(e) => setForm({ ...form, buyerName: e.target.value })} /></div>
              <div><label className={label} htmlFor="ord-notes">Notes</label><input id="ord-notes" className={input} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
              <button type="submit" className={`${btnGhost} sm:col-span-2 lg:col-span-4`} disabled={busy !== null}>Record order — no payment taken</button>
            </div>
          )}
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {filters.map((f) => <button key={f.id} type="button" className={chip(filter === f.id)} onClick={() => setFilter(f.id)}>{f.text}</button>)}
        <label className="relative ml-auto block w-full max-w-xs">
          <span className="sr-only">Search orders to narrow</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a5c3e]" aria-hidden />
          <input className={`${input} pl-9`} placeholder="Search orders to narrow" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      {shown.length === 0 ? (
        <div className="mt-4"><Empty title={orders.length === 0 ? 'No order records yet' : 'No orders match that filter'}
          body={orders.length === 0 ? 'Record an offline order above, or wait for purchases to open. Nothing here charges anyone.' : 'Try All, or clear the search.'} /></div>
      ) : (
        <ul className="mt-4 space-y-3">
          {shown.slice(0, PAGE).map((o) => (
            <li key={o.id} className={`${card} p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[17px] font-bold">{o.number ? `${o.number} · ` : ''}{o.listingTitle}</p>
                  <p className="text-[14px] text-[#7a5c3e]">
                    Qty {o.qty} · {o.buyerName || 'Buyer'} · recorded {fmtDate(o.placedAt)}
                    {o.shippedAt ? ` · shipped ${fmtDate(o.shippedAt)}` : ''}
                    {o.deliveredAt ? ` · delivered ${fmtDate(o.deliveredAt)}` : ''}
                    {o.trackingNumber ? ` · tracking ${o.trackingNumber}${o.carrier ? ` (${o.carrier})` : ''}` : ''}
                  </p>
                  {o.notes && <p className="mt-1 text-[14px] text-[#5d4630]">{o.notes}</p>}
                  {o.refundReason && <p className="mt-1 text-[14px] text-[#5d4630]">Return reason: {o.refundReason}</p>}
                </div>
                <ShelfTag tone={o.status === 'refunded' ? 'terra' : o.status === 'delivered' ? 'sage' : 'brass'}>{orderWords(o)}</ShelfTag>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                {o.status === 'pending' && (
                  <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => void act(`ord-paid-${o.id}`, async () => {
                    await run('orders-mark-paid', { id: o.id, note: 'Offline payment confirmed by seller in Market Hall' });
                    return `Order ${o.number || ''}: offline payment recorded by you. Concord did not take this payment.`;
                  })}>Confirm offline payment recorded</button>
                )}
                {o.status === 'paid' && (
                  <>
                    <div><label className={label} htmlFor={`track-${o.id}`}>Tracking number</label>
                      <input id={`track-${o.id}`} className={input} value={ship[o.id]?.tracking || ''} onChange={(e) => setShip({ ...ship, [o.id]: { tracking: e.target.value, carrier: ship[o.id]?.carrier || '' } })} /></div>
                    <div><label className={label} htmlFor={`carrier-${o.id}`}>Carrier</label>
                      <input id={`carrier-${o.id}`} className={input} value={ship[o.id]?.carrier || ''} onChange={(e) => setShip({ ...ship, [o.id]: { tracking: ship[o.id]?.tracking || '', carrier: e.target.value } })} /></div>
                    <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => void act(`ord-ship-${o.id}`, async () => {
                      await run('orders-mark-shipped', { id: o.id, trackingNumber: ship[o.id]?.tracking || '', carrier: ship[o.id]?.carrier || '' });
                      return `Order ${o.number || ''} marked shipped.`;
                    })}><Truck className="h-4 w-4" aria-hidden /> Mark shipped</button>
                  </>
                )}
                {o.status === 'shipped' && (
                  <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => void act(`ord-del-${o.id}`, async () => {
                    await run('orders-mark-delivered', { id: o.id });
                    return `Order ${o.number || ''} marked delivered.`;
                  })}><Check className="h-4 w-4" aria-hidden /> Mark delivered</button>
                )}
                {o.status !== 'refunded' && (
                  <button type="button" className={btnGhost} disabled={busy !== null} onClick={() => {
                    const reason = window.prompt('Record a return for this order. Reason (kept on the record; stock is restored; no money moves in Concord):', '');
                    if (reason === null) return;
                    void act(`ord-ret-${o.id}`, async () => {
                      await run('orders-refund', { id: o.id, reason });
                      return `Order ${o.number || ''} recorded as returned and stock restored. No refund was sent by Concord — settle offline if needed.`;
                    });
                  }}><RotateCcw className="h-4 w-4" aria-hidden /> Record return</button>
                )}
                <button type="button" className={btnGhost} onClick={goMessages}><MessageSquare className="h-4 w-4" aria-hidden /> Message thread</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown.length > PAGE && <p className="mt-3 text-center text-[14px] text-[#7a5c3e]">Showing {PAGE} of {shown.length} — +{shown.length - PAGE} more, search to narrow.</p>}
    </section>
  );
}

/* ── Analytics: tracked views/visits/orders only ─────────────── */

function AnalyticsRoom({ byListing, listings }: {
  byListing: { listingId: string; views: number; orders: number }[]; listings: Listing[];
}) {
  const [days, setDays] = useState(30);
  const [summary, setSummary] = useState<{ views: number; visits: number; orderCount: number; conversionRatePct: number | null; series: { date: string; orders: number }[] } | null>(null);
  const [rows, setRows] = useState<{ listingId: string; title: string; status: string; views: number; orders: number }[]>([]);
  const [visibility, setVisibility] = useState<{ listingId: string; title: string; totalImpressions: number; totalClicks: number; overallCtrPct: number; keywords: { keyword: string; impressions: number; clicks: number; ctrPct: number }[] }[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [s, r, v] = await Promise.all([
          run<typeof summary>('analytics-summary', { days }),
          run<{ listings: typeof rows }>('analytics-by-listing', { days }),
          safe<{ listings: typeof visibility }>('search-visibility', {}, { listings: [] }),
        ]);
        if (!live) return;
        setSummary(s); setRows(r.listings || []); setVisibility(v.listings || []); setError(null);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : 'Analytics could not be loaded.');
      }
    })();
    return () => { live = false; };
  }, [days]);
  const maxOrders = Math.max(1, ...(summary?.series || []).map((d) => d.orders));
  const publishedRows = rows.filter((r) => r.status === 'published').sort((a, b) => b.views - a.views);
  const draftCount = listings.filter((l) => l.status === 'draft').length;

  return (
    <section aria-label="Analytics">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[24px] font-bold leading-tight">Analytics</h2>
          <p className="text-[15px] text-[#7a5c3e]">Tracked views, tracked visits and order records only. Visits are never estimated from views, and no earnings are shown while purchases are closed.</p>
        </div>
        <label className="flex items-center gap-2 text-[15px]">Range
          <select aria-label="Analytics range" className="min-h-[44px] rounded-lg border border-[#d8c49c] bg-[#fffaf0] px-2 text-[15px]" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
        </label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl border border-[#e0b4a4] bg-[#fbeae4] px-4 py-3 text-[15px]">{error}</p>}
      {!summary && !error && <p className="mt-4 flex items-center gap-2 text-[15px] text-[#7a5c3e]"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Counting tracked views…</p>}
      {summary && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { k: 'Tracked views', v: String(summary.views), note: `Published listings, last ${days} days` },
              { k: 'Tracked visits', v: String(summary.visits), note: 'Unique visits actually recorded — never estimated' },
              { k: 'Order records', v: String(summary.orderCount), note: 'Excluding returned, in range' },
              { k: 'Orders per visit', v: summary.conversionRatePct === null ? '—' : `${summary.conversionRatePct}%`, note: summary.conversionRatePct === null ? 'No tracked visits yet, so no rate is claimed' : 'Order records ÷ tracked visits' },
            ].map((t) => (
              <div key={t.k} className={`${card} p-4`}>
                <p className="text-[13px] font-semibold uppercase tracking-wide text-[#7a5c3e]">{t.k}</p>
                <p className="mt-1 text-[30px] font-bold leading-none">{t.v}</p>
                <p className="mt-1 text-[13px] text-[#7a5c3e]">{t.note}</p>
              </div>
            ))}
          </div>

          <div className={`${card} mt-4 p-4`}>
            <h3 className="text-[17px] font-bold">Order records per day</h3>
            {summary.orderCount === 0
              ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No order records in this range — the chart stays empty rather than inventing a trend.</p>
              : (
                <div className="mt-3 flex h-28 items-end gap-[3px]" role="img" aria-label={`Bar chart of order records per day over ${days} days, peak ${maxOrders}`}>
                  {summary.series.map((d) => (
                    <div key={d.date} title={`${d.date}: ${d.orders} order record${d.orders === 1 ? '' : 's'}`}
                      className="min-w-[3px] flex-1 rounded-t" style={{ height: `${Math.max(3, (d.orders / maxOrders) * 100)}%`, background: d.orders ? TERRA : '#e8dcc8' }} />
                  ))}
                </div>
              )}
            <p className="mt-2 text-[13px] text-[#7a5c3e]">{summary.series[0]?.date} → {summary.series[summary.series.length - 1]?.date} · counts from order records, returned excluded.</p>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className={`${card} p-4`}>
              <h3 className="text-[17px] font-bold">Top listings by tracked views</h3>
              {publishedRows.length === 0
                ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No published listings yet. Drafts ({draftCount}) have no public views and are not ranked.</p>
                : <ul className="mt-2 divide-y divide-[#e9dcc4]">{publishedRows.slice(0, 8).map((r) => (
                    <li key={r.listingId} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="text-[15px] font-medium">{r.title}</span>
                      <span className="shrink-0 text-[14px] text-[#5d4630]">{r.views} views · {r.orders} order records</span>
                    </li>))}</ul>}
              <p className="mt-2 text-[13px] text-[#7a5c3e]">All-time shelf views across your listings: {byListing.reduce((s, r) => s + r.views, 0)}.</p>
            </div>
            <div className={`${card} p-4`}>
              <h3 className="text-[17px] font-bold">Search visibility</h3>
              {visibility.length === 0
                ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No search impressions recorded yet. Impressions appear here only when search actually records them — nothing is estimated.</p>
                : <ul className="mt-2 space-y-3">{visibility.slice(0, 5).map((v) => (
                    <li key={v.listingId}>
                      <p className="text-[15px] font-medium">{v.title} — {v.totalImpressions} impressions · {v.totalClicks} clicks · {v.overallCtrPct}% CTR</p>
                      <p className="text-[14px] text-[#7a5c3e]">{v.keywords.slice(0, 4).map((k) => `${k.keyword} (${k.impressions}/${k.clicks})`).join(' · ')}</p>
                    </li>))}</ul>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/* ── Promotions & coupons: records for when purchases open ───── */

function PromotionsRoom({ promotions, coupons, act, busy }: {
  promotions: Promotion[]; coupons: Coupon[]; act: Act; busy: string | null;
}) {
  const [promo, setPromo] = useState({ code: '', kind: 'percent', amount: '10', validUntil: '' });
  const [coupon, setCoupon] = useState({ code: '', kind: 'percent', amount: '10', endsAt: '' });
  const promoWords = (p: Promotion) => p.kind === 'free_shipping' ? 'Free shipping' : p.kind === 'percent' ? `${p.amount}% off` : 'Recorded offer';
  const couponWords = (c: Coupon) => c.kind === 'free_shipping' ? 'Free shipping'
    : c.kind === 'percent' ? `${c.amount}% off`
    : c.kind === 'bogo' ? `Buy ${c.buyQty || 1} get ${c.getQty || 1}`
    : c.kind === 'tiered' ? 'Tiered offer' : 'Recorded offer';
  return (
    <section aria-label="Promotions">
      <h2 className="text-[24px] font-bold leading-tight">Promotions</h2>
      <p className="mt-1 max-w-3xl text-[15px] text-[#7a5c3e]">
        Promotion and coupon records for when purchases open. While purchases are closed nothing is discounted,
        charged or redeemed here — On/Off only changes the record.
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className={`${card} p-4`}>
          <h3 className="text-[18px] font-bold">Shop promotions</h3>
          {promotions.length === 0
            ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No promotions recorded yet.</p>
            : <ul className="mt-2 divide-y divide-[#e9dcc4]">{promotions.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-[180px] flex-1">
                    <p className="text-[16px] font-semibold">{p.code} <span className="font-normal text-[#5d4630]">· {promoWords(p)}</span></p>
                    <p className="text-[14px] text-[#7a5c3e]">
                      {p.validFrom ? `From ${p.validFrom}` : ''}{p.validUntil ? ` until ${p.validUntil}` : ' · no end date recorded'}
                      {' · '}{p.usageCount || 0} recorded use{(p.usageCount || 0) === 1 ? '' : 's'}
                    </p>
                  </div>
                  <ShelfTag tone={p.active ? 'sage' : 'wood'}>{p.active ? 'On' : 'Off'}</ShelfTag>
                  <button type="button" className={btnGhost} disabled={busy !== null}
                    onClick={() => void act(`promo-toggle-${p.id}`, async () => {
                      const r = await run<{ promotion: Promotion }>('promotions-toggle', { id: p.id });
                      return `Promotion ${p.code} is now ${r.promotion.active ? 'On' : 'Off'} as a record. Nothing is discounted while purchases are closed.`;
                    })}>{p.active ? 'Turn off' : 'Turn on'}</button>
                </li>))}</ul>}
          <form className="mt-3 space-y-2 border-t border-[#e3d3b8] pt-3" onSubmit={(e) => {
            e.preventDefault();
            void act('promo-create', async () => {
              await run('promotions-create', {
                code: promo.code.trim(), kind: promo.kind,
                amount: promo.kind === 'percent' ? Number(promo.amount) : 0,
                validUntil: promo.validUntil,
              });
              setPromo({ code: '', kind: 'percent', amount: '10', validUntil: '' });
              return 'Promotion recorded and On. It discounts nothing while purchases are closed.';
            });
          }}>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><label className={label} htmlFor="promo-code">Promotion code</label><input id="promo-code" className={input} value={promo.code} onChange={(e) => setPromo({ ...promo, code: e.target.value })} required /></div>
              <div><label className={label} htmlFor="promo-kind">Kind</label>
                <select id="promo-kind" className={input} value={promo.kind} onChange={(e) => setPromo({ ...promo, kind: e.target.value })}>
                  <option value="percent">Percent off</option><option value="free_shipping">Free shipping</option>
                </select></div>
              {promo.kind === 'percent' && (
                <div><label className={label} htmlFor="promo-amount">Percent off</label><input id="promo-amount" className={input} type="number" min="1" max="100" step="1" value={promo.amount} onChange={(e) => setPromo({ ...promo, amount: e.target.value })} required /></div>
              )}
              <div><label className={label} htmlFor="promo-until">Valid until (optional)</label><input id="promo-until" className={input} type="date" value={promo.validUntil} onChange={(e) => setPromo({ ...promo, validUntil: e.target.value })} /></div>
            </div>
            <button type="submit" className={btnGhost} disabled={busy !== null}>Record promotion</button>
          </form>
        </div>

        <div className={`${card} p-4`}>
          <h3 className="text-[18px] font-bold">Coupons</h3>
          {coupons.length === 0
            ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No coupons recorded yet.</p>
            : <ul className="mt-2 divide-y divide-[#e9dcc4]">{coupons.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-[180px] flex-1">
                    <p className="text-[16px] font-semibold">{c.code} <span className="font-normal text-[#5d4630]">· {couponWords(c)}</span></p>
                    <p className="text-[14px] text-[#7a5c3e]">
                      {c.live ? 'Live window' : 'Not live now'}{c.endsAt ? ` · ends ${fmtDate(c.endsAt)}` : ''}
                      {' · '}{c.redemptions || 0} recorded redemption{(c.redemptions || 0) === 1 ? '' : 's'}
                    </p>
                  </div>
                  <ShelfTag tone={c.active ? 'sage' : 'wood'}>{c.active ? 'On' : 'Off'}</ShelfTag>
                  <button type="button" className={btnGhost} disabled={busy !== null}
                    onClick={() => void act(`coupon-toggle-${c.id}`, async () => {
                      const r = await run<{ coupon: Coupon }>('coupons-toggle', { id: c.id });
                      return `Coupon ${c.code} is now ${r.coupon.active ? 'On' : 'Off'} as a record.`;
                    })}>{c.active ? 'Turn off' : 'Turn on'}</button>
                  <button type="button" aria-label={`Delete coupon ${c.code}`} className="min-h-[44px] px-2 text-[#8f3418]" disabled={busy !== null}
                    onClick={() => void act(`coupon-del-${c.id}`, async () => { await run('coupons-delete', { id: c.id }); return `Coupon ${c.code} deleted.`; })}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </li>))}</ul>}
          <form className="mt-3 space-y-2 border-t border-[#e3d3b8] pt-3" onSubmit={(e) => {
            e.preventDefault();
            void act('coupon-create', async () => {
              await run('coupons-create', {
                code: coupon.code.trim(), kind: coupon.kind,
                amount: coupon.kind === 'percent' ? Number(coupon.amount) : 0,
                buyQty: 1, getQty: 1, endsAt: coupon.endsAt ? new Date(coupon.endsAt).toISOString() : '',
              });
              setCoupon({ code: '', kind: 'percent', amount: '10', endsAt: '' });
              return 'Coupon recorded and On. It redeems nothing while purchases are closed.';
            });
          }}>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><label className={label} htmlFor="coupon-code">Coupon code</label><input id="coupon-code" className={input} value={coupon.code} onChange={(e) => setCoupon({ ...coupon, code: e.target.value })} required /></div>
              <div><label className={label} htmlFor="coupon-kind">Kind</label>
                <select id="coupon-kind" className={input} value={coupon.kind} onChange={(e) => setCoupon({ ...coupon, kind: e.target.value })}>
                  <option value="percent">Percent off</option><option value="free_shipping">Free shipping</option><option value="bogo">Buy one get one</option>
                </select></div>
              {coupon.kind === 'percent' && (
                <div><label className={label} htmlFor="coupon-amount">Percent off</label><input id="coupon-amount" className={input} type="number" min="1" max="100" step="1" value={coupon.amount} onChange={(e) => setCoupon({ ...coupon, amount: e.target.value })} required /></div>
              )}
              <div><label className={label} htmlFor="coupon-ends">Ends (optional)</label><input id="coupon-ends" className={input} type="date" value={coupon.endsAt} onChange={(e) => setCoupon({ ...coupon, endsAt: e.target.value })} /></div>
            </div>
            <button type="submit" className={btnGhost} disabled={busy !== null}>Record coupon</button>
          </form>
        </div>
      </div>
    </section>
  );
}

/* ── Reviews: average computed from real reviews ─────────────── */

function ReviewsRoom({ reviews, avg, dist, listings, act, busy }: {
  reviews: Review[]; avg: number | null; dist: Record<string, number>;
  listings: Listing[]; act: Act; busy: string | null;
}) {
  const [filter, setFilter] = useState<'all' | 'listing' | 'shop'>('all');
  const [replies, setReplies] = useState<Record<string, string>>({});
  const shown = reviews.filter((r) => filter === 'all' || r.targetType === filter);
  const maxDist = Math.max(1, ...[1, 2, 3, 4, 5].map((n) => dist[String(n)] || 0));
  const titleOf = (r: Review) => r.targetType === 'shop'
    ? 'Your shop'
    : listings.find((l) => l.id === r.targetId)?.title || 'A listing';
  return (
    <section aria-label="Reviews">
      <h2 className="text-[24px] font-bold leading-tight">Reviews</h2>
      <p className="mt-1 text-[15px] text-[#7a5c3e]">Opinions recorded by other people. Purchases are not open, so a review does not prove a purchase. You cannot review your own shop.</p>
      {reviews.length === 0 ? (
        <div className="mt-4"><Empty title="No reviews yet" body="When someone reviews your shop or a listing from the hall arcade, it appears here with the average computed from real reviews." /></div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className={`${card} h-fit p-4`}>
            <p className="text-[40px] font-bold leading-none">{avg ?? '—'}</p>
            <p className="mt-1 text-[15px] text-[#5d4630]">average from {reviews.length} real review{reviews.length === 1 ? '' : 's'}</p>
            <div className="mt-3 space-y-1.5">
              {[5, 4, 3, 2, 1].map((n) => (
                <div key={n} className="flex items-center gap-2 text-[14px]">
                  <span className="w-7 shrink-0">{n} ★</span>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-[#e8dcc8]">
                    <div className="h-full rounded-full" style={{ width: `${((dist[String(n)] || 0) / maxDist) * 100}%`, background: TERRA }} />
                  </div>
                  <span className="w-8 shrink-0 text-right">{dist[String(n)] || 0}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-[#7a5c3e]">Bars are proportional to the counts beside them; the average is the mean of the ratings.</p>
          </div>
          <div>
            <div className="flex flex-wrap gap-2">
              {([['all', `All ${reviews.length}`], ['listing', 'Listings'], ['shop', 'Shop']] as const).map(([id, text]) => (
                <button key={id} type="button" className={chip(filter === id)} onClick={() => setFilter(id)}>{text}</button>
              ))}
            </div>
            {shown.length === 0
              ? <div className="mt-4"><Empty title="No reviews in that group" body="Try All." /></div>
              : <ul className="mt-4 space-y-3">{shown.map((r) => (
                  <li key={r.id} className={`${card} p-4`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-[16px] font-semibold">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} {r.title || 'Review'}</p>
                      <p className="text-[14px] text-[#7a5c3e]">{r.reviewerName || 'Reviewer'} · {titleOf(r)} · {fmtDate(r.createdAt)}</p>
                    </div>
                    {r.body && <p className="mt-1 text-[15px] leading-relaxed">{r.body}</p>}
                    {r.sellerReply
                      ? <p className="mt-2 rounded-xl bg-[#f7ead2] px-3 py-2 text-[15px]"><strong>Your reply:</strong> {r.sellerReply}</p>
                      : (
                        <form className="mt-2 flex gap-2" onSubmit={(e) => {
                          e.preventDefault();
                          void act(`reply-${r.id}`, async () => {
                            await run('reviews-reply', { id: r.id, reply: replies[r.id] || '' });
                            return 'Reply recorded on the review.';
                          });
                        }}>
                          <label className="sr-only" htmlFor={`reply-${r.id}`}>Reply to review</label>
                          <input id={`reply-${r.id}`} className={input} placeholder="Reply as the shop…" value={replies[r.id] || ''}
                            onChange={(e) => setReplies({ ...replies, [r.id]: e.target.value })} required />
                          <button type="submit" className={btnGhost} disabled={busy !== null}>Reply</button>
                        </form>
                      )}
                  </li>))}</ul>}
          </div>
        </div>
      )}
    </section>
  );
}

/* ── Messages: threads kept as a record ──────────────────────── */

function MessagesRoom({ threads, orders, act, busy, reload, setNotice }: {
  threads: ThreadSummary[]; orders: Order[]; act: Act; busy: string | null;
  reload: () => Promise<void>; setNotice: (s: string | null) => void;
}) {
  const [open, setOpen] = useState<Thread | null>(null);
  const [text, setText] = useState('');
  const [newOrder, setNewOrder] = useState('');
  const [newBuyer, setNewBuyer] = useState('');
  const openThread = async (t: ThreadSummary) => {
    try {
      const r = await run<{ thread: Thread }>('messages-thread-open', { id: t.id });
      setOpen(r.thread);
      await reload();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Thread could not be opened.');
    }
  };
  return (
    <section aria-label="Messages">
      <h2 className="text-[24px] font-bold leading-tight">Messages</h2>
      <p className="mt-1 max-w-3xl text-[15px] text-[#7a5c3e]">
        Threads grouped by order, kept here as a record. Concord does not deliver these to buyers yet —
        use them as your own conversation log until delivery opens.
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className={`${card} p-4`}>
            <h3 className="text-[17px] font-bold">Threads ({threads.length})</h3>
            {threads.length === 0
              ? <p className="mt-2 text-[15px] text-[#7a5c3e]">No threads yet. Start one against an order record below.</p>
              : <ul className="mt-2 divide-y divide-[#e9dcc4]">{threads.map((t) => (
                  <li key={t.id}>
                    <button type="button" className="min-h-[52px] w-full py-2 text-left hover:underline" onClick={() => void openThread(t)}>
                      <span className="block text-[16px] font-semibold">{t.subject}{t.unread ? ' · unread' : ''}</span>
                      <span className="block text-[14px] text-[#7a5c3e]">{t.buyerName || 'Buyer'} · {t.messageCount} message{t.messageCount === 1 ? '' : 's'} · {fmtDate(t.lastMessageAt)}</span>
                    </button>
                  </li>))}</ul>}
          </div>
          <form className={`${card} p-4`} onSubmit={(e) => {
            e.preventDefault();
            void act('thread-new', async () => {
              const r = await run<{ thread: Thread }>('messages-thread-open', {
                orderId: newOrder || undefined, buyerName: newBuyer.trim() || undefined,
                subject: newOrder ? undefined : 'General enquiry (record)',
              });
              setOpen(r.thread); setNewBuyer('');
              return `Thread ${r.thread.number || ''} opened as a record. Concord does not deliver it to the buyer yet.`;
            });
          }}>
            <h3 className="text-[17px] font-bold">New thread record</h3>
            <div className="mt-2 space-y-2">
              <div><label className={label} htmlFor="thr-order">Order (optional)</label>
                <select id="thr-order" className={input} value={newOrder} onChange={(e) => setNewOrder(e.target.value)}>
                  <option value="">No order — general</option>
                  {orders.map((o) => <option key={o.id} value={o.id}>{o.number || 'Order'} · {o.listingTitle}</option>)}
                </select></div>
              <div><label className={label} htmlFor="thr-buyer">Buyer name (record)</label>
                <input id="thr-buyer" className={input} value={newBuyer} onChange={(e) => setNewBuyer(e.target.value)} /></div>
              <button type="submit" className={btnGhost} disabled={busy !== null}>Open thread record</button>
            </div>
          </form>
        </div>

        <div className={`${card} p-4`}>
          {!open ? (
            <Empty title="No thread open" body="Pick a thread on the left, or open a new thread record against an order." />
          ) : (
            <>
              <h3 className="text-[18px] font-bold">{open.subject}</h3>
              <p className="text-[14px] text-[#7a5c3e]">{open.buyerName || 'Buyer'}{open.number ? ` · ${open.number}` : ''} · record only, not delivered</p>
              <div className="mt-3 space-y-2">
                {open.messages.length === 0
                  ? <p className="text-[15px] text-[#7a5c3e]">No messages in this thread yet.</p>
                  : open.messages.map((m) => (
                      <div key={m.id} className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] ${m.from === 'seller' ? 'ml-auto bg-[#e2e7d5]' : 'bg-[#f7ead2]'}`}>
                        <p>{m.text}</p>
                        <p className="mt-1 text-[12px] text-[#7a5c3e]">{m.from === 'seller' ? 'You (shop)' : 'Buyer'} · {fmtDate(m.at)}</p>
                      </div>
                    ))}
              </div>
              <form className="mt-3 flex gap-2" onSubmit={(e) => {
                e.preventDefault();
                void act(`msg-send-${open.id}`, async () => {
                  const r = await run<{ thread: Thread }>('messages-send', { id: open.id, text, from: 'seller' });
                  setOpen(r.thread); setText('');
                  return 'Message added to the thread record. It is not delivered to the buyer yet.';
                });
              }}>
                <label className="sr-only" htmlFor="msg-text">Message</label>
                <input id="msg-text" className={input} placeholder="Write a message for the record…" value={text} onChange={(e) => setText(e.target.value)} required />
                <button type="submit" className={btnGhost} disabled={busy !== null}><Send className="h-4 w-4" aria-hidden /> Add</button>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
