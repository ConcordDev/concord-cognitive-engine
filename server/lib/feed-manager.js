// @env-config-ok: feed manager — URL registry
/**
 * Feed Manager — Centralized Real-Time Feed Registry
 *
 * Maintains a registry of feed sources per lens domain, polls on configurable
 * intervals (separate from heartbeat), parses RSS/XML/JSON/HTML responses,
 * deduplicates against existing DTUs, creates feed DTUs with proper attribution,
 * and emits new items through WebSocket for real-time UI updates.
 *
 * Core invariants:
 *   - One clock: the "feed-manager-poll" heartbeat job calls pollDueFeeds() once a minute and
 *     it reads the few feeds that are due, one after another
 *   - No feed is read more often than every 10 minutes (live prices and scores have their own
 *     feeds in emergent/realtime-feeds.js), and a price is saved once a day, not every time
 *   - Max 1,000 active feed sources, max 300 feed DTUs created per hour
 *   - Stale feeds (5+ consecutive failures) auto-disable, then get one try every 6 hours
 *   - Graceful handling of blocked requests (RunPod egress)
 *   - Feed DTUs use meta.via: "feed-manager" marker
 */

import { getMemoryPressureLevel } from "./memory-pressure.js";
import { missedCopies } from "./feed-collector-client.js";
import logger from "../logger.js";
import { LruMap } from "./lru-map.js";
import { feedAttribution } from "./source-attribution.js";
import { browserEngine } from "./browser-engine.js";
import { checkQualityGate, logRejectedDTU, pruneQualityLog } from "./ingest-quality.js";
import { getDedupKey, hashDedupKey } from "./dedup-keys.js";
import { hostTier, isExcludedHost, restrictedContentText } from "./news-outlet-policy.js";
import { summaryForItem, queueItemForSummary } from "./news-summarizer.js";
import { normalizeTagList } from "./dtu-tags.js";
import { trackFeedJob } from "../emergent/feed.js";
import { getForecast as getWeatherForecast } from "./weather-feed-sources.js";
import { isSharedUpstream, getSharedTextOrThrow, responseLike } from "./shared-http.js";
import { isMarketUpstream, getMarketUpstream } from "./market-feed-sources.js";

// ══════════════════════════════════════════════════════════════════════════════
// CONSTANTS & LIMITS
// ══════════════════════════════════════════════════════════════════════════════

// Bumped from 100 → 1000 active feeds for 32GB-heap deployments.
const MAX_ACTIVE_FEEDS = Number(process.env.CONCORD_MAX_ACTIVE_FEEDS) || 1000;
// So one misbehaving source can't flood the store. All the feeds together bring a few
// hundred new items a day.
const MAX_DTUS_PER_HOUR = Number(process.env.CONCORD_FEED_DTUS_PER_HOUR) || 300;
/** No feed is read more often than this, whatever its own interval says. */
export const MIN_POLL_MS = 10 * 60_000;
/** After a start, the first reads are spread over this long. */
const START_SPREAD_MS = 10 * 60_000;
const FEEDS_PER_RUN = 4;
const RETRY_DISABLED_MS = 6 * 60 * 60_000;
const STALE_THRESHOLD = 5; // consecutive failures before auto-disable
const FETCH_TIMEOUT = 10000;
const DEFAULT_USER_AGENT = "ConcordOS/2.0 FeedManager";

// ══════════════════════════════════════════════════════════════════════════════
// STATE
// ══════════════════════════════════════════════════════════════════════════════

/** @type {Map<string, object>} Feed source registry keyed by feed id */
const _feedSources = new Map();

/** @type {Map<string, object>} Feed health stats keyed by feed id */
const _feedHealth = new Map();

/** Ids already saved or refused, so the store is asked once per item. */
const _seenIds = new LruMap(5000);

/** @type {Map<string, number>} When each feed is read next (ms). Set for enabled feeds while running. */
const _nextPoll = new Map();
let _polling = null;

/** @type {number} DTUs created in the current hour window */
let _dtuCountThisHour = 0;

/** @type {number} Timestamp of current hour window start */
let _hourWindowStart = Date.now();

/** @type {boolean} Whether feed manager is running */
let _running = false;

/** @type {object|null} Dependencies injected at init */
let _deps = null;

// ══════════════════════════════════════════════════════════════════════════════
// G2 — INGESTION HYGIENE (denylist · robots.txt · 429 backoff · takedown)
// ══════════════════════════════════════════════════════════════════════════════
//
// The posture was already strong (excerpt-only, attributed, Fair-Use→no-resale). These
// close the standard aggregator-hygiene gaps the news-vs-AI litigation climate expects:
// a per-source denylist + one-call takedown, robots.txt politeness (reusing the
// entity-web-exploration check), and honoring 429/Retry-After with backoff.

