// server/domains/fashion.js
import { guardAnonWrites } from "../lib/lens-authz.js";
import { checkTitle, checkMoney, checkQuantity, firstBoundsFailure } from "../lib/bounds.js";
import { callVision, callVisionUrl, visionPromptForDomain } from "../lib/vision-inference.js";
import { openMeteoJson } from "../lib/weather-feed-sources.js";
import { listFriends, areFriends } from "../lib/friendships.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerFashionActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("fashion", "vision", async (ctx, artifact, _params) => {
    const { imageB64, imageUrl } = artifact.data || {};
    if (!imageB64 && !imageUrl) return { ok: false, error: "imageB64 or imageUrl required" };
    const prompt = visionPromptForDomain("fashion");
    return imageUrl ? callVisionUrl(imageUrl, prompt) : callVision(imageB64, prompt);
  });
  registerLensAction("fashion", "styleProfile", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const preferences = data.preferences || {};
    const wardrobe = data.wardrobe || [];
    const colors = wardrobe.map(i => i.color).filter(Boolean);
    const colorFreq = {};
    for (const c of colors) colorFreq[c.toLowerCase()] = (colorFreq[c.toLowerCase()] || 0) + 1;
    const topColors = Object.entries(colorFreq).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const categories = {};
    for (const i of wardrobe) { const c = i.category || "other"; categories[c] = (categories[c] || 0) + 1; }
    return { ok: true, result: { wardrobeSize: wardrobe.length, dominantColors: topColors.map(([c, n]) => ({ color: c, count: n })), categoryBreakdown: categories, style: preferences.style || "casual", bodyType: preferences.bodyType || "unspecified", budget: preferences.budget || "moderate", season: preferences.season || "all-season" } };
  });
  registerLensAction("fashion", "outfitSuggest", (ctx, artifact, _params) => {
    const wardrobe = artifact.data?.wardrobe || [];
    const occasion = (artifact.data?.occasion || "casual").toLowerCase();
    const season = (artifact.data?.season || "spring").toLowerCase();
    const tops = wardrobe.filter(i => (i.category || "").toLowerCase().includes("top") || (i.category || "").toLowerCase().includes("shirt") || (i.category || "").toLowerCase().includes("blouse"));
    const bottoms = wardrobe.filter(i => (i.category || "").toLowerCase().includes("bottom") || (i.category || "").toLowerCase().includes("pant") || (i.category || "").toLowerCase().includes("skirt"));
    const outerwear = wardrobe.filter(i => (i.category || "").toLowerCase().includes("jacket") || (i.category || "").toLowerCase().includes("coat"));
    const suggestions = [];
    for (let i = 0; i < Math.min(3, tops.length); i++) {
      const outfit = { top: tops[i]?.name, bottom: bottoms[i % bottoms.length]?.name || "Any bottom" };
      if (season === "winter" || season === "fall") outfit.outerwear = outerwear[0]?.name || "Add a jacket";
      suggestions.push(outfit);
    }
    return { ok: true, result: { occasion, season, suggestions: suggestions.length > 0 ? suggestions : [{ note: "Add wardrobe items to get outfit suggestions" }], wardrobeSize: wardrobe.length, missingPieces: tops.length === 0 ? ["tops"] : bottoms.length === 0 ? ["bottoms"] : [] } };
  });
  registerLensAction("fashion", "trendAnalysis", (ctx, artifact, _params) => {
    const trends = artifact.data?.trends || [];
    if (trends.length === 0) return { ok: true, result: { message: "Add trend data to analyze fashion direction." } };
    const byCategory = {};
    for (const t of trends) { const c = t.category || "general"; if (!byCategory[c]) byCategory[c] = []; byCategory[c].push(t); }
    return { ok: true, result: { totalTrends: trends.length, categories: Object.keys(byCategory).length, byCategory: Object.entries(byCategory).map(([cat, items]) => ({ category: cat, count: items.length, trending: items.filter(i => i.trending !== false).length })), hottest: trends.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0]?.name || "N/A" } };
  });
  registerLensAction("fashion", "costPerWear", (ctx, artifact, _params) => {
    const items = artifact.data?.items || artifact.data?.wardrobe || [];
    if (items.length === 0) return { ok: true, result: { message: "Add wardrobe items with cost and wear count." } };
    const analyzed = items.map(i => { const cost = parseFloat(i.cost || i.price) || 0; const wears = parseInt(i.wears || i.timesWorn) || 1; return { name: i.name, cost, wears, costPerWear: Math.round((cost / wears) * 100) / 100, value: cost / wears < 5 ? "excellent" : cost / wears < 15 ? "good" : cost / wears < 30 ? "moderate" : "poor" }; }).sort((a, b) => a.costPerWear - b.costPerWear);
    return { ok: true, result: { items: analyzed, bestValue: analyzed[0]?.name, worstValue: analyzed[analyzed.length - 1]?.name, avgCostPerWear: Math.round(analyzed.reduce((s, i) => s + i.costPerWear, 0) / analyzed.length * 100) / 100, tip: "Items worn 30+ times typically achieve excellent cost-per-wear" } };
  });

  // ─── Stylebook 2026 parity — digital closet ─────────────────────────
  // Wardrobe catalog, outfits, a wear calendar, cost-per-wear, packing
  // lists, lookbooks and closet analytics. All STATE-backed, per-user.

  function getFashionState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.fashionLens) STATE.fashionLens = {};
    const s = STATE.fashionLens;
    for (const k of ["items", "outfits", "wearLog", "packing", "lookbooks"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveFashionState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const fsId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const fsNow = () => new Date().toISOString();
  const fsAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const fsListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const fsNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  // FIX-fashion-006: one ceiling for a wardrobe item's cost, refused by
  // name at every entry path (item-add, item-update, wishlist-convert).
  // A single garment's plausible cost — couture and collectible pieces
  // included — tops out orders of magnitude below this, while the walked
  // defect value (99,999,999,999) sits four orders above it. The figure
  // matches the sweep's standing money ceiling (home-improvement's
  // MAX_MONEY, FIX-home-improvement-005) so money fields share one bound.
  // Out-of-range values are REFUSED, never floored or clamped silently.
  // GB-1539 (FIX-fashion-006): cost validation now consumes the ONE
  // platform bounds policy (money: finite, no negatives, ≤ 1,000,000) —
  // the local $10,000,000 cap and its plain-string error are retired so
  // every surface refuses in the same invalid_input shape.
  const fsCostError = (v) => checkMoney("cost", v);
  const fsClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const fsDay = (v) => fsClean(v, 10).slice(0, 10);
  // Figma-refine standing guard: non-string / over-long refuse by name,
  // never coerce "[object Object]" or silently truncate.
  const fsStrict = (v, max, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const fsFirstErr = (...rs) => rs.find((r) => r.error)?.error || null;
  const fsCivilDay = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
    const d = v.trim(); const parsed = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  };
  // Audit 11-14 pass2: numeric fields take real numbers only — bool,
  // hex-string and decimal-string coercion refused by name (UI sends
  // Number(...)). Enums refuse bogus values instead of silently
  // defaulting; id lists must name real records, duplicates dedupe.
  const fsStrictNum = (v, field, { min = 0, max = Infinity, integer = false } = {}) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
      {return { error: `${field} must be a${integer ? " whole" : ""} number${Number.isFinite(max) ? ` between ${min} and ${max}` : ` of at least ${min}`} — nothing was changed.` };}
    return { value: v };
  };
  const fsStrictBool = (v, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  const FS_SEASONS = ["spring", "summer", "fall", "winter", "all"];
  const FS_OCCASIONS = ["casual", "work", "formal", "date", "travel", "workout"];
  const FS_WEATHER_KINDS = ["clear", "cloudy", "rain", "snow", "fog", "storm"];
  const fsEnum = (v, allowed, field) => {
    if (v === undefined || v === null) return { value: undefined };
    const t = fsStrict(v, 40, field);
    if (t.error) return t;
    const val = (t.value || "").toLowerCase();
    if (!allowed.includes(val)) return { error: `${field} must be one of ${allowed.join(", ")} — nothing was changed.` };
    return { value: val };
  };
  const fsSafeRef = (v, field, { image = false } = {}) => {
    const t = fsStrict(v, 500, field);
    if (t.error || !t.value) return t;
    const ok = image ? /^(https?:\/\/|data:image\/)/i.test(t.value) : /^https?:\/\//i.test(t.value);
    return ok ? t : { error: `${field} must be an http(s) link${image ? " or image reference" : ""} — nothing was changed.` };
  };
  const fsIdList = (v, field, exists) => {
    if (v === undefined || v === null) return { value: [] };
    if (!Array.isArray(v)) return { error: `${field} must be a list of piece ids — nothing was changed.` };
    const out = [];
    for (const id of v) {
      if (typeof id !== "string" || !id.trim()) return { error: `${field} must name real pieces — nothing was changed.` };
      if (!exists(id)) return { error: `${field} names a piece that is not in your closet: ${id} — nothing was changed.` };
      if (!out.includes(id)) out.push(id);
    }
    return { value: out };
  };
  const fsValidTime = (v) => {
    if (v === undefined || v === null || v === "") return { value: "09:00" };
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()))
      {return { error: "Give a real time (HH:MM, 00:00-23:59) — nothing was changed." };}
    return { value: v.trim() };
  };
  const fsTodayOrErr = (v) => {
    if (v === undefined || v === null) return { value: fsDay(fsNow()) };
    const d = fsCivilDay(v);
    return d ? { value: d } : { error: "Give a real date (YYYY-MM-DD) — nothing was changed." };
  };
  const fsBlockedWear = (items) => items.filter((i) => ["at_cleaner", "lent_out"].includes(i.laundryStatus));
  const fsWearDate = (v, { required = false } = {}) => {
    if ((v === undefined || v === null) && !required) return { value: fsDay(fsNow()) };
    const d = fsCivilDay(v);
    if (!d) return { error: "Give a real wear date (YYYY-MM-DD) — nothing was changed." };
    if (d > fsDay(fsNow())) return { error: "Wear cannot be recorded in the future — log it when it happens." };
    return { value: d };
  };
  const findItem = (s, userId, id) => (s.items.get(userId) || []).find((i) => i.id === id) || null;
  const findOutfit = (s, userId, id) => (s.outfits.get(userId) || []).find((o) => o.id === id) || null;

  const CATEGORIES = ["top", "bottom", "dress", "outerwear", "shoes", "accessory", "bag", "activewear", "underwear"];
  // Stylebook-parity laundry/availability status (capability-map #20).
  // "clean" is the default for both newly-added items and back-compat
  // reads of items persisted before this field existed.
  const LAUNDRY_STATUSES = ["clean", "dirty", "at_cleaner", "lent_out"];

  // Public clone provenance. The stored stamp may still carry an older
  // ownerId from before that field was dropped; item-list and the clone
  // response only emit postId, itemId, and viaFriend.
  function publicClonedFrom(stamp) {
    if (!stamp || typeof stamp !== "object") return stamp;
    return {
      postId: stamp.postId,
      itemId: stamp.itemId,
      viaFriend: stamp.viaFriend,
    };
  }

  function itemView(item) {
    const cpw = item.timesWorn > 0 ? Math.round((item.cost / item.timesWorn) * 100) / 100 : null;
    const view = {
      ...item,
      laundryStatus: LAUNDRY_STATUSES.includes(item.laundryStatus) ? item.laundryStatus : "clean",
      costPerWear: cpw,
      valueRating: cpw == null ? "unworn"
        : cpw < 5 ? "excellent" : cpw < 15 ? "good" : cpw < 30 ? "moderate" : "poor",
    };
    if (view.clonedFrom && typeof view.clonedFrom === "object") {
      view.clonedFrom = publicClonedFrom(view.clonedFrom);
    }
    return view;
  }

  // Shared wardrobe-item constructor — used by item-add AND by
  // wishlist-convert-to-item so "create a real closet item" has exactly
  // one implementation, not a copy-pasted second one.
  function buildWardrobeItem(params) {
    const name = fsClean(params.name, 200);
    if (!name) return null;
    return {
      id: fsId("itm"), name,
      category: CATEGORIES.includes(String(params.category).toLowerCase())
        ? String(params.category).toLowerCase() : "top",
      brand: fsClean(params.brand, 80) || null,
      color: fsClean(params.color, 40).toLowerCase() || null,
      season: ["spring", "summer", "fall", "winter", "all"].includes(String(params.season).toLowerCase())
        ? String(params.season).toLowerCase() : "all",
      cost: Math.max(0, fsNum(params.cost)),
      timesWorn: Math.max(0, Math.round(fsNum(params.timesWorn))),
      photo: fsClean(params.photo, 500) || null,
      archived: false,
      lastWorn: null,
      laundryStatus: "clean",
      createdAt: fsNow(),
    };
  }

  // ── Wardrobe items ──────────────────────────────────────────────────
  registerLensAction("fashion", "item-add", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // GB-1539: name over the title limit and negative wear counts refuse
    // in the policy shape too — no silent truncation or Math.max coercion.
    const numErr = fsFirstErr(fsStrictNum(params.cost, "Cost", { min: -Infinity }),
      fsStrictNum(params.timesWorn, "Times worn", { max: 10000, integer: true }));
    if (numErr) return { ok: false, error: numErr };
    const badBounds = firstBoundsFailure(
      checkTitle("name", params.name),
      fsCostError(params.cost),
      checkQuantity("timesWorn", params.timesWorn),
    );
    if (badBounds) return badBounds;
    const strictErr = fsFirstErr(fsStrict(params.brand, 80, "Brand"), fsStrict(params.color, 40, "Colour"),
      fsSafeRef(params.photo, "Photo", { image: true }), fsEnum(params.category, CATEGORIES, "Category"),
      fsEnum(params.season, FS_SEASONS, "Season"));
    if (strictErr) return { ok: false, error: strictErr };
    const item = buildWardrobeItem(params);
    if (!item) return { ok: false, error: "item name required" };
    fsListB(s.items, fsAid(ctx)).push(item);
    saveFashionState();
    return { ok: true, result: { item: itemView(item) } };
  });

  registerLensAction("fashion", "item-list", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let items = [...(s.items.get(fsAid(ctx)) || [])];
    if (!params.includeArchived) items = items.filter((i) => !i.archived);
    if (params.category) items = items.filter((i) => i.category === String(params.category).toLowerCase());
    if (params.season) items = items.filter((i) => i.season === String(params.season).toLowerCase() || i.season === "all");
    if (params.laundryStatus) {
      const want = String(params.laundryStatus).toLowerCase();
      items = items.filter((i) => (LAUNDRY_STATUSES.includes(i.laundryStatus) ? i.laundryStatus : "clean") === want);
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, result: { items: items.map(itemView), count: items.length } };
  });

  registerLensAction("fashion", "item-update", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = findItem(s, fsAid(ctx), params.id);
    if (!item) return { ok: false, error: "item not found" };
    // Validate everything before mutating anything (atomic).
    const updErr = fsFirstErr(fsStrict(params.brand, 80, "Brand"), fsStrict(params.color, 40, "Colour"),
      fsSafeRef(params.photo, "Photo", { image: true }), fsEnum(params.category, CATEGORIES, "Category"),
      fsEnum(params.season, FS_SEASONS, "Season"), fsEnum(params.laundryStatus, LAUNDRY_STATUSES, "invalid laundryStatus"),
      fsStrictNum(params.cost, "Cost", { min: -Infinity }), fsStrictBool(params.archived, "Archived"));
    if (updErr) return { ok: false, error: updErr };
    if (params.cost != null) { const costError = fsCostError(params.cost); if (costError) return costError; }
    let nextName = null;
    if (params.name != null) {
      const badName = checkTitle("name", params.name); if (badName) return badName;
      nextName = fsClean(params.name, 200);
      if (!nextName) return { ok: false, error: "item name required — nothing was changed." };
    }
    if (nextName != null) item.name = nextName;
    if (params.brand != null) item.brand = fsClean(params.brand, 80) || null;
    if (params.color != null) item.color = fsClean(params.color, 40).toLowerCase() || null;
    if (params.photo != null) item.photo = fsClean(params.photo, 500) || null;
    if (params.cost != null) item.cost = params.cost;
    if (params.category != null) item.category = String(params.category).toLowerCase();
    if (params.season != null) item.season = String(params.season).toLowerCase();
    if (params.archived != null) item.archived = params.archived;
    if (params.laundryStatus != null) item.laundryStatus = String(params.laundryStatus).toLowerCase();
    saveFashionState();
    return { ok: true, result: { item: itemView(item) } };
  });

  registerLensAction("fashion", "item-delete", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const arr = s.items.get(userId) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "item not found" };
    arr.splice(i, 1);
    // FIX-fashion-003: the item's wear-log entries go with it — an
    // orphaned entry kept "Worn this mo." counting a deleted item.
    const log = s.wearLog.get(userId) || [];
    const kept = log.filter((w) => w.itemId !== params.id);
    const removedWearLogs = log.length - kept.length;
    if (removedWearLogs > 0) s.wearLog.set(userId, kept);
    for (const o of s.outfits.get(userId) || []) o.itemIds = (o.itemIds || []).filter((id) => id !== params.id);
    for (const pk of s.packing.get(userId) || []) pk.itemIds = (pk.itemIds || []).filter((id) => id !== params.id);
    const ext = getFashionStateExt();
    if (ext?.capsules instanceof Map) for (const c of ext.capsules.get(userId) || []) c.itemIds = (c.itemIds || []).filter((id) => id !== params.id);
    if (ext?.challenges instanceof Map) {
      const ch = ext.challenges.get(userId) || [];
      ext.challenges.set(userId, ch.filter((c) => c.itemId !== params.id));
    }
    // Feed snapshot withdrawal: a deleted piece's name leaves the
    // owner's shared posts too (names/ids stay parallel).
    if (Array.isArray(ext?.communityPosts)) {
      for (const post of ext.communityPosts) {
        if (post.ownerId !== userId || !Array.isArray(post.itemIds)) continue;
        const keep = post.itemIds.map((id, idx) => ({ id, name: (post.itemNames || [])[idx] }))
          .filter((x) => x.id !== params.id);
        post.itemIds = keep.map((x) => x.id);
        post.itemNames = keep.map((x) => x.name);
      }
    }
    saveFashionState();
    return { ok: true, result: { deleted: params.id, removedWearLogs } };
  });

  registerLensAction("fashion", "item-wear", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const item = findItem(s, userId, params.id);
    if (!item) return { ok: false, error: "item not found" };
    const date = params.date === undefined ? fsDay(fsNow()) : fsCivilDay(params.date);
    if (!date) return { ok: false, error: "Give a real wear date (YYYY-MM-DD) — nothing was changed." };
    if (date > fsDay(fsNow())) return { ok: false, error: "Wear cannot be recorded in the future — log it when it happens." };
    if (item.laundryStatus === "at_cleaner" || item.laundryStatus === "lent_out")
      {return { ok: false, error: `${item.name} is ${item.laundryStatus === "at_cleaner" ? "at the cleaner" : "lent out"} — mark it back before wearing.` };}
    if ((s.wearLog.get(userId) || []).some((w) => w.itemId === item.id && w.date === date))
      {return { ok: true, result: { deduped: true, item: itemView(item), note: `${item.name} already logged worn on ${date} — counts unchanged.` } };}
    item.timesWorn += 1;
    item.lastWorn = date;
    fsListB(s.wearLog, userId).push({ id: fsId("wl"), itemId: item.id, outfitId: null, date, at: fsNow() });
    saveFashionState();
    return { ok: true, result: { item: itemView(item) } };
  });

  // ── Outfits ─────────────────────────────────────────────────────────
  registerLensAction("fashion", "outfit-create", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const nameS = fsStrict(params.name, 120, "Outfit name");
    const occS = fsEnum(params.occasion, FS_OCCASIONS, "Occasion");
    const seaS = fsEnum(params.season, FS_SEASONS, "Season");
    const idsS = fsIdList(params.itemIds, "Outfit pieces", (id) => !!findItem(s, userId, id));
    const err = fsFirstErr(nameS, occS, seaS, idsS);
    if (err) return { ok: false, error: err };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "outfit name required" };
    const outfit = {
      id: fsId("oft"), name, itemIds: idsS.value,
      occasion: occS.value || "casual",
      season: seaS.value || "all",
      layout: [],
      timesWorn: 0, lastWorn: null, createdAt: fsNow(),
    };
    fsListB(s.outfits, userId).push(outfit);
    saveFashionState();
    return { ok: true, result: { outfit } };
  });

  registerLensAction("fashion", "outfit-list", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    let outfits = [...(s.outfits.get(userId) || [])];
    if (params.occasion) outfits = outfits.filter((o) => o.occasion === String(params.occasion).toLowerCase());
    const itemName = new Map((s.items.get(userId) || []).map((i) => [i.id, i.name]));
    outfits = outfits.map((o) => ({
      ...o,
      itemNames: o.itemIds.map((id) => itemName.get(id)).filter(Boolean),
    }));
    return { ok: true, result: { outfits, count: outfits.length } };
  });

  registerLensAction("fashion", "outfit-detail", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const outfit = findOutfit(s, userId, params.id);
    if (!outfit) return { ok: false, error: "outfit not found" };
    const items = outfit.itemIds.map((id) => findItem(s, userId, id)).filter(Boolean).map(itemView);
    return {
      ok: true,
      result: {
        outfit, items,
        layout: outfitLayoutView(outfit),
        totalCost: Math.round(items.reduce((a, i) => a + fsNum(i.cost), 0) * 100) / 100,
      },
    };
  });

  registerLensAction("fashion", "outfit-delete", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const arr = s.outfits.get(userId) || [];
    const i = arr.findIndex((o) => o.id === params.id);
    if (i < 0) return { ok: false, error: "outfit not found" };
    arr.splice(i, 1);
    // FIX-fashion-003: same cascade as item-delete — the outfit's
    // wear-log entries go with it.
    const log = s.wearLog.get(userId) || [];
    const kept = log.filter((w) => w.outfitId !== params.id);
    const removedWearLogs = log.length - kept.length;
    if (removedWearLogs > 0) s.wearLog.set(userId, kept);
    saveFashionState();
    return { ok: true, result: { deleted: params.id, removedWearLogs } };
  });

  // FIX-fashion-005: outfits had create/list/detail/delete/wear but no
  // update — a typo'd outfit name was uncorrectable. Mirrors
  // moodboard-update's shape and outfit-create's validation.
  registerLensAction("fashion", "outfit-update", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const outfit = findOutfit(s, userId, params.id);
    if (!outfit) return { ok: false, error: "outfit not found" };
    const nameS = fsStrict(params.name, 120, "Outfit name");
    const occS = fsEnum(params.occasion, FS_OCCASIONS, "Occasion");
    const seaS = fsEnum(params.season, FS_SEASONS, "Season");
    const idsS = params.itemIds === undefined ? { value: undefined }
      : fsIdList(params.itemIds, "Outfit pieces", (id) => !!findItem(s, userId, id));
    const err = fsFirstErr(nameS, occS, seaS, idsS);
    if (err) return { ok: false, error: err };
    if (params.name != null && !nameS.value) return { ok: false, error: "outfit name cannot be empty" };
    if (params.name != null) outfit.name = nameS.value;
    if (occS.value) outfit.occasion = occS.value;
    if (seaS.value) outfit.season = seaS.value;
    if (idsS.value) outfit.itemIds = idsS.value;
    saveFashionState();
    return { ok: true, result: { outfit } };
  });

  registerLensAction("fashion", "outfit-wear", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const outfit = findOutfit(s, userId, params.id);
    if (!outfit) return { ok: false, error: "outfit not found" };
    const dateS = fsWearDate(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const date = dateS.value;
    const pieces = outfit.itemIds.map((id) => findItem(s, userId, id)).filter(Boolean);
    const blocked = fsBlockedWear(pieces);
    if (blocked.length) return { ok: false, error: `Cannot wear ${outfit.name}: ${blocked.map((i) => `${i.name} is ${i.laundryStatus === "at_cleaner" ? "at the cleaner" : "lent out"}`).join(", ")}. Mark it back first.` };
    if ((s.wearLog.get(userId) || []).some((w) => w.outfitId === outfit.id && w.date === date))
      {return { ok: true, result: { deduped: true, outfit, note: `${outfit.name} already logged worn on ${date} — counts unchanged.` } };}
    outfit.timesWorn += 1;
    outfit.lastWorn = [outfit.lastWorn, date].filter(Boolean).sort().pop();
    for (const item of pieces) { item.timesWorn += 1; item.lastWorn = [item.lastWorn, date].filter(Boolean).sort().pop(); }
    fsListB(s.wearLog, userId).push({ id: fsId("wl"), itemId: null, outfitId: outfit.id, date, at: fsNow() });
    saveFashionState();
    return { ok: true, result: { deduped: false, outfit } };
  });

  // ── Outfit collage canvas — drag/resize layout (Wave 4 #171) ────────
  // Whering "Dress Me" parity gap (docs/lens-specs/fashion-capability-map.md
  // item 5: "Visual drag-and-resize outfit collage canvas"). The outfit's
  // itemIds have always been real closet items; the missing piece was
  // genuine SPATIAL arrangement — dragging/resizing each garment on a
  // canvas, not just picking it into a flat tag list. Mirrors the
  // moodboard's per-pin x/y pattern (see MOODBOARD_CANVAS_MAX below): an
  // outfit's `layout` array holds one {itemId, x, y, scale} entry per item
  // that has been EXPLICITLY positioned by the user. Items with no entry
  // yet get a deterministic non-overlapping cascade default computed on
  // read (outfitLayoutView) — never persisted until the user actually
  // drags or resizes something, so an untouched outfit's layout is never
  // fabricated storage, only a display-time computation.
  const OUTFIT_CANVAS_MAX = 640;
  const OUTFIT_SCALE_MIN = 0.5;
  const OUTFIT_SCALE_MAX = 2.0;
  const outfitClampPos = (n) => Math.max(0, Math.min(OUTFIT_CANVAS_MAX, Math.round(Number(n) || 0)));
  const outfitClampScale = (n) => Math.max(OUTFIT_SCALE_MIN, Math.min(OUTFIT_SCALE_MAX, Number(n) || 1));
  // Same cascade shape as the moodboard default (idx*step mod
  // (MAX-cardSize), row-wrap every N items) — tuned to the smaller outfit
  // canvas and a typical 4-8 item outfit instead of a many-pin moodboard.
  function outfitDefaultPos(idx) {
    return {
      x: (idx * 70) % (OUTFIT_CANVAS_MAX - 140),
      y: Math.floor(idx / 8) * 160,
    };
  }
  // Merges saved layout entries with computed defaults for any item that
  // hasn't been positioned yet, so callers always get a full,
  // non-overlapping arrangement — even before the first drag ever happens.
  function outfitLayoutView(outfit) {
    const saved = Array.isArray(outfit.layout) ? outfit.layout : [];
    return outfit.itemIds.map((itemId, idx) => {
      const entry = saved.find((l) => l.itemId === itemId);
      if (entry) return { itemId, x: entry.x, y: entry.y, scale: entry.scale ?? 1, custom: true };
      const d = outfitDefaultPos(idx);
      return { itemId, x: d.x, y: d.y, scale: 1, custom: false };
    });
  }

  registerLensAction("fashion", "outfit-set-item-position", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const outfit = findOutfit(s, userId, params.id);
    if (!outfit) return { ok: false, error: "outfit not found" };
    const posErr = fsFirstErr(fsStrictNum(params.x, "X position", { min: -Infinity }), fsStrictNum(params.y, "Y position", { min: -Infinity }),
      fsStrictNum(params.scale, "Scale", { min: 0.01 }));
    if (posErr) return { ok: false, error: posErr };
    const itemId = typeof params.itemId === "string" ? params.itemId : "";
    const itemIdx = outfit.itemIds.indexOf(itemId);
    if (itemIdx < 0) return { ok: false, error: "item is not part of this outfit" };
    if (!Array.isArray(outfit.layout)) outfit.layout = [];
    const existing = outfit.layout.find((l) => l.itemId === itemId);
    // Partial updates are honored — a pure resize call (scale only) must
    // not stomp the item's current x/y back to a default, and a pure drag
    // call (x/y only) must not reset scale to 1.
    const fallback = existing || { ...outfitDefaultPos(itemIdx), scale: 1 };
    const x = params.x != null ? outfitClampPos(params.x) : outfitClampPos(fallback.x);
    const y = params.y != null ? outfitClampPos(params.y) : outfitClampPos(fallback.y);
    const scale = params.scale != null ? outfitClampScale(params.scale) : outfitClampScale(fallback.scale);
    const entry = { itemId, x, y, scale };
    const i = outfit.layout.findIndex((l) => l.itemId === itemId);
    if (i >= 0) outfit.layout[i] = entry; else outfit.layout.push(entry);
    saveFashionState();
    return { ok: true, result: { outfitId: outfit.id, item: entry, layout: outfitLayoutView(outfit) } };
  });

  // ── Wear calendar ───────────────────────────────────────────────────
  registerLensAction("fashion", "calendar-log", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const dateS = fsWearDate(params.date, { required: true });
    if (dateS.error) return { ok: false, error: dateS.error };
    const date = dateS.value;
    if (params.outfitId && params.itemId) return { ok: false, error: "Log a piece or an outfit, not both — nothing was changed." };
    let entry;
    if (params.outfitId) {
      const outfit = findOutfit(s, userId, params.outfitId);
      if (!outfit) return { ok: false, error: "outfit not found" };
      const pieces = outfit.itemIds.map((id) => findItem(s, userId, id)).filter(Boolean);
      const blocked = fsBlockedWear(pieces);
      if (blocked.length) return { ok: false, error: `Cannot wear ${outfit.name}: ${blocked.map((i) => `${i.name} is ${i.laundryStatus === "at_cleaner" ? "at the cleaner" : "lent out"}`).join(", ")}. Mark it back first.` };
      if ((s.wearLog.get(userId) || []).some((w) => w.outfitId === outfit.id && w.date === date))
        {return { ok: true, result: { deduped: true, note: `${outfit.name} already logged worn on ${date} — counts unchanged.` } };}
      outfit.timesWorn += 1; outfit.lastWorn = [outfit.lastWorn, date].filter(Boolean).sort().pop();
      for (const item of pieces) { item.timesWorn += 1; item.lastWorn = [item.lastWorn, date].filter(Boolean).sort().pop(); }
      entry = { id: fsId("wl"), itemId: null, outfitId: outfit.id, date, at: fsNow() };
    } else if (params.itemId) {
      const item = findItem(s, userId, params.itemId);
      if (!item) return { ok: false, error: "item not found" };
      if (fsBlockedWear([item]).length)
        {return { ok: false, error: `${item.name} is ${item.laundryStatus === "at_cleaner" ? "at the cleaner" : "lent out"} — mark it back before wearing.` };}
      if ((s.wearLog.get(userId) || []).some((w) => w.itemId === item.id && w.date === date))
        {return { ok: true, result: { deduped: true, note: `${item.name} already logged worn on ${date} — counts unchanged.` } };}
      item.timesWorn += 1; item.lastWorn = [item.lastWorn, date].filter(Boolean).sort().pop();
      entry = { id: fsId("wl"), itemId: item.id, outfitId: null, date, at: fsNow() };
    } else {
      return { ok: false, error: "itemId or outfitId required" };
    }
    fsListB(s.wearLog, userId).push(entry);
    saveFashionState();
    return { ok: true, result: { deduped: false, entry } };
  });

  registerLensAction("fashion", "calendar-view", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const month = fsClean(params.month, 7) || fsDay(fsNow()).slice(0, 7);
    const itemName = new Map((s.items.get(userId) || []).map((i) => [i.id, i.name]));
    const outfitName = new Map((s.outfits.get(userId) || []).map((o) => [o.id, o.name]));
    const entries = (s.wearLog.get(userId) || [])
      .filter((w) => String(w.date).startsWith(month))
      .map((w) => ({
        id: w.id,
        date: w.date,
        label: w.outfitId ? (outfitName.get(w.outfitId) || "(outfit)") : (itemName.get(w.itemId) || "(item)"),
        kind: w.outfitId ? "outfit" : "item",
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { ok: true, result: { month, entries, daysLogged: new Set(entries.map((e) => e.date)).size } };
  });

  // FIX-fashion-002: a single wear-log entry can be removed (the
  // calendar rows previously had no delete at all).
  registerLensAction("fashion", "calendar-delete", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const log = s.wearLog.get(userId) || [];
    const i = log.findIndex((w) => w.id === params.id);
    if (i < 0) return { ok: false, error: "wear log entry not found" };
    log.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });

  // FIX-fashion-005: a wear-log entry could be deleted but never edited,
  // so correcting a mistyped date meant delete + re-log. The entry's date
  // is editable in place; the target's lastWorn is recomputed from the
  // log afterwards so the derived field stays truthful after the move.
  registerLensAction("fashion", "calendar-update", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const dateS = fsWearDate(params.date, { required: true });
    if (dateS.error) return { ok: false, error: dateS.error };
    const date = dateS.value;
    const log = s.wearLog.get(userId) || [];
    const entry = log.find((w) => w.id === params.id);
    if (!entry) return { ok: false, error: "wear log entry not found" };
    if (log.some((w) => w !== entry && w.date === date
      && ((entry.itemId && w.itemId === entry.itemId) || (entry.outfitId && w.outfitId === entry.outfitId))))
      {return { ok: false, error: "That wear is already logged on that date — nothing was changed." };}
    entry.date = date;
    const lastWornOf = (pred) => log.filter(pred).map((w) => w.date).sort().pop() || null;
    if (entry.itemId) {
      const item = findItem(s, userId, entry.itemId);
      if (item) {item.lastWorn = lastWornOf((w) => w.itemId === entry.itemId
        || (w.outfitId && (findOutfit(s, userId, w.outfitId)?.itemIds || []).includes(entry.itemId)));}
    }
    if (entry.outfitId) {
      const outfit = findOutfit(s, userId, entry.outfitId);
      if (outfit) {
        outfit.lastWorn = lastWornOf((w) => w.outfitId === entry.outfitId);
        for (const id of outfit.itemIds) {
          const item = findItem(s, userId, id);
          if (item) {item.lastWorn = lastWornOf((w) => w.itemId === id
            || (w.outfitId && (findOutfit(s, userId, w.outfitId)?.itemIds || []).includes(id)));}
        }
      }
    }
    saveFashionState();
    return { ok: true, result: { entry } };
  });

  // ── Packing lists ───────────────────────────────────────────────────
  registerLensAction("fashion", "packing-create", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const nameS = fsStrict(params.name, 120, "Packing list name");
    const destS = fsStrict(params.destination, 120, "Destination");
    const packErr = fsFirstErr(nameS, destS);
    if (packErr) return { ok: false, error: packErr };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "packing list name required" };
    const list = {
      id: fsId("pk"), name,
      destination: destS.value || null,
      itemIds: [], createdAt: fsNow(),
    };
    fsListB(s.packing, fsAid(ctx)).push(list);
    saveFashionState();
    return { ok: true, result: { packingList: list } };
  });

  // FIX-fashion-002: a packing list can be deleted whole (previously
  // items could be removed but the list itself could not).
  registerLensAction("fashion", "packing-delete", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const arr = s.packing.get(userId) || [];
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "packing list not found" };
    arr.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("fashion", "packing-list", (ctx, _a, _params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const lists = (s.packing.get(fsAid(ctx)) || []).map((p) => ({ ...p, itemCount: p.itemIds.length }));
    return { ok: true, result: { packingLists: lists, count: lists.length } };
  });

  // FIX-fashion-005: packing lists had create/list/add-item/detail but
  // no update. Validation mirrors packing-create.
  registerLensAction("fashion", "packing-update", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = (s.packing.get(fsAid(ctx)) || []).find((p) => p.id === params.id);
    if (!list) return { ok: false, error: "packing list not found" };
    const nameS = fsStrict(params.name, 120, "Packing list name");
    const destS = fsStrict(params.destination, 120, "Destination");
    const packErr = fsFirstErr(nameS, destS);
    if (packErr) return { ok: false, error: packErr };
    if (params.name != null) {
      if (!nameS.value) return { ok: false, error: "packing list name cannot be empty" };
      list.name = nameS.value;
    }
    if (params.destination != null) list.destination = destS.value || null;
    saveFashionState();
    return { ok: true, result: { packingList: list } };
  });

  registerLensAction("fashion", "packing-add-item", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const list = (s.packing.get(userId) || []).find((p) => p.id === params.packingId);
    if (!list) return { ok: false, error: "packing list not found" };
    if (!findItem(s, userId, params.itemId)) return { ok: false, error: "item not found" };
    const rmS = fsStrictBool(params.remove, "Remove");
    if (rmS.error) return { ok: false, error: rmS.error };
    if (params.remove === true) list.itemIds = list.itemIds.filter((id) => id !== params.itemId);
    else if (!list.itemIds.includes(params.itemId)) list.itemIds.push(String(params.itemId));
    saveFashionState();
    return { ok: true, result: { packingId: list.id, itemCount: list.itemIds.length } };
  });

  registerLensAction("fashion", "packing-detail", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const list = (s.packing.get(userId) || []).find((p) => p.id === params.id);
    if (!list) return { ok: false, error: "packing list not found" };
    const items = list.itemIds.map((id) => findItem(s, userId, id)).filter(Boolean).map(itemView);
    return { ok: true, result: { packingList: list, items } };
  });

  // ── Lookbooks ───────────────────────────────────────────────────────
  registerLensAction("fashion", "lookbook-create", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const nameS = fsStrict(params.name, 120, "Lookbook name");
    const idsS = fsIdList(params.outfitIds, "Lookbook outfits", (id) => !!findOutfit(s, userId, id));
    const lbErr = fsFirstErr(nameS, idsS);
    if (lbErr) return { ok: false, error: lbErr };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "lookbook name required" };
    const outfitIds = idsS.value;
    const lookbook = { id: fsId("lb"), name, outfitIds, createdAt: fsNow() };
    fsListB(s.lookbooks, userId).push(lookbook);
    saveFashionState();
    return { ok: true, result: { lookbook } };
  });

  registerLensAction("fashion", "lookbook-list", (ctx, _a, _params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const lookbooks = (s.lookbooks.get(fsAid(ctx)) || []).map((l) => ({ ...l, outfitCount: l.outfitIds.length }));
    return { ok: true, result: { lookbooks, count: lookbooks.length } };
  });

  registerLensAction("fashion", "lookbook-add-outfit", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const lb = (s.lookbooks.get(userId) || []).find((l) => l.id === params.lookbookId);
    if (!lb) return { ok: false, error: "lookbook not found" };
    if (!findOutfit(s, userId, params.outfitId)) return { ok: false, error: "outfit not found" };
    const rmS = fsStrictBool(params.remove, "Remove");
    if (rmS.error) return { ok: false, error: rmS.error };
    if (params.remove === true) lb.outfitIds = lb.outfitIds.filter((id) => id !== params.outfitId);
    else if (!lb.outfitIds.includes(params.outfitId)) lb.outfitIds.push(String(params.outfitId));
    saveFashionState();
    return { ok: true, result: { lookbookId: lb.id, outfitCount: lb.outfitIds.length } };
  });

  // ── Analytics ───────────────────────────────────────────────────────
  registerLensAction("fashion", "closet-stats", (ctx, _a, _params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const items = (s.items.get(userId) || []).filter((i) => !i.archived);
    const byCategory = {};
    let totalValue = 0, totalWears = 0, neverWorn = 0;
    for (const i of items) {
      byCategory[i.category] = (byCategory[i.category] || 0) + 1;
      totalValue += fsNum(i.cost);
      totalWears += i.timesWorn;
      if (i.timesWorn === 0) neverWorn++;
    }
    const worn = items.filter((i) => i.timesWorn > 0);
    const avgCpw = worn.length
      ? Math.round((worn.reduce((a, i) => a + i.cost / i.timesWorn, 0) / worn.length) * 100) / 100 : null;
    return {
      ok: true,
      result: {
        items: items.length,
        outfits: (s.outfits.get(userId) || []).length,
        byCategory,
        totalValue: Math.round(totalValue * 100) / 100,
        totalWears,
        neverWorn,
        avgCostPerWear: avgCpw,
      },
    };
  });

  registerLensAction("fashion", "wear-insights", (ctx, _a, _params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const items = (s.items.get(fsAid(ctx)) || []).filter((i) => !i.archived).map(itemView);
    const worn = items.filter((i) => i.timesWorn > 0);
    const sortByWorn = [...items].sort((a, b) => b.timesWorn - a.timesWorn);
    const sortByCpw = [...worn].sort((a, b) => (a.costPerWear ?? 0) - (b.costPerWear ?? 0));
    return {
      ok: true,
      result: {
        mostWorn: sortByWorn.slice(0, 5).map((i) => ({ name: i.name, timesWorn: i.timesWorn })),
        bestValue: sortByCpw.slice(0, 5).map((i) => ({ name: i.name, costPerWear: i.costPerWear })),
        neverWorn: items.filter((i) => i.timesWorn === 0).map((i) => ({ name: i.name, cost: i.cost })),
        deadStock: items.filter((i) => i.timesWorn === 0).length,
      },
    };
  });

  registerLensAction("fashion", "fashion-dashboard", (ctx, _a, _params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const items = (s.items.get(userId) || []).filter((i) => !i.archived);
    const month = fsDay(fsNow()).slice(0, 7);
    const wornThisMonth = (s.wearLog.get(userId) || []).filter((w) => String(w.date).startsWith(month)).length;
    return {
      ok: true,
      result: {
        items: items.length,
        outfits: (s.outfits.get(userId) || []).length,
        lookbooks: (s.lookbooks.get(userId) || []).length,
        packingLists: (s.packing.get(userId) || []).length,
        wornThisMonth,
        closetValue: Math.round(items.reduce((a, i) => a + fsNum(i.cost), 0) * 100) / 100,
        neverWorn: items.filter((i) => i.timesWorn === 0).length,
      },
    };
  });

  // ════════════════════════════════════════════════════════════════════
  //  2026 PARITY BACKLOG — Whering / Stylebook feature gaps
  // ════════════════════════════════════════════════════════════════════

  function getFashionStateExt() {
    const s = getFashionState();
    if (!s) return null;
    for (const k of ["styleProfiles", "challenges", "capsules", "wishlist", "moodboards"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    if (!Array.isArray(s.communityPosts)) s.communityPosts = [];
    return s;
  }

  // ── [M] Auto background-removal on item photos ──────────────────────
  // Calls the keyless rembg-style processor at remove.bg-compatible
  // endpoint when configured; otherwise records the request so the UI
  // can fall back to a CSS flat-lay mask. No fabricated image data.
  registerLensAction("fashion", "item-remove-bg", async (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const item = findItem(s, userId, params.id);
    if (!item) return { ok: false, error: "item not found" };
    const sourceUrl = fsClean(params.imageUrl || item.photo, 500);
    if (!sourceUrl) return { ok: false, error: "item has no photo to process" };
    const apiKey = process.env.REMOVEBG_API_KEY;
    if (!apiKey) {
      // No external key — flag the photo for a client-side CSS flat-lay
      // mask so the UI still gets Whering's flat-lay look without faking
      // a processed image.
      item.bgRemoved = false;
      item.bgRemovalMode = "css-mask";
      item.photo = sourceUrl;
      saveFashionState();
      return {
        ok: true,
        result: {
          item: itemView(item), processed: false, mode: "css-mask",
          note: "Set REMOVEBG_API_KEY for true cutout; UI applies a flat-lay mask meanwhile.",
        },
      };
    }
    try {
      const r = await fetch("https://api.remove.bg/v1.0/removebg", {
        method: "POST",
        headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ image_url: sourceUrl, size: "auto", format: "png" }),
      });
      if (!r.ok) {
        // KEY-SWEEP (b): Remove.bg refusals carry an errors[] array with a
        // title and detail (insufficient credits, unsupported image, ...).
        // Surface them instead of a bare status that reads as a key problem.
        let detail = "";
        try {
          const body = await r.json();
          const first = Array.isArray(body?.errors) ? body.errors[0] : null;
          detail = String([first?.title, first?.detail].filter(Boolean).join(" — ") || body?.error || "").trim();
        } catch { /* non-JSON refusal body — the status alone is the truth */ }
        return { ok: false, error: detail ? `remove.bg ${r.status}: ${detail}` : `remove.bg ${r.status}` };
      }
      const buf = Buffer.from(await r.arrayBuffer());
      const dataUrl = `data:image/png;base64,${buf.toString("base64")}`;
      item.photo = dataUrl;
      item.bgRemoved = true;
      item.bgRemovalMode = "removebg";
      saveFashionState();
      return { ok: true, result: { item: itemView(item), processed: true, mode: "removebg" } };
    } catch (e) {
      return { ok: false, error: `remove.bg unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── [S] Calendar weather integration ────────────────────────────────
  // Pulls real current + daily forecast from Open-Meteo (free, keyless).
  function weatherKindFromCode(code) {
    if (code === 0) return "clear";
    if (code <= 3) return "cloudy";
    if (code >= 45 && code <= 48) return "fog";
    if (code >= 51 && code <= 67) return "rain";
    if (code >= 71 && code <= 77) return "snow";
    if (code >= 80 && code <= 82) return "rain";
    if (code >= 85 && code <= 86) return "snow";
    if (code >= 95) return "storm";
    return "cloudy";
  }
  registerLensAction("fashion", "weather-forecast", async (ctx, _a, params = {}) => {
    const lat = typeof params.lat === "number" ? params.lat : NaN;
    const lon = typeof params.lon === "number" ? params.lon : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return { ok: false, error: "lat and lon required" };
    }
    try {
      const data = await openMeteoJson({ lat, lon, params: {
        current: "temperature_2m,weather_code,precipitation",
        daily: "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max",
        temperature_unit: "celsius", forecast_days: 7, timezone: "auto",
      } });
      const cur = data?.current || {};
      const d = data?.daily || {};
      const days = (d.time || []).map((date, i) => ({
        date,
        tempMax: d.temperature_2m_max?.[i] ?? null,
        tempMin: d.temperature_2m_min?.[i] ?? null,
        kind: weatherKindFromCode(d.weather_code?.[i]),
        precipChance: d.precipitation_probability_max?.[i] ?? null,
      }));
      return {
        ok: true,
        result: {
          current: {
            temp: cur.temperature_2m ?? null,
            kind: weatherKindFromCode(cur.weather_code),
            precipitation: cur.precipitation ?? null,
          },
          days,
          source: "open-meteo",
        },
      };
    } catch (e) {
      return { ok: false, error: `open-meteo unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── [M] AI outfit generation by weather / occasion ──────────────────
  // Scores the user's real wardrobe against a weather profile + occasion
  // and assembles complete head-to-toe looks. Pure computation over the
  // user's own items — nothing fabricated.
  function weatherWarmthBand(temp) {
    if (temp == null) return "mild";
    if (temp <= 4) return "cold";
    if (temp <= 14) return "cool";
    if (temp <= 24) return "mild";
    return "warm";
  }
  const SEASON_FOR_BAND = { cold: "winter", cool: "fall", mild: "spring", warm: "summer" };
  const OCCASION_CATEGORY_BOOST = {
    formal: { dress: 3, top: 1, bottom: 1, shoes: 2, outerwear: 1, accessory: 1 },
    work: { top: 2, bottom: 2, shoes: 2, outerwear: 1, dress: 1, accessory: 1 },
    casual: { top: 2, bottom: 2, shoes: 1, accessory: 1, activewear: 1, dress: 1, outerwear: 1 },
    workout: { activewear: 4, shoes: 2, top: 1, bottom: 1 },
    date: { dress: 3, top: 2, bottom: 1, shoes: 2, accessory: 2, outerwear: 1 },
    travel: { top: 2, bottom: 2, shoes: 2, outerwear: 2, accessory: 1 },
  };
  registerLensAction("fashion", "ai-outfit-generate", (ctx, _a, params = {}) => {
  try {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const items = (s.items.get(userId) || []).filter((i) => !i.archived);
    if (items.length === 0) {
      return { ok: true, result: { outfits: [], note: "Add wardrobe items to generate outfits." } };
    }
    const occS = fsEnum(params.occasion, FS_OCCASIONS, "Occasion");
    const kindS = fsEnum(params.weatherKind, FS_WEATHER_KINDS, "Weather kind");
    const tempS = fsStrictNum(params.temp, "Temperature", { min: -60, max: 60 });
    const countS = fsStrictNum(params.count, "Count", { min: 1, max: 5, integer: true });
    const aiErr = fsFirstErr(occS, kindS, tempS, countS);
    if (aiErr) return { ok: false, error: aiErr };
    const occasion = occS.value || "casual";
    const temp = tempS.value ?? null;
    const weatherKind = kindS.value || "clear";
    const band = weatherWarmthBand(temp);
    const targetSeason = SEASON_FOR_BAND[band] || "spring";
    const boost = OCCASION_CATEGORY_BOOST[occasion] || OCCASION_CATEGORY_BOOST.casual;
    const styleProfile = s.styleProfiles.get(userId) || null;
    const preferredColors = new Set((styleProfile?.colors || []).map((c) => String(c).toLowerCase()));

    function scoreItem(it) {
      let score = (boost[it.category] || 0.5);
      if (it.season === targetSeason || it.season === "all") score += 1.5;
      else score -= 1;
      if (preferredColors.size && it.color && preferredColors.has(it.color)) score += 1.2;
      // Reward under-worn pieces to keep rotation fresh.
      score += Math.max(0, 1.5 - it.timesWorn * 0.15);
      return score;
    }
    const ranked = items.map((it) => ({ it, score: scoreItem(it) }))
      .sort((a, b) => b.score - a.score);
    const byCat = (cat) => ranked.filter((r) => r.it.category === cat).map((r) => r.it);

    const outfits = [];
    const wantOuter = band === "cold" || band === "cool" || weatherKind === "rain" || weatherKind === "snow";
    const dresses = byCat("dress");
    const tops = byCat("top");
    const bottoms = byCat("bottom");
    const shoes = byCat("shoes");
    const outer = byCat("outerwear");
    const accessories = byCat("accessory");
    const activewear = byCat("activewear");
    const maxLooks = countS.value ?? 3;

    for (let i = 0; i < maxLooks; i++) {
      const pieces = [];
      if (occasion === "workout" && activewear.length) {
        const aw = activewear[i % activewear.length];
        if (aw) pieces.push(aw);
        const aw2 = activewear[(i + 1) % activewear.length];
        if (aw2 && aw2 !== aw) pieces.push(aw2);
      } else if (dresses.length && (occasion === "formal" || occasion === "date" || i % 2 === 0)) {
        pieces.push(dresses[i % dresses.length]);
      } else {
        if (tops.length) pieces.push(tops[i % tops.length]);
        if (bottoms.length) pieces.push(bottoms[i % bottoms.length]);
      }
      if (shoes.length) pieces.push(shoes[i % shoes.length]);
      if (wantOuter && outer.length) pieces.push(outer[i % outer.length]);
      if (accessories.length && (occasion === "formal" || occasion === "date")) {
        pieces.push(accessories[i % accessories.length]);
      }
      const uniq = [...new Map(pieces.filter(Boolean).map((p) => [p.id, p])).values()];
      if (uniq.length < 2) continue;
      const totalCost = Math.round(uniq.reduce((a, p) => a + fsNum(p.cost), 0) * 100) / 100;
      outfits.push({
        rank: i + 1,
        itemIds: uniq.map((p) => p.id),
        items: uniq.map((p) => ({ id: p.id, name: p.name, category: p.category, color: p.color })),
        totalCost,
        rationale: `${band} weather${weatherKind !== "clear" ? ` (${weatherKind})` : ""} · ${occasion} · season-matched to ${targetSeason}`,
      });
    }
    return {
      ok: true,
      result: {
        occasion, weatherBand: band, weatherKind, targetSeason,
        outfits,
        wardrobeSize: items.length,
        note: outfits.length === 0 ? "Not enough variety — add more categories." : undefined,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [M] Style profile quiz → personalized recommendations ───────────
  const STYLE_QUIZ = [
    { id: "vibe", question: "Which best describes your everyday vibe?",
      options: [
        { value: "minimal", label: "Clean & minimal" },
        { value: "classic", label: "Timeless & classic" },
        { value: "trendy", label: "Trend-forward" },
        { value: "bold", label: "Bold & expressive" },
        { value: "cozy", label: "Relaxed & cozy" },
      ] },
    { id: "palette", question: "Your go-to colour palette?",
      options: [
        { value: "neutral", label: "Neutrals (black, beige, grey)" },
        { value: "earthy", label: "Earth tones" },
        { value: "bright", label: "Bright & saturated" },
        { value: "pastel", label: "Soft pastels" },
        { value: "mono", label: "Monochrome" },
      ] },
    { id: "fit", question: "Preferred silhouette?",
      options: [
        { value: "fitted", label: "Tailored & fitted" },
        { value: "relaxed", label: "Loose & relaxed" },
        { value: "structured", label: "Structured" },
        { value: "flowy", label: "Soft & flowy" },
      ] },
    { id: "spend", question: "How do you shop?",
      options: [
        { value: "investment", label: "Few investment pieces" },
        { value: "balanced", label: "A balanced mix" },
        { value: "frequent", label: "Frequent affordable buys" },
        { value: "thrift", label: "Mostly secondhand / thrift" },
      ] },
    { id: "priority", question: "What matters most in your wardrobe?",
      options: [
        { value: "versatility", label: "Versatility" },
        { value: "comfort", label: "Comfort" },
        { value: "statement", label: "Making a statement" },
        { value: "sustainability", label: "Sustainability" },
      ] },
  ];
  const PALETTE_COLORS = {
    neutral: ["black", "white", "beige", "grey", "navy"],
    earthy: ["olive", "brown", "rust", "cream", "khaki"],
    bright: ["red", "cobalt", "yellow", "emerald", "magenta"],
    pastel: ["blush", "lavender", "mint", "powder blue", "butter"],
    mono: ["black", "charcoal", "white", "grey"],
  };
  registerLensAction("fashion", "style-quiz-questions", (_ctx, _a, _params = {}) => {
    return { ok: true, result: { questions: STYLE_QUIZ } };
  });
  registerLensAction("fashion", "style-quiz-submit", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const answers = params.answers && typeof params.answers === "object" ? params.answers : {};
    const required = STYLE_QUIZ.map((q) => q.id);
    const missing = required.filter((q) => !answers[q]);
    if (missing.length) return { ok: false, error: `unanswered: ${missing.join(", ")}` };
    for (const q of STYLE_QUIZ) {
      const valid = q.options.map((o) => o.value);
      if (!valid.includes(String(answers[q.id]))) {
        return { ok: false, error: `invalid answer for ${q.id}` };
      }
    }
    const style = String(answers.vibe);
    const palette = String(answers.palette);
    const colors = PALETTE_COLORS[palette] || [];
    const profile = {
      style,
      palette,
      colors,
      fit: String(answers.fit),
      spend: String(answers.spend),
      priority: String(answers.priority),
      answers,
      updatedAt: fsNow(),
    };
    s.styleProfiles.set(userId, profile);

    // Personalised recommendations from the user's real closet gaps.
    const items = (s.items.get(userId) || []).filter((i) => !i.archived);
    const catCount = {};
    for (const it of items) catCount[it.category] = (catCount[it.category] || 0) + 1;
    const coreCats = ["top", "bottom", "shoes", "outerwear"];
    const recommendations = [];
    for (const c of coreCats) {
      if ((catCount[c] || 0) === 0) {
        recommendations.push({ type: "gap", category: c, reason: `No ${c} in your closet yet — a core ${style} wardrobe needs one.` });
      } else if ((catCount[c] || 0) < 2) {
        recommendations.push({ type: "thin", category: c, reason: `Only ${catCount[c]} ${c} — add variety for more outfits.` });
      }
    }
    const offPalette = items.filter((it) => it.color && colors.length && !colors.includes(it.color));
    if (offPalette.length && colors.length) {
      recommendations.push({
        type: "palette",
        reason: `${offPalette.length} item(s) sit outside your ${palette} palette — consider rehoming or styling around them.`,
      });
    }
    if (answers.priority === "sustainability" || answers.spend === "thrift") {
      const lowWear = items.filter((it) => it.timesWorn === 0);
      if (lowWear.length) {
        recommendations.push({ type: "sustainability", reason: `Wear or rehome ${lowWear.length} never-worn item(s) before buying new.` });
      }
    }
    saveFashionState();
    return { ok: true, result: { profile, recommendations } };
  });
  registerLensAction("fashion", "style-profile-get", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const profile = s.styleProfiles.get(fsAid(ctx)) || null;
    return { ok: true, result: { profile } };
  });

  // ── [S] Resale / declutter flagging + marketplace listing handoff ───
  const DECLUTTER_GRACE_DAYS = 30;
  registerLensAction("fashion", "declutter-suggestions", (ctx, _a, params = {}) => {
  try {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const items = (s.items.get(userId) || []).filter((i) => !i.archived);
    const monthsS = fsStrictNum(params.monthsUnworn, "Months unworn", { min: 1, max: 120, integer: true });
    if (monthsS.error) return { ok: false, error: monthsS.error };
    const monthsUnworn = monthsS.value ?? 6;
    const cutoff = new Date(Date.now() - monthsUnworn * 30 * 86400000).toISOString().slice(0, 10);
    // A piece added in the last 30 days hasn't had a chance to be worn, so
    // "never worn" and cost-per-wear say nothing about it yet. The walk saw
    // a coat added that day, worn once, offered up to sell for $144.
    const settledBy = new Date(Date.now() - DECLUTTER_GRACE_DAYS * 86400000).toISOString();
    const flagged = [];
    let tooNew = 0;
    for (const it of items) {
      if (it.createdAt && String(it.createdAt) > settledBy) { tooNew++; continue; }
      const reasons = [];
      if (it.timesWorn === 0) reasons.push("never worn");
      else if (it.lastWorn && it.lastWorn < cutoff) reasons.push(`not worn since ${it.lastWorn}`);
      const cpw = it.timesWorn > 0 ? it.cost / it.timesWorn : null;
      if (cpw != null && cpw >= 30) reasons.push("poor cost-per-wear");
      if (reasons.length === 0) continue;
      // Suggested resale value: depreciate by wear, floor at 15% of cost.
      const depreciation = Math.min(0.85, 0.15 + it.timesWorn * 0.05);
      const resaleEstimate = Math.round(Math.max(it.cost * 0.15, it.cost * (1 - depreciation)) * 100) / 100;
      flagged.push({
        id: it.id, name: it.name, category: it.category, brand: it.brand,
        cost: it.cost, timesWorn: it.timesWorn,
        reasons, resaleEstimate, listed: !!it.resaleListed,
      });
    }
    flagged.sort((a, b) => b.resaleEstimate - a.resaleEstimate);
    return {
      ok: true,
      result: {
        flagged, count: flagged.length, tooNew, graceDays: DECLUTTER_GRACE_DAYS,
        potentialResale: Math.round(flagged.reduce((a, f) => a + f.resaleEstimate, 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  registerLensAction("fashion", "resale-list-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const item = findItem(s, userId, params.id);
    if (!item) return { ok: false, error: "item not found" };
    const priceS = fsStrictNum(params.askingPrice, "Asking price", { min: 0.01, max: 1000000 });
    const chanS = fsEnum(params.channel, ["depop", "vinted", "poshmark", "ebay", "local"], "Channel");
    const condS = fsStrict(params.condition, 20, "Condition");
    const noteS = fsStrict(params.note, 300, "Note");
    const resaleErr = fsFirstErr(priceS, chanS, condS, noteS);
    if (resaleErr) return { ok: false, error: resaleErr };
    const askingPrice = priceS.value;
    if (!askingPrice) return { ok: false, error: "askingPrice required" };
    const channel = chanS.value || "depop";
    item.resaleListed = true;
    item.resaleListing = {
      askingPrice, channel,
      condition: condS.value || "good",
      note: noteS.value || null,
      listedAt: fsNow(),
    };
    item.condition = "donate"; // declutter intent — pulled from active rotation
    saveFashionState();
    return { ok: true, result: { item: itemView(item), listing: item.resaleListing } };
  });
  registerLensAction("fashion", "resale-unlist-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = findItem(s, fsAid(ctx), params.id);
    if (!item) return { ok: false, error: "item not found" };
    item.resaleListed = false;
    item.resaleListing = null;
    saveFashionState();
    return { ok: true, result: { item: itemView(item) } };
  });
  registerLensAction("fashion", "resale-listings", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const items = (s.items.get(fsAid(ctx)) || []).filter((i) => i.resaleListed && i.resaleListing);
    return {
      ok: true,
      result: {
        listings: items.map((i) => ({ id: i.id, name: i.name, category: i.category, ...i.resaleListing })),
        count: items.length,
        totalAsking: Math.round(items.reduce((a, i) => a + (i.resaleListing?.askingPrice || 0), 0) * 100) / 100,
      },
    };
  });

  // ── [M] Outfit social feed — likes / saves / community lookbooks ─────
  function communityPostView(p, userId) {
    // ownerId stays on the stored post for mine / friends / delete filters.
    // It is not a response field: social-feed, like, save, and share are
    // readable by every logged-in user.
    return {
      id: p.id,
      ownerLabel: p.ownerId === userId ? "You" : `Stylist ${String(p.ownerId).slice(-4)}`,
      caption: p.caption, occasion: p.occasion, season: p.season,
      // itemIds is a same-index companion to itemNames (added alongside
      // "clone item from a friend's closet" — fashion-capability-map.md
      // #16) so the UI can offer a real per-item clone action, not just a
      // display label. Older posts persisted before this field existed
      // have no itemIds — default to [] so clone honestly reports "not
      // part of this post" rather than crashing on undefined.
      itemNames: [...(p.itemNames || [])], itemIds: [...(p.itemIds || [])],
      photo: p.photo,
      likes: p.likedBy.length, saves: p.savedBy.length,
      likedByMe: p.likedBy.includes(userId),
      savedByMe: p.savedBy.includes(userId),
      mine: p.ownerId === userId,
      createdAt: p.createdAt,
    };
  }
  registerLensAction("fashion", "social-share-outfit", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const outfit = findOutfit(s, userId, params.outfitId);
    if (!outfit) return { ok: false, error: "outfit not found" };
    const capS = fsStrict(params.caption, 280, "Caption");
    const photoS = fsSafeRef(params.photo, "Photo", { image: true });
    const shareErr = fsFirstErr(capS, photoS);
    if (shareErr) return { ok: false, error: shareErr };
    const caption = capS.value || outfit.name;
    const existingPost = s.communityPosts.find((post) => post.ownerId === userId
      && post.outfitId === outfit.id && post.caption === caption && (post.photo || null) === (photoS.value || null));
    if (existingPost) return { ok: true, result: { post: communityPostView(existingPost, userId), deduped: true } };
    const itemName = new Map((s.items.get(userId) || []).map((i) => [i.id, i.name]));
    // Keep itemNames/itemIds strictly parallel (same filter, same order)
    // so a UI index-pairs them safely for the clone action.
    const sharedItems = outfit.itemIds
      .map((id) => ({ id, name: itemName.get(id) }))
      .filter((x) => x.name);
    const post = {
      id: fsId("fp"), ownerId: userId, outfitId: outfit.id,
      caption,
      occasion: outfit.occasion, season: outfit.season,
      itemNames: sharedItems.map((x) => x.name),
      itemIds: sharedItems.map((x) => x.id),
      photo: photoS.value || null,
      likedBy: [], savedBy: [], createdAt: fsNow(),
    };
    s.communityPosts.unshift(post);
    if (s.communityPosts.length > 2000) s.communityPosts.length = 2000;
    saveFashionState();
    return { ok: true, result: { post: communityPostView(post, userId) } };
  });
  registerLensAction("fashion", "social-feed", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    let posts = [...s.communityPosts];
    const sort = String(params.sort || "recent").toLowerCase();
    if (params.mine === true) posts = posts.filter((p) => p.ownerId === userId);
    if (params.savedOnly === true) posts = posts.filter((p) => p.savedBy.includes(userId));
    if (params.occasion) posts = posts.filter((p) => p.occasion === String(params.occasion).toLowerCase());
    // Friends-scoped feed (fashion-capability-map.md #16 — "Social feed is
    // global, not friends-scoped"). Piggybacks on Concord's real friend
    // graph (server/lib/friendships.js) exactly the way timeline.js's
    // friends-tier post-privacy gate already does — never a client-
    // supplied friend list. No db handle available (should not happen
    // outside a misconfigured caller) fails CLOSED to an honest empty
    // feed; it never silently falls back to showing everyone's posts.
    let friendsOnly = false;
    if (params.friendsOnly === true) {
      friendsOnly = true;
      const friendIds = ctx?.db ? new Set(listFriends(ctx.db, userId).map((f) => f.friendUserId)) : new Set();
      posts = posts.filter((p) => friendIds.has(p.ownerId));
    }
    if (sort === "popular") posts.sort((a, b) => (b.likedBy.length + b.savedBy.length) - (a.likedBy.length + a.savedBy.length));
    else posts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const limit = Math.max(1, Math.min(60, Math.round(Number(params.limit) || 30)));
    return {
      ok: true,
      result: { posts: posts.slice(0, limit).map((p) => communityPostView(p, userId)), count: posts.length, friendsOnly },
    };
  });
  registerLensAction("fashion", "social-like", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const post = s.communityPosts.find((p) => p.id === params.id);
    if (!post) return { ok: false, error: "post not found" };
    const i = post.likedBy.indexOf(userId);
    if (i >= 0) post.likedBy.splice(i, 1); else post.likedBy.push(userId);
    saveFashionState();
    return { ok: true, result: { post: communityPostView(post, userId) } };
  });
  registerLensAction("fashion", "social-save", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const post = s.communityPosts.find((p) => p.id === params.id);
    if (!post) return { ok: false, error: "post not found" };
    const i = post.savedBy.indexOf(userId);
    if (i >= 0) post.savedBy.splice(i, 1); else post.savedBy.push(userId);
    saveFashionState();
    return { ok: true, result: { post: communityPostView(post, userId) } };
  });
  registerLensAction("fashion", "social-delete", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const i = s.communityPosts.findIndex((p) => p.id === params.id && p.ownerId === userId);
    if (i < 0) return { ok: false, error: "post not found or not yours" };
    s.communityPosts.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── [E] Social clone — "clone this item straight into my closet" ────
  // Whering/Stylebook parity gap (fashion-capability-map.md #16, the
  // other half of the friends-scoped-feed gap above). The community feed
  // has no per-post privacy tier of its own — social-feed/social-like/
  // social-save all resolve a post purely by id, with no owner/visibility
  // check beyond "does it exist" — it's a real GLOBAL feed by design,
  // exactly per the capability-map's "give a real global community feed"
  // finding. So "is this item visible to the caller" mirrors that same
  // model rather than inventing a new permission tier: any post + item
  // still reachable through the existing feed can be cloned (the
  // globally-shared case). `viaFriend` below additionally records,
  // informationally only, whether the source is a confirmed friend via
  // the real friend graph — never used to grant or deny the clone itself.
  //
  // Cloning reuses buildWardrobeItem — the ONE shared item constructor
  // (see its header comment; already used by item-add and
  // wishlist-convert-to-item) — as its THIRD caller, so the result is a
  // genuine independent item in the caller's own closet: a fresh id,
  // fresh createdAt, timesWorn reset to 0, laundryStatus reset to
  // "clean". Nothing here mutates the friend's original item, and
  // nothing on the clone references it except the informational
  // `clonedFrom` provenance stamp (postId, itemId, and viaFriend, never
  // the source account's user id).
  registerLensAction("fashion", "social-clone-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const post = s.communityPosts.find((p) => p.id === params.postId);
    if (!post) return { ok: false, error: "post not found" };
    const itemId = String(params.itemId || "");
    if (!itemId || !(post.itemIds || []).includes(itemId)) {
      return { ok: false, error: "item was not part of this shared outfit" };
    }
    const sourceItem = findItem(s, post.ownerId, itemId);
    if (!sourceItem) return { ok: false, error: "item no longer exists in that closet" };
    const clone = buildWardrobeItem({
      name: sourceItem.name,
      category: sourceItem.category,
      brand: sourceItem.brand,
      color: sourceItem.color,
      season: sourceItem.season,
      cost: sourceItem.cost,
      photo: sourceItem.photo,
    });
    if (!clone) return { ok: false, error: "clone failed" };
    clone.clonedFrom = publicClonedFrom({
      postId: post.id,
      itemId: sourceItem.id,
      viaFriend: ctx?.db ? areFriends(ctx.db, post.ownerId, userId) : false,
    });
    fsListB(s.items, userId).push(clone);
    saveFashionState();
    return { ok: true, result: { item: itemView(clone) } };
  });

  // ── [S] Capsule-wardrobe planner + #30wears challenge tracking ──────
  registerLensAction("fashion", "capsule-create", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const nameS = fsStrict(params.name, 120, "Capsule name");
    const seaS = fsEnum(params.season, FS_SEASONS, "Season");
    const targetS = fsStrictNum(params.targetSize, "Capsule target size", { min: -Infinity, integer: true });
    const idsS = fsIdList(params.itemIds, "Capsule pieces", (id) => !!findItem(s, userId, id));
    const capErr = fsFirstErr(nameS, seaS, targetS, idsS);
    if (capErr) return { ok: false, error: capErr };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "capsule name required" };
    const targetSize = Math.max(5, Math.min(60, targetS.value ?? 33));
    if (idsS.value.length > targetSize) return { ok: false, error: `capsule holds at most ${targetSize} pieces — nothing was changed.` };
    const itemIds = idsS.value;
    const capsule = {
      id: fsId("cap"), name,
      season: seaS.value || "all",
      targetSize, itemIds, createdAt: fsNow(),
    };
    fsListB(s.capsules, userId).push(capsule);
    saveFashionState();
    return { ok: true, result: { capsule } };
  });
  registerLensAction("fashion", "capsule-list", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const itemName = new Map((s.items.get(userId) || []).map((i) => [i.id, i.name]));
    const capsules = (s.capsules.get(userId) || []).map((c) => ({
      ...c,
      itemNames: c.itemIds.map((id) => itemName.get(id)).filter(Boolean),
      filled: c.itemIds.length,
      pctFilled: Math.round((c.itemIds.length / c.targetSize) * 100),
    }));
    return { ok: true, result: { capsules, count: capsules.length } };
  });
  registerLensAction("fashion", "capsule-toggle-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const capsule = (s.capsules.get(userId) || []).find((c) => c.id === params.capsuleId);
    if (!capsule) return { ok: false, error: "capsule not found" };
    if (!findItem(s, userId, params.itemId)) return { ok: false, error: "item not found" };
    const i = capsule.itemIds.indexOf(String(params.itemId));
    if (i >= 0) capsule.itemIds.splice(i, 1);
    else if (capsule.itemIds.length >= capsule.targetSize) {
      return { ok: false, error: `capsule full (${capsule.targetSize} items)` };
    } else capsule.itemIds.push(String(params.itemId));
    saveFashionState();
    return { ok: true, result: { capsule, filled: capsule.itemIds.length } };
  });
  // FIX-fashion-005: capsules had create/list/toggle/delete but no
  // update. Validation mirrors capsule-create.
  registerLensAction("fashion", "capsule-update", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const capsule = (s.capsules.get(fsAid(ctx)) || []).find((c) => c.id === params.id);
    if (!capsule) return { ok: false, error: "capsule not found" };
    const nameS = fsStrict(params.name, 120, "Capsule name");
    const seaS = fsEnum(params.season, FS_SEASONS, "Season");
    const targetS = fsStrictNum(params.targetSize, "Capsule target size", { min: -Infinity, integer: true });
    const capErr = fsFirstErr(nameS, seaS, targetS);
    if (capErr) return { ok: false, error: capErr };
    if (params.name != null) {
      if (!nameS.value) return { ok: false, error: "capsule name cannot be empty" };
      capsule.name = nameS.value;
    }
    if (seaS.value) capsule.season = seaS.value;
    if (targetS.value != null) capsule.targetSize = Math.max(5, Math.min(60, targetS.value));
    saveFashionState();
    return { ok: true, result: { capsule } };
  });

  registerLensAction("fashion", "capsule-delete", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.capsules.get(fsAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "capsule not found" };
    arr.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });
  // #30wears challenge — tracks each enrolled item's progress to the
  // 30-wears sustainability pledge. Progress reads the real timesWorn.
  registerLensAction("fashion", "challenge-enroll", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const item = findItem(s, userId, params.itemId);
    if (!item) return { ok: false, error: "item not found" };
    const targetS = fsStrictNum(params.target, "Challenge target", { min: 1, max: 365, integer: true });
    if (targetS.error) return { ok: false, error: targetS.error };
    const target = targetS.value ?? 30;
    const list = fsListB(s.challenges, userId);
    if (list.some((c) => c.itemId === item.id)) return { ok: false, error: "item already enrolled" };
    const entry = {
      id: fsId("ch"), itemId: item.id, target,
      startWears: item.timesWorn, startedAt: fsNow(),
    };
    list.push(entry);
    saveFashionState();
    return { ok: true, result: { challenge: entry } };
  });
  registerLensAction("fashion", "challenge-unenroll", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.challenges.get(fsAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "challenge not found" };
    arr.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });
  registerLensAction("fashion", "challenge-list", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const list = (s.challenges.get(userId) || []).map((c) => {
      const item = findItem(s, userId, c.itemId);
      const wears = item ? item.timesWorn : c.startWears;
      const progress = Math.min(c.target, wears);
      return {
        id: c.id, itemId: c.itemId,
        itemName: item ? item.name : "(removed)",
        category: item ? item.category : null,
        target: c.target, wears, progress,
        pct: Math.round((progress / c.target) * 100),
        complete: progress >= c.target,
        startedAt: c.startedAt,
      };
    });
    const complete = list.filter((c) => c.complete).length;
    return {
      ok: true,
      result: { challenges: list, count: list.length, completed: complete },
    };
  });

  // ── [M] Wishlist — save desired external items (price/link/note) ────
  // Real per-user persistence (STATE.fashionLens.wishlist, the same
  // Map-per-user shape as items/outfits/capsules). The old page's
  // Wishlist tab was pure client-side useState with zero backend — this
  // closes that gap for real, including a "convert to closet item"
  // action that reuses buildWardrobeItem so a purchased wishlist item
  // becomes a real, first-class wardrobe item instead of a second,
  // parallel data shape.
  registerLensAction("fashion", "wishlist-add", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const nameS = fsStrict(params.name, 120, "Wishlist name");
    const priceS = fsStrictNum(params.price, "Target price");
    const linkS = fsSafeRef(params.link, "Link");
    const noteS = fsStrict(params.note, 300, "Note");
    const catS = fsEnum(params.category, CATEGORIES, "Category");
    const err = fsFirstErr(nameS, priceS, linkS, noteS, catS);
    if (err) return { ok: false, error: err };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "item name required" };
    const entry = {
      id: fsId("wsh"), name,
      price: priceS.value != null ? Math.round(priceS.value * 100) / 100 : null,
      link: linkS.value || null,
      note: noteS.value || null,
      category: catS.value || null,
      createdAt: fsNow(),
    };
    fsListB(s.wishlist, fsAid(ctx)).push(entry);
    saveFashionState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("fashion", "wishlist-list", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entries = [...(s.wishlist.get(fsAid(ctx)) || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const totalValue = Math.round(entries.reduce((a, w) => a + (w.price || 0), 0) * 100) / 100;
    return { ok: true, result: { wishlist: entries, count: entries.length, totalValue } };
  });

  registerLensAction("fashion", "wishlist-remove", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.wishlist.get(fsAid(ctx)) || [];
    const i = arr.findIndex((w) => w.id === params.id);
    if (i < 0) return { ok: false, error: "wishlist entry not found" };
    arr.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });

  // FIX-fashion-005: wishlist entries had add/list/remove/convert but
  // no update. Validation mirrors wishlist-add exactly.
  registerLensAction("fashion", "wishlist-update", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entry = (s.wishlist.get(fsAid(ctx)) || []).find((e) => e.id === params.id);
    if (!entry) return { ok: false, error: "wishlist entry not found" };
    const nameS = fsStrict(params.name, 120, "Wishlist name");
    const priceS = params.price === "" ? { value: null } : fsStrictNum(params.price, "Target price");
    const linkS = fsSafeRef(params.link, "Link");
    const noteS = fsStrict(params.note, 300, "Note");
    const catS = fsEnum(params.category, CATEGORIES, "Category");
    const err = fsFirstErr(nameS, priceS, linkS, noteS, catS);
    if (err) return { ok: false, error: err };
    if (params.name != null) {
      if (!nameS.value) return { ok: false, error: "item name cannot be empty" };
      entry.name = nameS.value;
    }
    if (params.price != null) entry.price = priceS.value != null ? Math.round(priceS.value * 100) / 100 : null;
    if (params.link != null) entry.link = linkS.value || null;
    if (params.note != null) entry.note = noteS.value || null;
    if (catS.value) entry.category = catS.value;
    saveFashionState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("fashion", "wishlist-convert-to-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const arr = s.wishlist.get(userId) || [];
    const idx = arr.findIndex((w) => w.id === params.id);
    if (idx < 0) return { ok: false, error: "wishlist entry not found" };
    const entry = arr[idx];
    const convErr = fsFirstErr(fsStrict(params.name, 200, "Piece name"), fsStrict(params.brand, 80, "Brand"),
      fsStrict(params.color, 40, "Colour"), fsSafeRef(params.photo, "Photo", { image: true }),
      fsEnum(params.category, CATEGORIES, "Category"),
      fsStrictNum(params.cost, "Cost", { min: -Infinity }));
    if (convErr) return { ok: false, error: convErr };
    const badConvert = firstBoundsFailure(
      checkTitle("name", entry.name),
      fsCostError(params.cost != null ? params.cost : entry.price),
    );
    if (badConvert) return badConvert;
    const item = buildWardrobeItem({
      name: params.name || entry.name,
      category: params.category || entry.category || "top",
      brand: params.brand,
      color: params.color,
      cost: params.cost != null ? params.cost : entry.price,
      photo: params.photo,
    });
    if (!item) return { ok: false, error: "item name required" };
    fsListB(s.items, userId).push(item);
    arr.splice(idx, 1);
    saveFashionState();
    return { ok: true, result: { item: itemView(item), removedWishlistId: entry.id } };
  });

  // ── [E] Moodboards — pin inspiration to a canvas ────────────────────
  // Whering/Stylebook parity gap (docs/lens-specs/fashion-capability-map.md
  // "No moodboards (pin inspiration to a canvas)"). Distinct from the
  // existing SaveAsDtuButton "save one item" capability: a moodboard is a
  // named board holding MANY pinned items, each an external image
  // reference + optional note + a simple x/y position on a bounded
  // virtual canvas. Real per-user persistence, same
  // STATE.fashionLens.moodboards Map-per-user shape as items/outfits/
  // wishlist/capsules — not client-side useState. Items are embedded
  // directly on their board (not referenced by id into a separate
  // top-level Map) because a pin is a freeform external reference, not a
  // link to another first-class entity the way a lookbook's outfitIds
  // are — so deleting a board can never leave a dangling item reference.
  const MOODBOARD_CANVAS_MAX = 1000;
  const findMoodboard = (s, userId, id) => (s.moodboards.get(userId) || []).find((b) => b.id === id) || null;
  // Honest validation: reject anything that isn't a real http(s) URL or an
  // inline data:image URI — never silently accept an empty/garbage pin.
  function isValidImageRef(v) {
    const cleaned = fsClean(v, 500);
    if (!cleaned) return null;
    return /^(https?:\/\/|data:image\/)/i.test(cleaned) ? cleaned : null;
  }
  function moodboardView(b) {
    return { ...b, itemCount: b.items.length };
  }

  registerLensAction("fashion", "moodboard-create", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const nameS = fsStrict(params.name, 120, "Moodboard name");
    if (nameS.error) return { ok: false, error: nameS.error };
    const name = nameS.value || "";
    if (!name) return { ok: false, error: "moodboard name required" };
    const board = {
      id: fsId("mb"), name, items: [],
      createdAt: fsNow(), updatedAt: fsNow(),
    };
    fsListB(s.moodboards, fsAid(ctx)).push(board);
    saveFashionState();
    return { ok: true, result: { moodboard: moodboardView(board) } };
  });

  registerLensAction("fashion", "moodboard-list", (ctx, _a, _params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const boards = [...(s.moodboards.get(fsAid(ctx)) || [])]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(moodboardView);
    return { ok: true, result: { moodboards: boards, count: boards.length } };
  });

  registerLensAction("fashion", "moodboard-update", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const board = findMoodboard(s, fsAid(ctx), params.id);
    if (!board) return { ok: false, error: "moodboard not found" };
    if (params.name != null) {
      const nameS = fsStrict(params.name, 120, "Moodboard name");
      if (nameS.error) return { ok: false, error: nameS.error };
      if (!nameS.value) return { ok: false, error: "moodboard name cannot be empty" };
      board.name = nameS.value;
    }
    board.updatedAt = fsNow();
    saveFashionState();
    return { ok: true, result: { moodboard: moodboardView(board) } };
  });

  registerLensAction("fashion", "moodboard-delete", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.moodboards.get(fsAid(ctx)) || [];
    const i = arr.findIndex((b) => b.id === params.id);
    if (i < 0) return { ok: false, error: "moodboard not found" };
    // Items are embedded on the board, so removing the board removes its
    // pins in the same splice — no separate cleanup pass, no dangling refs.
    arr.splice(i, 1);
    saveFashionState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("fashion", "moodboard-add-item", (ctx, _a, params = {}) => {
  try {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const board = findMoodboard(s, userId, params.boardId);
    if (!board) return { ok: false, error: "moodboard not found" };
    const pinErr = fsFirstErr(fsStrict(params.imageUrl, 500, "Image"), fsStrict(params.note, 300, "Note"),
      fsStrictNum(params.x, "X position", { min: -Infinity }), fsStrictNum(params.y, "Y position", { min: -Infinity }));
    if (pinErr) return { ok: false, error: pinErr };
    const imageUrl = isValidImageRef(params.imageUrl);
    if (!imageUrl) return { ok: false, error: "a valid imageUrl (http(s):// or data:image/...) is required" };
    // Honest minimal canvas: an explicit x/y position when given (clamped
    // to the bounded virtual canvas), otherwise a deterministic cascade so
    // new pins don't stack exactly on top of each other.
    const idx = board.items.length;
    const defaultX = (idx * 60) % (MOODBOARD_CANVAS_MAX - 120);
    const defaultY = Math.floor(idx / 15) * 140;
    const clamp = (n) => Math.max(0, Math.min(MOODBOARD_CANVAS_MAX, Math.round(n)));
    const x = typeof params.x === "number" ? clamp(params.x) : clamp(defaultX);
    const y = typeof params.y === "number" ? clamp(params.y) : clamp(defaultY);
    const pin = {
      id: fsId("pin"), imageUrl,
      note: fsClean(params.note, 300) || null,
      x, y,
      createdAt: fsNow(),
    };
    board.items.push(pin);
    board.updatedAt = fsNow();
    saveFashionState();
    return { ok: true, result: { moodboardId: board.id, item: pin, itemCount: board.items.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("fashion", "moodboard-remove-item", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const board = findMoodboard(s, userId, params.boardId);
    if (!board) return { ok: false, error: "moodboard not found" };
    const i = board.items.findIndex((p) => p.id === params.itemId);
    if (i < 0) return { ok: false, error: "pinned item not found" };
    board.items.splice(i, 1);
    board.updatedAt = fsNow();
    saveFashionState();
    return { ok: true, result: { moodboardId: board.id, deleted: params.itemId, itemCount: board.items.length } };
  });

  // feed — ingest real fashion / costume pieces from The Metropolitan
  // Museum of Art Open Access collection as visible DTUs. Free, no key.
  registerLensAction("fashion", "feed", async (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(15, Math.round(Number(params.limit) || 8)));
    const queries = ["dress", "gown", "coat", "hat", "shoes", "textile"];
    const q = queries[new Date().getHours() % queries.length];
    try {
      const sr = await fetch(`https://collectionapi.metmuseum.org/public/collection/v1.1/search?q=${q}&hasImages=true`);
      if (!sr.ok) return { ok: false, error: `metmuseum ${sr.status}` };
      const sdata = await sr.json();
      const ids = (Array.isArray(sdata?.objectIDs) ? sdata.objectIDs : []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const oid of ids) {
        const id = `met_${oid}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const or = await fetch(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${oid}`);
        if (!or.ok) continue;
        const o = await or.json();
        const title = `Fashion piece: ${o.title || "Untitled"}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nArtist/Maker: ${o.artistDisplayName || "Unknown"}\nDate: ${o.objectDate || "?"}\nMedium: ${o.medium || "?"}\nDepartment: ${o.department || "?"}\nCulture: ${o.culture || "?"}`,
          tags: ["fashion", "feed", "costume", "metmuseum"],
          source: "metmuseum-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { objectId: oid, title: o.title, medium: o.medium, imageUrl: o.primaryImageSmall || null },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveFashionState();
      return { ok: true, result: { ingested, skipped, source: "metmuseum-fashion", dtuIds } };
    } catch (e) {
      return { ok: false, error: `metmuseum unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
  // ─── Cleaner's Rail substrate (approved look 2026-12-22) ─────────
  // One state in words, derived once: lent_out > at_cleaner >
  // worn_today (wear log) > dirty > clean. Tag and label agree
  // because both read displayState. Bag lifts only on recorded
  // wear; same item/outfit + date never double-counts. Today pick
  // is rule-based from clean pieces only, basis + exclusions named.
  // Money is an operator-currency record; resale listing is a
  // record of asking elsewhere — Concord sells nothing. Declutter
  // gives reasons only, never an invented resale estimate.
  const railMaps = (s) => {
    for (const k of ["railSettings", "railBorrowed", "railReceipts"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  };
  const railSettings = (s, userId) => {
    railMaps(s);
    if (!s.railSettings.has(userId)) s.railSettings.set(userId, { currency: "" });
    return s.railSettings.get(userId);
  };
  const railValidDay = (v) => {
    const d = fsClean(v, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const parsed = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  };
  const STATE_LABELS = {
    clean: "Clean", dirty: "Dirty", at_cleaner: "At cleaner",
    lent_out: "Lent out", worn_today: "Worn today",
  };
  const displayStateOf = (s, userId, item, today) => {
    const laundry = LAUNDRY_STATUSES.includes(item.laundryStatus) ? item.laundryStatus : "clean";
    if (laundry === "lent_out" || laundry === "at_cleaner") return laundry;
    const wornToday = (s.wearLog.get(userId) || []).some((w) => w.date === today
      && (w.itemId === item.id
        || (w.outfitId && (findOutfit(s, userId, w.outfitId)?.itemIds || []).includes(item.id))));
    if (wornToday) return "worn_today";
    return laundry;
  };
  const railItemView = (s, userId, item, today) => {
    const displayState = displayStateOf(s, userId, item, today);
    return {
      id: item.id, name: item.name, category: item.category,
      brand: item.brand, color: item.color, season: item.season,
      cost: item.cost, timesWorn: item.timesWorn, lastWorn: item.lastWorn,
      createdAt: typeof item.createdAt === "string" ? item.createdAt.slice(0, 10) : null,
      photo: item.photo, archived: !!item.archived,
      laundryStatus: LAUNDRY_STATUSES.includes(item.laundryStatus) ? item.laundryStatus : "clean",
      displayState, stateLabel: STATE_LABELS[displayState],
      wornToday: displayState === "worn_today",
      costPerWear: item.cost > 0 && item.timesWorn > 0
        ? Math.round((item.cost / item.timesWorn) * 100) / 100 : null,
      railLend: item.railLend || null,
      resaleListed: !!item.resaleListed,
      resaleListing: item.resaleListing || null,
    };
  };

  registerLensAction("fashion", "rail-board", (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const todayS = fsTodayOrErr(params.today);
    if (todayS.error) return { ok: false, error: todayS.error };
    const today = todayS.value;
    const items = (s.items.get(userId) || []).filter((i) => !i.archived)
      .map((i) => railItemView(s, userId, i, today))
      .sort((a, b) => b.name.localeCompare(a.name) * -1);
    const byState = { clean: 0, dirty: 0, at_cleaner: 0, lent_out: 0, worn_today: 0 };
    const byCategory = {};
    for (const i of items) {
      byState[i.displayState] = (byState[i.displayState] || 0) + 1;
      byCategory[i.category] = (byCategory[i.category] || 0) + 1;
    }
    const itemById = new Map(items.map((i) => [i.id, i]));
    const outfits = (s.outfits.get(userId) || []).map((o) => ({
      id: o.id, name: o.name, occasion: o.occasion, season: o.season,
      timesWorn: o.timesWorn, lastWorn: o.lastWorn,
      pieces: o.itemIds.map((id) => itemById.get(id)).filter(Boolean)
        .map((i) => ({ id: i.id, name: i.name, displayState: i.displayState, stateLabel: i.stateLabel })),
      missingPieces: o.itemIds.filter((id) => !itemById.has(id)).length,
    }));
    const outfitName = new Map(outfits.map((o) => [o.id, o.name]));
    const wearLog = [...(s.wearLog.get(userId) || [])]
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.at).localeCompare(String(a.at)))
      .slice(0, 200)
      .map((w) => ({
        id: w.id, date: w.date, kind: w.outfitId ? "outfit" : "item",
        label: w.outfitId ? (outfitName.get(w.outfitId) || "(deleted outfit)")
          : (itemById.get(w.itemId)?.name || "(deleted item)"),
      }));
    const cutoff = new Date(Date.parse(`${today}T12:00:00Z`) - 180 * 86400000).toISOString().slice(0, 10);
    const declutter = items.filter((i) => !i.resaleListed).flatMap((i) => {
      const reasons = [];
      if (i.timesWorn === 0) reasons.push("never worn");
      else if (i.lastWorn && i.lastWorn < cutoff) reasons.push(`not worn since ${i.lastWorn}`);
      // CPW flags only after 180 days on the rail — a new piece worn once
      // is not a pass-on candidate; missing createdAt never invents age.
      if (i.costPerWear != null && i.costPerWear >= 30 && i.createdAt && i.createdAt <= cutoff) reasons.push(`cost per wear ${i.costPerWear} after 180+ days on the rail`);
      return reasons.length ? [{ id: i.id, name: i.name, category: i.category, timesWorn: i.timesWorn, lastWorn: i.lastWorn, costPerWear: i.costPerWear, reasons }] : [];
    });
    const borrowed = (s.railBorrowed.get(userId) || []).map((b) => ({ ...b }));
    return { ok: true, result: {
      today,
      settings: railSettings(s, userId),
      aggregate: {
        pieces: items.length, byState, byCategory,
        outfits: outfits.length,
        wornToday: byState.worn_today,
        neverWorn: items.filter((i) => i.timesWorn === 0).length,
        totalCost: Math.round(items.reduce((a, i) => a + fsNum(i.cost), 0) * 100) / 100,
        lentOut: byState.lent_out,
        borrowedOut: borrowed.filter((b) => !b.returnedAt).length,
      },
      items, outfits, wearLog, recentWears: wearLog.slice(0, 12),
      packing: (s.packing.get(userId) || []).map((p) => ({
        id: p.id, name: p.name, destination: p.destination,
        pieces: p.itemIds.map((id) => itemById.get(id)).filter(Boolean)
          .map((i) => ({ id: i.id, name: i.name, displayState: i.displayState, stateLabel: i.stateLabel })),
      })),
      capsules: (s.capsules.get(userId) || []).map((c) => ({
        id: c.id, name: c.name, targetSize: c.targetSize || null,
        pieces: (c.itemIds || []).map((id) => itemById.get(id)).filter(Boolean)
          .map((i) => ({ id: i.id, name: i.name, displayState: i.displayState })),
      })),
      lookbooks: (s.lookbooks.get(userId) || []).map((l) => ({
        id: l.id, name: l.name,
        outfits: l.outfitIds.map((id) => outfitName.get(id)).filter(Boolean),
      })),
      wishlist: s.wishlist.get(userId) || [],
      moodboards: (s.moodboards.get(userId) || []).map((m) => ({ id: m.id, name: m.name, pinCount: (m.items || m.pins || []).length })),
      challenges: s.challenges.get(userId) || [],
      styleProfile: s.styleProfiles.get(userId) || null,
      resale: items.filter((i) => i.resaleListed && i.resaleListing)
        .map((i) => ({ id: i.id, name: i.name, category: i.category, timesWorn: i.timesWorn, ...i.resaleListing })),
      declutter, borrowed,
      note: "One state per piece, in words. Worn today comes from the wear log; at-cleaner and lent pieces cannot be worn or suggested until they are back.",
    } };
  });

  registerLensAction("fashion", "rail-settings", (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const settings = railSettings(s, fsAid(ctx));
    if (params.currency !== undefined) {
      const curStrict = fsStrict(params.currency, 8, "Currency");
      if (curStrict.error) return { ok: false, error: curStrict.error };
      const cur = curStrict.value.toUpperCase();
      if (cur && !/^[A-Z]{3}$/.test(cur)) return { ok: false, error: "Currency must be a 3-letter code (e.g. USD) or blank." };
      settings.currency = cur;
    }
    saveFashionState();
    return { ok: true, result: { settings, note: settings.currency
      ? `Costs shown in ${settings.currency}, your chosen currency. Older costs were entered without one — check they match before trusting totals.`
      : "No currency chosen — costs show as plain numbers, no locale assumed." } };
  });

  registerLensAction("fashion", "rail-wear", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const todayS = fsTodayOrErr(params.today);
    if (todayS.error) return { ok: false, error: todayS.error };
    const today = todayS.value;
    const date = params.date === undefined || params.date === null ? today : fsCivilDay(params.date);
    if (!date) return { ok: false, error: "Give a real wear date (YYYY-MM-DD)." };
    if (date > today || date > fsDay(fsNow())) return { ok: false, error: "Wear cannot be recorded in the future — log it when it happens." };
    const log = fsListB(s.wearLog, userId);
    if (params.outfitId) {
      const outfit = findOutfit(s, userId, params.outfitId);
      if (!outfit) return { ok: false, error: "outfit not found" };
      const blocked = outfit.itemIds.map((id) => findItem(s, userId, id)).filter(Boolean)
        .filter((i) => ["at_cleaner", "lent_out"].includes(i.laundryStatus));
      if (blocked.length) {
        return { ok: false, error: `Cannot wear ${outfit.name}: ${blocked.map((i) => `${i.name} is ${i.laundryStatus === "at_cleaner" ? "at the cleaner" : "lent out"}`).join(", ")}. Mark it back first.` };
      }
      if (log.some((w) => w.outfitId === outfit.id && w.date === date)) {
        return { ok: true, result: { deduped: true, outfit: { id: outfit.id, name: outfit.name, timesWorn: outfit.timesWorn },
          note: `${outfit.name} already logged worn on ${date} — counts unchanged, bag already lifted.` } };
      }
      outfit.timesWorn += 1;
      outfit.lastWorn = [outfit.lastWorn, date].filter(Boolean).sort().pop();
      for (const id of outfit.itemIds) {
        const item = findItem(s, userId, id);
        if (item) { item.timesWorn += 1; item.lastWorn = [item.lastWorn, date].filter(Boolean).sort().pop(); }
      }
      log.push({ id: fsId("wl"), itemId: null, outfitId: outfit.id, date, at: fsNow() });
      saveFashionState();
      return { ok: true, result: { deduped: false, outfit: { id: outfit.id, name: outfit.name, timesWorn: outfit.timesWorn },
        note: `Worn recorded: ${outfit.name} on ${date}. Every piece lifted off the rail once.` } };
    }
    const item = findItem(s, userId, params.itemId || params.id);
    if (!item) return { ok: false, error: "item not found" };
    if (item.laundryStatus === "at_cleaner") return { ok: false, error: `${item.name} is at the cleaner — mark it back before wearing.` };
    if (item.laundryStatus === "lent_out") return { ok: false, error: `${item.name} is lent out${item.railLend?.person ? ` to ${item.railLend.person}` : ""} — mark it back before wearing.` };
    if (log.some((w) => w.itemId === item.id && w.date === date)) {
      return { ok: true, result: { deduped: true, item: railItemView(s, userId, item, today),
        note: `${item.name} already logged worn on ${date} — counts unchanged.` } };
    }
    item.timesWorn += 1;
    item.lastWorn = [item.lastWorn, date].filter(Boolean).sort().pop();
    log.push({ id: fsId("wl"), itemId: item.id, outfitId: null, date, at: fsNow() });
    saveFashionState();
    return { ok: true, result: { deduped: false, item: railItemView(s, userId, item, today),
      note: `Worn recorded: ${item.name} on ${date}. Bag lifted off the rail.` } };
  });

  registerLensAction("fashion", "rail-state", (ctx, _a, params = {}) => {
    const s = getFashionState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const item = findItem(s, userId, params.itemId || params.id);
    if (!item) return { ok: false, error: "item not found" };
    const status = String(params.status || "").toLowerCase();
    if (!LAUNDRY_STATUSES.includes(status)) {
      return { ok: false, error: `State must be one of ${LAUNDRY_STATUSES.join(", ")}.` };
    }
    const was = item.laundryStatus;
    if (status === "lent_out") {
      const personStrict = fsStrict(params.person, 80, "Person");
      if (personStrict.error) return { ok: false, error: personStrict.error };
      const person = personStrict.value || "";
      if (!person) return { ok: false, error: "Say who it is lent to before marking lent out." };
      const returnDate = params.returnDate ? railValidDay(params.returnDate) : null;
      if (params.returnDate && !returnDate) return { ok: false, error: "Return date must be a real date (YYYY-MM-DD)." };
      item.railLend = { person, since: fsDay(fsNow()), returnDate };
    } else if (was === "lent_out" || was === "at_cleaner") {
      item.railLend = null;
    }
    item.laundryStatus = status;
    saveFashionState();
    const today = fsTodayOrErr(params.today).value || fsDay(fsNow());
    return { ok: true, result: { item: railItemView(s, userId, item, today),
      note: status === "lent_out"
        ? `${item.name} lent out to ${item.railLend.person}${item.railLend.returnDate ? `, back by ${item.railLend.returnDate}` : ""}. Record only — nobody was notified.`
        : status === "at_cleaner"
          ? `${item.name} at the cleaner. It cannot be worn or suggested until marked back.`
          : status === "dirty"
            ? `${item.name} marked dirty. Today picks skip it.`
            : `${item.name} clean and back on the rail.` } };
  });

  registerLensAction("fashion", "rail-borrow-add", (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const nameS = fsStrict(params.name, 120, "Borrowed piece name");
    const fromS = fsStrict(params.from, 80, "Who it came from");
    const borrowErr = fsFirstErr(nameS, fromS);
    if (borrowErr) return { ok: false, error: borrowErr };
    const name = nameS.value || ""; const from = fromS.value || "";
    if (!name || !from) return { ok: false, error: "Borrowed piece needs a name and who it came from." };
    const existingBorrow = (s.railBorrowed.get(fsAid(ctx)) || []).find((b) => !b.returnedAt
      && b.name.toLowerCase() === name.toLowerCase() && b.from.toLowerCase() === from.toLowerCase());
    if (existingBorrow) {return { ok: true, result: { borrowed: existingBorrow, deduped: true,
      note: `${name} from ${from} is already recorded as borrowed — no duplicate made.` } };}
    const returnDate = params.returnDate ? railValidDay(params.returnDate) : null;
    if (params.returnDate && !returnDate) return { ok: false, error: "Return date must be a real date (YYYY-MM-DD)." };
    const borrowed = { id: fsId("bor"), name, from, returnDate, borrowedAt: fsDay(fsNow()), returnedAt: null };
    fsListB(s.railBorrowed, fsAid(ctx)).push(borrowed);
    saveFashionState();
    return { ok: true, result: { borrowed, note: `Borrowed recorded: ${name} from ${from}${returnDate ? `, back by ${returnDate}` : ""}. It is not counted in your closet pieces.` } };
  });

  registerLensAction("fashion", "rail-borrow-return", (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const borrowed = (s.railBorrowed.get(fsAid(ctx)) || []).find((b) => b.id === params.id);
    if (!borrowed) return { ok: false, error: "borrowed record not found" };
    if (borrowed.returnedAt) return { ok: false, error: "already returned" };
    borrowed.returnedAt = fsDay(fsNow());
    saveFashionState();
    return { ok: true, result: { borrowed, note: `${borrowed.name} returned to ${borrowed.from} — recorded ${borrowed.returnedAt}.` } };
  });

  registerLensAction("fashion", "rail-today", (ctx, _a, params = {}) => {
    const s = getFashionStateExt(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const todayS = fsTodayOrErr(params.today);
    if (todayS.error) return { ok: false, error: todayS.error };
    const today = todayS.value;
    const tempS = fsStrictNum(params.temp, "Temperature", { min: -60, max: 60 });
    const kindS = fsEnum(params.weatherKind, FS_WEATHER_KINDS, "Weather kind");
    const occS = fsEnum(params.occasion, FS_OCCASIONS, "Occasion");
    const srcS = fsStrict(params.source, 80, "Weather source");
    const todayErr = fsFirstErr(tempS, kindS, occS, srcS);
    if (todayErr) return { ok: false, error: todayErr };
    const all = (s.items.get(userId) || []).filter((i) => !i.archived);
    const excluded = { dirty: 0, at_cleaner: 0, lent_out: 0, resaleListed: 0 };
    const clean = all.filter((i) => {
      const laundry = LAUNDRY_STATUSES.includes(i.laundryStatus) ? i.laundryStatus : "clean";
      if (laundry !== "clean") { excluded[laundry] = (excluded[laundry] || 0) + 1; return false; }
      if (i.resaleListed) { excluded.resaleListed += 1; return false; }
      return true;
    });
    const temp = tempS.value ?? null;
    const weatherKind = kindS.value || "clear";
    const occasion = occS.value || "casual";
    const band = weatherWarmthBand(temp);
    const targetSeason = SEASON_FOR_BAND[band] || "spring";
    const boost = OCCASION_CATEGORY_BOOST[occasion] || OCCASION_CATEGORY_BOOST.casual;
    const profile = s.styleProfiles.get(userId) || null;
    const preferred = new Set((profile?.colors || []).map((c) => String(c).toLowerCase()));
    const score = (it) => (boost[it.category] || 0.5)
      + (it.season === targetSeason || it.season === "all" ? 1.5 : -1)
      + (preferred.size && it.color && preferred.has(it.color) ? 1.2 : 0)
      + Math.max(0, 1.5 - it.timesWorn * 0.15);
    const ranked = [...clean].sort((a, b) => score(b) - score(a));
    const first = (cat) => ranked.find((i) => i.category === cat) || null;
    const pieces = [];
    const missing = [];
    const dress = first("dress");
    const top = first("top");
    const bottom = first("bottom");
    if (occasion === "workout") {
      const aw = ranked.filter((i) => i.category === "activewear").slice(0, 2);
      if (aw.length) pieces.push(...aw); else missing.push("activewear");
    } else if (dress && (occasion === "formal" || occasion === "date" || !top || !bottom)) {
      pieces.push(dress);
    } else {
      if (top) pieces.push(top); else missing.push("top");
      if (bottom) pieces.push(bottom); else missing.push("bottom");
    }
    const shoes = first("shoes");
    if (shoes) pieces.push(shoes); else missing.push("shoes");
    const wantOuter = band === "cold" || band === "cool" || weatherKind === "rain" || weatherKind === "snow";
    if (wantOuter) {
      const outer = first("outerwear");
      if (outer) pieces.push(outer); else missing.push("outerwear");
    }
    if (occasion === "formal" || occasion === "date") {
      const accessory = first("accessory");
      if (accessory) pieces.push(accessory);
    }
    const source = srcS.value || "entered by you";
    return { ok: true, result: {
      pieces: pieces.map((i) => railItemView(s, userId, i, today)),
      missing, excluded,
      complete: missing.length === 0 && pieces.length >= 2,
      weatherBand: band, targetSeason, occasion,
      basis: `Rule-based pick from clean pieces only — ${band} band${temp != null ? ` at ${temp}°C` : " (no temperature given)"}, ${weatherKind}, ${occasion}, season-matched to ${targetSeason}, under-worn pieces favoured. Weather basis: ${source}. Not AI, not a forecast.`,
      note: missing.length
        ? `Incomplete pick — no clean ${missing.join(", ")} on the rail. Excluded pieces are named, never suggested.`
        : "Complete pick from clean pieces. Wear this today records every piece once.",
    } };
  });

  registerLensAction("fashion", "rail-weather", async (ctx, _a, params = {}) => {
    const lat = typeof params.lat === "number" ? params.lat : NaN;
    const lon = typeof params.lon === "number" ? params.lon : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return { ok: false, error: "Give real coordinates (lat -90..90, lon -180..180) or enter the temperature yourself." };
    }
    try {
      const data = await openMeteoJson({ lat, lon, params: {
        current: "temperature_2m,weather_code,precipitation",
        daily: "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max",
        temperature_unit: "celsius", forecast_days: 7, timezone: "auto",
      } });
      const cur = data?.current || {};
      const d = data?.daily || {};
      return { ok: true, result: {
        current: {
          temp: cur.temperature_2m ?? null,
          kind: weatherKindFromCode(cur.weather_code),
          precipitation: cur.precipitation ?? null,
        },
        days: (d.time || []).map((date, i) => ({
          date,
          tempMax: d.temperature_2m_max?.[i] ?? null,
          tempMin: d.temperature_2m_min?.[i] ?? null,
          kind: weatherKindFromCode(d.weather_code?.[i]),
          precipChance: d.precipitation_probability_max?.[i] ?? null,
        })),
        source: "Open-Meteo",
        coordinates: { lat, lon },
        fetchedAt: fsNow(),
        note: "Open-Meteo forecast for the coordinates you gave. A forecast, not a guarantee — check before you rely on it.",
      } };
    } catch (_e) {
      return { ok: false, error: "Weather provider unreachable from this server. Enter the temperature yourself — the pick will say so." };
    }
  });

  registerLensAction("fashion", "rail-export", (ctx, _a, _params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const today = fsDay(fsNow());
    const payload = {
      provenance: "Provenance: Fashion (The Cleaner's Rail) export — your pieces with state in words, outfits, wear log, plans, wishlist, borrowed records and settings. Costs are operator-entered records; resale asking prices are records of asking elsewhere, Concord sells nothing.",
      exportedAt: fsNow(),
      settings: railSettings(s, userId),
      items: (s.items.get(userId) || []).filter((i) => !i.archived).map((i) => railItemView(s, userId, i, today)),
      outfits: (s.outfits.get(userId) || []).map((o) => ({
        name: o.name, occasion: o.occasion, season: o.season, timesWorn: o.timesWorn,
        itemNames: o.itemIds.map((id) => findItem(s, userId, id)?.name).filter(Boolean),
      })),
      wearLog: (s.wearLog.get(userId) || []).map((w) => ({ ...w,
        itemName: w.itemId ? findItem(s, userId, w.itemId)?.name || null : null,
        outfitName: w.outfitId ? findOutfit(s, userId, w.outfitId)?.name || null : null })),
      borrowed: s.railBorrowed.get(userId) || [],
    };
    return { ok: true, result: { filename: "cleaners-rail.json", content: JSON.stringify(payload, null, 2),
      note: "Export carries provenance, states and wear records. Photos travel as references only." } };
  });

  registerLensAction("fashion", "rail-import", (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const rows = Array.isArray(params.items) ? params.items : null;
    if (!rows) return { ok: false, error: "Import needs an items array (a Cleaner's Rail export works)." };
    const mine = fsListB(s.items, userId);
    let imported = 0, deduped = 0, outfitsImported = 0, outfitsDeduped = 0;
    let borrowedImported = 0, borrowedDeduped = 0, wearImported = 0, wearDeduped = 0;
    const rejected = [];
    // Every bucket in the file is accounted: known buckets import or
    // reject by row; unknown buckets are named, never silently dropped.
    const KNOWN_BUCKETS = ["items", "outfits", "borrowed", "wearLog", "settings", "provenance", "exportedAt"];
    for (const key of Object.keys(params)) {
      if (!KNOWN_BUCKETS.includes(key)) rejected.push(`bucket ${key}: not a Cleaner's Rail import bucket — not imported`);
    }
    rows.forEach((row, i) => {
      if (i >= 200) { rejected.push(`row ${i + 1}: over the 200-piece import cap`); return; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`row ${i + 1}: not a piece record`); return; }
      const nameS = fsStrict(row.name, 200, "Piece name");
      if (nameS.error) { rejected.push(`row ${i + 1}: ${nameS.error}`); return; }
      const name = nameS.value || "";
      if (!name) { rejected.push(`row ${i + 1}: no name`); return; }
      const rowErr = fsFirstErr(fsStrict(row.brand, 80, "Brand"), fsStrict(row.color, 40, "Colour"),
        fsSafeRef(row.photo, "Photo", { image: true }), fsEnum(row.category, CATEGORIES, "Category"),
        fsEnum(row.season, FS_SEASONS, "Season"),
        fsStrictNum(row.cost, "Cost", { max: 1000000 }),
        fsStrictNum(row.timesWorn, "Times worn", { max: 10000, integer: true }));
      if (rowErr) { rejected.push(`row ${i + 1}: ${rowErr}`); return; }
      const laundryS = fsEnum(row.laundryStatus || row.displayState, [...LAUNDRY_STATUSES, "worn_today"], "State");
      if (laundryS.error) { rejected.push(`row ${i + 1}: ${laundryS.error}`); return; }
      const laundryRaw = laundryS.value === "worn_today" ? "clean" : (laundryS.value || "clean");
      if (laundryRaw === "lent_out" && !(typeof row.railLend?.person === "string" && row.railLend.person.trim())) {
        rejected.push(`row ${i + 1}: lent out without who it is lent to`); return;
      }
      if (row.lastWorn != null && row.lastWorn !== "") {
        const lw = fsWearDate(row.lastWorn, { required: true });
        if (lw.error) { rejected.push(`row ${i + 1}: lastWorn ${lw.error}`); return; }
      }
      if (mine.some((x) => x.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
      const item = buildWardrobeItem({
        name, category: row.category, brand: row.brand, color: row.color,
        season: row.season, cost: row.cost, timesWorn: row.timesWorn, photo: row.photo,
      });
      if (!item) { rejected.push(`row ${i + 1}: no name`); return; }
      item.laundryStatus = laundryRaw;
      if (item.laundryStatus === "lent_out") {
        const returnDate = row.railLend.returnDate ? railValidDay(row.railLend.returnDate) : null;
        if (row.railLend.returnDate && !returnDate) { rejected.push(`row ${i + 1}: return date is not a real date`); return; }
        item.railLend = { person: row.railLend.person.trim(), since: railValidDay(row.railLend.since) || fsDay(fsNow()), returnDate };
      }
      item.lastWorn = row.lastWorn ? railValidDay(row.lastWorn) : null;
      mine.push(item);
      imported++;
    });
    if (params.outfits !== undefined && !Array.isArray(params.outfits)) {
      rejected.push("bucket outfits: must be a list — not imported");
    } else if (Array.isArray(params.outfits)) {
      const myOutfits = fsListB(s.outfits, userId);
      params.outfits.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`outfit row ${i + 1}: not an outfit record`); return; }
        const nameS = fsStrict(row.name, 120, "Outfit name");
        const occS = fsEnum(row.occasion, FS_OCCASIONS, "Occasion");
        const seaS = fsEnum(row.season, FS_SEASONS, "Season");
        const wornS = fsStrictNum(row.timesWorn, "Times worn", { max: 10000, integer: true });
        const err = fsFirstErr(nameS, occS, seaS, wornS);
        if (err) { rejected.push(`outfit row ${i + 1}: ${err}`); return; }
        const name = nameS.value || "";
        if (!name) { rejected.push(`outfit row ${i + 1}: no name`); return; }
        if (myOutfits.some((o) => o.name.toLowerCase() === name.toLowerCase())) { outfitsDeduped++; return; }
        if (!Array.isArray(row.itemNames) || row.itemNames.some((n) => typeof n !== "string")) {
          rejected.push(`outfit row ${i + 1}: itemNames must be a list of piece names`); return;
        }
        const itemIds = [];
        for (const n of row.itemNames) {
          const found = mine.find((x) => x.name.toLowerCase() === n.toLowerCase());
          if (!found) { rejected.push(`outfit row ${i + 1}: piece not on the rail: ${n}`); return; }
          if (!itemIds.includes(found.id)) itemIds.push(found.id);
        }
        if (!itemIds.length) { rejected.push(`outfit row ${i + 1}: no pieces named`); return; }
        myOutfits.push({
          id: fsId("oft"), name, itemIds,
          occasion: occS.value || "casual", season: seaS.value || "all", layout: [],
          timesWorn: wornS.value ?? 0, lastWorn: null, createdAt: fsNow(),
        });
        outfitsImported++;
      });
    }
    if (params.borrowed !== undefined && !Array.isArray(params.borrowed)) {
      rejected.push("bucket borrowed: must be a list — not imported");
    } else if (Array.isArray(params.borrowed)) {
      const myBorrowed = fsListB(s.railBorrowed, userId);
      params.borrowed.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`borrowed row ${i + 1}: not a borrowed record`); return; }
        const nameS = fsStrict(row.name, 120, "Borrowed piece name");
        const fromS = fsStrict(row.from, 80, "Who it came from");
        const err = fsFirstErr(nameS, fromS);
        if (err) { rejected.push(`borrowed row ${i + 1}: ${err}`); return; }
        if (!nameS.value || !fromS.value) { rejected.push(`borrowed row ${i + 1}: needs a name and who it came from`); return; }
        const returnDate = row.returnDate ? railValidDay(row.returnDate) : null;
        if (row.returnDate && !returnDate) { rejected.push(`borrowed row ${i + 1}: return date is not a real date`); return; }
        if (myBorrowed.some((b) => !b.returnedAt && b.name.toLowerCase() === nameS.value.toLowerCase()
          && b.from.toLowerCase() === fromS.value.toLowerCase())) { borrowedDeduped++; return; }
        myBorrowed.push({ id: fsId("bor"), name: nameS.value, from: fromS.value, returnDate,
          borrowedAt: railValidDay(row.borrowedAt) || fsDay(fsNow()),
          returnedAt: row.returnedAt ? railValidDay(row.returnedAt) : null });
        borrowedImported++;
      });
    }
    if (params.wearLog !== undefined && !Array.isArray(params.wearLog)) {
      rejected.push("bucket wearLog: must be a list — not imported");
    } else if (Array.isArray(params.wearLog)) {
      const log = fsListB(s.wearLog, userId);
      params.wearLog.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`wear row ${i + 1}: not a wear record`); return; }
        const dateS = fsWearDate(row.date, { required: true });
        if (dateS.error) { rejected.push(`wear row ${i + 1}: ${dateS.error}`); return; }
        const item = row.itemName ? mine.find((x) => x.name.toLowerCase() === String(row.itemName).toLowerCase()) : null;
        const outfit = row.outfitName ? (s.outfits.get(userId) || []).find((o) => o.name.toLowerCase() === String(row.outfitName).toLowerCase()) : null;
        if (row.itemName && !item) { rejected.push(`wear row ${i + 1}: piece not on the rail: ${row.itemName}`); return; }
        if (row.outfitName && !outfit) { rejected.push(`wear row ${i + 1}: outfit not on the rail: ${row.outfitName}`); return; }
        if (!item && !outfit) { rejected.push(`wear row ${i + 1}: names no piece or outfit`); return; }
        if (log.some((w) => w.date === dateS.value
          && ((item && w.itemId === item.id) || (outfit && w.outfitId === outfit.id)))) { wearDeduped++; return; }
        log.push({ id: fsId("wl"), itemId: item?.id || null, outfitId: outfit?.id || null, date: dateS.value, at: fsNow() });
        wearImported++;
      });
    }
    if (params.settings !== undefined) {
      if (!params.settings || typeof params.settings !== "object" || Array.isArray(params.settings)) {
        rejected.push("bucket settings: must be a record — not imported");
      } else if (params.settings.currency !== undefined) {
        const curS = fsStrict(params.settings.currency, 8, "Currency");
        const cur = (curS.value || "").toUpperCase();
        if (curS.error || (cur && !/^[A-Z]{3}$/.test(cur))) rejected.push("settings currency: must be a 3-letter code or blank — not imported");
        else railSettings(s, userId).currency = cur;
      }
    }
    saveFashionState();
    return { ok: true, result: { imported, deduped, rejected, outfitsImported, outfitsDeduped,
      borrowedImported, borrowedDeduped, wearImported, wearDeduped,
      note: `Import: ${imported} pieces imported, ${deduped} already on the rail (deduped by name), ${outfitsImported} outfits rebuilt (${outfitsDeduped} deduped), ${borrowedImported} borrowed records (${borrowedDeduped} deduped), ${wearImported} wear records (${wearDeduped} deduped), ${rejected.length} rejected${rejected.length ? ` (${rejected.join("; ")})` : ""}. Wear counts carried as records; photos are references only.` } };
  });

  registerLensAction("fashion", "rail-calendar", async (ctx, _a, params = {}) => {
    const s = railMaps(getFashionStateExt()); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = fsAid(ctx);
    const titleS = fsStrict(params.title, 200, "Reminder title");
    if (titleS.error) return { ok: false, error: titleS.error };
    const title = titleS.value || "";
    if (!title) return { ok: false, error: "reminder title required" };
    const date = railValidDay(params.date);
    if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the outfit reminder." };
    const timeS = fsValidTime(params.time);
    if (timeS.error) return { ok: false, error: timeS.error };
    const endTime = (() => { const [h, m] = timeS.value.split(":").map(Number);
      const t = (h * 60 + m + 30) % 1440;
      return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; })();
    const receipts = s.railReceipts;
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}`;
    const marker = `fashion-rail:${title.toLowerCase()}:${date}`;
    if (receipts.has(key)) {
      const existing = receipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) receipts.delete(key);
      }
      if (receipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true,
          note: "Already in Calendar for that outfit and date — verified alive, no duplicate made." } };
      }
      if (receipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false,
          note: "A Calendar receipt exists for that outfit and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title,
        start: `${date}T${timeS.value}:00.000Z`,
        end: `${date}T${endTime}:00.000Z`,
        allDay: false,
        description: `Cleaner's Rail outfit reminder. Check the rail state before you rely on a piece — at-cleaner and lent pieces are not wearable. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch (_e) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    receipts.set(key, { eventId: calEventId || null, marker, at: fsNow() });
    saveFashionState();
    return { ok: true, result: { confirmed: true, deduped: false,
      note: `Outfit reminder in Calendar for ${date}. Reminder only — wearing is recorded when it happens.` } };
  });

  // Generic export: own pieces/outfits/borrowed exactly once;
  // feed/social identities never ride; raw state leg excluded.
  registerLensExportProvider("fashion", (ctx) => {
    const s = railMaps(getFashionStateExt());
    if (!s) return [];
    const userId = fsAid(ctx);
    const today = fsDay(fsNow());
    const rows = [];
    for (const item of (s.items.get(userId) || []).filter((i) => !i.archived)) {
      const view = railItemView(s, userId, item, today);
      rows.push({ id: item.id, type: "fashion-item", title: item.name,
        content: `${item.name} — ${view.stateLabel}, worn ${item.timesWorn} time(s)`,
        data: { name: item.name, category: item.category, brand: item.brand, color: item.color,
          season: item.season, cost: item.cost, timesWorn: item.timesWorn, lastWorn: item.lastWorn,
          displayState: view.displayState, stateLabel: view.stateLabel, createdAt: item.createdAt } });
    }
    for (const o of s.outfits.get(userId) || []) {
      rows.push({ id: o.id, type: "fashion-outfit", title: o.name,
        content: `${o.name} — ${(o.itemIds || []).length} piece(s), worn ${o.timesWorn || 0} time(s)`,
        data: { name: o.name, occasion: o.occasion, season: o.season, timesWorn: o.timesWorn,
          itemNames: (o.itemIds || []).map((id) => findItem(s, userId, id)?.name).filter(Boolean) } });
    }
    for (const b of s.railBorrowed.get(userId) || []) {
      rows.push({ id: b.id, type: "fashion-borrowed", title: b.name,
        content: `Borrowed ${b.name} from ${b.from}${b.returnedAt ? `, returned ${b.returnedAt}` : ""}`,
        data: { name: b.name, from: b.from, returnDate: b.returnDate, borrowedAt: b.borrowedAt, returnedAt: b.returnedAt } });
    }
    return rows;
  }, { excludeStateLeg: true });
}
