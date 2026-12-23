import { lensRun } from '@/lib/api/client';

export interface Shop {
  id: string; ownerId: string; name: string; tagline?: string; bio?: string; active?: boolean; bannerUrl?: string;
  policies?: { shipping?: string; returns?: string };
}
export interface FileCard { dtuId: string; name: string; type: string; sizeBytes: number; url?: string }
export interface Option { id?: string; sku?: string; optionName: string; optionValue: string; priceUsd?: number; stockQty: number | null }
export interface Listing {
  id: string; number?: string; title: string; kind: string; priceUsd: number; description?: string; tags?: string[]; images?: string[];
  files?: FileCard[]; stockQty: number | null; shippingProfileId?: string; status: string; held?: string; createdAt?: string; publishedAt?: string | null; from?: { lens: string; sku?: string };
}
export interface Shown {
  listingId: string; sellerId: string; shopName: string; title: string; kind: string; priceUsd: number; description?: string; tags?: string[]; images?: string[];
  stockQty: number | null; avgRating: number | null; reviewCount: number; salesCount: number; publishedAt?: string;
  variations?: Option[]; files?: { name: string; type: string; sizeBytes: number }[];
}
export interface Order {
  id: string; number?: string; sellerId?: string; buyerId?: string; listingId: string; listingTitle: string; listingKind?: string; variationLabel?: string; qty: number;
  buyerName?: string; buyerAddress?: string; status: string; paymentStatus?: string; placedAt?: string; shippedAt?: string | null; deliveredAt?: string | null; refundedAt?: string | null;
  trackingNumber?: string; carrier?: string; notes?: string; refundReason?: string; cancelled?: boolean; postBy?: string | null; calendarDate?: string;
  shopName?: string; files?: FileCard[]; reviewed?: boolean;
}
export interface Code {
  id: string; code: string; kind: string; amount: number; active: boolean; live?: boolean; startsAt?: string; endsAt?: string; validFrom?: string; validUntil?: string;
  buyQty?: number; getQty?: number; old?: boolean;
}
export interface Review { id: string; targetType: string; targetId: string; reviewerName?: string; rating: number; title?: string; body?: string; sellerReply?: string; createdAt?: string }
export interface Thread { id: string; subject: string; withName: string; role: 'buyer' | 'seller'; live: boolean; unread: boolean; messageCount: number; lastText?: string; lastMessageAt?: string }
export interface Message { id: string; from: 'buyer' | 'seller'; text: string; at: string }
export interface Dispatch { id: string; name: string; originCountry?: string; processingDaysMin: number; processingDaysMax: number; zones: { region: string; rateUsd: number; additionalItemUsd: number }[] }
export interface ShopPage {
  shop: { name: string; tagline?: string; bio?: string; bannerUrl?: string; policies?: Shop['policies'] }; listingCount: number;
  avgShopRating: number | null; shopReviewCount: number;
  dispatch: { id: string; name: string; originCountry?: string; processingDaysMin: number; processingDaysMax: number; regions: string[] }[];
  listings: { listingId: string; shippingProfileId?: string }[];
}

export const KINDS: Record<string, string> = {
  physical_good: 'Goods', digital_download: 'Download', service: 'Service', subscription: 'Subscription', music_track: 'Music track', music_album: 'Album',
  merch_apparel: 'Clothing', merch_print: 'Print', merch_vinyl: 'Vinyl', merch_other: 'Merch',
};
export const kindName = (k: string) => KINDS[k] ?? k;
export const isDigital = (kind: string) => ['digital_download', 'music_track', 'music_album'].includes(kind);
export const isPosted = (kind: string) => !isDigital(kind) && kind !== 'service' && kind !== 'subscription';
export const LOW = 5;
export const isOut = (l: { stockQty: number | null }) => l.stockQty !== null && l.stockQty <= 0;
export const isLow = (l: { stockQty: number | null }) => l.stockQty !== null && l.stockQty > 0 && l.stockQty <= LOW;
export const stockWords = (l: { stockQty: number | null }) => (l.stockQty === null ? '' : isOut(l) ? 'None left' : isLow(l) ? `Only ${l.stockQty} left` : `${l.stockQty} in stock`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const day = (iso?: string | null) => {
  const s = String(iso ?? ''); const d = new Date(s.length === 10 ? `${s}T12:00:00` : s);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
export const time = (iso?: string) => { const d = new Date(String(iso ?? '')); return Number.isNaN(d.getTime()) ? '' : `${day(iso)}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`; };
export const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
export const toPost = (o: Order) => !o.listingKind || isPosted(o.listingKind);
export const orderWords = (o: Order) => (o.status === 'refunded' ? (o.cancelled ? 'Cancelled' : 'Returned') : o.status === 'delivered' ? (o.files?.length ? 'Delivered' : toPost(o) ? 'Arrived' : 'Done') : o.status === 'shipped' ? 'On its way' : o.status === 'pending' ? 'Waiting for payment' : toPost(o) ? 'To send' : 'To do');
export const codeWords = (c: Code) => (c.kind === 'percent' ? `${c.amount}% off` : c.kind === 'fixed' ? `${c.amount} off the total` : c.kind === 'free_shipping' ? 'Free postage' : c.kind === 'bogo' ? `Buy ${c.buyQty}, get ${c.getQty} free` : 'More off as the total grows');
export const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));

const plain = (e?: string | null) => (!e || /handler_error|STATE unavailable|HTTP \d|network error/i.test(e) ? 'Concord did not answer. Nothing was changed; try again in a minute.' : e === 'auth_required' ? 'Sign in first.' : e.charAt(0).toUpperCase() + e.slice(1));
export async function ask<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Nothing was sent; what you typed is still here.');
  const r = await lensRun<T & { message?: string }>({ domain: 'marketplace', name, input, inlineError: true });
  if (!r.data?.ok) throw new Error(plain((r.data as { message?: string } | undefined)?.message || r.data?.error));
  return r.data.result as T;
}

export async function upload(file: File): Promise<FileCard> {
  const res = await fetch('/api/artifact/upload', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name), 'X-Domain': 'marketplace', 'X-Title': encodeURIComponent(file.name) }, body: file,
  });
  const body = (await res.json().catch(() => ({}))) as { dtuId?: string; error?: string };
  if (!res.ok || !body.dtuId) throw new Error(plain(body.error) || 'That file could not be stored.');
  return { dtuId: body.dtuId, name: file.name, type: file.type, sizeBytes: file.size };
}
export const PHOTO = '/api/marketplace/hall/photo/';

/** Quoted, and never a formula when a spreadsheet opens it. */
const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+@\t\r]|^-(?![\d.]+$)/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n');
export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