/** @type {Set<string>} lower-cased source name OR feed id — skipped on fetch + purgeable */
const _sourceDenylist = new Set(
  (process.env.CONCORD_FEED_DENYLIST || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
);

/**
 * @type {Map<string, {allowed:boolean, checkedAt:number}>} robots.txt verdict per origin.
 * Feed count is capped at 100 active sources, but origins accumulate across
 * feed-source churn over process lifetime — bounded with LRU on top of the
 * existing 24h TTL (the TTL keeps answers fresh; the cap keeps the map finite).
 */
const _robotsCache = new LruMap(500);
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;

/** Add a source (name or feed id) to the takedown denylist — future fetches skip it. */
export function denySource(nameOrId) {
  if (nameOrId) _sourceDenylist.add(String(nameOrId).toLowerCase());
}

/** Is this feed source on the denylist (by name or id)? */
export function isSourceDenied(feedSource) {
  const n = String(feedSource?.name || "").toLowerCase();
  const id = String(feedSource?.id || "").toLowerCase();
  return (n && _sourceDenylist.has(n)) || (id && _sourceDenylist.has(id));
}

/**
 * robots.txt politeness — reuses entity-web-exploration#checkRobotsTxt (24h-cached per
 * origin). Fail-OPEN: if the robots infra is unavailable we don't break ingestion of an
 * otherwise-public RSS feed. Disable entirely with CONCORD_FEED_ROBOTS_CHECK=0.
 */
async function robotsAllows(url) {
  if (process.env.CONCORD_FEED_ROBOTS_CHECK === "0") return true;
  let origin;
  try { origin = new URL(url).origin; } catch { return true; }
  const cached = _robotsCache.get(origin);
  if (cached && Date.now() - cached.checkedAt < ROBOTS_TTL_MS) return cached.allowed;
  let allowed = true;
  try {
    const { checkRobotsTxt } = await import("../emergent/entity-web-exploration.js");
    allowed = await checkRobotsTxt(url);
  } catch { allowed = true; /* robots infra optional — fail open for public feeds */ }
  _robotsCache.set(origin, { allowed, checkedAt: Date.now() });
  return allowed;
}

/**
 * Takedown — remove every ingested feed DTU from a given source (name or feed id) and
 * denylist it so it won't re-ingest. One call satisfies a publisher request. Feed DTUs
 * are source-tagged (meta.via='feed-manager', meta.feedId, meta.sourceName), so the
 * match is exact. Removes from STATE.dtus and best-effort from the dtus table.
 * @returns {{ ok:boolean, removed:number, denied:string }}
 */
export function purgeBySource(nameOrId) {
  const key = String(nameOrId || "").toLowerCase();
  denySource(key);
  let removed = 0;
  const ids = [];
  const dtus = _deps?.STATE?.dtus;
  if (dtus && typeof dtus.forEach === "function") {
    dtus.forEach((d, id) => {
      if (d?.meta?.via !== "feed-manager") return;
      const fid = String(d?.meta?.feedId || "").toLowerCase();
      const sname = String(d?.meta?.sourceName || d?.source?.name || "").toLowerCase();
      if (fid === key || sname === key) ids.push(id);
    });
    for (const id of ids) { dtus.delete(id); removed++; }
  }
  // Best-effort DB delete for the same ids (the pipeline persists feed DTUs).
  try {
    const db = _deps?.db;
    if (db && ids.length) {
      const stmt = db.prepare("DELETE FROM dtus WHERE id = ?");
      const tx = db.transaction((list) => { for (const id of list) stmt.run(id); });
      tx(ids);
    }
  } catch (err) { logger.warn?.("[feed-manager] purgeBySource db delete failed", { error: err?.message }); }
  logger.info?.("feed-manager", "purgeBySource", { source: key, removed });
  return { ok: true, removed, denied: key };
}

// ══════════════════════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS
// ══════════════════════════════════════════════════════════════════════════════

// Async on purpose so callers can `await safeFetch(...)` and get a single
// Response|null (the eager `.then(() => scheduledFetch(...))` flattens the
// dynamic-import Promise into a plain fetch result).
async function safeFetch(url, opts = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), opts.timeout || FETCH_TIMEOUT);
  // Route through the shared scheduler so the 57 feed timers at startup
  // can't stampede the event loop. The scheduler enforces per-domain (4)
  // and global (16) caps, plus in-flight dedupe and a 60s circuit breaker
  // on origins that fail 3x in a row.
  // Imported lazily so feed-manager doesn't pull the whole emergent module
  // graph during boot (entity-web-exploration imports prompt-registry).
  const { scheduledFetch } = await import("../emergent/entity-web-exploration.js");
  try {
    return await scheduledFetch(url, {
      ...opts,
      signal: ac.signal,
      headers: { "User-Agent": DEFAULT_USER_AGENT, ...(opts.headers || {}) },
    });
  } finally {
    clearTimeout(t);
  }
}

function resetHourWindow() {
  const now = Date.now();
  if (now - _hourWindowStart > 3600000) {
    _dtuCountThisHour = 0;
    _hourWindowStart = now;
  }
}

function canCreateDTU() {
  resetHourWindow();
  return _dtuCountThisHour < MAX_DTUS_PER_HOUR;
}

/** Feeds that are a reading (a price, a temperature), not a story: one saved a day. */
const READINGS = new Set(["yahoo-finance", "coingecko", "open-meteo"]);

/**
 * The id a feed item is saved under. The same item always gets the same id, so it is never saved
 * twice, whatever happened since: another poll, a restart, or its move to the archive.
 */
export function feedItemId(item, feedSource, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = READINGS.has(feedSource.parser) ? `reading|${feedSource.id}|${item.sourceUrl}|${day}`
    // Not the body: a story's vote count or a corrected sentence doesn't make it a new story.
    : item.sourceUrl ? getDedupKey({ title: item.title, sourceUrl: item.sourceUrl }) : getDedupKey(item);
  return `feed_${hashDedupKey(key)}`;
}

function alreadySaved(id) {
  if (_seenIds.has(id)) return true;
  let have = !!_deps?.STATE?.dtus?.has?.(id);
  if (!have && _deps?.db) {
    try { have = !!_deps.db.prepare("SELECT 1 FROM dtu_store_archive WHERE id = ?").get(id); } catch { /* no archive yet */ }
  }
  if (have) _seenIds.set(id, true);
  return have;
}

// ══════════════════════════════════════════════════════════════════════════════
// PARSERS — RSS/XML, JSON API, HTML scrape
// ══════════════════════════════════════════════════════════════════════════════

/** Parse RSS/Atom XML into normalized items */
export function parseRSS(text, feedSource, { strictDates = false } = {}) {
  const items = [];
  // strictDates: a missing/unparseable date is null (never "now") so callers can say "time unknown".
  const dateOf = (raw) => {
    if (!raw) return strictDates ? null : new Date().toISOString();
    if (!strictDates) return tryParseDate(raw);
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };

  // Try RSS <item> format
  const rssItems = text.match(/<item\b[^>]*>[\s\S]*?<\/item>/g) || [];
  for (const raw of rssItems) {
    const title = extractXMLField(raw, "title");
    const link = extractXMLField(raw, "link");
    const pubDate = extractXMLField(raw, "pubDate") || extractXMLField(raw, "dc:date");
    const description = extractXMLField(raw, "description");
    const categories = extractAllXMLFields(raw, "category");
    if (title) {
      items.push({
        title: cleanCDATA(title),
        sourceUrl: link || "",
        summary: cleanCDATA(description || "").slice(0, 200),
        publishedAt: dateOf(pubDate),
        categories,
        content: cleanCDATA(description || ""),
      });
    }
  }

  // Try Atom <entry> format if no RSS items
  if (items.length === 0) {
    const entries = text.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/g) || [];
    for (const raw of entries) {
      const title = extractXMLField(raw, "title");
      const link = raw.match(/<link[^>]*href="([^"]*)"[^>]*>/)?.[1] || extractXMLField(raw, "link");
      const published = extractXMLField(raw, "published") || extractXMLField(raw, "updated");
      const summary = extractXMLField(raw, "summary") || extractXMLField(raw, "content");
      const categories = [...raw.matchAll(/term="([^"]*)"/g)].map(m => m[1]);
      if (title) {
        items.push({
          title: cleanCDATA(title),
          sourceUrl: link || "",
          summary: cleanCDATA(summary || "").slice(0, 200),
          publishedAt: dateOf(published),
          categories,
          content: cleanCDATA(summary || ""),
        });
      }
    }
  }

  return items;
}

