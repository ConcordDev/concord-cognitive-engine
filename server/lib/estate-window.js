/**
 * The Estate Agent Window: the homes one person is looking at, what each asks,
 * what it would cost a month, when they are going to see it and the papers for it.
 *
 * Everything is the person's own record. Buying, paying and sending an offer are
 * off: an asking price is something they wrote down, an offer is a draft with no
 * amount, and nothing here contacts a seller, an agent or a lender.
 */
import { boundedNum } from "./finite-input.js";
import { documentRow, dropFiles } from "./insurance-folder.js";
import { eventTime, rows } from "./handoff/read.js";

const STALE_DAYS = 30;
const PRICE_MAX = 100_000_000;
const VERDICTS = ["yes", "maybe", "no"];
const OFFER_STATES = ["draft_recorded", "waiting_for_documents", "submitted_recorded", "outcome_recorded"];
export const PAPER_KINDS = ["survey", "floor_plan", "photo", "ownership_record", "id", "proof_of_funds", "energy_certificate", "other"];

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);
const named = (l) => l?.title || l?.address || "A home you removed";
const cents = (n) => Math.round(n * 100) / 100;

/** A number the person typed: null when blank, undefined when it is not a number in range. */
function num(v, min, max) {
  if (v == null || v === "") return null;
  const n = boundedNum(v, { min, max });
  return n === null ? undefined : n;
}
/** The value sent, or what is already kept when the field was not sent at all. */
const pick = (sent, kept) => (sent === undefined ? kept : sent);
function link(v) {
  const u = text(v, 2000);
  if (!u) return "";
  return /^https?:\/\//i.test(u) || u.startsWith("data:image/") ? u : null;
}

/**
 * What a home costs each month on the person's own loan numbers. Null until a
 * price and an interest rate are both written down. Anything left blank is
 * named in `notCounted`, never guessed.
 */
export function monthlyCost(listing, loan, calc) {
  if (!(listing.price > 0) || loan?.rate == null) return null;
  const price = listing.price;
  const down = loan.downPercent ?? 0;
  const r = calc({
    price, downPercent: down, rate: loan.rate, termYears: loan.termYears ?? 30,
    taxRate: ((listing.annualTax || 0) / price) * 100, insurance: loan.insurance ?? 0,
    hoa: listing.monthlyFees || 0, pmiRatePct: loan.pmiRatePct ?? 0,
  });
  if (!r?.ok) return null;
  const m = r.result.monthly;
  const notCounted = [];
  if (listing.annualTax == null) notCounted.push("property tax");
  if (loan.insurance == null) notCounted.push("home insurance");
  if (listing.monthlyFees == null) notCounted.push("building fees");
  if (r.result.ltvPercent > 80 && loan.pmiRatePct == null) notCounted.push("mortgage insurance");
  return {
    total: m.total, loan: m.principalAndInterest, tax: m.tax, insurance: m.insurance, mortgageInsurance: m.pmi, fees: cents(m.hoa),
    deposit: cents(r.result.downPayment), borrowed: cents(r.result.loanAmount), interestOverTerm: r.result.totalInterest, notCounted,
  };
}

