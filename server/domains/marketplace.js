// server/domains/marketplace.js
import { guardAnonWrites, refuseAnonWrite } from "../lib/lens-authz.js";
import { checkTitle, checkText, checkMoney, checkQuantity, firstBoundsFailure } from "../lib/bounds.js";
import { executeMarketplacePurchase } from "../economy/transfer.js";
import { calculateFee } from "../economy/fees.js";
import { moneyOrNull, badNumber } from "../lib/finite-input.js";
import {
  cleanFiles, cleanPhotos, countOrNull, countView, fileCard, FILE_PREFIX, findPublished, hasReceivedFrom, heldListings, isDigital,
  onShelf, postBy, restock, shopOpen, sumDays, tell, variationOf, viewDays, wordsRefused,
} from "../lib/market-hall.js";

export default function registerMarketplaceActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("marketplace", "listingScore", (ctx, artifact, _params) => {
    const listing = artifact.data || {};
    const title = listing.title || "";
    const description = listing.description || "";
    const images = listing.images || listing.imageCount || 0;
    const imgCount = Array.isArray(images) ? images.length : parseInt(images) || 0;
    const price = parseFloat(listing.price) || 0;
    const titleScore = Math.min(30, Math.round((Math.min(title.length, 80) / 80) * 30));
    const descScore = Math.min(25, Math.round((Math.min(description.length, 500) / 500) * 25));
    const imgScore = Math.min(25, imgCount * 5);
    const priceScore = price > 0 ? 20 : 0;
    const total = titleScore + descScore + imgScore + priceScore;
    const tips = [];
    if (titleScore < 20) tips.push("Lengthen title to 40-80 characters with keywords");
    if (descScore < 15) tips.push("Add more detail to description (300+ chars recommended)");
    if (imgScore < 15) tips.push("Add more images (5+ recommended)");
    if (priceScore === 0) tips.push("Set a price to improve visibility");
    return { ok: true, result: { score: total, maxScore: 100, rating: total >= 80 ? "Excellent" : total >= 60 ? "Good" : total >= 40 ? "Fair" : "Poor", breakdown: { title: titleScore, description: descScore, images: imgScore, price: priceScore }, tips } };
  });

  registerLensAction("marketplace", "priceOptimize", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const currentPrice = parseFloat(data.price) || 0;
    const competitors = data.competitors || data.comparables || [];
    const cost = parseFloat(data.cost) || 0;
    if (competitors.length === 0) return { ok: true, result: { message: "Add competitor prices to optimize against.", currentPrice, margin: cost > 0 ? Math.round(((currentPrice - cost) / currentPrice) * 100) : null } };
    const prices = competitors.map(c => parseFloat(c.price || c) || 0).filter(p => p > 0);
    const avg = prices.reduce((s, p) => s + p, 0) / prices.length;
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const median = prices.sort((a, b) => a - b)[Math.floor(prices.length / 2)];
    const suggestedPrice = Math.round(median * 0.95 * 100) / 100;
    const margin = cost > 0 ? Math.round(((suggestedPrice - cost) / suggestedPrice) * 100) : null;
    return { ok: true, result: { currentPrice, suggestedPrice, competitorStats: { count: prices.length, avg: Math.round(avg * 100) / 100, min, max, median }, positioning: currentPrice > avg ? "above-market" : currentPrice < avg * 0.8 ? "budget" : "competitive", margin, priceRange: { aggressive: Math.round(min * 0.95 * 100) / 100, competitive: suggestedPrice, premium: Math.round(avg * 1.15 * 100) / 100 } } };
  });

  registerLensAction("marketplace", "sellerMetrics", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const orders = data.orders || data.sales || [];
    const reviews = data.reviews || [];
    if (orders.length === 0) return { ok: true, result: { message: "Add order/sales data to compute seller metrics." } };
    const totalRevenue = orders.reduce((s, o) => s + (parseFloat(o.amount || o.total || o.price) || 0), 0);
    const avgOrderValue = totalRevenue / orders.length;
    const returned = orders.filter(o => o.returned || o.refunded).length;
    const fulfilled = orders.filter(o => o.shipped || o.fulfilled || o.delivered).length;
    const avgRating = reviews.length > 0 ? Math.round((reviews.reduce((s, r) => s + (parseFloat(r.rating) || 0), 0) / reviews.length) * 10) / 10 : null;
    const responseTimes = orders.map(o => parseFloat(o.responseHours || o.responseTime) || 0).filter(t => t > 0);
    const avgResponse = responseTimes.length > 0 ? Math.round((responseTimes.reduce((s, t) => s + t, 0) / responseTimes.length) * 10) / 10 : null;
    return { ok: true, result: { totalOrders: orders.length, totalRevenue: Math.round(totalRevenue * 100) / 100, avgOrderValue: Math.round(avgOrderValue * 100) / 100, fulfillmentRate: Math.round((fulfilled / orders.length) * 100), returnRate: Math.round((returned / orders.length) * 100), avgRating, avgResponseHours: avgResponse, sellerLevel: avgRating >= 4.5 && (returned / orders.length) < 0.05 ? "Top Seller" : avgRating >= 4.0 ? "Trusted" : "Standard" } };
  });

  registerLensAction("marketplace", "marketTrend", (ctx, artifact, _params) => {
    const listings = artifact.data?.listings || artifact.data?.history || [];
    if (listings.length < 3) return { ok: true, result: { message: "Need 3+ listing records to analyze trends." } };
    const byCategory = {};
    listings.forEach(l => {
      const cat = l.category || "General";
      if (!byCategory[cat]) byCategory[cat] = { prices: [], count: 0, dates: [] };
      byCategory[cat].prices.push(parseFloat(l.price) || 0);
      byCategory[cat].count++;
      if (l.date) byCategory[cat].dates.push(new Date(l.date).getTime());
    });
    const trends = Object.entries(byCategory).map(([category, data]) => {
      const avgPrice = data.prices.reduce((s, p) => s + p, 0) / data.prices.length;
      const firstHalf = data.prices.slice(0, Math.floor(data.prices.length / 2));
      const secondHalf = data.prices.slice(Math.floor(data.prices.length / 2));
      const firstAvg = firstHalf.length > 0 ? firstHalf.reduce((s, p) => s + p, 0) / firstHalf.length : 0;
      const secondAvg = secondHalf.length > 0 ? secondHalf.reduce((s, p) => s + p, 0) / secondHalf.length : 0;
      const priceChange = firstAvg > 0 ? Math.round(((secondAvg - firstAvg) / firstAvg) * 100) : 0;
      return { category, listingCount: data.count, avgPrice: Math.round(avgPrice * 100) / 100, priceChange, trend: priceChange > 5 ? "rising" : priceChange < -5 ? "falling" : "stable" };
    }).sort((a, b) => b.listingCount - a.listingCount);
    return { ok: true, result: { totalListings: listings.length, categories: trends.length, trends, hottest: trends.filter(t => t.trend === "rising").map(t => t.category), declining: trends.filter(t => t.trend === "falling").map(t => t.category) } };
  });

  // ═══════════════════════════════════════════════════════════════
  //  Etsy + Bandcamp 2026 parity — shop, listings, orders, stats,
  //  search visibility, marketplace insights, promotions, AI.
  // ═══════════════════════════════════════════════════════════════

  function getStoreState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.marketplaceLens) {
      STATE.marketplaceLens = {
        shops: new Map(),           // userId -> Shop (one per user)
        listings: new Map(),        // userId -> Array<Listing>
        orders: new Map(),          // userId -> Array<Order> (as seller)
        views: new Map(),           // userId -> Map<listingId, ViewLog>
        impressions: new Map(),     // userId -> Map<listingId, Map<keyword, { impressions, clicks }>>
        promotions: new Map(),      // userId -> Array<Promotion>
        savedSearches: new Map(),   // userId -> Array<SavedSearch>
        seq: new Map(),             // userId -> { lst, ord, prom, srch }
      };
    }
    return STATE.marketplaceLens;
  }
  function saveStore() { if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best-effort: ignore */ } } }
  function aidS(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function uidS(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function isoS() { return new Date().toISOString(); }
  function nameOf(ctx) { return String(ctx?.actor?.displayName || ctx?.actor?.username || "").split('@')[0].slice(0, 80); }
  function callLens(ctx, key, params) {
    const fn = globalThis.__concordLensActions?.get?.(key);
    return typeof fn === "function" ? fn(ctx, { id: null, data: params, meta: {} }, params) : null;
  }
  function dayS() { return new Date().toISOString().slice(0, 10); }
  function arrayB(map, k) { if (!map.has(k)) map.set(k, []); return map.get(k); }
  function mapBS(map, k) { if (!map.has(k)) map.set(k, new Map()); return map.get(k); }
  function ensureSeqS(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { lst: 1, ord: 1, prom: 1, srch: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['lst','ord','prom','srch']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }

  // ── Shop (one storefront per user) ────────────────────────────

  registerLensAction("marketplace", "shop-get", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    let shop = s.shops.get(userId);
    if (!shop) {
      shop = {
        id: uidS("shop"),
        ownerId: userId,
        name: `${(ctx?.actor?.displayName || userId).split('@')[0]}'s shop`,
        slug: String(userId).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20),
        tagline: "",
        bio: "",
        currency: "CC",
        country: "",
        bannerUrl: "",
        avatarUrl: "",
        socials: { web: "", instagram: "", twitter: "" },
        policies: { shipping: "", returns: "", custom: "" },
        active: true,
        createdAt: isoS(),
      };
      s.shops.set(userId, shop);
      saveStore();
    }
    return { ok: true, result: { shop } };
  });

  registerLensAction("marketplace", "shop-update", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    if (!s.shops.has(userId)) {
      // auto-bootstrap via shop-get path
      s.shops.set(userId, { id: uidS("shop"), ownerId: userId, name: 'New shop', slug: userId, tagline: '', bio: '', currency: 'CC', country: '', bannerUrl: '', avatarUrl: '', socials: { web: '', instagram: '', twitter: '' }, policies: { shipping: '', returns: '', custom: '' }, active: true, createdAt: isoS() });
    }
    const shop = s.shops.get(userId);
    if (typeof params.name === 'string' && !params.name.trim()) return { ok: false, error: "your shop needs a name" };
    const refused = wordsRefused(params.name, params.tagline, params.bio, params.policies?.shipping, params.policies?.returns);
    if (refused) return refused;
    if (params.bannerUrl) {
      const banner = cleanPhotos(globalThis._concordSTATE, userId, [params.bannerUrl]);
      if (banner.error || !banner.images.length) return { ok: false, error: banner.error || "the banner must be a photo of yours or a web address" };
    }
    for (const k of ['name','tagline','bio','currency','country','bannerUrl','avatarUrl','slug']) {
      if (typeof params[k] === 'string') shop[k] = params[k];
    }
    if (params.socials && typeof params.socials === 'object') {
      for (const k of ['web','instagram','twitter']) if (typeof params.socials[k] === 'string') shop.socials[k] = params.socials[k];
    }
    if (params.policies && typeof params.policies === 'object') {
      for (const k of ['shipping','returns','custom']) if (typeof params.policies[k] === 'string') shop.policies[k] = params.policies[k];
    }
    if (typeof params.active === 'boolean') shop.active = params.active;
    saveStore();
    return { ok: true, result: { shop } };
  });

  // ── Listings ──────────────────────────────────────────────────

  const LISTING_KINDS = ['digital_download', 'physical_good', 'service', 'subscription', 'music_track', 'music_album', 'merch_apparel', 'merch_print', 'merch_vinyl', 'merch_other'];

  registerLensAction("marketplace", "listings-list", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const held = heldListings(globalThis._concordSTATE);
    const userId = aidS(ctx);
    const status = ['published','draft','archived','all'].includes(params.status) ? params.status : 'all';
    let list = arrayB(s.listings, userId);
    if (status !== 'all') list = list.filter(l => l.status === status);
    return { ok: true, result: { listings: list.map(l => (l.held || held.has(l.id) ? { ...l, held: l.held || "Reported by several people. A moderator is looking at it." } : l)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) } };
  });

  registerLensAction("marketplace", "listings-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const title = String(params.title || "").trim();
    const priceUsd = Number(params.priceUsd);
    if (!title || !Number.isFinite(priceUsd) || priceUsd < 0) return { ok: false, error: "title + non-negative priceUsd required" };
    // GB-1539 (FIX-market-004): the listing title had no length limit
    // (250 chars accepted, Submit enabled). Title/description/price/
    // shipping/stock now consume the bounds policy — validation only,
    // no money paths touched (money OFF).
    const badListing = firstBoundsFailure(
      checkTitle("title", params.title),
      checkText("description", params.description, "note"),
      checkMoney("priceUsd", priceUsd),
      checkMoney("shippingCostUsd", params.shippingCostUsd),
      params.stockQty != null ? checkQuantity("stockQty", params.stockQty) : null,
    );
    if (badListing) return badListing;
    if (moneyOrNull(params.shippingCostUsd, 0) === null) return badNumber("shippingCostUsd", "must be a finite amount >= 0");
    const photos = cleanPhotos(globalThis._concordSTATE, userId, params.images);
    if (photos.error) return { ok: false, error: photos.error };
    const attached = cleanFiles(globalThis._concordSTATE, userId, params.files);
    if (attached.error) return { ok: false, error: attached.error };
    const seq = ensureSeqS(s, userId);
    const listing = {
      id: uidS("lst"),
      number: `L-${String(seq.lst).padStart(5, '0')}`,
      ownerId: userId,
      title,
      slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60),
      kind: LISTING_KINDS.includes(params.kind) ? params.kind : 'digital_download',
      priceUsd,
      currency: String(params.currency || 'CC'),
      description: String(params.description || ""),
      tags: Array.isArray(params.tags) ? params.tags.map(String).slice(0, 13) : [],
      images: photos.images,
      files: attached.files,
      stockQty: countOrNull(params.stockQty), // null = not counted
      shippingProfileId: String(params.shippingProfileId || ""),
      shippingCostUsd: Number(params.shippingCostUsd) || 0,
      status: 'draft',
      createdAt: isoS(),
      publishedAt: null,
    };
    seq.lst++;
    arrayB(s.listings, userId).push(listing);
    saveStore();
    return { ok: true, result: { listing } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "listings-update", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const l = arrayB(s.listings, userId).find(x => x.id === String(params.id || ""));
    if (!l) return { ok: false, error: "listing not found" };
    const badUpdate = firstBoundsFailure(
      checkTitle("title", params.title),
      checkText("description", params.description, "note"),
      params.priceUsd != null ? checkMoney("priceUsd", params.priceUsd) : null,
      params.stockQty != null ? checkQuantity("stockQty", params.stockQty) : null,
    );
    if (badUpdate) return badUpdate;
    if (typeof params.title === 'string' && !params.title.trim()) return { ok: false, error: "title required" };
    const photos = Array.isArray(params.images) ? cleanPhotos(globalThis._concordSTATE, userId, params.images) : null;
    if (photos?.error) return { ok: false, error: photos.error };
    const attached = Array.isArray(params.files) ? cleanFiles(globalThis._concordSTATE, userId, params.files) : null;
    if (attached?.error) return { ok: false, error: attached.error };
    if (l.status === 'published') {
      const refused = wordsRefused(params.title, params.description, ...(Array.isArray(params.tags) ? params.tags : []));
      if (refused) return refused;
      if (!(attached?.files ?? l.files ?? []).length && isDigital({ kind: LISTING_KINDS.includes(params.kind) ? params.kind : l.kind }) && Number(params.priceUsd ?? l.priceUsd) === 0) return { ok: false, error: "a free download on the shelf needs its file. Move it to the back room first" };
    }
    for (const k of ['title','description','currency','shippingProfileId']) if (typeof params[k] === 'string') l[k] = params[k];
    if (params.priceUsd != null && Number.isFinite(Number(params.priceUsd))) l.priceUsd = Number(params.priceUsd);
    if (Number.isFinite(Number(params.shippingCostUsd)) && Number(params.shippingCostUsd) >= 0) l.shippingCostUsd = Number(params.shippingCostUsd);
    if (params.stockQty !== undefined) { l.stockQty = countOrNull(params.stockQty); l.stockSet = true; }
    if (Array.isArray(params.tags)) l.tags = params.tags.map(String).slice(0, 13);
    if (photos) l.images = photos.images;
    if (attached) l.files = attached.files;
    if (LISTING_KINDS.includes(params.kind)) l.kind = params.kind;
    saveStore();
    return { ok: true, result: { listing: l } };
  });

  registerLensAction("marketplace", "listings-publish", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const l = arrayB(s.listings, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!l) return { ok: false, error: "listing not found" };
    if (!l.title || l.priceUsd < 0) return { ok: false, error: "listing missing title or price" };
    if (l.priceUsd === 0 && isDigital(l) && !(l.files || []).length) return { ok: false, error: "a free download needs its file attached before it goes on the shelf" };
    const refused = wordsRefused(l.title, l.description, ...(l.tags || []));
    if (refused) return refused;
    l.status = 'published';
    l.publishedAt = l.publishedAt || isoS();
    saveStore();
    return { ok: true, result: { listing: l } };
  });

  registerLensAction("marketplace", "listings-unpublish", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const l = arrayB(s.listings, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!l) return { ok: false, error: "listing not found" };
    l.status = 'draft';
    saveStore();
    return { ok: true, result: { listing: l } };
  });

  registerLensAction("marketplace", "listings-delete", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = arrayB(s.listings, aidS(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "listing not found" };
    list.splice(i, 1);
    saveStore();
    return { ok: true, result: { deleted: true } };
  });

  // ── Orders ────────────────────────────────────────────────────

  registerLensAction("marketplace", "orders-list", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const status = ['pending','paid','shipped','delivered','refunded','all'].includes(params.status) ? params.status : 'all';
    let list = arrayB(s.orders, aidS(ctx));
    if (status !== 'all') list = list.filter(o => o.status === status);
    return { ok: true, result: { orders: list.map(o => ({ ...o, postBy: postBy(s, o) })).sort((a, b) => (b.placedAt || '').localeCompare(a.placedAt || '')) } };
  });

  registerLensAction("marketplace", "orders-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const listingId = String(params.listingId || "");
    const listing = arrayB(s.listings, userId).find(l => l.id === listingId);
    if (!listing) return { ok: false, error: "listing not found" };
    if (listing.status !== 'published') return { ok: false, error: "listing not published" };
    const qty = Math.max(1, Math.floor(Number(params.qty) || 1));
    if (listing.stockQty !== null && qty > listing.stockQty) return { ok: false, error: `only ${listing.stockQty} in stock` };
    const buyerName = String(params.buyerName || "Guest");
    const buyerEmail = String(params.buyerEmail || "");
    const subtotal = listing.priceUsd * qty;
    const shipping = listing.shippingCostUsd * (listing.kind.startsWith('merch_') || listing.kind === 'physical_good' ? 1 : 0);
    const total = subtotal + shipping;
    const seq = ensureSeqS(s, userId);
    const order = {
      id: uidS("ord"),
      number: `O-${String(seq.ord).padStart(5, '0')}`,
      sellerId: userId,
      listingId, listingTitle: listing.title, listingKind: listing.kind,
      qty,
      unitPriceUsd: listing.priceUsd,
      subtotalUsd: Math.round(subtotal * 100) / 100,
      shippingUsd: Math.round(shipping * 100) / 100,
      totalUsd: Math.round(total * 100) / 100,
      buyerName, buyerEmail,
      buyerAddress: String(params.buyerAddress || ""),
      status: 'paid',
      // A seller-recorded sale is not a Concord Coin charge.
      paymentStatus: 'recorded_offline',
      placedAt: isoS(),
      shippedAt: null,
      deliveredAt: null,
      trackingNumber: '',
      notes: String(params.notes || ""),
    };
    seq.ord++;
    arrayB(s.orders, userId).push(order);
    if (listing.stockQty !== null) listing.stockQty -= qty;
    saveStore();
    return { ok: true, result: { order } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "orders-mark-paid", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const o = arrayB(s.orders, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!o) return { ok: false, error: "order not found" };
    if (o.status !== 'pending') return { ok: false, error: `order is ${o.status}, not awaiting payment` };
    o.status = 'paid';
    o.paymentStatus = 'confirmed_by_seller';
    o.paidAt = isoS();
    o.paymentNote = String(params.note || "").slice(0, 200);
    saveStore();
    return { ok: true, result: { order: o } };
  });

  registerLensAction("marketplace", "orders-mark-shipped", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const o = arrayB(s.orders, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!o) return { ok: false, error: "order not found" };
    if (o.status === 'delivered' || o.status === 'refunded') return { ok: false, error: "order already closed" };
    if (o.status === 'pending') return { ok: false, error: "confirm payment before shipping" };
    o.status = 'shipped';
    o.shippedAt = isoS();
    o.trackingNumber = String(params.trackingNumber || "");
    o.carrier = String(params.carrier || "");
    saveStore();
    tell(globalThis._concordSTATE, o.buyerId, aidS(ctx), `Your order of ${o.listingTitle} is on its way${o.trackingNumber ? `, tracking ${o.trackingNumber}` : ''}. Marketplace, Orders.`);
    return { ok: true, result: { order: o } };
  });

  registerLensAction("marketplace", "orders-mark-delivered", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const o = arrayB(s.orders, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!o) return { ok: false, error: "order not found" };
    if (o.status === 'refunded') return { ok: false, error: "order already closed" };
    if (o.status === 'pending') return { ok: false, error: "confirm payment before marking it delivered" };
    o.status = 'delivered';
    o.deliveredAt = o.deliveredAt || isoS();
    saveStore();
    return { ok: true, result: { order: o } };
  });

  registerLensAction("marketplace", "orders-refund", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const o = arrayB(s.orders, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!o) return { ok: false, error: "order not found" };
    if (o.status === 'refunded') return { ok: false, error: "already refunded" };
    // An unpaid order is cancelled, not refunded — no money was taken.
    if (o.status === 'pending') o.cancelled = true;
    o.status = 'refunded';
    o.refundedAt = isoS();
    o.refundReason = String(params.reason || "");
    restock(s, o);
    saveStore();
    tell(globalThis._concordSTATE, o.buyerId, aidS(ctx), `The shop closed your order of ${o.listingTitle}${o.refundReason ? `: ${o.refundReason}` : ''}. Marketplace, Orders.`);
    return { ok: true, result: { order: o } };
  });

  // ── Analytics (Etsy Stats — Visits / Views / Orders / Revenue) ─

  registerLensAction("marketplace", "analytics-track-view", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const listingId = String(params.listingId || "");
    if (!listingId) return { ok: false, error: "listingId required" };
    // Market Hall honesty: a draft has no public views, and a view
    // credits the seller's bucket — never the viewer's. sellerId may
    // be omitted by older callers; then the owner is found by scan.
    let sellerId = String(params.sellerId || "");
    let listing = sellerId ? arrayB(s.listings, sellerId).find(l => l.id === listingId) : null;
    if (!listing) {
      for (const [sid, list] of s.listings) {
        const found = list.find(l => l.id === listingId);
        if (found) { listing = found; sellerId = sid; break; }
      }
    }
    if (!listing) return { ok: false, error: "listing not found" };
    if (listing.status !== 'published') return { ok: false, error: "listing is not published — drafts have no public views" };
    // A seller looking at their own shelf is not a visitor.
    if (sellerId === aidS(ctx)) return { ok: true, result: { listingId, counted: false } };
    const map = mapBS(s.views, sellerId);
    if (!map.has(listingId)) map.set(listingId, { views: 0, visits: 0, ts: [] });
    const v = map.get(listingId);
    countView(v, aidS(ctx), Boolean(params.uniqueVisit));
    saveStore();
    return { ok: true, result: { listingId, counted: true, views: v.views, visits: v.visits } };
  });

  registerLensAction("marketplace", "analytics-summary", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const days = Math.max(1, Math.min(365, Number(params.days) || 30));
    const cutoff = Date.now() - days * 86_400_000;
    const orders = arrayB(s.orders, userId).filter(o => new Date(o.placedAt).getTime() >= cutoff && o.status !== 'refunded');
    const revenue = orders.reduce((sum, o) => sum + o.totalUsd, 0);
    const viewsMap = mapBS(s.views, userId);
    // Visits are the unique visits actually tracked inside the window,
    // never approximated from views. The window before it is for comparison.
    let views = 0, visits = 0, viewsBefore = 0, visitsBefore = 0;
    const viewsOn = {};
    for (const v of viewsMap.values()) {
      const now = sumDays(v, days), was = sumDays(v, days, days);
      views += now.views; visits += now.visits; viewsBefore += was.views; visitsBefore += was.visits;
      for (const [d, row] of Object.entries(viewDays(v))) viewsOn[d] = (viewsOn[d] || 0) + row.views;
    }
    const ordersBefore = arrayB(s.orders, userId).filter(o => { const t = new Date(o.placedAt).getTime(); return t < cutoff && t >= cutoff - days * 86_400_000 && o.status !== 'refunded'; }).length;
    const conversionRate = visits > 0 ? Math.round((orders.length / visits) * 10000) / 100 : null;
    const aov = orders.length > 0 ? Math.round((revenue / orders.length) * 100) / 100 : 0;

    // One row per calendar day (UTC), today last.
    const byDay = new Array(days).fill(0).map((_, i) => {
      const date = new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
      const dayOrders = orders.filter(o => String(o.placedAt).slice(0, 10) === date);
      return {
        date,
        views: viewsOn[date] || 0,
        orders: dayOrders.length,
        revenue: Math.round(dayOrders.reduce((s, o) => s + o.totalUsd, 0) * 100) / 100,
      };
    });

    return {
      ok: true,
      result: {
        days,
        visits,
        views,
        orderCount: orders.length,
        revenueUsd: Math.round(revenue * 100) / 100,
        avgOrderValueUsd: aov,
        conversionRatePct: conversionRate,
        before: { visits: visitsBefore, views: viewsBefore, orderCount: ordersBefore },
        series: byDay,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "analytics-by-listing", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const days = Math.max(1, Math.min(365, Number(params.days) || 30));
    const cutoff = Date.now() - days * 86_400_000;
    const listings = arrayB(s.listings, userId);
    const orders = arrayB(s.orders, userId).filter(o => new Date(o.placedAt).getTime() >= cutoff && o.status !== 'refunded');
    const viewsMap = mapBS(s.views, userId);
    const rows = listings.map(l => {
      const v = viewsMap.get(l.id);
      const views = sumDays(v, days).views;
      const lOrders = orders.filter(o => o.listingId === l.id);
      const revenue = lOrders.reduce((sum, o) => sum + o.totalUsd, 0);
      const cvr = views > 0 ? Math.round((lOrders.length / views) * 10000) / 100 : 0;
      return {
        listingId: l.id, title: l.title,
        status: l.status,
        views,
        orders: lOrders.length,
        revenueUsd: Math.round(revenue * 100) / 100,
        conversionRatePct: cvr,
      };
    }).sort((a, b) => b.revenueUsd - a.revenueUsd);
    return { ok: true, result: { listings: rows } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Search visibility (Etsy 2026: impressions + CTR per keyword) ─

  registerLensAction("marketplace", "search-impression", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const listingId = String(params.listingId || "");
    const listingIds = Array.isArray(params.listingIds) ? params.listingIds.map(String).slice(0, 60) : [];
    const keyword = String(params.keyword || "").toLowerCase().trim().slice(0, 80);
    if ((!listingId && !listingIds.length) || !keyword) return { ok: false, error: "listingId + keyword required" };
    // What a shopper was shown is credited to the shop that was found, never
    // to the shopper. A seller searching for their own things is not counted.
    let cur = { impressions: 0, clicks: 0 }, counted = 0;
    for (const id of new Set([...listingIds, listingId].filter(Boolean))) {
      const found = findPublished(s, id);
      if (!found || found.sellerId === userId) continue;
      const lMap = mapBS(mapBS(s.impressions, found.sellerId), id);
      const row = lMap.get(keyword) || { impressions: 0, clicks: 0 };
      // Opening a result is a click on an impression already counted.
      if (params.click && params.shown) row.clicks++;
      else { row.impressions++; if (params.click) row.clicks++; }
      row.clicks = Math.min(row.clicks, row.impressions);
      if (lMap.has(keyword) || lMap.size < 300) { lMap.set(keyword, row); cur = row; counted++; }
    }
    if (counted) saveStore();
    return { ok: true, result: { listingId, keyword, counted, ...cur, ctrPct: cur.impressions > 0 ? Math.round((cur.clicks / cur.impressions) * 10000) / 100 : 0 } };
  });

  registerLensAction("marketplace", "search-visibility", (ctx, _a, _p = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const impMap = mapBS(s.impressions, userId);
    const listings = arrayB(s.listings, userId);
    const out = [];
    for (const [listingId, kwMap] of impMap) {
      const listing = listings.find(l => l.id === listingId);
      if (!listing) continue;
      const keywords = Array.from(kwMap.entries()).map(([kw, v]) => ({
        keyword: kw,
        impressions: v.impressions,
        clicks: v.clicks,
        ctrPct: v.impressions > 0 ? Math.round((v.clicks / v.impressions) * 10000) / 100 : 0,
      })).sort((a, b) => b.impressions - a.impressions);
      const totalImpr = keywords.reduce((sum, k) => sum + k.impressions, 0);
      const totalClicks = keywords.reduce((sum, k) => sum + k.clicks, 0);
      out.push({
        listingId, title: listing.title,
        totalImpressions: totalImpr, totalClicks,
        overallCtrPct: totalImpr > 0 ? Math.round((totalClicks / totalImpr) * 10000) / 100 : 0,
        keywords,
      });
    }
    return { ok: true, result: { listings: out.sort((a, b) => b.totalImpressions - a.totalImpressions) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Marketplace Insights (Etsy 2026: keyword search w/ saved-searches) ─

  registerLensAction("marketplace", "insights-keyword-search", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const keyword = String(params.keyword || "").toLowerCase().trim();
    if (!keyword) return { ok: false, error: "keyword required" };
    // Compute real metrics from this user's own listings + impression history.
    const listings = arrayB(s.listings, userId).filter(l => `${l.title} ${l.description} ${(l.tags || []).join(' ')}`.toLowerCase().includes(keyword));
    const impMap = mapBS(s.impressions, userId);
    let impressions = 0, clicks = 0;
    for (const [, kwMap] of impMap) {
      const v = kwMap.get(keyword);
      if (v) { impressions += v.impressions; clicks += v.clicks; }
    }
    return {
      ok: true,
      result: {
        keyword,
        ownListingCount: listings.length,
        impressions, clicks,
        ctrPct: impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : 0,
        ownTopMatches: listings.slice(0, 5).map(l => ({ id: l.id, title: l.title })),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "saved-searches-list", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { savedSearches: arrayB(s.savedSearches, aidS(ctx)) } };
  });

  registerLensAction("marketplace", "saved-searches-save", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const keyword = String(params.keyword || "").trim();
    if (!keyword) return { ok: false, error: "keyword required" };
    const list = arrayB(s.savedSearches, userId);
    if (list.length >= 50) return { ok: false, error: "saved-search limit reached (50)" };
    if (list.some(x => x.keyword.toLowerCase() === keyword.toLowerCase())) return { ok: false, error: "already saved" };
    const seq = ensureSeqS(s, userId);
    const item = { id: uidS("srch"), number: `SS-${String(seq.srch).padStart(3, '0')}`, keyword, savedAt: isoS() };
    seq.srch++;
    list.push(item);
    saveStore();
    return { ok: true, result: { savedSearch: item } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "saved-searches-delete", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = arrayB(s.savedSearches, aidS(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "saved search not found" };
    list.splice(i, 1);
    saveStore();
    return { ok: true, result: { deleted: true } };
  });

  // ── Promotions / coupons ──────────────────────────────────────

  registerLensAction("marketplace", "promotions-list", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { promotions: arrayB(s.promotions, aidS(ctx)) } };
  });

  registerLensAction("marketplace", "promotions-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const code = String(params.code || "").trim().toUpperCase();
    if (!code) return { ok: false, error: "code required" };
    const kind = ['percent','fixed','free_shipping'].includes(params.kind) ? params.kind : 'percent';
    const amount = Number(params.amount);
    if ((kind === 'percent' && (!(amount > 0) || amount > 100)) || (kind === 'fixed' && !(amount > 0))) return { ok: false, error: "invalid amount" };
    const list = arrayB(s.promotions, userId);
    if (list.some(p => p.code === code)) return { ok: false, error: "code already exists" };
    const seq = ensureSeqS(s, userId);
    const promo = {
      id: uidS("prom"),
      number: `P-${String(seq.prom).padStart(4, '0')}`,
      code,
      kind, amount,
      validFrom: String(params.validFrom || dayS()),
      validUntil: String(params.validUntil || ""),
      minOrderUsd: Number(params.minOrderUsd) || 0,
      applicableListingIds: Array.isArray(params.applicableListingIds) ? params.applicableListingIds.map(String) : [],
      active: true,
      usageCount: 0,
      createdAt: isoS(),
    };
    seq.prom++;
    list.push(promo);
    saveStore();
    return { ok: true, result: { promotion: promo } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "promotions-toggle", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = arrayB(s.promotions, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!p) return { ok: false, error: "promotion not found" };
    p.active = !p.active;
    saveStore();
    return { ok: true, result: { promotion: p } };
  });

  // ── AI 2026: optimize-listing + price-suggest ────────────────

  registerLensAction("marketplace", "ai-optimize-listing", async (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const id = String(params.id || "");
    const listing = arrayB(s.listings, userId).find(l => l.id === id);
    if (!listing) return { ok: false, error: "listing not found" };

    function deterministic() {
      const issues = [];
      const recs = [];
      const titleLen = listing.title.length;
      if (titleLen < 40) issues.push(`The title is ${titleLen} characters. 40 to 80 leaves room to say what it is, what it is made of and who it is for.`);
      if (titleLen > 140) issues.push(`The title is ${titleLen} characters, so shelf cards will cut it short.`);
      if ((listing.tags || []).length < 8) issues.push(`${(listing.tags || []).length} of 13 tags used. Each tag is another way to be found.`);
      if ((listing.description || '').length < 160) issues.push("The description is short. Say what it is, how it is made, its size and what arrives.");
      if ((listing.images || []).length < 5) issues.push(`${(listing.images || []).length} of 10 photos used. Show it from more than one side, and one in use.`);
      if (isDigital(listing) && !(listing.files || []).length) issues.push("No file is attached yet, so nobody could receive it.");
      // Title suggestions: keyword-stuff from existing tags
      const tagWords = (listing.tags || []).slice(0, 5).join(' ');
      if (tagWords) recs.push(`Try this title structure: "${listing.title} — ${tagWords}"`);
      recs.push("Put the plain name of the thing first, then what makes yours different.");
      return { issues, recommendations: recs };
    }

    const brain = ctx?.llm?.chat;
    const baseline = deterministic();
    if (typeof brain !== 'function') {
      return { ok: true, result: { ...baseline, source: 'deterministic' } };
    }
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: "You help a small shop write a clear, truthful listing. Output ONLY JSON: {\"suggestedTitle\":\"...\",\"suggestedTags\":[\"...\"],\"suggestedDescription\":\"...\",\"keyImprovements\":[\"...\"]}. Use only the listing fields provided. Never invent materials, sizes, origins or claims." },
          { role: 'user', content: `Listing:\nTitle: ${listing.title}\nKind: ${listing.kind}\nTags: ${(listing.tags || []).join(', ')}\nDescription: ${(listing.description || '').slice(0, 1000)}\n\nReturn JSON.` },
        ],
        temperature: 0.3, maxTokens: 1500,
      });
      const text = String(r?.content || r?.text || '').trim();
      const json = (text.match(/\{[\s\S]*\}/) || ['{}'])[0];
      const parsed = JSON.parse(json);
      return {
        ok: true,
        result: {
          ...baseline,
          suggestedTitle: String(parsed.suggestedTitle || '').slice(0, 140),
          suggestedTags: Array.isArray(parsed.suggestedTags) ? parsed.suggestedTags.slice(0, 13).map(String) : [],
          suggestedDescription: String(parsed.suggestedDescription || '').slice(0, 5000),
          keyImprovements: Array.isArray(parsed.keyImprovements) ? parsed.keyImprovements.slice(0, 8).map(String) : [],
          source: 'brain',
        },
      };
    } catch (_e) {
      return { ok: true, result: { ...baseline, source: 'deterministic_after_brain_error' } };
    }
  });

  registerLensAction("marketplace", "ai-price-suggest", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const id = String(params.id || "");
    const listing = arrayB(s.listings, userId).find(l => l.id === id);
    if (!listing) return { ok: false, error: "listing not found" };
    // Compare against own published listings of same kind.
    const peers = arrayB(s.listings, userId).filter(l => l.id !== id && l.status === 'published' && l.kind === listing.kind && l.priceUsd > 0);
    if (peers.length < 2) {
      return {
        ok: true,
        result: {
          message: `Only ${peers.length} comparable listing(s) of kind "${listing.kind}" — need at least 2 to suggest a competitive price.`,
          currentPriceUsd: listing.priceUsd,
        },
      };
    }
    const prices = peers.map(p => p.priceUsd).sort((a, b) => a - b);
    const min = prices[0];
    const max = prices[prices.length - 1];
    const median = prices[Math.floor(prices.length / 2)];
    const avg = prices.reduce((s, p) => s + p, 0) / prices.length;
    return {
      ok: true,
      result: {
        currentPriceUsd: listing.priceUsd,
        comparableCount: peers.length,
        peerStats: { min, max, median, avg: Math.round(avg * 100) / 100 },
        suggestion: {
          aggressive: Math.round(min * 0.95 * 100) / 100,
          competitive: Math.round(median * 0.95 * 100) / 100,
          premium: Math.round(avg * 1.15 * 100) / 100,
        },
        positioning: listing.priceUsd > avg ? "above-market" : listing.priceUsd < avg * 0.8 ? "budget" : "competitive",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════
  //  Etsy seller-surface parity backlog — storefront, reviews,
  //  messaging, variations, shipping profiles, coupons, inventory
  //  alerts, cart/checkout. All persisted in marketplaceLens Maps.
  // ═══════════════════════════════════════════════════════════════

  function extendStore(s) {
    if (!s.reviews) s.reviews = new Map();        // sellerId -> Array<Review>
    if (!s.threads) s.threads = new Map();        // sellerId -> Array<Thread>
    if (!s.variations) s.variations = new Map();  // sellerId -> Map<listingId, Array<Variation>>
    if (!s.shippingProfiles) s.shippingProfiles = new Map(); // sellerId -> Array<ShippingProfile>
    // A blank stock box used to be stored as 0, which showed never-ordered
    // downloads and services as sold out. Those have no stock to count.
    if (!s.blankStockMended) {
      s.blankStockMended = true;
      for (const [sid, list] of s.listings) {for (const l of list) {
        if (l.stockQty !== 0 || l.stockSet || String(l.createdAt) >= "2026-12-25") continue;
        const ordered = (s.orders.get(sid) || []).some(o => o.listingId === l.id);
        if (!ordered && (isDigital(l) || l.kind === 'service' || l.kind === 'subscription')) l.stockQty = null;
      }}
    }
    if (!s.coupons) s.coupons = new Map();        // sellerId -> Array<Coupon>
    if (!s.carts) s.carts = new Map();            // buyerId -> Map<sellerId, Array<CartLine>>
    if (!s.checkouts) s.checkouts = new Map();    // buyerId -> Array<Checkout>
    return s;
  }
  function ensureSeq2(s, userId) {
    const seq = ensureSeqS(s, userId);
    for (const k of ['rev','thr','var','ship','cpn','chk']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }

  // ── Buyer-facing storefront ───────────────────────────────────

  registerLensAction("marketplace", "storefront-browse", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const q = String(params.search || "").toLowerCase().trim();
    const kind = String(params.kind || "").trim();
    const sellerId = String(params.sellerId || "").trim();
    const sort = ['newest','price_asc','price_desc','popular'].includes(params.sort) ? params.sort : 'newest';
    const minPrice = params.minPrice != null && Number.isFinite(Number(params.minPrice)) ? Number(params.minPrice) : null;
    const maxPrice = params.maxPrice != null && Number.isFinite(Number(params.maxPrice)) ? Number(params.maxPrice) : null;
    // Aggregate every seller's published listings into a public catalog.
    const out = [], kindCounts = {}, held = heldListings(globalThis._concordSTATE);
    for (const [sid, listings] of s.listings) {
      if (sellerId && sid !== sellerId) continue;
      if (!shopOpen(s, sid)) continue; // a hidden shop's shelves are hidden too
      const shop = s.shops.get(sid);
      const revList = arrayB(s.reviews, sid);
      for (const l of listings) {
        if (!onShelf(l, held)) continue;
        if (q) { // every word somewhere in the listing or its shop's name
          const words = `${l.title} ${l.description} ${(l.tags || []).join(' ')} ${shop?.name || ''}`.toLowerCase();
          if (!q.split(/\s+/).every(w => words.includes(w))) continue;
        }
        if (minPrice !== null && l.priceUsd < minPrice) continue;
        if (maxPrice !== null && l.priceUsd > maxPrice) continue;
        if (params.freeOnly && l.priceUsd !== 0) continue;
        if (params.inStock && l.stockQty !== null && l.stockQty <= 0) continue;
        kindCounts[l.kind] = (kindCounts[l.kind] || 0) + 1;
        if (kind && l.kind !== kind) continue;
        const lReviews = revList.filter(r => r.targetType === 'listing' && r.targetId === l.id);
        const avgRating = lReviews.length ? Math.round((lReviews.reduce((sum, r) => sum + r.rating, 0) / lReviews.length) * 10) / 10 : null;
        const orderCount = arrayB(s.orders, sid).filter(o => o.listingId === l.id && o.status !== 'refunded' && o.status !== 'pending').length;
        out.push({
          listingId: l.id, sellerId: sid, shopName: shop?.name || sid,
          number: l.number, title: l.title, kind: l.kind,
          priceUsd: l.priceUsd, currency: l.currency,
          description: l.description, tags: l.tags || [], images: l.images || [],
          stockQty: l.stockQty, shippingCostUsd: l.shippingCostUsd,
          avgRating, reviewCount: lReviews.length, salesCount: orderCount,
          variations: (s.variations.get(sid)?.get(l.id) || []).map(v => ({ id: v.id, optionName: v.optionName, optionValue: v.optionValue, stockQty: v.stockQty })),
          files: (l.files || []).map(f => ({ name: f.name, type: f.type, sizeBytes: f.sizeBytes })),
          publishedAt: l.publishedAt,
        });
      }
    }
    out.sort((a, b) => {
      if (sort === 'price_asc') return a.priceUsd - b.priceUsd;
      if (sort === 'price_desc') return b.priceUsd - a.priceUsd;
      if (sort === 'popular') return b.salesCount - a.salesCount;
      return (b.publishedAt || '').localeCompare(a.publishedAt || '');
    });
    const kinds = Object.keys(kindCounts).sort();
    const offset = Math.max(0, Math.floor(Number(params.offset) || 0));
    const limit = Math.max(1, Math.min(500, Math.floor(Number(params.limit) || 500)));
    return { ok: true, result: { listings: out.slice(offset, offset + limit), total: out.length, categories: kinds, kindCounts } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "storefront-shop", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const sellerId = String(params.sellerId || "").trim();
    if (!sellerId) return { ok: false, error: "sellerId required" };
    const shop = s.shops.get(sellerId);
    if (!shop || (shop.active === false && sellerId !== aidS(ctx))) return { ok: false, error: "shop not found" };
    const held = heldListings(globalThis._concordSTATE);
    const listings = arrayB(s.listings, sellerId).filter(l => onShelf(l, held));
    const revList = arrayB(s.reviews, sellerId);
    const shopReviews = revList.filter(r => r.targetType === 'shop');
    const avgShopRating = shopReviews.length ? Math.round((shopReviews.reduce((sum, r) => sum + r.rating, 0) / shopReviews.length) * 10) / 10 : null;
    return {
      ok: true,
      result: {
        shop: { id: shop.id, name: shop.name, slug: shop.slug, tagline: shop.tagline, bio: shop.bio, bannerUrl: shop.bannerUrl, avatarUrl: shop.avatarUrl, socials: shop.socials, policies: shop.policies, currency: shop.currency, country: shop.country },
        listingCount: listings.length,
        avgShopRating, shopReviewCount: shopReviews.length,
        dispatch: arrayB(s.shippingProfiles, sellerId).map(p => ({ id: p.id, name: p.name, originCountry: p.originCountry, processingDaysMin: p.processingDaysMin, processingDaysMax: p.processingDaysMax, regions: p.zones.map(z => z.region) })),
        listings: listings.map(l => ({ listingId: l.id, number: l.number, title: l.title, kind: l.kind, priceUsd: l.priceUsd, images: l.images || [], stockQty: l.stockQty, shippingProfileId: l.shippingProfileId || "" })),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Reviews & ratings ─────────────────────────────────────────

  registerLensAction("marketplace", "reviews-list", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const sellerId = String(params.sellerId || aidS(ctx));
    let list = arrayB(s.reviews, sellerId).slice();
    if (params.targetType === 'listing' || params.targetType === 'shop') list = list.filter(r => r.targetType === params.targetType);
    if (params.targetId) list = list.filter(r => r.targetId === String(params.targetId));
    list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const rated = list.filter(r => r.rating > 0);
    const avg = rated.length ? Math.round((rated.reduce((sum, r) => sum + r.rating, 0) / rated.length) * 10) / 10 : null;
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    rated.forEach(r => { const k = Math.round(r.rating); if (dist[k] !== undefined) dist[k]++; });
    return { ok: true, result: { reviews: list, count: list.length, avgRating: avg, distribution: dist } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "reviews-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const targetType = ['listing','shop'].includes(params.targetType) ? params.targetType : null;
    if (!targetType) return { ok: false, error: "targetType must be listing or shop" };
    const sellerId = String(params.sellerId || "").trim();
    if (!sellerId) return { ok: false, error: "sellerId required" };
    // Market Hall honesty: nobody reviews their own shop or listing.
    if (sellerId === userId) return { ok: false, error: "you cannot review your own shop" };
    const rating = Number(params.rating);
    if (!(rating >= 1 && rating <= 5)) return { ok: false, error: "rating must be 1-5" };
    const targetId = String(params.targetId || (targetType === 'shop' ? sellerId : ""));
    if (targetType === 'listing') {
      if (!arrayB(s.listings, sellerId).some(l => l.id === targetId)) return { ok: false, error: "listing not found" };
    }
    // Only someone who received something from this shop can rate it.
    if (!hasReceivedFrom(s, sellerId, userId, targetType === 'listing' ? targetId : "")) {
      return { ok: false, error: "you can review this once you have received it from the shop" };
    }
    const refused = wordsRefused(params.title, params.body);
    if (refused) return refused;
    const list = arrayB(s.reviews, sellerId);
    if (list.some(r => r.reviewerId === userId && r.targetType === targetType && r.targetId === targetId)) {
      return { ok: false, error: "already reviewed" };
    }
    const seq = ensureSeq2(s, userId);
    const review = {
      id: uidS("rev"),
      number: `R-${String(seq.rev).padStart(5, '0')}`,
      sellerId, targetType, targetId,
      reviewerId: userId,
      reviewerName: nameOf(ctx) || "A shopper",
      rating: Math.round(rating),
      title: String(params.title || "").slice(0, 120),
      body: String(params.body || "").slice(0, 2000),
      orderId: String(params.orderId || ""),
      sellerReply: "",
      createdAt: isoS(),
    };
    seq.rev++;
    list.push(review);
    saveStore();
    tell(globalThis._concordSTATE, sellerId, userId, `${review.reviewerName} left your shop a ${review.rating}-star review. Marketplace, Reviews.`);
    return { ok: true, result: { review } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "reviews-reply", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const sellerId = aidS(ctx);
    const r = arrayB(s.reviews, sellerId).find(x => x.id === String(params.id || ""));
    if (!r) return { ok: false, error: "review not found" };
    const refused = wordsRefused(params.reply);
    if (refused) return refused;
    r.sellerReply = String(params.reply || "").trim().slice(0, 1000);
    r.repliedAt = isoS();
    saveStore();
    return { ok: true, result: { review: r } };
  });

  // ── Messaging — buyer↔seller threads ──────────────────────────

  // A thread lives with the seller. With a buyerId it is a real conversation
  // both people see. Without one it is the seller's own note of a chat that
  // happened elsewhere, and only then may the seller write down the buyer's words.
  function threadFor(s, userId, id) {
    const mine = (s.threads.get(userId) || []).find(t => t.id === id);
    if (mine) return { thread: mine, role: 'seller' };
    for (const list of s.threads.values()) {
      const t = list.find(x => x.id === id && x.buyerId === userId);
      if (t) return { thread: t, role: 'buyer' };
    }
    return { thread: null, role: null };
  }
  function threadCard(s, t, role) {
    const other = role === 'seller' ? 'buyer' : 'seller';
    const last = t.messages[t.messages.length - 1];
    return {
      ...t, messages: undefined, messageCount: t.messages.length, role, live: Boolean(t.buyerId),
      withName: role === 'seller' ? t.buyerName : (s.shops.get(t.sellerId)?.name || "The shop"),
      lastText: last ? last.text.slice(0, 120) : "",
      unread: t.messages.some(m => m.from === other && !m.read),
    };
  }

  registerLensAction("marketplace", "messages-threads", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const rows = (s.threads.get(userId) || []).map(t => threadCard(s, t, 'seller'));
    for (const list of s.threads.values()) for (const t of list) if (t.buyerId === userId) rows.push(threadCard(s, t, 'buyer'));
    rows.sort((a, b) => (b.lastMessageAt || '').localeCompare(a.lastMessageAt || ''));
    return { ok: true, result: { threads: rows } };
  });

  registerLensAction("marketplace", "messages-thread-open", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const list = arrayB(s.threads, userId);
    const found = params.id ? threadFor(s, userId, String(params.id)) : { thread: null, role: 'seller' };
    let { thread, role } = found;
    if (!thread && params.orderId) { thread = list.find(t => t.orderId === String(params.orderId)); role = 'seller'; }
    if (!thread) {
      if (params.id) return { ok: false, error: "thread not found" };
      // Open a fresh thread, optionally bound to an order.
      const orderId = String(params.orderId || "");
      const order = orderId ? arrayB(s.orders, userId).find(o => o.id === orderId) : null;
      if (orderId && !order) return { ok: false, error: "order not found" };
      // One conversation with each person, whatever they order.
      const known = order?.buyerId ? list.find(t => t.buyerId === order.buyerId) : null;
      if (known) return { ok: true, result: { thread: known, role: 'seller' } };
      const seq = ensureSeq2(s, userId);
      thread = {
        id: uidS("thr"),
        number: `MSG-${String(seq.thr).padStart(4, '0')}`,
        sellerId: userId,
        orderId,
        buyerId: order?.buyerId || "",
        subject: String(params.subject || (order ? `Order ${order.number}` : "New conversation")).slice(0, 140),
        buyerName: String(params.buyerName || order?.buyerName || "Buyer").slice(0, 80),
        messages: [],
        createdAt: isoS(),
        lastMessageAt: isoS(),
      };
      seq.thr++;
      list.push(thread);
      role = 'seller';
      saveStore();
    } else {
      const other = role === 'seller' ? 'buyer' : 'seller';
      thread.messages.forEach(m => { if (m.from === other) m.read = true; });
      saveStore();
    }
    return { ok: true, result: { thread, role } };
  });

  function addMessage(ctx, s, thread, role, text) {
    const words = String(text || "").trim();
    if (!words) return { ok: false, error: "text required" };
    const refused = thread.buyerId ? wordsRefused(words) : null;
    if (refused) return refused;
    let unanswered = 0;
    for (let i = thread.messages.length - 1; i >= 0 && thread.messages[i].from === role; i--) unanswered++;
    if (thread.buyerId && unanswered >= 10) return { ok: false, error: "wait for a reply before sending more" };
    const msg = { id: uidS("m"), from: role, text: words.slice(0, 4000), at: isoS(), read: role === 'seller' && !thread.buyerId };
    thread.messages.push(msg);
    thread.lastMessageAt = msg.at;
    saveStore();
    if (thread.buyerId && unanswered === 0) {
      const to = role === 'seller' ? thread.buyerId : thread.sellerId;
      const who = role === 'seller' ? (s.shops.get(thread.sellerId)?.name || "A shop") : thread.buyerName;
      tell(globalThis._concordSTATE, to, aidS(ctx), `${who} sent you a message about ${thread.subject}. Marketplace, Messages.`);
    }
    return { ok: true, result: { thread, role } };
  }

  registerLensAction("marketplace", "messages-send", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const { thread, role } = threadFor(s, aidS(ctx), String(params.id || ""));
    if (!thread) return { ok: false, error: "thread not found" };
    if (params.from === 'buyer' && role === 'seller' && thread.buyerId) return { ok: false, error: "you cannot write the other person's side of a conversation" };
    return addMessage(ctx, s, thread, role === 'seller' && params.from === 'buyer' ? 'buyer' : role, params.text);
  });

  // A shopper writes to a shop. Both people see the thread; the shop is told.
  registerLensAction("marketplace", "messages-ask", (ctx, _a, params = {}) => {
    const no = refuseAnonWrite(ctx); if (no) return no;
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const sellerId = String(params.sellerId || "");
    if (sellerId === userId) return { ok: false, error: "that is your own shop" };
    if (!s.shops.has(sellerId) || (!shopOpen(s, sellerId) && !hasReceivedFrom(s, sellerId, userId))) return { ok: false, error: "shop not found" };
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "text required" };
    const about = params.listingId ? findPublished(s, params.listingId, sellerId)?.listing : null;
    let thread = arrayB(s.threads, sellerId).find(t => t.buyerId === userId);
    if (!thread) {
      const refused = wordsRefused(text);
      if (refused) return refused;
      const seq = ensureSeq2(s, sellerId);
      thread = {
        id: uidS("thr"), number: `MSG-${String(seq.thr++).padStart(4, '0')}`, sellerId, buyerId: userId, orderId: "",
        listingId: about?.id || "", subject: String(about?.title || "Your shop").slice(0, 140), buyerName: nameOf(ctx) || "A shopper",
        messages: [], createdAt: isoS(), lastMessageAt: isoS(),
      };
      s.threads.get(sellerId).push(thread);
    } else if (about) { thread.listingId = about.id; thread.subject = about.title.slice(0, 140); }
    return addMessage(ctx, s, thread, 'buyer', text);
  });

  // ── Listing variations — size/color/material ──────────────────

  registerLensAction("marketplace", "variations-list", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const listingId = String(params.listingId || "");
    const map = mapBS(s.variations, userId);
    return { ok: true, result: { listingId, variations: (map.get(listingId) || []).slice() } };
  });

  registerLensAction("marketplace", "variations-set", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const listingId = String(params.listingId || "");
    if (!arrayB(s.listings, userId).some(l => l.id === listingId)) return { ok: false, error: "listing not found" };
    if (!Array.isArray(params.variations)) return { ok: false, error: "variations array required" };
    const seq = ensureSeq2(s, userId);
    const cleaned = params.variations.slice(0, 60).map(v => {
      const priceUsd = Number(v.priceUsd);
      return {
        id: String(v.id || uidS("var")),
        sku: String(v.sku || `V-${String(seq.var++).padStart(4, '0')}`),
        optionName: String(v.optionName || "Option").slice(0, 40),
        optionValue: String(v.optionValue || "").slice(0, 40),
        priceUsd: Number.isFinite(priceUsd) && priceUsd >= 0 ? priceUsd : 0,
        stockQty: countOrNull(v.stockQty),
      };
    }).filter(v => v.optionValue);
    mapBS(s.variations, userId).set(listingId, cleaned);
    saveStore();
    return { ok: true, result: { listingId, variations: cleaned } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Shipping profiles ─────────────────────────────────────────

  registerLensAction("marketplace", "shipping-profiles-list", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    return { ok: true, result: { profiles: arrayB(s.shippingProfiles, aidS(ctx)).slice() } };
  });

  registerLensAction("marketplace", "shipping-profiles-save", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const list = arrayB(s.shippingProfiles, userId);
    const zones = (Array.isArray(params.zones) ? params.zones : []).slice(0, 30).map(z => ({
      region: String(z.region || "Domestic").slice(0, 60),
      rateUsd: Math.max(0, Number(z.rateUsd) || 0),
      additionalItemUsd: Math.max(0, Number(z.additionalItemUsd) || 0),
    }));
    if (params.id) {
      const p = list.find(x => x.id === String(params.id));
      if (!p) return { ok: false, error: "profile not found" };
      p.name = name;
      if (Number.isFinite(Number(params.processingDaysMin))) p.processingDaysMin = Math.max(0, Number(params.processingDaysMin));
      if (Number.isFinite(Number(params.processingDaysMax))) p.processingDaysMax = Math.max(p.processingDaysMin, Number(params.processingDaysMax));
      if (params.zones) p.zones = zones;
      if (typeof params.originCountry === 'string') p.originCountry = params.originCountry;
      saveStore();
      return { ok: true, result: { profile: p } };
    }
    const seq = ensureSeq2(s, userId);
    const minD = Math.max(0, Number(params.processingDaysMin) || 1);
    const profile = {
      id: uidS("ship"),
      number: `SP-${String(seq.ship).padStart(3, '0')}`,
      name,
      originCountry: String(params.originCountry || ""),
      processingDaysMin: minD,
      processingDaysMax: Math.max(minD, Number(params.processingDaysMax) || minD + 2),
      zones,
      createdAt: isoS(),
    };
    seq.ship++;
    list.push(profile);
    saveStore();
    return { ok: true, result: { profile } };
  });

  registerLensAction("marketplace", "shipping-profiles-delete", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const list = arrayB(s.shippingProfiles, aidS(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "profile not found" };
    list.splice(i, 1);
    saveStore();
    return { ok: true, result: { deleted: true } };
  });

  // ── Coupons — tiered / BOGO / time-boxed sales events ─────────

  const COUPON_KINDS = ['percent', 'fixed', 'free_shipping', 'bogo', 'tiered'];

  registerLensAction("marketplace", "coupons-list", (ctx, _a, _p = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const now = Date.now();
    const list = arrayB(s.coupons, aidS(ctx)).map(c => ({
      ...c,
      live: c.active &&
        (!c.startsAt || new Date(c.startsAt).getTime() <= now) &&
        (!c.endsAt || new Date(c.endsAt).getTime() >= now),
    }));
    return { ok: true, result: { coupons: list } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "coupons-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const code = String(params.code || "").trim().toUpperCase();
    if (!code) return { ok: false, error: "code required" };
    const kind = COUPON_KINDS.includes(params.kind) ? params.kind : 'percent';
    const list = arrayB(s.coupons, userId);
    if (list.some(c => c.code === code)) return { ok: false, error: "code already exists" };
    let tiers = [];
    if (kind === 'tiered') {
      tiers = (Array.isArray(params.tiers) ? params.tiers : []).slice(0, 8).map(t => ({
        minSpendUsd: Math.max(0, Number(t.minSpendUsd) || 0),
        percentOff: Math.max(0, Math.min(100, Number(t.percentOff) || 0)),
      })).sort((a, b) => a.minSpendUsd - b.minSpendUsd);
      if (tiers.length === 0) return { ok: false, error: "tiered coupon needs tiers" };
    }
    const amount = Number(params.amount);
    if (kind === 'percent' && !(amount > 0 && amount <= 100)) return { ok: false, error: "percent amount must be 1-100" };
    if (kind === 'fixed' && !(amount > 0)) return { ok: false, error: "fixed amount must be positive" };
    const seq = ensureSeq2(s, userId);
    const coupon = {
      id: uidS("cpn"),
      number: `C-${String(seq.cpn).padStart(4, '0')}`,
      code, kind,
      amount: kind === 'percent' || kind === 'fixed' ? amount : 0,
      tiers,
      buyQty: kind === 'bogo' ? Math.max(1, Number(params.buyQty) || 1) : 0,
      getQty: kind === 'bogo' ? Math.max(1, Number(params.getQty) || 1) : 0,
      minOrderUsd: Math.max(0, Number(params.minOrderUsd) || 0),
      maxRedemptions: Number.isFinite(Number(params.maxRedemptions)) ? Math.max(0, Number(params.maxRedemptions)) : 0,
      startsAt: String(params.startsAt || ""),
      endsAt: String(params.endsAt || ""),
      active: true,
      redemptions: 0,
      createdAt: isoS(),
    };
    seq.cpn++;
    list.push(coupon);
    saveStore();
    return { ok: true, result: { coupon } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "coupons-toggle", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const c = arrayB(s.coupons, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!c) return { ok: false, error: "coupon not found" };
    c.active = !c.active;
    saveStore();
    return { ok: true, result: { coupon: c } };
  });

  registerLensAction("marketplace", "coupons-delete", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const list = arrayB(s.coupons, aidS(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "coupon not found" };
    list.splice(i, 1);
    saveStore();
    return { ok: true, result: { deleted: true } };
  });

  // Apply a coupon against a subtotal — pure calculation, no mutation.
  registerLensAction("marketplace", "coupons-apply", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const sellerId = String(params.sellerId || aidS(ctx));
    const code = String(params.code || "").trim().toUpperCase();
    const subtotal = Math.max(0, Number(params.subtotalUsd) || 0);
    const qty = Math.max(1, Number(params.qty) || 1);
    const unitPrice = Number(params.unitPriceUsd) || (qty > 0 ? subtotal / qty : 0);
    const c = arrayB(s.coupons, sellerId).find(x => x.code === code);
    if (!c) return { ok: false, error: "coupon not found" };
    const now = Date.now();
    if (!c.active) return { ok: false, error: "coupon inactive" };
    if (c.startsAt && new Date(c.startsAt).getTime() > now) return { ok: false, error: "coupon not started" };
    if (c.endsAt && new Date(c.endsAt).getTime() < now) return { ok: false, error: "coupon expired" };
    if (c.maxRedemptions > 0 && c.redemptions >= c.maxRedemptions) return { ok: false, error: "coupon fully redeemed" };
    if (subtotal < c.minOrderUsd) return { ok: false, error: `minimum order $${c.minOrderUsd}` };
    let discount = 0;
    if (c.kind === 'percent') discount = subtotal * (c.amount / 100);
    else if (c.kind === 'fixed') discount = Math.min(subtotal, c.amount);
    else if (c.kind === 'free_shipping') discount = Math.max(0, Number(params.shippingUsd) || 0);
    else if (c.kind === 'bogo') {
      const sets = Math.floor(qty / (c.buyQty + c.getQty));
      discount = Math.min(subtotal, sets * c.getQty * unitPrice);
    } else if (c.kind === 'tiered') {
      let pct = 0;
      for (const t of c.tiers) if (subtotal >= t.minSpendUsd) pct = t.percentOff;
      discount = subtotal * (pct / 100);
    }
    discount = Math.round(Math.min(subtotal, discount) * 100) / 100;
    return {
      ok: true,
      result: {
        code: c.code, kind: c.kind,
        discountUsd: discount,
        subtotalUsd: Math.round(subtotal * 100) / 100,
        totalAfterDiscountUsd: Math.round((subtotal - discount) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Inventory alerts ──────────────────────────────────────────

  registerLensAction("marketplace", "inventory-alerts", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const userId = aidS(ctx);
    const threshold = Number.isFinite(Number(params.lowStockThreshold)) ? Math.max(0, Number(params.lowStockThreshold)) : 5;
    const variationMap = mapBS(s.variations, userId);
    const out = [];
    for (const l of arrayB(s.listings, userId)) {
      if (l.status === 'archived') continue;
      if (l.stockQty !== null) {
        if (l.stockQty <= 0) out.push({ listingId: l.id, title: l.title, level: 'out_of_stock', stockQty: 0, scope: 'listing' });
        else if (l.stockQty <= threshold) out.push({ listingId: l.id, title: l.title, level: 'low_stock', stockQty: l.stockQty, scope: 'listing' });
      }
      for (const v of (variationMap.get(l.id) || [])) {
        if (v.stockQty === null) continue;
        if (v.stockQty <= 0) out.push({ listingId: l.id, title: `${l.title} — ${v.optionValue}`, level: 'out_of_stock', stockQty: 0, scope: 'variation', sku: v.sku });
        else if (v.stockQty <= threshold) out.push({ listingId: l.id, title: `${l.title} — ${v.optionValue}`, level: 'low_stock', stockQty: v.stockQty, scope: 'variation', sku: v.sku });
      }
    }
    const outOfStock = out.filter(a => a.level === 'out_of_stock').length;
    const lowStock = out.filter(a => a.level === 'low_stock').length;
    return { ok: true, result: { threshold, alerts: out, outOfStock, lowStock, total: out.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Cart & checkout (buyer side) ──────────────────────────────

  registerLensAction("marketplace", "cart-get", (ctx, _a, _p = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const buyerId = aidS(ctx);
    const byShop = mapBS(s.carts, buyerId);
    const shops = [];
    let itemTotal = 0;
    for (const [sellerId, lines] of byShop) {
      const shop = s.shops.get(sellerId);
      const subtotal = lines.reduce((sum, ln) => sum + ln.unitPriceUsd * ln.qty, 0);
      const shipping = lines.reduce((sum, ln) => sum + ln.shippingCostUsd * ln.qty, 0);
      itemTotal += subtotal + shipping;
      shops.push({ sellerId, shopName: shop?.name || sellerId, lines: lines.slice(), subtotalUsd: Math.round(subtotal * 100) / 100, shippingUsd: Math.round(shipping * 100) / 100 });
    }
    const count = shops.reduce((n, sh) => n + sh.lines.reduce((q, ln) => q + ln.qty, 0), 0);
    return { ok: true, result: { shops, itemCount: count, grandTotalUsd: Math.round(itemTotal * 100) / 100 } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "cart-add", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const buyerId = aidS(ctx);
    const sellerId = String(params.sellerId || "").trim();
    const listingId = String(params.listingId || "").trim();
    if (!sellerId || !listingId) return { ok: false, error: "sellerId + listingId required" };
    const listing = arrayB(s.listings, sellerId).find(l => l.id === listingId);
    if (!listing || listing.status !== 'published') return { ok: false, error: "listing not available" };
    const qty = Math.max(1, Number(params.qty) || 1);
    const variationId = String(params.variationId || "");
    let unitPrice = listing.priceUsd;
    let variationLabel = "";
    if (variationId) {
      const v = (mapBS(s.variations, sellerId).get(listingId) || []).find(x => x.id === variationId);
      if (!v) return { ok: false, error: "variation not found" };
      unitPrice = v.priceUsd;
      variationLabel = `${v.optionName}: ${v.optionValue}`;
    }
    const byShop = mapBS(s.carts, buyerId);
    const lines = byShop.has(sellerId) ? byShop.get(sellerId) : [];
    if (!byShop.has(sellerId)) byShop.set(sellerId, lines);
    const existing = lines.find(ln => ln.listingId === listingId && ln.variationId === variationId);
    if (existing) existing.qty += qty;
    else {lines.push({
      id: uidS("ln"), listingId, listingTitle: listing.title, listingKind: listing.kind,
      variationId, variationLabel,
      qty, unitPriceUsd: unitPrice, shippingCostUsd: listing.shippingCostUsd || 0,
      image: (listing.images || [])[0] || "",
    });}
    saveStore();
    return { ok: true, result: { added: true } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "cart-update", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const byShop = mapBS(s.carts, aidS(ctx));
    const lineId = String(params.lineId || "");
    for (const [sellerId, lines] of byShop) {
      const i = lines.findIndex(ln => ln.id === lineId);
      if (i >= 0) {
        const qty = Number(params.qty);
        if (qty <= 0 || params.remove) lines.splice(i, 1);
        else lines[i].qty = Math.max(1, Math.round(qty));
        if (lines.length === 0) byShop.delete(sellerId);
        saveStore();
        return { ok: true, result: { updated: true } };
      }
    }
    return { ok: false, error: "cart line not found" };
  });

  registerLensAction("marketplace", "checkout-create", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const buyerId = aidS(ctx);
    const byShop = mapBS(s.carts, buyerId);
    if (byShop.size === 0) return { ok: false, error: "cart is empty" };
    const buyerName = String(params.buyerName || ctx?.actor?.displayName || buyerId).split('@')[0];
    const buyerEmail = String(params.buyerEmail || "");
    const buyerAddress = String(params.buyerAddress || "");
    const couponBySeller = (params.coupons && typeof params.coupons === 'object') ? params.coupons : {};
    const placedOrders = [];
    let grandTotal = 0;
    for (const [sellerId, lines] of byShop) {
      const seq = ensureSeq2(s, sellerId);
      for (const ln of lines) {
        const listing = arrayB(s.listings, sellerId).find(l => l.id === ln.listingId);
        if (!listing || listing.status !== 'published') continue;
        const subtotal = ln.unitPriceUsd * ln.qty;
        const shipping = ln.shippingCostUsd * ln.qty;
        let discount = 0;
        const code = String(couponBySeller[sellerId] || "").trim().toUpperCase();
        if (code) {
          const c = arrayB(s.coupons, sellerId).find(x => x.code === code && x.active);
          if (c) {
            const now = Date.now();
            const live = (!c.startsAt || new Date(c.startsAt).getTime() <= now) && (!c.endsAt || new Date(c.endsAt).getTime() >= now);
            const redeemable = c.maxRedemptions === 0 || c.redemptions < c.maxRedemptions;
            if (live && redeemable && subtotal >= c.minOrderUsd) {
              if (c.kind === 'percent') discount = subtotal * (c.amount / 100);
              else if (c.kind === 'fixed') discount = Math.min(subtotal, c.amount);
              else if (c.kind === 'free_shipping') discount = shipping;
              else if (c.kind === 'bogo') discount = Math.min(subtotal, Math.floor(ln.qty / (c.buyQty + c.getQty)) * c.getQty * ln.unitPriceUsd);
              else if (c.kind === 'tiered') { let pct = 0; for (const t of c.tiers) if (subtotal >= t.minSpendUsd) pct = t.percentOff; discount = subtotal * (pct / 100); }
              discount = Math.min(subtotal, Math.round(discount * 100) / 100);
              c.redemptions++;
            }
          }
        }
        const total = Math.max(0, subtotal + shipping - discount);
        const order = {
          id: uidS("ord"),
          number: `O-${String(seq.ord).padStart(5, '0')}`,
          sellerId,
          listingId: ln.listingId, listingTitle: ln.listingTitle, listingKind: ln.listingKind,
          variationId: ln.variationId, variationLabel: ln.variationLabel,
          qty: ln.qty,
          unitPriceUsd: ln.unitPriceUsd,
          subtotalUsd: Math.round(subtotal * 100) / 100,
          shippingUsd: Math.round(shipping * 100) / 100,
          discountUsd: Math.round(discount * 100) / 100,
          totalUsd: Math.round(total * 100) / 100,
          buyerId, buyerName, buyerEmail, buyerAddress,
          // No payment is taken at checkout. The buyer pays with orders-pay.
          // A seller record-offline confirmation does not move Concord Coin.
          status: 'pending',
          paymentStatus: 'awaiting_payment',
          placedAt: isoS(),
          shippedAt: null, deliveredAt: null, trackingNumber: '',
          notes: String(params.notes || ""),
        };
        seq.ord++;
        arrayB(s.orders, sellerId).push(order);
        // Decrement variation or listing stock.
        if (ln.variationId) {
          const v = (mapBS(s.variations, sellerId).get(ln.listingId) || []).find(x => x.id === ln.variationId);
          if (v && v.stockQty !== null) v.stockQty = Math.max(0, v.stockQty - ln.qty);
        } else if (listing.stockQty !== null) {
          listing.stockQty = Math.max(0, listing.stockQty - ln.qty);
        }
        placedOrders.push({ orderId: order.id, number: order.number, sellerId, totalUsd: order.totalUsd });
        grandTotal += order.totalUsd;
      }
    }
    if (placedOrders.length === 0) return { ok: false, error: "no purchasable items in cart" };
    const seqB = ensureSeq2(s, buyerId);
    const checkout = {
      id: uidS("chk"),
      number: `CO-${String(seqB.chk).padStart(5, '0')}`,
      buyerId,
      orders: placedOrders,
      grandTotalUsd: Math.round(grandTotal * 100) / 100,
      placedAt: isoS(),
    };
    seqB.chk++;
    arrayB(s.checkouts, buyerId).push(checkout);
    byShop.clear();
    saveStore();
    return { ok: true, result: { checkout } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("marketplace", "checkout-history", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const list = arrayB(s.checkouts, aidS(ctx)).slice().sort((a, b) => (b.placedAt || '').localeCompare(a.placedAt || ''));
    return { ok: true, result: { checkouts: list } };
  });

  function findOrderById(s, id) {
    for (const list of s.orders.values()) {
      const found = list.find(x => x.id === id);
      if (found) return found;
    }
    return null;
  }

  function ledgerDb(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || null;
  }

  function batchFromLedger(db, refId) {
    try {
      const row = db.prepare(
        "SELECT metadata_json FROM economy_ledger WHERE ref_id = ? AND from_user_id IS NOT NULL ORDER BY created_at ASC LIMIT 1"
      ).get(refId);
      if (!row?.metadata_json) return "";
      const meta = JSON.parse(row.metadata_json);
      return String(meta.batchId || "");
    } catch {
      return "";
    }
  }

  function moneyCc(n) {
    return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
  }

  // The shop sticker is a number. Paying it moves that many Concord Coin.
  // The sentence names the coin and the ledger batch. It does not say a card was charged.
  function paidSentence(order) {
    const batchId = String(order?.batchId || "").trim();
    const amount = Number(order?.paidCc);
    if (!order?.id || !batchId || !(amount > 0)) return null;
    return `Paid ${moneyCc(amount)} CC. Ledger ${batchId}. Shop sticker $${moneyCc(order.totalUsd)}. No card was charged.`;
  }

  registerLensAction("marketplace", "orders-for-buyer", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const buyerId = aidS(ctx);
    const orders = [];
    for (const list of s.orders.values()) {
      for (const order of list) {
        if (order.buyerId !== buyerId) continue;
        const { feeCc: _f, sellerNetCc: _n, ...seen } = order; // the seller's own figures stay with the seller
        orders.push({
          ...seen, shopName: s.shops.get(order.sellerId)?.name || "The shop",
          files: order.status === 'delivered' ? (order.files || []).map(f => ({ ...f, url: FILE_PREFIX + f.dtuId })) : [],
          reviewed: (s.reviews.get(order.sellerId) || []).some(r => r.reviewerId === buyerId && r.targetType === 'listing' && r.targetId === order.listingId),
        });
      }
    }
    orders.sort((a, b) => (b.placedAt || "").localeCompare(a.placedAt || ""));
    return { ok: true, result: { orders } };
  });

  // Buyer pays an awaiting-payment checkout with Concord Coin.
  // A missing ledger, a short balance, or a second click does not invent a payment.
  registerLensAction("marketplace", "orders-pay", (ctx, _a, params = {}) => {
    try {
      const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
      extendStore(s);
      const buyerId = aidS(ctx);
      const order = findOrderById(s, String(params.id || ""));
      if (!order) return { ok: false, error: "order not found" };
      if (order.buyerId !== buyerId) return { ok: false, error: "only the buyer can pay this order" };
      if (order.sellerId === buyerId) return { ok: false, error: "you cannot pay your own shop" };
      if (order.batchId && order.paymentStatus === "settled") {
        return { ok: true, result: { order, idempotent: true, paidSentence: paidSentence(order) } };
      }
      if (order.status !== "pending" || order.paymentStatus !== "awaiting_payment") {
        return { ok: false, error: `order is ${order.status}, not awaiting payment` };
      }
      const amount = Math.round(Number(order.totalUsd) * 100) / 100;
      const db = ledgerDb(ctx);
      if (!db) return { ok: false, error: "ledger_unavailable" };
      const refId = `marketplace-order:${order.id}`;
      const result = executeMarketplacePurchase(db, {
        buyerId,
        sellerId: order.sellerId,
        amount,
        listingId: order.listingId,
        refId,
        metadata: { kind: "marketplace_order", orderId: order.id, orderNumber: order.number },
        requestId: ctx?.requestId,
        ip: ctx?.ip,
      });
      if (!result?.ok) {
        return {
          ok: false,
          error: result?.error || "not_paid",
          balance: result?.balance,
          required: result?.required,
        };
      }
      const priced = calculateFee("MARKETPLACE_PURCHASE", amount);
      const batchId = String(result.batchId || batchFromLedger(db, refId) || "");
      if (!batchId) return { ok: false, error: "ledger returned no batch" };
      order.status = "paid";
      order.paymentStatus = "settled";
      order.paidAt = order.paidAt || isoS();
      order.paidCc = amount;
      order.feeCc = result.fee ?? priced.fee;
      order.sellerNetCc = result.net ?? priced.net;
      order.batchId = batchId;
      order.ledgerRef = refId;
      saveStore();
      return {
        ok: true,
        result: {
          order,
          idempotent: Boolean(result.idempotent),
          transfer: {
            batchId,
            amount,
            fee: order.feeCc,
            net: order.sellerNetCc,
          },
          paidSentence: paidSentence(order),
        },
      };
    } catch (e) {
      return { ok: false, error: "handler_error", message: String(e?.message || e) };
    }
  });

  // ── Free listings, saved shelves, and links to the rest of Concord ──

  // Getting something free. No money exists in this path: a listing with any
  // price is refused. A download is delivered at once; anything else becomes
  // an order the shop has to send.
  registerLensAction("marketplace", "orders-request-free", (ctx, _a, params = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const buyerId = aidS(ctx);
    const found = findPublished(s, params.listingId, params.sellerId);
    if (!found) return { ok: false, error: "that listing is not on the shelf any more" };
    const { listing, sellerId } = found;
    if (sellerId === buyerId) return { ok: false, error: "this is your own listing" };
    if (listing.priceUsd !== 0) return { ok: false, error: "this listing has a price, and purchases are not open yet" };
    const digital = isDigital(listing);
    if (digital && !(listing.files || []).length) return { ok: false, error: "the shop has not attached the file yet. Send them a message" };
    const orders = arrayB(s.orders, sellerId);
    const open = orders.find(o => o.buyerId === buyerId && o.listingId === listing.id && (digital ? o.status !== 'refunded' : ['paid', 'shipped'].includes(o.status)));
    if (open) return { ok: false, error: digital ? "you already have this. It is in Orders" : "you already have one on the way" };
    const qty = digital ? 1 : Math.max(1, Math.min(10, Math.floor(Number(params.qty) || 1)));
    const options = s.variations.get(sellerId)?.get(listing.id) || [];
    const choice = options.length ? variationOf(s, sellerId, listing.id, String(params.variationId || "")) : null;
    if (options.length && !choice) return { ok: false, error: "choose an option first" };
    const holder = choice || listing;
    if (holder.stockQty !== null && qty > holder.stockQty) return { ok: false, error: holder.stockQty > 0 ? `only ${holder.stockQty} left` : "none left" };
    const posted = !digital && listing.kind !== 'service' && listing.kind !== 'subscription';
    const address = String(params.address || "").trim().slice(0, 500);
    if (posted && address.length < 8) return { ok: false, error: "add the address it should be sent to" };
    const refused = wordsRefused(params.note);
    if (refused) return refused;
    const seq = ensureSeqS(s, sellerId);
    const order = {
      id: uidS("ord"), number: `O-${String(seq.ord++).padStart(5, '0')}`, sellerId, buyerId,
      listingId: listing.id, listingTitle: listing.title, listingKind: listing.kind,
      variationId: choice?.id || "", variationLabel: choice ? `${choice.optionName}: ${choice.optionValue}` : "",
      qty, unitPriceUsd: 0, subtotalUsd: 0, shippingUsd: 0, totalUsd: 0,
      buyerName: String(params.name || "").trim().slice(0, 80) || nameOf(ctx) || "A shopper", buyerEmail: "", buyerAddress: posted ? address : "",
      status: digital ? 'delivered' : 'paid', paymentStatus: 'free',
      files: digital ? listing.files.map(f => ({ ...f })) : [],
      placedAt: isoS(), shippedAt: null, deliveredAt: digital ? isoS() : null, trackingNumber: '', notes: String(params.note || "").trim().slice(0, 500),
    };
    if (holder.stockQty !== null) holder.stockQty -= qty;
    orders.push(order);
    saveStore();
    tell(globalThis._concordSTATE, sellerId, buyerId, digital ? `${order.buyerName} picked up ${listing.title} from your shop.` : `${order.buyerName} would like ${qty} × ${listing.title}. Marketplace, Orders.`);
    return { ok: true, result: { order: { ...order, files: order.files.map(f => ({ ...f, url: FILE_PREFIX + f.dtuId })) } } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("marketplace", "orders-cancel", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const buyerId = aidS(ctx);
    const o = findOrderById(s, String(params.id || ""));
    if (!o || o.buyerId !== buyerId) return { ok: false, error: "order not found" };
    if (o.paymentStatus !== 'free' || o.status !== 'paid') return { ok: false, error: o.status === 'shipped' ? "it is already on its way. Message the shop" : "this order can no longer be cancelled here" };
    o.status = 'refunded'; o.cancelled = true; o.refundedAt = isoS(); o.refundReason = "Cancelled before it was sent";
    restock(s, o);
    saveStore();
    tell(globalThis._concordSTATE, o.sellerId, buyerId, `${o.buyerName} cancelled their order of ${o.listingTitle}.`);
    return { ok: true, result: { order: o } };
  });

  registerLensAction("marketplace", "orders-mark-received", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const o = findOrderById(s, String(params.id || ""));
    if (!o || o.buyerId !== aidS(ctx)) return { ok: false, error: "order not found" };
    if (o.status !== 'shipped') return { ok: false, error: "only an order that has been sent can be marked received" };
    o.status = 'delivered'; o.deliveredAt = isoS(); o.receivedByBuyer = true;
    saveStore();
    return { ok: true, result: { order: o } };
  });

  registerLensAction("marketplace", "saved-listings-list", (ctx, _a, _p = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { saved: (s.savedListings?.get(aidS(ctx)) || []).map(x => ({ ...x, onShelf: Boolean(findPublished(s, x.listingId, x.sellerId)) })) } };
  });
  registerLensAction("marketplace", "saved-listings-toggle", (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.savedListings) s.savedListings = new Map();
    const list = arrayB(s.savedListings, aidS(ctx));
    const listingId = String(params.listingId || "");
    const i = list.findIndex(x => x.listingId === listingId);
    if (i >= 0) list.splice(i, 1);
    else {
      const found = findPublished(s, listingId);
      if (!found) return { ok: false, error: "that listing is not on the shelf any more" };
      if (list.length >= 500) return { ok: false, error: "you have 500 saved. Remove one first" };
      list.unshift({ listingId, sellerId: found.sellerId, title: found.listing.title, savedAt: isoS() });
    }
    saveStore();
    return { ok: true, result: { listingId, saved: i < 0 } };
  });

  // The seller's own stored files anywhere in Concord, so something made in
  // another product can go on the shelf without being uploaded twice.
  registerLensAction("marketplace", "my-files-list", (ctx, _a, params = {}) => {
    const userId = aidS(ctx), out = [];
    for (const dtu of globalThis._concordSTATE?.dtus?.values?.() || []) {
      if (!dtu?.artifact?.diskPath || (dtu.ownerId || dtu.createdBy) !== userId) continue;
      if (params.photosOnly && !/^image\/(png|jpeg|webp)$/.test(dtu.artifact.type || "")) continue;
      out.push({ ...fileCard(dtu), title: dtu.title || "", madeIn: dtu.domain || dtu.meta?.lens || "", createdAt: dtu.createdAt || "" });
    }
    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { ok: true, result: { files: out.slice(0, 60), total: out.length } };
  });

  // Retail stock onto the shelf as drafts. Running it again skips what is here.
  registerLensAction("marketplace", "listings-import-retail", async (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const products = (await callLens(ctx, "retail.product-list", {}))?.result?.products;
    if (!Array.isArray(products)) return { ok: false, error: "Retail is not available right now" };
    const mine = arrayB(s.listings, aidS(ctx));
    const here = (sku) => mine.some(l => l.from?.lens === 'retail' && l.from.sku === sku);
    if (params.preview) return { ok: true, result: { products: products.map(p => ({ sku: p.sku, name: p.name, stock: p.stock, here: here(p.sku) })) } };
    const wanted = Array.isArray(params.skus) ? new Set(params.skus.map(String)) : null;
    if (!wanted?.size) return { ok: false, error: "choose at least one product" };
    const added = [], skipped = [];
    for (const p of products) {
      if (!wanted.has(p.sku)) continue;
      if (here(p.sku)) { skipped.push(p.sku); continue; }
      const r = globalThis.__concordLensActions.get("marketplace.listings-create")(ctx, { data: {} }, { title: p.name, kind: 'physical_good', priceUsd: Number(p.price) || 0, stockQty: p.stock, description: p.description || "", tags: p.category ? [p.category] : [] });
      if (r?.ok) { r.result.listing.from = { lens: 'retail', sku: p.sku }; added.push(r.result.listing); } else skipped.push(p.sku);
    }
    if (added.length) saveStore();
    return { ok: true, result: { added, skipped } };
  });

  // The day an order should be posted, in the seller's Calendar. Once only.
  registerLensAction("marketplace", "orders-add-to-calendar", async (ctx, _a, params = {}) => {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    extendStore(s);
    const o = arrayB(s.orders, aidS(ctx)).find(x => x.id === String(params.id || ""));
    if (!o) return { ok: false, error: "order not found" };
    if (o.status !== 'paid') return { ok: false, error: "only an order waiting to be sent needs a date" };
    if (o.calendarEventId) return { ok: true, result: { already: true, date: o.calendarDate } };
    const asked = /^\d{4}-\d{2}-\d{2}$/.test(String(params.date || "")) && !Number.isNaN(Date.parse(params.date)) ? params.date : null;
    const date = asked || postBy(s, o);
    if (!date) return { ok: false, error: "choose the day you will send it" };
    const r = await callLens(ctx, "calendar.events-create", { title: `Send ${o.qty} × ${o.listingTitle}`, description: `Marketplace order ${o.number} for ${o.buyerName}.`, start: `${date}T09:00:00.000Z`, end: `${date}T09:00:00.000Z`, allDay: true });
    if (!r?.ok) return { ok: false, error: r?.error || "Calendar is not available right now" };
    o.calendarEventId = r.result.event.id; o.calendarDate = date;
    saveStore();
    return { ok: true, result: { date, eventId: o.calendarEventId } };
  });

  // ── Dashboard summary ─────────────────────────────────────────

  registerLensAction("marketplace", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getStoreState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = aidS(ctx);
    const listings = arrayB(s.listings, userId);
    const orders = arrayB(s.orders, userId);
    const promos = arrayB(s.promotions, userId);
    const publishedCount = listings.filter(l => l.status === 'published').length;
    const draftCount = listings.filter(l => l.status === 'draft').length;
    const pendingOrders = orders.filter(o => o.status === 'paid' || o.status === 'pending').length; // not yet shipped
    const shippedOrders = orders.filter(o => o.status === 'shipped').length;
    // Unpaid checkouts are not revenue. Seller-recorded and settled orders are.
    const lifetimeRevenue = orders.filter(o => o.status !== 'refunded' && o.status !== 'pending').reduce((sum, o) => sum + o.totalUsd, 0);
    return {
      ok: true,
      result: {
        listingCount: listings.length,
        publishedCount,
        draftCount,
        orderCount: orders.length,
        pendingOrders,
        shippedOrders,
        lifetimeRevenueUsd: Math.round(lifetimeRevenue * 100) / 100,
        activePromos: promos.filter(p => p.active).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
}
