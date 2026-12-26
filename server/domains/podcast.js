// server/domains/podcast.js
//
// Pure-compute podcast helpers (episode analytics, guest research,
// production checklist, monetization calc) plus real iTunes Search
// API for the Apple Podcasts directory. Free, no API key.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { readMediaDurationSec, setMediaPrivacy } from "../lib/media-dtu.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { parseTranscript } from "../lib/podcast-transcript.js";
import registerPodcastStudio, { accessView, lockedTranscript } from "./podcast-studio.js";

const ITUNES_SEARCH = "https://itunes.apple.com/search";
const ITUNES_LOOKUP = "https://itunes.apple.com/lookup";

import { advisory } from "../lib/lens-inputs.js";

/**
 * Shows due a background feed check: they have a web feed, aren't published
 * from Concord, and weren't checked (or tried) in the last day. Oldest first.
 */
export const FEED_REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
export function pickStaleShows(shows, now, limit = 5) {
  const lastTouched = (sh) => Math.max(Date.parse(sh.lastRefreshedAt || "") || 0, Date.parse(sh.lastRefreshAttemptAt || "") || 0);
  return (Array.isArray(shows) ? shows : [])
    .filter((sh) => sh && !sh.isCreatorShow && /^https?:\/\//i.test(String(sh.feedUrl || "")))
    .filter((sh) => now - lastTouched(sh) >= FEED_REFRESH_AFTER_MS)
    .sort((a, b) => lastTouched(a) - lastTouched(b))
    .slice(0, limit);
}

export default function registerPodcastActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("podcast", "episodeAnalytics", (ctx, artifact, _params) => { const episodes = artifact.data?.episodes || []; if (episodes.length === 0) return { ok: true, result: { message: "Add episodes with listen counts to analyze." } }; const totalListens = episodes.reduce((s,e) => s + (parseInt(e.listens || e.plays) || 0), 0); const avgListens = Math.round(totalListens / episodes.length); const totalDuration = episodes.reduce((s,e) => s + (parseInt(e.durationMinutes || e.duration) || 30), 0); const completionRate = episodes.reduce((s,e) => s + (parseFloat(e.completionRate) || 0.65), 0) / episodes.length; return { ok: true, result: { episodes: episodes.length, totalListens, avgListensPerEpisode: avgListens, totalDurationMinutes: totalDuration, avgDurationMinutes: Math.round(totalDuration / episodes.length), completionRate: Math.round(completionRate * 100), topEpisode: episodes.sort((a,b) => (parseInt(b.listens || b.plays) || 0) - (parseInt(a.listens || a.plays) || 0))[0]?.title || "N/A", growth: episodes.length > 5 ? "established" : "growing" } }; });
  registerLensAction("podcast", "guestResearch", advisory("echoes provided guest fields; no external research performed", (ctx, artifact, _params) => { const guest = artifact.data || {}; const topics = guest.topics || guest.expertise || []; const platforms = guest.platforms || []; return { ok: true, result: { name: guest.name || artifact.title, bio: guest.bio || "", topics, platforms, audienceOverlap: platforms.length > 0 ? "likely" : "unknown", questionSuggestions: topics.map(t => `Tell us about your experience with ${t}`), prepChecklist: ["Research guest background", "Prepare 5-7 questions", "Test audio setup", "Send guest prep sheet", "Confirm recording time"] } }; }));
  registerLensAction("podcast", "productionChecklist", (ctx, artifact, _params) => { const data = artifact.data || {}; const preProduction = ["Topic research", "Outline/script", "Guest coordination", "Equipment check"]; const production = ["Audio recording", "Backup recording", "Room tone capture", "Marker/chapter points"]; const postProduction = ["Edit audio", "Add intro/outro", "Level audio", "Export final", "Write show notes", "Create artwork", "Publish to host", "Promote on social"]; const completed = data.completedSteps || []; const allSteps = [...preProduction, ...production, ...postProduction]; const done = allSteps.filter(s => completed.includes(s)).length; return { ok: true, result: { preProduction, production, postProduction, totalSteps: allSteps.length, completed: done, progress: Math.round((done / allSteps.length) * 100), nextStep: allSteps.find(s => !completed.includes(s)) || "All done!" } }; });
  registerLensAction("podcast", "monetizationCalc", (ctx, artifact, _params) => { const data = artifact.data || {}; const downloads = parseInt(data.monthlyDownloads) || 0; const cpm = parseFloat(data.cpmRate) || 25; const sponsors = parseInt(data.sponsorSlots) || 2; const premium = parseInt(data.premiumSubscribers) || 0; const premiumPrice = parseFloat(data.premiumPrice) || 5; const adRevenue = Math.round(downloads / 1000 * cpm * sponsors); const premiumRevenue = premium * premiumPrice; return { ok: true, result: { monthlyDownloads: downloads, adRevenue, premiumRevenue, totalMonthlyRevenue: adRevenue + premiumRevenue, annualProjection: (adRevenue + premiumRevenue) * 12, cpmRate: cpm, tier: downloads > 50000 ? "top-10%" : downloads > 10000 ? "established" : downloads > 1000 ? "growing" : "emerging", nextMilestone: downloads < 1000 ? "1,000 downloads — attracts first sponsors" : downloads < 10000 ? "10,000 downloads — mid-tier sponsorships" : "50,000+ — premium sponsorship rates" } }; });

  /**
   * itunes-search — Apple Podcasts directory search via iTunes Search API.
   * Free, no API key. Returns top podcasts matching the query with
   * artwork, RSS feed URL, genre, episode count.
   * params: { query: string, limit?: 1-50, country?: ISO-2 (default US) }
   */
  registerLensAction("podcast", "itunes-search", async (_ctx, _artifact, params = {}) => {
    const query = String(params.query || "").trim();
    if (!query) return { ok: false, error: "query required" };
    const limit = Math.max(1, Math.min(50, Number(params.limit) || 10));
    const country = String(params.country || "US").toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return { ok: false, error: "country must be 2-letter code" };
    try {
      const url = `${ITUNES_SEARCH}?term=${encodeURIComponent(query)}&media=podcast&entity=podcast&limit=${limit}&country=${country}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`itunes ${r.status}`);
      const data = await r.json();
      const podcasts = (data.results || []).map((p) => ({
        collectionId: p.collectionId,
        trackId: p.trackId,
        title: p.collectionName || p.trackName,
        artist: p.artistName,
        genre: p.primaryGenreName,
        genres: p.genres,
        artwork: p.artworkUrl600 || p.artworkUrl100 || p.artworkUrl60,
        feedUrl: p.feedUrl,
        episodeCount: p.trackCount,
        country: p.country,
        contentAdvisory: p.contentAdvisoryRating,
        releaseDate: p.releaseDate,
        collectionUrl: p.collectionViewUrl,
      }));
      return {
        ok: true,
        result: { query, podcasts, count: podcasts.length, totalResults: data.resultCount, source: "itunes-search" },
      };
    } catch (e) {
      return { ok: false, error: `itunes unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * itunes-podcast — Lookup a specific podcast by its iTunes
   * collectionId (returned by itunes-search). Returns full metadata.
   */
  registerLensAction("podcast", "itunes-podcast", async (_ctx, _artifact, params = {}) => {
    const collectionId = Number(params.collectionId);
    if (!Number.isFinite(collectionId) || collectionId <= 0) return { ok: false, error: "collectionId required" };
    try {
      const r = await fetch(`${ITUNES_LOOKUP}?id=${collectionId}&entity=podcast`);
      if (!r.ok) throw new Error(`itunes ${r.status}`);
      const data = await r.json();
      if (!data.results || data.results.length === 0) {
        return { ok: false, error: `podcast not found: ${collectionId}` };
      }
      const p = data.results[0];
      return {
        ok: true,
        result: {
          collectionId: p.collectionId,
          title: p.collectionName,
          artist: p.artistName,
          genre: p.primaryGenreName,
          genres: p.genres,
          artwork: p.artworkUrl600,
          feedUrl: p.feedUrl,
          episodeCount: p.trackCount,
          country: p.country,
          releaseDate: p.releaseDate,
          collectionUrl: p.collectionViewUrl,
          source: "itunes-lookup",
        },
      };
    } catch (e) {
      return { ok: false, error: `itunes unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Spotify / Apple Podcasts 2026 parity — listening app ───────────
  // Shows + episodes (shared directory), subscriptions, playback
  // progress, up-next queue, downloads, playlists, ratings, stats.

  function getPodState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.podcastLens) STATE.podcastLens = {};
    const s = STATE.podcastLens;
    for (const k of [
      "shows", "episodes", "reviews", "subscriptions", "playback",
      "queue", "downloads", "playlists", "prefs",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function savePodState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const pcid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const pcnow = () => new Date().toISOString();
  const pcaid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const pclistB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const pcnum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const pcclamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pcclean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const findEpisode = (s, episodeId) => {
    for (const list of s.episodes.values()) {
      const e = list.find((x) => x.id === episodeId);
      if (e) return e;
    }
    return null;
  };
  // Who may change an episode: the person who made it, or for an episode
  // with no maker (an RSS import) the person who owns the show. Before this,
  // an RSS episode had no createdBy and anyone could edit or delete it.
  const mayEditEpisode = (s, ep, userId) => {
    if (!ep || !userId || userId === "anon") return false;
    if (ep.createdBy) return ep.createdBy === userId;
    return s.shows.get(ep.showId)?.addedBy === userId;
  };

  // ── Shows / subscriptions ───────────────────────────────────────────
  registerLensAction("podcast", "show-add", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = pcclean(params.title, 160);
    if (!title) return { ok: false, error: "show title required" };
    const feedUrl = pcclean(params.feedUrl, 400) || null;
    // One library store: re-adding a feed the caller already added returns
    // the existing show instead of minting a duplicate catalogue entry —
    // an "Add to Library" that lands twice is a split store by another name.
    if (feedUrl) {
      const userId = pcaid(ctx);
      const existing = [...s.shows.values()].find((sh) => sh.addedBy === userId && sh.feedUrl === feedUrl);
      if (existing) return { ok: true, result: { show: existing, created: false } };
    }
    const show = {
      id: pcid("show"), title,
      author: pcclean(params.author, 120) || null,
      category: pcclean(params.category, 60).toLowerCase() || "general",
      description: pcclean(params.description, 1000) || null,
      feedUrl,
      // Directory artwork (Apple's image CDN gives https URLs); never anything else.
      artworkUrl: /^https:\/\/[^\s"'<>]{4,490}$/.test(String(params.artworkUrl || "")) ? String(params.artworkUrl) : null,
      addedBy: pcaid(ctx), createdAt: pcnow(),
    };
    s.shows.set(show.id, show);
    s.episodes.set(show.id, []);
    savePodState();
    return { ok: true, result: { show, created: true } };
  });

  // Real subscriber count for a show: how many DISTINCT users' subscription
  // lists include this show id. Derived from live state, never a stored
  // fake counter — the prior Model-A "subscriber" artifact type had zero
  // write path anywhere in the UI and always rendered 0.
  const subscriberCountFor = (s, showId) => {
    let n = 0;
    for (const subs of s.subscriptions.values()) if (subs.includes(showId)) n++;
    return n;
  };

  function showView(s, userId, show) {
    const subs = s.subscriptions.get(userId) || [];
    return {
      ...show,
      coverUrl: show.coverMediaId ? `/api/media/${encodeURIComponent(show.coverMediaId)}/stream` : (show.artworkUrl || null),
      // The count must agree with what this viewer can open in the show's
      // detail (episode-list filters by canSeeEpisode): a show whose only
      // episode is another creator's draft reads "No episodes yet." there,
      // so it must not claim that episode here either.
      episodeCount: (s.episodes.get(show.id) || []).filter((e) => canSeeEpisode(e, userId)).length,
      subscribed: subs.includes(show.id),
      subscriberCount: subscriberCountFor(s, show.id),
      reviewCount: (s.reviews.get(show.id) || []).length,
      rating: (() => {
        const rs = s.reviews.get(show.id) || [];
        return rs.length ? Math.round((rs.reduce((a, r) => a + r.rating, 0) / rs.length) * 10) / 10 : 0;
      })(),
    };
  }

  registerLensAction("podcast", "show-list", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    let shows = [...s.shows.values()].map((sh) => showView(s, userId, sh));
    // A show with nothing anyone else can play yet stays out of other people's
    // directory: it is still listed for its owner and for anyone subscribed.
    shows = shows.filter((sh) => sh.episodeCount > 0 || sh.addedBy === userId || sh.subscribed);
    if (params.subscribed) shows = shows.filter((sh) => sh.subscribed);
    if (params.category) shows = shows.filter((sh) => sh.category === String(params.category).toLowerCase());
    if (params.mine) shows = shows.filter((sh) => sh.addedBy === userId);
    return { ok: true, result: { shows, count: shows.length } };
  });

  /**
   * my-show-ensure — get-or-create the caller's own creator show. The
   * Episodes/Create/Analytics tabs in the podcast lens are a single-show
   * creator workflow; this gives them a stable showId to attach episodes
   * to inside the real podcastLens engine instead of a disconnected
   * generic-artifact store.
   */
  registerLensAction("podcast", "my-show-ensure", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const existing = [...s.shows.values()].find((sh) => sh.addedBy === userId && sh.isCreatorShow);
    if (existing) return { ok: true, result: { show: showView(s, userId, existing), created: false } };
    const show = {
      id: pcid("show"),
      title: pcclean(params.title, 160) || "My Podcast",
      author: null,
      category: "general",
      description: null,
      feedUrl: null,
      isCreatorShow: true,
      addedBy: userId,
      createdAt: pcnow(),
    };
    s.shows.set(show.id, show);
    s.episodes.set(show.id, []);
    savePodState();
    return { ok: true, result: { show: showView(s, userId, show), created: true } };
  });

  registerLensAction("podcast", "show-detail", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.id));
    if (!show) return { ok: false, error: "show not found" };
    return {
      ok: true,
      result: {
        show: showView(s, pcaid(ctx), show),
        reviews: (s.reviews.get(show.id) || []).slice().reverse(),
      },
    };
  });

  registerLensAction("podcast", "show-subscribe", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.id));
    if (!show) return { ok: false, error: "show not found" };
    const userId = pcaid(ctx);
    const subs = pclistB(s.subscriptions, userId);
    const idx = subs.indexOf(show.id);
    const subscribed = idx < 0;
    if (subscribed) subs.push(show.id);
    else subs.splice(idx, 1);
    savePodState();
    return { ok: true, result: { showId: show.id, subscribed } };
  });

  registerLensAction("podcast", "show-delete", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.id));
    if (!show) return { ok: false, error: "show not found" };
    if (show.addedBy !== pcaid(ctx)) return { ok: false, error: "only the contributor can remove this show" };
    s.shows.delete(show.id);
    s.episodes.delete(show.id);
    s.reviews.delete(show.id);
    savePodState();
    return { ok: true, result: { deleted: show.id } };
  });

  // ── Episodes ────────────────────────────────────────────────────────
  const EPISODE_STATUSES = ["draft", "published", "scheduled"];

  registerLensAction("podcast", "episode-add", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.showId));
    if (!show) return { ok: false, error: "show not found" };
    // Only the show's owner adds episodes to it (anyone could, before).
    if (show.addedBy !== pcaid(ctx)) return { ok: false, error: "only the show's owner can add episodes" };
    const title = pcclean(params.title, 200);
    if (!title) return { ok: false, error: "episode title required" };
    const status = EPISODE_STATUSES.includes(params.status) ? params.status : "draft";
    const seasonNumber = Math.max(0, Math.round(pcnum(params.seasonNumber))) || null;
    const existing = s.episodes.get(show.id) || [];
    const episodeNumber = resolveEpisodeNumber(existing, params.episodeNumber, seasonNumber);
    const mediaId = pcclean(params.mediaId, 120) || null;
    let durationSec = Math.max(0, Math.round(pcnum(params.durationSec)));
    if (durationSec <= 0 && mediaId) {
      const probed = readMediaDurationSec(globalThis._concordSTATE, mediaId);
      if (probed > 0) durationSec = probed;
    }
    const ep = {
      id: pcid("ep"), showId: show.id, showTitle: show.title, title,
      description: pcclean(params.description, 2000) || null,
      durationSec,
      publishDate: pcclean(params.publishDate, 10) || pcclean(pcnow(), 10),
      episodeNumber,
      seasonNumber,
      coverArtUrl: pcclean(params.coverArtUrl, 500) || null,
      mediaId,
      audioUrl: pcclean(params.audioUrl, 500) || null,
      tags: Array.isArray(params.tags) ? params.tags.map((t) => pcclean(t, 40)).filter(Boolean).slice(0, 20) : [],
      status,
      createdAt: pcnow(),
      createdBy: pcaid(ctx),
    };
    syncEpisodeMediaPrivacy(ep);
    pclistB(s.episodes, show.id).push(ep);
    savePodState();
    return { ok: true, result: { episode: ep } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "episode-set-status", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    if (!mayEditEpisode(s, ep, pcaid(ctx))) return { ok: false, error: "only the creator can change this episode's status" };
    if (!EPISODE_STATUSES.includes(params.status)) return { ok: false, error: `status must be one of ${EPISODE_STATUSES.join(", ")}` };
    ep.status = params.status;
    syncEpisodeMediaPrivacy(ep);
    savePodState();
    return { ok: true, result: { episodeId: ep.id, status: ep.status } };
  });

  // The lifecycle's edit verb: create/publish/unpublish/delete all exist,
  // so a typo'd title must be correctable too. Creator-only, mirroring
  // episode-set-status. Status and media stay with their own paths
  // (episode-set-status, the upload pipeline) — this edits the text and
  // numbering fields episode-add accepts.
  registerLensAction("podcast", "episode-update", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    if (!mayEditEpisode(s, ep, pcaid(ctx))) return { ok: false, error: "only the creator can edit this episode" };
    if (params.title !== undefined) {
      const title = pcclean(params.title, 200);
      if (!title) return { ok: false, error: "episode title required" };
      ep.title = title;
    }
    if (params.description !== undefined) ep.description = pcclean(params.description, 2000) || null;
    if (params.coverArtUrl !== undefined) ep.coverArtUrl = pcclean(params.coverArtUrl, 500) || null;
    if (params.publishDate !== undefined) ep.publishDate = pcclean(params.publishDate, 10) || ep.publishDate;
    if (params.tags !== undefined && Array.isArray(params.tags)) {
      ep.tags = params.tags.map((t) => pcclean(t, 40)).filter(Boolean).slice(0, 20);
    }
    if (params.seasonNumber !== undefined) {
      ep.seasonNumber = Math.max(0, Math.round(pcnum(params.seasonNumber))) || null;
    }
    if (params.episodeNumber !== undefined) {
      const others = (s.episodes.get(ep.showId) || []).filter((e) => e.id !== ep.id);
      ep.episodeNumber = resolveEpisodeNumber(others, params.episodeNumber, ep.seasonNumber);
    }
    savePodState();
    return { ok: true, result: { episode: ep } };
  });

  registerLensAction("podcast", "episode-delete", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    if (!mayEditEpisode(s, ep, pcaid(ctx))) return { ok: false, error: "only the creator can delete this episode" };
    const list = s.episodes.get(ep.showId) || [];
    const i = list.findIndex((x) => x.id === ep.id);
    if (i >= 0) list.splice(i, 1);
    savePodState();
    return { ok: true, result: { deleted: ep.id } };
  });

  // Real per-episode listen count: distinct users whose playback progress
  // for this episode is marked played. Derived, not a stored counter that
  // nothing ever increments.
  const playCountFor = (s, episodeId) => {
    let n = 0;
    for (const list of s.playback.values()) {
      if (list.some((p) => p.episodeId === episodeId && p.played)) n++;
    }
    return n;
  };

  // Drafts are the creator's private desk. Anyone else listing the show
  // must not see them. Status-less rows (RSS ingest) stay public.
  function canSeeEpisode(ep, userId) {
    if (!ep) return false;
    if (ep.status !== "draft") return true;
    return !!ep.createdBy && ep.createdBy === userId;
  }

  function seasonOf(epOrNumber) {
    const raw = epOrNumber && typeof epOrNumber === "object" ? epOrNumber.seasonNumber : epOrNumber;
    const n = Math.round(pcnum(raw));
    return n > 0 ? n : 1;
  }

  function sameEpisodeSeason(ep, seasonNumber) {
    return seasonOf(ep) === seasonOf(seasonNumber);
  }

  function maxEpisodeNumber(list, seasonNumber) {
    let max = 0;
    for (const e of list) {
      if (!sameEpisodeSeason(e, seasonNumber)) continue;
      const n = Math.round(pcnum(e.episodeNumber));
      if (n > max) max = n;
    }
    return max;
  }

  // Missing / 0 → next number. A repeated explicit number (the create form
  // reloads at 1) also advances, so two creates never share a number.
  function resolveEpisodeNumber(list, requested, seasonNumber) {
    const n = Math.round(pcnum(requested));
    const explicit = requested != null && requested !== "" && Number.isFinite(Number(requested)) && n > 0;
    const next = maxEpisodeNumber(list, seasonNumber) + 1;
    if (!explicit) return next;
    const taken = list.some((e) => sameEpisodeSeason(e, seasonNumber) && Math.round(pcnum(e.episodeNumber)) === n);
    return taken ? next : n;
  }

  function syncEpisodeMediaPrivacy(ep) {
    if (!ep?.mediaId) return;
    const privacy = ep.status === "published" ? "public" : "private";
    setMediaPrivacy(globalThis._concordSTATE, ep.mediaId, privacy);
  }

  function episodeView(s, userId, ep) {
    const prog = (s.playback.get(userId) || []).find((p) => p.episodeId === ep.id);
    const queue = s.queue.get(userId) || [];
    const dls = s.downloads.get(userId) || [];
    const view = {
      ...ep,
      positionSec: prog ? prog.positionSec : 0,
      played: prog ? prog.played : false,
      progressPct: prog && ep.durationSec > 0 ? Math.round((prog.positionSec / ep.durationSec) * 100) : 0,
      inQueue: queue.includes(ep.id),
      downloaded: dls.includes(ep.id),
      playCount: playCountFor(s, ep.id),
    };
    const unpublished = ep.status === "draft" || ep.status === "scheduled";
    if (unpublished && ep.createdBy && ep.createdBy !== userId) {
      view.mediaId = null;
      view.audioUrl = null;
    }
    // Supporters-only: the listing says so; the audio route itself enforces it.
    Object.assign(view, accessView(s, ep, userId, mayEditEpisode));
    view.hasTranscript = s.transcripts instanceof Map && s.transcripts.has(ep.id);
    view.canEdit = mayEditEpisode(s, ep, userId);
    delete view.transcriptSource;
    view.feedTranscript = !!ep.transcriptSource;
    // The show's cover rides on every episode so lists can show it.
    const sh = s.shows.get(ep.showId);
    view.coverUrl = sh?.coverMediaId ? `/api/media/${encodeURIComponent(sh.coverMediaId)}/stream` : (sh?.artworkUrl || null);
    return view;
  }

  registerLensAction("podcast", "episode-list", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.shows.has(String(params.showId))) return { ok: false, error: "show not found" };
    const userId = pcaid(ctx);
    const episodes = (s.episodes.get(String(params.showId)) || [])
      .filter((e) => canSeeEpisode(e, userId))
      .map((e) => episodeView(s, userId, e))
      .sort((a, b) => String(b.publishDate).localeCompare(String(a.publishDate)));
    return { ok: true, result: { episodes, count: episodes.length } };
  });

  registerLensAction("podcast", "episode-detail", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.id));
    if (!ep || !canSeeEpisode(ep, pcaid(ctx))) return { ok: false, error: "episode not found" };
    return { ok: true, result: { episode: episodeView(s, pcaid(ctx), ep) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Playback / progress ─────────────────────────────────────────────
  registerLensAction("podcast", "playback-update", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const userId = pcaid(ctx);
    const positionSec = pcclamp(Math.round(pcnum(params.positionSec)), 0, Math.max(0, ep.durationSec));
    const list = pclistB(s.playback, userId);
    let prog = list.find((p) => p.episodeId === ep.id);
    if (!prog) { prog = { episodeId: ep.id, positionSec: 0, played: false }; list.push(prog); }
    prog.positionSec = positionSec;
    if (ep.durationSec > 0 && positionSec >= ep.durationSec * 0.95) prog.played = true;
    prog.updatedAt = pcnow();
    savePodState();
    return { ok: true, result: { episodeId: ep.id, positionSec, played: prog.played } };
  });

  registerLensAction("podcast", "episode-mark-played", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const userId = pcaid(ctx);
    const list = pclistB(s.playback, userId);
    let prog = list.find((p) => p.episodeId === ep.id);
    if (!prog) { prog = { episodeId: ep.id, positionSec: 0, played: false }; list.push(prog); }
    prog.played = !(params.unplayed === true);
    if (prog.played) prog.positionSec = ep.durationSec;
    else prog.positionSec = 0;
    prog.updatedAt = pcnow();
    savePodState();
    return { ok: true, result: { episodeId: ep.id, played: prog.played } };
  });

  registerLensAction("podcast", "continue-listening", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const inProgress = (s.playback.get(userId) || [])
      .filter((p) => !p.played && p.positionSec > 0)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((p) => {
        const ep = findEpisode(s, p.episodeId);
        return ep ? episodeView(s, userId, ep) : null;
      })
      .filter(Boolean);
    return { ok: true, result: { episodes: inProgress, count: inProgress.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "playback-speed-set", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const speed = pcclamp(pcnum(params.speed, 1), 0.5, 3.5);
    const prefs = s.prefs.get(userId) || {};
    prefs.playbackSpeed = Math.round(speed * 20) / 20; // snap to 0.05
    s.prefs.set(userId, prefs);
    savePodState();
    return { ok: true, result: { playbackSpeed: prefs.playbackSpeed } };
  });

  // ── Up-next queue ───────────────────────────────────────────────────
  registerLensAction("podcast", "queue-add", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const q = pclistB(s.queue, pcaid(ctx));
    if (!q.includes(ep.id)) {
      if (params.next === true) q.unshift(ep.id);
      else q.push(ep.id);
    }
    savePodState();
    return { ok: true, result: { queueLength: q.length } };
  });

  registerLensAction("podcast", "queue-list", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const episodes = (s.queue.get(userId) || [])
      .map((id) => { const e = findEpisode(s, id); return e ? episodeView(s, userId, e) : null; })
      .filter(Boolean);
    return { ok: true, result: { episodes, count: episodes.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "queue-remove", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = s.queue.get(pcaid(ctx)) || [];
    const i = q.indexOf(String(params.episodeId));
    if (i < 0) return { ok: false, error: "episode not in queue" };
    q.splice(i, 1);
    savePodState();
    return { ok: true, result: { queueLength: q.length } };
  });

  registerLensAction("podcast", "queue-reorder", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = s.queue.get(pcaid(ctx)) || [];
    const i = q.indexOf(String(params.episodeId));
    if (i < 0) return { ok: false, error: "episode not in queue" };
    const dir = String(params.direction) === "down" ? 1 : -1;
    const j = pcclamp(i + dir, 0, q.length - 1);
    if (i !== j) { const [m] = q.splice(i, 1); q.splice(j, 0, m); }
    savePodState();
    return { ok: true, result: { queue: q } };
  });

  // ── Downloads ───────────────────────────────────────────────────────
  registerLensAction("podcast", "download-episode", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const dls = pclistB(s.downloads, pcaid(ctx));
    if (!dls.includes(ep.id)) dls.push(ep.id);
    savePodState();
    return { ok: true, result: { downloaded: dls.length } };
  });

  registerLensAction("podcast", "download-list", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const episodes = (s.downloads.get(userId) || [])
      .map((id) => { const e = findEpisode(s, id); return e ? episodeView(s, userId, e) : null; })
      .filter(Boolean);
    const totalSec = episodes.reduce((a, e) => a + e.durationSec, 0);
    return { ok: true, result: { episodes, count: episodes.length, totalSec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "download-remove", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const dls = s.downloads.get(pcaid(ctx)) || [];
    const i = dls.indexOf(String(params.episodeId));
    if (i < 0) return { ok: false, error: "episode not downloaded" };
    dls.splice(i, 1);
    savePodState();
    return { ok: true, result: { downloaded: dls.length } };
  });

  // ── Playlists ───────────────────────────────────────────────────────
  registerLensAction("podcast", "playlist-create", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = pcclean(params.name, 120);
    if (!name) return { ok: false, error: "playlist name required" };
    const playlist = { id: pcid("pl"), name, episodeIds: [], createdAt: pcnow() };
    pclistB(s.playlists, pcaid(ctx)).push(playlist);
    savePodState();
    return { ok: true, result: { playlist } };
  });

  registerLensAction("podcast", "playlist-list", (ctx, _a, _params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const playlists = (s.playlists.get(pcaid(ctx)) || [])
      .map((p) => ({ ...p, episodeCount: p.episodeIds.length }));
    return { ok: true, result: { playlists, count: playlists.length } };
  });

  registerLensAction("podcast", "playlist-add-episode", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pl = (s.playlists.get(pcaid(ctx)) || []).find((p) => p.id === params.playlistId);
    if (!pl) return { ok: false, error: "playlist not found" };
    if (!findEpisode(s, String(params.episodeId))) return { ok: false, error: "episode not found" };
    if (params.remove === true) pl.episodeIds = pl.episodeIds.filter((x) => x !== params.episodeId);
    else if (!pl.episodeIds.includes(params.episodeId)) pl.episodeIds.push(String(params.episodeId));
    savePodState();
    return { ok: true, result: { playlistId: pl.id, episodeCount: pl.episodeIds.length } };
  });

  registerLensAction("podcast", "playlist-detail", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const pl = (s.playlists.get(userId) || []).find((p) => p.id === params.id);
    if (!pl) return { ok: false, error: "playlist not found" };
    const episodes = pl.episodeIds
      .map((id) => { const e = findEpisode(s, id); return e ? episodeView(s, userId, e) : null; })
      .filter(Boolean);
    return { ok: true, result: { playlist: pl, episodes } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Ratings / reviews ───────────────────────────────────────────────
  registerLensAction("podcast", "show-rate", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.showId));
    if (!show) return { ok: false, error: "show not found" };
    const rating = Math.round(pcnum(params.rating));
    if (rating < 1 || rating > 5) return { ok: false, error: "rating must be 1–5" };
    const userId = pcaid(ctx);
    const reviews = pclistB(s.reviews, show.id);
    let review = reviews.find((r) => r.userId === userId);
    if (review) {
      review.rating = rating;
      review.text = pcclean(params.text, 1000);
      review.updatedAt = pcnow();
    } else {
      review = { id: pcid("rv"), showId: show.id, userId, rating, text: pcclean(params.text, 1000), createdAt: pcnow() };
      reviews.push(review);
    }
    savePodState();
    return { ok: true, result: { review } };
  });

  registerLensAction("podcast", "show-reviews", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.shows.has(String(params.showId))) return { ok: false, error: "show not found" };
    const reviews = (s.reviews.get(String(params.showId)) || []).slice().reverse();
    const avg = reviews.length ? Math.round((reviews.reduce((a, r) => a + r.rating, 0) / reviews.length) * 10) / 10 : 0;
    return { ok: true, result: { reviews, averageRating: avg, count: reviews.length } };
  });

  // ── Stats / discovery ───────────────────────────────────────────────
  registerLensAction("podcast", "new-episodes", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const subs = s.subscriptions.get(userId) || [];
    const played = new Set((s.playback.get(userId) || []).filter((p) => p.played).map((p) => p.episodeId));
    const episodes = [];
    for (const showId of subs) {
      for (const e of s.episodes.get(showId) || []) {
        if (!played.has(e.id) && canSeeEpisode(e, userId)) episodes.push(episodeView(s, userId, e));
      }
    }
    episodes.sort((a, b) => String(b.publishDate).localeCompare(String(a.publishDate)));
    return { ok: true, result: { episodes: episodes.slice(0, 50), count: episodes.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "listening-stats", (ctx, _a, _params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const progress = s.playback.get(userId) || [];
    let listenedSec = 0;
    for (const p of progress) listenedSec += p.positionSec;
    return {
      ok: true,
      result: {
        listenedSec,
        listenedHours: Math.round((listenedSec / 3600) * 10) / 10,
        episodesCompleted: progress.filter((p) => p.played).length,
        episodesStarted: progress.length,
        subscriptions: (s.subscriptions.get(userId) || []).length,
      },
    };
  });

  registerLensAction("podcast", "podcast-dashboard", (ctx, _a, _params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const progress = s.playback.get(userId) || [];
    return {
      ok: true,
      result: {
        subscriptions: (s.subscriptions.get(userId) || []).length,
        queueLength: (s.queue.get(userId) || []).length,
        downloads: (s.downloads.get(userId) || []).length,
        inProgress: progress.filter((p) => !p.played && p.positionSec > 0).length,
        playlists: (s.playlists.get(userId) || []).length,
        listenedHours: Math.round((progress.reduce((a, p) => a + p.positionSec, 0) / 3600) * 10) / 10,
      },
    };
  });

  // ════════════════════════════════════════════════════════════════════
  //  Feature-parity backlog — RSS ingestion, streaming player + chapters,
  //  smart playback, transcripts, recommendations, cross-device sync,
  //  smart download rules.
  // ════════════════════════════════════════════════════════════════════

  // ── Lightweight RSS/XML parsing helpers (no external dependency) ──────
  function rssDecode(v) {
    return String(v == null ? "" : v)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/<[^>]+>/g, "")
      .trim();
  }
  function rssField(xml, tag) {
    const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
    return m ? rssDecode(m[1]) : null;
  }
  function rssAttr(xml, tag, attr) {
    const m = new RegExp(`<${tag}\\b[^>]*\\b${attr}=["']([^"']*)["']`, "i").exec(xml);
    return m ? m[1] : null;
  }
  function rssDurationSec(raw) {
    if (!raw) return 0;
    const v = String(raw).trim();
    if (/^\d+$/.test(v)) return parseInt(v, 10);
    const parts = v.split(":").map((x) => parseInt(x, 10) || 0);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }
  // Parse <psc:chapter>/<podcast:chapter> markers embedded in the item.
  function rssChapters(itemXml) {
    const out = [];
    const re = /<(?:psc:chapter|podcast:chapter)\b([^>]*)\/?>/gi;
    let m;
    while ((m = re.exec(itemXml)) !== null) {
      const attrs = m[1];
      const startRaw = /\bstart(?:Time)?=["']([^"']*)["']/i.exec(attrs);
      const titleRaw = /\btitle=["']([^"']*)["']/i.exec(attrs);
      if (!startRaw) continue;
      out.push({
        startSec: rssDurationSec(startRaw[1]),
        title: titleRaw ? rssDecode(titleRaw[1]) : `Chapter ${out.length + 1}`,
      });
    }
    return out.sort((a, b) => a.startSec - b.startSec);
  }
  // <podcast:transcript url="…" type="text/vtt"/>: prefer a timed format.
  function rssTranscriptSource(itemXml) {
    const rank = (t) => (/vtt/.test(t) ? 0 : /srt|subrip/.test(t) ? 1 : /json/.test(t) ? 2 : /text\/plain/.test(t) ? 3 : 9);
    let best = null;
    const re = /<podcast:transcript\b([^>]*)\/?>/gi;
    let m;
    while ((m = re.exec(itemXml)) !== null) {
      const url = /\burl=["']([^"']+)["']/i.exec(m[1])?.[1];
      const type = (/\btype=["']([^"']+)["']/i.exec(m[1])?.[1] || "").toLowerCase();
      if (!url || !/^https?:\/\//i.test(url) || rank(type) === 9) continue;
      const cand = { url: rssDecode(url).slice(0, 500), type: type.slice(0, 60) };
      if (!best || rank(type) < rank(best.type)) best = cand;
    }
    return best;
  }

  // Read a show's feed and store its episodes. Shared by the "Check the feed"
  // button (rss-refresh) and the daily background refresh below. An episode
  // already stored keeps its id (matched by guid), so play position, queue
  // and downloads that point at it survive a refresh.
  async function refreshShowFeed(s, show, feedUrl) {
    let xml;
    try {
      // The SSRF-guarded fetch: public addresses only, pinned to the checked
      // IP, redirects re-checked, body capped.
      const r = await fetchPublicUrl(feedUrl, { timeoutMs: 9000, maxBytes: 8 * 1024 * 1024 });
      if (!r.ok) throw new Error(`feed HTTP ${r.status}`);
      xml = await r.text();
    } catch (e) {
      if (e?.code === "SSRF_BLOCKED") return { ok: false, error: "feed unreachable: that address is not a public web address" };
      return { ok: false, error: `feed unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
    // Channel-level metadata refresh
    const channelXml = xml.split(/<item[\s>]/i)[0];
    const chanDesc = rssField(channelXml, "description") || rssField(channelXml, "itunes:summary");
    if (chanDesc && !show.description) show.description = chanDesc.slice(0, 1000);
    // A show followed by URL with no name given is stored under its address
    // (Rooms "Any RSS feed"). Once the feed is read, its own channel title is
    // the honest name — the address is only a placeholder, never kept over it.
    const chanTitle = pcclean(rssField(channelXml, "title"), 160);
    if (chanTitle && /^https?:\/\//i.test(String(show.title || ""))) show.title = chanTitle;
    const chanAuthor = pcclean(rssField(channelXml, "itunes:author"), 120);
    if (chanAuthor && !show.author) show.author = chanAuthor;
    const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    const parsed = [];
    const seen = new Set();
    for (const raw of itemBlocks) {
      const title = rssField(raw, "title");
      if (!title) continue;
      const enclosure = rssAttr(raw, "enclosure", "url");
      const guid = rssField(raw, "guid") || enclosure || title;
      if (seen.has(guid)) continue;
      seen.add(guid);
      const durationSec = rssDurationSec(rssField(raw, "itunes:duration"));
      const pub = rssField(raw, "pubDate");
      let publishDate = pcclean(pcnow(), 10);
      if (pub) { const d = new Date(pub); if (!Number.isNaN(d.getTime())) publishDate = d.toISOString().slice(0, 10); }
      parsed.push({
        id: pcid("ep"), showId: show.id, showTitle: show.title, title: title.slice(0, 200),
        description: (rssField(raw, "description") || rssField(raw, "itunes:summary") || "").slice(0, 2000) || null,
        durationSec,
        publishDate,
        episodeNumber: parseInt(rssField(raw, "itunes:episode"), 10) || null,
        guid: String(guid).slice(0, 400),
        audioUrl: enclosure || null,
        chapters: rssChapters(raw),
        // Podcasting 2.0 <podcast:transcript url type>: the publisher's own
        // timed transcript, imported on demand by transcript-import.
        transcriptSource: rssTranscriptSource(raw),
        createdAt: pcnow(),
      });
    }
    if (parsed.length === 0) return { ok: false, error: "feed contained no parseable episodes" };
    const prior = new Map((s.episodes.get(show.id) || []).map((e) => [e.guid, e]));
    for (const ep of parsed) {
      const old = prior.get(ep.guid);
      if (old) { ep.id = old.id; ep.createdAt = old.createdAt || ep.createdAt; }
    }
    s.episodes.set(show.id, parsed);
    show.feedUrl = feedUrl;
    show.lastRefreshedAt = pcnow();
    savePodState();
    return { ok: true, result: { showId: show.id, ingested: parsed.length, lastRefreshedAt: show.lastRefreshedAt } };
  }

  async function refreshStaleFeeds(s, { now, limit }) {
    let refreshed = 0, failed = 0;
    for (const show of pickStaleShows([...s.shows.values()], now, limit)) {
      const r = await refreshShowFeed(s, show, show.feedUrl);
      if (r.ok) refreshed += 1;
      else { failed += 1; show.lastRefreshError = String(r.error || "").slice(0, 200); show.lastRefreshAttemptAt = new Date(now).toISOString(); }
    }
    return { ok: true, refreshed, failed };
  }

  /**
   * rss-refresh — fetch a subscribed show's RSS feed and ingest its
   * episodes. Replaces the show's episode list with the parsed feed
   * (deduped by enclosure URL / guid). Free, keyless: any podcast RSS URL.
   * params: { showId } — uses the show's stored feedUrl.
   */
  registerLensAction("podcast", "rss-refresh", async (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const show = s.shows.get(String(params.showId));
    if (!show) return { ok: false, error: "show not found" };
    // A show published from Concord is its own source; a feed must not
    // replace its episodes.
    if (show.isCreatorShow) return { ok: false, error: "this show is published from Concord; it has no feed to refresh" };
    // Anyone may refresh a show from its own stored feed; only the person who
    // added the show may point it at a different one.
    const override = pcclean(params.feedUrl, 500);
    if (override && override !== show.feedUrl && show.addedBy !== pcaid(ctx)) {
      return { ok: false, error: "only the person who added this show can change its feed" };
    }
    const feedUrl = override || show.feedUrl;
    if (!feedUrl || !/^https?:\/\//i.test(feedUrl)) {
      return { ok: false, error: "show has no valid feedUrl" };
    }
    return refreshShowFeed(s, show, feedUrl);
  });

  // Feeds were only read when someone pressed "Check the feed", so a
  // followed show sat two months behind. Once an hour, refresh up to five
  // shows not checked in the last day, oldest first. Shows published from
  // Concord have no feed. Kill-switch: CONCORD_PODCAST_FEED_REFRESH=0.
  registerHeartbeat("podcast-feed-refresh", {
    frequency: 240, // 240 × 15 s governor tick = hourly
    scope: "global",
    handler: async () => {
      try {
        if (process.env.CONCORD_PODCAST_FEED_REFRESH === "0") return { ok: true, skipped: "disabled" };
        const s = getPodState(); if (!s) return { ok: true, skipped: "no_state" };
        return await refreshStaleFeeds(s, { now: Date.now(), limit: 5 });
      } catch (e) { return { ok: false, error: String(e?.message || e) }; }
    },
  });

  /**
   * episode-stream — return the playable stream descriptor for an episode:
   * its audio enclosure URL plus chapter markers and resume position.
   */
  registerLensAction("podcast", "episode-stream", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep || !canSeeEpisode(ep, pcaid(ctx))) return { ok: false, error: "episode not found" };
    const userId = pcaid(ctx);
    const prog = (s.playback.get(userId) || []).find((p) => p.episodeId === ep.id);
    if (!ep.audioUrl) return { ok: false, error: "episode has no audio enclosure — refresh the show's RSS feed" };
    const prefs = s.prefs.get(userId) || {};
    return {
      ok: true,
      result: {
        episodeId: ep.id,
        title: ep.title,
        audioUrl: ep.audioUrl,
        durationSec: ep.durationSec,
        chapters: Array.isArray(ep.chapters) ? ep.chapters : [],
        resumeSec: prog ? prog.positionSec : 0,
        playbackSpeed: pcnum(prefs.playbackSpeed, 1) || 1,
        trimSilence: prefs.trimSilence === true,
        skipIntroSec: pcnum(prefs.skipIntroSec, 0),
        ...accessView(s, ep, userId, mayEditEpisode),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * playback-prefs-set — Apple-Podcasts-style smart playback settings:
   * trim silence, skip intro seconds, sleep timer minutes. Per-user.
   */
  registerLensAction("podcast", "playback-prefs-set", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const prefs = s.prefs.get(userId) || {};
    if (params.trimSilence !== undefined) prefs.trimSilence = params.trimSilence === true;
    if (params.skipIntroSec !== undefined) prefs.skipIntroSec = pcclamp(Math.round(pcnum(params.skipIntroSec)), 0, 300);
    if (params.sleepTimerMin !== undefined) {
      const m = pcclamp(Math.round(pcnum(params.sleepTimerMin)), 0, 240);
      prefs.sleepTimerMin = m;
      prefs.sleepTimerEndsAt = m > 0 ? new Date(Date.now() + m * 60000).toISOString() : null;
    }
    s.prefs.set(userId, prefs);
    savePodState();
    return {
      ok: true,
      result: {
        trimSilence: prefs.trimSilence === true,
        skipIntroSec: pcnum(prefs.skipIntroSec, 0),
        sleepTimerMin: pcnum(prefs.sleepTimerMin, 0),
        sleepTimerEndsAt: prefs.sleepTimerEndsAt || null,
        playbackSpeed: pcnum(prefs.playbackSpeed, 1) || 1,
      },
    };
  });

  registerLensAction("podcast", "playback-prefs-get", (ctx, _a, _params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const prefs = s.prefs.get(pcaid(ctx)) || {};
    let sleepTimerRemainingSec = 0;
    if (prefs.sleepTimerEndsAt) {
      sleepTimerRemainingSec = Math.max(0, Math.round((new Date(prefs.sleepTimerEndsAt).getTime() - Date.now()) / 1000));
    }
    return {
      ok: true,
      result: {
        trimSilence: prefs.trimSilence === true,
        skipIntroSec: pcnum(prefs.skipIntroSec, 0),
        sleepTimerMin: pcnum(prefs.sleepTimerMin, 0),
        sleepTimerEndsAt: prefs.sleepTimerEndsAt || null,
        sleepTimerRemainingSec,
        playbackSpeed: pcnum(prefs.playbackSpeed, 1) || 1,
      },
    };
  });

  // ── Transcripts ─────────────────────────────────────────────────────
  /**
   * transcript-set — store a transcript for an episode. The transcript is
   * real user-supplied / fetched text, split into timestamped segments
   * for in-transcript search. params: { episodeId, text } or { episodeId,
   * segments:[{startSec,text}] }.
   */
  registerLensAction("podcast", "transcript-set", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.transcripts instanceof Map)) s.transcripts = new Map();
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    // Only whoever may edit the episode sets its transcript (anyone could).
    if (!mayEditEpisode(s, ep, pcaid(ctx))) return { ok: false, error: "only the episode's creator can set its transcript" };
    let segments = [];
    let timing = "timed";
    if (Array.isArray(params.segments) && params.segments.length) {
      segments = params.segments
        .map((seg) => {
          const start = Number(seg?.startSec);
          const end = Number(seg?.endSec);
          return {
            startSec: Number.isFinite(start) && start >= 0 ? Math.round(start * 100) / 100 : null,
            endSec: Number.isFinite(end) && end > start ? Math.round(end * 100) / 100 : null,
            text: pcclean(seg?.text, 1000),
          };
        })
        .filter((seg) => seg.text);
      if (segments.some((seg) => seg.startSec == null)) return { ok: false, error: "every timed segment needs a startSec of 0 or more" };
      segments.sort((a, b) => a.startSec - b.startSec);
    } else {
      // A caption file (vtt / srt / json) carries real times; plain text has
      // none and is stored untimed. Times are never made up.
      const body = String(params.vtt ?? params.srt ?? params.json ?? params.text ?? "");
      const format = params.vtt != null ? "vtt" : params.srt != null ? "srt" : params.json != null ? "json" : (params.format || "text");
      if (!body.trim()) return { ok: false, error: "transcript text or segments required" };
      if (body.length > 2_000_000) return { ok: false, error: "transcript is too large (2 MB at most)" };
      const parsed = parseTranscript(body, format);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      segments = parsed.segments;
      timing = parsed.timing;
    }
    if (segments.length === 0) return { ok: false, error: "transcript produced no segments" };
    const transcript = {
      episodeId: ep.id,
      segments,
      timing,
      source: params.source === "feed" ? "feed" : "creator",
      wordCount: segments.reduce((a, seg) => a + seg.text.split(/\s+/).length, 0),
      updatedAt: pcnow(),
      updatedBy: pcaid(ctx),
    };
    s.transcripts.set(ep.id, transcript);
    savePodState();
    return { ok: true, result: { episodeId: ep.id, segmentCount: segments.length, wordCount: transcript.wordCount, timing } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("podcast", "transcript-get", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.transcripts instanceof Map)) s.transcripts = new Map();
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    if (!canSeeEpisode(ep, pcaid(ctx))) return { ok: false, error: "episode not found" };
    const transcript = s.transcripts.get(ep.id);
    if (!transcript) return { ok: true, result: { episodeId: ep.id, hasTranscript: false, timing: null, segments: [], feedTranscript: !!ep.transcriptSource } };
    const access = accessView(s, ep, pcaid(ctx), mayEditEpisode);
    const segments = access.locked ? lockedTranscript(transcript.segments) : transcript.segments;
    return {
      ok: true,
      result: {
        episodeId: ep.id, hasTranscript: true, ...transcript, segments,
        timing: transcript.timing || "timed", source: transcript.source || "creator",
        locked: access.locked, totalSegments: transcript.segments.length,
      },
    };
  });

  /**
   * transcript-search — search within an episode's transcript and return
   * matching segments with their timestamps (for jump-to playback).
   */
  registerLensAction("podcast", "transcript-search", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.transcripts instanceof Map)) s.transcripts = new Map();
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const query = pcclean(params.query, 120).toLowerCase();
    if (!query) return { ok: false, error: "query required" };
    const transcript = s.transcripts.get(ep.id);
    if (!transcript) return { ok: true, result: { episodeId: ep.id, query, matches: [], count: 0 } };
    if (!canSeeEpisode(ep, pcaid(ctx))) return { ok: false, error: "episode not found" };
    const readable = accessView(s, ep, pcaid(ctx), mayEditEpisode).locked ? lockedTranscript(transcript.segments) : transcript.segments;
    const matches = readable
      .filter((seg) => seg.text.toLowerCase().includes(query))
      .map((seg) => ({ startSec: seg.startSec, text: seg.text }));
    return { ok: true, result: { episodeId: ep.id, query, matches, count: matches.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Personalized recommendations ────────────────────────────────────
  /**
   * recommendations — suggest shows from real listening history. Scores
   * by category affinity (categories of started/completed episodes) and
   * excludes already-subscribed shows.
   */
  registerLensAction("podcast", "recommendations", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const subs = s.subscriptions.get(userId) || [];
    const progress = s.playback.get(userId) || [];
    // Build a category-affinity profile from listening history.
    const affinity = new Map();
    for (const p of progress) {
      const ep = findEpisode(s, p.episodeId);
      if (!ep) continue;
      const show = s.shows.get(ep.showId);
      if (!show) continue;
      const weight = p.played ? 3 : 1;
      affinity.set(show.category, (affinity.get(show.category) || 0) + weight);
    }
    // Also weight categories of subscribed shows.
    for (const showId of subs) {
      const show = s.shows.get(showId);
      if (show) affinity.set(show.category, (affinity.get(show.category) || 0) + 2);
    }
    // Recommend only shows with an episode this viewer can play: an empty
    // show is not something to listen to.
    const candidates = [...s.shows.values()].filter((sh) => !subs.includes(sh.id)
      && (s.episodes.get(sh.id) || []).some((e) => canSeeEpisode(e, userId)));
    const ranked = candidates
      .map((sh) => {
        const catScore = affinity.get(sh.category) || 0;
        const rs = s.reviews.get(sh.id) || [];
        const ratingScore = rs.length
          ? (rs.reduce((a, r) => a + r.rating, 0) / rs.length) - 3
          : 0;
        const score = catScore * 2 + ratingScore;
        let reason;
        if (catScore > 0) reason = `Because you listen to ${sh.category} shows`;
        else if (ratingScore > 0) reason = "Highly rated by listeners";
        else reason = "New to the directory";
        return { ...showView(s, userId, sh), score: Math.round(score * 10) / 10, reason };
      })
      .filter((sh) => affinity.size === 0 || sh.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
    return {
      ok: true,
      result: {
        recommendations: ranked,
        count: ranked.length,
        basedOn: affinity.size > 0 ? "listening history" : "directory ratings",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Cross-device playback sync ──────────────────────────────────────
  /**
   * sync-state — return the user's full resumable playback state so a
   * fresh session/device can resume where the last one left off.
   */
  registerLensAction("podcast", "sync-state", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pcaid(ctx);
    const progress = (s.playback.get(userId) || [])
      .filter((p) => p.positionSec > 0)
      .map((p) => {
        const ep = findEpisode(s, p.episodeId);
        return {
          episodeId: p.episodeId,
          episodeTitle: ep ? ep.title : null,
          showTitle: ep ? ep.showTitle : null,
          positionSec: p.positionSec,
          played: p.played,
          updatedAt: p.updatedAt || null,
        };
      });
    const mostRecent = progress
      .filter((p) => !p.played)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
    const prefs = s.prefs.get(userId) || {};
    return {
      ok: true,
      result: {
        positions: progress,
        queue: s.queue.get(userId) || [],
        nowResuming: mostRecent,
        playbackSpeed: pcnum(prefs.playbackSpeed, 1) || 1,
        syncedAt: pcnow(),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * sync-push — accept a playback position reported by a device and merge
   * it (last-write-wins by timestamp). Lets any device push progress that
   * other devices then resume.
   */
  registerLensAction("podcast", "sync-push", (ctx, _a, params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const ep = findEpisode(s, String(params.episodeId));
    if (!ep) return { ok: false, error: "episode not found" };
    const userId = pcaid(ctx);
    const positionSec = pcclamp(Math.round(pcnum(params.positionSec)), 0, Math.max(0, ep.durationSec || 1e9));
    const reportedAt = pcclean(params.reportedAt, 40) || pcnow();
    const list = pclistB(s.playback, userId);
    let prog = list.find((p) => p.episodeId === ep.id);
    if (!prog) { prog = { episodeId: ep.id, positionSec: 0, played: false }; list.push(prog); }
    // Last-write-wins: only apply if this report is newer than what we have.
    const merged = !prog.updatedAt || reportedAt >= prog.updatedAt;
    if (merged) {
      prog.positionSec = positionSec;
      if (ep.durationSec > 0 && positionSec >= ep.durationSec * 0.95) prog.played = true;
      prog.updatedAt = reportedAt;
      prog.lastDevice = pcclean(params.device, 60) || "unknown";
    }
    savePodState();
    return {
      ok: true,
      result: { episodeId: ep.id, positionSec: prog.positionSec, merged, played: prog.played },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Smart download rules ────────────────────────────────────────────
  /**
   * download-rule-set — enable/disable auto-download of new episodes for
   * a subscribed show, with a cap on how many recent episodes to keep.
   */
  registerLensAction("podcast", "download-rule-set", (ctx, _a, params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.downloadRules instanceof Map)) s.downloadRules = new Map();
    const show = s.shows.get(String(params.showId));
    if (!show) return { ok: false, error: "show not found" };
    const userId = pcaid(ctx);
    const rules = s.downloadRules.get(userId) || {};
    rules[show.id] = {
      showId: show.id,
      autoDownload: params.autoDownload !== false,
      keepRecent: pcclamp(Math.round(pcnum(params.keepRecent, 3)), 1, 25),
      updatedAt: pcnow(),
    };
    s.downloadRules.set(userId, rules);
    savePodState();
    return { ok: true, result: { rule: rules[show.id] } };
  });

  registerLensAction("podcast", "download-rule-list", (ctx, _a, _params = {}) => {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.downloadRules instanceof Map)) s.downloadRules = new Map();
    const rules = Object.values(s.downloadRules.get(pcaid(ctx)) || {})
      .map((r) => {
        const show = s.shows.get(r.showId);
        return { ...r, showTitle: show ? show.title : null };
      })
      .filter((r) => r.showTitle);
    return { ok: true, result: { rules, count: rules.length } };
  });

  /**
   * download-rule-run — apply all of a user's smart download rules:
   * auto-download the newest episodes of rule-enabled shows and prune
   * downloads beyond the keepRecent cap. Returns what changed.
   */
  registerLensAction("podcast", "download-rule-run", (ctx, _a, _params = {}) => {
  try {
    const s = getPodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.downloadRules instanceof Map)) s.downloadRules = new Map();
    const userId = pcaid(ctx);
    const rules = Object.values(s.downloadRules.get(userId) || {});
    const dls = pclistB(s.downloads, userId);
    const added = [];
    const pruned = [];
    for (const rule of rules) {
      if (!rule.autoDownload) continue;
      const eps = (s.episodes.get(rule.showId) || [])
        .slice()
        .sort((a, b) => String(b.publishDate).localeCompare(String(a.publishDate)));
      const keep = eps.slice(0, rule.keepRecent);
      for (const ep of keep) {
        if (!dls.includes(ep.id)) { dls.push(ep.id); added.push(ep.id); }
      }
      // Prune older downloads of this show beyond the cap.
      const keepIds = new Set(keep.map((e) => e.id));
      for (const ep of eps.slice(rule.keepRecent)) {
        const i = dls.indexOf(ep.id);
        if (i >= 0 && !keepIds.has(ep.id)) { dls.splice(i, 1); pruned.push(ep.id); }
      }
    }
    savePodState();
    return {
      ok: true,
      result: { rulesApplied: rules.filter((r) => r.autoDownload).length, added: added.length, pruned: pruned.length, totalDownloads: dls.length },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // The creator side and the listener's money: show profile, public feed,
  // tips, supporter pass and supporters-only episodes, feed transcripts.
  registerPodcastStudio(registerLensAction, {
    getPodState, savePodState, pcaid, pcclean, pcnum, pcnow, findEpisode, mayEditEpisode, canSeeEpisode,
    syncEpisodeMediaPrivacy,
  });

}
