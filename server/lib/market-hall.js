// Market Hall helpers: the parts of the marketplace that more than one action,
// or an action and a file route, must agree on. No money moves in here.
import { retrieveArtifact } from "./artifact-store.js";
import { screenLocalSync } from "./content-safety/index.js";
import { createNotification } from "../emergent/social-layer.js";
import { actorId } from "./lens-authz.js";

export const PHOTO_PREFIX = "/api/marketplace/hall/photo/";
export const FILE_PREFIX = "/api/marketplace/hall/file/";
const PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export const DIGITAL_KINDS = new Set(["digital_download", "music_track", "music_album"]);
export const isDigital = (listing) => DIGITAL_KINDS.has(listing?.kind);
const DAY = 86_400_000;

/** A stock count, or null for "not counted". A blank box must never become 0. */
export function countOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

/** The caller's own stored file, or null. */
export function ownFile(STATE, userId, dtuId) {
  const dtu = STATE?.dtus?.get?.(String(dtuId || ""));
  if (!dtu?.artifact?.diskPath) return null;
  return (dtu.ownerId || dtu.createdBy) === userId ? dtu : null;
}
export const fileCard = (dtu) => ({
  dtuId: dtu.id, name: String(dtu.artifact.filename || dtu.title || "file"),
  type: dtu.artifact.type, sizeBytes: dtu.artifact.sizeBytes || 0,
});

/** Photos a listing may show: the seller's own uploads, or an https address. */
export function cleanPhotos(STATE, userId, list) {
  const images = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 10)) {
    const v = String(raw || "").trim();
    if (!v) continue;
    if (v.startsWith(PHOTO_PREFIX)) {
      const dtu = ownFile(STATE, userId, v.slice(PHOTO_PREFIX.length));
      if (!dtu) return { error: "one of those photos is not yours, or it is no longer stored" };
      if (!PHOTO_TYPES.has(dtu.artifact.type)) return { error: "photos must be PNG, JPEG or WebP" };
    } else if (!/^https?:\/\//i.test(v)) continue;
    images.push(v.slice(0, 2000));
  }
  return { images };
}

/** Files a person receives with the listing. Only the seller's own uploads. */
export function cleanFiles(STATE, userId, list) {
  const files = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 10)) {
    const dtu = ownFile(STATE, userId, raw?.dtuId ?? raw);
    if (!dtu) return { error: "one of those files is not yours, or it is no longer stored" };
    if (!files.some((f) => f.dtuId === dtu.id)) files.push(fileCard(dtu));
  }
  return { files };
}

export const shopOpen = (s, sellerId) => s.shops.get(sellerId)?.active !== false;
/** Listings kept off the shelves: held by a moderator, or reported by three different people and not looked at yet. */
export function heldListings(STATE) {
  const people = new Map();
  for (const r of STATE?._moderation?.reports?.values?.() || []) {
    if (r.contentType !== "marketplace_listing" || r.status !== "pending") continue;
    if (!people.has(r.contentId)) people.set(r.contentId, new Set());
    people.get(r.contentId).add(r.reporterId);
  }
  return new Set([...people].filter(([, who]) => who.size >= 3).map(([id]) => id));
}
export const onShelf = (l, held) => l.status === "published" && !l.held && !held.has(l.id);
export function findPublished(s, listingId, sellerId) {
  const id = String(listingId || "");
  const from = sellerId ? [[String(sellerId), s.listings.get(String(sellerId)) || []]] : s.listings;
  for (const [sid, list] of from) {
    const listing = list.find((l) => l.id === id);
    if (listing) return onShelf(listing, heldListings(globalThis._concordSTATE)) && shopOpen(s, sid) ? { listing, sellerId: sid } : null;
  }
  return null;
}
export const variationOf = (s, sellerId, listingId, variationId) =>
  (s.variations?.get(sellerId)?.get(listingId) || []).find((v) => v.id === variationId) || null;

/** Put an order's quantity back where it was taken from. */
export function restock(s, order) {
  const holder = order.variationId
    ? variationOf(s, order.sellerId, order.listingId, order.variationId)
    : (s.listings.get(order.sellerId) || []).find((l) => l.id === order.listingId);
  if (holder && holder.stockQty !== null && holder.stockQty !== undefined) holder.stockQty += order.qty;
}

/** True when this person really received something from the shop. */
export const hasReceivedFrom = (s, sellerId, userId, listingId) =>
  (s.orders.get(sellerId) || []).some((o) => o.buyerId === userId && !["pending", "refunded"].includes(o.status) && (!listingId || o.listingId === listingId));

/** The date to post by, from the shop's own dispatch time. Null when it is unknown. */
export function postBy(s, order) {
  const listing = (s.listings.get(order.sellerId) || []).find((l) => l.id === order.listingId);
  const profile = listing?.shippingProfileId && (s.shippingProfiles?.get(order.sellerId) || []).find((p) => p.id === listing.shippingProfileId);
  const placed = new Date(order.placedAt).getTime();
  if (!profile || !Number.isFinite(placed) || order.status !== "paid") return null;
  return new Date(placed + profile.processingDaysMax * DAY).toISOString().slice(0, 10);
}