/** Parse JSON API responses using named parser functions */
function parseJSON(data, feedSource) {
  const parserName = feedSource.parser || "generic";
  const parser = JSON_PARSERS[parserName];
  if (parser) return parser(data, feedSource);
  return genericJSONParser(data, feedSource);
}

/** Parse HTML by extracting headline-like patterns */
function parseHTML(text, feedSource) {
  const items = [];
  // Extract <h2> or <h3> with links as potential headlines
  const headlinePattern = /<(?:h[1-4]|a)[^>]*>[\s\S]*?<\/(?:h[1-4]|a)>/gi;
  const matches = text.match(headlinePattern) || [];
  for (const raw of matches.slice(0, 20)) {
    const linkMatch = raw.match(/href="([^"]*)"/);
    const textContent = raw.replace(/<[^>]*>/g, "").trim();
    if (textContent.length > 10 && textContent.length < 300) {
      items.push({
        title: textContent,
        sourceUrl: linkMatch?.[1] || feedSource.url,
        summary: textContent.slice(0, 200),
        publishedAt: new Date().toISOString(),
        categories: [],
        content: textContent,
      });
    }
  }
  return items;
}

// ── XML Helpers ──

function extractXMLField(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  return re.exec(xml)?.[1] || null;
}

function extractAllXMLFields(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const results = [];
  let m;
  while ((m = re.exec(xml)) !== null) results.push(cleanCDATA(m[1]));
  return results;
}

function cleanCDATA(str) {
  if (!str) return "";
  return str.replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, "").replace(/<[^>]*>/g, "").trim();
}

function tryParseDate(str) {
  try {
    const d = new Date(str);
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  } catch (err) { console.debug('[feed-manager] date parse failed', err?.message); return new Date().toISOString(); }
}


// ══════════════════════════════════════════════════════════════════════════════
// NAMED JSON PARSERS
// ══════════════════════════════════════════════════════════════════════════════

const JSON_PARSERS = {
  /** Yahoo Finance v8 chart API */
  "yahoo-finance": (data) => {
    const results = data?.chart?.result || [];
    return results.map(r => {
      const meta = r?.meta || {};
      return {
        title: `${meta.symbol || "?"}: $${meta.regularMarketPrice || "N/A"} (${((meta.regularMarketPrice - meta.previousClose) / meta.previousClose * 100).toFixed(2)}%)`,
        sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(meta.symbol || "")}`,
        summary: `${meta.symbol} at $${meta.regularMarketPrice}, prev close $${meta.previousClose}, exchange: ${meta.exchangeName}`,
        publishedAt: new Date().toISOString(),
        categories: ["stocks", "market"],
        content: JSON.stringify(meta),
        extra: { price: meta.regularMarketPrice, change: meta.regularMarketPrice - meta.previousClose, symbol: meta.symbol },
      };
    }).filter(i => i.title);
  },

  /** CoinGecko simple price */
  "coingecko": (data) => {
    return Object.entries(data || {}).map(([id, info]) => ({
      title: `${id}: $${info.usd} (${(info.usd_24h_change || 0).toFixed(2)}% 24h)`,
      sourceUrl: `https://www.coingecko.com/en/coins/${id}`,
      summary: `${id} price: $${info.usd}, 24h change: ${(info.usd_24h_change || 0).toFixed(2)}%, market cap: $${info.usd_market_cap || "N/A"}`,
      publishedAt: new Date().toISOString(),
      categories: ["crypto", "market"],
      content: JSON.stringify(info),
      extra: { price: info.usd, change24h: info.usd_24h_change, marketCap: info.usd_market_cap },
    }));
  },

  /** Hacker News API (top stories) */
  "hackernews": (data) => {
    // data is array of story objects
    if (!Array.isArray(data)) return [];
    return data.map(story => ({
      title: story.title || "Untitled",
      sourceUrl: story.url || `https://news.ycombinator.com/item?id=${story.id}`,
      summary: `${story.title} — ${story.score || 0} points, ${story.descendants || 0} comments`,
      publishedAt: story.time ? new Date(story.time * 1000).toISOString() : new Date().toISOString(),
      categories: ["tech", "hackernews"],
      content: `${story.title}\nScore: ${story.score}, Comments: ${story.descendants}`,
      extra: { score: story.score, comments: story.descendants, hnId: story.id },
    }));
  },

  /** USGS Earthquake GeoJSON */
  "usgs-earthquake": (data) => {
    const features = data?.features || [];
    return features.map(f => {
      const props = f.properties || {};
      const coords = f.geometry?.coordinates || [];
      return {
        title: `M${props.mag} Earthquake: ${props.place || "Unknown location"}`,
        sourceUrl: props.url || "",
        summary: `Magnitude ${props.mag} at ${props.place}. Depth: ${coords[2] || "?"}km. ${props.tsunami ? "⚠ Tsunami warning" : ""}`,
        publishedAt: props.time ? new Date(props.time).toISOString() : new Date().toISOString(),
        categories: ["earthquake", "geology", "seismic"],
        content: JSON.stringify({ mag: props.mag, place: props.place, depth: coords[2], tsunami: props.tsunami }),
        extra: { magnitude: props.mag, lat: coords[1], lon: coords[0], depth: coords[2] },
      };
    });
  },

  /** Open-Meteo weather */
  "open-meteo": (data) => {
    const current = data?.current || {};
    return [{
      title: `Weather: ${current.temperature_2m || "?"}°C, Wind ${current.wind_speed_10m || "?"}km/h`,
      sourceUrl: "https://open-meteo.com/",
      summary: `Current: ${current.temperature_2m}°C (feels like ${current.apparent_temperature}°C). Wind: ${current.wind_speed_10m}km/h. Precipitation: ${current.precipitation}mm`,
      publishedAt: new Date().toISOString(),
      categories: ["weather", "forecast"],
      content: JSON.stringify(data.current),
      extra: { temp: current.temperature_2m, wind: current.wind_speed_10m },
    }];
  },

  /** World Bank API indicators */
  "world-bank": (data) => {
    // World Bank returns [metadata, dataArray]
    const records = Array.isArray(data) ? data[1] : (data || []);
    if (!Array.isArray(records)) return [];
    return records.filter(r => r.value != null).map(r => ({
      title: `${r.indicator?.value || "Indicator"}: ${r.value} (${r.date})`,
      sourceUrl: `https://data.worldbank.org/indicator/${r.indicator?.id || ""}`,
      summary: `${r.country?.value || ""} — ${r.indicator?.value}: ${r.value} for ${r.date}`,
      publishedAt: new Date().toISOString(),
      categories: ["economics", "global"],
      content: JSON.stringify(r),
      extra: { value: r.value, year: r.date, country: r.country?.value },
    }));
  },

  /** NOAA space weather: a list of plain-text bulletins, newest first */
  "swpc-alerts": (data) => (Array.isArray(data) ? data : []).slice(0, 20).flatMap((a) => {
    const text = String(a?.message || "").replace(/\r/g, "");
    const headline = /^(?:ALERT|WARNING|WATCH|SUMMARY|EXTENDED WARNING|CONTINUED ALERT|CANCEL \w+): .+$/m.exec(text)?.[0].trim();
    if (!headline || !a.issue_datetime) return [];
    return [{
      title: `${headline} (${a.issue_datetime.slice(0, 16)} UTC)`,
      sourceUrl: "https://www.swpc.noaa.gov/products/alerts-watches-and-warnings",
      summary: headline,
      publishedAt: tryParseDate(`${a.issue_datetime.replace(" ", "T")}Z`),
      categories: ["space-weather"],
      content: text.slice(0, 1500),
    }];
  }),

  /** NASA APOD */
  "nasa-apod": (data) => {
    if (!data?.title) return [];
    return [{
      title: `NASA APOD: ${data.title}`,
      sourceUrl: data.hdurl || data.url || "",
      summary: (data.explanation || "").slice(0, 200),
      publishedAt: data.date ? tryParseDate(data.date) : new Date().toISOString(),
      categories: ["space", "astronomy", "nasa"],
      content: data.explanation || "",
      extra: { mediaType: data.media_type, copyright: data.copyright },
    }];
  },

  /** Generic JSON — tries common patterns */
  "generic": (data) => genericJSONParser(data),
};