function homeView(l, { docs, notes, favs, loan, calc, now }) {
  const papers = docs.filter((d) => d.listingId === l.id);
  const basis = l.sourceType === "imported" ? (l.lastCheckedAt || l.sourceDate || l.createdAt) : (l.lastCheckedAt || l.updatedAt || l.createdAt);
  const at = basis ? Date.parse(basis) : NaN;
  const photos = (Array.isArray(l.photos) ? l.photos : []).map((p) => ({ id: p.id, url: p.url, caption: p.caption || "", own: Boolean(p.file) }));
  const prices = (Array.isArray(l.priceHistory) ? l.priceHistory : []).filter((h) => h.price > 0).map((h) => ({ date: h.date, price: h.price }));
  const price = l.price > 0 ? l.price : null;
  const before = [...prices].reverse().find((h) => h.price !== price);
  return {
    id: l.id, title: l.title || "", address: l.address || "", area: l.area || l.city || "", city: l.city || "",
    region: l.state || "", postalCode: l.zip || "",
    price, prices, priceWas: price && before ? before : null,
    pricePerSqft: price && l.sqft > 0 ? Math.round(price / l.sqft) : null,
    yearlyTax: l.annualTax ?? null, monthlyFees: l.monthlyFees ?? null, monthly: monthlyCost(l, loan, calc),
    beds: l.beds > 0 ? l.beds : null, baths: l.baths > 0 ? l.baths : null, sqft: l.sqft > 0 ? l.sqft : null,
    lotSqft: l.lotSqft > 0 ? l.lotSqft : null, yearBuilt: l.yearBuilt || null, kind: l.kind || "", description: l.description || "",
    lat: Number.isFinite(l.lat) ? l.lat : null, lng: Number.isFinite(l.lng) ? l.lng : null, foundAs: l.foundAs || "",
    listingUrl: l.listingUrl || "", viewingOpen: l.viewingOpen === true, openHouse: l.openHouse || null,
    verdict: VERDICTS.includes(l.verdict) ? l.verdict : favs.includes(l.id) ? "yes" : null, why: l.why || "",
    sourceType: l.sourceType === "imported" ? "imported" : "recorded",
    sourceLabel: l.sourceType === "imported" ? "Imported listing" : "Recorded by you",
    sourceName: l.sourceName || "", sourceDate: l.sourceDate || null,
    createdAt: l.createdAt || null, updatedAt: l.updatedAt || l.createdAt || null, lastCheckedAt: l.lastCheckedAt || null,
    stale: Number.isFinite(at) && now - at > STALE_DAYS * 86400000,
    checkedOn: Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : null,
    photoUrl: l.imageUrl || photos[0]?.url || "", photos, floorPlanUrl: l.floorPlanUrl || "",
    notes: notes.filter((n) => n.listingId === l.id).map((n) => ({ id: n.id, text: n.text, on: String(n.timestamp || "").slice(0, 10) })),
    documentCount: papers.length, documentsMissing: papers.length === 0,
  };
}

