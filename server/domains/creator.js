// server/domains/creator.js
// Creator dashboard lens. Surfaces the caller's DTU production, royalty
// income, citation graph entry-points, and audience metrics. Pulls from
// the existing economy + DTU substrate; no parallel state.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
export default function registerCreatorActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * dashboard — early, shallow rollup (dtuCount/publishedCount/recentDTUs
   * only). Superseded by the richer `GET /api/creator/dashboard` REST route
   * (summary with listingCount/totalEarnings/citations/lineageDepth/
   * reputationScore) that the real lens page (app/lenses/creator/page.tsx)
   * actually calls. Kept registered for API back-compat; not a frontend gap
   * — it's reachable only via the generic macro-runner, by design, since the
   * real Overview tab already surfaces the superseding data.
   */
  registerLensAction("creator", "dashboard", (ctx) => {
    const STATE = globalThis._concordSTATE;
    const userId = ctx?.actor?.id || ctx?.actor?.userId;
    if (!userId) return { ok: false, error: "auth_required" };

    const items = [];
    let dtuCount = 0;
    let publishedCount = 0;
    if (STATE?.dtus) {
      for (const dtu of STATE.dtus.values?.() ?? []) {
        if (dtu.ownerUserId !== userId) continue;
        dtuCount++;
        if (dtu.visibility === "marketplace" || dtu.visibility === "public") {
          publishedCount++;
        }
        if (items.length < 10) {
          items.push({
            dtuId: dtu.id,
            title: dtu.title,
            visibility: dtu.visibility ?? "private",
            createdAt: dtu.createdAt,
          });
        }
      }
    }

    return {
      ok: true,
      result: {
        userId,
        dtuCount,
        publishedCount,
        recentDTUs: items,
      },
    };
  });

  /**
   * royalty-summary — early placeholder that only echoes an endpoint URL.
   * Superseded by the real royalty cascade UI: `GET /api/creator/cascade/:dtuId`
   * (per-generation counts/rates/projected share), rendered by the Cascade
   * tab in app/lenses/creator/page.tsx. Kept for back-compat; not a frontend
   * gap — the real cascade view already covers this ground.
   */
  registerLensAction("creator", "royalty-summary", (ctx) => {
    const userId = ctx?.actor?.id || ctx?.actor?.userId;
    if (!userId) return { ok: false, error: "auth_required" };
    // Real numbers come from /api/economy/royalty/cascade-earnings/:userId.
    return { ok: true, result: { userId, summaryEndpoint: `/api/economy/royalty/cascade-earnings/${userId}` } };
  });

  // ─── YouTube Studio + Buffer + Patreon 2026 parity — creator studio ─
  // A content pipeline, multi-platform audience tracking, revenue by
  // source, a publishing calendar and creator goals.

  function getCrtState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.creatorLens) STATE.creatorLens = {};
    const s = STATE.creatorLens;
    for (const k of [
      "platforms", "content", "audience", "revenue", "goal",
      // Parity backlog extensions:
      "demographics",   // user -> [{ id, segment, label, count, date }]
      "tiers",          // user -> [{ id, name, priceMonthly, perks, createdAt }]
      "subscriptions",  // user -> [{ id, tierId, supporter, status, startedAt, cancelledAt }]
      "payouts",        // user -> [{ id, amount, method, status, note, at }]
      "publishQueue",   // user -> [{ id, title, format, body, releaseAt, status, contentId, publishedAt }]
      "comments",       // user -> [{ id, contentId, author, body, status, pinned, at }]
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveCrtState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const crtId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const crtNow = () => new Date().toISOString();
  const crtAid = (ctx) => ctx?.actor?.userId || ctx?.actor?.id || ctx?.userId || "anon";
  const crtListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const crtNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const crtClean = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
  const crtPick = (v, allowed, dflt) => (allowed.includes(String(v)) ? String(v) : dflt);
  const crtDay = (v) => crtClean(v, 10).slice(0, 10);
  // Standing strict validation (checkpoint10): refuse non-string /
  // over-long / boolean-number in words, validate before mutating.
  const crtStrictStr = (v, max, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const crtStrictNum = (v, field, min = 0) => {
    if (v === undefined) return { value: undefined };
    // Numbers only: string coercion accepted hex/boolean as money.
    if (typeof v !== "number" || !Number.isFinite(v) || v < min) return { error: `${field} must be a number — nothing was changed.` };
    return { value: v };
  };
  const crtStrictBool = (v, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  // Enum: absent defaults, present-but-bogus/non-string refuses —
  // never silently defaulted (audit 7-10 legacy guards).
  const crtStrictEnum = (v, allowed, field, dflt) => {
    if (v === undefined || v === null || v === "") return { value: dflt };
    if (typeof v !== "string" || !allowed.includes(v)) return { error: `${field} must be one of ${allowed.join(", ")} — nothing was changed.` };
    return { value: v };
  };
  const crtStrictDate = (v, field) => {
    if (v === undefined || v === null || v === "") return { value: null };
    if (typeof v !== "string") return { error: `${field} must be a YYYY-MM-DD date — nothing was changed.` };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    if (!m) return { error: `${field} must be a real YYYY-MM-DD date — nothing was changed.` };
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3])
      {return { error: `${field} must be a real YYYY-MM-DD date — nothing was changed.` };}
    return { value: v.trim() };
  };
  const crtStrictCurrency = (v, field = "Currency") => {
    const r = crtStrictStr(v, 8, field);
    if (r.error) return r;
    if (r.value === undefined || r.value === "") return { value: null };
    const cur = r.value.toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) return { error: `${field} must be a 3-letter code (e.g. EUR) or blank — nothing was changed.` };
    return { value: cur };
  };
  // Duplicate active supporter rows (same supporter + tier) count
  // once everywhere (audit 7-10): active counts and MRR.
  const crtActiveSubs = (subs) => {
    const seen = new Set(); const out = [];
    for (const sub of subs || []) {
      if (sub.status !== "active") continue;
      const k = `${String(sub.supporter || "").toLowerCase()}|${sub.tierId}`;
      if (seen.has(k)) continue;
      seen.add(k); out.push(sub);
    }
    return out;
  };
  // One snapshot per platform per date (last wins) so growth is
  // never computed between two same-date rows.
  const crtCollapseSnaps = (snaps) => {
    const byDate = new Map();
    for (const a of snaps) byDate.set(a.date, a);
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  };
  const crtStrictList = (v, maxItems, itemMax, field) => {
    if (v === undefined) return { value: undefined };
    if (!Array.isArray(v)) return { error: `${field} must be a list of text — nothing was changed.` };
    if (v.length > maxItems) return { error: `${field} holds at most ${maxItems} entries — nothing was changed.` };
    const out = [];
    for (const item of v) { const r = crtStrictStr(item, itemMax, field); if (r.error) return r; if (r.value) out.push(r.value); }
    return { value: out };
  };
  const crtFirstError = (...rs) => rs.find((r) => r.error)?.error || null;
  // Profile links are shown to visitors as anchors, so only full https URLs
  // with a real host are kept. Returns the refusal message, or null.
  const crtHttpsLinkError = (links) => {
    for (const link of links) {
      let host = "";
      try { const u = new URL(link); if (u.protocol === "https:") host = u.hostname; } catch (_e) { /* refused below */ }
      if (!host || !host.includes(".")) return `Profile links must be full https URLs with a host — refused: ${String(link).slice(0, 60)}`;
    }
    return null;
  };
  const CRT_DAY = 86400000;

  const CRT_STAGES = ["idea", "scripted", "in_production", "scheduled", "published"];
  const CRT_FORMATS = ["video", "short", "post", "article", "podcast", "stream", "newsletter", "other"];
  const CRT_REVENUE_SOURCES = ["ad_revenue", "sponsorship", "memberships", "merch", "tips", "affiliate", "other"];
  const CRT_GOAL_METRICS = ["followers", "monthly_revenue", "monthly_posts"];

  // ── Platforms ───────────────────────────────────────────────────────
  registerLensAction("creator", "platform-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pName = crtStrictStr(params.name, 60, "Platform name");
    const pHandle = crtStrictStr(params.handle, 80, "Handle");
    const pErr = crtFirstError(pName, pHandle);
    if (pErr) return { ok: false, error: pErr };
    const name = pName.value || "";
    if (!name) return { ok: false, error: "platform name required" };
    const platform = {
      id: crtId("plt"), name,
      handle: pHandle.value || null,
      createdAt: crtNow(),
    };
    crtListB(s.platforms, crtAid(ctx)).push(platform);
    saveCrtState();
    return { ok: true, result: { platform } };
  });

  registerLensAction("creator", "platform-list", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const audience = s.audience.get(userId) || [];
    const platforms = (s.platforms.get(userId) || []).map((p) => {
      const snaps = crtCollapseSnaps(audience.filter((a) => a.platformId === p.id));
      return { ...p, followers: snaps.length ? snaps[snaps.length - 1].followers : 0 };
    });
    return { ok: true, result: { platforms, count: platforms.length } };
  });

  registerLensAction("creator", "platform-delete", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const arr = s.platforms.get(userId) || [];
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "platform not found" };
    arr.splice(i, 1);
    s.audience.set(userId, (s.audience.get(userId) || []).filter((a) => a.platformId !== params.id));
    saveCrtState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Content pipeline ────────────────────────────────────────────────
  registerLensAction("creator", "content-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cTitle = crtStrictStr(params.title, 200, "Creation title");
    const cPlat = crtStrictStr(params.platform, 60, "Platform");
    const cNotes = crtStrictStr(params.notes, 1000, "Notes");
    const cFormat = crtStrictEnum(params.format, CRT_FORMATS, "Format", "video");
    const cStage = crtStrictEnum(params.stage, CRT_STAGES, "Stage", "idea");
    const cDate = crtStrictDate(params.scheduledDate, "Scheduled date");
    const cErr = crtFirstError(cTitle, cPlat, cNotes, cFormat, cStage, cDate);
    if (cErr) return { ok: false, error: cErr };
    const title = cTitle.value || "";
    if (!title) return { ok: false, error: "content title required" };
    const item = {
      id: crtId("con"), title,
      format: cFormat.value,
      platform: cPlat.value || null,
      stage: cStage.value,
      scheduledDate: cDate.value,
      notes: cNotes.value || null,
      // Per-artifact performance counters — all start at 0, only ever
      // moved by content-track / real platform input. Never seeded.
      views: 0, clicks: 0, conversions: 0, citations: 0, revenue: 0,
      createdAt: crtNow(), publishedAt: null,
    };
    if (item.stage === "published") item.publishedAt = crtNow();
    crtListB(s.content, crtAid(ctx)).push(item);
    saveCrtState();
    return { ok: true, result: { item } };
  });

  registerLensAction("creator", "content-list", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const all = s.content.get(crtAid(ctx)) || [];
    let items = [...all];
    if (params.stage) items = items.filter((x) => x.stage === String(params.stage));
    if (params.platform) items = items.filter((x) => x.platform === String(params.platform));
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const byStage = {};
    for (const st of CRT_STAGES) byStage[st] = all.filter((x) => x.stage === st).length;
    return { ok: true, result: { items, count: items.length, byStage } };
  });

  registerLensAction("creator", "content-update", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = (s.content.get(crtAid(ctx)) || []).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "content not found" };
    const uTitle = crtStrictStr(params.title ?? undefined, 200, "Creation title");
    const uPlat = crtStrictStr(params.platform ?? undefined, 60, "Platform");
    const uNotes = crtStrictStr(params.notes ?? undefined, 1000, "Notes");
    const uFormat = params.format === undefined ? { value: undefined } : crtStrictEnum(params.format, CRT_FORMATS, "Format", undefined);
    const uStage = params.stage === undefined ? { value: undefined } : crtStrictEnum(params.stage, CRT_STAGES, "Stage", undefined);
    const uDate = params.scheduledDate === undefined ? { value: undefined } : crtStrictDate(params.scheduledDate, "Scheduled date");
    const uErr = crtFirstError(uTitle, uPlat, uNotes, uFormat, uStage, uDate);
    if (uErr) return { ok: false, error: uErr };
    if (uTitle.value) item.title = uTitle.value;
    if (uFormat.value !== undefined) item.format = uFormat.value;
    if (uPlat.value !== undefined) item.platform = uPlat.value || null;
    if (uDate.value !== undefined) item.scheduledDate = uDate.value;
    if (uNotes.value !== undefined) item.notes = uNotes.value || null;
    if (uStage.value !== undefined) {
      item.stage = uStage.value;
      if (item.stage === "published" && !item.publishedAt) item.publishedAt = crtNow();
    }
    saveCrtState();
    return { ok: true, result: { item } };
  });

  registerLensAction("creator", "content-advance", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = (s.content.get(crtAid(ctx)) || []).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "content not found" };
    const i = CRT_STAGES.indexOf(item.stage);
    if (i < CRT_STAGES.length - 1) {
      item.stage = CRT_STAGES[i + 1];
      if (item.stage === "published") item.publishedAt = crtNow();
    }
    saveCrtState();
    return { ok: true, result: { id: item.id, stage: item.stage } };
  });

  registerLensAction("creator", "content-delete", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.content.get(crtAid(ctx)) || [];
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "content not found" };
    arr.splice(i, 1);
    saveCrtState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Audience ────────────────────────────────────────────────────────
  registerLensAction("creator", "audience-log", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const platform = (s.platforms.get(userId) || []).find((p) => p.id === params.platformId);
    if (!platform) return { ok: false, error: "platform not found" };
    const aFol = crtStrictNum(params.followers, "Followers");
    if (aFol.error || aFol.value === undefined) return { ok: false, error: aFol.error || "Followers must be a number — nothing was changed." };
    const followers = Math.round(aFol.value);
    const aDate = crtStrictDate(params.date, "Snapshot date");
    if (aDate.error) return { ok: false, error: aDate.error };
    const date = aDate.value || crtDay(crtNow());
    const existing = (s.audience.get(userId) || []).find((a) => a.platformId === platform.id && a.date === date);
    if (existing && existing.followers === followers) return { ok: true, result: { snapshot: existing, deduped: true } };
    if (existing) {
      existing.followers = followers;
      saveCrtState();
      return { ok: true, result: { snapshot: existing, replaced: true },
        note: `Snapshot for ${date} updated to ${followers} — one snapshot per platform per date, so growth is measured across dates.` };
    }
    const snapshot = { id: crtId("aud"), platformId: platform.id, followers, date };
    crtListB(s.audience, userId).push(snapshot);
    saveCrtState();
    return { ok: true, result: { snapshot } };
  });

  registerLensAction("creator", "audience-history", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let snaps = [...(s.audience.get(crtAid(ctx)) || [])];
    if (params.platformId) snaps = snaps.filter((a) => a.platformId === String(params.platformId));
    snaps.sort((a, b) => a.date.localeCompare(b.date));
    return { ok: true, result: { snapshots: snaps, count: snaps.length } };
  });

  registerLensAction("creator", "audience-summary", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const audience = s.audience.get(userId) || [];
    const platforms = (s.platforms.get(userId) || []).map((p) => {
      const snaps = crtCollapseSnaps(audience.filter((a) => a.platformId === p.id));
      const current = snaps.length ? snaps[snaps.length - 1].followers : 0;
      const first = snaps.length ? snaps[0].followers : 0;
      return { platformId: p.id, name: p.name, followers: current, growth: current - first };
    });
    return {
      ok: true,
      result: {
        platforms,
        totalFollowers: platforms.reduce((a, p) => a + p.followers, 0),
        totalGrowth: platforms.reduce((a, p) => a + p.growth, 0),
      },
    };
  });

  // ── Revenue ─────────────────────────────────────────────────────────
  registerLensAction("creator", "revenue-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rAmt = crtStrictNum(params.amount, "Amount");
    const rNote = crtStrictStr(params.note, 200, "Sales note");
    const rCur = crtStrictCurrency(params.currency);
    const rSource = crtStrictEnum(params.source, CRT_REVENUE_SOURCES, "Source", "other");
    const rDate = crtStrictDate(params.date, "Sales date");
    const rErr = crtFirstError(rAmt, rNote, rCur, rSource, rDate);
    if (rErr) return { ok: false, error: rErr };
    const amount = rAmt.value || 0;
    if (!(amount > 0)) return { ok: false, error: "amount must be positive" };
    const entry = {
      id: crtId("rev"),
      source: rSource.value,
      currency: rCur.value,
      amount: Math.round(amount * 100) / 100,
      note: rNote.value || null,
      date: rDate.value || crtDay(crtNow()),
      at: crtNow(),
    };
    crtListB(s.revenue, crtAid(ctx)).push(entry);
    saveCrtState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("creator", "revenue-list", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(730, Math.round(crtNum(params.days, 90))));
    const cutoff = new Date(Date.now() - days * CRT_DAY).toISOString().slice(0, 10);
    const entries = (s.revenue.get(crtAid(ctx)) || [])
      .filter((e) => e.date >= cutoff)
      .sort((a, b) => b.date.localeCompare(a.date));
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("creator", "revenue-summary", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entries = s.revenue.get(crtAid(ctx)) || [];
    const month = crtNow().slice(0, 7);
    const bySource = {};
    for (const src of CRT_REVENUE_SOURCES) bySource[src] = 0;
    for (const e of entries) bySource[e.source] = (bySource[e.source] || 0) + e.amount;
    for (const k of Object.keys(bySource)) bySource[k] = Math.round(bySource[k] * 100) / 100;
    return {
      ok: true,
      result: {
        total: Math.round(entries.reduce((a, e) => a + e.amount, 0) * 100) / 100,
        thisMonth: Math.round(entries.filter((e) => e.date.startsWith(month))
          .reduce((a, e) => a + e.amount, 0) * 100) / 100,
        bySource,
      },
    };
  });

  // ── Publishing calendar ─────────────────────────────────────────────
  registerLensAction("creator", "content-calendar", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const now = new Date();
    const year = Math.round(crtNum(params.year, now.getUTCFullYear()));
    const month = Math.max(1, Math.min(12, Math.round(crtNum(params.month, now.getUTCMonth() + 1))));
    const prefix = `${year}-${String(month).padStart(2, "0")}`;
    const days = {};
    for (const c of s.content.get(crtAid(ctx)) || []) {
      if (c.scheduledDate && c.scheduledDate.startsWith(prefix)) {
        const d = c.scheduledDate.slice(8, 10);
        if (!days[d]) days[d] = [];
        days[d].push({ id: c.id, title: c.title, format: c.format, stage: c.stage });
      }
    }
    return { ok: true, result: { year, month, days } };
  });

  // ── Goals ───────────────────────────────────────────────────────────
  registerLensAction("creator", "creator-goal-set", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gMetric = crtStrictEnum(params.metric, CRT_GOAL_METRICS, "Goal metric", "followers");
    const gTarget = crtStrictNum(params.target, "Goal target");
    const gErr = crtFirstError(gMetric, gTarget);
    if (gErr) return { ok: false, error: gErr };
    if (gTarget.value === undefined || gTarget.value < 1) return { ok: false, error: "Goal target must be at least 1 — nothing was changed." };
    const metric = gMetric.value;
    const target = Math.round(gTarget.value);
    s.goal.set(crtAid(ctx), { metric, target, updatedAt: crtNow() });
    saveCrtState();
    return { ok: true, result: { metric, target } };
  });

  registerLensAction("creator", "creator-goal-status", (ctx, _a, _params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const goal = s.goal.get(userId);
    if (!goal) return { ok: true, result: { hasGoal: false } };
    let current = 0;
    if (goal.metric === "followers") {
      const audience = s.audience.get(userId) || [];
      for (const p of s.platforms.get(userId) || []) {
        const snaps = crtCollapseSnaps(audience.filter((a) => a.platformId === p.id));
        if (snaps.length) current += snaps[snaps.length - 1].followers;
      }
    } else if (goal.metric === "monthly_revenue") {
      const month = crtNow().slice(0, 7);
      current = (s.revenue.get(userId) || []).filter((e) => e.date.startsWith(month))
        .reduce((a, e) => a + e.amount, 0);
    } else if (goal.metric === "monthly_posts") {
      const month = crtNow().slice(0, 7);
      current = (s.content.get(userId) || [])
        .filter((c) => c.publishedAt && c.publishedAt.slice(0, 7) === month).length;
    }
    current = Math.round(current * 100) / 100;
    return {
      ok: true,
      result: {
        hasGoal: true, metric: goal.metric, target: goal.target, current,
        pct: Math.round((current / goal.target) * 100),
        met: current >= goal.target,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Studio dashboard ────────────────────────────────────────────────
  registerLensAction("creator", "creator-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const content = s.content.get(userId) || [];
    const audience = s.audience.get(userId) || [];
    const month = crtNow().slice(0, 7);
    let totalFollowers = 0;
    for (const p of s.platforms.get(userId) || []) {
      const snaps = crtCollapseSnaps(audience.filter((a) => a.platformId === p.id));
      if (snaps.length) totalFollowers += snaps[snaps.length - 1].followers;
    }
    return {
      ok: true,
      result: {
        platforms: (s.platforms.get(userId) || []).length,
        totalFollowers,
        ideas: content.filter((c) => c.stage === "idea").length,
        inProgress: content.filter((c) => !["idea", "published"].includes(c.stage)).length,
        published: content.filter((c) => c.stage === "published").length,
        publishedThisMonth: content.filter((c) => c.publishedAt && c.publishedAt.slice(0, 7) === month).length,
        revenueThisMonth: Math.round((s.revenue.get(userId) || [])
          .filter((e) => e.date.startsWith(month)).reduce((a, e) => a + e.amount, 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ════════════════════════════════════════════════════════════════════
  // Parity backlog — YouTube Studio + Patreon feature gaps.
  // ════════════════════════════════════════════════════════════════════

  // ── [M] Time-series revenue charts ──────────────────────────────────
  // Buckets logged revenue into day / week / month series so the lens
  // can chart earnings over time. Computed entirely from real revenue
  // entries — nothing seeded.
  registerLensAction("creator", "revenue-timeseries", (ctx, _a, params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const bucket = crtPick(params.bucket, ["day", "week", "month"], "month");
    const days = Math.max(7, Math.min(1095, Math.round(crtNum(params.days, 365))));
    const cutoff = new Date(Date.now() - days * CRT_DAY).toISOString().slice(0, 10);
    const entries = (s.revenue.get(crtAid(ctx)) || []).filter((e) => e.date >= cutoff);
    const keyOf = (dateStr) => {
      if (bucket === "month") return dateStr.slice(0, 7);
      if (bucket === "day") return dateStr;
      // week — ISO-ish: year + week number
      const d = new Date(dateStr + "T00:00:00Z");
      if (Number.isNaN(d.getTime())) return dateStr;
      const onejan = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const week = Math.ceil((((d - onejan) / CRT_DAY) + onejan.getUTCDay() + 1) / 7);
      return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
    };
    const map = new Map();
    for (const e of entries) {
      const k = keyOf(e.date);
      if (!map.has(k)) map.set(k, { period: k, total: 0, bySource: {} });
      const row = map.get(k);
      row.total = Math.round((row.total + e.amount) * 100) / 100;
      row.bySource[e.source] = Math.round(((row.bySource[e.source] || 0) + e.amount) * 100) / 100;
    }
    const series = [...map.values()].sort((a, b) => a.period.localeCompare(b.period));
    return {
      ok: true,
      result: {
        bucket, days, series, count: series.length,
        grandTotal: Math.round(series.reduce((a, r) => a + r.total, 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [M] Per-artifact content performance ────────────────────────────
  // content-track moves real performance counters on a content item;
  // content-performance returns a per-artifact analytics table with
  // derived conversion + citation rates.
  registerLensAction("creator", "content-track", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = (s.content.get(crtAid(ctx)) || []).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "content not found" };
    const tMetric = crtStrictEnum(params.metric, ["views", "clicks", "conversions", "citations", "revenue"], "Metric", "");
    if (tMetric.error || !tMetric.value) return { ok: false, error: tMetric.error || "metric must be views|clicks|conversions|citations|revenue" };
    const metric = tMetric.value;
    const tDelta = crtStrictNum(params.delta, "Delta", -Infinity);
    if (tDelta.error || tDelta.value === undefined || tDelta.value === 0) return { ok: false, error: tDelta.error || "delta required" };
    const delta = tDelta.value;
    if (typeof item[metric] !== "number") item[metric] = 0;
    item[metric] = metric === "revenue"
      ? Math.round(Math.max(0, item[metric] + delta) * 100) / 100
      : Math.max(0, Math.round(item[metric] + delta));
    saveCrtState();
    return { ok: true, result: { id: item.id, metric, value: item[metric] } };
  });

  registerLensAction("creator", "content-performance", (ctx, _a, params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let items = [...(s.content.get(crtAid(ctx)) || [])];
    if (params.format) items = items.filter((x) => x.format === String(params.format));
    const rows = items.map((c) => {
      const views = crtNum(c.views);
      const clicks = crtNum(c.clicks);
      const conversions = crtNum(c.conversions);
      const citations = crtNum(c.citations);
      const revenue = crtNum(c.revenue);
      return {
        id: c.id, title: c.title, format: c.format, stage: c.stage,
        platform: c.platform, publishedAt: c.publishedAt,
        views, clicks, conversions, citations, revenue,
        clickRate: views > 0 ? Math.round((clicks / views) * 10000) / 100 : 0,
        conversionRate: views > 0 ? Math.round((conversions / views) * 10000) / 100 : 0,
        citationRate: views > 0 ? Math.round((citations / views) * 10000) / 100 : 0,
        revenuePerView: views > 0 ? Math.round((revenue / views) * 10000) / 10000 : 0,
      };
    }).sort((a, b) => b.views - a.views);
    return {
      ok: true,
      result: {
        rows, count: rows.length,
        totals: {
          views: rows.reduce((a, r) => a + r.views, 0),
          clicks: rows.reduce((a, r) => a + r.clicks, 0),
          conversions: rows.reduce((a, r) => a + r.conversions, 0),
          citations: rows.reduce((a, r) => a + r.citations, 0),
          revenue: Math.round(rows.reduce((a, r) => a + r.revenue, 0) * 100) / 100,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [M] Audience demographics ───────────────────────────────────────
  // The creator logs real audience segment counts (geographic / age /
  // referral / acquisition); demographics rolls them up by segment.
  const CRT_DEMO_SEGMENTS = ["geography", "age", "referral", "device", "acquisition"];
  registerLensAction("creator", "audience-demographic-log", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const dSeg = crtStrictEnum(params.segment, CRT_DEMO_SEGMENTS, "Segment", "");
    if (dSeg.error || !dSeg.value) return { ok: false, error: dSeg.error || `segment must be one of ${CRT_DEMO_SEGMENTS.join("|")}` };
    const segment = dSeg.value;
    const dLabel = crtStrictStr(params.label, 80, "Segment label");
    const dCount = crtStrictNum(params.count, "Segment count");
    const dDate = crtStrictDate(params.date, "Segment date");
    const dErr = crtFirstError(dLabel, dCount, dDate);
    if (dErr) return { ok: false, error: dErr };
    const label = dLabel.value || "";
    if (!label) return { ok: false, error: "label required (e.g. 'United States', '25-34')" };
    if (dCount.value === undefined) return { ok: false, error: "Segment count must be a number — nothing was changed." };
    const count = Math.round(dCount.value);
    const entry = {
      id: crtId("dmo"), segment, label, count,
      date: dDate.value || crtDay(crtNow()), at: crtNow(),
    };
    crtListB(s.demographics, crtAid(ctx)).push(entry);
    saveCrtState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("creator", "audience-demographics", (ctx, _a, params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const all = s.demographics.get(crtAid(ctx)) || [];
    // Latest entry per (segment,label) pair wins — re-logging a label updates it.
    const latest = new Map();
    for (const e of all) {
      const k = `${e.segment}::${e.label}`;
      const prev = latest.get(k);
      if (!prev || e.at > prev.at) latest.set(k, e);
    }
    const wanted = params.segment ? [crtPick(params.segment, CRT_DEMO_SEGMENTS, "")] : CRT_DEMO_SEGMENTS;
    const segments = {};
    for (const seg of wanted) {
      if (!seg) continue;
      const rows = [...latest.values()].filter((e) => e.segment === seg);
      const total = rows.reduce((a, r) => a + r.count, 0);
      segments[seg] = {
        total,
        breakdown: rows
          .map((r) => ({
            label: r.label, count: r.count,
            share: total > 0 ? Math.round((r.count / total) * 10000) / 100 : 0,
          }))
          .sort((a, b) => b.count - a.count),
      };
    }
    return { ok: true, result: { segments, segmentNames: wanted.filter(Boolean) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [M] Membership tiers / recurring subscriptions ──────────────────
  registerLensAction("creator", "membership-tier-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const tName = crtStrictStr(params.name, 60, "Tier name");
    const tPrice = crtStrictNum(params.priceMonthly, "Tier price");
    const tPerks = crtStrictList(params.perks, 12, 120, "Tier perks");
    const tDesc = crtStrictStr(params.description, 300, "Tier description");
    const tErr = crtFirstError(tName, tPrice, tPerks, tDesc);
    if (tErr) return { ok: false, error: tErr };
    const name = tName.value || "";
    if (!name) return { ok: false, error: "tier name required" };
    const priceMonthly = tPrice.value || 0;
    if (!(priceMonthly > 0)) return { ok: false, error: "priceMonthly must be positive" };
    const tier = {
      id: crtId("tier"), name,
      priceMonthly: Math.round(priceMonthly * 100) / 100,
      perks: tPerks.value || [],
      description: tDesc.value || null,
      createdAt: crtNow(),
    };
    crtListB(s.tiers, crtAid(ctx)).push(tier);
    saveCrtState();
    return { ok: true, result: { tier } };
  });

  registerLensAction("creator", "membership-tier-list", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const subs = s.subscriptions.get(userId) || [];
    const tiers = (s.tiers.get(userId) || []).map((t) => {
      const active = crtActiveSubs(subs).filter((sub) => sub.tierId === t.id);
      return {
        ...t,
        activeSubscribers: active.length,
        monthlyRevenue: Math.round(active.length * t.priceMonthly * 100) / 100,
      };
    });
    return { ok: true, result: { tiers, count: tiers.length } };
  });

  registerLensAction("creator", "membership-tier-delete", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const arr = s.tiers.get(userId) || [];
    const i = arr.findIndex((t) => t.id === params.id);
    if (i < 0) return { ok: false, error: "tier not found" };
    const hasActive = (s.subscriptions.get(userId) || [])
      .some((sub) => sub.tierId === params.id && sub.status === "active");
    if (hasActive) return { ok: false, error: "cannot delete a tier with active subscribers" };
    arr.splice(i, 1);
    saveCrtState();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("creator", "subscription-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const tier = (s.tiers.get(userId) || []).find((t) => t.id === params.tierId);
    if (!tier) return { ok: false, error: "tier not found" };
    const fSup = crtStrictStr(params.supporter, 80, "Supporter");
    if (fSup.error) return { ok: false, error: fSup.error };
    const supporter = fSup.value || "";
    if (!supporter) return { ok: false, error: "supporter name/handle required" };
    const dupSub = crtActiveSubs(s.subscriptions.get(userId) || [])
      .find((sub) => sub.tierId === tier.id && String(sub.supporter).toLowerCase() === supporter.toLowerCase());
    if (dupSub) {return { ok: true, result: { subscription: dupSub, deduped: true },
      note: `${supporter} is already an active supporter on ${tier.name} — no duplicate row was made.` };}
    const sub = {
      id: crtId("sub"), tierId: tier.id, tierName: tier.name,
      supporter, priceMonthly: tier.priceMonthly,
      status: "active", startedAt: crtNow(), cancelledAt: null,
    };
    crtListB(s.subscriptions, userId).push(sub);
    saveCrtState();
    return { ok: true, result: { subscription: sub } };
  });

  registerLensAction("creator", "subscription-list", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let subs = [...(s.subscriptions.get(crtAid(ctx)) || [])];
    const status = crtPick(params.status, ["active", "cancelled", "all"], "all");
    if (status !== "all") subs = subs.filter((sub) => sub.status === status);
    if (params.tierId) subs = subs.filter((sub) => sub.tierId === String(params.tierId));
    subs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return { ok: true, result: { subscriptions: subs, count: subs.length } };
  });

  registerLensAction("creator", "subscription-cancel", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sub = (s.subscriptions.get(crtAid(ctx)) || []).find((x) => x.id === params.id);
    if (!sub) return { ok: false, error: "subscription not found" };
    if (sub.status === "cancelled") return { ok: false, error: "already cancelled" };
    sub.status = "cancelled";
    sub.cancelledAt = crtNow();
    saveCrtState();
    return { ok: true, result: { subscription: sub } };
  });

  registerLensAction("creator", "membership-summary", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const subs = s.subscriptions.get(userId) || [];
    const active = crtActiveSubs(subs);
    const mrr = Math.round(active.reduce((a, sub) => a + crtNum(sub.priceMonthly), 0) * 100) / 100;
    return {
      ok: true,
      result: {
        tierCount: (s.tiers.get(userId) || []).length,
        activeSubscribers: active.length,
        cancelledSubscribers: subs.filter((sub) => sub.status === "cancelled").length,
        mrr,
        arr: Math.round(mrr * 12 * 100) / 100,
        avgRevenuePerSupporter: active.length
          ? Math.round((mrr / active.length) * 100) / 100 : 0,
      },
    };
  });

  // ── [S] Payout history ledger ───────────────────────────────────────
  registerLensAction("creator", "payout-record", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pAmt = crtStrictNum(params.amount, "Payout amount");
    const pMethod = crtStrictEnum(params.method, ["bank", "stripe", "paypal", "crypto", "other"], "Payout method", "bank");
    const pStatus = crtStrictEnum(params.status, ["pending", "completed", "failed"], "Payout status", "pending");
    const pRef = crtStrictStr(params.reference, 80, "Payout reference");
    const pNote = crtStrictStr(params.note, 200, "Payout note");
    const pErr = crtFirstError(pAmt, pMethod, pStatus, pRef, pNote);
    if (pErr) return { ok: false, error: pErr };
    const amount = pAmt.value || 0;
    if (!(amount > 0)) return { ok: false, error: "amount must be positive" };
    const payout = {
      id: crtId("pay"),
      amount: Math.round(amount * 100) / 100,
      method: pMethod.value,
      status: pStatus.value,
      reference: pRef.value || null,
      note: pNote.value || null,
      at: crtNow(),
      completedAt: null,
    };
    if (payout.status === "completed") payout.completedAt = crtNow();
    crtListB(s.payouts, crtAid(ctx)).push(payout);
    saveCrtState();
    return { ok: true, result: { payout } };
  });

  registerLensAction("creator", "payout-update-status", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const payout = (s.payouts.get(crtAid(ctx)) || []).find((p) => p.id === params.id);
    if (!payout) return { ok: false, error: "payout not found" };
    const uStatus = crtStrictEnum(params.status, ["pending", "completed", "failed"], "Payout status", payout.status);
    if (uStatus.error) return { ok: false, error: uStatus.error };
    payout.status = uStatus.value;
    if (payout.status === "completed" && !payout.completedAt) payout.completedAt = crtNow();
    saveCrtState();
    return { ok: true, result: { payout } };
  });

  registerLensAction("creator", "payout-history", (ctx, _a, params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let payouts = [...(s.payouts.get(crtAid(ctx)) || [])];
    const status = crtPick(params.status, ["pending", "completed", "failed", "all"], "all");
    if (status !== "all") payouts = payouts.filter((p) => p.status === status);
    payouts.sort((a, b) => b.at.localeCompare(a.at));
    const all = s.payouts.get(crtAid(ctx)) || [];
    return {
      ok: true,
      result: {
        payouts, count: payouts.length,
        totals: {
          completed: Math.round(all.filter((p) => p.status === "completed")
            .reduce((a, p) => a + p.amount, 0) * 100) / 100,
          pending: Math.round(all.filter((p) => p.status === "pending")
            .reduce((a, p) => a + p.amount, 0) * 100) / 100,
          failed: Math.round(all.filter((p) => p.status === "failed")
            .reduce((a, p) => a + p.amount, 0) * 100) / 100,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [S] Scheduled publishing ────────────────────────────────────────
  registerLensAction("creator", "publish-queue-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const qTitle = crtStrictStr(params.title, 200, "Queued title");
    const qRelease = crtStrictStr(params.releaseAt, 40, "Release time");
    const qFormat = crtStrictEnum(params.format, CRT_FORMATS, "Format", "post");
    const qPlat = crtStrictStr(params.platform, 60, "Platform");
    const qBody = crtStrictStr(params.body, 4000, "Queued body");
    const qContent = crtStrictStr(params.contentId, 60, "Creation id");
    const qErr = crtFirstError(qTitle, qRelease, qFormat, qPlat, qBody, qContent);
    if (qErr) return { ok: false, error: qErr };
    const title = qTitle.value || "";
    if (!title) return { ok: false, error: "title required" };
    const releaseAt = qRelease.value || "";
    const releaseTime = Date.parse(releaseAt);
    if (!Number.isFinite(releaseTime)) {
      return { ok: false, error: "releaseAt must be a valid ISO timestamp" };
    }
    const contentId = qContent.value || null;
    if (contentId && !(s.content.get(crtAid(ctx)) || []).some((c) => c.id === contentId)) {
      return { ok: false, error: "content not found" };
    }
    const queued = {
      id: crtId("pub"), title,
      format: qFormat.value,
      platform: qPlat.value || null,
      body: qBody.value || null,
      releaseAt: new Date(releaseTime).toISOString(),
      contentId,
      status: "scheduled",
      createdAt: crtNow(), publishedAt: null,
    };
    crtListB(s.publishQueue, crtAid(ctx)).push(queued);
    saveCrtState();
    return { ok: true, result: { queued } };
  });

  registerLensAction("creator", "publish-queue-list", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let q = [...(s.publishQueue.get(crtAid(ctx)) || [])];
    const status = crtPick(params.status, ["scheduled", "published", "cancelled", "all"], "all");
    if (status !== "all") q = q.filter((x) => x.status === status);
    q.sort((a, b) => a.releaseAt.localeCompare(b.releaseAt));
    const nowMs = Date.now();
    return {
      ok: true,
      result: {
        queue: q.map((x) => ({
          ...x,
          overdue: x.status === "scheduled" && Date.parse(x.releaseAt) <= nowMs,
        })),
        count: q.length,
      },
    };
  });

  registerLensAction("creator", "publish-queue-cancel", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const item = (s.publishQueue.get(crtAid(ctx)) || []).find((x) => x.id === params.id);
    if (!item) return { ok: false, error: "queued item not found" };
    if (item.status !== "scheduled") return { ok: false, error: "only scheduled items can be cancelled" };
    item.status = "cancelled";
    saveCrtState();
    return { ok: true, result: { cancelled: item.id } };
  });

  registerLensAction("creator", "publish-queue-run-due", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const nowMs = Date.now();
    const published = [];
    for (const item of s.publishQueue.get(userId) || []) {
      if (item.status !== "scheduled") continue;
      if (Date.parse(item.releaseAt) > nowMs) continue;
      item.status = "published";
      item.publishedAt = crtNow();
      // If linked to a pipeline content item, flip it to published too.
      if (item.contentId) {
        const linked = (s.content.get(userId) || []).find((c) => c.id === item.contentId);
        if (linked && linked.stage !== "published") {
          linked.stage = "published";
          if (!linked.publishedAt) linked.publishedAt = crtNow();
        }
      }
      published.push({ id: item.id, title: item.title, publishedAt: item.publishedAt });
    }
    saveCrtState();
    return { ok: true, result: { published, count: published.length } };
  });

  // ── [S] Comment / community management ──────────────────────────────
  registerLensAction("creator", "comment-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cmAuthor = crtStrictStr(params.author, 80, "Feedback author");
    const cmBody = crtStrictStr(params.body, 2000, "Feedback body");
    const cmContent = crtStrictStr(params.contentId, 60, "Creation id");
    const cmErr = crtFirstError(cmAuthor, cmBody, cmContent);
    if (cmErr) return { ok: false, error: cmErr };
    const author = cmAuthor.value || "";
    if (!author) return { ok: false, error: "author required" };
    const body = cmBody.value || "";
    if (!body) return { ok: false, error: "comment body required" };
    const contentId = cmContent.value || null;
    if (contentId && !(s.content.get(crtAid(ctx)) || []).some((c) => c.id === contentId)) {
      return { ok: false, error: "content not found" };
    }
    const comment = {
      id: crtId("cmt"),
      contentId,
      author, body,
      status: "open",      // open | replied | hidden | resolved
      pinned: false,
      reply: null,
      at: crtNow(), updatedAt: crtNow(),
    };
    crtListB(s.comments, crtAid(ctx)).push(comment);
    saveCrtState();
    return { ok: true, result: { comment } };
  });

  registerLensAction("creator", "comment-list", (ctx, _a, params = {}) => {
  try {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let arr = [...(s.comments.get(crtAid(ctx)) || [])];
    const status = crtPick(params.status, ["open", "replied", "hidden", "resolved", "all"], "all");
    if (status !== "all") arr = arr.filter((c) => c.status === status);
    if (params.contentId) arr = arr.filter((c) => c.contentId === String(params.contentId));
    // Pinned first, then newest.
    arr.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.at.localeCompare(a.at);
    });
    const all = s.comments.get(crtAid(ctx)) || [];
    return {
      ok: true,
      result: {
        comments: arr, count: arr.length,
        byStatus: {
          open: all.filter((c) => c.status === "open").length,
          replied: all.filter((c) => c.status === "replied").length,
          hidden: all.filter((c) => c.status === "hidden").length,
          resolved: all.filter((c) => c.status === "resolved").length,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("creator", "comment-update", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const comment = (s.comments.get(crtAid(ctx)) || []).find((c) => c.id === params.id);
    if (!comment) return { ok: false, error: "comment not found" };
    const cuStatus = params.status === undefined ? { value: undefined }
      : crtStrictEnum(params.status, ["open", "replied", "hidden", "resolved"], "Feedback status", undefined);
    const cuReply = crtStrictStr(params.reply, 2000, "Reply");
    const cuPinned = crtStrictBool(params.pinned, "Pinned");
    const cuErr = crtFirstError(cuStatus, cuReply, cuPinned);
    if (cuErr) return { ok: false, error: cuErr };
    if (cuStatus.value !== undefined) comment.status = cuStatus.value;
    if (cuReply.value !== undefined) {
      comment.reply = cuReply.value || null;
      if (cuReply.value && comment.status === "open") comment.status = "replied";
    }
    if (cuPinned.value !== undefined) comment.pinned = cuPinned.value;
    comment.updatedAt = crtNow();
    saveCrtState();
    return { ok: true, result: { comment } };
  });

  registerLensAction("creator", "comment-delete", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.comments.get(crtAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "comment not found" };
    arr.splice(i, 1);
    saveCrtState();
    return { ok: true, result: { deleted: params.id } };
  });
  // ─── Creator Studio v2 (approved look 2026-12-22 17:41 ET) ──────
  // Record only: sales/supporters/payouts are records. Sales totals are
  // per currency with On Concord vs received-elsewhere halves apart;
  // legacy entries without currency stay unstated, never merged.
  // Profile draft is not published until publish is confirmed.
  // Feedback reply is recorded, not sent. Audience is entered /
  // imported snapshots — nothing pulled live.
  function studioMap(s, key) {
    if (!(s[key] instanceof Map)) s[key] = new Map();
    return s[key];
  }
  function studioSettings(s, userId) {
    const m = studioMap(s, "studioSettings");
    if (!m.has(userId)) m.set(userId, { currency: "" });
    return m.get(userId);
  }
  function studioProfile(s, userId) {
    const m = studioMap(s, "studioProfile");
    if (!m.has(userId)) m.set(userId, { draft: null, published: null, publishedAt: null });
    return m.get(userId);
  }
  function studioProfileView(s, userId) {
    const p = studioProfile(s, userId);
    const dirty = JSON.stringify(p.draft || null) !== JSON.stringify(p.published || null);
    return { draft: p.draft, published: p.published, publishedAt: p.publishedAt, dirty };
  }
  function studioSales(s, userId) {
    const entries = [...(s.revenue.get(userId) || [])].sort((a, b) => b.date.localeCompare(a.date));
    const byCur = new Map();
    for (const e of entries) {
      const cur = e.currency || "";
      if (!byCur.has(cur)) byCur.set(cur, { currency: cur, concord: 0, elsewhere: 0, unstated: 0, total: 0, count: 0 });
      const row = byCur.get(cur);
      const kind = e.sourceKind === "concord" ? "concord" : e.sourceKind === "elsewhere" ? "elsewhere" : "unstated";
      row[kind] = Math.round((row[kind] + e.amount) * 100) / 100;
      row.total = Math.round((row.total + e.amount) * 100) / 100;
      row.count++;
    }
    return {
      entries, byCurrency: [...byCur.values()],
      note: "Payments are not open yet — this is a record, no money moves here. Totals are per currency; On Concord and received-elsewhere halves stay apart; entries without a stated currency are never merged into a currency total.",
    };
  }
  function studioAudience(s, userId) {
    const audience = s.audience.get(userId) || [];
    const platforms = (s.platforms.get(userId) || []).map((p) => {
      const snaps = crtCollapseSnaps(audience.filter((a) => a.platformId === p.id));
      const latest = snaps.length ? snaps[snaps.length - 1] : null;
      const first = snaps.length ? snaps[0] : null;
      return {
        id: p.id, name: p.name, handle: p.handle,
        followers: latest ? latest.followers : 0,
        growth: latest && first ? latest.followers - first.followers : 0,
        latestDate: latest ? latest.date : null,
        snapshots: snaps.length,
      };
    });
    return {
      platforms,
      outsideTotal: platforms.reduce((a, p) => a + p.followers, 0),
      note: "Outside platforms are numbers you entered or imported from file, dated by snapshot. Nothing here is pulled live. Concord followers are counted separately where shown.",
    };
  }
  function studioFeedback(s, userId) {
    const comments = [...(s.comments.get(userId) || [])].sort((a, b) => b.at.localeCompare(a.at));
    const byCategory = { praise: 0, request: 0, question: 0, other: 0 };
    for (const c of comments) byCategory[c.category || "other"] = (byCategory[c.category || "other"] || 0) + 1;
    return {
      comments, total: comments.length, byCategory,
      open: comments.filter((c) => c.status === "open").length,
      note: "Feedback recorded here (entered or imported). Replies are recorded in the studio — nothing is sent to the author from here.",
    };
  }

  registerLensAction("creator", "studio-board", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const creations = [...(s.content.get(userId) || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const byStage = {};
    for (const st of CRT_STAGES) byStage[st] = creations.filter((c) => c.stage === st).length;
    const subs = s.subscriptions.get(userId) || [];
    const tiers = (s.tiers.get(userId) || []).map((t) => ({
      ...t,
      activeSubscribers: crtActiveSubs(subs).filter((sub) => sub.tierId === t.id).length,
    }));
    const payouts = [...(s.payouts.get(userId) || [])].sort((a, b) => b.at.localeCompare(a.at));
    const queue = [...(s.publishQueue.get(userId) || [])].sort((a, b) => a.releaseAt.localeCompare(b.releaseAt));
    let dtuCount = 0, publishedDtus = 0;
    const STATE = globalThis._concordSTATE;
    if (STATE?.dtus) {
      for (const dtu of STATE.dtus.values?.() ?? []) {
        if (dtu.ownerUserId !== userId) continue;
        dtuCount++;
        if (dtu.visibility === "marketplace" || dtu.visibility === "public") publishedDtus++;
      }
    }
    return { ok: true, result: {
      settings: studioSettings(s, userId),
      creations, byStage,
      feedback: studioFeedback(s, userId),
      sales: studioSales(s, userId),
      audience: studioAudience(s, userId),
      profile: studioProfileView(s, userId),
      tiers, subscriptions: subs,
      supportersNote: "Supporters you recorded — charging supporters is not open yet, so tier prices are stated prices, not charges, and no MRR is claimed as income.",
      payouts,
      payoutsNote: "Payout ledger is your record of money received elsewhere. Concord pays nothing out here; completed means you recorded it completed.",
      queue,
      goal: s.goal.get(userId) || null,
      concord: { dtuCount, publishedDtus },
      demographics: s.demographics.get(userId) || [],
    } };
  });

  registerLensAction("creator", "studio-settings", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const settings = studioSettings(s, crtAid(ctx));
    const setCur = crtStrictStr(params.currency, 8, "Currency");
    if (setCur.error) return { ok: false, error: setCur.error };
    if (setCur.value !== undefined) {
      const cur = setCur.value.toUpperCase();
      if (cur && !/^[A-Z]{3}$/.test(cur)) return { ok: false, error: "Currency must be a 3-letter code (e.g. USD) or blank." };
      settings.currency = cur;
    }
    saveCrtState();
    return { ok: true, result: { settings, note: settings.currency
      ? `New sales records default to ${settings.currency}; each entry keeps its own stated currency.`
      : "No default currency — each sales record states its own or stays unstated." } };
  });

  registerLensAction("creator", "studio-revenue-add", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const rAmt = crtStrictNum(params.amount, "Amount");
    const rNote = crtStrictStr(params.note, 200, "Sales note");
    const rCur = crtStrictCurrency(params.currency);
    const rSource = crtStrictEnum(params.source, CRT_REVENUE_SOURCES, "Source", "other");
    const rDate = crtStrictDate(params.date, "Sales date");
    const rContent = crtStrictStr(params.contentId, 60, "Creation id");
    const rErr = crtFirstError(rAmt, rNote, rCur, rSource, rDate, rContent);
    if (rContent.value && !(s.content.get(userId) || []).some((c) => c.id === rContent.value))
      {return { ok: false, error: "That creation is not in your studio — nothing was recorded." };}
    if (rErr) return { ok: false, error: rErr };
    const amount = rAmt.value || 0;
    if (!(amount > 0)) return { ok: false, error: "amount must be positive" };
    if (!["concord", "elsewhere"].includes(String(params.sourceKind))) {
      return { ok: false, error: "Say where it was recorded: sourceKind concord (On Concord) or elsewhere (received elsewhere — you entered it)." };
    }
    const currency = rCur.value || studioSettings(s, userId).currency || null;
    const entry = {
      id: crtId("rev"),
      source: rSource.value,
      sourceKind: String(params.sourceKind),
      currency,
      amount: Math.round(amount * 100) / 100,
      note: rNote.value || null,
      contentId: rContent.value || null,
      date: rDate.value || crtDay(crtNow()),
      at: crtNow(),
    };
    crtListB(s.revenue, userId).push(entry);
    saveCrtState();
    return { ok: true, result: { entry, note: `Recorded ${entry.currency ? entry.currency + " " : ""}${entry.amount} (${entry.sourceKind === "concord" ? "On Concord" : "received elsewhere — you entered it"}). Payments are not open yet — no money moved.` } };
  });

  registerLensAction("creator", "studio-profile-save", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const prName = crtStrictStr(params.displayName, 80, "Display name");
    const prBio = crtStrictStr(params.bio, 500, "Bio");
    const prLinks = crtStrictList(params.links, 8, 300, "Profile links");
    const prFeat = crtStrictList(params.featuredContentIds, 6, 60, "Featured creations");
    const prErr = crtFirstError(prName, prBio, prLinks, prFeat);
    if (prErr) return { ok: false, error: prErr };
    const displayName = prName.value || "";
    if (!displayName) return { ok: false, error: "Display name required for the profile draft." };
    const links = prLinks.value || [];
    const linkErr = crtHttpsLinkError(links);
    if (linkErr) return { ok: false, error: linkErr };
    const featured = prFeat.value || [];
    const ownContent = s.content.get(userId) || [];
    for (const fid of featured) {
      if (!ownContent.some((c) => c.id === fid))
        {return { ok: false, error: "A featured creation is not in your studio — nothing was saved. Pick from your own creations." };}
    }
    const profile = studioProfile(s, userId);
    profile.draft = {
      displayName,
      bio: prBio.value || "",
      links,
      featuredContentIds: featured,
      savedAt: crtNow(),
    };
    saveCrtState();
    return { ok: true, result: { profile: studioProfileView(s, userId),
      note: "Draft saved — not published yet. Visitors still see the last published profile, if any." } };
  });

  registerLensAction("creator", "studio-profile-publish", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const profile = studioProfile(s, userId);
    if (!profile.draft) return { ok: false, error: "Save a profile draft before publishing." };
    profile.published = JSON.parse(JSON.stringify(profile.draft));
    profile.publishedAt = crtNow();
    saveCrtState();
    return { ok: true, result: { profile: studioProfileView(s, userId),
      note: `Profile published ${profile.publishedAt} — preview as visitor now shows exactly this. Later draft edits stay unpublished until you publish again.` } };
  });

  registerLensAction("creator", "studio-comment-category", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const comment = (s.comments.get(crtAid(ctx)) || []).find((c) => c.id === params.id);
    if (!comment) return { ok: false, error: "comment not found" };
    if (!["praise", "request", "question", "other"].includes(String(params.category))) {
      return { ok: false, error: "category must be praise|request|question|other" };
    }
    comment.category = String(params.category);
    comment.updatedAt = crtNow();
    saveCrtState();
    return { ok: true, result: { comment } };
  });

  registerLensAction("creator", "studio-comment-reply", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const comment = (s.comments.get(crtAid(ctx)) || []).find((c) => c.id === params.id);
    if (!comment) return { ok: false, error: "comment not found" };
    const rp = crtStrictStr(params.reply, 2000, "Reply");
    if (rp.error) return { ok: false, error: rp.error };
    const reply = rp.value || "";
    if (!reply) return { ok: false, error: "Write the reply first." };
    comment.reply = reply;
    if (comment.status === "open") comment.status = "replied";
    comment.updatedAt = crtNow();
    saveCrtState();
    return { ok: true, result: { comment,
      note: "Reply recorded in the studio — not sent to the author from here. Send it where the feedback came from." } };
  });

  registerLensAction("creator", "studio-media-kit", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const asOf = crtDay(crtNow());
    const creations = s.content.get(userId) || [];
    const published = creations.filter((c) => c.stage === "published");
    const audience = studioAudience(s, userId);
    const feedback = studioFeedback(s, userId);
    const sales = studioSales(s, userId);
    const profile = studioProfileView(s, userId);
    const activeSubs = crtActiveSubs(s.subscriptions.get(userId) || []).length;
    const lines = [
      { label: "Published creations", value: published.length, source: "Creator Studio pipeline (stage = published)", asOf },
      { label: "Creations in studio", value: creations.length, source: "Creator Studio pipeline, all stages", asOf },
      { label: "Outside audience (entered/imported)", value: audience.outsideTotal, source: audience.platforms.map((p) => `${p.name} latest snapshot ${p.latestDate || "none"}`).join("; ") || "no platforms recorded", asOf },
      { label: "Feedback recorded", value: feedback.total, source: "Creator Studio feedback inbox (entered/imported)", asOf },
      { label: "Recorded supporters (active)", value: activeSubs, source: "Creator Studio supporter records — charging is not open yet", asOf },
      ...sales.byCurrency.map((c) => ({
        label: `Recorded sales ${c.currency || "(currency not stated)"}`,
        value: c.total,
        source: `Creator Studio sales record: On Concord ${c.concord}, received elsewhere ${c.elsewhere}${c.unstated ? `, unstated half ${c.unstated}` : ""} — payments are not open yet, this is a record`,
        asOf,
      })),
    ];
    // Published profile ONLY (audit 7-10): a draft name/bio must
    // never ride a downloadable kit as if visitor-facing.
    const name = profile.published?.displayName || "Creator";
    const text = [
      `${name} — Media Kit (built ${asOf})`,
      profile.published ? (profile.published.bio || "") : "No published profile yet — draft name and bio are not included in this kit.",
      ...lines.map((l) => `${l.label}: ${l.value} [source: ${l.source}; as of ${l.asOf}]`),
      "Every number above carries its source and date. Audience and sales are creator-entered records, not live pulls; payments on Concord are not open yet.",
    ].filter(Boolean).join("\n");
    return { ok: true, result: { lines, text, filename: "creator-media-kit.txt", builtAt: crtNow(),
      note: "Media kit built from studio records — every number carries source and date." } };
  });

  registerLensAction("creator", "studio-export", (ctx, _a, _params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const payload = {
      provenance: "Provenance: Creator (Creator Studio) export — your creations, platforms, audience snapshots, sales records, feedback, tiers, supporters and profile. Sales/supporters are records; payments and charging are not open yet.",
      exportedAt: crtNow(),
      settings: studioSettings(s, userId),
      profile: studioProfileView(s, userId),
      content: s.content.get(userId) || [],
      platforms: s.platforms.get(userId) || [],
      audience: s.audience.get(userId) || [],
      revenue: s.revenue.get(userId) || [],
      comments: s.comments.get(userId) || [],
      tiers: s.tiers.get(userId) || [],
      subscriptions: s.subscriptions.get(userId) || [],
    };
    return { ok: true, result: { filename: "creator-studio.json", content: JSON.stringify(payload, null, 2) } };
  });

  registerLensAction("creator", "studio-import", (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const rows = Array.isArray(params.content) ? params.content : null;
    const bucketNames = ["platforms", "audience", "revenue", "comments", "tiers", "subscriptions"];
    const hasBuckets = bucketNames.some((b) => params[b] !== undefined)
      || params.profile !== undefined || params.settings !== undefined;
    if (!rows && !hasBuckets) return { ok: false, error: "Import needs a Creator Studio export (content array and/or export buckets)." };
    const mine = crtListB(s.content, userId);
    // Own export writes null for absent optionals — null means absent
    // on import, never a bogus value (walk-found round-trip defect).
    const absent = (v) => (v === null ? undefined : v);
    let imported = 0, deduped = 0;
    const rejected = [];
    // Nested rows strict (audit 7-10): object platform, over-long
    // notes, impossible dates, bogus stage/format reject the row.
    for (const [i, row] of (rows || []).entries()) {
      if (i >= 200) { rejected.push(`row ${i + 1}: over the 200-creation import cap`); continue; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`row ${i + 1}: not a creation record`); continue; }
      const iTitle = crtStrictStr(row.title, 200, "Creation title");
      const iPlat = crtStrictStr(absent(row.platform), 60, "Platform");
      const iNotes = crtStrictStr(absent(row.notes), 1000, "Notes");
      const iFormat = crtStrictEnum(absent(row.format), CRT_FORMATS, "Format", "other");
      const iStage = crtStrictEnum(absent(row.stage), CRT_STAGES, "Stage", "idea");
      const iDate = crtStrictDate(absent(row.scheduledDate), "Scheduled date");
      const iErr = crtFirstError(iTitle, iPlat, iNotes, iFormat, iStage, iDate);
      if (iErr) { rejected.push(`row ${i + 1}: ${iErr}`); continue; }
      const title = iTitle.value || "";
      if (!title) { rejected.push(`row ${i + 1}: no title`); continue; }
      if (mine.some((c) => c.title.toLowerCase() === title.toLowerCase())) { deduped++; continue; }
      mine.push({
        id: crtId("con"), title,
        format: iFormat.value,
        platform: iPlat.value || null,
        stage: iStage.value,
        scheduledDate: iDate.value,
        notes: iNotes.value || null,
        views: 0, clicks: 0, conversions: 0, citations: 0, revenue: 0,
        createdAt: crtNow(),
        publishedAt: iStage.value === "published" ? crtNow() : null,
      });
      imported++;
    }
    // Export buckets are imported/deduped/rejected by name — never
    // silently ignored (audit 7-10). Each bucket reconciles.
    const buckets = {};
    const bucketRows = (name) => {
      if (params[name] === undefined) return null;
      if (!Array.isArray(params[name])) { buckets[name] = { imported: 0, deduped: 0, rejected: [`${name} is not a list`] }; return null; }
      buckets[name] = { imported: 0, deduped: 0, rejected: [] };
      return params[name].slice(0, 500);
    };
    const platIdRemap = new Map();
    const platRows = bucketRows("platforms");
    if (platRows) {
      const plats = crtListB(s.platforms, userId);
      platRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.platforms.rejected.push(`row ${i + 1}: not a platform record`); return; }
        const n = crtStrictStr(row.name, 60, "Platform name");
        const h = crtStrictStr(absent(row.handle), 80, "Handle");
        const e = crtFirstError(n, h);
        if (e || !n.value) { buckets.platforms.rejected.push(`row ${i + 1}: ${e || "no platform name"}`); return; }
        const existingPlat = plats.find((p) => p.name.toLowerCase() === n.value.toLowerCase());
        if (existingPlat) {
          if (typeof row.id === "string") platIdRemap.set(row.id, existingPlat.id);
          buckets.platforms.deduped++; return;
        }
        const newPlat = { id: crtId("plt"), name: n.value, handle: h.value || null, createdAt: crtNow() };
        plats.push(newPlat);
        if (typeof row.id === "string") platIdRemap.set(row.id, newPlat.id);
        buckets.platforms.imported++;
      });
    }
    const audRows = bucketRows("audience");
    if (audRows) {
      const plats = s.platforms.get(userId) || [];
      const aud = crtListB(s.audience, userId);
      audRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.audience.rejected.push(`row ${i + 1}: not a snapshot record`); return; }
        const f = crtStrictNum(row.followers, "Followers");
        const d = crtStrictDate(row.date, "Snapshot date");
        const pn = crtStrictStr(row.platformName ?? row.platform, 60, "Platform name");
        const e = crtFirstError(f, d, pn);
        if (e || f.value === undefined || !d.value) { buckets.audience.rejected.push(`row ${i + 1}: ${e || "snapshot needs followers and a date"}`); return; }
        const plat = plats.find((p) => p.id === (platIdRemap.get(row.platformId) || row.platformId))
          || (pn.value ? plats.find((p) => p.name.toLowerCase() === pn.value.toLowerCase()) : null);
        if (!plat) { buckets.audience.rejected.push(`row ${i + 1}: platform not in studio (import platforms first)`); return; }
        const followers = Math.round(f.value);
        const existing = aud.find((a) => a.platformId === plat.id && a.date === d.value);
        if (existing && existing.followers === followers) { buckets.audience.deduped++; return; }
        if (existing) { existing.followers = followers; buckets.audience.imported++; return; }
        aud.push({ id: crtId("aud"), platformId: plat.id, followers, date: d.value });
        buckets.audience.imported++;
      });
    }
    const revRows = bucketRows("revenue");
    if (revRows) {
      const rev = crtListB(s.revenue, userId);
      revRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.revenue.rejected.push(`row ${i + 1}: not a sales record`); return; }
        const amt = crtStrictNum(row.amount, "Amount");
        const cur = crtStrictCurrency(row.currency);
        const src = crtStrictEnum(row.source, CRT_REVENUE_SOURCES, "Source", "other");
        const kind = row.sourceKind === undefined || row.sourceKind === null ? { value: null }
          : crtStrictEnum(row.sourceKind, ["concord", "elsewhere"], "Sales half", null);
        const d = crtStrictDate(row.date, "Sales date");
        const note = crtStrictStr(absent(row.note), 200, "Sales note");
        const e = crtFirstError(amt, cur, src, kind, d, note);
        if (e || !(amt.value > 0)) { buckets.revenue.rejected.push(`row ${i + 1}: ${e || "amount must be positive"}`); return; }
        const entry = { amount: Math.round(amt.value * 100) / 100, currency: cur.value, source: src.value,
          sourceKind: kind.value, date: d.value || crtDay(crtNow()), note: note.value || null };
        const dup = rev.some((x) => x.amount === entry.amount && (x.currency || null) === entry.currency
          && x.source === entry.source && (x.sourceKind || null) === entry.sourceKind
          && x.date === entry.date && (x.note || null) === entry.note);
        if (dup) { buckets.revenue.deduped++; return; }
        rev.push({ id: crtId("rev"), ...entry, at: crtNow() });
        buckets.revenue.imported++;
      });
    }
    const comRows = bucketRows("comments");
    if (comRows) {
      const coms = crtListB(s.comments, userId);
      comRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.comments.rejected.push(`row ${i + 1}: not a feedback record`); return; }
        const author = crtStrictStr(row.author, 80, "Feedback author");
        const body = crtStrictStr(row.body ?? row.text, 2000, "Feedback body");
        const cat = absent(row.category) === undefined ? { value: "other" }
          : crtStrictEnum(row.category, ["praise", "request", "question", "other"], "Feedback category", "other");
        const e = crtFirstError(author, body, cat);
        if (e || !author.value || !body.value) { buckets.comments.rejected.push(`row ${i + 1}: ${e || "feedback needs author and body"}`); return; }
        if (coms.some((c) => c.author === author.value && c.body === body.value)) { buckets.comments.deduped++; return; }
        coms.push({ id: crtId("cmt"), contentId: null, author: author.value, body: body.value,
          category: cat.value, status: "open", pinned: false, reply: null, at: crtNow(), updatedAt: crtNow() });
        buckets.comments.imported++;
      });
    }
    const tierRows = bucketRows("tiers");
    if (tierRows) {
      const tiers = crtListB(s.tiers, userId);
      tierRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.tiers.rejected.push(`row ${i + 1}: not a tier record`); return; }
        const n = crtStrictStr(row.name, 60, "Tier name");
        const price = crtStrictNum(row.priceMonthly, "Tier price");
        const perks = crtStrictList(row.perks, 12, 120, "Tier perks");
        const desc = crtStrictStr(absent(row.description), 300, "Tier description");
        const e = crtFirstError(n, price, perks, desc);
        if (e || !n.value || !(price.value > 0)) { buckets.tiers.rejected.push(`row ${i + 1}: ${e || "tier needs name and positive price"}`); return; }
        if (tiers.some((t) => t.name.toLowerCase() === n.value.toLowerCase())) { buckets.tiers.deduped++; return; }
        tiers.push({ id: crtId("tier"), name: n.value, priceMonthly: Math.round(price.value * 100) / 100,
          perks: perks.value || [], description: desc.value || null, createdAt: crtNow() });
        buckets.tiers.imported++;
      });
    }
    const subRows = bucketRows("subscriptions");
    if (subRows) {
      const tiers = s.tiers.get(userId) || [];
      const subs = crtListB(s.subscriptions, userId);
      subRows.forEach((row, i) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) { buckets.subscriptions.rejected.push(`row ${i + 1}: not a supporter record`); return; }
        const sup = crtStrictStr(row.supporter, 80, "Supporter");
        const tn = crtStrictStr(absent(row.tierName), 60, "Tier name");
        const st = crtStrictEnum(absent(row.status), ["active", "cancelled"], "Supporter status", "active");
        const e = crtFirstError(sup, tn, st);
        if (e || !sup.value) { buckets.subscriptions.rejected.push(`row ${i + 1}: ${e || "supporter required"}`); return; }
        const tier = tiers.find((t) => t.id === row.tierId)
          || (tn.value ? tiers.find((t) => t.name.toLowerCase() === tn.value.toLowerCase()) : null);
        if (!tier) { buckets.subscriptions.rejected.push(`row ${i + 1}: tier not in studio (import tiers first)`); return; }
        const dup = subs.some((x) => x.tierId === tier.id && x.status === st.value
          && String(x.supporter).toLowerCase() === sup.value.toLowerCase());
        if (dup) { buckets.subscriptions.deduped++; return; }
        subs.push({ id: crtId("sub"), tierId: tier.id, tierName: tier.name, supporter: sup.value,
          priceMonthly: tier.priceMonthly, status: st.value, startedAt: crtNow(),
          cancelledAt: st.value === "cancelled" ? crtNow() : null });
        buckets.subscriptions.imported++;
      });
    }
    if (params.settings !== undefined) {
      buckets.settings = { imported: 0, deduped: 0, rejected: [] };
      const cur = params.settings && typeof params.settings === "object" && !Array.isArray(params.settings)
        ? crtStrictCurrency(params.settings.currency) : { error: "settings is not a record" };
      if (cur.error) buckets.settings.rejected.push(cur.error);
      else { studioSettings(s, userId).currency = cur.value || ""; buckets.settings.imported = 1; }
    }
    if (params.profile !== undefined) {
      buckets.profile = { imported: 0, deduped: 0, rejected: [] };
      const src = params.profile && typeof params.profile === "object" && !Array.isArray(params.profile)
        ? (params.profile.draft || params.profile.published || null) : null;
      if (!src || typeof src !== "object") buckets.profile.rejected.push("profile has no draft/published record");
      else {
        const n = crtStrictStr(src.displayName, 80, "Display name");
        const bio = crtStrictStr(src.bio, 500, "Bio");
        const links = crtStrictList(src.links, 8, 300, "Profile links");
        const e = crtFirstError(n, bio, links) || crtHttpsLinkError(links.value || []);
        if (e || !n.value) buckets.profile.rejected.push(e || "profile needs a display name");
        else {
          // Imported profile lands as DRAFT only — a file cannot
          // publish on your behalf.
          studioProfile(s, userId).draft = { displayName: n.value, bio: bio.value || "",
            links: links.value || [], featuredContentIds: [], savedAt: crtNow() };
          buckets.profile.imported = 1;
        }
      }
    }
    saveCrtState();
    const bucketNote = Object.entries(buckets)
      .map(([k, v]) => `${k}: ${v.imported} imported, ${v.deduped} deduped, ${v.rejected.length} rejected`).join("; ");
    return { ok: true, result: { imported, deduped, rejected, buckets,
      note: `Import: ${imported} creations imported, ${deduped} already in the studio (deduped by title), ${rejected.length} rejected${rejected.length ? ` (${rejected.join("; ")})` : ""}.${bucketNote ? ` Buckets — ${bucketNote}.` : ""} Imported creations start with zero counters; an imported profile lands as draft only.` } };
  });

  registerLensAction("creator", "studio-calendar", async (ctx, _a, params = {}) => {
    const s = getCrtState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = crtAid(ctx);
    const item = (s.content.get(userId) || []).find((c) => c.id === params.contentId);
    if (!item) return { ok: false, error: "creation not found" };
    const calDate = crtStrictDate(params.date, "Scheduled date");
    if (calDate.error) return { ok: false, error: calDate.error };
    const date = calDate.value || item.scheduledDate || "";
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const valid = m && (() => { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; })();
    if (!valid) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the scheduled post." };
    const receipts = studioMap(s, "studioReceipts");
    const key = `calendar:${userId}:${item.id}:${date}`;
    const marker = `creator-studio:${item.id}:${date}`;
    if (receipts.has(key)) {
      const existing = receipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [`Post: ${item.title}`, existing.marker || marker]) {
          try {
            const sr = await searchFn(ctx, { id: null, data: {}, meta: {} }, { query, limit: 100 });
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
          note: "Already in Calendar for that creation and date — verified alive, no duplicate made. Scheduling here does not post anything." } };
      }
      if (receipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false,
          note: "A Calendar receipt exists for that creation and date but Calendar search could not verify the block is still there — it may have been moved or deleted. No duplicate was made and nothing is confirmed or posted." } };
      }
    }
    const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof fn !== "function") {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar dispatch unavailable — record-only here. Nothing was posted or scheduled anywhere else." } };
    }
    const res = await fn(ctx, { id: null, data: {}, meta: {} }, {
      title: `Post: ${item.title}`,
      start: `${date}T10:00:00.000Z`, end: `${date}T10:30:00.000Z`, allDay: false,
      description: `Creator Studio scheduled creation "${item.title}" (${item.format}${item.platform ? `, ${item.platform}` : ""}). Reminder only — posting happens where you publish. [${marker}]`,
    });
    const event = res?.result?.event || res?.event;
    if (!res?.ok || !event) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar did not confirm — record-only here. Nothing was posted." } };
    }
    receipts.set(key, { eventId: event.id || null, marker, at: crtNow() });
    if (item.stage !== "published") { item.stage = "scheduled"; item.scheduledDate = date; }
    saveCrtState();
    return { ok: true, result: { confirmed: true, deduped: false,
      note: `Scheduled post in Calendar for ${date} and creation marked scheduled. Reminder only — nothing posts itself.` } };
  });

  // Full-collector export: own creations/sales/feedback/audience/
  // profile exactly once; supporter identities excluded (counts
  // only); raw state leg excluded. Record only — records only.
  registerLensExportProvider("creator", (ctx) => {
    const s = getCrtState();
    if (!s) return [];
    const userId = crtAid(ctx);
    const rows = [];
    for (const c of s.content.get(userId) || []) {
      rows.push({ id: c.id, type: "creator-creation", title: c.title,
        content: `${c.title} — ${c.stage}${c.platform ? ` on ${c.platform}` : ""}; counters operator-recorded (views ${c.views || 0})`,
        data: { title: c.title, format: c.format, platform: c.platform, stage: c.stage, scheduledDate: c.scheduledDate, notes: c.notes, views: c.views || 0, createdAt: c.createdAt, publishedAt: c.publishedAt } });
    }
    for (const e of s.revenue.get(userId) || []) {
      rows.push({ id: e.id, type: "creator-sale-record", title: e.note || e.source,
        content: `Recorded sale ${e.currency ? e.currency + " " : ""}${e.amount} (${e.sourceKind || "half not stated"}) — payments are not open yet, no money moved`,
        data: { amount: e.amount, currency: e.currency || null, source: e.source, sourceKind: e.sourceKind || null, note: e.note, date: e.date } });
    }
    for (const c of s.comments.get(userId) || []) {
      rows.push({ id: c.id, type: "creator-feedback", title: c.category || "other",
        content: c.text || c.body || "",
        data: { category: c.category || "other", status: c.status, reply: c.reply || null, at: c.at } });
    }
    const aud = studioAudience(s, userId);
    for (const p of aud.platforms) {
      rows.push({ id: p.id, type: "creator-audience", title: p.name,
        content: `${p.name}: ${p.followers} followers (entered/imported snapshot ${p.latestDate || "none"}; nothing pulled live)`,
        data: { name: p.name, handle: p.handle, followers: p.followers, growth: p.growth, latestDate: p.latestDate, snapshots: p.snapshots } });
    }
    const profile = studioProfileView(s, userId);
    if (profile.draft || profile.published) {
      rows.push({ id: `profile-${userId}`, type: "creator-profile", title: profile.published?.displayName || profile.draft?.displayName || "Creator",
        content: profile.published ? `Published profile (since ${profile.publishedAt})` : "Draft profile — not published yet",
        data: { draft: profile.draft, published: profile.published, publishedAt: profile.publishedAt, dirty: profile.dirty } });
    }
    const activeSubs = crtActiveSubs(s.subscriptions.get(userId) || []).length;
    rows.push({ id: `supporters-${userId}`, type: "creator-supporters-summary", title: "Recorded supporters",
      content: `${activeSubs} active recorded supporters — charging is not open yet; identities excluded from export`,
      data: { activeSupporters: activeSubs, tiers: (s.tiers.get(userId) || []).map((t) => ({ name: t.name, priceMonthly: t.priceMonthly ?? null })) } });
    return rows;
  }, { excludeStateLeg: true });

}