function genericJSONParser(data, feedSource) {
  // Try common JSON shapes: { items: [] }, { results: [] }, { data: [] }, or raw array
  const arr = data?.items || data?.results || data?.data || data?.entries || data?.articles || data?.features || (Array.isArray(data) ? data : []);
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 20).map(item => ({
    title: item.title || item.name || item.headline || item.subject || JSON.stringify(item).slice(0, 80),
    sourceUrl: item.url || item.link || item.href || "",
    summary: (item.summary || item.description || item.abstract || item.snippet || "").slice(0, 200),
    publishedAt: tryParseDate(item.published || item.publishedAt || item.date || item.created_at || item.timestamp || ""),
    categories: item.tags || item.categories || [],
    content: item.content || item.body || item.text || "",
  }));
}


// ══════════════════════════════════════════════════════════════════════════════
// CORE FEED PROCESSING
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Fetch and process a single feed source.
 * @param {object} feedSource - Feed source config
 * @returns {Promise<{items: object[], errors: string[]}>}
 */
async function fetchFeed(feedSource) {
  const health = _feedHealth.get(feedSource.id) || initHealth(feedSource.id);

  if (!feedSource.enabled) return { items: [], errors: ["disabled"] };
  if (!canCreateDTU()) return { items: [], errors: ["hourly_dtu_limit_reached"] };
  // G2 — takedown: a denylisted source never fetches.
  if (isSourceDenied(feedSource)) return { items: [], errors: ["denylisted"] };
  // G2 — honor a prior 429/Retry-After backoff window before re-hitting the source.
  if (health.backoffUntil && Date.now() < health.backoffUntil) {
    return { items: [], errors: ["backoff"] };
  }
  // G2 — robots.txt politeness (reuses the entity-web-exploration check, 24h-cached).
  // A weather-descriptor feed reads the shared weather cache (its own SSRF-guarded, budgeted path), not feedSource.url;
  // a Yahoo-chart / CoinGecko feed reads the market cache (a budgeted JSON API client, not a crawl).
  if (!feedSource.weather && !isMarketUpstream(feedSource.url) && !(await robotsAllows(feedSource.url))) {
    health.lastError = "robots_disallow";
    return { items: [], errors: ["robots_disallow"] };
  }

  try {
    health.lastAttempt = Date.now();
    let res;
    if (feedSource.weather) {
      const wx = await getWeatherForecast(feedSource.weather);
      if (!wx.ok) {
        // Nothing truthful to ingest this cycle; not a feed fault, so it must not count toward auto-disable.
        return { items: [], errors: [`weather_${wx.reason}`] };
      }
      res = responseLike({ text: JSON.stringify(wx.data), contentType: "application/json" });
    } else if (isMarketUpstream(feedSource.url)) {
      // Yahoo chart / CoinGecko: the SAME cache entries realtime-feeds and the crypto/markets lenses read, so a fresh
      // entry means no upstream call. Stale data is served as-is; nothing is invented when there is none.
      const mk = await getMarketUpstream(feedSource.url);
      if (!mk.ok) {
        if (/^(key_backoff|budget_exhausted|upstream_backoff)$/.test(mk.reason)) {
          // The market cache is protecting the upstream: not this feed's failure, so it must not count toward auto-disable.
          return { items: [], errors: [mk.reason] };
        }
        throw new Error(`market_${mk.reason}`);
      }
      res = responseLike({ text: JSON.stringify(mk.data), contentType: "application/json" });
    } else {
      // Read through the shared feed-cache, so a URL that realtime-feeds or the news pool also reads
      // is fetched once, and a feed collector on another machine (lib/feed-collector-client.js) can answer it.
      const ttlMs = isSharedUpstream(feedSource.url)
        ? Math.min(10 * 60_000, Math.max(30_000, Math.floor((feedSource.interval || 60_000) / 2)))
        : Math.floor(pollEveryMs(feedSource) * 0.9);
      try {
        res = responseLike(await getSharedTextOrThrow(feedSource.url, { ttlMs }));
      } catch (e) {
        if (e?.status === 429) {
          res = { ok: false, status: 429, statusText: "Too Many Requests", headers: { get: (h) => (String(h).toLowerCase() === "retry-after" ? e.retryAfter : null) } };
        } else if (/^(key_backoff|budget_exhausted|upstream_backoff)$/.test(String(e?.message))) {
          // The shared cache is protecting this URL: not this feed's failure, so it must not count toward auto-disable.
          return { items: [], errors: [String(e.message)] };
        } else {
          throw e;
        }
      }
    }

    // G2 — rate-limit politeness: on 429, set a backoff window from Retry-After
    // (seconds or HTTP-date) and skip this cycle instead of hammering the source.
    if (res.status === 429) {
      const ra = res.headers?.get?.("retry-after");
      let waitMs = 60_000;
      if (ra) {
        const asNum = Number(ra);
        if (Number.isFinite(asNum)) waitMs = Math.max(1, asNum) * 1000;
        else { const when = Date.parse(ra); if (Number.isFinite(when)) waitMs = Math.max(1000, when - Date.now()); }
      }
      health.backoffUntil = Date.now() + Math.min(waitMs, 6 * 60 * 60 * 1000); // cap 6h
      return { items: [], errors: [`rate_limited_retry_after_${Math.round(waitMs / 1000)}s`] };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    let items = [];
    const type = feedSource.type || "rss";
    const mode = feedSource.mode || "standard";

    if (type === "rss" || type === "xml" || type === "atom") {
      const text = await res.text();
      items = parseRSS(text, feedSource);
    } else if (type === "json") {
      const data = await res.json();
      items = parseJSON(data, feedSource);
    } else if (type === "html" && mode === "rendered") {
      // JS-rendered HTML: use Playwright via BrowserEngine for full rendering
      const rendered = await browserEngine.fetchRenderedPage(feedSource.url, {
        timeout: feedSource.timeout || FETCH_TIMEOUT,
        waitFor: feedSource.waitFor || undefined,
      });
      if (rendered.ok) {
        items = parseHTML(rendered.html, feedSource);
        // If HTML parser found nothing, create a single item from the rendered text
        if (items.length === 0 && rendered.text?.length > 20) {
          items.push({
            title: rendered.title || feedSource.name || "Rendered Page",
            sourceUrl: feedSource.url,
            summary: rendered.text.slice(0, 200),
            publishedAt: new Date().toISOString(),
            categories: [],
            content: rendered.text.slice(0, 10000),
          });
        }
      } else {
        // Rendered fetch failed — fall back to the standard HTTP response
        const text = await res.text();
        items = parseHTML(text, feedSource);
      }
    } else if (type === "html") {
      const text = await res.text();
      items = parseHTML(text, feedSource);
    } else if (type === "rendered" || mode === "rendered") {
      // Explicit "rendered" type: skip the HTTP response, use Playwright directly
      const rendered = await browserEngine.fetchRenderedPage(feedSource.url, {
        timeout: feedSource.timeout || FETCH_TIMEOUT,
        waitFor: feedSource.waitFor || undefined,
      });
      if (rendered.ok) {
        items = parseHTML(rendered.html, feedSource);
        if (items.length === 0 && rendered.text?.length > 20) {
          items.push({
            title: rendered.title || feedSource.name || "Rendered Page",
            sourceUrl: feedSource.url,
            summary: rendered.text.slice(0, 200),
            publishedAt: new Date().toISOString(),
            categories: [],
            content: rendered.text.slice(0, 10000),
          });
        }
      } else {
        throw new Error(`Rendered fetch failed: ${rendered.error}`);
      }
    }

    // Update health
    health.lastSuccess = Date.now();
    health.consecutiveFailures = 0;
    health.totalFetches++;
    health.totalItems += items.length;
    health.lastItemCount = items.length;
    _feedHealth.set(feedSource.id, health);
    if (feedSource.autoDisabledAt) { feedSource.autoDisabledAt = undefined; feedSource.autoDisableReason = undefined; }

    return { items, errors: [] };
  } catch (err) {
    health.consecutiveFailures++;
    health.totalErrors++;
    health.lastError = err.message;
    health.lastErrorAt = Date.now();
    _feedHealth.set(feedSource.id, health);

    // Auto-disable stale feeds
    if (health.consecutiveFailures >= STALE_THRESHOLD) {
      feedSource.enabled = false;
      feedSource.autoDisabledAt = new Date().toISOString();
      feedSource.autoDisableReason = `${STALE_THRESHOLD}+ consecutive failures: ${err.message}`;
      _feedSources.set(feedSource.id, feedSource);
      logger.warn?.("[feed-manager] Auto-disabled stale feed", { id: feedSource.id, errors: health.consecutiveFailures });
    }

    return { items: [], errors: [err.message] };
  }
}

function initHealth(feedId) {
  const h = {
    feedId,
    lastAttempt: null,
    lastSuccess: null,
    consecutiveFailures: 0,
    totalFetches: 0,
    totalErrors: 0,
    totalItems: 0,
    totalDTUsCreated: 0,
    lastItemCount: 0,
    lastError: null,
    lastErrorAt: null,
    createdAt: Date.now(),
  };
  _feedHealth.set(feedId, h);
  return h;
}

// Tags written onto a feed DTU. Object categories contribute their own
// string name; they are never String()'d into "[object object]".
export function feedDtuTags(feedSource, item) {
  const _lensId = feedSource.lensId || feedSource.domain;
  const raw = [
    ...(feedSource.tags || []),
    ...(Array.isArray(item.categories) ? item.categories.slice(0, 5) : []),
    "feed",
    "live",
    ...(_lensId ? [`lens:${_lensId}`, _lensId] : []),
  ];
  return [...new Set(normalizeTagList(raw, (t) => String(t).toLowerCase().trim()))].slice(0, 15);
}

/**
 * Article-text feeds (rss/xml/atom) are policy-gated by the feed host. Structured data
 * feeds (JSON APIs, scraped HTML) carry no outlet article text and are unaffected.
 */
export function isRestrictedFeedItem(feedSource, item = {}) {
  const t = feedSource?.type || "rss";
  if (t !== "rss" && t !== "xml" && t !== "atom") return false;
  return hostTier(feedSource?.url) !== "full";
}

/** Concord's stored summary for this item (read-only) and queue it for one if absent. */
function restrictedSummary(item) {
  try {
    const have = summaryForItem(item.title, item.sourceUrl);
    if (have) return have;
    const desc = String(item.content || item.summary || "");
    if (desc.length > 20) queueItemForSummary({ title: item.title, url: item.sourceUrl, description: desc, source: "feed-manager" });
  } catch { /* summary is optional */ }
  return null;
}

/** Headline + source + date + link (+ Concord summary). Nothing from the outlet's body. */
function restrictedContent(item, feedSource, summary) {
  return restrictedContentText({
    title: item.title,
    sourceName: feedSource.name || feedSource.id,
    publishedAt: item.publishedAt,
    summary,
    url: item.sourceUrl,
  });
}

const _caughtUp = new Set();
const MAX_MISSED_ITEMS = 40;

/** Once per start: stories that came and went while this server was off, from the collector's archive. */
async function missedWhileAway(feedSource) {
  if (_caughtUp.has(feedSource.id) || !/^(rss|xml|atom)$/.test(feedSource.type || "rss")) return [];
  _caughtUp.add(feedSource.id);
  let last = 0;
  for (const d of _deps?.STATE?.dtus?.values?.() || []) {
    if (d?.meta?.feedId === feedSource.id) last = Math.max(last, Date.parse(d.meta.fetchedAt) || 0);
  }
  if (!last || Date.now() - last < 2 * pollEveryMs(feedSource)) return [];
  const items = new Map();
  for (const copy of await missedCopies(feedSource.url, last)) {
    for (const item of parseRSS(copy.text, feedSource)) items.set(feedItemId(item, feedSource), item);
  }
  return [...items.values()].slice(-MAX_MISSED_ITEMS);
}

/**
 * Convert a parsed feed item into a DTU and commit it.
 * @param {object} item - Parsed feed item
 * @param {object} feedSource - Feed source config
 * @returns {Promise<{ok: boolean, dtuId?: string, reason?: string}>}
 */
async function commitFeedDTU(item, feedSource) {
  if (!canCreateDTU()) return { ok: false, error: "hourly_limit" };
  const dtuId = feedItemId(item, feedSource);
  if (alreadySaved(dtuId)) return { ok: false, error: "duplicate" };
  _seenIds.set(dtuId, true);

  const now = new Date().toISOString();

  const uniqueTags = feedDtuTags(feedSource, item);

  // Outlet policy (lib/news-outlet-policy.js): article-text feeds from outlets that are not in
  // the full-display tier get headline + link + date + source + Concord's own summary ONLY.
  const restricted = isRestrictedFeedItem(feedSource, item);
  const concordSummary = restricted ? restrictedSummary(item) : null;

  // Build universal source attribution
  const attribution = feedAttribution(feedSource, restricted ? { ...item, link: item.sourceUrl } : item);

  const dtu = {
    id: dtuId,
    title: (item.title || "Untitled Feed Item").slice(0, 200),
    tier: "regular",
    scope: "global", // Feed DTUs are public data, always global scope
    // Feed content belongs to no user: system-owned and public, so it lists
    // in the shared feed and never reads as a member's private DTU.
    ownerId: "system",
    visibility: "public",
    creatorType: "feed_ingestion",
    tags: uniqueTags,
    source: attribution, // Universal source attribution object
    core: {
      definitions: [restricted ? (concordSummary || item.title || "") : (item.summary || item.title || "")],
      assertions: [],
      evidence: item.sourceUrl ? [{ type: "url", value: item.sourceUrl, label: feedSource.name || feedSource.id }] : [],
    },
    // For the quality gate body check. Restricted items: never the outlet's text, only the fields we may keep.
    content: restricted ? restrictedContent(item, feedSource, concordSummary) : (item.content || item.summary || item.title || ""),
    ...(restricted ? { contentPolicy: "summary-only", ...(concordSummary ? { summaryBy: "concord" } : {}) } : {}),
    meta: {
      ...(restricted ? { contentPolicy: "summary-only", ...(concordSummary ? { summaryBy: "concord" } : {}) } : {}),
      feedId: feedSource.id,
      lensId: feedSource.lensId || feedSource.domain,
      fetchedAt: now,
      via: "feed-manager",
      sourceUrl: item.sourceUrl || "",
      sourceName: feedSource.name || feedSource.id,
      publishedAt: item.publishedAt || now,
      source: attribution, // Also stored in meta for backward compat
      externalUrl: item.sourceUrl || "", // For quality gate source check
    },
    createdAt: now,
    updatedAt: now,
    epistemologicalStance: "reported",
  };

  // Quality gate: check coherence before commit
  const gateResult = checkQualityGate(dtu, restricted ? { headlineOnly: true } : {});
  if (!gateResult.ok) {
    // Log the rejection for analysis
    logRejectedDTU({
      db: _deps?.db,
      dtu,
      feedId: feedSource.id,
      feedSource,
      reason: gateResult.reason,
      dedupKey: getDedupKey(item),
    });
    return { ok: false, error: gateResult.reason, details: gateResult.details };
  }

  // Commit through the injected pipeline
  try {
    if (_deps?.pipelineCommitDTU) {
      const ctx = _deps.makeInternalCtx?.("feed-manager") || { actor: { userId: "feed-manager", role: "owner", scopes: ["*"], internal: true }, internal: true };
      const result = await _deps.pipelineCommitDTU(ctx, dtu, { op: "feed.ingest", allowRewrite: false });
      if (result?.ok) {
        _dtuCountThisHour++;
        const health = _feedHealth.get(feedSource.id);
        if (health) health.totalDTUsCreated++;
        return { ok: true, dtuId };
      }
      return { ok: false, error: result?.error || "pipeline_rejected" };
    } else if (_deps?.STATE?.dtus) {
      // Fallback: direct insert
      _deps.STATE.dtus.set(dtuId, dtu);
      _dtuCountThisHour++;
      const health = _feedHealth.get(feedSource.id);
      if (health) health.totalDTUsCreated++;
      return { ok: true, dtuId };
    }
    return { ok: false, error: "no_commit_path" };
  } catch (err) {
    logger.warn?.("[feed-manager] DTU commit failed", { feedId: feedSource.id, error: err.message });
    return { ok: false, error: err.message };
  }
}


// ══════════════════════════════════════════════════════════════════════════════
// FEED TICK — Process one feed source (called by the clock)
// ══════════════════════════════════════════════════════════════════════════════

async function tickFeed(feedId, opts) {
  // Nothing may start another poll once stopFeedManager has run.
  // forceTick passes allowWhenStopped for an explicit manual refresh;
  // that call is still tracked so shutdown can flush it.
  if (!_running && !opts?.allowWhenStopped) return { ok: true, skipped: "stopped" };
  if (!opts?._tracked) return trackFeedJob(tickFeed(feedId, { ...opts, _tracked: true }));
  const feedSource = _feedSources.get(feedId);
  if (!feedSource || !feedSource.enabled) return;

  const { items: current, errors } = await fetchFeed(feedSource);
  if (errors.length > 0 && current.length === 0) return;
  const missed = await missedWhileAway(feedSource);
  const items = [...current.slice(0, 10), ...missed];

  let created = 0;
  let rejected = 0;
  let deduped = 0;

  for (const item of items) { // 10 from the page, plus what was missed while this server was off
    const result = await commitFeedDTU(item, feedSource);
    if (result.ok) {
      created++;
      // Emit via WebSocket for real-time UI updates
      if (_deps?.realtimeEmit) {
        try {
          _deps.realtimeEmit("feed:new-dtu", {
            dtuId: result.dtuId,
            feedId: feedSource.id,
            lensId: feedSource.lensId || feedSource.domain,
            domain: feedSource.domain,
            title: item.title,
            sourceUrl: item.sourceUrl,
            sourceName: feedSource.name || feedSource.id,
            tags: feedSource.tags,
          });
        } catch (_e) { /* non-critical */ }
      }

      // Also emit through event-to-DTU bridge if available
      if (_deps?.bridgeEvent) {
        try {
          const eventType = mapDomainToEventType(feedSource.domain);
          await _deps.bridgeEvent({
            type: eventType,
            data: {
              title: item.title,
              source: feedSource.name || feedSource.id,
              link: item.sourceUrl,
              // restricted outlets: never the outlet's description (Concord's own summary or nothing)
              summary: isRestrictedFeedItem(feedSource, item) ? (restrictedSummary(item) || undefined) : item.summary,
            },
            source: feedSource.id,
            timestamp: item.publishedAt,
          });
        } catch (_e) { /* bridge is optional */ }
      }
    } else if (result.error === "duplicate") {
      deduped++;
    } else {
      rejected++; // quality gate or other rejections
    }
  }

  if (created > 0 || rejected > 0 || deduped > 0) {
    logger.info?.("feed-manager", "Feed tick", {
      feedId,
      itemsFetched: items.length,
      dtusCreated: created,
      rejected,
      deduped,
    });
  }
}

function mapDomainToEventType(domain) {
  const map = {
    finance: "market:trade",
    news: "news:politics",
    sports: "news:sports",
    weather: "weather:alert",
    healthcare: "health:alert",
    science: "research:paper",
    technology: "news:tech",
    energy: "market:commodity",
    geology: "weather:alert",
    ocean: "weather:alert",
    space: "research:paper",
    legal: "news:politics",
    agriculture: "market:commodity",
    environment: "news:environment",
    "real-estate": "news:economics",
    trades: "news:economics",
    transportation: "news:tech",
    global: "news:politics",
    music: "news:culture",
  };
  return map[domain] || "news:politics";
}

// ══════════════════════════════════════════════════════════════════════════════
// THE CLOCK
// ══════════════════════════════════════════════════════════════════════════════

const pollEveryMs = (feed) => Math.max(Number(feed.interval) || 0, MIN_POLL_MS);

function siteOf(url) { try { return new URL(url).hostname; } catch { return ""; } }

/** Put a feed on the clock. `inMs` is how long until its first read. */
function schedule(feed, inMs = 0) {
  if (_running && feed.enabled) _nextPoll.set(feed.id, Date.now() + inMs);
  else _nextPoll.delete(feed.id);
}

/**
 * Read the feeds that are due, the longest overdue first and one after another. Called once a
 * minute by the "feed-manager-poll" heartbeat job; a run that is still going is left to finish.
 */
export function pollDueFeeds({ max = FEEDS_PER_RUN, now = Date.now(), memoryLevel = getMemoryPressureLevel } = {}) {
  if (!_running) return Promise.resolve({ ok: true, polled: [], skipped: "stopped" });
  if (_polling) return Promise.resolve({ ok: true, polled: [], skipped: "still_running" });
  if (memoryLevel() === "critical") return Promise.resolve({ ok: true, polled: [], skipped: "memory_critical" });
  if (_deps?.checkLoad && !_deps.checkLoad()) return Promise.resolve({ ok: true, polled: [], skipped: "busy" });
  // One feed per site each time, so nobody gets a burst of requests from us.
  const sites = new Set();
  const due = [..._nextPoll].filter(([, at]) => at <= now).sort((a, b) => a[1] - b[1]).map(([id]) => id).filter((id) => {
    const site = siteOf(_feedSources.get(id)?.url);
    return sites.size < max && !sites.has(site) && sites.add(site);
  });
  const run = (async () => {
    for (const id of due) {
      if (!_running) break;
      const feed = _feedSources.get(id);
      if (feed?.autoDisabledAt) feed.enabled = true;
      if (!feed?.enabled) { _nextPoll.delete(id); continue; }
      _nextPoll.set(id, now + pollEveryMs(feed));
      try { await tickFeed(id); }
      catch (err) { logger.warn?.("[feed-manager] Feed tick error", { feedId: id, error: err?.message }); }
      // It failed too often and was switched off. An outage on our side looks the same, so try again later.
      if (!feed.enabled && feed.autoDisabledAt) _nextPoll.set(id, now + RETRY_DISABLED_MS);
    }
    return { ok: true, polled: due };
  })().finally(() => { _polling = null; });
  _polling = run;
  return run;
}


// ══════════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Initialize the feed manager with dependencies.
 * @param {object} deps - { STATE, pipelineCommitDTU, makeInternalCtx, realtimeEmit, bridgeEvent, checkLoad }
 */
export function initFeedManager(deps = {}) {
  _deps = deps;
  _seenIds.clear(); // what is saved is asked of this store
  _caughtUp.clear();
  logger.info?.("feed-manager", "Initialized with deps", { deps: Object.keys(deps).filter(k => !!deps[k]) });
}

/**
 * Register a feed source and start polling.
 * @param {object} source - Feed source config
 * @returns {{ ok: boolean, error?: string }}
 */
export function registerFeed(source) {
  if (!source?.id || !source?.url) return { ok: false, error: "missing_id_or_url" };
  // Excluded outlets (Al Jazeera, France 24, ABC AU) and dead relays (feeds.reuters.com, rsshub.app) are never registered.
  if (isExcludedHost(source.url)) return { ok: false, error: "excluded_outlet" };

  const activeCount = [..._feedSources.values()].filter(f => f.enabled).length;
  if (activeCount >= MAX_ACTIVE_FEEDS && source.enabled !== false) {
    return { ok: false, error: `max_active_feeds_reached (${MAX_ACTIVE_FEEDS})` };
  }

  const feed = {
    id: source.id,
    name: source.name || source.id,
    domain: source.domain || "general",
    lensId: source.lensId || source.domain || "general",
    type: source.type || "rss",
    url: source.url,
    interval: source.interval || 60000,
    parser: source.parser || "generic",
    tags: source.tags || [],
    enabled: source.enabled !== false,
    headers: source.headers || {},
    timeout: source.timeout || FETCH_TIMEOUT,
    registeredAt: new Date().toISOString(),
    ...(source.autoDisabledAt && { autoDisabledAt: source.autoDisabledAt }),
    ...(source.autoDisableReason && { autoDisableReason: source.autoDisableReason }),
  };

  _feedSources.set(feed.id, feed);
  initHealth(feed.id);

  schedule(feed);

  return { ok: true, feedId: feed.id };
}

/**
 * Register multiple feed sources at once.
 * @param {object[]} sources
 * @returns {{ registered: number, errors: string[] }}
 */
function registerFeeds(sources) {
  let registered = 0;
  const errors = [];
  for (const src of sources) {
    const result = registerFeed(src);
    if (result.ok) registered++;
    else errors.push(`${src.id}: ${result.error}`);
  }
  return { registered, errors };
}

/**
 * Enable or disable a feed source.
 * @param {string} feedId
 * @param {boolean} enabled
 */
export function setFeedEnabled(feedId, enabled) {
  const feed = _feedSources.get(feedId);
  if (!feed) return { ok: false, error: "not_found" };
  feed.enabled = !!enabled;
  if (enabled) {
    feed.autoDisabledAt = undefined;
    feed.autoDisableReason = undefined;
    const health = _feedHealth.get(feedId);
    if (health) health.consecutiveFailures = 0;
  }
  schedule(feed);
  _feedSources.set(feedId, feed);
  return { ok: true };
}

/**
 * Update polling interval for a feed.
 * @param {string} feedId
 * @param {number} intervalMs
 */
export function setFeedInterval(feedId, intervalMs) {
  const feed = _feedSources.get(feedId);
  if (!feed) return { ok: false, error: "not_found" };
  feed.interval = Math.max(intervalMs, 5000);
  _feedSources.set(feedId, feed);
  schedule(feed, pollEveryMs(feed));
  return { ok: true };
}

/**
 * Remove a feed source entirely.
 * @param {string} feedId
 */
export function removeFeed(feedId) {
  _nextPoll.delete(feedId);
  _feedSources.delete(feedId);
  _feedHealth.delete(feedId);
  return { ok: true };
}

/**
 * Get all registered feed sources.
 */
export function listFeeds() {
  return [..._feedSources.values()];
}

/**
 * Get feeds filtered by domain.
 * @param {string} domain
 */
export function listFeedsByDomain(domain) {
  return [..._feedSources.values()].filter(f => f.domain === domain);
}

/**
 * Get health dashboard data for all feeds.
 */
export function getFeedHealthDashboard() {
  const feeds = [..._feedSources.values()];
  const health = [..._feedHealth.values()];

  return {
    totalFeeds: feeds.length,
    activeFeeds: feeds.filter(f => f.enabled).length,
    disabledFeeds: feeds.filter(f => !f.enabled).length,
    autoDisabled: feeds.filter(f => f.autoDisabledAt).length,
    dtusThisHour: _dtuCountThisHour,
    maxDtusPerHour: MAX_DTUS_PER_HOUR,
    running: _running,
    feeds: feeds.map(f => {
      const h = _feedHealth.get(f.id) || {};
      return {
        id: f.id,
        name: f.name,
        domain: f.domain,
        type: f.type,
        url: f.url,
        interval: f.interval,
        enabled: f.enabled,
        autoDisabled: !!f.autoDisabledAt,
        autoDisableReason: f.autoDisableReason || null,
        health: {
          lastSuccess: h.lastSuccess ? new Date(h.lastSuccess).toISOString() : null,
          lastAttempt: h.lastAttempt ? new Date(h.lastAttempt).toISOString() : null,
          lastError: h.lastError || null,
          consecutiveFailures: h.consecutiveFailures || 0,
          totalFetches: h.totalFetches || 0,
          totalErrors: h.totalErrors || 0,
          totalItems: h.totalItems || 0,
          totalDTUsCreated: h.totalDTUsCreated || 0,
          successRate: h.totalFetches > 0 ? ((h.totalFetches - h.totalErrors) / h.totalFetches * 100).toFixed(1) + "%" : "N/A",
        },
      };
    }),
  };
}

/**
 * Get health for a single feed.
 * @param {string} feedId
 */
export function getFeedHealth(feedId) {
  return _feedHealth.get(feedId) || null;
}

/**
 * Test connectivity for a feed source (fetches once without creating DTUs).
 * @param {string} feedIdOrUrl
 */
export async function testFeedConnectivity(feedIdOrUrl) {
  const feedSource = _feedSources.get(feedIdOrUrl) || { id: "test", url: feedIdOrUrl, type: "rss" };
  try {
    const res = await safeFetch(feedSource.url, { timeout: 8000 });
    const contentType = res.headers?.get?.("content-type") || "";
    const status = res.status;
    const size = parseInt(res.headers?.get?.("content-length") || "0", 10);
    const text = await res.text();
    const itemCount = feedSource.type === "json" ? "N/A" : (text.match(/<item>/g) || text.match(/<entry>/g) || []).length;
    return {
      ok: res.ok,
      status,
      contentType,
      size: size || text.length,
      itemCount,
      reachable: true,
      latencyMs: Date.now() - (feedSource._testStart || Date.now()),
    };
  } catch (err) {
    return {
      ok: false,
      reachable: false,
      error: err.message,
      blocked: err.message.includes("abort") || err.message.includes("ECONNREFUSED") || err.message.includes("ENOTFOUND"),
    };
  }
}

/**
 * Start the feed manager: every enabled feed goes on the clock, the first reads spread out.
 */
export function startFeedManager() {
  if (_running) return;
  _running = true;
  const enabled = [..._feedSources.values()].filter((f) => f.enabled);
  enabled.forEach((feed, i) => schedule(feed, Math.round((i * START_SPREAD_MS) / enabled.length)));
  logger.info?.("feed-manager", "Started", { feedCount: _feedSources.size, active: [..._feedSources.values()].filter(f => f.enabled).length });
}

/**
 * Stop the feed manager: nothing is due any more.
 */
export function stopFeedManager() {
  _running = false;
  _nextPoll.clear();
  logger.info?.("feed-manager", "Stopped");
}

/**
 * Force-tick a specific feed (for testing/manual refresh).
 * @param {string} feedId
 */
export async function forceTick(feedId) {
  const feed = _feedSources.get(feedId);
  if (!feed) return { ok: false, error: "not_found" };
  const orig = feed.enabled;
  feed.enabled = true; // temporarily enable for test
  await tickFeed(feedId, { allowWhenStopped: true });
  feed.enabled = orig;
  return { ok: true };
}


// ══════════════════════════════════════════════════════════════════════════════
// DEFAULT EXPORT
// ══════════════════════════════════════════════════════════════════════════════

export default {
  initFeedManager,
  registerFeed,
  registerFeeds,
  setFeedEnabled,
  setFeedInterval,
  removeFeed,
  listFeeds,
  listFeedsByDomain,
  getFeedHealthDashboard,
  getFeedHealth,
  testFeedConnectivity,
  startFeedManager,
  stopFeedManager,
  forceTick,
};