/** Views and visits for one listing by calendar day (UTC). Reads older logs too. */
export function viewDays(log) {
  if (!log) return {};
  if (log.byDay) return log.byDay;
  const out = {};
  for (const t of log.ts || []) {
    const d = new Date(t).toISOString().slice(0, 10);
    (out[d] ||= { views: 0, visits: 0 }).views++;
  }
  return out;
}
/** Adds a view. A visit is counted once a day for each person, however often they look. */
export function countView(log, viewerId, unique) {
  log.byDay = viewDays(log);
  const day = new Date().toISOString().slice(0, 10);
  const row = (log.byDay[day] ||= { views: 0, visits: 0 });
  row.views++; log.views++;
  log.ts.push(Date.now());
  if (log.ts.length > 1000) log.ts = log.ts.slice(-1000);
  if (!unique) return;
  if (log.seen?.day !== day) log.seen = { day, ids: [] };
  if (log.seen.ids.includes(viewerId)) return;
  log.seen.ids.push(viewerId);
  row.visits++; log.visits++;
}
/** Views and visits over the `days` ending `endingDaysAgo` days ago. */
export function sumDays(log, days, endingDaysAgo = 0) {
  const byDay = viewDays(log);
  let views = 0, visits = 0;
  for (let i = endingDaysAgo; i < endingDaysAgo + days; i++) {
    const row = byDay[new Date(Date.now() - i * DAY).toISOString().slice(0, 10)];
    if (row) { views += row.views; visits += row.visits; }
  }
  return { views, visits };
}

/** Words other people will read are screened before they are shown. */
export function wordsRefused(...parts) {
  const r = screenLocalSync(parts.filter(Boolean).join(" \u2014 "), { targetScope: "marketplace" });
  return r.allowed ? null : { ok: false, error: "content_blocked", message: "That wording breaks Concord's content rules. Change it and try again.", flags: r.flags };
}

/** Tells the other person in Concord's own notifications. Never blocks the action. */
export function tell(STATE, userId, fromUserId, content) {
  if (!STATE || !userId || userId === fromUserId) return false;
  try { return createNotification(STATE, { userId, type: "system", fromUserId, content: String(content).slice(0, 300) })?.ok === true; } catch { return false; }
}

const headerName = (name) => String(name || "file").replace(/[^\w. ()-]+/g, "_").slice(0, 120);
function send(res, dtu, attachment) {
  const bytes = retrieveArtifact(dtu.id, dtu.artifact);
  if (!bytes) return res.status(404).json({ ok: false, error: "file_not_found" });
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Type", dtu.artifact.type || "application/octet-stream");
  res.setHeader("Cache-Control", attachment ? "private, no-store" : "private, max-age=600");
  if (attachment) res.setHeader("Content-Disposition", `attachment; filename="${headerName(dtu.artifact.filename)}"`);
  return res.send(bytes);
}

/** A photo is public while a listing on an open shop shows it; otherwise only its owner sees it. */
export function maySeePhoto(STATE, dtuId, viewerId) {
  const dtu = STATE?.dtus?.get?.(String(dtuId || ""));
  if (!dtu?.artifact || !PHOTO_TYPES.has(dtu.artifact.type)) return null;
  const owner = dtu.ownerId || dtu.createdBy;
  if (owner && owner === viewerId) return dtu;
  const s = STATE.marketplaceLens;
  if (!s || !shopOpen(s, owner)) return null;
  const url = PHOTO_PREFIX + dtu.id;
  const shown = (s.listings.get(owner) || []).some((l) => onShelf(l, heldListings(STATE)) && (l.images || []).includes(url));
  return shown || s.shops.get(owner)?.bannerUrl === url ? dtu : null;
}
/** A file goes to its owner, and to anyone holding a live order that delivered it. */
export function mayGetFile(STATE, dtuId, viewerId) {
  const dtu = STATE?.dtus?.get?.(String(dtuId || ""));
  if (!dtu?.artifact || !viewerId) return null;
  const owner = dtu.ownerId || dtu.createdBy;
  if (owner === viewerId) return dtu;
  const orders = STATE.marketplaceLens?.orders.get(owner) || [];
  return orders.some((o) => o.buyerId === viewerId && o.status === "delivered" && (o.files || []).some((f) => f.dtuId === dtu.id)) ? dtu : null;
}

export function mountMarketHallRoutes(app, { STATE, makeCtx }) {
  const viewer = (req) => actorId(makeCtx(req));
  app.get("/api/marketplace/hall/photo/:dtuId", (req, res) => {
    const dtu = maySeePhoto(STATE, req.params.dtuId, viewer(req));
    return dtu ? send(res, dtu, false) : res.status(404).json({ ok: false, error: "photo_not_found" });
  });
  app.get("/api/marketplace/hall/file/:dtuId", (req, res) => {
    const dtu = mayGetFile(STATE, req.params.dtuId, viewer(req));
    return dtu ? send(res, dtu, true) : res.status(404).json({ ok: false, error: "file_not_found" });
  });
}