export function registerWindowActions(registerLensAction, h) {
  const { getState, save, uid, bucket, actor, isoDate, openHouse, calcMortgage } = h;
  const gone = { ok: false, error: "STATE unavailable" };
  const calc = (p) => calcMortgage(null, null, p);
  const settingsOf = (s, userId) => {
    if (!(s.windowSettings instanceof Map)) s.windowSettings = new Map();
    return s.windowSettings.get(userId) || { currency: null, loan: {} };
  };
  const homes = (s, userId) => bucket(s, "listings", userId);
  const find = (s, userId, id) => homes(s, userId).find((l) => l.id === String(id || ""));
  const missing = { ok: false, error: "place not found in your records" };
  const context = (s, userId) => ({ docs: bucket(s, "reDocuments", userId), notes: bucket(s, "notes", userId), favs: bucket(s, "favourites", userId), loan: settingsOf(s, userId).loan, calc, now: Date.now() });
  const view = (s, userId, l) => homeView(l, context(s, userId));

  /** Another app's own action, run as the same person. */
  async function other(ctx, name, input) {
    const [domain, action] = name.split(".");
    if (typeof ctx?.macro?.run === "function") {
      try { return await ctx.macro.run(domain, action, input); }
      catch (e) { if (!/macro (domain )?not found/.test(String(e?.message || e))) return { ok: false, error: String(e?.message || e) }; }
    }
    const fn = (ctx?.lensActions || globalThis.__concordLensActions)?.get?.(name);
    if (typeof fn !== "function") return { ok: false, unavailable: true };
    try { return await fn(ctx, { id: null, domain, title: "", data: {}, meta: {} }, input); }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  }

  registerLensAction("realestate", "window-list", (ctx, _a, _p = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const cx = context(s, userId);
    const listings = homes(s, userId);
    const places = listings.map((l) => homeView(l, cx));
    const areas = new Map();
    for (const p of places) areas.set(p.area || "Area not recorded", (areas.get(p.area || "Area not recorded") || 0) + 1);
    const byId = new Map(listings.map((l) => [l.id, l]));
    const titled = (r) => named(byId.get(r.listingId));
    const viewings = bucket(s, "tours", userId).filter((t) => t.windowViewing === true || byId.has(t.listingId)).map((t) => ({
      id: t.id, listingId: t.listingId, listingTitle: titled(t), address: byId.get(t.listingId)?.address || "",
      date: t.date, time: t.time || null, kind: t.kind || "in_person",
      status: t.status === "booked" || t.status === "cancelled" ? t.status : "requested",
      calendarEventId: t.calendarEventId || null, requestedAt: t.requestedAt || null, notes: t.notes || "", thoughts: t.thoughts || "", seen: t.seen === true,
    })).sort((a, b) => `${a.date} ${a.time || ""}`.localeCompare(`${b.date} ${b.time || ""}`));
    const offers = bucket(s, "reOffers", userId).map((o) => ({
      id: o.id, listingId: o.listingId, listingTitle: titled(o), status: o.status, sent: false,
      checklist: steps(o.checklist), externalSource: o.externalSource || null, externalDate: o.externalDate || null,
      notes: o.notes || "", createdAt: o.createdAt, updatedAt: o.updatedAt,
    })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const documents = cx.docs.map((d) => ({ id: d.id, listingId: d.listingId, listingTitle: titled(d), title: d.title, kind: d.kind, source: d.source, url: d.url || "", file: d.file || null, recordedAt: d.recordedAt }))
      .sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)));
    const set = settingsOf(s, userId);
    return { ok: true, result: {
      today: today(), currency: set.currency || null, loan: { downPercent: null, rate: null, termYears: null, insurance: null, pmiRatePct: null, ...set.loan },
      places, total: places.length, byArea: [...areas].map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area)),
      staleAfterDays: STALE_DAYS, viewings, offers, documents,
      documentsMissing: places.filter((p) => p.documentsMissing).map((p) => ({ listingId: p.id, listingTitle: named(p) })),
      favouriteIds: places.filter((p) => p.verdict === "yes").map((p) => p.id),
    } };
  });

  /** Reads the fields a home can have. Fields that were not sent keep what is already there. */
  function fields(params, kept = {}) {
    const n = {
      price: num(pick(params.price, kept.price), 0, PRICE_MAX), beds: num(pick(params.beds, kept.beds), 0, 100), baths: num(pick(params.baths, kept.baths), 0, 100),
      sqft: num(pick(params.sqft, kept.sqft), 0, 10_000_000), lotSqft: num(pick(params.lotSqft, kept.lotSqft), 0, 100_000_000),
      yearBuilt: num(pick(params.yearBuilt, kept.yearBuilt), 1000, 3000), annualTax: num(pick(params.yearlyTax, kept.annualTax), 0, PRICE_MAX),
      monthlyFees: num(pick(params.monthlyFees, kept.monthlyFees), 0, 1_000_000), lat: num(pick(params.lat, kept.lat), -90, 90), lng: num(pick(params.lng, kept.lng), -180, 180),
    };
    const bad = Object.keys(n).find((k) => n[k] === undefined);
    if (bad) {
      const word = { price: "asking price", annualTax: "yearly property tax", monthlyFees: "monthly fees", sqft: "size", lotSqft: "lot size", yearBuilt: "year built", lat: "latitude", lng: "longitude" }[bad] || bad;
      return { error: `The ${word} must be a number in range, or left blank.` };
    }
    const photoUrl = link(pick(params.photoUrl, kept.imageUrl));
    const floorPlanUrl = link(pick(params.floorPlanUrl, kept.floorPlanUrl));
    const listingUrl = link(pick(params.listingUrl, kept.listingUrl));
    if (photoUrl === null || floorPlanUrl === null || listingUrl === null) return { error: "Links must start with http:// or https://" };
    const kind = text(pick(params.kind, kept.kind), 80);
    return { row: {
      title: text(pick(params.title, kept.title), 200), address: text(pick(params.address, kept.address), 300),
      city: text(pick(params.city, kept.city), 120), area: text(pick(params.area, kept.area) || pick(params.city, kept.city), 120),
      state: text(pick(params.region ?? params.state, kept.state), 120), zip: text(pick(params.postalCode ?? params.zip, kept.zip), 40),
      price: n.price || null, beds: n.beds ?? 0, baths: n.baths ?? 0, sqft: n.sqft ?? 0, lotSqft: n.lotSqft ?? 0,
      yearBuilt: n.yearBuilt == null ? null : Math.floor(n.yearBuilt), annualTax: n.annualTax, monthlyFees: n.monthlyFees, lat: n.lat, lng: n.lng,
      kind, kindRecorded: Boolean(kind), description: text(pick(params.description, kept.description), 2000), imageUrl: photoUrl, floorPlanUrl, listingUrl,
    } };
  }
  /** A new asking price is added to the home's price history on the day it was written down. */
  function notePrice(rec, before, now) {
    if (!rec.price || rec.price === before) return;
    if (!Array.isArray(rec.priceHistory)) rec.priceHistory = [];
    const date = now.slice(0, 10);
    const same = rec.priceHistory.find((x) => x.date === date && x.noted === true);
    if (same) same.price = rec.price;
    else rec.priceHistory.push({ id: uid("ph"), date, price: rec.price, kind: before > 0 ? "price_change" : "listed", noted: true });
  }

  registerLensAction("realestate", "place-record", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const kept = params.id ? find(s, userId, params.id) : null;
    if (params.id && !kept) return missing;
    const got = fields(params, kept || {});
    if (got.error) return { ok: false, error: got.error };
    if (!got.row.address) return { ok: false, error: "address required: write down where the home is" };
    const house = params.openHouse === undefined ? (kept?.openHouse || null) : openHouse(params.openHouse);
    if (params.openHouse && !house) return { ok: false, error: "The open house needs a real date." };
    const now = new Date().toISOString();
    const before = kept?.price || 0;
    const moved = kept && (kept.address !== got.row.address || kept.city !== got.row.city);
    const rec = kept || { id: uid("lst"), createdAt: now, photos: [], priceHistory: [], status: "" };
    Object.assign(rec, got.row, {
      viewingOpen: params.viewingOpen === undefined ? kept?.viewingOpen === true : params.viewingOpen === true, openHouse: house,
      sourceType: (params.sourceType ?? kept?.sourceType) === "imported" ? "imported" : "recorded",
      sourceName: text(pick(params.sourceName, kept?.sourceName), 160), sourceDate: params.sourceDate === undefined ? (kept?.sourceDate || null) : isoDate(params.sourceDate),
      sourceRef: text(pick(params.sourceRef, kept?.sourceRef), 160), updatedAt: now, lastCheckedAt: params.markChecked === true ? now : (kept?.lastCheckedAt || null),
    });
    // A pin found for the old address does not belong to the new one.
    if (moved && rec.foundAs && params.lat === undefined) Object.assign(rec, { lat: null, lng: null, foundAs: "" });
    if (!rec.price) rec.price = null;
    notePrice(rec, before, now);
    if (!kept) homes(s, userId).push(rec);
    save();
    return { ok: true, result: { place: view(s, userId, rec) } };
  });

  registerLensAction("realestate", "place-verdict", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.id); if (!l) return missing;
    const verdict = params.verdict === null || params.verdict === "" ? null : params.verdict;
    if (verdict !== null && !VERDICTS.includes(verdict)) return { ok: false, error: "verdict must be yes, maybe, no, or blank" };
    l.verdict = verdict;
    if (params.why !== undefined) l.why = text(params.why, 300);
    // The older favourites list says the same thing, so the two are kept together.
    const favs = bucket(s, "favourites", userId);
    const i = favs.indexOf(l.id);
    if (verdict === "yes" && i < 0) favs.push(l.id);
    if (verdict !== "yes" && i >= 0) favs.splice(i, 1);
    save();
    return { ok: true, result: { place: view(s, userId, l) } };
  });

  registerLensAction("realestate", "place-find", async (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.id); if (!l) return missing;
    if (params.clear === true) { Object.assign(l, { lat: null, lng: null, foundAs: "" }); save(); return { ok: true, result: { place: view(s, userId, l) } }; }
    // Add the town, region and postcode unless the address already ends with them. A street can share its town's name.
    const tail = ` ${l.address.split(",").slice(1).join(" ").toLowerCase()} `;
    const query = [l.address, ...[l.city, l.state, l.zip].filter((part) => part && !tail.includes(` ${part.toLowerCase()} `))].join(", ");
    const r = await other(ctx, "atlas.nominatim-geocode", { query, limit: 1 });
    if (!r?.ok) return { ok: false, error: "The map service did not answer. Try again in a minute." };
    const hit = r.result?.places?.[0];
    if (!hit || !Number.isFinite(hit.latitude) || !Number.isFinite(hit.longitude)) return { ok: false, error: "OpenStreetMap does not know that address. Check the spelling, or add the city." };
    Object.assign(l, { lat: hit.latitude, lng: hit.longitude, foundAs: text(hit.displayName, 300) });
    save();
    return { ok: true, result: { place: view(s, userId, l), source: "OpenStreetMap" } };
  });

  registerLensAction("realestate", "place-photo-add", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.id); if (!l) return missing;
    if (!params.mediaId) return { ok: false, error: "Choose a photo to upload." };
    const got = documentRow({ title: text(params.caption, 120) || "Photo", mediaId: params.mediaId }, userId, "photo", uid("photo"));
    if (got.error) return { ok: false, error: got.error };
    const file = got.doc.file;
    if (!file.mime?.startsWith("image/")) return { ok: false, error: "That file is not a photo." };
    if (!Array.isArray(l.photos)) l.photos = [];
    if (l.photos.length >= 40) return { ok: false, error: "A home can keep up to 40 photos." };
    const photo = { id: got.doc.id, url: `/api/media/${encodeURIComponent(file.mediaId)}/stream`, caption: text(params.caption, 160), file, addedAt: got.doc.createdAt };
    l.photos.push(photo);
    if (!l.imageUrl) l.imageUrl = photo.url;
    save();
    return { ok: true, result: { place: view(s, userId, l) } };
  });

  registerLensAction("realestate", "place-photo-change", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.id); if (!l) return missing;
    const i = (l.photos || []).findIndex((p) => p.id === String(params.photoId || ""));
    if (i < 0) return { ok: false, error: "photo not found" };
    const photo = l.photos[i];
    if (params.remove === true) {
      l.photos.splice(i, 1);
      dropFiles([photo], userId);
      if (l.imageUrl === photo.url) l.imageUrl = l.photos[0]?.url || "";
    } else l.imageUrl = photo.url;
    save();
    return { ok: true, result: { place: view(s, userId, l) } };
  });

  registerLensAction("realestate", "place-delete", async (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.id); if (!l) return missing;
    const mine = (key) => bucket(s, key, userId).filter((x) => x.listingId === l.id);
    const booked = mine("tours").filter((t) => t.calendarEventId && t.status === "booked" && t.date >= today());
    const docs = mine("reDocuments");
    const count = { viewings: mine("tours").length, documents: docs.length, notes: mine("notes").length, offers: mine("reOffers").length };
    for (const t of booked) await other(ctx, "calendar.events-delete", { id: t.calendarEventId });
    dropFiles([...docs, ...(l.photos || [])], userId);
    for (const key of ["tours", "reDocuments", "notes", "reOffers"]) {
      const list = bucket(s, key, userId);
      for (let i = list.length - 1; i >= 0; i--) if (list[i].listingId === l.id) list.splice(i, 1);
    }
    const all = homes(s, userId); all.splice(all.indexOf(l), 1);
    const favs = bucket(s, "favourites", userId); if (favs.includes(l.id)) favs.splice(favs.indexOf(l.id), 1);
    save();
    return { ok: true, result: { id: l.id, deleted: true, removed: count } };
  });

  registerLensAction("realestate", "places-import", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const rows = Array.isArray(params.rows) ? params.rows.slice(0, 500) : null;
    if (!rows) return { ok: false, error: "rows[] required" };
    const sourceName = text(params.sourceName, 160);
    if (!sourceName) return { ok: false, error: "sourceName required: say where the list came from" };
    const all = homes(s, userId);
    const rejected = [];
    let added = 0, deduped = 0, priced = 0;
    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      const got = fields(row);
      if (!got.error && !got.row.address) got.error = "address missing";
      if (got.error) { rejected.push({ row: i + 1, reason: got.error }); return; }
      const sourceRef = text(row.sourceRef, 160);
      if (all.some((l) => l.sourceName === sourceName && (sourceRef ? l.sourceRef === sourceRef : l.address?.toLowerCase() === got.row.address.toLowerCase()))) { deduped++; return; }
      const now = new Date().toISOString();
      const rec = { id: uid("lst"), createdAt: now, updatedAt: now, photos: [], priceHistory: [], status: "", ...got.row, viewingOpen: row.viewingOpen === true, openHouse: null, sourceType: "imported", sourceName, sourceRef, sourceDate: isoDate(row.sourceDate) || now.slice(0, 10), lastCheckedAt: null };
      notePrice(rec, 0, now);
      all.push(rec); added++;
      if (rec.price) priced++;
    });
    save();
    return { ok: true, result: { added, deduped, priced, rejected, sourceName } };
  });

  registerLensAction("realestate", "loan-save", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const set = settingsOf(s, userId);
    const loan = { ...set.loan };
    const limits = { downPercent: [0, 100, "deposit"], rate: [0, 30, "interest rate"], termYears: [1, 50, "years"], insurance: [0, 10_000_000, "yearly home insurance"], pmiRatePct: [0, 10, "mortgage insurance"] };
    for (const [key, [min, max, word]] of Object.entries(limits)) {
      if (params[key] === undefined) continue;
      const v = num(params[key], min, max);
      if (v === undefined) return { ok: false, error: `The ${word} must be between ${min} and ${max.toLocaleString("en-US")}, or left blank.` };
      loan[key] = v;
    }
    let currency = set.currency;
    if (params.currency !== undefined) {
      currency = text(params.currency, 3).toUpperCase() || null;
      if (currency && !/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "currency must be a three-letter code" };
    }
    s.windowSettings.set(userId, { currency, loan });
    save();
    return { ok: true, result: { currency, loan } };
  });

  registerLensAction("realestate", "viewing-request", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.listingId); if (!l) return missing;
    const date = isoDate(params.date);
    if (!date) return { ok: false, error: "a real viewing date (YYYY-MM-DD) is required" };
    const time = text(params.time, 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, error: "a viewing time (HH:MM) is required" };
    // One day of slack: the person's today can still be yesterday here.
    if (date < new Date(Date.now() - 86400000).toISOString().slice(0, 10) || (date < today() && params.today !== date)) return { ok: false, error: "viewing date is in the past" };
    const tours = bucket(s, "tours", userId);
    if (tours.some((t) => t.listingId === l.id && t.date === date && t.time === time && t.status !== "cancelled")) return { ok: false, error: "You already have a viewing of this home at that time." };
    const tour = { id: uid("tour"), listingId: l.id, date, time, kind: ["in_person", "video", "self_tour"].includes(params.kind) ? params.kind : "in_person", status: "requested", calendarEventId: null, windowViewing: true, requestedAt: new Date().toISOString(), notes: text(params.notes, 500) };
    tours.push(tour);
    save();
    return { ok: true, result: { viewing: { ...tour, listingTitle: named(l) } } };
  });

  registerLensAction("realestate", "viewing-confirm", async (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const tour = bucket(s, "tours", userId).find((t) => t.id === String(params.id || ""));
    if (!tour) return { ok: false, error: "viewing not found in your records" };
    const l = find(s, userId, tour.listingId);
    const seen = () => ({ ...tour, listingTitle: named(l) });
    if (tour.status === "cancelled") return { ok: false, error: "This viewing was cancelled. Plan a new one." };
    // Taken off the calendar again, and still planned here.
    if (params.remove === true) {
      if (tour.calendarEventId) {
        const r = await other(ctx, "calendar.events-delete", { id: tour.calendarEventId });
        if (!r?.ok && !/not found/.test(r?.error || "")) return { ok: false, error: "Calendar did not take it off. Try again." };
      }
      Object.assign(tour, { status: "requested", calendarEventId: null, confirmedAt: null });
      save();
      return { ok: true, result: { viewing: seen() } };
    }
    const binned = rows("calendarLens", "events", userId).some((e) => e.id === tour.calendarEventId && e.deletedAt);
    if (tour.status === "booked" && tour.calendarEventId && !binned) return { ok: true, result: { viewing: seen(), alreadyBooked: true } };
    // Both ends are written the same way, as clock time, so the event is an hour long in any time zone.
    const start = `${tour.date}T${tour.time || "12:00"}:00`;
    const end = new Date(Date.parse(`${start}Z`) + 3_600_000).toISOString().slice(0, 19);
    const res = await other(ctx, "calendar.events-create", { title: `Viewing: ${named(l)}`, start: eventTime(start, params.tz), end: eventTime(end, params.tz), tz: params.tz, location: l?.address || "", description: [l?.listingUrl, tour.notes].filter(Boolean).join("\n") });
    const eventId = res?.result?.event?.id || res?.event?.id || null;
    if (res?.unavailable) return { ok: false, error: "Calendar is not available right now, so the viewing is kept here only." };
    if (!res?.ok || !eventId) return { ok: false, error: res?.error || "Calendar did not take the viewing, so it is kept here only." };
    Object.assign(tour, { status: "booked", calendarEventId: eventId, confirmedAt: new Date().toISOString() });
    save();
    return { ok: true, result: { viewing: seen() } };
  });

  registerLensAction("realestate", "viewing-cancel", async (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const tour = bucket(s, "tours", userId).find((t) => t.id === String(params.id || ""));
    if (!tour) return { ok: false, error: "viewing not found in your records" };
    let calendar = "none";
    if (tour.calendarEventId && tour.status === "booked") {
      const r = await other(ctx, "calendar.events-delete", { id: tour.calendarEventId });
      calendar = r?.ok || /not found/.test(r?.error || "") ? "removed" : "still there";
    }
    Object.assign(tour, { status: "cancelled", cancelledAt: new Date().toISOString() });
    save();
    return { ok: true, result: { viewing: { ...tour, listingTitle: named(find(s, userId, tour.listingId)) }, calendar } };
  });

  registerLensAction("realestate", "viewing-thoughts", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const tour = bucket(s, "tours", userId).find((t) => t.id === String(params.id || ""));
    if (!tour) return { ok: false, error: "viewing not found in your records" };
    if (tour.status === "cancelled") return { ok: false, error: "This viewing was cancelled." };
    if (params.thoughts !== undefined) tour.thoughts = text(params.thoughts, 2000);
    if (params.seen !== undefined) tour.seen = params.seen === true;
    save();
    return { ok: true, result: { viewing: { ...tour, listingTitle: named(find(s, userId, tour.listingId)) } } };
  });

  registerLensAction("realestate", "offer-record", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const offers = bucket(s, "reOffers", userId);
    const kept = params.id ? offers.find((o) => o.id === String(params.id)) : null;
    if (params.id && !kept) return { ok: false, error: "offer record not found" };
    const l = find(s, userId, params.listingId || kept?.listingId); if (!l) return missing;
    const status = OFFER_STATES.includes(params.status) ? params.status : (kept?.status || "draft_recorded");
    const externalSource = text(pick(params.externalSource, kept?.externalSource), 200);
    const externalDate = params.externalDate === undefined ? (kept?.externalDate || null) : isoDate(params.externalDate);
    if ((status === "submitted_recorded" || status === "outcome_recorded") && (!externalSource || !externalDate)) return { ok: false, error: "Say who you sent it through and the date. Concord sends nothing itself." };
    const now = new Date().toISOString();
    const offer = kept || { id: uid("offer"), createdAt: now };
    Object.assign(offer, { listingId: l.id, status, sent: false, checklist: params.checklist === undefined ? steps(kept?.checklist) : steps(params.checklist), externalSource: externalSource || null, externalDate, notes: text(pick(params.notes, kept?.notes), 1000), updatedAt: now });
    delete offer.amount; // no amount is kept while offers are off
    if (!kept) offers.push(offer);
    save();
    return { ok: true, result: { offer: { ...offer, listingTitle: named(l) } } };
  });

  registerLensAction("realestate", "offer-delete", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const offers = bucket(s, "reOffers", actor(ctx));
    const i = offers.findIndex((o) => o.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "offer record not found" };
    offers.splice(i, 1); save();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("realestate", "document-record", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const l = find(s, userId, params.listingId); if (!l) return missing;
    const kind = PAPER_KINDS.includes(params.kind) ? params.kind : "other";
    const got = documentRow({ title: params.title, url: params.url, mediaId: params.mediaId, kind }, userId, "other", uid("redoc"));
    if (got.error) return { ok: false, error: got.error };
    const { createdAt, ...rest } = got.doc;
    const doc = { ...rest, url: rest.url || "", listingId: l.id, recordedAt: createdAt };
    bucket(s, "reDocuments", userId).push(doc);
    save();
    return { ok: true, result: { document: { ...doc, listingTitle: named(l) } } };
  });

  registerLensAction("realestate", "document-delete", (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const userId = actor(ctx);
    const docs = bucket(s, "reDocuments", userId);
    const i = docs.findIndex((d) => d.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "document record not found" };
    dropFiles(docs.splice(i, 1), userId); save();
    return { ok: true, result: { deleted: true } };
  });
}

/** Things to do before an offer: each a line that can be ticked. */
function steps(list) {
  return (Array.isArray(list) ? list : []).map((x) => (typeof x === "string" ? { text: text(x, 120), done: false } : { text: text(x?.text, 120), done: x?.done === true })).filter((x) => x.text).slice(0, 20);
}
